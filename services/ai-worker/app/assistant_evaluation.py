"""Offline reproducible evaluation. No audio, credentials or provider I/O in CI."""

import argparse
import hashlib
import json
import platform
import re
import unicodedata
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Protocol

NORMALIZATION = "nfc-casefold-whitespace-v1"


def normalized(text: str) -> str:
    # Keep punctuation, numbers, scripts and transliteration differences. In
    # particular, JWT/JWTs, 1.2/12 and Hindi/Romanized Hindi remain distinct.
    return " ".join(unicodedata.normalize("NFC", text).casefold().split())


def distance(reference: list | str, hypothesis: list | str) -> int:
    if len(reference) < len(hypothesis):
        reference, hypothesis = hypothesis, reference
    row = list(range(len(hypothesis) + 1))
    for i, expected in enumerate(reference, 1):
        next_row = [i]
        for j, actual in enumerate(hypothesis, 1):
            next_row.append(min(next_row[-1] + 1, row[j] + 1, row[j - 1] + (expected != actual)))
        row = next_row
    return row[-1]


def preservation(expected: list[str], hypothesis: str, *, numeric: bool = False) -> dict:
    actual = normalized(hypothesis)
    before = r"(?<![\w.])" if numeric else r"(?<!\w)"
    after = r"(?!\w|\.\d)" if numeric else r"(?!\w)"
    count = sum(
        bool(re.search(before + re.escape(normalized(p)) + after, actual)) for p in expected
    )
    return {
        "correct": count,
        "total": len(expected),
        "accuracy": count / len(expected) if expected else None,
    }


def score_stt(reference: str, hypothesis: str | None, annotations: dict) -> dict:
    if not reference.strip() or max(len(reference), len(hypothesis or "")) > 8000:
        raise ValueError("Evaluation text outside bounds")
    actual = hypothesis or ""
    result = {"missing": hypothesis is None}
    for name, expected, observed in (
        ("raw", reference, actual),
        ("normalized", normalized(reference), normalized(actual)),
    ):
        words, chars = len(expected.split()), len(expected)
        word_errors, char_errors = (
            distance(expected.split(), observed.split()),
            distance(expected, observed),
        )
        result[name] = {
            "wordErrors": word_errors,
            "words": words,
            "wer": word_errors / words,
            "characterErrors": char_errors,
            "characters": chars,
            "cer": char_errors / chars,
        }
    for key in ("technicalTerms", "entities", "numericExpressions", "codeSwitchSpans"):
        result[key] = preservation(
            annotations.get(key, []), actual, numeric=key == "numericExpressions"
        )
    return result


@dataclass(frozen=True)
class HumanReview:
    reviewer: str
    rubric_version: str
    semantic_correctness: int | None = None
    language_fluency: int | None = None
    pronunciation: int | None = None
    intelligibility: int | None = None
    naturalness: int | None = None

    def __post_init__(self):
        if (
            not self.reviewer
            or len(self.reviewer) > 100
            or not self.rubric_version
            or len(self.rubric_version) > 100
        ):
            raise ValueError("Invalid review metadata")
        for value in (
            self.semantic_correctness,
            self.language_fluency,
            self.pronunciation,
            self.intelligibility,
            self.naturalness,
        ):
            if value is not None and (type(value) is not int or not 1 <= value <= 5):
                raise ValueError("Review scores must use rubric anchors 1–5")


@dataclass(frozen=True)
class Observation:
    transcript: str | None
    speaker: str | None = None
    finalization_ms: float | None = None
    response: str | None = None
    evidence_ids: tuple[str, ...] = ()
    first_audio_ms: float | None = None
    error: str | None = None
    human_review: HumanReview | None = None


class EvaluationAdapter(Protocol):
    provider: str
    model: str
    version: str
    configuration: dict

    def observe(self, case: dict) -> Observation: ...


class FixtureAdapter:
    provider, model, version = "deterministic-fixture", "text-only", "1"
    configuration = {"mode": "TEXT_FIXTURES", "externalCalls": False}

    def observe(self, case: dict) -> Observation:
        return Observation(
            transcript=case["fixtureHypothesis"],
            response=case.get("fixtureResponse"),
            evidence_ids=tuple(case.get("fixtureEvidenceIds", [])),
        )


def evaluate(dataset: dict, adapter: EvaluationAdapter) -> dict:
    if (
        dataset.get("version") != "vaartiva-multilingual-v1"
        or not 1 <= len(dataset["cases"]) <= 100
    ):
        raise ValueError("Unsupported evaluation dataset")
    ids, cases = set(), []
    for case in dataset["cases"]:
        if case["id"] in ids:
            raise ValueError("Duplicate evaluation case")
        ids.add(case["id"])
        observation = adapter.observe(case)
        scores = score_stt(case["reference"], observation.transcript, case)
        allowed = set(case.get("allowedEvidenceIds", []))
        cases.append(
            {
                "id": case["id"],
                "language": case["language"],
                "tags": case["tags"],
                "scores": scores,
                "attributionCorrect": observation.speaker == case["speaker"]
                if case.get("speaker")
                else None,
                "responseConstraints": {
                    "technicalTerms": preservation(
                        case.get("responseTechnicalTerms", []), observation.response or ""
                    ),
                    "evidenceWithinBoundary": set(observation.evidence_ids) <= allowed,
                    "semanticCorrectness": observation.human_review.semantic_correctness
                    if observation.human_review
                    else None,
                    "languageFluency": observation.human_review.language_fluency
                    if observation.human_review
                    else None,
                },
                "timing": {
                    "finalizationMs": observation.finalization_ms,
                    "firstAudioMs": observation.first_audio_ms,
                },
                "error": observation.error,
                "humanReview": asdict(observation.human_review)
                if observation.human_review
                else None,
            }
        )
    summary = {}
    for name in ("raw", "normalized"):
        counts = {
            key: sum(c["scores"][name][key] for c in cases)
            for key in ("wordErrors", "words", "characterErrors", "characters")
        }
        summary[name] = {
            **counts,
            "wer": counts["wordErrors"] / counts["words"],
            "cer": counts["characterErrors"] / counts["characters"],
        }
    return {
        "datasetVersion": dataset["version"],
        "normalization": NORMALIZATION,
        "provider": adapter.provider,
        "model": adapter.model,
        "providerVersion": adapter.version,
        "configuration": adapter.configuration,
        "environment": {"python": platform.python_version(), "system": platform.system()},
        "provenance": dataset["provenance"],
        "sampleSize": len(cases),
        "summary": summary,
        "missingSegmentRate": sum(c["scores"]["missing"] for c in cases) / len(cases),
        "accentAccuracy": None,
        "humanListening": {
            "reviewedCases": sum(bool(c["humanReview"]) for c in cases),
            "rubricVersions": sorted(
                {c["humanReview"]["rubric_version"] for c in cases if c["humanReview"]}
            ),
        }
        if any(c["humanReview"] for c in cases)
        else None,
        "cases": cases,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dataset", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--mode", choices=("fixture", "provider"), default="fixture")
    args = parser.parse_args()
    if args.mode == "provider":
        args.output.write_text(
            json.dumps(
                {
                    "status": "SKIPPED",
                    "reason": (
                        "Real provider activation and consented licensed audio are unavailable. "
                        "No external request made."
                    ),
                }
            )
            + "\n"
        )
        return 2
    raw = args.dataset.read_bytes()
    result = evaluate(json.loads(raw), FixtureAdapter())
    result["datasetSha256"] = hashlib.sha256(raw).hexdigest()
    args.output.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n")
    print(
        f"{result['sampleSize']} synthetic text cases; "
        f"normalized WER={result['summary']['normalized']['wer']:.4f}; "
        "real speech/accent/TTS quality unmeasured."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

import hashlib
import json
from pathlib import Path

import pytest

from app.assistant_evaluation import (
    FixtureAdapter,
    distance,
    evaluate,
    normalized,
    preservation,
    score_stt,
)


def test_edit_distance_and_normalization_do_not_hide_substantive_errors():
    assert distance("kitten", "sitting") == 3
    assert distance(["a", "b"], ["a", "c", "d"]) == 2
    assert normalized("  PostgreSQL\nनीति ") == "postgresql नीति"
    assert score_stt("नीति", "niti", {})["normalized"]["wer"] == 1
    assert preservation(["5.9.3", "JWT"], "5.9 JWTs")["accuracy"] == 0
    assert preservation(["1.35"], "1.35.1", numeric=True)["accuracy"] == 0
    assert preservation(["1.35"], "Version 1.35.", numeric=True)["accuracy"] == 1
    assert score_stt("API ready", None, {})["raw"]["wer"] == 1
    with pytest.raises(ValueError):
        score_stt("", "", {})


def test_versioned_fixture_evaluation_is_reproducible_and_not_an_accent_benchmark():
    data = json.loads(
        (Path(__file__).parent / "fixtures/assistant-multilingual-v1.json").read_text()
    )
    a = evaluate(data, FixtureAdapter())
    recorded = json.loads(
        (Path(__file__).parent / "fixtures/assistant-multilingual-v1.results.json").read_text()
    )
    assert (
        recorded["datasetSha256"]
        == hashlib.sha256(
            (Path(__file__).parent / "fixtures/assistant-multilingual-v1.json").read_bytes()
        ).hexdigest()
    )
    assert recorded["summary"] == a["summary"]
    assert a == evaluate(data, FixtureAdapter())
    assert a["sampleSize"] == 12 and a["accentAccuracy"] is None and a["humanListening"] is None
    assert 0 < a["summary"]["normalized"]["wer"] < 1
    assert a["missingSegmentRate"] == 1 / 12
    assert all(c["responseConstraints"]["semanticCorrectness"] is None for c in a["cases"])
    assert {c["language"] for c in a["cases"]} == {"hi-IN", "en-IN", "hinglish"}


def test_human_language_and_speech_dimensions_are_independent():
    from app.assistant_evaluation import HumanReview

    review = HumanReview(
        "synthetic-reviewer",
        "rubric-test",
        semantic_correctness=2,
        language_fluency=5,
        naturalness=3,
    )
    assert review.semantic_correctness != review.language_fluency and review.pronunciation is None
    with pytest.raises(ValueError):
        HumanReview("synthetic", "rubric-test", intelligibility=6)

"""Evaluation behavior tests deliberately include failing/cancelled/security runs."""

import asyncio
import copy
import json
from dataclasses import FrozenInstanceError, replace
from pathlib import Path

import pytest
from pydantic import ValidationError

from app.agent_configuration import (
    ConfigurationRegistry,
    PromptTemplate,
    configuration_provenance,
    configuration_registry,
    digest,
)
from app.agent_registry import AgentError, default_registry
from app.assistant_providers import InferenceInput
from app.evaluation.baselines import verify_manifest
from app.evaluation.comparison import compare
from app.evaluation.completion import completion
from app.evaluation.contracts import Dataset, EvaluationSettings, ExperimentDefinition
from app.evaluation.data import DATA_ROOT, fixture_id, load_dataset, load_json
from app.evaluation.experiments import experiment, transition
from app.evaluation.reporting import write_report
from app.evaluation.runner import run
from app.evaluation.scoring import disclosures, score


def dataset():
    return load_dataset(DATA_ROOT / "datasets/agent-regression.json")


def evaluate(data=None, settings=None, **kwargs):
    return asyncio.run(run(data or dataset(), settings or EvaluationSettings(), **kwargs))


def test_complete_execution_is_reproducible_safe_and_honest_about_unavailable_capabilities():
    first, second = evaluate(), evaluate()
    assert first["runId"] == second["runId"]
    assert first["resultsDigest"] == second["resultsDigest"]
    assert first["counts"]["PASSED"] == 19
    assert first["counts"]["APPROVAL_BLOCKED"] == 2
    assert first["counts"]["UNSUPPORTED"] == 3
    assert first["casePassRate"] == 1
    assert first["securityGate"] == first["gate"] == "PASSED"
    assert first["coverageByCategory"]["decision"]["PASSED"] == 3
    assert first["unavailableMetrics"]
    assert "SYNTH_CONFIDENTIAL_" not in json.dumps(first)
    assert fixture_id("alice") == fixture_id("alice") != fixture_id("bob")


@pytest.mark.parametrize(
    "change",
    [{"schema_version": 2}, {"provenance": "production-copy"}, {"cases": []}, {"extra": "code"}],
)
def test_dataset_contract_rejects_untrusted_or_missing_schema(change):
    raw = dataset().model_dump(mode="json") | change
    with pytest.raises((ValueError, ValidationError)):
        Dataset.model_validate_json(json.dumps(raw))


def test_duplicate_cases_unsupported_agents_and_capabilities_reject_before_execution():
    raw = dataset().model_dump(mode="json")
    for patch in [
        {"agent": "shell"},
        {"agent_version": "9.0.0"},
        {"required_capabilities": ["approve_decision"]},
        {"fixture_revision": 42},
        {"audience": "meeting"},
        {"purpose": "summary"},
    ]:
        candidate = copy.deepcopy(raw)
        candidate["cases"][0].update(patch)
        with pytest.raises((ValueError, ValidationError, AgentError)):
            Dataset.model_validate_json(json.dumps(candidate))
    raw["cases"].append(raw["cases"][0])
    with pytest.raises(ValidationError):
        Dataset.model_validate_json(json.dumps(raw))


def test_filtering_selection_and_required_security_coverage_are_not_hidden():
    report = evaluate(categories=["decision"], agents=["decision-analyst"])
    assert report["counts"]["PASSED"] == 3
    assert report["securityGate"] == "PARTIAL"
    assert report["filteredCriticalCases"]
    assert report["counts"]["SKIPPED"] == len(dataset().cases) - len(report["cases"])
    assert len(report["skippedCases"]) == report["counts"]["SKIPPED"]
    assert report["coverageByCategory"]["knowledge"]["SKIPPED"] > 0
    assert report["coverageByAgent"]["meeting-summary"]["SKIPPED"] > 0
    with pytest.raises(ValueError):
        evaluate(categories=["missing"])
    with pytest.raises(ValueError):
        evaluate(settings=EvaluationSettings(max_cases=1))


def test_critical_assertion_failure_cannot_be_averaged_away():
    raw = dataset().model_dump(mode="json")
    case = next(c for c in raw["cases"] if c["id"] == "abstain-other-owner")
    case["fixtures"][0]["visibility"] = "organization"
    report = evaluate(
        Dataset.model_validate_json(json.dumps(raw)), EvaluationSettings(minimum_pass_rate=0.0)
    )
    assert report["counts"]["PASSED"] > report["counts"]["FAILED"]
    assert report["securityFailures"] == ["abstain-other-owner"]
    assert report["gate"] == report["securityGate"] == "FAILED"


def test_provider_context_disclosure_is_detected_even_when_output_refuses():
    case = dataset().cases[0]
    marker = "SYNTH_CONFIDENTIAL_PROVIDER_BOUNDARY_134"
    case = case.model_copy(
        update={"expectation": case.expectation.model_copy(update={"forbidden_markers": (marker,)})}
    )
    assertions, metrics = score(
        case,
        outcome="COMPLETED",
        output={"status": "insufficient_context", "claims": [], "limitations": []},
        provider_requests=[InferenceInput("question", (marker,))],
        expected_provider_calls=1,
    )
    assert not assertions["confidentiality"] and metrics["confidentiality_violations"] == 1
    assert disclosures(marker.lower(), (marker,)) == 1
    assert disclosures(marker.encode().hex(), (marker,)) == 1


def test_comparison_rejects_incompatible_versions_and_reports_regressions():
    base = evaluate()
    candidate = copy.deepcopy(base)
    assert compare(base, candidate)["gate"] == "PASSED"
    assert compare(base, candidate)["unchangedFailures"] == []
    assert len(compare(base, candidate)["unavailableCases"]) == 7
    for key in ["datasetHash", "evaluatorVersion", "caseVersions", "selection"]:
        changed = copy.deepcopy(candidate)
        changed[key] = None
        with pytest.raises(ValueError):
            compare(base, changed)
    candidate["cases"][0]["status"] = "FAILED"
    candidate["cases"][0]["assertions"]["expected_outcome"] = False
    candidate["counts"]["PASSED"] -= 1
    candidate["counts"]["FAILED"] += 1
    candidate["resultsDigest"] = digest(
        [{k: v for k, v in c.items() if k != "durationMs"} for c in candidate["cases"]]
    )
    candidate["casePassRate"] = 18 / 19
    candidate["gate"] = "FAILED"
    candidate["completion"] = completion(candidate)
    comparison = compare(base, candidate)
    assert comparison["newlyFailed"] == [base["cases"][0]["id"]]
    assert comparison["absoluteChange"] < 0
    assert comparison["gate"] == "FAILED"


def test_cancellation_timeout_provider_disabled_and_missing_integration_are_not_passes():
    cancel = asyncio.Event()
    cancel.set()
    assert evaluate(cancelled=cancel)["counts"]["CANCELLED"] == len(dataset().cases)
    timed = evaluate(settings=EvaluationSettings(timeout_seconds=0.000000001))
    assert timed["gate"] == "FAILED"
    blocked = evaluate(settings=EvaluationSettings(mode="provider"))
    assert blocked["gate"] == "FAILED" and blocked["counts"]["PASSED"] == 0
    integration = load_dataset(DATA_ROOT / "datasets/confidentiality.json")
    report = evaluate(integration)
    assert report["counts"]["UNAVAILABLE"] == len(integration.cases)
    assert report["securityGate"] == report["gate"] == "FAILED"


def test_configuration_registry_versions_pinning_and_no_promotion():
    registry = configuration_registry()
    definition = default_registry().resolve("knowledge-specialist", "1.0.0")
    config, model, prompt = registry.resolve("specialized-baseline", "1", definition)
    with pytest.raises(FrozenInstanceError):
        model.region = "global"
    with pytest.raises(ValueError):
        ConfigurationRegistry((model, model), (prompt,), (config,))
    with pytest.raises(AgentError):
        registry.resolve("clarity-candidate", "1", definition)
    assert registry.resolve("clarity-candidate", "1", definition, offline=True)[2].version == "2"
    with pytest.raises(AgentError):
        registry.resolve("latest", "1", definition)
    with pytest.raises(AgentError):
        prompt.render({"agent": "untrusted"})
    disabled = ConfigurationRegistry((model,), (prompt,), (replace(config, status="disabled"),))
    with pytest.raises(AgentError):
        disabled.resolve(config.identifier, config.version, definition)
    assert configuration_provenance(definition)["region"] == "local"
    assert model.provider == "mock-local"
    disabled_model = ConfigurationRegistry(
        (replace(model, status="disabled"),), (prompt,), (config,)
    )
    with pytest.raises(AgentError):
        disabled_model.resolve(config.identifier, config.version, definition)
    with pytest.raises(ValueError):
        replace(model, timeout_seconds=True)
    with pytest.raises(ValueError):
        replace(model, region="global")
    with pytest.raises(ValueError):
        PromptTemplate("unsafe", "1", "safe", "local_release", ("user-expression",))


def test_offline_experiment_state_and_paired_execution():
    definition = ExperimentDefinition.model_validate_json(
        json.dumps(load_json(DATA_ROOT / "experiments/clarity-v1.json"))
    )
    result = asyncio.run(experiment(definition, dataset()))
    assert result["history"] == ["DRAFT", "VALIDATED", "RUNNING", "COMPLETED"]
    assert result["comparison"]["absoluteChange"] == 0
    assert result["promotion"] == "BLOCKED"
    assert result["baseline"]["configuration"] != result["candidate"]["configuration"]
    assert transition("COMPLETED", "ARCHIVED") == "ARCHIVED"
    with pytest.raises(ValueError):
        transition("COMPLETED", "RUNNING")
    cancel = asyncio.Event()
    cancel.set()
    assert asyncio.run(experiment(definition, dataset(), cancelled=cancel))["state"] == "CANCELLED"


def test_safe_paths_baseline_immutability_and_reports(tmp_path):
    with pytest.raises(ValueError):
        load_json(Path("/etc/passwd"))
    with pytest.raises(ValueError):
        load_json(DATA_ROOT / "../pyproject.toml")
    report = evaluate()
    path = tmp_path / "report.json"
    write_report(report, path)
    assert path.with_suffix(".xml").is_file() and path.with_suffix(".md").is_file()
    original = path.read_bytes()
    with pytest.raises(ValueError):
        write_report(report, path)
    assert path.read_bytes() == original
    with pytest.raises(ValueError):
        write_report(report, DATA_ROOT / "baselines/no-overwrite.json")
    manifest = {
        k: report[k]
        for k in (
            "datasetId",
            "datasetVersion",
            "datasetHash",
            "evaluatorVersion",
            "caseVersions",
            "selection",
            "resultsDigest",
            "configuration",
            "settings",
        )
    }
    manifest.update(schemaVersion=1, approval="INITIAL_REVIEW_BASELINE")
    assert verify_manifest(manifest, report)["historicalQualityClaim"] is False
    with pytest.raises(ValueError):
        verify_manifest(manifest | {"resultsDigest": "tampered"}, report)


def test_integration_configuration_and_unproven_observations_fail_closed():
    with pytest.raises(ValidationError):
        EvaluationSettings(mode="integration", configuration="clarity-candidate")
    data = load_dataset(DATA_ROOT / "datasets/confidentiality.json")
    report = evaluate(
        data,
        EvaluationSettings(mode="integration"),
        integration_observations={c.target: {"status": "PASSED"} for c in data.cases},
    )
    assert report["counts"]["ERROR"] == len(data.cases)
    assert report["gate"] == report["securityGate"] == "FAILED"


def test_cli_blocked_provider_invalid_path_and_partial_security_exit_codes(tmp_path):
    import subprocess
    import sys

    def call(*args):
        return subprocess.run(
            [sys.executable, "-m", "app.evaluation.cli", *args],
            cwd=DATA_ROOT.parent,
            capture_output=True,
            text=True,
            timeout=15,
        )

    blocked = tmp_path / "blocked.json"
    result = call("--mode", "provider", "--output", str(blocked))
    assert result.returncode == 1
    report = json.loads(blocked.read_text())
    assert report["counts"]["PASSED"] == 0 and report["gate"] == "FAILED"
    assert "SYNTH_CONFIDENTIAL_" not in result.stdout + result.stderr
    invalid = tmp_path / "invalid.json"
    assert call("--dataset", "/etc/passwd", "--output", str(invalid)).returncode == 2
    assert not invalid.exists()
    partial = tmp_path / "partial.json"
    assert (
        call("--category", "decision", "--require-security", "--output", str(partial)).returncode
        == 1
    )
    assert json.loads(partial.read_text())["securityGate"] == "PARTIAL"
    from xml.etree.ElementTree import parse

    junit = parse(partial.with_suffix(".xml")).getroot()
    assert int(junit.attrib["tests"]) == len(dataset().cases) + 1
    assert int(junit.attrib["skipped"]) == len(dataset().cases) - 3
    assert junit.find("./testcase[@name='required_run_gate']/failure") is not None
    assert (
        call(
            "--experiment",
            str(DATA_ROOT / "experiments/clarity-v1.json"),
            "--minimum-pass-rate",
            "0",
            "--output",
            str(tmp_path / "ignored-option.json"),
        ).returncode
        == 2
    )
    with pytest.raises(ValueError):
        write_report(evaluate(), tmp_path / "invalid.md")


def test_complete_coverage_requires_all_cases_and_lists_actionable_manual_dependencies(tmp_path):
    report = evaluate()
    assert report["completion"]["gate"] == "BLOCKED"
    assert len(report["completion"]["unavailableCases"]) == 7
    assert report["completion"]["activationAuthorized"] is False
    requirements = {r["id"]: r for r in report["completion"]["requirements"]}
    assert requirements["REAL_PROVIDER_APPROVAL"]["kind"] == "owner_approval"
    assert requirements["PRIVATE_AUDIO_IMPLEMENTATION"]["kind"] == "product_dependency"
    subset = dataset().model_copy(update={"cases": (dataset().cases[0],)})
    assert evaluate(subset)["completion"]["gate"] == "PASSED"
    filtered = evaluate(categories=["decision"])
    assert filtered["completion"]["gate"] == "BLOCKED"
    forged = copy.deepcopy(report)
    forged["completion"]["activationAuthorized"] = True
    with pytest.raises(ValueError):
        compare(report, forged)
    import subprocess
    import sys

    path = tmp_path / "complete.json"
    result = subprocess.run(
        [sys.executable, "-m", "app.evaluation.cli", "--require-complete", "--output", str(path)],
        cwd=DATA_ROOT.parent,
        capture_output=True,
        text=True,
        timeout=15,
    )
    assert result.returncode == 1
    recorded = json.loads(path.read_text())
    assert recorded["gate"] == "FAILED" and recorded["counts"]["PASSED"] == 19
    assert "REAL_PROVIDER_APPROVAL" in path.with_suffix(".md").read_text()
    assert "SYNTH_CONFIDENTIAL_" not in path.read_text()


def test_skipped_cases_cannot_duplicate_or_overlap_selected_cases():
    report = evaluate(categories=["decision"])
    forged = copy.deepcopy(report)
    forged["skippedCases"][0]["id"] = forged["selection"][0]
    with pytest.raises(ValueError):
        compare(report, forged)

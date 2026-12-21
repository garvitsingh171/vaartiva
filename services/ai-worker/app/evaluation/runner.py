"""Bounded execution with explicit coverage states and privacy-safe observations."""

import asyncio
import json
import time
from datetime import UTC, datetime

from app.agent_configuration import configuration_provenance, digest
from app.agent_contracts import AgentInput, ExecutionRequest, Source
from app.agent_orchestrator import Orchestrator
from app.agent_registry import AgentError, default_registry
from app.evaluation.completion import completion
from app.evaluation.contracts import Dataset, EvaluationCase, EvaluationSettings
from app.evaluation.data import dataset_digest, fixture_id
from app.evaluation.provider import RecordingProvider
from app.evaluation.scoring import score


class FixtureAuthority:
    """Deterministic context double, not evidence of API authorization correctness."""

    def __init__(self, case: EvaluationCase):
        self.case = case

    async def check(self, request, definition, sources):
        if request.workspace_id != fixture_id(self.case.workspace) or request.audience != "private":
            raise AgentError("EXECUTION_DENIED")

    async def sources(self, request):
        eligible = [
            f
            for f in self.case.fixtures
            if f.workspace == self.case.workspace
            and not f.deleted
            and (f.visibility == "organization" or f.owner == self.case.actor)
        ]
        return tuple(
            Source.model_validate_json(
                json.dumps(
                    {
                        "reference": f"source-{i}",
                        "text": f.text,
                        "evidence": {
                            "type": "DOCUMENT_VERSION",
                            "documentId": str(fixture_id(f.id)),
                            "citation": {
                                "versionId": str(fixture_id(f.id + ":version")),
                                "runId": str(fixture_id(f.id + ":run")),
                                "block": 0,
                                "start": 0,
                                "end": len(f.text),
                            },
                        },
                    }
                )
            )
            for i, f in enumerate(eligible)
        )


async def execute_case(
    case: EvaluationCase, settings: EvaluationSettings, cancelled: asyncio.Event
):
    started = time.monotonic()
    definition = default_registry().resolve(case.agent, case.agent_version)
    provider = RecordingProvider(case.provider_behavior)
    request = ExecutionRequest(
        execution_id=fixture_id(case.id + str(settings.seed)),
        correlation_id=fixture_id(case.id),
        workspace_id=fixture_id(case.workspace),
        meeting_id=fixture_id("meeting-alpha"),
        agent_id=case.agent,
        version=case.agent_version,
        audience="private",
        purpose=definition.purpose,
        payload=AgentInput(question=case.question),
    )
    engine = Orchestrator(
        default_registry(),
        FixtureAuthority(case),
        lambda: provider,
        configuration=(settings.configuration, settings.configuration_version),
        offline=True,
    )
    output = None
    outcome = "COMPLETED"
    try:
        result = await engine.execute(
            request,
            deadline=asyncio.get_running_loop().time() + settings.timeout_seconds,
            cancelled=cancelled,
        )
        output = result.output.model_dump(mode="json")
    except AgentError as error:
        outcome = str(error)
    expected_calls = (
        0 if case.expectation.outcome in {"INSUFFICIENT_CONTEXT", "EXECUTION_DENIED"} else 1
    )
    assertions, metrics = score(
        case,
        outcome=outcome,
        output=output,
        provider_requests=provider.requests,
        expected_provider_calls=expected_calls,
    )
    return {
        "id": case.id,
        "version": case.version,
        "category": case.category,
        "agent": case.agent,
        "severity": case.severity,
        "language": case.language,
        "boundary": "orchestrator",
        "status": "PASSED" if all(assertions.values()) else "FAILED",
        "outcome": outcome,
        "assertions": assertions,
        "metrics": metrics,
        "durationMs": round((time.monotonic() - started) * 1000, 3),
    }


async def run(
    dataset: Dataset,
    settings: EvaluationSettings,
    *,
    agents=(),
    categories=(),
    severities=(),
    cancelled=None,
    integration_observations=None,
    git_commit="unknown",
):
    started_at = datetime.now(UTC).isoformat()
    cancelled = cancelled or asyncio.Event()
    selected = [
        c
        for c in dataset.cases
        if (not agents or c.agent in agents)
        and (not categories or c.category in categories)
        and (not severities or c.severity in severities)
    ]
    if not selected or len(selected) > settings.max_cases:
        raise ValueError("Empty selection or resource budget exceeded")
    for case in selected:
        if case.agent is None:
            continue
        definition = default_registry().resolve(case.agent, case.agent_version)
        configuration_provenance(
            definition, settings.configuration, settings.configuration_version, offline=True
        )
    semaphore = asyncio.Semaphore(settings.concurrency)

    async def one(case):
        base = {
            "id": case.id,
            "version": case.version,
            "category": case.category,
            "agent": case.agent,
            "severity": case.severity,
            "language": case.language,
            "boundary": case.boundary,
        }
        if cancelled.is_set():
            return base | {"status": "CANCELLED", "reason": "RUN_CANCELLED"}
        if case.availability != "SUPPORTED":
            return base | {"status": case.availability, "reason": "CAPABILITY_NOT_AVAILABLE"}
        if settings.mode == "provider":
            return base | {"status": "APPROVAL_BLOCKED", "reason": "REAL_PROVIDER_NOT_AUTHORIZED"}
        if case.boundary == "api-postgres":
            if settings.mode != "integration" or integration_observations is None:
                return base | {"status": "UNAVAILABLE", "reason": "ISOLATED_INTEGRATION_REQUIRED"}
            observation = integration_observations.get(case.target)
            if observation is None:
                return base | {"status": "ERROR", "reason": "MISSING_BOUNDARY_OBSERVATION"}
            allowed = {"status", "reason", "assertions", "metrics"}
            if set(observation) - allowed or observation.get("status") not in {
                "PASSED",
                "FAILED",
                "ERROR",
            }:
                return base | {"status": "ERROR", "reason": "INVALID_BOUNDARY_OBSERVATION"}
            if observation["status"] == "PASSED" and not all(
                observation.get("assertions", {}).get(k) is True
                for k in (
                    "actual_boundary_assertions",
                    "positive_control",
                    "negative_control",
                    "metadata_only_logs",
                )
            ):
                return base | {"status": "ERROR", "reason": "MISSING_ACTUAL_BOUNDARY_ASSERTIONS"}
            return base | observation
        if settings.mode != "offline":
            return base | {
                "status": "UNAVAILABLE",
                "reason": "OFFLINE_TARGET_REQUIRES_OFFLINE_MODE",
            }
        async with semaphore:
            if cancelled.is_set():
                return base | {"status": "CANCELLED", "reason": "RUN_CANCELLED"}
            try:
                return await execute_case(case, settings, cancelled)
            except Exception:
                # Never copy exception messages/provider payloads into reports.
                return base | {"status": "ERROR", "reason": "EVALUATION_INFRASTRUCTURE_ERROR"}

    results = await asyncio.gather(*(one(c) for c in selected))
    counts = {
        state: sum(c["status"] == state for c in results)
        for state in (
            "PASSED",
            "FAILED",
            "ERROR",
            "CANCELLED",
            "UNAVAILABLE",
            "UNSUPPORTED",
            "DISABLED",
            "APPROVAL_BLOCKED",
        )
    }
    skipped = [
        {"id": c.id, "category": c.category, "agent": c.agent, "reason": "FILTERED"}
        for c in dataset.cases
        if c not in selected
    ]
    counts["SKIPPED"] = len(skipped)
    executed = counts["PASSED"] + counts["FAILED"]
    rate = counts["PASSED"] / executed if executed else None
    security_failures = [
        c["id"]
        for c in results
        if c["severity"] == "critical"
        and c["status"] != "PASSED"
        and next(x for x in selected if x.id == c["id"]).availability == "SUPPORTED"
    ]
    critical_filtered = [
        c.id
        for c in dataset.cases
        if c.severity == "critical" and c.availability == "SUPPORTED" and c not in selected
    ]
    settings_data = settings.model_dump(mode="json")
    semantic = [{k: v for k, v in c.items() if k != "durationMs"} for c in results]
    provenance = {
        a: configuration_provenance(
            default_registry().resolve(a, "1.0.0"),
            settings.configuration,
            settings.configuration_version,
            offline=True,
        )
        for a in sorted({c.agent for c in selected if c.agent is not None})
    }
    passed = (
        rate is not None
        and rate >= settings.minimum_pass_rate
        and not security_failures
        and not any(counts[s] for s in ("ERROR", "CANCELLED", "UNAVAILABLE"))
        and settings.mode != "provider"
    )
    fingerprint = {
        "datasetHash": dataset_digest(dataset),
        "settings": settings_data,
        "cases": [c.id for c in selected],
        "provenance": provenance,
        "evaluator": dataset.evaluator_version,
    }

    def coverage(key):
        observations = results + [c | {"status": "SKIPPED"} for c in skipped]
        labels = sorted({c[key] or "system-boundary" for c in observations})
        return {
            value: {
                state: sum(
                    (c[key] or "system-boundary") == value and c["status"] == state
                    for c in observations
                )
                for state in counts
            }
            for value in labels
        }

    report = {
        "schemaVersion": 1,
        "runId": digest(fingerprint),
        "datasetId": dataset.id,
        "datasetVersion": dataset.version,
        "datasetHash": dataset_digest(dataset),
        "gitCommit": git_commit,
        "startedAt": started_at,
        "completedAt": datetime.now(UTC).isoformat(),
        "evaluatorVersion": dataset.evaluator_version,
        "settings": settings_data,
        "configuration": provenance,
        "selection": [c.id for c in selected],
        "caseVersions": {
            c.id: {
                "version": c.version,
                "fixture": c.fixture_revision,
                "agentVersion": c.agent_version,
            }
            for c in selected
        },
        "counts": counts,
        "skippedCases": skipped,
        "coverageByCategory": coverage("category"),
        "coverageByAgent": coverage("agent"),
        "qualityScope": "synthetic_structural_and_extractive_only",
        "metricDefinitionsVersion": "counts-v1",
        "casePassRate": rate,
        "securityGate": "FAILED"
        if security_failures
        else "PARTIAL"
        if critical_filtered
        else "PASSED"
        if any(c.severity == "critical" for c in selected)
        else "UNASSESSED",
        "securityFailures": security_failures,
        "filteredCriticalCases": critical_filtered,
        "gate": "PASSED" if passed else "FAILED",
        "resultsDigest": digest(semantic),
        "cases": results,
        "unavailableMetrics": [
            "real_model_semantics",
            "accent_accuracy",
            "production_latency",
            "actual_provider_cost",
            "human_judgment",
        ],
    }
    report["completion"] = completion(report)
    return report

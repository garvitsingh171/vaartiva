"""Paired comparison rejects incompatible fixtures/scorers instead of averaging them."""

from app.agent_configuration import digest
from app.evaluation.completion import completion


def validate_report(report):
    states = {
        "PASSED",
        "FAILED",
        "ERROR",
        "CANCELLED",
        "UNAVAILABLE",
        "UNSUPPORTED",
        "DISABLED",
        "APPROVAL_BLOCKED",
    }
    if (
        report.get("schemaVersion") != 1
        or not isinstance(report.get("cases"), list)
        or not 1 <= len(report["cases"]) <= 128
    ):
        raise ValueError("Invalid evaluation report")
    cases = report["cases"]
    skipped = report.get("skippedCases", [])
    selected_ids = [c.get("id") for c in cases]
    skipped_ids = [c.get("id") for c in skipped]
    if (
        len(set(selected_ids)) != len(selected_ids)
        or len(set(skipped_ids)) != len(skipped_ids)
        or set(selected_ids) & set(skipped_ids)
    ):
        raise ValueError("Duplicated selected or skipped cases")
    if "completion" in report and report["completion"] != completion(report):
        raise ValueError("Incorrect complete-coverage metadata")
    if [c.get("id") for c in cases] != report.get("selection") or any(
        c.get("status") not in states for c in cases
    ):
        raise ValueError("Invalid case selection")
    if any(
        c["status"] == "PASSED"
        and (not c.get("assertions") or not all(v is True for v in c["assertions"].values()))
        for c in cases
    ):
        raise ValueError("Passing results require assertions")
    expected_counts = {state: sum(c["status"] == state for c in cases) for state in states}
    expected_counts["SKIPPED"] = len(report.get("skippedCases", []))
    if report.get("counts") != expected_counts:
        raise ValueError("Incorrect metric denominators")
    executed = report["counts"]["PASSED"] + report["counts"]["FAILED"]
    rate = report["counts"]["PASSED"] / executed if executed else None
    if rate != report.get("casePassRate") or digest(
        [{k: v for k, v in c.items() if k != "durationMs"} for c in cases]
    ) != report.get("resultsDigest"):
        raise ValueError("Report observation digest mismatch")
    if report.get("gate") == "PASSED" and (
        report.get("securityFailures")
        or any(c["status"] in {"ERROR", "CANCELLED", "UNAVAILABLE"} for c in cases)
        or any(c.get("severity") == "critical" and c["status"] != "PASSED" for c in cases)
    ):
        raise ValueError("Security or infrastructure failure cannot pass")


def compare(baseline: dict, candidate: dict):
    validate_report(baseline)
    validate_report(candidate)
    for field in (
        "schemaVersion",
        "datasetId",
        "datasetVersion",
        "datasetHash",
        "evaluatorVersion",
        "selection",
        "caseVersions",
    ):
        if baseline.get(field) != candidate.get(field):
            raise ValueError("Incompatible evaluation reports")

    def settings(r):
        return {
            k: v
            for k, v in r["settings"].items()
            if k not in {"configuration", "configuration_version"}
        }

    if settings(baseline) != settings(candidate):
        raise ValueError("Incompatible execution settings")
    for agent, old in baseline["configuration"].items():
        new = candidate["configuration"][agent]
        if (old["configurationId"], old["configurationVersion"]) == (
            new["configurationId"],
            new["configurationVersion"],
        ) and old != new:
            raise ValueError("Immutable configuration changed without version")
    before = {c["id"]: c for c in baseline["cases"]}
    after = {c["id"]: c for c in candidate["cases"]}
    newly = [
        i for i in before if before[i]["status"] == "PASSED" and after[i]["status"] != "PASSED"
    ]
    recovered = [
        i for i in before if before[i]["status"] != "PASSED" and after[i]["status"] == "PASSED"
    ]
    old, new = baseline["casePassRate"], candidate["casePassRate"]
    delta = new - old if old is not None and new is not None else None
    regression = delta is None or -delta > candidate["settings"]["maximum_pass_rate_drop"]
    return {
        "baselineRunId": baseline["runId"],
        "candidateRunId": candidate["runId"],
        "baselineCasePassRate": old,
        "candidateCasePassRate": new,
        "absoluteChange": delta,
        "newlyFailed": newly,
        "recovered": recovered,
        "unchangedFailures": [
            i
            for i in before
            if before[i]["status"] in {"FAILED", "ERROR", "CANCELLED", "UNAVAILABLE"}
            and after[i]["status"] in {"FAILED", "ERROR", "CANCELLED", "UNAVAILABLE"}
        ],
        "skippedCases": candidate.get("skippedCases", []),
        "unavailableCases": [
            {"id": c["id"], "status": c["status"]}
            for c in after.values()
            if c["status"] in {"UNSUPPORTED", "DISABLED", "APPROVAL_BLOCKED", "UNAVAILABLE"}
        ],
        "securityFailures": candidate["securityFailures"],
        "unavailableMetrics": candidate["unavailableMetrics"],
        "latencyChangeMs": (
            sum(c["durationMs"] for c in after.values() if c["status"] in {"PASSED", "FAILED"})
            - sum(c["durationMs"] for c in before.values() if c["status"] in {"PASSED", "FAILED"})
            if all(
                "durationMs" in c
                for c in [*before.values(), *after.values()]
                if c["status"] in {"PASSED", "FAILED"}
            )
            and any(c["status"] in {"PASSED", "FAILED"} for c in before.values())
            else None
        ),
        "costChange": None,
        "gate": "PASSED"
        if candidate["gate"] == "PASSED" and not regression and not newly
        else "FAILED",
    }

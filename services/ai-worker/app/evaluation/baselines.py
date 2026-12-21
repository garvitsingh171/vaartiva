"""Version-controlled initial review baselines; checking never rewrites a baseline."""


def verify_manifest(manifest: dict, report: dict):
    if manifest.get("schemaVersion") != 1 or manifest.get("approval") != "INITIAL_REVIEW_BASELINE":
        raise ValueError("Unsupported baseline approval record")
    for field in (
        "datasetId",
        "datasetVersion",
        "datasetHash",
        "evaluatorVersion",
        "caseVersions",
        "selection",
        "resultsDigest",
        "configuration",
        "settings",
    ):
        if manifest.get(field) != report.get(field):
            raise ValueError("Baseline semantic or immutable configuration mismatch")
    return {
        "status": "MATCHED",
        "approval": "INITIAL_REVIEW_BASELINE",
        "historicalQualityClaim": False,
    }

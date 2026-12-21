"""Small safe JSON/Markdown/JUnit reports; never raw outputs or confidential context."""

import json
from pathlib import Path
from xml.etree.ElementTree import Element, SubElement, tostring

from app.evaluation.data import DATA_ROOT


def write_report(report: dict, path: Path):
    resolved = path.resolve()
    if (
        path.suffix != ".json"
        or path.is_symlink()
        or resolved.is_relative_to(DATA_ROOT.resolve())
        or path.exists()
    ):
        raise ValueError(
            "Reports cannot overwrite version-controlled evaluation inputs or existing artifacts"
        )
    path.parent.mkdir(parents=True, exist_ok=True)
    data = json.dumps(report, ensure_ascii=False, indent=2) + "\n"
    if len(data.encode()) > 512000:
        raise ValueError("Report size exceeded")
    for suffix in (".md", ".xml"):
        if path.with_suffix(suffix).exists() or path.with_suffix(suffix).is_symlink():
            raise ValueError("Report sidecar already exists")
    with path.open("x", encoding="utf-8") as stream:
        stream.write(data)
    summary = [
        f"# Evaluation {report['datasetId']} {report['datasetVersion']}",
        f"Gate: {report['gate']}; security: {report['securityGate']}",
        f"Complete dataset coverage: {report['completion']['gate']}",
        "Synthetic local observations; no production quality/cost claim.",
        "",
        "| Case | Boundary | Status |",
        "| --- | --- | --- |",
    ]
    summary.extend(f"| {c['id']} | {c['boundary']} | {c['status']} |" for c in report["cases"])
    summary.extend(f"| {c['id']} | selection | SKIPPED |" for c in report["skippedCases"])
    summary.extend(["", "## Manual and product dependencies", ""])
    if report["completion"]["requirements"]:
        summary.extend(
            f"- {r['id']} ({r['kind']}): {r['action']}"
            for r in report["completion"]["requirements"]
        )
    else:
        summary.append(
            "No unavailable capabilities in this dataset. "
            "Separate baseline/release review still applies."
        )
    path.with_suffix(".md").write_text("\n".join(summary) + "\n")
    root = Element(
        "testsuite",
        name=report["datasetId"],
        tests=str(len(report["cases"]) + len(report.get("skippedCases", [])) + 1),
        failures=str(
            sum(
                c["status"] in {"FAILED", "ERROR", "CANCELLED", "UNAVAILABLE"}
                for c in report["cases"]
            )
            + (report["gate"] != "PASSED")
        ),
        skipped=str(
            sum(
                c["status"] in {"UNSUPPORTED", "DISABLED", "APPROVAL_BLOCKED"}
                for c in report["cases"]
            )
        ),
    )
    for c in report["cases"]:
        item = SubElement(root, "testcase", name=c["id"], classname=c["category"])
        if c["status"] in {"FAILED", "ERROR", "CANCELLED", "UNAVAILABLE"}:
            SubElement(item, "failure", message=c.get("reason", c["status"]))
        elif c["status"] != "PASSED":
            SubElement(item, "skipped", message=c["status"])
    for c in report.get("skippedCases", []):
        item = SubElement(root, "testcase", name=c["id"], classname="selection")
        SubElement(item, "skipped", message="FILTERED")
    root.set(
        "skipped",
        str(
            sum(
                c["status"] in {"UNSUPPORTED", "DISABLED", "APPROVAL_BLOCKED"}
                for c in report["cases"]
            )
            + len(report.get("skippedCases", []))
        ),
    )
    gate = SubElement(root, "testcase", name="required_run_gate", classname="policy")
    if report["gate"] != "PASSED":
        SubElement(gate, "failure", message="Required evaluation gate failed")
    path.with_suffix(".xml").write_bytes(tostring(root, encoding="utf-8", xml_declaration=True))

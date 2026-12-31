"""Generate cross-runtime configuration manifests and evaluation schemas; --check never writes."""

import argparse
import json
import sys
from dataclasses import asdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.agent_configuration import configuration_provenance, configuration_registry  # noqa: E402
from app.agent_registry import default_registry  # noqa: E402
from app.evaluation.contracts import Dataset, ExperimentDefinition  # noqa: E402


def artifacts():
    registry = configuration_registry()
    agents = default_registry()
    definitions = [
        agents.resolve(a, "1.0.0")
        for a in ("knowledge-specialist", "decision-analyst", "meeting-summary")
    ]
    manifest = {
        "schemaVersion": 1,
        "defaults": {d.identifier: configuration_provenance(d) for d in definitions},
        "openai": {
            d.identifier: configuration_provenance(d, "specialized-openai") for d in definitions
        },
        "models": [asdict(m) for m in registry.models.values()],
        "prompts": [
            {
                "id": p.identifier,
                "version": p.version,
                "hash": p.content_hash,
                "status": p.status,
                "variables": p.variables,
            }
            for p in registry.prompts.values()
        ],
        "configurations": [asdict(c) for c in registry.configurations.values()],
        "promotion": "BLOCKED",
    }
    return {
        "src/agent-configurations.json": manifest,
        "evaluation/dataset.v1.schema.json": Dataset.model_json_schema(),
        "evaluation/experiment.v1.schema.json": ExperimentDefinition.model_json_schema(),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[3] / "packages/contracts"
    for name, value in artifacts().items():
        path = root / name
        expected = json.loads(json.dumps(value))
        if args.check:
            if not path.is_file() or json.loads(path.read_text()) != expected:
                raise SystemExit("Evaluation contracts are stale; run scripts/export_evaluation.py")
        else:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(json.dumps(value, indent=2, ensure_ascii=False) + "\n")
    print("Evaluation contracts are current." if args.check else "Exported evaluation contracts.")


if __name__ == "__main__":
    main()

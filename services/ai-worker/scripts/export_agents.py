"""Export worker-owned structured schemas; never hand-edit generated contracts."""

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.agent_registry import default_registry  # noqa: E402

schemas = {
    d.identifier: d.output.model_json_schema()
    for d in default_registry().available(
        frozenset(
            {
                ("knowledge-specialist", "1.0.0"),
                ("decision-analyst", "1.0.0"),
                ("meeting-summary", "1.0.0"),
            }
        )
    )
}
root = Path(__file__).resolve().parents[3]
definitions = {}
registry = default_registry()
for identifier in schemas:
    d = registry.resolve(identifier, "1.0.0")
    definitions[identifier] = {
        "agentId": d.identifier,
        "name": d.name,
        "description": d.description,
        "version": d.version,
        "promptVersion": d.prompt_version,
        "purpose": d.purpose,
        "capabilities": sorted(d.capabilities),
        "contextScopes": sorted(d.scopes),
        "executionMode": d.mode,
        "lifecycle": d.status,
        "providerRequirement": d.provider_requirement,
        "timeoutSeconds": d.timeout_seconds,
        "maxInputBytes": d.max_input_bytes,
        "maxOutputBytes": d.max_output_bytes,
        "maxProviderCalls": d.max_calls,
        "inputSchema": d.input.model_json_schema(),
        "outputSchema": d.output.model_json_schema(),
    }
for filename, artifact in (
    ("agents.schema.json", schemas),
    ("agents.definitions.json", definitions),
):
    path = root / "packages/contracts/src" / filename
    if "--check" in sys.argv:
        if json.loads(path.read_text()) != artifact:
            raise SystemExit("Agent contracts are stale: run scripts/export_agents.py")
    else:
        path.write_text(json.dumps(artifact, indent=2) + "\n")
print("Agent contracts are current." if "--check" in sys.argv else "Exported agent contracts.")

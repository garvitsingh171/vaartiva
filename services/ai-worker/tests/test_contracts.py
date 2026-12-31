import json
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient
from jsonschema import Draft202012Validator, FormatChecker

from app.config import Settings
from app.main import create_app
from scripts.export_openapi import generate_openapi_document, serialize_openapi_document

REPOSITORY_ROOT = Path(__file__).resolve().parents[3]
CONTRACTS_DIRECTORY = REPOSITORY_ROOT / "packages" / "contracts"
OPENAPI_PATH = CONTRACTS_DIRECTORY / "openapi" / "ai-worker.json"


def resolve_openapi_schema(schema: dict[str, Any], components: dict[str, Any]) -> dict[str, Any]:
    reference = schema.get("$ref")
    if reference is not None:
        prefix = "#/components/schemas/"
        assert reference.startswith(prefix), "OpenAPI test only allows local component references"
        component_name = reference.removeprefix(prefix)
        return resolve_openapi_schema(components[component_name], components)

    resolved: dict[str, Any] = {}
    for key, value in schema.items():
        if isinstance(value, dict):
            resolved[key] = resolve_openapi_schema(value, components)
        elif isinstance(value, list):
            resolved[key] = [
                resolve_openapi_schema(item, components) if isinstance(item, dict) else item
                for item in value
            ]
        else:
            resolved[key] = value
    return resolved


def test_health_response_matches_exported_openapi_schema() -> None:
    document = json.loads(OPENAPI_PATH.read_text(encoding="utf-8"))
    assert set(document["paths"]) == {
        "/health",
        "/internal/connectivity",
        "/internal/readiness",
        "/internal/knowledge/readiness",
        "/internal/knowledge/process",
        "/internal/knowledge/embed",
        "/internal/transcription/capabilities",
        "/internal/transcription/start",
        "/internal/assistant/capabilities",
        "/internal/assistant/start",
        "/internal/assistant/stop",
        "/internal/assistant/cancel",
        "/internal/agents/execute",
        "/internal/agents/cancel",
    }
    operation = document["paths"]["/health"]["get"]
    assert operation["operationId"] == "getAiWorkerHealth"
    response_schema = operation["responses"]["200"]["content"]["application/json"]["schema"]
    resolved_schema = resolve_openapi_schema(response_schema, document["components"]["schemas"])
    Draft202012Validator.check_schema(resolved_schema)
    validator = Draft202012Validator(resolved_schema, format_checker=FormatChecker())

    app = create_app(Settings(_env_file=None, ai_worker_env="test"))
    with TestClient(app) as client:
        response = client.get("/health")

    assert response.status_code == 200
    assert response.headers["content-type"] == "application/json"
    assert validator.is_valid(response.json())
    assert response.json() == {"status": "ok", "service": "vaartiva-ai-worker"}


def test_exported_openapi_document_matches_committed_artifact() -> None:
    expected = serialize_openapi_document(generate_openapi_document())
    assert OPENAPI_PATH.read_bytes() == expected


def test_event_schemas_and_shared_fixtures() -> None:
    events_directory = CONTRACTS_DIRECTORY / "events"
    fixtures_directory = CONTRACTS_DIRECTORY / "fixtures"
    envelope = json.loads((events_directory / "envelope.schema.json").read_text(encoding="utf-8"))
    manifest = json.loads((fixtures_directory / "manifest.json").read_text(encoding="utf-8"))
    event_schemas = {
        name: json.loads((events_directory / name).read_text(encoding="utf-8"))
        for name in ("meeting-ended.v1.schema.json", "ai-summary-completed.v1.schema.json")
    }

    Draft202012Validator.check_schema(envelope)
    for schema in event_schemas.values():
        Draft202012Validator.check_schema(schema)

    from referencing import Registry, Resource

    registry = Registry().with_resource(envelope["$id"], Resource.from_contents(envelope))
    for case in manifest["cases"]:
        schema = event_schemas[case["schema"]]
        validator = Draft202012Validator(
            schema,
            registry=registry,
            format_checker=FormatChecker(),
        )
        fixture = json.loads((fixtures_directory / case["file"]).read_text(encoding="utf-8"))
        assert validator.is_valid(fixture) is case["valid"], case["file"]


def test_deliberately_invalid_specversion_fixture_is_rejected() -> None:
    events_directory = CONTRACTS_DIRECTORY / "events"
    fixtures_directory = CONTRACTS_DIRECTORY / "fixtures"
    envelope = json.loads((events_directory / "envelope.schema.json").read_text(encoding="utf-8"))
    manifest = json.loads((fixtures_directory / "manifest.json").read_text(encoding="utf-8"))
    fixture_case = next(
        case for case in manifest["cases"] if case["file"] == "invalid/incorrect-specversion.json"
    )
    schema = json.loads((events_directory / fixture_case["schema"]).read_text(encoding="utf-8"))
    Draft202012Validator.check_schema(schema)

    from referencing import Registry, Resource

    registry = Registry().with_resource(envelope["$id"], Resource.from_contents(envelope))
    validator = Draft202012Validator(schema, registry=registry, format_checker=FormatChecker())
    fixture = json.loads((fixtures_directory / fixture_case["file"]).read_text(encoding="utf-8"))

    assert validator.is_valid(fixture) is False

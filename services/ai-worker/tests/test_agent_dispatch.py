"""Authenticated API dispatch with only synthetic sources and providers."""

import hashlib
import json
import time
from uuid import uuid4

import jwt
import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app


@pytest.fixture
def dispatch(tmp_path):
    key = Ed25519PrivateKey.generate()
    path = tmp_path / "key.pem"
    path.write_bytes(
        key.public_key().public_bytes(
            serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo
        )
    )
    settings = Settings(
        _env_file=None,
        ai_worker_env="test",
        agents_enabled=True,
        assistant_provider="mock",
        service_auth_public_keys={"test": str(path)},
    )
    app = create_app(settings)
    body = {
        "request": {
            "execution_id": str(uuid4()),
            "correlation_id": str(uuid4()),
            "agent_id": "knowledge-specialist",
            "version": "1.0.0",
            "workspace_id": str(uuid4()),
            "meeting_id": None,
            "audience": "private",
            "purpose": "knowledge",
            "payload": {"question": "Synthetic budget?"},
        },
        "sources": [
            {
                "reference": "source-0",
                "text": "Synthetic budget 10",
                "evidence": {
                    "type": "DOCUMENT_VERSION",
                    "documentId": str(uuid4()),
                    "citation": {
                        "versionId": str(uuid4()),
                        "runId": str(uuid4()),
                        "block": 0,
                        "start": 0,
                        "end": 19,
                    },
                },
            }
        ],
        "expires_at": time.time() + 30,
    }

    def send(body, *, signed=None, scope="agents:execute", path="/internal/agents/execute"):
        encoded = json.dumps(body).encode()
        now = int(time.time())
        token = jwt.encode(
            {
                "iss": "vaartiva-api",
                "sub": "vaartiva-api",
                "aud": "vaartiva-ai-worker",
                "iat": now,
                "nbf": now,
                "exp": now + 60,
                "jti": str(uuid4()),
                "purpose": "service-auth",
                "scope": [scope],
                "bodySha256": hashlib.sha256(encoded if signed is None else signed).hexdigest(),
            },
            key,
            algorithm="EdDSA",
            headers={"typ": "vaartiva-service+jwt", "kid": "test"},
        )
        with TestClient(app) as client:
            return client.post(
                path,
                content=encoded,
                headers={"Authorization": "Bearer " + token},
            )

    return app, body, send


def test_bound_dispatch_and_simulation(dispatch):
    app, body, send = dispatch
    response = send(body)
    assert response.status_code == 200, response.text
    assert response.json()["simulation"] is True
    assert response.json()["execution_id"] == body["request"]["execution_id"]
    assert response.json()["output"]["claims"][0]["evidence"] == ["source-0"]


@pytest.mark.parametrize(
    "change,expected",
    [
        ("tamper", 401),
        ("scope", 403),
        ("version", 422),
        ("expired", 403),
        ("transcript", 400),
        ("disabled", 503),
        ("audience", 422),
    ],
)
def test_dispatch_rejection(dispatch, change, expected):
    app, body, send = dispatch
    options = {}
    if change == "tamper":
        options["signed"] = b"different job"
    elif change == "scope":
        options["scope"] = "internal:connectivity"
    elif change == "version":
        body["request"]["version"] = "9.0.0"
    elif change == "expired":
        body["expires_at"] = time.time() - 1
    elif change == "transcript":
        body["sources"][0]["evidence"]["type"] = "TRANSCRIPT_SEGMENT"
    elif change == "audience":
        body["request"]["audience"] = "meeting"
    elif change == "disabled":
        app.state.settings.agents_enabled = False
    assert send(body, **options).status_code == expected


def test_production_activation_rejected():
    with pytest.raises(ValueError):
        Settings(_env_file=None, ai_worker_env="production", agents_enabled=True)


def test_duplicate_dispatch_is_fenced(dispatch):
    _, body, send = dispatch
    assert send(body).status_code == 200
    assert send(body).status_code == 409


def test_cancellation_before_dispatch_is_preserved(dispatch):
    _, body, send = dispatch
    cancel = {"execution_id": body["request"]["execution_id"]}
    assert send(cancel, path="/internal/agents/cancel").status_code == 200
    response = send(body)
    assert response.status_code == 422
    assert response.json()["detail"] == "CANCELLED"


def test_test_environment_cannot_activate_real_agent_processing():
    with pytest.raises(ValueError):
        Settings(
            _env_file=None, ai_worker_env="test", agents_enabled=True, assistant_provider="google"
        )


def test_signed_global_profile_is_pinned_and_cannot_silently_fall_back(dispatch):
    # This runs both paths with the fixture's injected local source echo.
    app, body, send = dispatch
    body["configuration_id"] = "specialized-openai"
    assert send(body).status_code == 403
    app.state.settings.assistant_provider = "openai"
    response = send(body)
    assert response.status_code == 200, response.text
    configuration = response.json()["configuration"]
    assert configuration["providerId"] == "openai"
    assert configuration["modelId"] == "gpt-6-luna"
    assert configuration["region"] == "global"
    body["configuration_id"] = "specialized-baseline"
    assert send(body).status_code == 403

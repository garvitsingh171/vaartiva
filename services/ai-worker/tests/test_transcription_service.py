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
def service(tmp_path):
    key = Ed25519PrivateKey.generate()
    path = tmp_path / "public.pem"
    path.write_bytes(
        key.public_key().public_bytes(
            serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo
        )
    )
    app = create_app(
        Settings(
            _env_file=None,
            ai_worker_env="test",
            service_auth_public_keys={"speech-test": str(path)},
        )
    )

    def token(scope="transcription:manage", digest=None):
        now = int(time.time())
        claims = {
            "iss": "vaartiva-api",
            "sub": "vaartiva-api",
            "aud": "vaartiva-ai-worker",
            "iat": now,
            "nbf": now,
            "exp": now + 60,
            "jti": str(uuid4()),
            "purpose": "service-auth",
            "scope": [scope],
        }
        if digest is not None:
            claims["bodySha256"] = digest
        return jwt.encode(
            claims,
            key,
            algorithm="EdDSA",
            headers={"typ": "vaartiva-service+jwt", "kid": "speech-test"},
        )

    return app, token


def test_provider_disabled_is_honest_and_service_capabilities_are_separate(service):
    app, token = service
    with TestClient(app) as client:
        path = "/internal/transcription/capabilities"
        assert client.get(path).status_code == 401
        assert (
            client.get(
                path, headers={"authorization": "Bearer " + token("internal:connectivity")}
            ).status_code
            == 403
        )
        response = client.get(path, headers={"authorization": "Bearer " + token()})
        assert response.status_code == 200
        assert response.json()["available"] is False
        assert response.json()["providerId"] is None
        assert response.json()["activeStreams"] == 0
        assert (
            client.get(
                "/internal/connectivity", headers={"authorization": "Bearer " + token()}
            ).status_code
            == 403
        )


def test_capture_job_requires_body_binding_and_does_not_echo_tokens(service):
    app, token = service
    body = json.dumps(
        {
            "sessionId": str(uuid4()),
            "requestRevision": 1,
            "captureGrant": "private-grant",
            "mediaUrl": "wss://media.test",
            "mediaToken": "private-media-token",
        }
    ).encode()
    with TestClient(app) as client:
        path = "/internal/transcription/start"
        assert (
            client.post(
                path, content=body, headers={"authorization": "Bearer " + token()}
            ).status_code
            == 401
        )
        response = client.post(
            path, content=body, headers={"authorization": "Bearer " + token(digest="a" * 64)}
        )
        assert response.status_code == 403 and "private" not in response.text
        response = client.post(
            path,
            content=body,
            headers={"authorization": "Bearer " + token(digest=hashlib.sha256(body).hexdigest())},
        )
        assert response.status_code == 503 and "private" not in response.text
        invalid = body[:-1] + b',"unexpected":"private"}'
        response = client.post(
            path,
            content=invalid,
            headers={
                "authorization": "Bearer " + token(digest=hashlib.sha256(invalid).hexdigest())
            },
        )
        assert response.status_code == 400 and "private" not in response.text


def test_speech_activation_fails_closed_without_credentials_or_approved_adapter():
    with pytest.raises(ValueError):
        Settings(_env_file=None, transcription_enabled=True)
    configured = Settings(
        _env_file=None,
        transcription_enabled=True,
        transcription_api_url="http://api.test",
        transcription_livekit_url="ws://media.test",
        transcript_producer_key="synthetic-service-key-at-least-32-characters",
    )
    with pytest.raises(ValueError, match="approved provider"):
        create_app(configured)
    with pytest.raises(ValueError):
        Settings(
            _env_file=None,
            ai_worker_env="production",
            transcription_enabled=True,
            transcription_api_url="http://api.test",
            transcription_livekit_url="ws://media.test",
            transcript_producer_key="synthetic-service-key-at-least-32-characters",
        )

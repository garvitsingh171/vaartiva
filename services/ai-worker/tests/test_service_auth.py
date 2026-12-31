import json
import time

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
            _env_file=None, ai_worker_env="test", service_auth_public_keys={"key-1": str(path)}
        )
    )
    return key, app


def token(key, **changes):
    now = int(time.time())
    claims = dict(
        iss="vaartiva-api",
        sub="vaartiva-api",
        aud="vaartiva-ai-worker",
        iat=now,
        nbf=now,
        exp=now + 60,
        jti="test-id",
        purpose="service-auth",
        scope=["internal:connectivity"],
    )
    claims.update(changes)
    return jwt.encode(
        claims, key, algorithm="EdDSA", headers={"typ": "vaartiva-service+jwt", "kid": "key-1"}
    )


def test_valid_and_public_health(service):
    key, app = service
    with TestClient(app) as client:
        assert client.get("/health").status_code == 200
        assert client.get("/internal/connectivity").status_code == 401
        assert (
            client.get(
                "/internal/connectivity", headers={"Authorization": "Bearer " + token(key)}
            ).status_code
            == 200
        )
        client.cookies.set("session", token(key))
        assert client.get("/internal/connectivity").status_code == 401


@pytest.mark.parametrize(
    "changes,status",
    [
        ({"aud": "other"}, 401),
        ({"sub": "other"}, 401),
        ({"iss": "other"}, 401),
        ({"purpose": "guest"}, 401),
        ({"scope": []}, 403),
        ({"scope": ["admin:*"]}, 401),
        ({"exp": 1}, 401),
        ({"exp": 9999999999}, 401),
        ({"iat": "12"}, 401),
    ],
)
def test_invalid_claims(service, changes, status):
    key, app = service
    with TestClient(app) as client:
        assert (
            client.get(
                "/internal/connectivity",
                headers={"Authorization": "Bearer " + token(key, **changes)},
            ).status_code
            == status
        )


def test_wrong_key_and_malformed(service):
    _, app = service
    with TestClient(app) as client:
        for credential in [token(Ed25519PrivateKey.generate()), "abc", "x" * 8200]:
            assert (
                client.get(
                    "/internal/connectivity", headers={"Authorization": "Bearer " + credential}
                ).status_code
                == 401
            )


def test_security_failures_emit_sanitized_structured_logs(service, caplog):
    key, app = service
    invalid_token = token(Ed25519PrivateKey.generate())
    with TestClient(app) as client:
        assert (
            client.get(
                "/internal/connectivity", headers={"Authorization": "Bearer " + invalid_token}
            ).status_code
            == 401
        )
        assert (
            client.get(
                "/internal/connectivity",
                headers={"Authorization": "Bearer " + token(key, scope=[])},
            ).status_code
            == 403
        )
    records = [
        json.loads(record.message)
        for record in caplog.records
        if record.name == "vaartiva.security"
    ]
    assert [record["event"] for record in records] == [
        "service.authentication.failed",
        "service.authorization.denied",
    ]
    assert "actorServiceId" not in records[0]
    assert records[1]["actorServiceId"] == "vaartiva-api"
    assert all("requestId" in record for record in records)
    assert all(invalid_token not in record.message for record in caplog.records)


def test_production_requires_keys():
    with pytest.raises(ValueError):
        create_app(Settings(_env_file=None, ai_worker_env="production"))


def test_typescript_signer_interoperability(tmp_path):
    import subprocess
    from pathlib import Path

    key = Ed25519PrivateKey.generate()
    private_path = tmp_path / "private.pem"
    public_path = tmp_path / "public.pem"
    private_path.write_bytes(
        key.private_bytes(
            serialization.Encoding.PEM,
            serialization.PrivateFormat.PKCS8,
            serialization.NoEncryption(),
        )
    )
    public_path.write_bytes(
        key.public_key().public_bytes(
            serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo
        )
    )
    root = Path(__file__).resolve().parents[3]
    result = subprocess.run(
        [
            "node",
            "--import",
            "tsx",
            "--input-type=module",
            "-e",
            'import {signWorkerToken} from "./src/integrations/ai-worker/client.ts"; '
            'process.stdout.write(await signWorkerToken({url:"http://127.0.0.1",'
            'keyId:"key-1",privateKeyFile:process.argv[1],production:false}));',
            str(private_path),
        ],
        cwd=root / "apps/api",
        check=True,
        capture_output=True,
        text=True,
    )
    app = create_app(
        Settings(
            _env_file=None,
            ai_worker_env="test",
            service_auth_public_keys={"key-1": str(public_path)},
        )
    )
    with TestClient(app) as client:
        assert (
            client.get(
                "/internal/connectivity", headers={"Authorization": "Bearer " + result.stdout}
            ).status_code
            == 200
        )


@pytest.mark.parametrize(
    "header",
    [
        {"kid": "unknown"},
        {"typ": "JWT"},
        {"jku": "https://example.invalid/keys"},
        {"jwk": {"kty": "OKP"}},
        {"x5u": "https://example.invalid/key"},
    ],
)
def test_untrusted_headers_are_rejected(service, header):
    key, app = service
    now = int(time.time())
    claims = dict(
        iss="vaartiva-api",
        sub="vaartiva-api",
        aud="vaartiva-ai-worker",
        iat=now,
        nbf=now,
        exp=now + 60,
        jti="test",
        purpose="service-auth",
        scope=["internal:connectivity"],
    )
    headers = {"kid": "key-1", "typ": "vaartiva-service+jwt", **header}
    signed = jwt.encode(claims, key, algorithm="EdDSA", headers=headers)
    with TestClient(app) as client:
        assert (
            client.get(
                "/internal/connectivity", headers={"Authorization": "Bearer " + signed}
            ).status_code
            == 401
        )


def test_rotation_accepts_only_configured_keys(tmp_path):
    keys = [Ed25519PrivateKey.generate(), Ed25519PrivateKey.generate()]
    paths = []
    for index, key in enumerate(keys):
        path = tmp_path / f"{index}.pem"
        path.write_bytes(
            key.public_key().public_bytes(
                serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo
            )
        )
        paths.append(str(path))
    app = create_app(
        Settings(
            _env_file=None,
            ai_worker_env="test",
            service_auth_public_keys={"key-1": paths[0], "key-2": paths[1]},
        )
    )
    now = int(time.time())
    claims = dict(
        iss="vaartiva-api",
        sub="vaartiva-api",
        aud="vaartiva-ai-worker",
        iat=now,
        nbf=now,
        exp=now + 60,
        jti="test",
        purpose="service-auth",
        scope=["internal:connectivity"],
    )
    with TestClient(app) as client:
        for index, key in enumerate(keys):
            signed = jwt.encode(
                claims,
                key,
                algorithm="EdDSA",
                headers={"kid": f"key-{index + 1}", "typ": "vaartiva-service+jwt"},
            )
            assert (
                client.get(
                    "/internal/connectivity", headers={"Authorization": "Bearer " + signed}
                ).status_code
                == 200
            )
        signed = jwt.encode(
            claims,
            keys[0],
            algorithm="EdDSA",
            headers={"kid": "key-2", "typ": "vaartiva-service+jwt"},
        )
        assert (
            client.get(
                "/internal/connectivity", headers={"Authorization": "Bearer " + signed}
            ).status_code
            == 401
        )


def test_real_http_with_typescript_client(tmp_path):
    import os
    import socket
    import subprocess
    from pathlib import Path

    import httpx

    root = Path(__file__).resolve().parents[3]
    key = Ed25519PrivateKey.generate()
    private_path = tmp_path / "private.pem"
    public_path = tmp_path / "public.pem"
    private_path.write_bytes(
        key.private_bytes(
            serialization.Encoding.PEM,
            serialization.PrivateFormat.PKCS8,
            serialization.NoEncryption(),
        )
    )
    public_path.write_bytes(
        key.public_key().public_bytes(
            serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo
        )
    )
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    base = f"http://127.0.0.1:{port}"
    env = {
        **os.environ,
        "AI_WORKER_ENV": "test",
        # The connectivity subprocess must not inherit optional local providers
        # or self-service authorization from the developer's ignored .env.
        "AI_LOCAL_SYNTHETIC_AUTHORIZATION": "disabled",
        "ASSISTANT_ENABLED": "false",
        "ASSISTANT_PROVIDER": "disabled",
        "TRANSCRIPTION_ENABLED": "false",
        "KNOWLEDGE_PROCESSING_ENABLED": "false",
        "EMBEDDING_ENABLED": "false",
        "AGENTS_ENABLED": "false",
        "FACILITATION_ENABLED": "false",
        "SERVICE_AUTH_PUBLIC_KEYS": '{"key-1":"' + str(public_path) + '"}',
    }
    worker = subprocess.Popen(
        [
            str(root / "services/ai-worker/.venv/bin/python"),
            "-m",
            "uvicorn",
            "app.main:create_app",
            "--app-dir",
            str(root / "services/ai-worker"),
            "--factory",
            "--host",
            "127.0.0.1",
            "--port",
            str(port),
        ],
        # Pydantic merges dictionary keys across settings sources; overriding
        # SERVICE_AUTH_PUBLIC_KEYS alone cannot erase container-only .env keys.
        cwd=tmp_path,
        env=env,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    try:
        for _ in range(100):
            try:
                if httpx.get(base + "/health", timeout=0.3).status_code == 200:
                    break
            except httpx.TransportError:
                time.sleep(0.05)
        else:
            pytest.fail("Worker failed to start")
        assert httpx.get(base + "/internal/connectivity").status_code == 401
        cases = [
            ({"aud": "wrong"}, 401),
            ({"scope": []}, 403),
            ({"sub": "wrong"}, 401),
            ({"exp": 1}, 401),
        ]
        for claims, status in cases:
            assert (
                httpx.get(
                    base + "/internal/connectivity",
                    headers={"Authorization": "Bearer " + token(key, **claims)},
                ).status_code
                == status
            )
        assert (
            httpx.get(
                base + "/internal/connectivity",
                headers={"Authorization": "Bearer " + token(Ed25519PrivateKey.generate())},
            ).status_code
            == 401
        )
        client_env = {
            **os.environ,
            "AI_WORKER_INTERNAL_URL": base,
            "SERVICE_AUTH_KEY_ID": "key-1",
            "SERVICE_AUTH_PRIVATE_KEY_FILE": str(private_path),
        }
        result = subprocess.run(
            ["node", "--import", "tsx", "scripts/smoke-ai-worker.ts"],
            cwd=root / "apps/api",
            env=client_env,
            capture_output=True,
            text=True,
            timeout=10,
        )
        assert result.returncode == 0, result.stderr
        assert "succeeded" in result.stdout
    finally:
        worker.terminate()
        worker.wait(timeout=10)


def test_knowledge_job_is_bound_to_exact_body_and_narrow_capability(service):
    import hashlib

    key, app = service
    app.state.settings.knowledge_processing_enabled = True
    body = b'{"objectKey":"must-not-be-processed","privateText":"never-echo-this"}'
    digest = hashlib.sha256(body).hexdigest()
    with TestClient(app) as client:
        path = "/internal/knowledge/process"
        ordinary = client.post(
            path, content=body, headers={"Authorization": "Bearer " + token(key)}
        )
        assert ordinary.status_code == 403
        unbound = client.post(
            path,
            content=body,
            headers={"Authorization": "Bearer " + token(key, scope=["knowledge:process"])},
        )
        assert unbound.status_code == 401
        changed = client.post(
            path,
            content=body,
            headers={
                "Authorization": "Bearer "
                + token(key, scope=["knowledge:process"], bodySha256="0" * 64)
            },
        )
        assert changed.status_code == 401
        invalid = client.post(
            path,
            content=body,
            headers={
                "Authorization": "Bearer "
                + token(key, scope=["knowledge:process"], bodySha256=digest)
            },
        )
        assert invalid.status_code == 400
        assert "never-echo-this" not in invalid.text
        assert "must-not-be-processed" not in invalid.text
        assert (
            client.get(
                "/internal/connectivity",
                headers={
                    "Authorization": "Bearer "
                    + token(key, scope=["knowledge:process"], bodySha256=digest)
                },
            ).status_code
            == 403
        )


def test_processing_deadline_kills_and_reaps_the_child(service, monkeypatch):
    import asyncio
    import base64
    import hashlib
    import sys
    from uuid import uuid4

    key, app = service
    app.state.settings.knowledge_processing_enabled = True
    app.state.settings.knowledge_process_timeout_seconds = 5
    original = asyncio.create_subprocess_exec
    children = []

    async def delayed(*_args, **kwargs):
        child = await original(sys.executable, "-c", "import time; time.sleep(10)", **kwargs)
        children.append(child)
        return child

    monkeypatch.setattr(asyncio, "create_subprocess_exec", delayed)
    data = b"Deadline test"
    body = json.dumps(
        {
            "versionId": str(uuid4()),
            "sha256": hashlib.sha256(data).hexdigest(),
            "contentType": "text/plain",
            "content": base64.b64encode(data).decode(),
            "config": {
                "algorithm": "vaartiva-text-v1",
                "targetChars": 96,
                "maxChars": 128,
                "overlapChars": 16,
            },
        }
    ).encode()
    bearer = token(key, scope=["knowledge:process"], bodySha256=hashlib.sha256(body).hexdigest())
    with TestClient(app) as client:
        response = client.post(
            "/internal/knowledge/process",
            content=body,
            headers={"Authorization": "Bearer " + bearer},
        )
    assert response.status_code == 422
    assert response.json() == {"detail": "EXTRACTION_TIMEOUT"}
    assert children[0].returncode is not None


def test_embedding_capability_body_binding_policy_and_disabled_default(service, monkeypatch):
    import hashlib

    from app.embeddings import DIMENSIONS, EmbeddingResult

    key, app = service
    body = json.dumps(
        {
            "requestId": "00000000-0000-4000-8000-000000000001",
            "configuration": "openai-small-1536-v1",
            "policyVersion": "APPROVED-EU-TEST",
            "purpose": "QUERY",
            "texts": ["private query"],
        }
    ).encode()
    digest = hashlib.sha256(body).hexdigest()
    called = []

    async def controlled_provider(self, texts, purpose):
        called.append((texts, purpose))
        return EmbeddingResult([[1.0] + [0.0] * (DIMENSIONS - 1)], 2)

    monkeypatch.setattr("app.routes.embeddings.OpenAIEmbeddingProvider.embed", controlled_provider)
    with TestClient(app) as client:

        def request(**claims):
            return client.post(
                "/internal/knowledge/embed",
                content=body,
                headers={
                    "Authorization": "Bearer "
                    + token(key, **{"scope": ["knowledge:embed"], "bodySha256": digest, **claims})
                },
            )

        assert request().status_code == 503
        app.state.settings.embedding_enabled = True
        app.state.settings.embedding_openai_region = "eu"
        app.state.settings.embedding_approved_policy_version = "APPROVED-EU-TEST"
        from pydantic import SecretStr

        app.state.settings.embedding_openai_api_key = SecretStr("test-only")
        assert request(bodySha256="0" * 64).status_code == 401
        app.state.settings.embedding_approved_policy_version = "APPROVED-EU-OTHER"
        assert request().status_code == 403
        app.state.settings.embedding_approved_policy_version = "APPROVED-EU-TEST"
        response = request()
        assert response.status_code == 200
        assert response.json()["dimensions"] == DIMENSIONS
        assert called == [(["private query"], "QUERY")]
        assert (
            client.post(
                "/internal/knowledge/embed",
                content=body,
                headers={
                    "Authorization": "Bearer "
                    + token(key, scope=["knowledge:process"], bodySha256=digest)
                },
            ).status_code
            == 403
        )


def test_readiness_requires_signed_connectivity_and_never_scans_when_disabled(service, monkeypatch):
    from app.routes import knowledge

    key, app = service
    probes = []

    async def probe(host, port):
        probes.append((host, port))
        return False

    monkeypatch.setattr(knowledge, "scanner_ready", probe)
    with TestClient(app) as client:
        path = "/internal/knowledge/readiness"
        headers = {"Authorization": "Bearer " + token(key)}
        assert client.get(path).status_code == 401
        assert (
            client.get(
                path,
                headers={"Authorization": "Bearer " + token(key, scope=["transcription:manage"])},
            ).status_code
            == 403
        )
        result = client.get(path, headers=headers).json()
        assert result == {"enabled": False, "scannerReady": False, "maxBytes": 10485760}
        assert not probes
        app.state.settings.knowledge_processing_enabled = True
        assert client.get(path, headers=headers).json()["scannerReady"] is False
        assert len(probes) == 1


@pytest.mark.parametrize("answer,ready", [(b"PONG\0", True), (b"ERROR", False), (b"", False)])
def test_scanner_probe_checks_the_protocol(answer, ready):
    import asyncio

    from app.routes.knowledge import scanner_ready

    async def run():
        async def respond(reader, writer):
            assert await reader.readexactly(6) == b"zPING\0"
            writer.write(answer)
            await writer.drain()
            writer.close()

        async with await asyncio.start_server(respond, "127.0.0.1", 0) as server:
            port = server.sockets[0].getsockname()[1]
            assert await scanner_ready("127.0.0.1", port) is ready

    asyncio.run(run())


def test_embedding_revision_binds_project_and_expiry_and_readiness_is_private(service, monkeypatch):
    import hashlib
    from datetime import UTC, datetime, timedelta

    import httpx
    from pydantic import SecretStr

    from app.embeddings import DIMENSIONS, MODEL, OpenAIEmbeddingProvider

    key, app = service
    settings = app.state.settings
    settings.embedding_enabled = True
    settings.embedding_openai_region = "eu"
    settings.embedding_openai_project_id = "proj_fictional"
    settings.embedding_openai_api_key = SecretStr("dummy-never-disclosed")
    settings.embedding_approved_policy_version = "APPROVED-EU-FICTIONAL"
    calls = []

    def respond(request):
        assert request.url == "https://eu.api.openai.com/v1/embeddings"
        calls.append(request.headers["OpenAI-Project"])
        return httpx.Response(
            200,
            json={
                "model": MODEL,
                "usage": {"prompt_tokens": 2},
                "data": [{"index": 0, "embedding": [1.0] + [0.0] * (DIMENSIONS - 1)}],
            },
        )

    def make_provider(*args, **kwargs):
        return OpenAIEmbeddingProvider(*args, **kwargs, transport=httpx.MockTransport(respond))

    monkeypatch.setattr("app.routes.embeddings.OpenAIEmbeddingProvider", make_provider)
    with TestClient(app) as client:

        def post(**replacements):
            body = json.dumps(
                {
                    "requestId": "00000000-0000-4000-8000-000000000001",
                    "configuration": "openai-small-1536-v1",
                    "policyVersion": "APPROVED-EU-FICTIONAL",
                    "purpose": "QUERY",
                    "texts": ["fictional query"],
                    "projectId": "proj_fictional",
                    "approvalExpiresAt": (datetime.now(UTC) + timedelta(minutes=2)).isoformat(),
                    **replacements,
                }
            ).encode()
            signed = token(
                key, scope=["knowledge:embed"], bodySha256=hashlib.sha256(body).hexdigest()
            )
            return client.post(
                "/internal/knowledge/embed",
                content=body,
                headers={"Authorization": "Bearer " + signed},
            )

        assert post(projectId="proj_other").status_code == 403
        assert post(approvalExpiresAt="2000-01-01T00:00:00Z").status_code == 403
        assert post(approvalExpiresAt=None).status_code == 403
        assert calls == []
        assert post().status_code == 200
        assert calls == ["proj_fictional"]
        assert client.get("/internal/readiness").status_code == 401
        response = client.get(
            "/internal/readiness", headers={"Authorization": "Bearer " + token(key)}
        )
        assert response.status_code == 200
        assert response.json()["embedding"]["region"] == "eu"
        assert response.json()["embedding"]["credentialsConfigured"] is True
        assert response.json()["providerAccess"] == "UNVERIFIED"
        for private in ["dummy-never-disclosed", "proj_fictional", "APPROVED-EU-FICTIONAL"]:
            assert private not in response.text

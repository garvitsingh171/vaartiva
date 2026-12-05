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
        assert (
            client.get("/internal/connectivity", cookies={"session": token(key)}).status_code == 401
        )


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
        "SERVICE_AUTH_PUBLIC_KEYS": '{"key-1":"' + str(public_path) + '"}',
    }
    worker = subprocess.Popen(
        [
            str(root / "services/ai-worker/.venv/bin/python"),
            "-m",
            "uvicorn",
            "app.main:create_app",
            "--factory",
            "--host",
            "127.0.0.1",
            "--port",
            str(port),
        ],
        cwd=root / "services/ai-worker",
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

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app


def test_unknown_route_returns_not_found() -> None:
    app = create_app(Settings(_env_file=None, ai_worker_env="test"))

    with TestClient(app) as client:
        response = client.get("/missing")

    assert response.status_code == 404


def test_unsupported_method_returns_method_not_allowed() -> None:
    app = create_app(Settings(_env_file=None, ai_worker_env="test"))

    with TestClient(app) as client:
        response = client.post("/health")

    assert response.status_code == 405


def test_factory_creates_independent_applications() -> None:
    development_app = create_app(Settings(_env_file=None, ai_worker_env="development"))
    production_app = create_app(Settings(_env_file=None, ai_worker_env="test"))

    assert development_app is not production_app
    assert development_app.state.settings.ai_worker_env == "development"
    assert production_app.state.settings.ai_worker_env == "test"


def test_development_exposes_openapi_and_interactive_docs() -> None:
    app = create_app(Settings(_env_file=None, ai_worker_env="development"))

    with TestClient(app) as client:
        openapi_response = client.get("/openapi.json")
        docs_response = client.get("/docs")
        redoc_response = client.get("/redoc")

    assert openapi_response.status_code == 200
    assert "/health" in openapi_response.json()["paths"]
    assert docs_response.status_code == 200
    assert redoc_response.status_code == 200


def test_production_disables_documentation_endpoints(tmp_path) -> None:
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

    key = Ed25519PrivateKey.generate().public_key()
    path = tmp_path / "public.pem"
    path.write_bytes(
        key.public_bytes(
            serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo
        )
    )
    app = create_app(
        Settings(
            _env_file=None, ai_worker_env="production", service_auth_public_keys={"test": str(path)}
        )
    )

    with TestClient(app) as client:
        responses = [client.get(path) for path in ("/docs", "/redoc", "/openapi.json")]

    assert [response.status_code for response in responses] == [404, 404, 404]


def create_internal_error_app() -> FastAPI:
    app = FastAPI(debug=False)

    @app.get("/internal-error")
    async def internal_error() -> None:
        raise RuntimeError("sensitive internal failure detail")

    return app


def test_unexpected_errors_do_not_expose_internal_details() -> None:
    app = create_internal_error_app()

    with TestClient(app, raise_server_exceptions=False) as client:
        response = client.get("/internal-error")

    assert response.status_code == 500
    assert "sensitive internal failure detail" not in response.text
    assert "Traceback" not in response.text

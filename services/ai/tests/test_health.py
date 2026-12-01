from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app


def test_health_returns_stable_json_contract() -> None:
    app = create_app(Settings(_env_file=None, ai_worker_env="test"))

    with TestClient(app) as client:
        response = client.get("/health")

    assert response.status_code == 200
    assert response.headers["content-type"] == "application/json"
    assert response.json() == {"status": "ok", "service": "vaartiva-ai-worker"}

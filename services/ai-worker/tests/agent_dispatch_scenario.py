"""API/PostgreSQL acceptance transport: synthetic body through real worker auth."""

import json
import sys

from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app

payload = json.load(sys.stdin)
app = create_app(
    Settings(
        _env_file=None,
        ai_worker_env="test",
        agents_enabled=True,
        assistant_provider="mock",
        service_auth_public_keys={"test-key": payload["key"]},
    )
)
with TestClient(app) as client:
    response = client.post(
        "/internal/agents/execute",
        content=payload["body"],
        headers={"Authorization": payload["authorization"]},
    )
    print(json.dumps({"status": response.status_code, "body": response.json()}))

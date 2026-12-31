import hashlib
import json
from uuid import uuid4

from fastapi.testclient import TestClient

pytest_plugins = ["test_transcription_service"]


def test_assistant_capability_is_separate_and_disabled_by_default(service):
    app, token = service
    with TestClient(app) as client:
        path = "/internal/assistant/capabilities"
        assert client.get(path).status_code == 401
        assert client.get(path, headers={"authorization": "Bearer " + token()}).status_code == 403
        result = client.get(path, headers={"authorization": "Bearer " + token("assistant:manage")})
        assert result.status_code == 200
        assert result.json() == {
            "available": False,
            "providerId": None,
            "model": None,
            "deploymentId": None,
            "voiceRegion": None,
            "voiceModel": None,
            "voiceAvailable": False,
            "voiceConfigured": False,
            "configured": False,
            "runtimeEnabled": False,
            "localSyntheticAuthorized": False,
            "facilitationAvailable": False,
        }
        assert (
            client.get(
                "/internal/transcription/capabilities",
                headers={"authorization": "Bearer " + token("assistant:manage")},
            ).status_code
            == 403
        )


def test_dispatch_body_binding_validation_and_no_secret_echo(service):
    app, token = service
    sid = str(uuid4())
    body = json.dumps(
        {
            "sessionId": sid,
            "dispatchId": str(uuid4()),
            "generation": 1,
            "identity": f"ai_{sid}_1",
            "roomName": "synthetic-room",
            "providerId": "synthetic-test",
            "mediaUrl": "ws://media.test",
            "mediaToken": "private-media",
            "grant": "private-grant",
        }
    )
    with TestClient(app) as client:
        path = "/internal/assistant/start"
        assert (
            client.post(
                path, content=body, headers={"authorization": "Bearer " + token("assistant:manage")}
            ).status_code
            == 401
        )
        rejected = client.post(
            path,
            content=body,
            headers={"authorization": "Bearer " + token("assistant:manage", digest="a" * 64)},
        )
        assert rejected.status_code == 403 and "private" not in rejected.text
        result = client.post(
            path,
            content=body,
            headers={
                "authorization": "Bearer "
                + token("assistant:manage", digest=hashlib.sha256(body.encode()).hexdigest())
            },
        )
        assert result.status_code == 503 and "private" not in result.text
        invalid = body[:-1] + ',"permissions":"private"}'
        result = client.post(
            path,
            content=invalid,
            headers={
                "authorization": "Bearer "
                + token("assistant:manage", digest=hashlib.sha256(invalid.encode()).hexdigest())
            },
        )
        assert result.status_code == 400 and "private" not in result.text


def test_stop_is_body_bound_scoped_and_idempotent(service):
    app, token = service
    body = json.dumps({"sessionId": str(uuid4()), "dispatchId": str(uuid4()), "generation": 1})
    digest = hashlib.sha256(body.encode()).hexdigest()
    with TestClient(app) as client:
        path = "/internal/assistant/stop"
        assert client.post(path, content=body).status_code == 401
        assert (
            client.post(
                path,
                content=body,
                headers={"authorization": "Bearer " + token("transcription:manage", digest=digest)},
            ).status_code
            == 403
        )
        headers = {"authorization": "Bearer " + token("assistant:manage", digest=digest)}
        result = client.post(path, content=body, headers=headers)
        assert result.status_code == 200 and result.json()["status"] == "STOPPED"
        assert client.post(path, content=body, headers=headers).status_code == 200
        assert client.post(path, content=body + " ", headers=headers).status_code == 403


def test_turn_cancellation_is_body_bound_scoped_and_idempotent(service):
    app, token = service
    rid = str(uuid4())
    body = json.dumps(
        {"sessionId": str(uuid4()), "dispatchId": str(uuid4()), "generation": 1, "requestId": rid}
    )
    digest = hashlib.sha256(body.encode()).hexdigest()
    with TestClient(app) as client:
        path = "/internal/assistant/cancel"
        assert client.post(path, content=body).status_code == 401
        denied = {"authorization": "Bearer " + token("transcription:manage", digest=digest)}
        assert client.post(path, content=body, headers=denied).status_code == 403
        headers = {"authorization": "Bearer " + token("assistant:manage", digest=digest)}
        for _ in range(2):
            assert client.post(path, content=body, headers=headers).json() == {
                "status": "CANCELLED",
                "requestId": rid,
            }
        assert client.post(path, content=body + " ", headers=headers).status_code == 403

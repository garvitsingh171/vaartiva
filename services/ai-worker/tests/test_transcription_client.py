import asyncio
import json
from types import SimpleNamespace
from uuid import uuid4

import httpx
import pytest
from test_transcription import lease

from app import transcription_client
from app.transcription import GapReason, RecognitionResult, SessionFailure
from app.transcription_client import CaptureControl


def test_callback_client_binds_session_and_preserves_service_and_stream_credentials():
    async def scenario():
        value = lease()
        calls = []

        async def handle(request):
            assert request.headers["authorization"] == "Bearer synthetic-grant"
            assert request.headers["x-transcript-service-key"] == "synthetic-key"
            calls.append(json.loads(request.content))
            return httpx.Response(200, json=value.model_dump(mode="json", by_alias=True))

        async with httpx.AsyncClient(
            base_url="http://api.test", transport=httpx.MockTransport(handle)
        ) as client:
            control = CaptureControl(client, "synthetic-key", "synthetic-grant", value.session_id)
            result = await control.renew(value, 1000, 1020, True)
            assert result.lease.stream_id == value.stream_id
            assert calls[0]["audioStartedAt"].endswith("01.000Z")
            assert calls[0]["leaseToken"] == str(value.lease_token)
            control.session_id = uuid4()
            with pytest.raises(SessionFailure):
                await control.renew(value, None, None, False)

    asyncio.run(scenario())


def test_barge_in_relays_only_the_current_stream_capability():
    async def scenario():
        value, activity_id = lease(), uuid4()

        async def handle(request):
            assert request.url.path == "/internal/transcripts/capture/barge-in"
            assert request.headers["authorization"] == "Bearer synthetic-grant"
            assert request.headers["x-transcript-service-key"] == "synthetic-key"
            assert json.loads(request.content) == {
                "trackId": str(value.track_id),
                "streamId": str(value.stream_id),
                "leaseToken": str(value.lease_token),
                "activityId": str(activity_id),
            }
            return httpx.Response(200, json={"accepted": True})

        async with httpx.AsyncClient(
            base_url="http://api.test", transport=httpx.MockTransport(handle)
        ) as client:
            control = CaptureControl(client, "synthetic-key", "synthetic-grant", value.session_id)
            assert await control.barge_in(value, activity_id) is True

    asyncio.run(scenario())


def test_request_latency_is_subtracted_from_authorization_validity(monkeypatch):
    async def scenario():
        value, now = lease(), [1.0]
        monkeypatch.setattr(transcription_client, "time", SimpleNamespace(monotonic=lambda: now[0]))

        async def handle(_request):
            now[0] += 2
            return httpx.Response(200, json=value.model_dump(mode="json", by_alias=True))

        async with httpx.AsyncClient(
            base_url="http://api.test", transport=httpx.MockTransport(handle)
        ) as client:
            control = CaptureControl(client, "key", "grant", value.session_id)
            with pytest.raises(SessionFailure):
                await control.renew(value, None, None, False)

    asyncio.run(scenario())


def test_persistence_retry_keeps_exact_event_identity_and_never_replays_audio():
    async def scenario():
        value, calls = lease(), []

        async def handle(request):
            calls.append(json.loads(request.content))
            if len(calls) == 1:
                raise httpx.ConnectError("synthetic network failure")
            return httpx.Response(200, json={"eventId": calls[-1]["event"]["eventId"]})

        async with httpx.AsyncClient(
            base_url="http://api.test", transport=httpx.MockTransport(handle)
        ) as client:
            control = CaptureControl(client, "key", "grant", value.session_id)
            await control.persist(
                value, RecognitionResult(uuid4(), 0, 20, "synthetic text", True), 1000
            )
            assert len(calls) == 2 and calls[0] == calls[1]
            assert "audio" not in calls[0]
            assert calls[0]["event"]["final"] is True

    asyncio.run(scenario())


@pytest.mark.parametrize(
    "response",
    [
        httpx.Response(409, json={"error": {"code": "CONSENT_REVOKED"}}),
        httpx.Response(401, json={"error": {"code": "UNAUTHENTICATED"}}),
        httpx.Response(200, content="invalid-json"),
        httpx.Response(200, json={"tracks": ["forged"]}),
    ],
)
def test_denied_or_unverifiable_control_response_fails_closed(response):
    async def scenario():
        async with httpx.AsyncClient(
            base_url="http://api.test", transport=httpx.MockTransport(lambda _: response)
        ) as client:
            control = CaptureControl(client, "key", "grant", uuid4())
            with pytest.raises(SessionFailure):
                await control.tracks()

    asyncio.run(scenario())


def test_gap_retries_have_stable_content_free_identity():
    async def scenario():
        calls, value = [], lease()

        async def handle(request):
            calls.append(json.loads(request.content))
            return httpx.Response(200, json={"eventId": calls[-1]["event"]["eventId"]})

        async with httpx.AsyncClient(
            base_url="http://api.test", transport=httpx.MockTransport(handle)
        ) as client:
            control = CaptureControl(client, "key", "grant", value.session_id)
            await control.gap(value, GapReason.CONSENT_REVOKED)
            await control.gap(value, GapReason.CONSENT_REVOKED)
            assert calls[0] == calls[1]
            assert calls[0]["event"]["startedAt"] is None
            assert "text" not in calls[0]["event"]

    asyncio.run(scenario())

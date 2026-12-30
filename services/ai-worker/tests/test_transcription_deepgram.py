import asyncio
import json
import logging
from urllib.parse import parse_qs, urlsplit

import pytest
from websockets.datastructures import Headers
from websockets.exceptions import InvalidStatus
from websockets.http11 import Response

from app.config import Settings
from app.main import create_app
from app.transcription import GapReason, SessionFailure
from app.transcription_deepgram import REGIONAL_ENDPOINT, DeepgramProvider


class Wire:
    def __init__(self):
        self.messages = asyncio.Queue(maxsize=8)
        self.sent = []
        self.closed = False
        self.failure = None
        self.sent_event = asyncio.Event()

    async def send(self, value):
        if self.failure:
            raise self.failure
        self.sent.append(value)
        self.sent_event.set()
        if value == '{"type":"CloseStream"}':
            await self.messages.put(json.dumps({"type": "Metadata"}))

    async def recv(self):
        value = await self.messages.get()
        if isinstance(value, Exception):
            raise value
        return value

    async def close(self):
        self.closed = True


def result(**changes):
    return {
        "type": "Results",
        "channel_index": [0, 1],
        "is_final": True,
        "speech_final": False,
        "start": 0,
        "duration": 0.02,
        "channel": {
            "alternatives": [
                {"transcript": "नमस्ते English", "confidence": 0.93, "languages": ["en", "hi"]}
            ]
        },
    } | changes


def provider(wire=None):
    wire = wire or Wire()
    calls = []

    async def connect(url, key, timeout):
        calls.append((url, key, timeout))
        return wire

    return DeepgramProvider("synthetic-secret", connector=connect), wire, calls


def test_only_approved_region_model_multilingual_and_opt_out_reach_connector():
    async def scenario():
        p, wire, calls = provider()
        stream = await p.open(sample_rate=16000, channels=1)
        url, key, timeout = calls[0]
        parsed = urlsplit(url)
        assert f"{parsed.scheme}://{parsed.netloc}{parsed.path}" == REGIONAL_ENDPOINT
        query = parse_qs(parsed.query)
        assert query["model"] == ["nova-3"] and query["language"] == ["multi"]
        assert query["mip_opt_out"] == ["true"] and query["diarize"] == ["false"]
        assert query["encoding"] == ["linear16"] and query["sample_rate"] == ["16000"]
        assert query["channels"] == ["1"] and query["interim_results"] == ["true"]
        assert query["endpointing"] == ["300"]
        assert key == "synthetic-secret" and timeout == 1
        await stream.send(bytes(640))
        assert wire.sent == [bytes(640)]
        await stream.aclose()
        assert wire.closed and stream._keepalive_task.done()

    asyncio.run(scenario())


@pytest.mark.parametrize(
    ("status", "classification"),
    [(401, "provider_authorization"), (402, "provider_billing"), (429, "provider_rate_limit")],
)
def test_provider_rejections_have_a_safe_classification(status, classification):
    async def reject(_url, _key, _timeout):
        raise InvalidStatus(Response(status, "untrusted provider detail", Headers()))

    provider = DeepgramProvider("synthetic-key", connector=reject)
    with pytest.raises(SessionFailure) as error:
        asyncio.run(provider.open(sample_rate=16000, channels=1))
    assert error.value.classification == classification
    assert "untrusted" not in str(error.value)


@pytest.mark.parametrize(
    "endpoint",
    [
        "wss://api.deepgram.com/v1/listen",
        "wss://api.eu.deepgram.com/v1/listen",
        "ws://api.in.deepgram.com/v1/listen",
        REGIONAL_ENDPOINT + "?mip_opt_out=false",
        "wss://api.in.deepgram.com.evil.test/v1/listen",
    ],
)
def test_unapproved_endpoint_is_rejected_even_when_disabled(endpoint):
    with pytest.raises(ValueError):
        DeepgramProvider("synthetic", endpoint=endpoint)
    with pytest.raises(ValueError):
        Settings(_env_file=None, transcription_deepgram_endpoint=endpoint)


def test_partial_final_confidence_duplicate_identity_and_graceful_finalization():
    async def scenario():
        p, wire, _ = provider()
        stream = await p.open(sample_rate=16000, channels=1)
        for value in [result(is_final=False), result(), result()]:
            await wire.messages.put(json.dumps(value))
        await stream.finish()
        values = [item async for item in stream.results()]
        assert len(values) == 3 and not values[0].final
        assert values[1].final and values[1].event_id == values[2].event_id
        assert values[1].language == "mul" and values[1].confidence == 0.93
        assert (values[1].start_ms, values[1].end_ms) == (0, 20)
        assert wire.sent[-1] == '{"type":"CloseStream"}'
        await stream.aclose()
        assert wire.closed

    asyncio.run(scenario())


@pytest.mark.parametrize(
    "value",
    [
        result(is_final="true"),
        result(start=-1),
        result(duration=1000),
        result(channel_index=[1, 2]),
        result(channel={"alternatives": [{"transcript": "private", "confidence": 1.1}]}),
        result(channel={"alternatives": []}),
        {"type": "Error", "description": "private provider diagnostics"},
    ],
)
def test_malformed_or_provider_error_is_sanitized(value, caplog):
    async def scenario():
        p, wire, _ = provider()
        stream = await p.open(sample_rate=16000, channels=1)
        await wire.messages.put(json.dumps(value))
        with pytest.raises(SessionFailure) as error:
            await anext(stream.results())
        assert error.value.reason == GapReason.STT_PROVIDER_FAILURE
        assert "private" not in str(error.value) and "private" not in caplog.text
        await stream.aclose()

    asyncio.run(scenario())


def test_empty_results_do_not_invent_speech_or_final_events():
    async def scenario():
        p, wire, _ = provider()
        stream = await p.open(sample_rate=16000, channels=1)
        await wire.messages.put(
            json.dumps(result(duration=0, channel={"alternatives": [{"transcript": ""}]}))
        )
        await stream.finish()
        assert [item async for item in stream.results()] == []
        await stream.aclose()

    asyncio.run(scenario())


@pytest.mark.parametrize("languages,expected", [([], None), (["hi"], "hi")])
def test_missing_detected_language_is_unknown_rather_than_inferred(languages, expected):
    async def scenario():
        p, wire, _ = provider()
        stream = await p.open(sample_rate=16000, channels=1)
        value = result()
        value["channel"]["alternatives"][0]["languages"] = languages
        await wire.messages.put(json.dumps(value))
        await stream.finish()
        assert [item.language async for item in stream.results()] == [expected]
        await stream.aclose()

    asyncio.run(scenario())


def test_failed_open_has_no_fallback_or_sensitive_exception():
    async def scenario():
        attempts = []

        async def denied(url, _key, _timeout):
            attempts.append(url)
            raise OSError("private credential and provider response")

        p = DeepgramProvider("private-key", connector=denied)
        with pytest.raises(SessionFailure) as error:
            await p.open(sample_rate=16000, channels=1)
        assert len(attempts) == 1 and urlsplit(attempts[0]).hostname == "api.in.deepgram.com"
        assert "private" not in str(error.value)

    asyncio.run(scenario())


def test_disabled_app_can_load_adapter_without_opening_provider_connection():
    app = create_app(Settings(_env_file=None, transcription_deepgram_api_key="synthetic-key"))
    runtime = app.state.transcription
    assert isinstance(runtime.provider, DeepgramProvider) and not runtime.available
    assert not runtime.jobs


def test_real_connector_refuses_redirects_bounds_buffers_and_hides_wire_logs(monkeypatch, caplog):
    from websockets.asyncio import client

    from app.transcription_deepgram import regional_connect

    created = []
    wire = Wire()

    class Connect:
        def __init__(self, url, **kwargs):
            self.url, self.options = url, kwargs
            created.append(self)

        def __await__(self):
            async def connected():
                return wire

            return connected().__await__()

    monkeypatch.setattr(client, "connect", Connect)
    assert asyncio.run(regional_connect(REGIONAL_ENDPOINT, "private-key", 1)) is wire
    connection = created[0]
    error = OSError("redirect to another region")
    assert connection.process_redirect(error) is error
    assert connection.options["proxy"] is None
    assert connection.options["max_queue"] == 4
    assert connection.options["max_size"] == 65536
    assert connection.options["write_limit"] == 6400
    assert connection.options["additional_headers"] == {"Authorization": "Token private-key"}
    caplog.set_level(logging.DEBUG)
    connection.options["logger"].error("private-key private-transcript")
    assert "private-key" not in caplog.text and "private-transcript" not in caplog.text


def test_revocation_aborts_provider_transport_and_discards_pending_pcm():
    from test_transcription import frames, session

    async def scenario():
        class Transport:
            aborted = False

            def abort(self):
                self.aborted = True

        class BlockedWire(Wire):
            transport = Transport()

            async def send(self, value):
                self.sent.append(value)
                self.sent_event.set()
                await asyncio.Event().wait()

        p, wire, _ = provider(BlockedWire())
        current, control, _p, _clock = session(provider=p)
        # The synthetic authority explicitly selects the concrete adapter.
        current.permit = current.permit.__class__(
            current.permit.lease.model_copy(update={"provider_id": "deepgram"}),
            current.permit.deadline,
        )
        task = asyncio.create_task(current.run(frames()))
        await wire.sent_event.wait()
        control.allowed = False
        await current.stop(GapReason.CONSENT_REVOKED)
        assert (await task).reason == GapReason.CONSENT_REVOKED
        assert len(wire.sent) == 1 and wire.transport.aborted and wire.closed
        assert current.queue.empty() and not control.finals
        assert current.metrics["provider_audio_submitted_ms"] == 20
        assert current.metrics["provider_audio_confirmed_ms"] == 0
        assert current.metrics["active_sessions"] == 0

    asyncio.run(scenario())


def test_idle_stream_sends_content_free_keepalive_and_cleans_its_task():
    async def scenario():
        p, wire, _ = provider()
        stream = await p.open(sample_rate=16000, channels=1)
        await asyncio.wait_for(wire.sent_event.wait(), timeout=4)
        assert wire.sent == ['{"type":"KeepAlive"}']
        await stream.aclose()
        assert stream._keepalive_task.done() and wire.closed

    asyncio.run(scenario())


def test_media_sdk_diagnostics_preserve_severity_without_private_content(caplog):
    from app.transcription_media import LiveKitMedia

    LiveKitMedia()
    logging.getLogger("livekit").warning("private-ice-secret participant-identity")
    assert "private-ice-secret" not in caplog.text and "participant-identity" not in caplog.text
    assert "transcription.media.transport_diagnostic" in caplog.text

import asyncio
import base64
import hashlib
import json
import wave
from uuid import uuid4

import httpx
import pytest

from app.assistant_providers import ProviderFailure
from app.evaluation.acceptance import FIXTURE, SPEECH_URL, evaluate
from tests.test_assistant_openai import completed, events

KEY = "synthetic-test-key"


def envelope(capability, **extra):
    return {
        "trialId": str(uuid4()),
        "capability": capability,
        "projectId": "proj_fictional",
        "fixtureHash": hashlib.sha256(FIXTURE.read_bytes()).hexdigest(),
        **extra,
    }


def test_global_text_uses_only_fixture_and_standard_stateless_response():
    def reply(request):
        assert request.url == "https://api.openai.com/v1/responses"
        assert request.headers["openai-project"] == "proj_fictional"
        payload = json.loads(request.content)
        assert payload["max_output_tokens"] == 128
        assert payload["service_tier"] == "default"
        assert payload["store"] is False
        assert "tools" not in payload
        assert "previous_response_id" not in payload
        assert json.loads(payload["input"][0]["content"]) == {
            "question": "What color is the paper lantern? Reply with the color alone.",
            "context": ["In a fictional expedition, the paper lantern is cobalt."],
        }
        return httpx.Response(
            200,
            headers={"content-type": "text/event-stream"},
            content=events(
                {"type": "response.created"},
                {"type": "response.output_text.delta", "delta": "cobalt"},
                completed(),
            ),
        )

    result = asyncio.run(evaluate(envelope("text"), KEY, http_transport=httpx.MockTransport(reply)))
    assert result == {"passed": True, "inputTokens": 20, "outputTokens": 8}


@pytest.mark.parametrize("extra", [{"workspaceText": "must stay private"}, {"fixtureHash": "bad"}])
def test_unreviewed_input_never_reaches_provider(extra):
    def reply(_):
        pytest.fail("Rejected input reached provider")

    with pytest.raises(ValueError):
        asyncio.run(
            evaluate(envelope("text", **extra), KEY, http_transport=httpx.MockTransport(reply))
        )


def test_connect_errors_do_not_retry():
    calls = 0

    def reply(request):
        nonlocal calls
        calls += 1
        raise httpx.ConnectError("simulated", request=request)

    with pytest.raises(ProviderFailure):
        asyncio.run(evaluate(envelope("text"), KEY, http_transport=httpx.MockTransport(reply)))
    assert calls == 1


def test_global_embedding_checks_fixture_ranking_without_returning_vectors():
    def reply(request):
        assert request.url == "https://api.openai.com/v1/embeddings"
        assert request.headers["openai-project"] == "proj_fictional"
        payload = json.loads(request.content)
        assert payload["input"] == json.loads(FIXTURE.read_bytes())["embedding"]["inputs"]
        assert payload["dimensions"] == 1536
        return httpx.Response(
            200,
            json={
                "model": "text-embedding-3-small",
                "data": [
                    {"index": index, "embedding": vector + [0.0] * 1534}
                    for index, vector in enumerate(([1, 0], [0.8, 0.6], [0, 1]))
                ],
                "usage": {"prompt_tokens": 45, "total_tokens": 45},
            },
        )

    result = asyncio.run(
        evaluate(envelope("embedding"), KEY, http_transport=httpx.MockTransport(reply))
    )
    assert result == {"passed": True, "inputTokens": 45, "outputTokens": 0}


def test_realtime_speech_caps_single_response_and_writes_private_wav(tmp_path):
    sent = []
    pcm = b"\x01\x00" * 48

    class Socket:
        def __init__(self, url, **kwargs):
            assert url == SPEECH_URL
            assert kwargs["proxy"] is None
            assert kwargs["additional_headers"]["OpenAI-Project"] == "proj_fictional"

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_):
            pass

        async def send(self, body):
            sent.append(json.loads(body))

        async def __aiter__(self):
            for event in [
                {"type": "response.created", "response": {"id": "resp_Fake"}},
                {
                    "type": "response.output_audio.delta",
                    "response_id": "resp_Fake",
                    "delta": base64.b64encode(pcm).decode(),
                },
                {
                    "type": "response.done",
                    "response": {
                        "id": "resp_Fake",
                        "status": "completed",
                        "usage": {"input_tokens": 37, "output_tokens": 86},
                    },
                },
            ]:
                yield json.dumps(event)

    path = tmp_path / "trial.wav"
    result = asyncio.run(evaluate(envelope("speech", sample=str(path)), KEY, socket=Socket))
    assert result == {"passed": True, "inputTokens": 37, "outputTokens": 86}
    assert len(sent) == 1
    response = sent[0]["response"]
    assert response["conversation"] == "none"
    assert response["max_output_tokens"] == 256
    assert response["tools"] == []
    assert response["input"][0]["content"] == [
        {"type": "input_text", "text": json.loads(FIXTURE.read_bytes())["speech"]["script"]}
    ]
    assert path.stat().st_mode & 0o777 == 0o600
    with wave.open(str(path), "rb") as wav:
        assert (wav.getframerate(), wav.getnchannels(), wav.getsampwidth()) == (24000, 1, 2)
        assert wav.readframes(wav.getnframes()) == pcm

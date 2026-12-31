import asyncio
import json
from contextlib import asynccontextmanager

import httpx
import pytest

from app.agent_contracts import DecisionAnalysis, KnowledgeAnswer, SummaryDraft
from app.assistant_openai import OpenAILanguageModel, OpenAITextToSpeech, ProviderCooldown
from app.assistant_providers import InferenceInput, ProviderFailure, SourceTool, Usage, generate
from app.config import Settings
from app.main import create_app

KEY = "synthetic-provider-key"


def events(*items):
    return b"".join(b"data: " + json.dumps(item).encode() + b"\r\n\r\n" for item in items)


def completed():
    return {
        "type": "response.completed",
        "response": {"status": "completed", "usage": {"input_tokens": 20, "output_tokens": 8}},
    }


class Chunks(httpx.AsyncByteStream):
    def __init__(self, *chunks, wait=False):
        self.chunks = chunks
        self.wait = wait
        self.closed = False

    async def __aiter__(self):
        for chunk in self.chunks:
            yield chunk
        if self.wait:
            await asyncio.Event().wait()

    async def aclose(self):
        self.closed = True


def test_responses_stateless_stream_and_measured_usage():
    body = events(
        {"type": "response.created"},
        {"type": "response.output_text.delta", "delta": "नमस्ते"},
        {"type": "response.output_text.delta", "delta": " team."},
        completed(),
    )

    def reply(request):
        assert request.url == "https://in.api.openai.com/v1/responses"
        assert request.headers["authorization"] == "Bearer " + KEY
        payload = json.loads(request.content)
        assert payload["model"] == "gpt-6-luna" and payload["max_output_tokens"] == 128
        assert payload["stream"] and payload["store"] is False
        assert "tools" not in payload and "previous_response_id" not in payload
        assert payload["input"][0]["role"] == "user"
        assert json.loads(payload["input"][0]["content"])["context"] == ["synthetic"]
        return httpx.Response(
            200,
            headers={"content-type": "text/event-stream"},
            stream=Chunks(*(body[i : i + 9] for i in range(0, len(body), 9))),
        )

    async def run():
        result = await generate(
            lambda: OpenAILanguageModel(
                KEY, "gpt-6-luna", max_tokens=128, transport=httpx.MockTransport(reply)
            ),
            InferenceInput("Question", ("synthetic",)),
            2,
        )
        assert result.text == "नमस्ते team."
        assert result.usage == Usage(20, 8)

    asyncio.run(run())


@pytest.mark.parametrize("output", [DecisionAnalysis, KnowledgeAnswer, SummaryDraft])
def test_specialists_request_closed_structured_content(output):
    def reply(request):
        config = json.loads(request.content)["text"]["format"]
        assert config["type"] == "json_schema" and config["strict"]
        schema = config["schema"]
        assert set(schema["required"]) == set(schema["properties"])
        assert schema["additionalProperties"] is False
        for item in schema["$defs"].values():
            assert set(item["required"]) == set(item["properties"])
            assert item["additionalProperties"] is False
            assert all("default" not in field for field in item["properties"].values())
        return httpx.Response(
            200, headers={"content-type": "text/event-stream"}, content=events(completed())
        )

    async def run():
        async with _model(reply) as model:
            assert (
                len(
                    [
                        part
                        async for part in model.stream(
                            InferenceInput(
                                "Structured", (), output_schema=output.model_json_schema()
                            )
                        )
                    ]
                )
                == 1
            )

    asyncio.run(run())


@asynccontextmanager
async def _model(handler, cooldown=None):
    model = OpenAILanguageModel(
        KEY, "gpt-6-luna", max_tokens=128, transport=httpx.MockTransport(handler), cooldown=cooldown
    )
    try:
        yield model
    finally:
        await model.aclose()


@pytest.mark.parametrize(
    "status,code",
    [
        (401, "PROVIDER_UNAVAILABLE"),
        (402, "PROVIDER_UNAVAILABLE"),
        (429, "PROVIDER_RATE_LIMITED"),
        (503, "PROVIDER_UNAVAILABLE"),
    ],
)
def test_provider_cooldown_shared_but_error_bodies_are_private(status, code):
    calls = 0

    def reply(_request):
        nonlocal calls
        calls += 1
        return httpx.Response(status, headers={"retry-after": "2"}, text=KEY)

    async def run():
        cooldown = ProviderCooldown()
        for expected in (code, "PROVIDER_UNAVAILABLE"):
            async with _model(reply, cooldown) as model:
                with pytest.raises(ProviderFailure) as error:
                    async for _ in model.stream(InferenceInput("Question", ())):
                        pass
                assert error.value.code == expected and KEY not in str(error.value)
        assert calls == 1

    asyncio.run(run())


@pytest.mark.parametrize(
    "body",
    [
        events({"type": "response.output_text.delta", "delta": "truncated"}),
        events({"type": "response.refusal.delta", "delta": "refused"}),
        events({"type": "response.incomplete"}),
        b"data: " + b"x" * 131073 + b"\n\n",
    ],
)
def test_bad_stream_never_reports_completed_result(body):
    async def run():
        async with _model(
            lambda _: httpx.Response(
                200,
                headers={"content-type": "text/event-stream"},
                content=body,
            )
        ) as model:
            with pytest.raises(ProviderFailure, match="INVALID_PROVIDER_RESPONSE"):
                async for _ in model.stream(InferenceInput("Question", ())):
                    pass

    asyncio.run(run())


def test_only_pre_dispatch_connect_failure_retries():
    calls = 0

    def reply(request):
        nonlocal calls
        calls += 1
        if calls == 1:
            raise httpx.ConnectError("connect failed", request=request)
        raise httpx.ReadTimeout("response stalled", request=request)

    async def run():
        async with _model(reply) as model:
            with pytest.raises(ProviderFailure, match="PROVIDER_UNAVAILABLE"):
                async for _ in model.stream(InferenceInput("Question", ())):
                    pass
        assert calls == 2

    asyncio.run(run())


@pytest.mark.parametrize("deny", [None, "reference", "budget"])
def test_native_source_lookup_cannot_expand_scope_or_spend_without_second_permit(deny):
    requests, permits, lookups = [], [], []

    def reply(request):
        payload = json.loads(request.content)
        requests.append(payload)
        if len(requests) == 1:
            assert payload["store"] is False and payload["parallel_tool_calls"] is False
            assert payload["tool_choice"]["name"] == "lookup_approved_source"
            assert "Fictional approved evidence" not in json.dumps(payload)
            reference = "source-2" if deny == "reference" else "source-0"
            return httpx.Response(
                200,
                json={
                    **completed()["response"],
                    "output": [
                        {
                            "type": "function_call",
                            "call_id": "call_fixture",
                            "name": "lookup_approved_source",
                            "status": "completed",
                            "arguments": json.dumps({"reference": reference}),
                        }
                    ],
                },
            )
        assert "tools" not in payload and payload["store"] is False
        result = payload["input"][-1]
        assert result["type"] == "function_call_output" and result["call_id"] == "call_fixture"
        assert json.loads(result["output"])["text"] == "Fictional approved evidence"
        return httpx.Response(
            200,
            headers={"content-type": "text/event-stream"},
            content=events({"type": "response.output_text.delta", "delta": "{}"}, completed()),
        )

    async def lookup(reference):
        lookups.append(reference)
        return "Fictional approved evidence"

    async def reserve(sequence):
        permits.append(sequence)
        return deny != "budget" or sequence == 1

    async def run():
        query = InferenceInput(
            "Fictional question",
            (),
            output_schema={"type": "object", "properties": {}},
            source_tool=SourceTool(("source-0",), lookup, reserve),
        )
        async with _model(reply) as model:
            if deny:
                with pytest.raises(ProviderFailure):
                    _ = [part async for part in model.stream(query)]
            else:
                result = [part async for part in model.stream(query)]
                assert result[-1].usage == Usage(40, 16)
        assert len(requests) == (1 if deny else 2)
        assert permits == ([1] if deny == "reference" else [1, 2])
        assert lookups == ([] if deny == "reference" else ["source-0"])

    asyncio.run(run())


def test_connection_error_after_response_started_does_not_retry():
    calls = 0

    class BrokenStream(Chunks):
        async def __aiter__(self):
            yield events({"type": "response.output_text.delta", "delta": "Partial"})
            raise httpx.ConnectError("disconnected")

    def reply(_request):
        nonlocal calls
        calls += 1
        return httpx.Response(
            200, headers={"content-type": "text/event-stream"}, stream=BrokenStream()
        )

    async def run():
        async with _model(reply) as model:
            parts = model.stream(InferenceInput("Question", ()))
            assert (await anext(parts)).text == "Partial"
            with pytest.raises(ProviderFailure, match="PROVIDER_UNAVAILABLE"):
                await anext(parts)
        assert calls == 1

    asyncio.run(run())


def test_speech_pcm_alignment_and_cancellation():
    async def run():
        for cancel in (False, True):
            wire = Chunks(b"a", b"b" * 959, *(() if cancel else (b"cd",)), wait=cancel)

            def reply(request, wire=wire):
                assert request.url == "https://eu.api.openai.com/v1/audio/speech"
                assert json.loads(request.content) == {
                    "model": "gpt-4o-mini-tts",
                    "voice": "marin",
                    "input": "Synthetic Hindi and English sample.",
                    "response_format": "pcm",
                    "stream_format": "audio",
                }
                return httpx.Response(200, headers={"content-type": "audio/pcm"}, stream=wire)

            voice = OpenAITextToSpeech(
                KEY, "gpt-4o-mini-tts", "marin", "eu", transport=httpx.MockTransport(reply)
            )
            stream = voice.stream("Synthetic Hindi and English sample.")
            first = await anext(stream)
            assert first.sample_rate == 24000 and first.pcm == b"a" + b"b" * 959
            if cancel:
                with pytest.raises(TimeoutError):
                    await asyncio.wait_for(anext(stream), timeout=0.01)
            else:
                assert (await anext(stream)).pcm == b"cd"
                with pytest.raises(StopAsyncIteration):
                    await anext(stream)
            assert wire.closed
            await voice.aclose()

    asyncio.run(run())


@pytest.mark.parametrize("environment", ["development", "test", "production"])
def test_openai_configuration_cannot_activate_real_processing(environment):
    config = dict(
        ai_worker_env=environment,
        assistant_provider="openai",
        assistant_openai_api_key=KEY,
        assistant_openai_model="gpt-6-luna",
    )
    with pytest.raises(ValueError, match="separate regional and activation decision"):
        Settings(_env_file=None, assistant_enabled=True, **config)
    with pytest.raises(ValueError, match="Agent processing requires"):
        Settings(_env_file=None, agents_enabled=True, **config)


def test_staged_provider_startup_requires_no_credentials_or_network(monkeypatch):
    def forbidden(*args, **kwargs):
        pytest.fail("Startup must not construct a provider HTTP client")

    monkeypatch.setattr(httpx, "AsyncClient", forbidden)
    app = create_app(Settings(_env_file=None, assistant_provider="openai"))
    assert app.state.assistant.provider_id == "openai"
    assert app.state.assistant.factory is None and not app.state.assistant.available
    app = create_app(
        Settings(
            _env_file=None,
            assistant_provider="openai",
            assistant_openai_api_key=KEY,
            assistant_openai_model="gpt-6-luna",
        )
    )
    assert app.state.assistant.factory is not None and not app.state.assistant.available
    assert app.state.agent_factory is None


def test_enabled_openai_in_test_requires_explicit_injected_provider():
    settings = Settings(
        _env_file=None,
        ai_worker_env="test",
        assistant_provider="openai",
        assistant_enabled=True,
        assistant_openai_deployment_id="00000000-0000-4000-8000-000000000001",
        assistant_openai_project_id="proj_synthetic",
        assistant_openai_api_key=KEY,
        assistant_openai_model="synthetic-model",
        assistant_api_url="http://127.0.0.1:5000",
        assistant_livekit_url="ws://127.0.0.1:7880",
        transcript_producer_key="synthetic-service-secret-at-least-32",
    )
    with pytest.raises(ValueError, match="require an injected transport"):
        create_app(settings)

    def forbidden(_request):
        pytest.fail("Constructing the approved runtime must not start inference")

    app = create_app(
        settings,
        llm_factory=lambda: OpenAILanguageModel(
            KEY,
            settings.assistant_openai_model,
            max_tokens=128,
            transport=httpx.MockTransport(forbidden),
        ),
    )
    assert app.state.assistant.available
    assert app.state.assistant.tts_factory is None and app.state.agent_factory is None


def test_unsupported_speech_region_is_rejected():
    with pytest.raises(ValueError):
        Settings(_env_file=None, assistant_provider="openai", assistant_openai_speech_region="in")

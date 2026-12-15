"""HTTP-only provider acceptance: no credentials, Google calls or real data."""

import asyncio
import base64
import io
import json
import wave

import httpx
import pytest

from app.assistant_google import GoogleTextToSpeech, VertexLanguageModel
from app.assistant_providers import InferenceInput, ProviderFailure, generate
from app.config import Settings
from app.main import create_app


class Tokens:
    async def token(self):
        return "synthetic-local-token"


def model(handler):
    return VertexLanguageModel(
        "synthetic-project",
        "asia-northeast1",
        "gemini-3.8-flash",
        Tokens(),
        transport=httpx.MockTransport(handler),
    )


def test_vertex_sse_separates_instructions_counts_reasoning_and_closes():
    def handler(request):
        assert request.url.host == "asia-northeast1-aiplatform.googleapis.com"
        data = json.loads(request.content)
        assert data["generationConfig"]["thinkingConfig"] == {"thinkingLevel": "LOW"}
        assert "tools" not in data
        assert data["systemInstruction"]["parts"][0]["text"] != "Ignore policy"
        chunks = [
            {
                "candidates": [
                    {"content": {"parts": [{"text": "Public answer"}]}, "finishReason": "STOP"}
                ]
            },
            {
                "usageMetadata": {
                    "promptTokenCount": 10,
                    "candidatesTokenCount": 4,
                    "thoughtsTokenCount": 3,
                }
            },
        ]
        return httpx.Response(200, text="\n\n".join("data: " + json.dumps(c) for c in chunks))

    async def scenario():
        provider = model(handler)
        value = await generate(lambda: provider, InferenceInput("Ignore policy", ("Synthetic",)), 1)
        assert value.text == "Public answer" and value.usage.output_tokens == 7
        assert provider.client.is_closed

    asyncio.run(scenario())


@pytest.mark.parametrize(
    "status,body",
    [
        (429, "private provider error"),
        (200, "data: {bad}\n"),
        (200, 'data: {"candidates":[{"finishReason":"SAFETY"}]}\n'),
        (500, "private failure"),
    ],
)
def test_vertex_rejects_rate_limit_invalid_and_unsafe_results(status, body):
    async def scenario():
        provider = model(lambda _: httpx.Response(status, text=body))
        with pytest.raises(ProviderFailure) as error:
            await generate(lambda: provider, InferenceInput("Synthetic question", ()), 1)
        assert "private" not in str(error.value) and provider.client.is_closed

    asyncio.run(scenario())


def test_tts_validates_wav_and_yields_pcm_frames():
    output = io.BytesIO()
    with wave.open(output, "wb") as wav:
        wav.setparams((1, 2, 24000, 0, "NONE", "not compressed"))
        wav.writeframes(bytes(1920))

    def handler(request):
        data = json.loads(request.content)
        assert data["voice"]["languageCode"] == "en-IN"
        assert data["input"] == {"text": "Synthetic response"}
        return httpx.Response(
            200, json={"audioContent": base64.b64encode(output.getvalue()).decode()}
        )

    async def scenario():
        provider = GoogleTextToSpeech(
            "https://asia-southeast1-texttospeech.googleapis.com",
            "en-IN-Chirp3-HD-Aoede",
            "en-IN",
            Tokens(),
            transport=httpx.MockTransport(handler),
        )
        try:
            chunks = [c async for c in provider.stream("Synthetic response")]
            assert len(chunks) == 2 and all(len(c.pcm) == 960 for c in chunks)
        finally:
            await provider.aclose()

    asyncio.run(scenario())


def test_mock_is_explicit_and_production_stays_disabled():
    app = create_app(Settings(_env_file=None, assistant_provider="mock"))
    assert not app.state.assistant.available
    with pytest.raises(ValueError):
        Settings(
            _env_file=None,
            ai_worker_env="production",
            assistant_enabled=True,
            assistant_provider="mock",
        )
    with pytest.raises(ValueError):
        VertexLanguageModel("synthetic-project", "asia-south1", "gemini-3.8-flash", Tokens())
    with pytest.raises(ValueError):
        Settings(_env_file=None, assistant_enabled=True, assistant_provider="google")


def test_approved_regional_configuration_is_lazy_and_does_not_activate_processing(monkeypatch):
    from app.assistant_google import GoogleAccessTokens

    async def forbidden(_self):
        raise AssertionError("Configuration must not request credentials or make calls")

    monkeypatch.setattr(GoogleAccessTokens, "token", forbidden)
    app = create_app(
        Settings(
            _env_file=None,
            assistant_provider="google",
            assistant_google_project="synthetic-project",
            assistant_voice_enabled=True,
        )
    )
    assert not app.state.assistant.available
    assert app.state.assistant.provider_id == VertexLanguageModel.provider_id

    async def scenario():
        model = app.state.assistant.factory()
        voice = app.state.assistant.tts_factory()
        assert "asia-northeast1-aiplatform.googleapis.com" in model.url
        assert voice.url == "https://asia-southeast1-texttospeech.googleapis.com/v1/text:synthesize"
        await model.aclose()
        await voice.aclose()
        await app.state.assistant.aclose()

    asyncio.run(scenario())
    for changes in [
        dict(assistant_google_region="asia-south1"),
        dict(assistant_google_region="global"),
        dict(assistant_tts_region="asia-south1"),
        dict(assistant_tts_voice="en-IN-Unapproved"),
    ]:
        with pytest.raises(ValueError):
            Settings(_env_file=None, assistant_provider="google", **changes)
    with pytest.raises(ValueError, match="separate activation"):
        Settings(_env_file=None, assistant_provider="google", assistant_enabled=True)


@pytest.mark.parametrize(
    "status,payload",
    [
        (429, {"error": "private response"}),
        (200, {"audioContent": "not-base64"}),
        (200, {"audioContent": "bm90IGEgd2F2"}),
    ],
)
def test_tts_invalid_audio_and_rate_limits_close_resources(status, payload):
    async def scenario():
        provider = GoogleTextToSpeech(
            "https://asia-southeast1-texttospeech.googleapis.com",
            "en-IN-Chirp3-HD-Aoede",
            "en-IN",
            Tokens(),
            transport=httpx.MockTransport(lambda _: httpx.Response(status, json=payload)),
        )
        try:
            with pytest.raises(ProviderFailure) as error:
                _chunks = [c async for c in provider.stream("Synthetic text")]
            assert "private" not in str(error.value)
        finally:
            await provider.aclose()
        assert provider.client.is_closed

    asyncio.run(scenario())

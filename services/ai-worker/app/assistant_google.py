"""Approved Google REST adapters; external calls require explicit activation.

No SDK payload escapes this module, and no alternate endpoint is selected.
"""

import asyncio
import base64
import io
import json
import wave
from collections.abc import AsyncIterator
from typing import Protocol

import httpx

from app.assistant_providers import AudioChunk, InferenceInput, ProviderFailure, TextDelta, Usage


class AccessTokens(Protocol):
    async def token(self) -> str: ...


class GoogleAccessTokens:
    """ADC refresh is lazy; constructing a disabled application performs no I/O."""

    async def token(self) -> str:
        def refresh():
            import google.auth
            from google.auth.transport.requests import Request

            credentials, _project = google.auth.default(
                scopes=["https://www.googleapis.com/auth/cloud-platform"]
            )
            credentials.refresh(Request())
            if not isinstance(credentials.token, str) or not credentials.token:
                raise ProviderFailure("GOOGLE_AUTH_UNAVAILABLE")
            return credentials.token

        try:
            async with asyncio.timeout(5):
                return await asyncio.to_thread(refresh)
        except asyncio.CancelledError:
            raise
        except Exception:
            raise ProviderFailure("GOOGLE_AUTH_UNAVAILABLE") from None


def check_status(response: httpx.Response) -> None:
    if response.status_code == 429:
        raise ProviderFailure("PROVIDER_RATE_LIMITED")
    if response.status_code != 200:
        raise ProviderFailure("PROVIDER_UNAVAILABLE")


class VertexLanguageModel:
    provider_id = "google-vertex-gemini-3.8-flash"

    def __init__(
        self,
        project: str,
        location: str,
        model: str,
        tokens: AccessTokens,
        *,
        max_tokens: int = 2048,
        transport: httpx.AsyncBaseTransport | None = None,
    ):
        if (
            location != "asia-south1"
            or model != "gemini-3.8-flash"
            or not project
            or any(c not in "abcdefghijklmnopqrstuvwxyz0123456789-" for c in project)
            or not 1 <= max_tokens <= 8192
        ):
            raise ValueError("Unapproved Vertex model, project or processing location")
        if not isinstance(transport, httpx.MockTransport):
            raise ValueError("Google regional configuration is awaiting approval")
        self.url = (
            f"https://{location}-aiplatform.googleapis.com/v1/projects/{project}/"
            f"locations/{location}/publishers/google/models/{model}:streamGenerateContent"
        )
        self.tokens, self.max_tokens = tokens, max_tokens
        self.client = httpx.AsyncClient(
            timeout=20, follow_redirects=False, trust_env=False, transport=transport
        )

    async def stream(self, request: InferenceInput) -> AsyncIterator[TextDelta]:
        try:
            token = await self.tokens.token()
            payload = {
                "systemInstruction": {"parts": [{"text": request.instructions}]},
                "contents": [
                    {
                        "role": "user",
                        "parts": [
                            {
                                "text": json.dumps(
                                    {
                                        "question": request.question,
                                        "public_context": request.context,
                                    },
                                    ensure_ascii=False,
                                )
                            }
                        ],
                    }
                ],
                "generationConfig": {
                    "maxOutputTokens": self.max_tokens,
                    "thinkingConfig": {"thinkingLevel": "LOW"},
                },
            }
            sequence, completed = 0, False
            async with self.client.stream(
                "POST",
                self.url,
                params={"alt": "sse"},
                headers={"Authorization": f"Bearer {token}"},
                json=payload,
            ) as response:
                check_status(response)
                async for line in response.aiter_lines():
                    if len(line.encode()) > 65536:
                        raise ProviderFailure("INVALID_PROVIDER_RESPONSE")
                    if not line.startswith("data:"):
                        continue
                    data = json.loads(line[5:].strip())
                    if not isinstance(data, dict) or "error" in data:
                        raise ProviderFailure("INVALID_PROVIDER_RESPONSE")
                    candidates = data.get("candidates", [])
                    text = ""
                    if candidates:
                        if len(candidates) != 1:
                            raise ProviderFailure("INVALID_PROVIDER_RESPONSE")
                        candidate = candidates[0]
                        for part in candidate.get("content", {}).get("parts", []):
                            if part.get("thought"):
                                continue
                            if set(part) != {"text"} or not isinstance(part["text"], str):
                                raise ProviderFailure("INVALID_PROVIDER_RESPONSE")
                            text += part["text"]
                        finish = candidate.get("finishReason")
                        if finish:
                            if finish != "STOP":
                                raise ProviderFailure("INVALID_PROVIDER_RESPONSE")
                            completed = True
                    usage = None
                    if "usageMetadata" in data:
                        meta = data["usageMetadata"]
                        values = [meta.get("promptTokenCount"), meta.get("candidatesTokenCount")]
                        if any(v is not None and (type(v) is not int or v < 0) for v in values):
                            raise ProviderFailure("INVALID_PROVIDER_RESPONSE")
                        thoughts = meta.get("thoughtsTokenCount", 0)
                        if type(thoughts) is not int or thoughts < 0:
                            raise ProviderFailure("INVALID_PROVIDER_RESPONSE")
                        if values[1] is not None:
                            values[1] += thoughts
                        usage = Usage(*values)
                    yield TextDelta(sequence, text, usage)
                    sequence += 1
            if not completed:
                raise ProviderFailure("INVALID_PROVIDER_RESPONSE")
        except asyncio.CancelledError:
            raise
        except httpx.TimeoutException:
            raise ProviderFailure("PROVIDER_TIMEOUT") from None
        except (httpx.HTTPError, ValueError, TypeError, KeyError):
            raise ProviderFailure("INVALID_PROVIDER_RESPONSE") from None

    async def aclose(self) -> None:
        await self.client.aclose()


class GoogleTextToSpeech:
    provider_id = "google-cloud-tts"

    def __init__(
        self,
        endpoint: str,
        voice: str,
        language: str,
        tokens: AccessTokens,
        *,
        transport: httpx.AsyncBaseTransport | None = None,
    ):
        # This adapter is implemented for the approved voice. Activation validation
        # separately blocks the unverified India endpoint; tests inject HTTP transport.
        if endpoint != "https://asia-south1-texttospeech.googleapis.com":
            raise ValueError("Unapproved TTS processing location")
        if language not in ("en-IN", "hi-IN") or not voice.startswith(language + "-"):
            raise ValueError("TTS voice must match its explicit language")
        if not isinstance(transport, httpx.MockTransport):
            raise ValueError("Google TTS regional configuration is awaiting approval")
        self.url, self.voice, self.language = endpoint + "/v1/text:synthesize", voice, language
        self.tokens = tokens
        self.client = httpx.AsyncClient(
            timeout=10, follow_redirects=False, trust_env=False, transport=transport
        )

    async def stream(self, text: str) -> AsyncIterator[AudioChunk]:
        if len(text.encode()) > 5000:
            raise ProviderFailure("TTS_TEXT_LIMIT")
        try:
            response = await self.client.post(
                self.url,
                headers={"Authorization": "Bearer " + await self.tokens.token()},
                json={
                    "input": {"text": text},
                    "voice": {"languageCode": self.language, "name": self.voice},
                    "audioConfig": {"audioEncoding": "LINEAR16", "sampleRateHertz": 24000},
                },
            )
            check_status(response)
            if len(response.content) > 2_000_000:
                raise ProviderFailure("INVALID_PROVIDER_RESPONSE")
            data = response.json()
            pcm = base64.b64decode(data["audioContent"], validate=True)
            with wave.open(io.BytesIO(pcm)) as audio:
                if (
                    audio.getframerate() != 24000
                    or audio.getnchannels() != 1
                    or audio.getsampwidth() != 2
                    or audio.getcomptype() != "NONE"
                    or audio.getnframes() > 24000 * 30
                ):
                    raise ProviderFailure("INVALID_PROVIDER_RESPONSE")
                while chunk := audio.readframes(480):
                    yield AudioChunk(chunk)
        except asyncio.CancelledError:
            raise
        except httpx.TimeoutException:
            raise ProviderFailure("PROVIDER_TIMEOUT") from None
        except (httpx.HTTPError, ValueError, KeyError, TypeError, wave.Error, EOFError):
            raise ProviderFailure("INVALID_PROVIDER_RESPONSE") from None

    async def aclose(self) -> None:
        await self.client.aclose()

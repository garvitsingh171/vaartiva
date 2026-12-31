"""Operator-only Global acceptance. Only the versioned fictional fixtures can leave."""

import asyncio
import base64
import hashlib
import json
import math
import os
import re
import sys
import wave
from pathlib import Path
from typing import Any
from uuid import UUID

import httpx
from websockets.asyncio.client import connect

from app.assistant_openai import OpenAILanguageModel
from app.assistant_providers import InferenceInput, ProviderFailure, generate
from app.embeddings import DIMENSIONS, OpenAIEmbeddingProvider

FIXTURE = Path(__file__).resolve().parents[2] / "evaluation" / "provider-trial-v1.json"
GLOBAL_URL = "https://api.openai.com"
SPEECH_URL = "wss://api.openai.com/v1/realtime?model=gpt-realtime-2.1-mini"
MAX_AUDIO_BYTES = 24_000 * 2 * 15


class GlobalTrialText(OpenAILanguageModel):
    # Only this command selects this adapter. The application factory still
    # selects the base India adapter and has no Global setting.
    origin = GLOBAL_URL
    connect_attempts = 1
    service_tier = "default"


class TrialSocket(connect):
    def process_redirect(self, exc: Exception) -> Exception:
        return exc


async def speech_trial(key: str, project: str, fixture: dict, *, connector=TrialSocket):
    pcm = bytearray()
    response_id = None
    async with (
        asyncio.timeout(24),
        connector(
            SPEECH_URL,
            additional_headers={"Authorization": f"Bearer {key}", "OpenAI-Project": project},
            proxy=None,
            compression=None,
            open_timeout=4,
            close_timeout=1,
            max_size=131072,
            max_queue=4,
        ) as wire,
    ):
        # No conversation, microphone, VAD, hosted tools, or subsequent response.
        await wire.send(
            json.dumps(
                {
                    "type": "response.create",
                    "response": {
                        "conversation": "none",
                        "output_modalities": ["audio"],
                        "max_output_tokens": fixture["outputTokens"],
                        "instructions": "Read the fictional text exactly.",
                        "tools": [],
                        "input": [
                            {
                                "type": "message",
                                "role": "user",
                                "content": [{"type": "input_text", "text": fixture["script"]}],
                            }
                        ],
                        "audio": {
                            "output": {
                                "format": {"type": "audio/pcm", "rate": 24000},
                                "voice": "marin",
                            }
                        },
                    },
                }
            )
        )
        async for message in wire:
            event = json.loads(message)
            kind = event.get("type")
            if kind == "response.created":
                response = event.get("response")
                if response_id is not None or not isinstance(response, dict):
                    raise ProviderFailure("INVALID_PROVIDER_RESPONSE")
                response_id = response.get("id")
                if not isinstance(response_id, str) or not response_id.startswith("resp_"):
                    raise ProviderFailure("INVALID_PROVIDER_RESPONSE")
            elif kind == "response.output_audio.delta":
                if not response_id or event.get("response_id") != response_id:
                    raise ProviderFailure("INVALID_PROVIDER_RESPONSE")
                pcm.extend(base64.b64decode(event["delta"], validate=True))
                if len(pcm) > MAX_AUDIO_BYTES:
                    raise ProviderFailure("INVALID_PROVIDER_RESPONSE")
            elif kind == "response.done":
                response = event.get("response")
                if (
                    not isinstance(response, dict)
                    or not response_id
                    or response.get("id") != response_id
                ):
                    raise ProviderFailure("INVALID_PROVIDER_RESPONSE")
                usage = response.get("usage")
                if (
                    response.get("status") != "completed"
                    or not isinstance(usage, dict)
                    or not pcm
                    or len(pcm) % 2
                ):
                    raise ProviderFailure("INVALID_PROVIDER_RESPONSE")
                return usage.get("input_tokens"), usage.get("output_tokens"), bytes(pcm)
            elif kind in {"error", "response.failed"}:
                raise ProviderFailure("PROVIDER_UNAVAILABLE")
    raise ProviderFailure("INVALID_PROVIDER_RESPONSE")


async def evaluate(
    request: dict[str, Any],
    key: str,
    *,
    http_transport: httpx.AsyncBaseTransport | None = None,
    socket=TrialSocket,
) -> dict:
    fixtures = FIXTURE.read_bytes()
    if (
        set(request) - {"trialId", "projectId", "capability", "fixtureHash", "sample"}
        or request.get("fixtureHash") != hashlib.sha256(fixtures).hexdigest()
        or not re.fullmatch(r"proj_[A-Za-z0-9_-]{1,95}", request.get("projectId", ""))
        or not key
    ):
        raise ValueError("Invalid trial binding")
    UUID(request["trialId"])
    capability = request["capability"]
    fixture = json.loads(fixtures)[capability]
    project = request["projectId"]
    if request.get("sample") is not None and capability != "speech":
        raise ValueError("Sample output is only available for speech")
    pcm = None
    if capability == "text":
        result = await generate(
            lambda: GlobalTrialText(
                key,
                fixture["model"],
                max_tokens=fixture["outputTokens"],
                max_input_bytes=1024,
                project_id=project,
                transport=http_transport,
            ),
            InferenceInput(
                fixture["question"], (fixture["fact"],), instructions="Use only the fictional fact."
            ),
            20,
        )
        passed = result.text.strip().rstrip(".").lower() == fixture["expected"]
        counts = result.usage.input_tokens, result.usage.output_tokens
    elif capability == "embedding":
        result = await OpenAIEmbeddingProvider(
            key,
            region="global",
            project_id=project,
            transport=http_transport,
        ).embed(fixture["inputs"], "DOCUMENT")
        vectors = result.vectors

        def similarity(left, right):
            return math.fsum(a * b for a, b in zip(left, right, strict=True)) / (
                math.hypot(*left) * math.hypot(*right)
            )

        passed = result.dimensions == DIMENSIONS and similarity(
            vectors[0], vectors[1]
        ) > similarity(vectors[0], vectors[2])
        counts = result.input_tokens, 0
    else:
        input_tokens, output_tokens, pcm = await speech_trial(
            key, project, fixture, connector=socket
        )
        counts = input_tokens, output_tokens
        passed = bool(pcm and any(pcm))
    for value, maximum in zip(
        counts, (fixture["inputTokens"], fixture["outputTokens"]), strict=True
    ):
        if type(value) is not int or not 0 <= value <= maximum:
            raise ProviderFailure("INVALID_PROVIDER_RESPONSE")
    if counts[0] == 0 or (capability != "embedding" and counts[1] == 0):
        raise ProviderFailure("INVALID_PROVIDER_RESPONSE")
    if pcm is not None and request.get("sample"):
        with os.fdopen(
            os.open(request["sample"], os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb"
        ) as output:
            with wave.open(output, "wb") as wav:
                wav.setparams((1, 2, 24000, 0, "NONE", "not compressed"))
                wav.writeframes(pcm)
    return {"passed": passed, "inputTokens": counts[0], "outputTokens": counts[1]}


def main():
    try:
        raw = sys.stdin.buffer.read(8193)
        if len(raw) > 8192:
            raise ValueError("Trial envelope too large")
        request = json.loads(raw)
        if (
            not os.environ.get("VAARTIVA_TRIAL_RESERVED_ID")
            or os.environ["VAARTIVA_TRIAL_RESERVED_ID"] != request["trialId"]
        ):
            raise ValueError("Launch from the reserving operator command")
        print(json.dumps(asyncio.run(evaluate(request, os.environ["VAARTIVA_TRIAL_API_KEY"]))))
    except Exception:
        # Vendor bodies, credentials and model outputs stay out of operator logs.
        print("Synthetic provider acceptance failed; reservation retained.", file=sys.stderr)
        raise SystemExit(1) from None


if __name__ == "__main__":
    main()

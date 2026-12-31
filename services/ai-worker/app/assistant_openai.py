"""OpenAI Responses and Speech transports for the existing meeting worker."""

import asyncio
import json
import logging
import random
import re
import time
from collections.abc import AsyncIterator
from contextlib import aclosing
from typing import Any, Literal

import httpx

from app.assistant_providers import (
    AudioChunk,
    InferenceInput,
    ProviderFailure,
    SourceTool,
    TextDelta,
    Usage,
)

TEXT_ORIGIN = "https://in.api.openai.com"
SPEECH_ORIGINS = {"us": "https://us.api.openai.com", "eu": "https://eu.api.openai.com"}
MODEL_ID = re.compile(r"[a-z0-9][a-z0-9._-]{0,99}")
MAX_EVENT_BYTES = 131072
MAX_STREAM_BYTES = 2_000_000
SOURCE_LOOKUP = "lookup_approved_source"
logger = logging.getLogger("vaartiva.assistant.tools")


class ProviderCooldown:
    """One process-local cooldown per endpoint. Durable spend remains API-owned."""

    def __init__(self) -> None:
        self.until = 0.0

    def check(self) -> None:
        if time.monotonic() < self.until:
            raise ProviderFailure("PROVIDER_UNAVAILABLE")

    def pause(self, seconds: float) -> None:
        self.until = max(self.until, time.monotonic() + min(60, max(1, seconds)))


class OpenAITransport:
    connect_attempts = 2

    def __init__(
        self,
        api_key: str,
        model: str,
        *,
        cooldown: ProviderCooldown | None = None,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        if not api_key or not MODEL_ID.fullmatch(model):
            raise ValueError("Invalid OpenAI credentials or model configuration")
        self.model = model
        self.cooldown = cooldown if cooldown is not None else ProviderCooldown()
        self.client = httpx.AsyncClient(
            headers={"Authorization": f"Bearer {api_key}", "Accept-Encoding": "identity"},
            timeout=httpx.Timeout(20, connect=3),
            transport=transport,
            follow_redirects=False,
            trust_env=False,
        )

    async def aclose(self) -> None:
        await self.client.aclose()

    async def stream_response(
        self, url: str, payload: dict[str, Any], content_types: set[str]
    ) -> AsyncIterator[bytes]:
        self.cooldown.check()
        for attempt in range(self.connect_attempts):
            response_started = False
            try:
                async with self.client.stream("POST", url, json=payload) as response:
                    response_started = True
                    status = response.status_code
                    if status in (401, 403):
                        self.cooldown.pause(30)
                        raise ProviderFailure("PROVIDER_UNAVAILABLE")
                    if status in (402, 429):
                        retry_after = response.headers.get("retry-after", "")
                        self.cooldown.pause(
                            float(retry_after) if re.fullmatch(r"[0-9]{1,6}", retry_after) else 5
                        )
                        raise ProviderFailure(
                            "PROVIDER_UNAVAILABLE" if status == 402 else "PROVIDER_RATE_LIMITED"
                        )
                    if status >= 500:
                        self.cooldown.pause(5)
                        raise ProviderFailure("PROVIDER_UNAVAILABLE")
                    if status != 200 or (
                        response.headers.get("content-type", "").split(";")[0].lower()
                        not in content_types
                    ):
                        raise ProviderFailure("INVALID_PROVIDER_RESPONSE")
                    async for chunk in response.aiter_bytes():
                        yield chunk
                return
            except (httpx.ConnectTimeout, httpx.ConnectError):
                # A connection could not be established. All failures after dispatch
                # are ambiguous and cannot safely spend a second request.
                if attempt + 1 < self.connect_attempts and not response_started:
                    await asyncio.sleep(0.15 + random.uniform(0, 0.1))
                    self.cooldown.check()
                    continue
                self.cooldown.pause(5)
                raise ProviderFailure("PROVIDER_UNAVAILABLE") from None
            except httpx.HTTPError:
                self.cooldown.pause(5)
                raise ProviderFailure("PROVIDER_UNAVAILABLE") from None


async def response_events(chunks: AsyncIterator[bytes]) -> AsyncIterator[dict[str, Any]]:
    buffer = bytearray()
    data: list[bytes] = []
    total = 0
    event_bytes = 0
    async for chunk in chunks:
        total += len(chunk)
        if total > MAX_STREAM_BYTES:
            raise ProviderFailure("INVALID_PROVIDER_RESPONSE")
        buffer.extend(chunk)
        while (newline := buffer.find(b"\n")) >= 0:
            line = bytes(buffer[:newline]).removesuffix(b"\r")
            del buffer[: newline + 1]
            event_bytes += newline + 1
            if event_bytes > MAX_EVENT_BYTES:
                raise ProviderFailure("INVALID_PROVIDER_RESPONSE")
            if line.startswith(b"data:"):
                data.append(line[5:].removeprefix(b" "))
            elif not line:
                if data:
                    try:
                        value = json.loads(b"\n".join(data).decode("utf-8"))
                    except (UnicodeError, ValueError, RecursionError):
                        raise ProviderFailure("INVALID_PROVIDER_RESPONSE") from None
                    if not isinstance(value, dict) or not isinstance(value.get("type"), str):
                        raise ProviderFailure("INVALID_PROVIDER_RESPONSE")
                    yield value
                    data.clear()
                event_bytes = 0
        if event_bytes + len(buffer) > MAX_EVENT_BYTES:
            raise ProviderFailure("INVALID_PROVIDER_RESPONSE")
    # A partially received event cannot confirm completion.
    if buffer or data:
        raise ProviderFailure("INVALID_PROVIDER_RESPONSE")


def strict_schema(schema: dict[str, Any]) -> dict[str, Any]:
    """Adapt the existing agent schema to required keys on the provider boundary."""
    result = {key: value for key, value in schema.items() if key not in {"default", "title"}}
    for key in ("properties", "$defs"):
        if key in result:
            result[key] = {name: strict_schema(value) for name, value in result[key].items()}
    if "properties" in result:
        result["required"] = list(result["properties"])
        result["additionalProperties"] = False
    if "anyOf" in result:
        result["anyOf"] = [strict_schema(item) for item in result["anyOf"]]
    if "items" in result:
        result["items"] = strict_schema(result["items"])
    elif result.get("type") == "array" and result.get("maxItems") == 0:
        # Empty tuples still need a schema for items. Application validation remains exact.
        result["items"] = {"type": "string"}
    return result


class OpenAILanguageModel(OpenAITransport):
    provider_id = "openai"
    origin = TEXT_ORIGIN
    service_tier: str | None = None

    def __init__(
        self,
        api_key: str,
        model: str,
        *,
        max_tokens: int,
        max_input_bytes: int = 32000,
        project_id: str = "",
        cooldown: ProviderCooldown | None = None,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        if type(max_tokens) is not int or not 16 <= max_tokens <= 8192:
            raise ValueError("OpenAI output token limit must be 16–8192")
        self.max_tokens = max_tokens
        if not 1024 <= max_input_bytes <= 32000:
            raise ValueError("Invalid OpenAI input bound")
        self.max_input_bytes = max_input_bytes
        super().__init__(api_key, model, cooldown=cooldown, transport=transport)
        if project_id:
            self.client.headers["OpenAI-Project"] = project_id

    def usage(self, response: object) -> tuple[int, int]:
        if not isinstance(response, dict) or response.get("status") != "completed":
            raise ProviderFailure("INVALID_PROVIDER_RESPONSE")
        usage = response.get("usage")
        if not isinstance(usage, dict):
            raise ProviderFailure("INVALID_PROVIDER_RESPONSE")
        input_tokens, output_tokens = usage.get("input_tokens"), usage.get("output_tokens")
        if (
            type(input_tokens) is not int
            or not 0 <= input_tokens <= self.max_input_bytes + 1024
            or type(output_tokens) is not int
            or not 0 <= output_tokens <= self.max_tokens
        ):
            raise ProviderFailure("INVALID_PROVIDER_RESPONSE")
        return input_tokens, output_tokens

    async def lookup_source(self, payload: dict[str, Any], tool: SourceTool) -> Usage:
        # The provider can propose one reference. The application checks the
        # exact scope and supplies a new spend permit before the final request.
        references = tool.references
        if (
            not 1 <= len(references) <= 4
            or len(set(references)) != len(references)
            or any(not re.fullmatch(r"source-[0-3]", reference) for reference in references)
        ):
            raise ProviderFailure("INVALID_PROVIDER_RESPONSE")
        if not await tool.reserve(1):
            raise ProviderFailure("PROVIDER_UNAVAILABLE")
        plan = {
            "model": self.model,
            "instructions": "Select one approved source reference relevant to the user question.",
            "input": payload["input"],
            "store": False,
            "stream": False,
            "max_output_tokens": self.max_tokens,
            "include": ["reasoning.encrypted_content"],
            "parallel_tool_calls": False,
            "tool_choice": {"type": "function", "name": SOURCE_LOOKUP},
            "tools": [
                {
                    "type": "function",
                    "name": SOURCE_LOOKUP,
                    "description": "Read one reference supplied by this application.",
                    "strict": True,
                    "parameters": {
                        "type": "object",
                        "properties": {"reference": {"type": "string", "enum": list(references)}},
                        "required": ["reference"],
                        "additionalProperties": False,
                    },
                }
            ],
        }
        body = bytearray()
        async with aclosing(
            self.stream_response(self.origin + "/v1/responses", plan, {"application/json"})
        ) as stream:
            async for chunk in stream:
                body.extend(chunk)
                if len(body) > MAX_EVENT_BYTES:
                    raise ProviderFailure("INVALID_PROVIDER_RESPONSE")
        try:
            response = json.loads(body)
            input_tokens, output_tokens = self.usage(response)
            output = response.get("output")
            if (
                not isinstance(output, list)
                or not 1 <= len(output) <= 4
                or any(
                    not isinstance(item, dict)
                    or item.get("type") not in {"function_call", "reasoning"}
                    for item in output
                )
            ):
                raise ProviderFailure("INVALID_PROVIDER_RESPONSE")
            calls = [item for item in output if item["type"] == "function_call"]
            if len(calls) != 1:
                raise ProviderFailure("INVALID_PROVIDER_RESPONSE")
            call = calls[0]
            call_id, args = call.get("call_id"), call.get("arguments")
            if (
                call.get("name") != SOURCE_LOOKUP
                or call.get("status") != "completed"
                or not isinstance(call_id, str)
                or not re.fullmatch(r"call_[A-Za-z0-9_-]{1,96}", call_id)
                or not isinstance(args, str)
                or not 0 < len(args) <= 256
            ):
                raise ProviderFailure("INVALID_PROVIDER_RESPONSE")
            supplied = json.loads(args)
            if (
                not isinstance(supplied, dict)
                or set(supplied) != {"reference"}
                or supplied["reference"] not in references
            ):
                raise ProviderFailure("INVALID_PROVIDER_RESPONSE")
        except (ValueError, UnicodeError, RecursionError):
            raise ProviderFailure("INVALID_PROVIDER_RESPONSE") from None
        reference = supplied["reference"]
        source = await tool.lookup(reference)
        if not isinstance(source, str) or not source.strip() or len(source.encode()) > 8000:
            raise ProviderFailure("PROVIDER_UNAVAILABLE")
        payload["input"].extend(output)
        payload["input"].append(
            {
                "type": "function_call_output",
                "call_id": call_id,
                "output": json.dumps({"reference": reference, "text": source}, ensure_ascii=False),
            }
        )
        wire_input = json.dumps(payload["input"], ensure_ascii=False) + payload["instructions"]
        if len(wire_input.encode()) > self.max_input_bytes:
            raise ProviderFailure("INVALID_PROVIDER_RESPONSE")
        if not await tool.reserve(2):
            raise ProviderFailure("PROVIDER_UNAVAILABLE")
        logger.info('{"event":"assistant.source_lookup.authorized","depth":1}')
        return Usage(input_tokens, output_tokens)

    async def stream(self, request: InferenceInput) -> AsyncIterator[TextDelta]:
        content = json.dumps(
            {
                "question": request.question,
                "context": request.context
                if request.source_tool is None
                else request.source_tool.references,
            },
            ensure_ascii=False,
        )
        if (
            not request.question.strip()
            or len((content + request.instructions).encode()) > self.max_input_bytes
        ):
            raise ProviderFailure("INVALID_PROVIDER_RESPONSE")
        payload = {
            "model": self.model,
            "instructions": request.instructions,
            "input": [{"role": "user", "content": content}],
            "stream": True,
            "store": False,
            "max_output_tokens": self.max_tokens,
        }
        if self.service_tier is not None:
            payload["service_tier"] = self.service_tier
        if request.output_schema is not None:
            payload["text"] = {
                "format": {
                    "type": "json_schema",
                    "name": "vaartiva_agent_output",
                    "strict": True,
                    "schema": strict_schema(request.output_schema),
                }
            }
        spent = Usage(0, 0)
        if request.source_tool is not None:
            if request.output_schema is None:
                raise ProviderFailure("INVALID_PROVIDER_RESPONSE")
            spent = await self.lookup_source(payload, request.source_tool)
        sequence = 0
        async with aclosing(
            self.stream_response(self.origin + "/v1/responses", payload, {"text/event-stream"})
        ) as chunks:
            async for event in response_events(chunks):
                kind = event["type"]
                if kind == "response.output_text.delta":
                    delta = event.get("delta")
                    if not isinstance(delta, str) or len(delta.encode()) > 8000 or sequence >= 1023:
                        raise ProviderFailure("INVALID_PROVIDER_RESPONSE")
                    if delta:
                        yield TextDelta(sequence, delta)
                        sequence += 1
                elif kind == "response.completed":
                    input_tokens, output_tokens = self.usage(event.get("response"))
                    yield TextDelta(
                        sequence,
                        "",
                        Usage(
                            input_tokens + (spent.input_tokens or 0),
                            output_tokens + (spent.output_tokens or 0),
                        ),
                    )
                    return
                elif kind in {"error", "response.failed", "response.incomplete"} or kind.startswith(
                    ("response.refusal.", "response.function_call_arguments.")
                ):
                    raise ProviderFailure("INVALID_PROVIDER_RESPONSE")
                elif kind == "response.output_item.added":
                    item = event.get("item")
                    if not isinstance(item, dict) or item.get("type") not in {
                        "reasoning",
                        "message",
                    }:
                        raise ProviderFailure("INVALID_PROVIDER_RESPONSE")
        raise ProviderFailure("INVALID_PROVIDER_RESPONSE")


class OpenAITextToSpeech(OpenAITransport):
    provider_id = "openai"

    def __init__(
        self,
        api_key: str,
        model: str,
        voice: str,
        region: Literal["us", "eu"],
        *,
        cooldown: ProviderCooldown | None = None,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        if region not in SPEECH_ORIGINS or not MODEL_ID.fullmatch(voice):
            raise ValueError("OpenAI speech requires an explicit supported region and voice")
        self.url = SPEECH_ORIGINS[region] + "/v1/audio/speech"
        self.voice = voice
        super().__init__(api_key, model, cooldown=cooldown, transport=transport)

    async def stream(self, text: str) -> AsyncIterator[AudioChunk]:
        if not text.strip() or len(text.encode()) > 4096:
            raise ProviderFailure("INVALID_PROVIDER_RESPONSE")
        payload = {
            "model": self.model,
            "voice": self.voice,
            "input": text,
            "response_format": "pcm",
            "stream_format": "audio",
        }
        pending = bytearray()
        total = 0
        async with aclosing(
            self.stream_response(self.url, payload, {"audio/pcm", "application/octet-stream"})
        ) as chunks:
            async for chunk in chunks:
                total += len(chunk)
                if total > 24000 * 2 * 30:
                    raise ProviderFailure("INVALID_PROVIDER_RESPONSE")
                pending.extend(chunk)
                while len(pending) >= 960:
                    yield AudioChunk(bytes(pending[:960]))
                    del pending[:960]
        if not total or len(pending) % 2:
            raise ProviderFailure("INVALID_PROVIDER_RESPONSE")
        if pending:
            yield AudioChunk(bytes(pending))

"""Region-bound Deepgram adapter. Domain authorization remains outside this module."""

from __future__ import annotations

import asyncio
import json
import logging
import math
import time
from collections.abc import AsyncIterator, Awaitable, Callable
from typing import Literal, Protocol
from urllib.parse import urlencode
from uuid import uuid4, uuid5

from websockets.exceptions import ConnectionClosedOK, InvalidStatus, WebSocketException

from app.transcription import GapReason, RecognitionResult, SessionFailure

REGIONAL_ENDPOINT = "wss://api.in.deepgram.com/v1/listen"
WIRE_ERRORS = (OSError, TimeoutError, WebSocketException, ValueError)


class SpeechWire(Protocol):
    async def send(self, message: str | bytes) -> None: ...
    async def recv(self) -> str | bytes: ...
    async def close(self) -> None: ...


async def regional_connect(url: str, key: str, timeout: float) -> SpeechWire:
    from websockets.asyncio.client import connect

    class RegionalConnect(connect):
        def process_redirect(self, exc: Exception) -> Exception:
            # The library normally follows redirects. Every redirect is refused,
            # including redirects carrying the credential to another region.
            return exc

    # A dedicated non-propagating logger prevents transport debug frames/headers
    # from leaking content even if an operator enables root DEBUG logging.
    wire_log = logging.Logger("vaartiva.deepgram.wire", logging.CRITICAL + 1)
    wire_log.addHandler(logging.NullHandler())
    return await RegionalConnect(
        url,
        additional_headers={"Authorization": f"Token {key}"},
        proxy=None,
        compression=None,
        open_timeout=timeout,
        close_timeout=1,
        ping_interval=5,
        ping_timeout=5,
        max_size=65536,
        max_queue=4,
        write_limit=6400,
        logger=wire_log,
    )


class DeepgramProvider:
    provider_id = "deepgram"

    def __init__(
        self,
        key: str,
        *,
        endpoint: str = REGIONAL_ENDPOINT,
        timeout: float = 1,
        connector: Callable[[str, str, float], Awaitable[SpeechWire]] = regional_connect,
    ):
        if endpoint != REGIONAL_ENDPOINT or not key or not 0 < timeout <= 5:
            raise ValueError("Approved regional speech configuration required")
        self._key, self.timeout, self._connect = key, timeout, connector
        self.url = (
            endpoint
            + "?"
            + urlencode(
                {
                    "model": "nova-3",
                    "language": "multi",
                    "mip_opt_out": "true",
                    "encoding": "linear16",
                    "sample_rate": 16000,
                    "channels": 1,
                    "interim_results": "true",
                    "endpointing": "300",
                    "punctuate": "true",
                    "smart_format": "true",
                    "diarize": "false",
                }
            )
        )

    async def open(self, *, sample_rate: Literal[16000], channels: Literal[1]) -> DeepgramStream:
        if (sample_rate, channels) != (16000, 1):
            raise SessionFailure(GapReason.STT_PROVIDER_FAILURE)
        try:
            async with asyncio.timeout(self.timeout):
                wire = await self._connect(self.url, self._key, self.timeout)
        except InvalidStatus as error:
            status = error.response.status_code
            classification = {
                401: "provider_authorization",
                402: "provider_billing",
                403: "provider_authorization",
                429: "provider_rate_limit",
            }.get(status)
            raise SessionFailure(
                GapReason.CAPACITY_LIMIT
                if status in (402, 429)
                else GapReason.STT_PROVIDER_FAILURE,
                classification=classification,
            ) from None
        except WIRE_ERRORS:
            # Provider responses, URLs with credentials and handshake errors are
            # deliberately excluded from exception messages and operational logs.
            raise SessionFailure(GapReason.STT_PROVIDER_FAILURE) from None
        return DeepgramStream(wire, self.timeout)


class DeepgramStream:
    def __init__(self, wire: SpeechWire, timeout: float):
        self.wire, self.timeout = wire, timeout
        self.namespace = uuid4()
        self._finishing = False
        self._closed = False
        self._last_send = time.monotonic()
        self._send_lock = asyncio.Lock()
        self._keepalive_task = asyncio.create_task(self._keepalive())

    async def _write(self, value: str | bytes) -> None:
        async with self._send_lock:
            async with asyncio.timeout(self.timeout):
                await self.wire.send(value)
            self._last_send = time.monotonic()

    async def _keepalive(self) -> None:
        try:
            while not self._closed and not self._finishing:
                await asyncio.sleep(3)
                if not self._finishing and time.monotonic() - self._last_send >= 3:
                    await self._write('{"type":"KeepAlive"}')
        except WIRE_ERRORS:
            await self.wire.close()

    async def send(self, pcm: bytes) -> None:
        if self._finishing or self._closed or len(pcm) != 640:
            raise SessionFailure(GapReason.STT_PROVIDER_FAILURE)
        try:
            await self._write(pcm)
        except WIRE_ERRORS:
            raise SessionFailure(GapReason.STT_PROVIDER_FAILURE) from None

    def _result(self, message: dict) -> RecognitionResult | None:
        if message.get("type") == "Error":
            raise ValueError("Provider failure")
        if message.get("type") != "Results":
            return None
        final = message.get("is_final")
        start, duration = message.get("start"), message.get("duration")
        if (
            type(final) is not bool
            or type(start) not in (int, float)
            or type(duration) not in (int, float)
            or not math.isfinite(start)
            or not math.isfinite(duration)
            or not 0 <= start <= 600
            or not 0 <= duration <= 600 - start
            or message.get("channel_index") != [0, 1]
        ):
            raise ValueError("Invalid result interval")
        alternatives = message["channel"]["alternatives"]
        if not isinstance(alternatives, list) or not 1 <= len(alternatives) <= 5:
            raise ValueError("Invalid alternatives")
        alternative = alternatives[0]
        text = alternative["transcript"]
        if not isinstance(text, str) or len(text.encode("utf-8")) > 8000:
            raise ValueError("Invalid transcript")
        if not text.strip():
            return None  # Silence and empty finalization acknowledgements have no speech.
        confidence = alternative.get("confidence")
        if confidence is not None and (
            type(confidence) not in (int, float)
            or not math.isfinite(confidence)
            or not 0 <= confidence <= 1
        ):
            raise ValueError("Invalid confidence")
        languages = alternative.get("languages", [])
        language = (
            languages[0]
            if isinstance(languages, list) and len(languages) == 1
            else "mul"
            if isinstance(languages, list) and len(languages) > 1
            else None
        )
        if language is not None and (not isinstance(language, str) or len(language) > 35):
            raise ValueError("Invalid language")
        start_ms, end_ms = round(start * 1000), round((start + duration) * 1000)
        if start_ms >= end_ms:
            raise ValueError("Empty spoken interval")
        self._caption_revision = getattr(self, "_caption_revision", 0) + 1
        return RecognitionResult(
            uuid5(self.namespace, f"segment:{start_ms}"),
            start_ms,
            end_ms,
            text,
            final,
            language,
            confidence,
            self._caption_revision,
        )

    async def results(self) -> AsyncIterator[RecognitionResult]:
        try:
            while True:
                try:
                    raw = await self.wire.recv()
                except ConnectionClosedOK:
                    # CloseStream closes normally after all final results and
                    # metadata. Unexpected disconnects always create a gap.
                    if self._finishing:
                        return
                    raise
                if not isinstance(raw, str) or len(raw.encode("utf-8")) > 65536:
                    raise ValueError("Invalid provider message")
                message = json.loads(raw)
                if not isinstance(message, dict):
                    raise ValueError("Invalid provider message")
                if self._finishing and message.get("type") == "Metadata":
                    return
                result = self._result(message)
                if result is not None:
                    yield result
        except (*WIRE_ERRORS, KeyError, TypeError, IndexError):
            raise SessionFailure(GapReason.STT_PROVIDER_FAILURE) from None

    async def finish(self) -> None:
        self._finishing = True
        self._keepalive_task.cancel()
        await asyncio.gather(self._keepalive_task, return_exceptions=True)
        try:
            await self._write('{"type":"CloseStream"}')
        except WIRE_ERRORS:
            raise SessionFailure(GapReason.STT_PROVIDER_FAILURE) from None

    async def aclose(self) -> None:
        self._closed = True
        self._keepalive_task.cancel()
        await asyncio.gather(self._keepalive_task, return_exceptions=True)
        transport = getattr(self.wire, "transport", None)
        if transport is not None:
            # Cancellation must discard buffered writes rather than draining
            # queued PCM during a graceful WebSocket close handshake.
            transport.abort()
        async with asyncio.timeout(self.timeout):
            await self.wire.close()

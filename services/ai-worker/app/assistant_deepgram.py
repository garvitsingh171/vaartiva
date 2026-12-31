"""India Flux synthesis for the consent-controlled assistant publisher."""

import json
import re
from collections.abc import AsyncIterator, Awaitable, Callable
from urllib.parse import urlencode

from websockets.exceptions import InvalidStatus

from app.assistant_providers import AudioChunk, ProviderFailure
from app.transcription_deepgram import WIRE_ERRORS, SpeechWire, regional_connect

MODEL = re.compile(r"flux-[a-z0-9-]+-(?:en|hi)")


class DeepgramTextToSpeech:
    provider_id = "deepgram"

    def __init__(
        self,
        api_key: str,
        model: str,
        *,
        connector: Callable[[str, str, float], Awaitable[SpeechWire]] = regional_connect,
    ):
        if not api_key or len(model) > 100 or not MODEL.fullmatch(model):
            raise ValueError("Approved India Flux voice and credential required")
        self.model = model
        self.key = api_key
        self.connect = connector
        self.wire: SpeechWire | None = None
        self.billable_characters: int | None = None
        self.url = "wss://api.in.deepgram.com/v2/speak?" + urlencode(
            {"model": model, "encoding": "linear16", "sample_rate": 24000, "mip_opt_out": "true"}
        )

    async def stream(self, text: str) -> AsyncIterator[AudioChunk]:
        ceiling = len(text.encode())
        if not text.strip() or ceiling > 4000 or self.wire is not None:
            raise ProviderFailure("INVALID_PROVIDER_RESPONSE")
        pending = bytearray()
        total = 0
        speech_id = None
        try:
            wire = await self.connect(self.url, self.key, 3)
            self.wire = wire
            connected = self.event(await wire.recv())
            if connected.get("type") != "Connected" or connected.get("model_name") != self.model:
                raise ProviderFailure("INVALID_PROVIDER_RESPONSE")
            await wire.send(json.dumps({"type": "Speak", "text": text}, ensure_ascii=False))
            await wire.send('{"type":"Flush"}')
            while True:
                message = await wire.recv()
                if isinstance(message, bytes):
                    total += len(message)
                    if not speech_id or total > 24000 * 2 * 30:
                        raise ProviderFailure("INVALID_PROVIDER_RESPONSE")
                    pending.extend(message)
                    while len(pending) >= 960:
                        yield AudioChunk(bytes(pending[:960]))
                        del pending[:960]
                    continue
                event = self.event(message)
                kind = event.get("type")
                if kind == "SpeechStarted" and speech_id is None:
                    speech_id = event.get("speech_id")
                    if not isinstance(speech_id, str) or not 0 < len(speech_id) <= 100:
                        raise ProviderFailure("INVALID_PROVIDER_RESPONSE")
                elif kind == "SpeechMetadata":
                    billed = event.get("billable_character_count")
                    if (
                        not speech_id
                        or event.get("speech_id") != speech_id
                        or type(billed) is not int
                        or not 1 <= billed <= ceiling
                        or not total
                        or len(pending) % 2
                    ):
                        raise ProviderFailure("INVALID_PROVIDER_RESPONSE")
                    self.billable_characters = billed
                    if pending:
                        yield AudioChunk(bytes(pending))
                    return
                elif kind != "Flushed" or event.get("speech_id") != speech_id:
                    raise ProviderFailure("INVALID_PROVIDER_RESPONSE")
        except InvalidStatus as error:
            code = (
                "PROVIDER_RATE_LIMITED"
                if error.response.status_code == 429
                else "PROVIDER_UNAVAILABLE"
            )
            raise ProviderFailure(code) from None
        except WIRE_ERRORS:
            raise ProviderFailure("PROVIDER_UNAVAILABLE") from None
        finally:
            await self.aclose()

    @staticmethod
    def event(message: str | bytes) -> dict:
        if not isinstance(message, str) or len(message) > 16384:
            raise ProviderFailure("INVALID_PROVIDER_RESPONSE")
        value = json.loads(message)
        if not isinstance(value, dict):
            raise ProviderFailure("INVALID_PROVIDER_RESPONSE")
        return value

    async def aclose(self) -> None:
        if self.wire is not None:
            wire, self.wire = self.wire, None
            await wire.close()

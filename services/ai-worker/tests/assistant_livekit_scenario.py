"""Opt-in official RTC/SFU acceptance using synthetic PCM, no external providers."""

import asyncio
import json
import math
import os
import sys
import time
from array import array
from uuid import uuid4

import httpx
import jwt
from livekit import rtc
from livekit.rtc._ffi_client import FfiClient

from app.assistant_deepgram import DeepgramTextToSpeech
from app.assistant_media import LiveKitAgentMedia
from app.assistant_openai import OpenAITextToSpeech
from app.assistant_providers import speak


async def scenario(*, india_voice=False):
    url = os.environ["LIVEKIT_TRANSCRIPTION_TEST_URL"]
    if url != "ws://127.0.0.1:56380":
        raise ValueError("Acceptance requires the isolated synthetic local SFU")
    room_name, identity = f"assistant-test-{uuid4()}", f"ai_{uuid4()}_1"
    secret = "synthetic-local-speech-secret-at-least-32"

    def token(subject, grant):
        now = int(time.time())
        return jwt.encode(
            {
                "iss": "synthetic-speech-test",
                "sub": subject,
                "nbf": now - 1,
                "exp": now + 60,
                "video": {"room": room_name, **grant},
            },
            secret,
            algorithm="HS256",
        )

    listener = rtc.Room()
    agent, output, stream = None, None, None
    subscribed, unpublished = asyncio.Event(), asyncio.Event()
    received = []

    @listener.on("track_subscribed")
    def track_subscribed(track, publication, participant):
        nonlocal stream
        if participant.identity != identity:
            return
        assert participant.identity == identity
        assert publication.source == rtc.TrackSource.SOURCE_MICROPHONE
        stream = rtc.AudioStream(track, sample_rate=24000, num_channels=1)
        subscribed.set()

    @listener.on("track_unpublished")
    def track_unpublished(_publication, participant):
        if participant.identity == identity:
            unpublished.set()

    try:
        await listener.connect(
            url,
            token(
                "synthetic-listener", {"roomJoin": True, "canSubscribe": True, "canPublish": False}
            ),
        )
        agent = await LiveKitAgentMedia().connect(
            url,
            token(
                identity,
                {
                    "roomJoin": True,
                    "canSubscribe": False,
                    "canPublish": False,
                    "canPublishData": False,
                },
            ),
        )
        assert agent.connected and agent.name == room_name and agent.identity == identity
        assert not agent.transport.room.remote_participants["synthetic-listener"].track_publications
        # The same server-admin permission transition used by the business API.
        async with httpx.AsyncClient(timeout=2, trust_env=False) as client:
            result = await client.post(
                "http://127.0.0.1:56380/twirp/livekit.RoomService/UpdateParticipant",
                headers={"Authorization": "Bearer " + token("vaartiva-api", {"roomAdmin": True})},
                json={
                    "room": room_name,
                    "identity": identity,
                    "permission": {
                        "canPublish": True,
                        "canPublishSources": [2],
                        "canSubscribe": False,
                        "canPublishData": False,
                    },
                },
            )
            assert result.status_code == 200
        output = await agent.audio_output()

        samples = array(
            "h", (round(4000 * math.sin(2 * math.pi * 440 * n / 24000)) for n in range(24000))
        )
        if sys.byteorder != "little":
            samples.byteswap()

        def reply(request: httpx.Request) -> httpx.Response:
            assert request.url == "https://eu.api.openai.com/v1/audio/speech"
            return httpx.Response(
                200, headers={"content-type": "audio/pcm"}, content=samples.tobytes()
            )

        class FluxWire:
            def __init__(self):
                self.messages = iter(
                    (
                        '{"type":"Connected","model_name":"flux-rajesh-hi"}',
                        '{"type":"SpeechStarted","speech_id":"synthetic"}',
                        samples.tobytes(),
                        '{"type":"SpeechMetadata","speech_id":"synthetic","billable_character_count":20}',
                    )
                )

            async def send(self, text):
                assert json.loads(text)["type"] in {"Speak", "Flush"}

            async def recv(self):
                return next(self.messages)

            async def close(self):
                pass

        async def flux_connect(url, key, timeout):
            assert url.startswith("wss://api.in.deepgram.com/v2/speak?")
            assert "mip_opt_out=true" in url and key == "synthetic-flux" and timeout == 3
            return FluxWire()

        def voice():
            if india_voice:
                return DeepgramTextToSpeech(
                    "synthetic-flux", "flux-rajesh-hi", connector=flux_connect
                )
            return OpenAITextToSpeech(
                "synthetic-key",
                "speech-fixture",
                "marin",
                "eu",
                transport=httpx.MockTransport(reply),
            )

        async def send():
            nonlocal output
            owned, output = output, None
            await speak(
                voice,
                "Synthetic receipt. तकनीकी परीक्षण।",
                owned,
                authorized=True,
            )

        async def receive():
            await subscribed.wait()
            async for event in stream:
                received.append(event.frame.samples_per_channel)
                if len(received) >= 3:
                    return

        async with asyncio.timeout(15):
            await asyncio.gather(send(), receive())
            assert sum(received) > 0
            await unpublished.wait()
        assert not agent.transport.room.local_participant.track_publications
    finally:
        listener.off("track_subscribed", track_subscribed)
        listener.off("track_unpublished", track_unpublished)
        if output is not None:
            await output.clear()
        if stream is not None:
            await stream.aclose()
            stream = None
        if agent is not None:
            await agent.aclose()
            assert not agent.connected
            agent = None
        await listener.disconnect()


if __name__ == "__main__":
    india_voice = sys.argv[1:] == ["--flux"]

    async def main():
        try:
            await scenario(india_voice=india_voice)
        finally:
            # The native runtime can call back during interpreter shutdown.
            # Finish its shutdown with the test event loop still running.
            if FfiClient._instance is not None:
                await asyncio.to_thread(FfiClient._instance._dispose)

    asyncio.run(main())
    provider = "India Flux" if india_voice else "OpenAI"
    print(f"Mock {provider} speech over local LiveKit publication and cleanup passed")

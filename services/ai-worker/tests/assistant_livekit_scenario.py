"""Opt-in official RTC/SFU acceptance using synthetic PCM, no external providers."""

import asyncio
import math
import os
import time
from array import array
from uuid import uuid4

import httpx
import jwt
from livekit import rtc

from app.assistant_media import LiveKitAgentMedia
from app.assistant_providers import AudioChunk


async def scenario():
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

        async def send():
            for frame in range(50):
                samples = array(
                    "h",
                    (
                        round(4000 * math.sin(2 * math.pi * 440 * (frame * 480 + n) / 24000))
                        for n in range(480)
                    ),
                )
                await output.publish(AudioChunk(samples.tobytes()))
            await output.finish()

        async def receive():
            await subscribed.wait()
            async for event in stream:
                received.append(event.frame.samples_per_channel)
                if len(received) >= 3:
                    return

        async with asyncio.timeout(15):
            await asyncio.gather(send(), receive())
            assert sum(received) > 0
            await output.clear()
            output = None
            await unpublished.wait()
        assert not agent.transport.room.local_participant.track_publications
    finally:
        if output is not None:
            await output.clear()
        if stream is not None:
            await stream.aclose()
        if agent is not None:
            await agent.aclose()
            assert not agent.connected
        await listener.disconnect()


if __name__ == "__main__":
    asyncio.run(scenario())
    print("Synthetic assistant RTC presence, audio delivery and cleanup passed")

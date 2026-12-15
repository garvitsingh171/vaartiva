"""Opt-in local SFU/official-SDK acceptance with synthetic PCM, no paid provider."""

import asyncio
import math
import os
import time
from array import array
from datetime import UTC, datetime
from uuid import uuid4

import jwt
from livekit import rtc
from test_transcription import Provider, lease

from app.assistant_barge_in import BargeInDetector
from app.transcription import GapReason, Permit, SessionFailure, TrackSession
from app.transcription_media import LiveKitMedia


async def scenario():
    transport = LiveKitMedia()
    url = os.environ["LIVEKIT_TRANSCRIPTION_TEST_URL"]
    if url != "ws://127.0.0.1:56380":
        raise ValueError("This acceptance scenario requires its isolated local SFU")
    async with asyncio.timeout(10):
        while True:
            try:
                _reader, writer = await asyncio.open_connection("127.0.0.1", 56380)
                writer.close()
                await writer.wait_closed()
                break
            except OSError:
                await asyncio.sleep(0.1)  # Listener readiness, not media ordering.
    secret = "synthetic-local-speech-secret-at-least-32"
    room_name = f"speech-test-{uuid4()}"

    def token(identity, publish):
        now = int(time.time())
        return jwt.encode(
            {
                "iss": "synthetic-speech-test",
                "sub": identity,
                "nbf": now - 1,
                "exp": now + 120,
                "video": {
                    "roomJoin": True,
                    "room": room_name,
                    "canPublish": publish,
                    "canSubscribe": not publish,
                },
            },
            secret,
            algorithm="HS256",
        )

    identities = [f"r_{uuid4()}", f"a_{uuid4()}"]
    publishers = [rtc.Room(), rtc.Room()]
    sources = [rtc.AudioSource(16000, 1, queue_size_ms=20) for _ in publishers]
    recorder = None
    sending = []
    try:
        for room, identity, source in zip(publishers, identities, sources, strict=True):
            await room.connect(url, token(identity, True))
            track = rtc.LocalAudioTrack.create_audio_track("synthetic-microphone", source)
            await room.local_participant.publish_track(
                track, rtc.TrackPublishOptions(source=rtc.TrackSource.SOURCE_MICROPHONE)
            )
        recorder = await transport.connect(url, token("speech-recorder", False))
        remote = [recorder.room.remote_participants[identity] for identity in identities]
        publications = [
            next(iter(participant.track_publications.values())) for participant in remote
        ]
        assert all(publication.track is None for publication in publications)
        now = datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")
        authority = lease(
            identity=identities[0],
            participantSid=remote[0].sid,
            trackSid=publications[0].sid,
            startedAt=now,
        )
        denied = authority.model_copy(
            update={
                "eligible": False,
                "identity": identities[1],
                "participant_sid": remote[1].sid,
                "track_sid": publications[1].sid,
            }
        )
        try:
            await anext(recorder.audio(denied, Permit(authority, time.monotonic() + 1)))
        except SessionFailure:
            pass
        else:
            raise AssertionError("Ineligible audio was subscribed")

        async def publish(source, frequency):
            sample = 0
            while True:
                pcm = array(
                    "h",
                    (
                        round(5000 * math.sin(2 * math.pi * frequency * (sample + n) / 16000))
                        for n in range(320)
                    ),
                )
                await source.capture_frame(rtc.AudioFrame(pcm.tobytes(), 16000, 1, 320))
                sample += 320

        sending = [
            asyncio.create_task(publish(source, frequency))
            for source, frequency in zip(sources, [440, 880], strict=True)
        ]

        class Control:
            allowed = True
            finals = []
            gaps = []

            async def renew(self, value, _start, _end, _active):
                if not self.allowed:
                    raise SessionFailure(GapReason.CONSENT_REVOKED)
                return Permit(value, time.monotonic() + 1)

            async def persist(self, _lease, result, _origin):
                self.finals.append(result)

            async def gap(self, _lease, reason):
                self.gaps.append(reason)

        control, provider = Control(), Provider()
        permit = Permit(authority, time.monotonic() + 1)
        session = TrackSession(control, provider, permit)
        audio = recorder.audio(authority, permit)

        activity = BargeInDetector(0.8, 1.5)
        interruptions = []

        async def finite():
            try:
                for _ in range(120):
                    frame = await anext(audio)
                    assert frame.valid()
                    speaker = activity.observe(recorder.active_microphones(), time.monotonic())
                    if speaker is not None:
                        interruptions.append(speaker)
                    yield frame
            finally:
                await audio.aclose()

        async with asyncio.timeout(10):
            await session.run(finite())
        assert len(provider.stream.accepted) == 120
        assert provider.stream.closed and len(control.finals) == 120
        assert len(interruptions) == 1 and interruptions[0][0] == identities[0]
        assert not recorder.active_microphones(), "Stopped streams must not supply activity"
        assert publications[1].track is None, "declining publication must remain unsubscribed"
        assert session.metrics["active_sessions"] == 0
        print(
            "PASS: official LiveKit SDK/SFU; selective microphone, PCM16k/20ms, finals and cleanup"
        )
    finally:
        for task in sending:
            task.cancel()
        await asyncio.gather(*sending, return_exceptions=True)
        if recorder is not None:
            await recorder.aclose()
        for source in sources:
            await source.aclose()
        await asyncio.gather(*(room.disconnect() for room in publishers))


if __name__ == "__main__":
    asyncio.run(scenario())

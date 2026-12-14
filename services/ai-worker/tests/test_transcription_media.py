import asyncio
import time
from types import SimpleNamespace

import pytest
from livekit import rtc
from test_transcription import lease

from app.transcription import Permit
from app.transcription_media import LiveKitRoom


@pytest.mark.parametrize("failure", ["unsubscribe", "listener"])
def test_sdk_cleanup_attempts_every_resource_before_propagating_failure(monkeypatch, failure):
    async def scenario():
        authority = lease()
        removed = []
        streams = []

        class Publication:
            source = rtc.TrackSource.SOURCE_MICROPHONE
            track = object()

            def set_subscribed(self, enabled):
                if not enabled and failure == "unsubscribe":
                    raise RuntimeError("Synthetic unsubscribe failure")

        def off(event, _callback):
            removed.append(event)
            if failure == "listener":
                raise RuntimeError("Synthetic listener failure")

        room = SimpleNamespace(
            remote_participants={
                authority.identity: SimpleNamespace(
                    sid=authority.participant_sid,
                    track_publications={authority.track_sid: Publication()},
                )
            },
            on=lambda *_args: None,
            off=off,
        )

        class AudioStream:
            closed = False

            def __init__(self, _track, **options):
                assert options == {
                    "sample_rate": 16000,
                    "num_channels": 1,
                    "frame_size_ms": 20,
                    "capacity": 1,
                }
                streams.append(self)

            def __aiter__(self):
                return self

            async def __anext__(self):
                return SimpleNamespace(frame=SimpleNamespace(data=bytes(640)))

            async def aclose(self):
                self.closed = True

        monkeypatch.setattr(rtc, "AudioStream", AudioStream)
        audio = LiveKitRoom(room).audio(authority, Permit(authority, time.monotonic() + 1))
        assert (await anext(audio)).valid()
        with pytest.raises(RuntimeError):
            await audio.aclose()
        assert removed == ["track_subscribed"] and streams[0].closed

    asyncio.run(scenario())

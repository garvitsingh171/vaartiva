import asyncio
from uuid import uuid4

import pytest
from test_transcription import Provider, lease

from app import transcription_runtime
from app.config import Settings
from app.transcription import GapReason, SessionFailure
from app.transcription_runtime import StartCaptureJob, TranscriptionRuntime


class Room:
    closed = False

    async def aclose(self):
        self.closed = True


class Media:
    available = True

    def __init__(self):
        self.room = Room()

    async def connect(self, _url, _token):
        return self.room


def settings(**changes):
    return Settings(
        _env_file=None,
        transcription_enabled=True,
        transcription_api_url="http://api.test",
        transcription_livekit_url="ws://media.test",
        transcript_producer_key="synthetic-test-service-key-at-least-32",
        **changes,
    )


def job(revision=1, session_id=None):
    return StartCaptureJob(
        sessionId=session_id or uuid4(),
        requestRevision=revision,
        captureGrant="private-test-grant",
        mediaUrl="ws://media.test",
        mediaToken="private-test-media-token",
    )


def test_job_replay_is_idempotent_and_new_revision_fences_old_supervisor():
    async def scenario():
        runtime = TranscriptionRuntime(settings(), Provider(), Media())
        started, closed = asyncio.Queue(), asyncio.Queue()

        async def meeting(value):
            started.put_nowait(value.request_revision)
            try:
                await asyncio.Event().wait()
            finally:
                closed.put_nowait(value.request_revision)

        runtime._meeting = meeting
        first = job()
        await runtime.start(first)
        assert await started.get() == 1
        original = runtime.jobs[first.session_id]
        await runtime.start(first)
        assert runtime.jobs[first.session_id] is original
        await runtime.start(job(2, first.session_id))
        assert await closed.get() == 1
        assert await started.get() == 2
        with pytest.raises(SessionFailure):
            await runtime.start(first)
        assert not runtime.jobs[first.session_id].done()
        await runtime.aclose()
        assert await closed.get() == 2
        assert not runtime.jobs and not runtime._job_revisions

    asyncio.run(scenario())


def test_room_capacity_and_approved_origin_are_enforced_before_background_work():
    async def scenario():
        runtime = TranscriptionRuntime(settings(transcription_max_meetings=1), Provider(), Media())

        async def meeting(_value):
            await asyncio.Event().wait()

        runtime._meeting = meeting
        await runtime.start(job())
        with pytest.raises(SessionFailure) as error:
            await runtime.start(job())
        assert error.value.reason == GapReason.CAPACITY_LIMIT
        with pytest.raises(SessionFailure):
            await runtime.start(job().model_copy(update={"media_url": "ws://unapproved.test"}))
        await runtime.aclose()

    asyncio.run(scenario())


def test_global_stream_capacity_is_atomic_across_competing_rooms():
    async def scenario():
        runtime = TranscriptionRuntime(settings(transcription_max_streams=2), Provider(), Media())
        reservations = await asyncio.gather(*(runtime._reserve() for _ in range(20)))
        assert sum(reservations) == 2 and runtime._reserved == 2

    asyncio.run(scenario())


def test_cancel_during_claim_returns_reserved_slot_and_closes_media(monkeypatch):
    async def scenario():
        ready, wire = asyncio.Event(), lease()

        class Control:
            def __init__(self, *_args):
                pass

            async def tracks(self):
                return [wire]

            async def claim(self, *_args):
                ready.set()
                await asyncio.Event().wait()

        monkeypatch.setattr(transcription_runtime, "CaptureControl", Control)
        media = Media()
        runtime = TranscriptionRuntime(settings(), Provider(), media)
        await runtime.start(job())
        await ready.wait()
        assert runtime._reserved == 1
        await runtime.aclose()
        assert runtime._reserved == 0 and media.room.closed

    asyncio.run(scenario())

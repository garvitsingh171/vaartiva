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


@pytest.mark.parametrize(
    "restriction",
    ["none", "disabled", "expired", "revoked", "changed", "starting", "finished", "delivery"],
)
def test_barge_in_reuses_only_current_active_capture_streams(restriction):
    from types import SimpleNamespace

    from app.assistant_barge_in import BargeInDetector
    from app.transcription import Permit, State
    from app.transcription_runtime import RunningTrack

    async def scenario():
        value = lease()
        signal = ((value.identity, value.participant_sid, value.track_sid),)
        room = SimpleNamespace(active_microphones=lambda: signal)
        session = SimpleNamespace(
            state=State.STARTING if restriction == "starting" else State.ACTIVE,
            permit=Permit(value, 0 if restriction == "expired" else 10),
        )
        owned = RunningTrack(
            value, session, SimpleNamespace(done=lambda: restriction == "finished")
        )
        running = {value.track_id: owned}
        current = {
            value.track_id: value.model_copy(
                update={"eligible": False}
                if restriction == "revoked"
                else {"consent_revision": "2"}
                if restriction == "changed"
                else {}
            )
        }
        calls = []

        class Control:
            async def barge_in(self, observed, activity_id):
                calls.append(observed)
                if restriction == "delivery":
                    raise SessionFailure(GapReason.WORKER_INTERRUPTED)
                return True

        runtime = TranscriptionRuntime(
            settings(assistant_barge_in_enabled=restriction != "disabled"), Provider(), Media()
        )
        detector = BargeInDetector(0.8, 1.5)
        for now in [1, 1.9, 2.2]:
            await runtime._barge_in(room, Control(), running, current, detector, now)
        assert len(calls) == (1 if restriction in ("none", "delivery") else 0)
        assert running[value.track_id] is owned
        if restriction == "delivery":
            assert runtime.metrics["barge_in_delivery_failures"] == 1

    asyncio.run(scenario())


@pytest.mark.parametrize("retryable", [True, False])
def test_track_control_reconnects_only_after_transient_error(monkeypatch, retryable):
    async def scenario():
        calls = []
        rechecked = asyncio.Event()

        class Control:
            def __init__(self, *_args):
                pass

            async def tracks(self):
                calls.append(True)
                if len(calls) == 2:
                    raise SessionFailure(GapReason.WORKER_INTERRUPTED, retryable=retryable)
                if len(calls) == 3:
                    rechecked.set()
                return []

        monkeypatch.setattr(transcription_runtime, "CaptureControl", Control)
        media = Media()
        runtime = TranscriptionRuntime(settings(), Provider(), media)
        value = job()
        await runtime.start(value)
        if retryable:
            await asyncio.wait_for(rechecked.wait(), timeout=2)
            assert runtime.activity(value.session_id, 1) == "WAITING_FOR_AUDIO"
        else:
            await asyncio.wait_for(runtime.jobs[value.session_id], timeout=2)
            assert len(calls) == 2
            assert runtime.activity(value.session_id, 1) == "RETRY_REQUIRED"
        await runtime.aclose()
        assert media.room.closed
        assert not runtime._activity

    asyncio.run(scenario())

import asyncio
from dataclasses import replace
from uuid import uuid4

import pytest

from app.transcription import (
    AudioFrame,
    GapReason,
    Lease,
    Permit,
    RecognitionResult,
    SessionFailure,
    State,
    TrackSession,
)


class Clock:
    def __init__(self):
        self.now = 1.0
        self.ticks = asyncio.Queue()

    def __call__(self):
        return self.now

    async def sleep(self, _seconds):
        await self.ticks.get()
        self.now += 0.25


def lease(**updates):
    data = {
        "eligible": True,
        "consentRevision": "1",
        "consentState": "GRANTED",
        "policyVersion": "APPROVED-SYNTHETIC-1",
        "providerId": "synthetic-test",
        "sessionId": str(uuid4()),
        "meetingId": str(uuid4()),
        "workspaceId": str(uuid4()),
        "occurrenceId": None,
        "identity": f"r_{uuid4()}",
        "participantSid": "PA_test",
        "trackSid": "TR_test",
        "trackId": str(uuid4()),
        "streamId": str(uuid4()),
        "leaseToken": str(uuid4()),
        "startedAt": "2026-12-14T10:00:00.000Z",
        "leaseUntil": "2026-12-14T10:00:01.000Z",
        "validForMs": 1000,
    }
    data.update(updates)
    return Lease.model_validate(data)


class Control:
    def __init__(self, clock):
        self.clock, self.allowed = clock, True
        self.finals, self.gaps = {}, []
        self.mutation = {}

    async def renew(self, value, _start, _end, _active):
        if not self.allowed:
            raise SessionFailure(GapReason.CONSENT_REVOKED)
        updated = value.model_copy(update=self.mutation)
        return Permit(updated, self.clock() + 1, updated.audio_budget_ms)

    async def persist(self, value, result, origin):
        if not self.allowed:
            raise SessionFailure(GapReason.CONSENT_REVOKED)
        self.finals.setdefault(result.event_id, (value.stream_id, result, origin))

    async def gap(self, _value, reason):
        self.gaps.append(reason)


class Stream:
    def __init__(self, *, blocked=False, fail_send=False, invalid_result=False):
        self.accepted, self.closed = [], False
        self.queue = asyncio.Queue(maxsize=32)
        self.sending, self.release = asyncio.Event(), asyncio.Event()
        if not blocked:
            self.release.set()
        self.fail_send, self.invalid_result = fail_send, invalid_result
        self.offset = 0

    async def send(self, pcm):
        self.sending.set()
        self.accepted.append(pcm)
        await self.release.wait()
        if self.fail_send:
            raise OSError("secret provider error must never be logged")
        await self.queue.put(RecognitionResult(uuid4(), 0, 20, "interim", False))
        await self.queue.put(
            RecognitionResult(
                uuid4(),
                self.offset,
                self.offset + (10000 if self.invalid_result else 20),
                "Synthetic repeated words",
                True,
                "en",
            )
        )
        self.offset += 20

    async def results(self):
        while (item := await self.queue.get()) is not None:
            yield item

    async def finish(self):
        await self.queue.put(None)

    async def aclose(self):
        self.closed = True


class Provider:
    provider_id = "synthetic-test"

    def __init__(self, stream=None, fail_open=False):
        self.stream, self.fail_open = stream or Stream(), fail_open
        self.opened = 0

    async def open(self, *, sample_rate, channels):
        assert (sample_rate, channels) == (16000, 1)
        self.opened += 1
        if self.fail_open:
            raise OSError("secret credential must not reach logs")
        return self.stream


async def frames(count=2):
    for i in range(count):
        yield AudioFrame(bytes(640), 1000 + i * 20, 1020 + i * 20)


def session(provider=None, **options):
    clock = Clock()
    control, provider = Control(clock), provider or Provider()
    result = TrackSession(
        control, provider, Permit(lease(), clock() + 1), clock=clock, sleep=clock.sleep, **options
    )
    return result, control, provider, clock


def test_independent_streams_persist_only_finals_and_release_resources():
    async def scenario():
        first, c1, p1, _ = session()
        second, c2, p2, _ = session()
        outcomes = await asyncio.gather(first.run(frames()), second.run(frames()))
        assert all(o.state == State.STOPPED for o in outcomes)
        assert len(c1.finals) == len(c2.finals) == 2
        assert p1.stream.closed and p2.stream.closed and p1.stream is not p2.stream
        assert first.metrics["partial_results_discarded"] == 2
        assert first.metrics["active_sessions"] == 0
        assert len({r[0] for r in [*c1.finals.values(), *c2.finals.values()]}) == 2

    asyncio.run(scenario())


def test_managed_pcm_budget_counts_each_attempt_and_cuts_off_before_the_next_frame():
    class Sink(Stream):
        async def send(self, pcm):
            self.accepted.append(pcm)

    async def paced_frames():
        async for frame in frames(52):
            yield frame
            await asyncio.sleep(0)

    async def scenario():
        clock = Clock()
        control = Control(clock)
        sink = Sink()
        value = lease(audioBudgetMs=1000)
        track = TrackSession(
            control,
            Provider(sink),
            Permit(value, clock() + 1, value.audio_budget_ms),
            clock=clock,
            sleep=clock.sleep,
        )
        outcome = await track.run(paced_frames())
        assert outcome.reason == GapReason.CAPACITY_LIMIT
        assert track.metrics["provider_audio_submitted_ms"] == 1000
        assert len(sink.accepted) == 50 and sink.closed

    asyncio.run(scenario())


def test_usage_and_configured_cost_count_attempted_and_confirmed_audio_without_content():
    async def scenario():
        current, _control, _provider, _clock = session(cost_per_minute_micro_usd=60000)
        assert (await current.run(frames())).state == State.STOPPED
        assert current.metrics["provider_audio_submitted_ms"] == 40
        assert current.metrics["provider_audio_confirmed_ms"] == 40
        assert current.metrics["estimated_cost_micro_usd"] == 40
        assert current.metrics["provider_streams_started"] == 1
        assert current.metrics["active_sessions"] == 0

    asyncio.run(scenario())


@pytest.mark.parametrize("change", [{"eligible": False}, {"provider_id": "wrong"}])
def test_ineligible_or_wrong_provider_never_opens(change):
    async def scenario():
        worker, _control, provider, _clock = session()
        worker.permit = replace(worker.permit, lease=worker.permit.lease.model_copy(update=change))
        await worker.run(frames())
        assert provider.opened == 0 and not provider.stream.accepted

    asyncio.run(scenario())


def test_revocation_cancels_in_flight_send_and_fences_late_callbacks():
    async def scenario():
        worker, control, provider, clock = session(provider=Provider(Stream(blocked=True)))
        task = asyncio.create_task(worker.run(frames(3)))
        await provider.stream.sending.wait()
        control.allowed = False
        clock.ticks.put_nowait(None)
        outcome = await task
        assert outcome.reason == GapReason.CONSENT_REVOKED
        assert len(provider.stream.accepted) == 1
        assert provider.stream.closed and worker.queue.empty()
        provider.stream.queue.put_nowait(RecognitionResult(uuid4(), 0, 20, "late", True))
        assert not control.finals and control.gaps == [GapReason.CONSENT_REVOKED]

    asyncio.run(scenario())


def test_concurrent_revocation_does_not_cancel_gap_persistence():
    async def scenario():
        worker, control, provider, clock = session(provider=Provider(Stream(blocked=True)))
        saving, release = asyncio.Event(), asyncio.Event()
        persist = control.gap

        async def paused_gap(value, reason):
            saving.set()
            await release.wait()
            await persist(value, reason)

        control.gap = paused_gap
        task = asyncio.create_task(worker.run(frames(3)))
        await provider.stream.sending.wait()
        control.allowed = False
        clock.ticks.put_nowait(None)
        await asyncio.wait_for(saving.wait(), 1)
        # The coordinator sees the same revocation while the track is already closing.
        stop = asyncio.create_task(worker.stop(GapReason.CONSENT_REVOKED))
        await asyncio.sleep(0)
        release.set()
        await stop
        assert control.gaps == [GapReason.CONSENT_REVOKED]
        assert (await task).reason == GapReason.CONSENT_REVOKED
        assert provider.stream.closed
        assert len(provider.stream.accepted) == 1

    asyncio.run(scenario())


def test_expired_authority_stops_before_accepting_another_frame():
    async def scenario():
        worker, control, provider, clock = session()
        ready, resume = asyncio.Event(), asyncio.Event()

        async def source():
            ready.set()
            await resume.wait()
            yield AudioFrame(bytes(640), 1000, 1020)

        task = asyncio.create_task(worker.run(source()))
        await ready.wait()
        clock.now += 2
        resume.set()
        result = await task
        assert result.reason == GapReason.WORKER_INTERRUPTED
        assert not provider.stream.accepted and not control.finals and provider.stream.closed

    asyncio.run(scenario())


def test_backpressure_discards_bounded_buffer_without_replay():
    async def scenario():
        worker, control, provider, _clock = session(buffer_ms=40)
        outcome = await worker.run(frames(4))
        assert outcome.reason == GapReason.BACKPRESSURE
        assert worker.queue.empty() and provider.stream.closed and not control.finals
        assert worker.metrics["buffer_high_water_frames"] <= 2

    asyncio.run(scenario())


@pytest.mark.parametrize("mode", ["open", "send", "invalid_result", "timeout"])
def test_provider_failures_are_explicit_and_never_log_content(mode, caplog):
    async def scenario():
        provider = Provider(
            Stream(
                fail_send=mode == "send",
                invalid_result=mode == "invalid_result",
                blocked=mode == "timeout",
            ),
            fail_open=mode == "open",
        )
        worker, control, _p, _clock = session(provider=provider, timeout_seconds=0.01)
        outcome = await worker.run(frames(1))
        assert outcome.state == State.FAILED and outcome.reason == GapReason.STT_PROVIDER_FAILURE
        assert not control.finals
        if mode != "open":
            assert provider.stream.closed
        assert "secret" not in caplog.text and "Synthetic repeated words" not in caplog.text

    asyncio.run(scenario())


def test_cancellation_propagates_after_closing_media_provider_and_gap():
    async def scenario():
        worker, control, provider, _clock = session()
        ready, closed = asyncio.Event(), asyncio.Event()

        async def source():
            try:
                ready.set()
                await asyncio.Event().wait()
                yield AudioFrame(bytes(640), 1000, 1020)
            finally:
                closed.set()

        task = asyncio.create_task(worker.run(source()))
        await ready.wait()
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
        assert provider.stream.closed and closed.is_set()
        assert control.gaps == [GapReason.WORKER_INTERRUPTED]
        assert worker.metrics["active_sessions"] == 0

    asyncio.run(scenario())


def test_stale_generation_from_control_plane_never_forwards():
    async def scenario():
        worker, control, provider, _clock = session()
        control.mutation = {"consent_revision": "2"}
        result = await worker.run(frames())
        assert result.reason == GapReason.CONSENT_REVOKED and provider.opened == 0

    asyncio.run(scenario())


def test_audio_discontinuity_creates_gap_instead_of_inventing_coverage():
    async def scenario():
        worker, control, provider, _clock = session()

        async def source():
            yield AudioFrame(bytes(640), 1000, 1020)
            yield AudioFrame(bytes(640), 1040, 1060)

        result = await worker.run(source())
        assert result.reason == GapReason.AUDIO_BUFFER_DROPPED and provider.stream.closed
        assert GapReason.AUDIO_BUFFER_DROPPED in control.gaps

    asyncio.run(scenario())


def test_gap_persistence_failure_is_visible_and_resources_still_close():
    async def scenario():
        worker, control, provider, _clock = session(provider=Provider(fail_open=True))

        async def unavailable(_lease, _reason):
            raise SessionFailure(GapReason.WORKER_INTERRUPTED)

        control.gap = unavailable
        await worker.run(frames())
        assert worker.metrics["gap_persistence_failures"] == 1
        assert worker.metrics["active_sessions"] == 0 and provider.opened == 1

    asyncio.run(scenario())


@pytest.mark.parametrize("failure", ["audio", "provider", "processing"])
def test_unexpected_failure_still_closes_every_resource_and_records_gap(failure):
    async def scenario():
        class Source:
            closed = False

            def __aiter__(self):
                async def broken():
                    yield AudioFrame(bytes(640), 1000, 1020)
                    raise RuntimeError("Synthetic media processing failure")

                return broken() if failure == "processing" else frames()

            async def aclose(self):
                self.closed = True
                if failure == "audio":
                    raise RuntimeError("Synthetic media cleanup failure")

        class ClosingStream(Stream):
            async def aclose(self):
                await super().aclose()
                if failure == "provider":
                    raise RuntimeError("Synthetic provider cleanup failure")

        source, provider = Source(), Provider(ClosingStream())
        worker, control, _provider, _clock = session(provider=provider)
        with pytest.raises(ExceptionGroup if failure == "processing" else RuntimeError):
            await worker.run(source)
        assert source.closed and provider.stream.closed
        assert control.gaps == [
            GapReason.WORKER_INTERRUPTED if failure == "processing" else GapReason.TRACK_UNAVAILABLE
        ]
        assert worker.metrics["active_sessions"] == 0
        assert worker.state == State.FAILED

    asyncio.run(scenario())

"""Turn cancellation crosses the real orchestration and output boundary."""

import asyncio
import time
from uuid import uuid4

import pytest
from test_assistant import Model, job

from app.assistant_providers import AudioChunk, TextDelta
from app.assistant_runtime import AgentSession, CancelTurnJob, Work


@pytest.mark.parametrize("stage", ["generation", "tts", "publication"])
def test_cancel_turn_cleans_each_stage_and_fences_late_output(stage):
    async def scenario():
        entered, blocked = asyncio.Event(), asyncio.Event()

        class Language(Model):
            async def stream(self, _request):
                if stage == "generation":
                    entered.set()
                    await blocked.wait()
                yield TextDelta(0, "Synthetic complete answer.")

        class Voice:
            closed = False

            async def stream(self, _text):
                if stage == "tts":
                    entered.set()
                    await blocked.wait()
                yield AudioChunk(bytes(480))

            async def aclose(self):
                self.closed = True

        class Output:
            cleared = False
            accepted = 0

            async def publish(self, _chunk):
                entered.set()
                await blocked.wait()
                self.accepted += 1

            async def finish(self):
                pass

            async def clear(self):
                self.cleared = True

        class Room:
            async def audio_output(self):
                return output

        class Control:
            async def segment(self, *_args, **_kwargs):
                return True

            async def partial(self, *_args):
                pass

            async def complete(self, *_args):
                return True

            async def voice(self, *_args, **_kwargs):
                return time.monotonic() + 0.5

        language, voice, output = Language(), Voice(), Output()
        session = AgentSession(job(), Control(), None, lambda: language, 1, lambda: voice)
        work = Work(id=uuid4(), prompt="Synthetic", context=[], voiceRequested=True)
        session.room, session.deadline = Room(), time.monotonic() + 2
        session.current_work = work
        session.inference = asyncio.create_task(session.infer(work))
        await entered.wait()
        await asyncio.gather(session.cancel_turn(work.id), session.cancel_turn(work.id))
        blocked.set()
        assert session.inference is None and session.current_work is None
        assert language.closed and output.accepted == 0
        if stage != "generation":
            assert voice.closed and output.cleared
        with pytest.raises(Exception, match="fenced"):
            session.check_output(work)

    asyncio.run(scenario())


def test_cancel_before_start_does_not_construct_provider():
    async def scenario():
        def forbidden():
            raise AssertionError("Cancelled turn must not construct a provider")

        class Control:
            async def complete(self, *_args):
                return False

        session = AgentSession(job(), Control(), None, forbidden, 1)
        session.deadline = time.monotonic() + 2
        work = Work(id=uuid4(), prompt="Synthetic", context=[])
        await session.cancel_turn(work.id)
        await session.infer(work)

    asyncio.run(scenario())


def test_cancel_command_is_strict():
    from pydantic import ValidationError

    value = job()
    with pytest.raises(ValidationError):
        CancelTurnJob(
            sessionId=value.session_id,
            dispatchId=value.dispatch_id,
            generation=True,
            requestId=uuid4(),
        )


def test_barge_in_ignores_ai_noise_overlap_and_debounces_bursts():
    from app.assistant_barge_in import BargeInDetector

    detector = BargeInDetector(0.8, 1.5)
    human = (f"r_{uuid4()}", "PA_human", "TR_human")
    other = (f"r_{uuid4()}", "PA_other", "TR_other")
    ai = (f"ai_{uuid4()}_1", "PA_ai", "TR_ai")
    assert detector.observe((ai,), 0) is None
    assert detector.observe((human,), 0.1) is None
    assert detector.observe((), 0.2) is None
    assert detector.observe((), 1.8) is None
    assert detector.observe((human,), 2) is None
    assert detector.observe((human, ai), 2.9) == human
    assert detector.observe((human,), 3.9) is None
    assert detector.observe((human, other), 4) is None
    assert detector.observe((), 6) is None
    assert detector.observe((human,), 7) is None
    assert detector.observe((human,), 7.9) == human


def test_duplicate_cancellation_does_not_interrupt_resource_cleanup():
    async def scenario():
        entered, release, finished, started_again = (
            asyncio.Event(),
            asyncio.Event(),
            asyncio.Event(),
            asyncio.Event(),
        )
        session = AgentSession(job(), None, None, Model, 1)
        work = Work(id=uuid4(), prompt="Synthetic", context=[])
        session.current_work = work

        async def execution():
            try:
                await asyncio.Event().wait()
            finally:
                entered.set()
                await release.wait()
                finished.set()

        session.inference = asyncio.create_task(execution())
        asyncio.get_running_loop().call_soon(started_again.set)
        await started_again.wait()
        first = asyncio.create_task(session.cancel_turn(work.id))
        await entered.wait()
        started_again.clear()

        async def again():
            started_again.set()
            await session.cancel_turn(work.id)

        second = asyncio.create_task(again())
        await started_again.wait()
        release.set()
        await asyncio.gather(first, second)
        assert finished.is_set() and session.inference is None

    asyncio.run(scenario())

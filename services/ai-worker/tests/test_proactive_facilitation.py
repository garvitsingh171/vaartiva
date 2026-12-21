import asyncio
import time
from uuid import uuid4

import pytest
from test_assistant import job

from app.assistant_providers import AudioChunk
from app.assistant_runtime import AgentSession, Work
from app.config import Settings


@pytest.mark.parametrize("interrupt", [False, True])
def test_proactive_uses_existing_speech_without_llm_and_fences_human_turn(interrupt):
    async def scenario():
        published, failures, finals = [], [], []

        def forbidden():
            raise AssertionError("Structured facilitation must not invoke an LLM")

        class Room:
            human_speaking = False

            async def audio_output(self):
                return Output()

        room = Room()

        class Output:
            async def publish(self, chunk):
                published.append(chunk)
                if interrupt:
                    room.human_speaking = True

            async def finish(self):
                pass

            async def clear(self):
                pass

        class Voice:
            async def stream(self, text):
                assert text == "Review the current agenda item."
                yield AudioChunk(bytes(480))
                yield AudioChunk(bytes(480))

            async def aclose(self):
                pass

        class Control:
            async def partial(self, *_):
                pass

            async def segment(self, *_, **__):
                return True

            async def voice(self, *_, **__):
                return time.monotonic() + 0.5

            async def complete(self, _work, text, usage):
                finals.append((text, usage))
                return False

            async def fail(self, _work, code):
                failures.append(code)

        session = AgentSession(
            job(),
            Control(),
            None,
            forbidden,
            1,
            Voice,
            settings=Settings(_env_file=None, assistant_provider="mock", facilitation_enabled=True),
        )
        session.room, session.deadline = room, time.monotonic() + 2
        session.turn_clear_deadline = time.monotonic() + 2
        work = Work(
            id=uuid4(),
            prompt="Structured fact",
            context=[],
            voiceRequested=True,
            deterministicText="Review the current agenda item.",
        )
        await session.infer(work)
        if interrupt:
            assert len(published) == 1
            assert session.metrics["audio_failure_HUMAN_TURN"] == 1
            assert finals[0][0] == "Review the current agenda item."
        else:
            assert len(published) == 2
            assert finals[0][1]["inputTokens"] == finals[0][1]["outputTokens"] == 0

    asyncio.run(scenario())


def test_proactive_waits_for_human_turn_and_rechecks_before_output():
    async def scenario():
        class Room:
            human_speaking = True

        class Control:
            async def fail(self, _work, code):
                assert code == "HUMAN_TURN"

        def forbidden():
            raise AssertionError("No provider is allowed while a human turn is active")

        session = AgentSession(
            job(),
            Control(),
            None,
            forbidden,
            1,
            forbidden,
            settings=Settings(_env_file=None, assistant_provider="mock", facilitation_enabled=True),
        )
        session.room, session.deadline = Room(), time.monotonic() + 0.02
        await session.infer(
            Work(
                id=uuid4(),
                prompt="Fact",
                context=[],
                voiceRequested=True,
                deterministicText="Review agenda.",
            )
        )

    asyncio.run(scenario())


def test_turn_observer_requires_separate_lease_and_never_subscribes_to_audio():
    from collections import Counter
    from types import SimpleNamespace

    from app.transcription import State
    from app.transcription_runtime import TranscriptionRuntime

    async def scenario():
        track_id = uuid4()
        proof = object()
        authority = SimpleNamespace(track_id=track_id, consent_revision="7", eligible=True)
        owned = SimpleNamespace(
            authority=authority,
            task=SimpleNamespace(done=lambda: False),
            session=SimpleNamespace(
                state=State.ACTIVE,
                permit=SimpleNamespace(deadline=102, lease=proof),
            ),
        )
        calls = []

        class Control:
            facilitation_observer_until = 101

            async def turn_observation(self, leases, speaking):
                calls.append((leases, speaking))
                return True

        class Room:
            speaker_snapshot_known = True

            def active_microphones(self):
                return [("human", "microphone")]

            def audio(self, *_):
                raise AssertionError("Turn observations must not subscribe or read audio")

        runtime = TranscriptionRuntime.__new__(TranscriptionRuntime)
        runtime.metrics = Counter()
        runtime.settings = Settings(_env_file=None)
        room, control = Room(), Control()
        running, current = {track_id: owned}, {track_id: authority}
        await runtime._facilitation_turn(room, control, running, current, 100)
        assert not calls
        runtime.settings = Settings(
            _env_file=None, assistant_provider="mock", facilitation_enabled=True
        )
        await runtime._facilitation_turn(room, control, running, current, 101)
        assert not calls
        room.speaker_snapshot_known = False
        await runtime._facilitation_turn(room, control, running, current, 100)
        assert not calls
        room.speaker_snapshot_known = True
        await runtime._facilitation_turn(room, control, running, current, 100)
        assert calls == [([proof], True)]
        owned.session.permit.deadline = 99
        await runtime._facilitation_turn(room, control, running, current, 100)
        assert calls[-1] == ([], True)  # API rejects incomplete coverage; never claims silence.
        assert runtime.metrics["turn_observation_accepted"] == 2

    asyncio.run(scenario())

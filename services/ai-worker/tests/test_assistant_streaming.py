import asyncio
import time
from uuid import uuid4

import pytest
from test_assistant import Model, job

from app.assistant_providers import (
    AudioChunk,
    InferenceInput,
    ProviderFailure,
    TextDelta,
    generate,
    speak,
)
from app.assistant_runtime import AgentSession, Work
from app.assistant_segments import segment_ends


@pytest.mark.parametrize("first", [True, False])
def test_meaningful_token_deadlines_close_provider(first):
    async def scenario():
        class Stalled(Model):
            async def stream(self, _request):
                if not first:
                    yield TextDelta(0, "Progress")
                await asyncio.Event().wait()
                yield TextDelta(1, "late")

        provider = Stalled()
        expected = "LLM_FIRST_TOKEN_TIMEOUT" if first else "LLM_INACTIVITY_TIMEOUT"
        with pytest.raises(ProviderFailure, match=expected):
            await generate(
                lambda: provider,
                InferenceInput("Synthetic", ()),
                1,
                first_token_timeout=0.01,
                inactivity_timeout=0.01,
            )
        assert provider.closed

    asyncio.run(scenario())


@pytest.mark.parametrize("stage", ["first", "inactivity", "publication"])
def test_audio_deadlines_release_provider_and_buffers(stage):
    async def scenario():
        class Voice:
            closed = False

            async def stream(self, _text):
                if stage == "first":
                    await asyncio.Event().wait()
                yield AudioChunk(bytes(480))
                if stage == "inactivity":
                    await asyncio.Event().wait()

            async def aclose(self):
                self.closed = True

        class Output:
            cleared = False

            async def publish(self, _chunk):
                if stage == "publication":
                    await asyncio.Event().wait()

            async def finish(self):
                pass

            async def clear(self):
                self.cleared = True

        voice, output = Voice(), Output()
        with pytest.raises(
            ProviderFailure,
            match={
                "first": "TTS_FIRST_AUDIO_TIMEOUT",
                "inactivity": "TTS_INACTIVITY_TIMEOUT",
                "publication": "AUDIO_TIMEOUT",
            }[stage],
        ):
            await speak(
                lambda: voice,
                "Synthetic",
                output,
                authorized=True,
                first_audio_timeout=0.01,
                inactivity_timeout=0.01,
                publication_timeout=0.01,
            )
        assert voice.closed and output.cleared

    asyncio.run(scenario())


def test_segment_boundaries_preserve_versions_scripts_and_all_text():
    text = "TypeScript 5.9.3 works. PostgreSQL पहले validate करें। Tail"
    ends = segment_ends(text, 0, final=True)
    starts = [0] + ends[:-1]
    assert "".join(text[a:b] for a, b in zip(starts, ends, strict=True)) == text
    assert text[: ends[0]] == "TypeScript 5.9.3 works. "
    assert segment_ends("Not finished", 0) == []
    assert segment_ends("x" * 2500, 0, final=True) == [1000, 2000, 2500]


@pytest.mark.parametrize("audio_failure", [False, True])
def test_text_and_segment_audio_are_coordinated_without_duplicate_speech(audio_failure):
    async def scenario():
        generated, spoken, segments, closed = [], [], [], []

        class Language(Model):
            async def stream(self, _request):
                for seq, text in enumerate(["First sentence. ", "हिंदी वाक्य। ", "Final text"]):
                    generated.append(text)
                    yield TextDelta(seq, text)

        class Voice:
            async def stream(self, text):
                spoken.append(text)
                if audio_failure:
                    raise ProviderFailure("PROVIDER_UNAVAILABLE")
                yield AudioChunk(bytes(480))

            async def aclose(self):
                closed.append("voice")

        class Output:
            async def publish(self, _chunk):
                pass

            async def finish(self):
                pass

            async def clear(self):
                closed.append("output")

        class Room:
            async def audio_output(self):
                return Output()

        class Control:
            final = None

            async def partial(self, _work, _revision, _text):
                pass

            async def segment(self, _work, *coords, published=False):
                segments.append((coords, published))
                return True

            async def voice(self, *_args, **_kwargs):
                return time.monotonic() + 0.5

            async def complete(self, _work, text, _usage):
                self.final = text
                return False

        control = Control()
        session = AgentSession(job(), control, None, Language, 1, Voice)
        session.deadline, session.room = time.monotonic() + 2, Room()
        await session.infer(Work(id=uuid4(), prompt="Synthetic", context=[], voiceRequested=True))
        assert control.final == "".join(generated)
        assert spoken == generated[:1] if audio_failure else spoken == generated
        assert len(closed) == 2 * len(spoken)
        assert sum(p for _, p in segments) == (0 if audio_failure else 3)

    asyncio.run(scenario())

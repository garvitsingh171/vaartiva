import asyncio
import time
from uuid import uuid4

import pytest
from pydantic import ValidationError

from app.assistant_providers import (
    AudioChunk,
    InferenceInput,
    ProviderFailure,
    TextDelta,
    Usage,
    generate,
    speak,
)
from app.assistant_runtime import AgentFailure, AssistantRuntime, StartAgentJob, Tick
from app.config import Settings
from app.main import create_app


class Model:
    provider_id = "synthetic-test"

    def __init__(self, parts=None, wait=None):
        self.parts = (
            parts
            if parts is not None
            else [TextDelta(0, "Public "), TextDelta(1, "answer", Usage(4, 2))]
        )
        self.wait = wait
        self.closed = False
        self.entered = asyncio.Event()

    async def stream(self, request):
        assert len(request.context) <= 4
        self.entered.set()
        if self.wait:
            await self.wait.wait()
        for part in self.parts:
            yield part

    async def aclose(self):
        self.closed = True


def test_llm_stream_usage_and_cleanup():
    async def scenario():
        model = Model()
        result = await generate(lambda: model, InferenceInput("Explicit question", ()), 1)
        assert result.text == "Public answer" and result.usage.output_tokens == 2
        assert model.closed

    asyncio.run(scenario())


@pytest.mark.parametrize(
    "parts",
    [
        [TextDelta(1, "out of order")],
        [TextDelta(0, "x" * 8001)],
        [TextDelta(0, "")],
        [TextDelta(0, "text", Usage(-1, 2))],
        [TextDelta(0, "bad\x01")],
    ],
)
def test_invalid_provider_output_is_rejected_and_closed(parts):
    async def scenario():
        model = Model(parts)
        with pytest.raises(ProviderFailure):
            await generate(lambda: model, InferenceInput("q", ()), 1)
        assert model.closed

    asyncio.run(scenario())


def test_missing_provider_usage_is_unknown_not_zero():
    async def scenario():
        result = await generate(lambda: Model([TextDelta(0, "answer")]), InferenceInput("q", ()), 1)
        assert result.usage.input_tokens is None and result.usage.output_tokens is None

    asyncio.run(scenario())


def test_cancellation_timeout_and_provider_error_release_sessions():
    async def scenario():
        blocked = Model(wait=asyncio.Event())
        task = asyncio.create_task(generate(lambda: blocked, InferenceInput("q", ()), 1))
        await blocked.entered.wait()
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
        assert blocked.closed
        timeout = Model(wait=asyncio.Event())
        with pytest.raises(ProviderFailure):
            await generate(lambda: timeout, InferenceInput("q", ()), 0.001)
        assert timeout.closed

    asyncio.run(scenario())


def test_voice_needs_separate_authority_and_discards_buffers():
    class Voice:
        closed = False

        async def stream(self, _text):
            yield AudioChunk(b"\0\0" * 240)

        async def aclose(self):
            self.closed = True

    class Output:
        def __init__(self):
            self.parts, self.cleared = [], False

        async def publish(self, chunk):
            self.parts.append(chunk)

        async def finish(self):
            pass

        async def clear(self):
            self.cleared = True

    async def scenario():
        voice, out = Voice(), Output()
        with pytest.raises(ProviderFailure):
            await speak(lambda: voice, "public answer", out, authorized=False)
        assert not out.parts
        await speak(lambda: voice, "public answer", out, authorized=True)
        assert len(out.parts) == 1 and out.cleared and voice.closed

    asyncio.run(scenario())


def settings(**changes):
    return Settings(
        _env_file=None,
        ai_worker_env="test",
        assistant_enabled=True,
        assistant_api_url="http://api.test",
        assistant_livekit_url="ws://media.test",
        transcript_producer_key="synthetic-key-that-is-longer-than-32-bytes",
        **changes,
    )


def job():
    sid = uuid4()
    return StartAgentJob(
        sessionId=sid,
        dispatchId=uuid4(),
        generation=1,
        identity=f"ai_{sid}_1",
        roomName=f"test-{sid}",
        providerId="synthetic-test",
        mediaUrl="ws://media.test",
        mediaToken="test-media-token",
        grant="test-grant",
    )


def test_no_production_test_adapter_selection_or_enabled_startup():
    with pytest.raises(ValidationError):
        Settings(_env_file=None, ai_worker_env="production", assistant_enabled=True)
    with pytest.raises(ValueError):
        create_app(Settings(_env_file=None), llm_factory=Model)
    app = create_app(Settings(_env_file=None))
    assert not app.state.assistant.available


def test_dispatch_idempotency_media_binding_and_shutdown_cleanup():
    class Room:
        connected = True

        def __init__(self, value):
            self.name, self.identity = value.room_name, value.identity
            self.closed = False

        async def aclose(self):
            self.closed = True

    class Media:
        available = True

        def __init__(self, value):
            self.room, self.entered = Room(value), asyncio.Event()

        async def connect(self, *_args):
            self.entered.set()
            return self.room

    class Control:
        def __init__(self, _settings, value):
            self.job, self.closed = value, False

        async def tick(self, connected, _busy):
            return Tick(
                validForMs=2000,
                grant="test-renewed",
                current=True,
                job=None,
                roomName=self.job.room_name,
                identity=self.job.identity,
            ), time.monotonic() + 2

        async def aclose(self):
            self.closed = True

    async def scenario():
        value = job()
        media = Media(value)
        runtime = AssistantRuntime(settings(), media, Model, Control)
        runtime.provider_id = Model.provider_id
        await runtime.start(value)
        await media.entered.wait()
        original = runtime.sessions[value.session_id]
        await runtime.start(value)
        assert runtime.sessions[value.session_id] is original
        invalid = value.model_copy(update={"identity": "human"})
        with pytest.raises(AgentFailure):
            await runtime.start(invalid)
        await runtime.aclose()
        assert media.room.closed and original.control.closed and not runtime.sessions

    asyncio.run(scenario())


def test_voice_failure_and_cancellation_preserve_text_and_close_audio():
    from app.assistant_runtime import AgentSession, Work

    class Voice:
        provider_id = "synthetic-voice"

        def __init__(self):
            self.closed = False
            self.entered = asyncio.Event()
            self.release = asyncio.Event()

        async def stream(self, _text):
            self.entered.set()
            yield AudioChunk(bytes(960))
            await self.release.wait()
            raise ProviderFailure("Synthetic failure")

        async def aclose(self):
            self.closed = True

    class Output:
        def __init__(self):
            self.parts, self.cleared = [], False

        async def publish(self, part):
            self.parts.append(part)

        async def finish(self):
            pass

        async def clear(self):
            self.cleared = True

    class Room:
        async def audio_output(self):
            return output

        async def aclose(self):
            self.closed = True

    class Control:
        def __init__(self):
            self.completed, self.finished, self.partials = [], [], []

        async def partial(self, _work, _revision, text):
            self.partials.append(text)

        async def segment(self, *_args, **_kwargs):
            return True

        async def complete(self, _work, text, _usage):
            self.completed.append(text)
            return False

        async def voice(self, _work, *, finished=False, failed=False):
            if finished:
                self.finished.append(failed)
            return time.monotonic() + 0.5

    async def scenario(cancel):
        nonlocal output
        voice, output, control = Voice(), Output(), Control()
        value = job()
        session = AgentSession(value, control, None, Model, 1, lambda: voice)
        session.room, session.deadline = Room(), time.monotonic() + 2
        work = Work(id=uuid4(), prompt="Synthetic question", context=[], voiceRequested=True)
        task = asyncio.create_task(session.infer(work))
        await voice.entered.wait()
        assert control.completed == []
        assert control.partials == ["Public ", "Public answer"]
        if cancel:
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)
        else:
            voice.release.set()
            await task
        assert output.cleared and voice.closed and control.finished == [True]
        assert control.completed == ([] if cancel else ["Public answer"])

    output = None
    asyncio.run(scenario(False))
    asyncio.run(scenario(True))


def test_speech_factory_failure_clears_open_audio_output():
    class Output:
        cleared = False

        async def clear(self):
            self.cleared = True

    def fail():
        raise ProviderFailure("Synthetic construction failure")

    async def scenario():
        output = Output()
        with pytest.raises(ProviderFailure):
            await speak(fail, "Synthetic response", output, authorized=True)
        assert output.cleared

    asyncio.run(scenario())


def test_split_usage_preserves_known_counts_and_stream_disclosure_can_cancel():
    async def scenario():
        provider = Model(
            [TextDelta(0, "First", Usage(12, None)), TextDelta(1, " second", Usage(None, 3))]
        )
        result = await generate(lambda: provider, InferenceInput("Question", ()), 1)
        assert result.usage == Usage(12, 3)
        provider = Model()

        async def deny(_text):
            raise ProviderFailure("Authorization revoked")

        with pytest.raises(ProviderFailure):
            await generate(lambda: provider, InferenceInput("Question", ()), 1, on_text=deny)
        assert provider.closed

    asyncio.run(scenario())


def test_stop_fences_inflight_connect_and_ignores_a_different_generation():
    from app.assistant_runtime import StopAgentJob

    async def scenario():
        value = job()
        entered, disconnected = asyncio.Event(), asyncio.Event()

        class Media:
            available = True

            async def connect(self, *_args):
                entered.set()
                try:
                    await asyncio.Event().wait()
                except asyncio.CancelledError:
                    disconnected.set()
                    raise

        class Control:
            async def tick(self, *_args):
                return None, time.monotonic() + 2

            async def aclose(self):
                pass

        runtime = AssistantRuntime(settings(), Media(), Model, lambda *_: Control())
        runtime.provider_id = Model.provider_id
        await runtime.start(value)
        await entered.wait()
        stale = StopAgentJob(sessionId=value.session_id, dispatchId=value.dispatch_id, generation=2)
        await runtime.stop(stale)
        assert value.session_id in runtime.sessions and not disconnected.is_set()
        await runtime.stop(stale.model_copy(update={"generation": 1}))
        assert disconnected.is_set() and not runtime.sessions
        await runtime.aclose()

    asyncio.run(scenario())


def test_stopping_before_task_entry_closes_claimed_control_client():
    from app.assistant_runtime import StopAgentJob

    async def scenario(stop):
        class Control:
            closed = False

            async def tick(self, *_args):
                return None, time.monotonic() + 2

            async def aclose(self):
                self.closed = True

        class Media:
            available = True

            async def connect(self, *_args):
                raise AssertionError("Cancelled task must not begin connecting")

        value, control = job(), Control()
        runtime = AssistantRuntime(settings(), Media(), Model, lambda *_: control)
        runtime.provider_id = Model.provider_id
        await runtime.start(value)
        if stop:
            await runtime.stop(
                StopAgentJob(
                    sessionId=value.session_id,
                    dispatchId=value.dispatch_id,
                    generation=value.generation,
                )
            )
        else:
            await runtime.aclose()
        assert control.closed and not runtime.sessions

    asyncio.run(scenario(True))
    asyncio.run(scenario(False))

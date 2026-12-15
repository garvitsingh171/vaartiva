"""Credential-free cross-runtime scenario. Fake RTC and deterministic LLM only."""

import asyncio
import json
import os
import sys

from app.assistant_providers import AudioChunk, ProviderFailure, TextDelta, Usage
from app.assistant_runtime import AgentControl, AssistantRuntime, StartAgentJob
from app.config import Settings


async def scenario():
    job = StartAgentJob.model_validate_json(sys.stdin.read())
    closed = asyncio.Event()

    class Room:
        name, identity, connected = job.room_name, job.identity, True

        async def audio_output(self):
            class Output:
                async def publish(self, _chunk):
                    pass

                async def finish(self):
                    pass

                async def clear(self):
                    print(f"AUDIO_CLEARED:{control.busy}", flush=True)

            return Output()

        async def aclose(self):
            print("MEDIA_CLOSED", flush=True)
            closed.set()

    class Media:
        available = True

        async def connect(self, *_args):
            return Room()

    class Model:
        provider_id = "synthetic-test"

        def __init__(self):
            self.paused = False

        async def stream(self, request):
            assert "SECRET-PRIVATE" not in json.dumps(request.context)
            if request.question in ("PAUSE", "BUDGET"):
                self.paused = True
                print(f"ENTER:{control.busy}", flush=True)
                await asyncio.Event().wait()
            if request.question == "TIMEOUT":
                raise TimeoutError("synthetic timeout")
            if request.question in ("VOICE", "AUDIO_FAIL", "PAUSE_AUDIO"):
                yield TextDelta(0, "Synthetic speech. ")
                yield TextDelta(1, "हिंदी तकनीकी उत्तर।", Usage(4, 2))
                return
            yield TextDelta(0, "Deterministic answer: " + " ".join(request.context), Usage(4, 2))

        async def aclose(self):
            if self.paused:
                print(f"CLOSED:{control.busy}", flush=True)

    class Control(AgentControl):
        ready = False
        busy = None
        prompt = None

        async def tick(self, connected, busy):
            result = await super().tick(connected, busy)
            if connected and not self.ready:
                self.ready = True
                print("READY", flush=True)
            if result[0].job:
                self.busy = result[0].job.id
                self.prompt = result[0].job.prompt
            return result

        async def complete(self, work, text, usage):
            await super().complete(work, text, usage)
            print(f"{'COMPLETED' if text is not None else 'FAILED'}:{work.id}", flush=True)

        async def fail(self, work, code):
            await super().fail(work, code)
            print(f"FAILED:{work.id}", flush=True)

    settings = Settings(
        _env_file=None,
        ai_worker_env="test",
        assistant_enabled=True,
        assistant_api_url=os.environ["ASSISTANT_API_URL"],
        assistant_livekit_url="ws://media.test",
        transcript_producer_key=os.environ["TRANSCRIPT_PRODUCER_KEY"],
    )
    control = Control(settings, job)

    class Voice:
        async def stream(self, _text):
            if control.prompt == "AUDIO_FAIL":
                raise ProviderFailure("PROVIDER_UNAVAILABLE")
            yield AudioChunk(bytes(480))
            if control.prompt == "PAUSE_AUDIO":
                print(f"AUDIO_ENTER:{control.busy}", flush=True)
                await asyncio.Event().wait()

        async def aclose(self):
            print(f"VOICE_CLOSED:{control.busy}", flush=True)

    runtime = AssistantRuntime(settings, Media(), Model, lambda *_args: control, Voice)
    runtime.provider_id = "synthetic-test"
    try:
        await runtime.start(job)
        await asyncio.wait_for(closed.wait(), 30)
    finally:
        await runtime.aclose()


asyncio.run(scenario())

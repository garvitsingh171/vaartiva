"""Credential-free cross-runtime scenario. Fake RTC and deterministic LLM only."""

import asyncio
import json
import os
import sys

from app.assistant_providers import TextDelta, Usage
from app.assistant_runtime import AgentControl, AssistantRuntime, StartAgentJob
from app.config import Settings


async def scenario():
    job = StartAgentJob.model_validate_json(sys.stdin.read())
    closed = asyncio.Event()

    class Room:
        name, identity, connected = job.room_name, job.identity, True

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
            yield TextDelta(0, "Deterministic answer: " + " ".join(request.context), Usage(4, 2))

        async def aclose(self):
            if self.paused:
                print(f"CLOSED:{control.busy}", flush=True)

    class Control(AgentControl):
        ready = False
        busy = None

        async def tick(self, connected, busy):
            result = await super().tick(connected, busy)
            if connected and not self.ready:
                self.ready = True
                print("READY", flush=True)
            if result[0].job:
                self.busy = result[0].job.id
            return result

        async def complete(self, work, text, usage):
            await super().complete(work, text, usage)
            print(f"{'COMPLETED' if text is not None else 'FAILED'}:{work.id}", flush=True)

    settings = Settings(
        _env_file=None,
        ai_worker_env="test",
        assistant_enabled=True,
        assistant_api_url=os.environ["ASSISTANT_API_URL"],
        assistant_livekit_url="ws://media.test",
        transcript_producer_key=os.environ["TRANSCRIPT_PRODUCER_KEY"],
    )
    control = Control(settings, job)
    runtime = AssistantRuntime(settings, Media(), Model, lambda *_args: control)
    runtime.provider_id = "synthetic-test"
    try:
        await runtime.start(job)
        await asyncio.wait_for(closed.wait(), 30)
    finally:
        await runtime.aclose()


asyncio.run(scenario())

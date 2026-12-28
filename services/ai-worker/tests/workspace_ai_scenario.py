"""Synthetic governance acceptance: canonical mock text, fake RTC, real API callbacks."""

import asyncio
import os
import sys

from app.assistant_mock import MockLanguageModel
from app.assistant_runtime import AssistantRuntime, StartAgentJob
from app.config import Settings


async def scenario():
    job = StartAgentJob.model_validate_json(sys.stdin.read())
    closed = asyncio.Event()

    class Room:
        name, identity, connected = job.room_name, job.identity, True

        async def aclose(self):
            closed.set()

    class Media:
        available = True

        async def connect(self, *_args):
            return Room()

    settings = Settings(
        _env_file=None,
        ai_worker_env="development",
        assistant_provider="mock",
        ai_local_synthetic_authorization="local-synthetic-only",
        assistant_enabled=True,
        assistant_api_url=os.environ["ASSISTANT_API_URL"],
        assistant_livekit_url="ws://media.test",
        transcript_producer_key=os.environ["TRANSCRIPT_PRODUCER_KEY"],
    )
    runtime = AssistantRuntime(settings, Media(), MockLanguageModel)
    runtime.provider_id = "mock-local"
    try:
        await runtime.start(job)
        await asyncio.wait_for(closed.wait(), 20)
    finally:
        await runtime.aclose()


asyncio.run(scenario())

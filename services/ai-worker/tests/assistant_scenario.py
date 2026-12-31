"""Credential-free cross-runtime scenario. Fake RTC and deterministic LLM only."""

import asyncio
import json
import os
import sys

import httpx

from app.assistant_deepgram import DeepgramTextToSpeech
from app.assistant_openai import OpenAILanguageModel
from app.assistant_providers import AudioChunk, ProviderFailure, TextDelta, Usage
from app.assistant_runtime import AgentControl, AssistantRuntime, StartAgentJob
from app.config import Settings


async def scenario():
    job = StartAgentJob.model_validate_json(sys.stdin.read())
    closed = asyncio.Event()
    india_voice = job.provider_id == "openai" and os.environ.get("ASSISTANT_TEST_FLUX") == "1"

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
        **(
            {
                "assistant_provider": "openai",
                "assistant_openai_deployment_id": job.deployment_id,
                "assistant_openai_project_id": "proj_synthetic",
                "assistant_openai_model": "synthetic-model",
                "assistant_openai_api_key": "synthetic-key",
                "assistant_openai_max_input_bytes": 4096,
                "assistant_max_output_tokens": 64,
                "assistant_voice_enabled": india_voice,
                "assistant_deepgram_speech_api_key": "synthetic-flux-key",
                "assistant_deepgram_speech_model": "flux-rajesh-hi",
            }
            if job.provider_id == "openai"
            else {}
        ),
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

    async def mock_openai(request):
        assert request.url == "https://in.api.openai.com/v1/responses"
        assert request.headers["openai-project"] == "proj_synthetic"
        data = json.loads(request.content)
        assert data["model"] == "synthetic-model" and data["max_output_tokens"] == 64
        question = json.loads(data["input"][0]["content"])["question"]
        print("PROVIDER_RESERVED", flush=True)
        if question == "WAIT":
            await asyncio.Event().wait()
        response = [
            {"type": "response.output_text.delta", "delta": "Synthetic approved answer."},
            {
                "type": "response.completed",
                "response": {
                    "status": "completed",
                    "usage": {"input_tokens": 12, "output_tokens": 8},
                },
            },
        ]
        return httpx.Response(
            200,
            headers={"content-type": "text/event-stream"},
            text="".join(f"data: {json.dumps(event)}\n\n" for event in response),
        )

    def openai_model():
        return OpenAILanguageModel(
            "synthetic-key",
            "synthetic-model",
            max_tokens=64,
            max_input_bytes=4096,
            project_id="proj_synthetic",
            transport=httpx.MockTransport(mock_openai),
        )

    def india_speech():
        speech_id = "synthetic-speech"
        voice = "flux-rajesh-hi"

        class Wire:
            def __init__(self):
                self.messages = iter(
                    (
                        json.dumps({"type": "Connected", "model_name": voice}),
                        json.dumps({"type": "SpeechStarted", "speech_id": speech_id}),
                        bytes(960),
                        json.dumps(
                            {
                                "type": "SpeechMetadata",
                                "speech_id": speech_id,
                                "billable_character_count": 17,
                            }
                        ),
                    )
                )

            async def send(self, message):
                data = json.loads(message)
                assert data["type"] in {"Speak", "Flush"}
                if data["type"] == "Speak":
                    assert data["text"] == "Synthetic approved answer."

            async def recv(self):
                return next(self.messages)

            async def close(self):
                print("FLUX_CLOSED", flush=True)

        async def connect(url, key, timeout):
            assert (
                url
                == "wss://api.in.deepgram.com/v2/speak?model=flux-rajesh-hi&encoding=linear16&sample_rate=24000&mip_opt_out=true"
            )
            assert key == "synthetic-flux-key" and timeout == 3
            return Wire()

        return DeepgramTextToSpeech("synthetic-flux-key", voice, connector=connect)

    real_adapter = job.provider_id == "openai"
    runtime = AssistantRuntime(
        settings,
        Media(),
        openai_model if real_adapter else Model,
        lambda *_args: control,
        india_speech if india_voice else None if real_adapter else Voice,
    )
    runtime.provider_id = job.provider_id
    try:
        await runtime.start(job)
        await asyncio.wait_for(closed.wait(), 30)
    finally:
        await runtime.aclose()


asyncio.run(scenario())

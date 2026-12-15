"""Explicit API-authorized public sessions. The API owns all durable state."""

import asyncio
import logging
import time
from collections.abc import Callable
from typing import Literal
from uuid import UUID, uuid4

import httpx
from pydantic import BaseModel, ConfigDict, Field, SecretStr

from app.assistant_media import AgentMedia, AgentRoom
from app.assistant_providers import (
    InferenceInput,
    LanguageModel,
    TextToSpeech,
    generate,
    speak,
)
from app.config import Settings

logger = logging.getLogger("vaartiva.assistant")


class StartAgentJob(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)
    session_id: UUID = Field(alias="sessionId")
    dispatch_id: UUID = Field(alias="dispatchId")
    generation: int = Field(ge=1, strict=True)
    identity: str = Field(min_length=1, max_length=100)
    room_name: str = Field(alias="roomName", min_length=1, max_length=100)
    provider_id: str = Field(alias="providerId", min_length=1, max_length=100)
    media_url: str = Field(alias="mediaUrl", max_length=500)
    media_token: SecretStr = Field(alias="mediaToken")
    grant: SecretStr


class StopAgentJob(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)
    session_id: UUID = Field(alias="sessionId")
    dispatch_id: UUID = Field(alias="dispatchId")
    generation: int = Field(ge=1, strict=True)


class Citation(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)
    version_id: UUID = Field(alias="versionId")
    run_id: UUID = Field(alias="runId")
    block: int = Field(ge=0)
    start: int = Field(ge=0)
    end: int = Field(gt=0)


class Evidence(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)
    type: Literal["DOCUMENT_VERSION"]
    document_id: UUID = Field(alias="documentId")
    citation: Citation


class Context(BaseModel):
    model_config = ConfigDict(extra="forbid")
    text: str = Field(max_length=3000)
    evidence: Evidence


class Work(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)
    voice_requested: bool = Field(default=False, alias="voiceRequested", strict=True)
    id: UUID
    prompt: str = Field(min_length=1, max_length=2000)
    context: list[Context] = Field(max_length=4)


class Tick(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)
    valid_for_ms: Literal[2000] = Field(alias="validForMs")
    grant: SecretStr
    current: bool = Field(strict=True)
    job: Work | None
    room_name: str = Field(alias="roomName")
    identity: str


class AgentFailure(Exception):
    pass


class AgentControl:
    def __init__(self, settings: Settings, job: StartAgentJob):
        self.job = job
        self.grant = job.grant
        self.owner = uuid4()
        self.client = httpx.AsyncClient(
            base_url=settings.assistant_api_url,
            timeout=0.5,
            follow_redirects=False,
            headers={
                "x-transcript-service-key": settings.transcript_producer_key.get_secret_value()
            },
            trust_env=False,
        )

    async def request(self, path: str, data: dict) -> dict:
        response = await self.client.post(
            f"/internal/assistant/{path}",
            json=data,
            headers={"Authorization": f"Bearer {self.grant.get_secret_value()}"},
        )
        if response.status_code != 200 or len(response.content) > 65536:
            raise AgentFailure("API authority unavailable")
        return response.json()

    async def tick(self, connected: bool, busy: UUID | None) -> tuple[Tick, float]:
        before = time.monotonic()
        result = Tick.model_validate(
            await self.request(
                "tick",
                {
                    "ownerToken": str(self.owner),
                    "connected": connected,
                    "busyRequestId": str(busy) if busy else None,
                },
            )
        )
        if result.room_name != self.job.room_name or result.identity != self.job.identity:
            raise AgentFailure("Room binding mismatch")
        self.grant = result.grant
        return result, before + result.valid_for_ms / 1000

    async def complete(self, work: Work, text: str | None, usage: dict[str, int | None]) -> bool:
        result = await self.request(
            "complete",
            {
                "ownerToken": str(self.owner),
                "requestId": str(work.id),
                "text": text,
                "usage": usage,
                "failed": text is None,
            },
        )

        return result.get("accepted") is True and result.get("speak") is True

    async def partial(self, work: Work, revision: int, text: str):
        result = await self.request(
            "partial",
            {
                "ownerToken": str(self.owner),
                "requestId": str(work.id),
                "revision": revision,
                "text": text,
            },
        )
        if result.get("accepted") is not True:
            raise AgentFailure("Response disclosure no longer authorized")

    async def voice(self, work: Work, *, finished: bool = False, failed: bool = False):
        before = time.monotonic()
        result = await self.request(
            "voice",
            {
                "ownerToken": str(self.owner),
                "requestId": str(work.id),
                "finished": finished,
                "failed": failed,
            },
        )
        if not finished and (result.get("accepted") is not True or result.get("validForMs") != 500):
            raise AgentFailure("Speech authorization unavailable")
        return before + (0 if finished else 0.5)

    async def aclose(self) -> None:
        await self.client.aclose()


class AgentSession:
    def __init__(
        self,
        job: StartAgentJob,
        control: AgentControl,
        media: AgentMedia,
        factory: Callable[[], LanguageModel],
        timeout: float,
        tts_factory: Callable[[], TextToSpeech] | None = None,
    ):
        self.job, self.control, self.media = job, control, media
        self.factory, self.timeout, self.tts_factory = factory, timeout, tts_factory
        self.room: AgentRoom | None = None
        self.deadline = 0.0
        self.task: asyncio.Task[None] | None = None
        self.inference: asyncio.Task[None] | None = None
        self.current_work: Work | None = None

    async def infer(self, work: Work) -> None:
        revision, sent, last = 0, 0, 0.0

        async def partial(text: str):
            nonlocal revision, sent, last
            now = time.monotonic()
            if now >= self.deadline:
                raise AgentFailure("Ownership expired")
            if not sent or len(text) - sent >= 1000 or now - last >= 0.3:
                revision += 1
                await self.control.partial(work, revision, text)
                sent, last = len(text), now

        try:
            result = await generate(
                self.factory,
                InferenceInput(work.prompt, tuple(c.text for c in work.context)),
                self.timeout,
                on_text=partial,
            )
            if time.monotonic() >= self.deadline:
                raise AgentFailure("Ownership expired")
            voiced = await self.control.complete(
                work,
                result.text,
                {
                    "inputTokens": result.usage.input_tokens,
                    "outputTokens": result.usage.output_tokens,
                },
            )
            if voiced:
                await self.speech(work, result.text)
        except asyncio.CancelledError:
            raise
        except Exception:
            # No provider exception text/prompt enters operational logs or responses.
            logger.warning('{"event":"assistant.generation.failed"}')
            if time.monotonic() < self.deadline:
                await self.control.complete(work, None, {"inputTokens": None, "outputTokens": None})

    async def speech(self, work: Work, text: str) -> None:
        failed = True
        try:
            if self.tts_factory is None or self.room is None:
                raise AgentFailure("Speech unavailable")
            deadline = await self.control.voice(work)
            output = await self.room.audio_output()
            session = self

            class AuthorizedOutput:
                async def publish(self, chunk):
                    nonlocal deadline
                    now = time.monotonic()
                    if now >= session.deadline:
                        raise AgentFailure("Speech permit expired")
                    if deadline - now < 0.35:
                        deadline = await session.control.voice(work)
                    if time.monotonic() >= min(deadline, session.deadline):
                        raise AgentFailure("Late speech permit")
                    await output.publish(chunk)

                async def finish(self):
                    await output.finish()

                async def clear(self):
                    await output.clear()

            await speak(self.tts_factory, text, AuthorizedOutput(), authorized=True)
            failed = False
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.warning('{"event":"assistant.speech.failed"}')
        finally:
            try:
                await self.control.voice(work, finished=True, failed=failed)
            except Exception:
                # An authority failure tears down RTC, including all queued audio.
                if self.room is not None:
                    await self.room.aclose()

    async def run(self) -> None:
        try:
            async with asyncio.timeout(1):
                self.room = await self.media.connect(
                    self.job.media_url, self.job.media_token.get_secret_value()
                )
            if (
                self.room.name != self.job.room_name
                or self.room.identity != self.job.identity
                or time.monotonic() >= self.deadline
            ):
                raise AgentFailure("Media binding mismatch")
            while True:
                if not self.room.connected or time.monotonic() >= self.deadline:
                    raise AgentFailure("Media or ownership lost")
                if self.inference is not None and self.inference.done():
                    await self.inference  # retrieve exceptions before claiming more work
                    self.inference, self.current_work = None, None
                tick, deadline = await self.control.tick(
                    True, self.current_work.id if self.current_work else None
                )
                if time.monotonic() >= self.deadline:
                    raise AgentFailure("Late renewal")
                self.deadline = deadline
                if not tick.current and self.inference is not None:
                    self.inference.cancel()
                    await asyncio.gather(self.inference, return_exceptions=True)
                    self.inference, self.current_work = None, None
                if tick.job is not None and self.inference is None:
                    self.current_work = tick.job
                    self.inference = asyncio.create_task(self.infer(tick.job))
                await asyncio.sleep(0.4)
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.warning('{"event":"assistant.session.stopped"}')
        finally:
            if self.inference is not None:
                self.inference.cancel()
                await asyncio.gather(self.inference, return_exceptions=True)
            try:
                if self.room is not None:
                    async with asyncio.timeout(1):
                        await self.room.aclose()
            finally:
                await self.control.aclose()


class AssistantRuntime:
    def __init__(
        self,
        settings: Settings,
        media: AgentMedia,
        factory: Callable[[], LanguageModel] | None,
        control_factory: Callable[[Settings, StartAgentJob], AgentControl] = AgentControl,
        tts_factory: Callable[[], TextToSpeech] | None = None,
    ):
        self.settings, self.media, self.factory = settings, media, factory
        self.control_factory, self.tts_factory = control_factory, tts_factory
        self.sessions: dict[UUID, AgentSession] = {}
        self.lock = asyncio.Lock()
        self.closing = False
        self.provider_id: str | None = None

    @property
    def available(self) -> bool:
        return self.settings.assistant_enabled and self.factory is not None and self.media.available

    async def start(self, job: StartAgentJob) -> None:
        if (
            not self.available
            or self.closing
            or self.factory is None
            or job.identity != f"ai_{job.session_id}_{job.generation}"
            or job.media_url != self.settings.assistant_livekit_url
            or job.provider_id != self.provider_id
        ):
            raise AgentFailure("Assistant disabled or invalid job")
        async with self.lock:
            prior = self.sessions.get(job.session_id)
            if prior is not None:
                if (
                    prior.job.dispatch_id == job.dispatch_id
                    and prior.job.generation == job.generation
                ):
                    return
                if prior.job.generation >= job.generation:
                    raise AgentFailure("Stale dispatch")
            if len(self.sessions) >= self.settings.assistant_max_meetings and prior is None:
                raise AgentFailure("Capacity reached")
            control = self.control_factory(self.settings, job)
            try:
                _, deadline = await control.tick(False, None)
            except BaseException:
                await control.aclose()
                raise
            if prior is not None and prior.task is not None:
                prior.task.cancel()
                await asyncio.gather(prior.task, return_exceptions=True)
                await prior.control.aclose()
            session = AgentSession(
                job,
                control,
                self.media,
                self.factory,
                self.settings.assistant_timeout_seconds,
                self.tts_factory,
            )
            session.deadline = deadline
            session.task = asyncio.create_task(session.run())
            self.sessions[job.session_id] = session

            def done(_task: asyncio.Task[None]) -> None:
                if not _task.cancelled() and _task.exception() is not None:
                    logger.warning('{"event":"assistant.cleanup.failed"}')
                if self.sessions.get(job.session_id) is session:
                    del self.sessions[job.session_id]

            session.task.add_done_callback(done)

    async def stop(self, job: StopAgentJob) -> None:
        async with self.lock:
            session = self.sessions.get(job.session_id)
            if session is None:
                return
            if (
                session.job.generation != job.generation
                or session.job.dispatch_id != job.dispatch_id
            ):
                return
            if session.task is not None:
                session.task.cancel()
                await asyncio.gather(session.task, return_exceptions=True)
            await session.control.aclose()
            if self.sessions.get(job.session_id) is session:
                del self.sessions[job.session_id]

    async def aclose(self) -> None:
        self.closing = True
        async with self.lock:
            sessions = list(self.sessions.values())
            tasks = [s.task for s in sessions if s.task is not None]
            for task in tasks:
                task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)
            await asyncio.gather(*(s.control.aclose() for s in sessions))
            self.sessions.clear()

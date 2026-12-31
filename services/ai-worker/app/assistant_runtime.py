"""Explicit API-authorized public sessions. The API owns all durable state."""

import asyncio
import json
import logging
import time
from collections import Counter
from collections.abc import Callable
from typing import Literal
from uuid import UUID, uuid4

import httpx
from pydantic import BaseModel, ConfigDict, Field, SecretStr

from app.assistant_media import AgentMedia, AgentRoom
from app.assistant_providers import (
    GeneratedResponse,
    InferenceInput,
    LanguageModel,
    ProviderFailure,
    TextToSpeech,
    Usage,
    generate,
    speak,
)
from app.assistant_segments import segment_ends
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
    deployment_id: UUID | None = Field(default=None, alias="deploymentId")
    media_url: str = Field(alias="mediaUrl", max_length=500)
    media_token: SecretStr = Field(alias="mediaToken")
    grant: SecretStr


class StopAgentJob(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)
    session_id: UUID = Field(alias="sessionId")
    dispatch_id: UUID = Field(alias="dispatchId")
    generation: int = Field(ge=1, strict=True)


class CancelTurnJob(StopAgentJob):
    request_id: UUID = Field(alias="requestId")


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


class TranscriptEvidence(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)
    type: Literal["TRANSCRIPT_SEGMENT"]
    segment_id: UUID = Field(alias="segmentId")
    session_id: UUID = Field(alias="sessionId")
    meeting_id: UUID = Field(alias="meetingId")
    occurrence_id: UUID | None = Field(alias="occurrenceId")
    revision: int = Field(ge=1)
    citation: Citation


class TranscriptAttribution(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)
    speaker_membership_id: UUID = Field(alias="speakerMembershipId")
    started_at: str = Field(alias="startedAt", max_length=40)
    ended_at: str = Field(alias="endedAt", max_length=40)
    language: None = None


class Context(BaseModel):
    model_config = ConfigDict(extra="forbid")
    text: str = Field(max_length=3000)
    evidence: Evidence | TranscriptEvidence
    transcript: TranscriptAttribution | None = None


class Work(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)
    deterministic_text: str | None = Field(
        default=None, alias="deterministicText", min_length=1, max_length=500
    )
    voice_requested: bool = Field(default=False, alias="voiceRequested", strict=True)
    id: UUID
    prompt: str = Field(min_length=1, max_length=2000)
    context: list[Context] = Field(max_length=4)


class Tick(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)
    turn_clear_ms: int = Field(default=0, alias="turnClearMs", ge=0, le=1000, strict=True)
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
        self.speech_model = settings.assistant_deepgram_speech_model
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
            timeout=1.5 if path == "tick" else 0.5,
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

    async def reserve_text(self, work: Work, settings: Settings) -> None:
        result = await self.request(
            "reserve-text",
            {"ownerToken": str(self.owner), "requestId": str(work.id)},
        )
        expected = {
            "status": "RESERVED",
            "model": settings.assistant_openai_model,
            "projectId": settings.assistant_openai_project_id,
            "maxInputBytes": settings.assistant_openai_max_input_bytes,
            "maxOutputTokens": settings.assistant_max_output_tokens,
        }
        if result.get("status") == "BUDGET_EXHAUSTED":
            raise ProviderFailure("BUDGET_EXHAUSTED")
        if result != expected:
            raise ProviderFailure("PROVIDER_UNAVAILABLE")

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

    async def fail(self, work: Work, code: str) -> None:
        await self.request(
            "failure", {"ownerToken": str(self.owner), "requestId": str(work.id), "code": code}
        )

    async def segment(
        self, work: Work, sequence: int, start: int, end: int, *, published: bool = False
    ) -> bool:
        result = await self.request(
            "segment",
            {
                "ownerToken": str(self.owner),
                "requestId": str(work.id),
                "sequence": sequence,
                "start": start,
                "end": end,
                "published": published,
            },
        )
        return result.get("accepted") is True and (
            published
            or self.job.provider_id != "openai"
            or result.get("speechModel") == self.speech_model
        )

    async def speech_usage(self, work: Work, sequence: int, characters: int) -> None:
        await self.request(
            "speech-usage",
            {
                "ownerToken": str(self.owner),
                "requestId": str(work.id),
                "sequence": sequence,
                "characters": characters,
            },
        )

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
        settings: Settings | None = None,
        metrics: Counter[str] | None = None,
    ):
        self.job, self.control, self.media = job, control, media
        self.factory, self.timeout, self.tts_factory = factory, timeout, tts_factory
        self.settings = settings or Settings(_env_file=None)
        self.metrics = metrics if metrics is not None else Counter()
        self.started = 0.0
        self.first_text = self.first_audio = self.first_publication = False
        self.tts_characters = 0
        self.turn_deadline = float("inf")
        self.turn_clear_deadline = 0.0
        self.room: AgentRoom | None = None
        self.deadline = 0.0
        self.task: asyncio.Task[None] | None = None
        self.inference: asyncio.Task[None] | None = None
        self.current_work: Work | None = None
        self.cancelled: set[UUID] = set()

    def check_output(self, work: Work) -> None:
        if work.deterministic_text and (
            time.monotonic() >= self.turn_clear_deadline
            or getattr(self.room, "human_speaking", True)
        ):
            raise ProviderFailure("HUMAN_TURN")
        if work.id in self.cancelled or time.monotonic() >= self.deadline:
            self.metrics["stale_output_rejected"] += 1
            raise AgentFailure("Turn output fenced")
        if time.monotonic() >= self.turn_deadline:
            raise ProviderFailure("TURN_TIMEOUT")

    async def cancel_turn(self, request_id: UUID) -> None:
        # The API has already committed cancellation. Fence before the first await.
        if len(self.cancelled) >= 1200 and request_id not in self.cancelled:
            raise AgentFailure("Cancellation capacity exhausted")
        self.cancelled.add(request_id)
        if self.current_work is None or self.current_work.id != request_id:
            return
        if self.inference is not None:
            before = time.monotonic()
            task = self.inference
            if not task.cancelling():
                task.cancel()
            await asyncio.gather(task, return_exceptions=True)
            if self.inference is task:
                self.inference, self.current_work = None, None
            self.metrics["cancel_cleanup_ms"] += round((time.monotonic() - before) * 1000)
            self.metrics["cancel_cleanups"] += 1

    async def infer(self, work: Work) -> None:
        self.started = time.monotonic()
        self.first_text = self.first_audio = self.first_publication = False
        self.tts_characters = 0
        self.metrics["turns_started"] += 1
        self.metrics["active_turns"] += 1
        self.turn_deadline = time.monotonic() + self.settings.assistant_turn_seconds
        try:
            async with asyncio.timeout_at(self.turn_deadline):
                await self.execute(work)
        except TimeoutError:
            self.metrics["timeout_TURN_TIMEOUT"] += 1
            if work.id not in self.cancelled and time.monotonic() < self.deadline:
                await self.control.fail(work, "TURN_TIMEOUT")
        finally:
            elapsed = round((time.monotonic() - self.started) * 1000)
            self.metrics["active_turns"] -= 1
            self.metrics["turn_duration_ms"] += elapsed
            logger.info(
                json.dumps({"event": "assistant.turn.execution_finished", "durationMs": elapsed})
            )

    async def execute(self, work: Work) -> None:
        revision, sent, last = 0, 0, 0.0
        committed, sequence = 0, 0
        audio_available = work.voice_requested and self.tts_factory is not None

        async def partial(text: str, final: bool = False):
            nonlocal revision, sent, last, committed, sequence, audio_available
            now = time.monotonic()
            self.check_output(work)
            if not self.first_text:
                self.first_text = True
                self.metrics["first_text_ms"] += round((now - self.started) * 1000)
                self.metrics["first_text_samples"] += 1
            ends = segment_ends(text, committed, final=final) if audio_available else []
            if len(text) != sent and (
                final or ends or not sent or len(text) - sent >= 1000 or now - last >= 0.3
            ):
                revision += 1
                await self.control.partial(work, revision, text)
                sent, last = len(text), now
            # Await synthesis/publication before reading more provider output.
            # There is no unbounded producer queue or background orphan task.
            for end in ends:
                self.check_output(work)
                if sequence >= 64:
                    raise ProviderFailure("INVALID_PROVIDER_RESPONSE")
                if not await self.control.segment(work, sequence, committed, end):
                    audio_available = False
                    break
                audio_available = await self.speech(
                    work, text[committed:end], (sequence, committed, end)
                )
                committed, sequence = end, sequence + 1
                if not audio_available:
                    break

        try:
            if work.deterministic_text is not None and not self.settings.facilitation_enabled:
                raise ProviderFailure("PROVIDER_UNAVAILABLE")
            if work.deterministic_text is not None:
                quiet_deadline = min(self.turn_deadline, self.deadline, time.monotonic() + 3)
                while time.monotonic() >= self.turn_clear_deadline or getattr(
                    self.room, "human_speaking", True
                ):
                    if work.id in self.cancelled or time.monotonic() >= quiet_deadline:
                        raise ProviderFailure("HUMAN_TURN")
                    await asyncio.sleep(0.05)
            self.check_output(work)
            if work.deterministic_text is not None:
                if work.context or not work.voice_requested:
                    raise ProviderFailure("INVALID_PROVIDER_RESPONSE")
                result = GeneratedResponse(work.deterministic_text, Usage(0, 0))
            else:
                if self.job.provider_id == "openai":
                    await self.control.reserve_text(work, self.settings)
                    self.check_output(work)
                result = await generate(
                    self.factory,
                    InferenceInput(
                        work.prompt,
                        tuple(c.text for c in work.context),
                        source_metadata=tuple(
                            c.model_dump(mode="json", by_alias=True, exclude={"text"})
                            for c in work.context
                        ),
                    ),
                    self.timeout,
                    on_text=partial,
                    first_token_timeout=self.settings.assistant_first_token_seconds,
                    inactivity_timeout=self.settings.assistant_inactivity_seconds,
                )
            self.check_output(work)
            await partial(result.text, final=True)
            voiced = await self.control.complete(
                work,
                result.text,
                {
                    "inputTokens": result.usage.input_tokens,
                    "outputTokens": result.usage.output_tokens,
                    "ttsRequestedCharacters": self.tts_characters,
                },
            )
            if voiced:
                # A finalization mismatch must degrade safely, never synthesize
                # the entire answer again or leave a speech stage hanging.
                await self.control.voice(work, finished=True, failed=True)
        except asyncio.CancelledError:
            raise
        except Exception as error:
            # No provider exception text/prompt enters operational logs or responses.
            logger.warning('{"event":"assistant.generation.failed"}')
            if work.id not in self.cancelled and time.monotonic() < self.deadline:
                if isinstance(error, ProviderFailure):
                    self.metrics["failure_" + error.code] += 1
                    await self.control.fail(work, error.code)
                else:
                    await self.control.complete(
                        work, None, {"inputTokens": None, "outputTokens": None}
                    )

    async def speech(
        self, work: Work, text: str, segment: tuple[int, int, int] | None = None
    ) -> bool:
        failed = True
        try:
            if self.tts_factory is None or self.room is None:
                raise AgentFailure("Speech unavailable")
            deadline = await self.control.voice(work)
            output = await self.room.audio_output()
            self.tts_characters += len(text)
            session = self

            class AuthorizedOutput:
                async def publish(self, chunk):
                    nonlocal deadline
                    session.check_output(work)
                    if not session.first_audio:
                        session.first_audio = True
                        session.metrics["first_synthesized_audio_ms"] += round(
                            (time.monotonic() - session.started) * 1000
                        )
                        session.metrics["first_synthesized_audio_samples"] += 1
                    now = time.monotonic()
                    if now >= session.deadline:
                        raise AgentFailure("Speech permit expired")
                    if deadline - now < 0.35:
                        deadline = await session.control.voice(work)
                    if time.monotonic() >= min(deadline, session.deadline):
                        raise AgentFailure("Late speech permit")
                    session.check_output(work)
                    await output.publish(chunk)
                    if not session.first_publication:
                        session.first_publication = True
                        session.metrics["first_published_audio_ms"] += round(
                            (time.monotonic() - session.started) * 1000
                        )
                        session.metrics["first_published_audio_samples"] += 1

                async def finish(self):
                    await output.finish()
                    session.check_output(work)
                    if segment is not None:
                        # Confirm the server observed this microphone publication
                        # before marking segment audio as published.
                        await session.control.voice(work)
                        if not await session.control.segment(work, *segment, published=True):
                            raise AgentFailure("Segment publication fenced")

                async def clear(self):
                    await output.clear()

            billed = await speak(
                self.tts_factory,
                text,
                AuthorizedOutput(),
                authorized=True,
                first_audio_timeout=self.settings.assistant_first_audio_seconds,
                inactivity_timeout=self.settings.assistant_audio_inactivity_seconds,
                publication_timeout=self.settings.assistant_publication_seconds,
            )
            if self.job.provider_id == "openai" and segment is not None and billed is not None:
                await self.control.speech_usage(work, segment[0], billed)
            failed = False
        except asyncio.CancelledError:
            raise
        except Exception as error:
            self.metrics["text_only_degradations"] += 1
            code = (
                error.code
                if isinstance(error, ProviderFailure)
                else ("AUDIO_TIMEOUT" if isinstance(error, TimeoutError) else "EXECUTION_FAILED")
            )
            self.metrics["audio_failure_" + code] += 1
            logger.warning(json.dumps({"event": "assistant.speech.failed", "code": code}))
        finally:
            try:
                await self.control.voice(work, finished=True, failed=failed)
            except Exception:
                # An authority failure tears down RTC, including all queued audio.
                if self.room is not None:
                    await self.room.aclose()
        return not failed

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
                    task, work = self.inference, self.current_work
                    try:
                        await task
                    except asyncio.CancelledError:
                        if work is None or work.id not in self.cancelled:
                            raise
                    if self.inference is task:
                        self.inference, self.current_work = None, None
                tick, deadline = await self.control.tick(
                    True, self.current_work.id if self.current_work else None
                )
                if time.monotonic() >= self.deadline:
                    raise AgentFailure("Late renewal")
                self.deadline = deadline
                self.turn_clear_deadline = time.monotonic() + tick.turn_clear_ms / 1000
                if not tick.current and self.inference is not None:
                    if self.current_work is not None:
                        await self.cancel_turn(self.current_work.id)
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
                if not self.inference.cancelling():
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
        self.metrics: Counter[str] = Counter()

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
            or job.provider_id == "openai"
            and job.deployment_id != self.settings.assistant_openai_deployment_id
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
                self.settings,
                self.metrics,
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

    async def cancel_turn(self, job: CancelTurnJob) -> None:
        async with self.lock:
            session = self.sessions.get(job.session_id)
            if session is None or (
                session.job.generation != job.generation
                or session.job.dispatch_id != job.dispatch_id
            ):
                return
            async with asyncio.timeout(2):
                await session.cancel_turn(job.request_id)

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

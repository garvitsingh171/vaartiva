"""Per-publication speech processing. The API alone grants authority and persists text."""

import asyncio
import logging
import math
import time
from collections import Counter
from collections.abc import AsyncIterator, Awaitable, Callable
from dataclasses import dataclass
from enum import StrEnum
from typing import Literal, Protocol
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator

logger = logging.getLogger("vaartiva.transcription")


class GapReason(StrEnum):
    CONSENT_REVOKED = "CONSENT_REVOKED"
    CONSENT_NOT_GRANTED = "CONSENT_NOT_GRANTED"
    TRACK_UNAVAILABLE = "TRACK_UNAVAILABLE"
    STT_PROVIDER_FAILURE = "STT_PROVIDER_FAILURE"
    WORKER_INTERRUPTED = "WORKER_INTERRUPTED"
    STREAM_RESTART = "STREAM_RESTART"
    BACKPRESSURE = "BACKPRESSURE"
    AUDIO_BUFFER_DROPPED = "AUDIO_BUFFER_DROPPED"
    CAPACITY_LIMIT = "CAPACITY_LIMIT"
    MEETING_ENDED = "MEETING_ENDED"


class State(StrEnum):
    WAITING_FOR_ELIGIBILITY = "WAITING_FOR_ELIGIBILITY"
    STARTING = "STARTING"
    ACTIVE = "ACTIVE"
    STOPPING = "STOPPING"
    STOPPED = "STOPPED"
    FAILED = "FAILED"


class TrackAuthority(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)
    eligible: bool = Field(strict=True)
    consent_revision: str = Field(alias="consentRevision", pattern=r"^(0|[1-9][0-9]{0,18})$")
    consent_state: Literal["UNKNOWN", "GRANTED", "DENIED", "WITHDRAWN"] = Field(
        alias="consentState"
    )
    policy_version: str | None = Field(alias="policyVersion")
    provider_id: str | None = Field(alias="providerId")
    session_id: UUID = Field(alias="sessionId")
    meeting_id: UUID = Field(alias="meetingId")
    workspace_id: UUID = Field(alias="workspaceId")
    occurrence_id: UUID | None = Field(alias="occurrenceId")
    identity: str = Field(pattern=r"^[rag]_[0-9a-fA-F-]{36}$")
    participant_sid: str = Field(alias="participantSid", min_length=1, max_length=100)
    track_sid: str = Field(alias="trackSid", min_length=1, max_length=100)
    track_id: UUID = Field(alias="trackId")


class Lease(TrackAuthority):
    eligible: Literal[True]
    policy_version: str = Field(alias="policyVersion", pattern=r"^APPROVED-[A-Za-z0-9._-]{1,90}$")
    provider_id: str = Field(alias="providerId", pattern=r"^[a-z][a-z0-9._-]{0,99}$")

    @field_validator("eligible", mode="before")
    @classmethod
    def strict_eligibility(cls, value: object) -> object:
        if type(value) is not bool:
            raise ValueError("Eligibility must be a verified boolean")
        return value

    stream_id: UUID = Field(alias="streamId")
    lease_token: UUID = Field(alias="leaseToken", repr=False)
    started_at: str = Field(alias="startedAt")
    lease_until: str = Field(alias="leaseUntil")
    valid_for_ms: int = Field(alias="validForMs", strict=True, ge=0, le=1000)
    audio_budget_ms: int | None = Field(
        alias="audioBudgetMs",
        default=None,
        strict=True,
        ge=1000,
        le=600000,
        exclude_if=lambda value: value is None,
    )

    @field_validator("audio_budget_ms", mode="before")
    @classmethod
    def present_budget_is_required(cls, value: object) -> object:
        if value is None:
            raise ValueError("Managed audio budget cannot be null")
        return value


@dataclass(frozen=True)
class Permit:
    lease: Lease
    deadline: float  # local monotonic time, measured BEFORE the API request
    audio_budget_ms: int | None = None


@dataclass(frozen=True)
class AudioFrame:
    pcm: bytes
    started_ms: int
    ended_ms: int

    def valid(self) -> bool:
        # The media adapter supplies PCM s16le, mono, 16 kHz, 20 ms frames.
        return (
            isinstance(self.pcm, bytes)
            and type(self.started_ms) is int
            and type(self.ended_ms) is int
            and len(self.pcm) == 640
            and self.ended_ms - self.started_ms == 20
        )


@dataclass(frozen=True)
class RecognitionResult:
    event_id: UUID
    start_ms: int  # offsets from the first successfully forwarded frame
    end_ms: int
    text: str
    final: bool
    language: str | None = None
    confidence: float | None = None
    revision: int = 1


class ProviderStream(Protocol):
    async def send(self, pcm: bytes) -> None: ...
    def results(self) -> AsyncIterator[RecognitionResult]: ...
    async def finish(self) -> None: ...
    async def aclose(self) -> None: ...


class SpeechProvider(Protocol):
    provider_id: str

    async def open(
        self, *, sample_rate: Literal[16000], channels: Literal[1]
    ) -> ProviderStream: ...


class ControlPlane(Protocol):
    async def renew(
        self, lease: Lease, audio_start_ms: int | None, audio_end_ms: int | None, active: bool
    ) -> Permit: ...
    async def persist(self, lease: Lease, result: RecognitionResult, origin_ms: int) -> None: ...
    async def gap(self, lease: Lease, reason: GapReason) -> None: ...


class SessionFailure(Exception):
    def __init__(
        self, reason: GapReason, *, retryable: bool = False, classification: str | None = None
    ):
        super().__init__(reason.value)
        self.reason = reason
        self.retryable = retryable
        self.classification = classification


@dataclass(frozen=True)
class Outcome:
    state: State
    reason: GapReason | None
    classification: str | None = None


class TrackSession:
    def __init__(
        self,
        control: ControlPlane,
        provider: SpeechProvider,
        permit: Permit,
        *,
        buffer_ms: int = 200,
        timeout_seconds: float = 1.0,
        max_seconds: float = 600,
        clock: Callable[[], float] = time.monotonic,
        sleep: Callable[[float], Awaitable[None]] = asyncio.sleep,
        metrics: Counter[str] | None = None,
        cost_per_minute_micro_usd: int | None = None,
    ):
        if not 20 <= buffer_ms <= 500 or not 0 < timeout_seconds <= 5 or not 0 < max_seconds <= 600:
            raise ValueError("Invalid stream limits")
        self.control, self.provider, self.permit = control, provider, permit
        self.clock, self.sleep = clock, sleep
        self.timeout, self.max_seconds = timeout_seconds, max_seconds
        self.metrics = metrics if metrics is not None else Counter()
        if cost_per_minute_micro_usd is not None and (
            type(cost_per_minute_micro_usd) is not int
            or not 0 <= cost_per_minute_micro_usd <= 100000000
        ):
            raise ValueError("Invalid configured speech cost")
        self.cost_per_minute_micro_usd = cost_per_minute_micro_usd
        self.queue: asyncio.Queue[AudioFrame | None] = asyncio.Queue(maxsize=buffer_ms // 20)
        self.state = State.WAITING_FOR_ELIGIBILITY
        self.audio_start: int | None = None
        self.audio_end: int | None = None
        self._refresh_lock, self._send_lock = asyncio.Lock(), asyncio.Lock()
        self._stop = asyncio.Event()
        self._reason: GapReason | None = None
        self._stream: ProviderStream | None = None
        self._finishing = False
        self._submitted_ms = 0
        self._first_audio_at: float | None = None
        self._owner_task: asyncio.Task[Outcome] | None = None

    def _require_current(self) -> None:
        if self._stop.is_set():
            raise SessionFailure(self._reason or GapReason.TRACK_UNAVAILABLE)
        if (
            not self.permit.lease.eligible
            or self.permit.lease.consent_state != "GRANTED"
            or self.clock() >= self.permit.deadline
        ):
            self.metrics["audio_rejected"] += 1
            raise SessionFailure(GapReason.WORKER_INTERRUPTED)

    async def refresh(self) -> None:
        async with self._refresh_lock:
            self._require_current()
            previous = self.permit.lease
            async with asyncio.timeout(min(self.timeout, self.permit.deadline - self.clock())):
                permit = await self.control.renew(
                    previous, self.audio_start, self.audio_end, self.state == State.ACTIVE
                )
            if (
                permit.audio_budget_ms != self.permit.audio_budget_ms
                or permit.lease.stream_id != previous.stream_id
                or permit.lease.track_id != previous.track_id
                or permit.lease.consent_revision != previous.consent_revision
                or permit.lease.policy_version != previous.policy_version
                or permit.lease.provider_id != previous.provider_id
                or permit.lease.lease_token != previous.lease_token
                or permit.lease.identity != previous.identity
                or permit.lease.track_sid != previous.track_sid
                or permit.lease.participant_sid != previous.participant_sid
                or permit.lease.session_id != previous.session_id
                or permit.lease.workspace_id != previous.workspace_id
                or permit.lease.meeting_id != previous.meeting_id
                or permit.lease.occurrence_id != previous.occurrence_id
            ):
                raise SessionFailure(GapReason.CONSENT_REVOKED)
            self.permit = permit
            self._require_current()

    async def _watch(self) -> None:
        started = self.clock()
        while not self._stop.is_set():
            await self.sleep(0.25)
            if self._stop.is_set():
                return
            if self.clock() - started >= self.max_seconds:
                raise SessionFailure(GapReason.STREAM_RESTART)
            try:
                await self.refresh()
            except TimeoutError:
                raise SessionFailure(GapReason.WORKER_INTERRUPTED) from None

    async def _produce(self, audio: AsyncIterator[AudioFrame]) -> None:
        async for frame in audio:
            self._require_current()
            if not frame.valid():
                raise SessionFailure(GapReason.AUDIO_BUFFER_DROPPED)
            try:
                self.queue.put_nowait(frame)
                self.metrics["buffer_high_water_frames"] = max(
                    self.metrics["buffer_high_water_frames"], self.queue.qsize()
                )
            except asyncio.QueueFull:
                raise SessionFailure(GapReason.BACKPRESSURE) from None
        await self.queue.put(None)

    async def _forward(self) -> None:
        assert self._stream is not None
        while (frame := await self.queue.get()) is not None:
            async with self._send_lock:
                self._require_current()
                if self.audio_end is not None and frame.started_ms != self.audio_end:
                    raise SessionFailure(GapReason.AUDIO_BUFFER_DROPPED)
                if (
                    self.permit.audio_budget_ms is not None
                    and self._submitted_ms + 20 > self.permit.audio_budget_ms
                ):
                    raise SessionFailure(GapReason.CAPACITY_LIMIT)
                try:
                    async with asyncio.timeout(
                        min(self.timeout, self.permit.deadline - self.clock())
                    ):
                        self._submitted_ms += 20
                        self.metrics["provider_audio_submitted_ms"] += 20
                        if self.cost_per_minute_micro_usd is not None:
                            self.metrics["estimated_cost_micro_usd"] = (
                                self.metrics["provider_audio_submitted_ms"]
                                * self.cost_per_minute_micro_usd
                                + 59999
                            ) // 60000
                        await self._stream.send(frame.pcm)
                except (OSError, TimeoutError):
                    raise SessionFailure(GapReason.STT_PROVIDER_FAILURE) from None
                self._require_current()
                if self.audio_start is None:
                    self.audio_start = frame.started_ms
                    self._first_audio_at = self.clock()
                self.audio_end = frame.ended_ms
                self.metrics["audio_forwarded_frames"] += 1
                self.metrics["provider_audio_confirmed_ms"] += 20

    async def _results(self) -> None:
        assert self._stream is not None
        async for result in self._stream.results():
            if not isinstance(result, RecognitionResult) or type(result.final) is not bool:
                raise SessionFailure(GapReason.STT_PROVIDER_FAILURE)
            partial = getattr(self.control, "partial", None)
            if not result.final and partial is None:
                self.metrics["partial_results_discarded"] += 1
                continue
            async with self._send_lock:
                self._require_current()
                if (
                    self.audio_start is None
                    or self.audio_end is None
                    or not isinstance(result.event_id, UUID)
                    or not isinstance(result.text, str)
                    or not result.text.strip()
                    or len(result.text.encode("utf-8")) > 8000
                    or type(result.start_ms) is not int
                    or type(result.end_ms) is not int
                    or not 0 <= result.start_ms < result.end_ms <= self.audio_end - self.audio_start
                    or result.confidence is not None
                    and (
                        type(result.confidence) not in (int, float)
                        or not math.isfinite(result.confidence)
                        or not 0 <= result.confidence <= 1
                    )
                ):
                    raise SessionFailure(GapReason.STT_PROVIDER_FAILURE)
                await self.refresh()
                self._require_current()
                # API rechecks the same consent revision and exact accepted interval
                # at commit. Stable provider event IDs survive persistence retries.
                if result.final:
                    await self.control.persist(self.permit.lease, result, self.audio_start)
                    self.metrics["finalized_results"] += 1
                else:
                    await partial(self.permit.lease, result, self.audio_start)
                    self.metrics["partial_results_delivered"] += 1
                if self._first_audio_at is not None:
                    self.metrics["first_caption_latency_total_ms"] += round(
                        (self.clock() - self._first_audio_at) * 1000
                    )
                    self.metrics["first_caption_latency_samples"] += 1
                    self._first_audio_at = None
        if not self._finishing and not self._stop.is_set():
            raise SessionFailure(GapReason.STT_PROVIDER_FAILURE)

    async def stop(self, reason: GapReason) -> None:
        if self.state in {State.STOPPED, State.FAILED}:
            return
        # Lease renewal and the room coordinator can report the same revocation.
        # Only the first stop may interrupt I/O. Once cleanup starts, let it close
        # the stream and persist the original reason under the existing timeout.
        interrupt = not self._stop.is_set()
        if interrupt:
            self._reason = reason
            self._stop.set()
            self.state = State.STOPPING
        owner = self._owner_task
        if owner is not None and owner is not asyncio.current_task():
            if interrupt:
                owner.cancel()
            await asyncio.gather(asyncio.shield(owner), return_exceptions=True)

    async def run(self, audio: AsyncIterator[AudioFrame]) -> Outcome:
        self._owner_task = asyncio.current_task()
        failed = False
        cancelled = False
        classification = None
        self.metrics["active_sessions"] += 1
        try:
            self._require_current()
            if self.provider.provider_id != self.permit.lease.provider_id:
                raise SessionFailure(GapReason.TRACK_UNAVAILABLE)
            self.state = State.STARTING
            async with asyncio.TaskGroup() as tasks:
                watch = tasks.create_task(self._watch())
                await self.refresh()
                try:
                    async with asyncio.timeout(self.timeout):
                        self._stream = await self.provider.open(sample_rate=16000, channels=1)
                        self.metrics["provider_streams_started"] += 1
                except (OSError, TimeoutError):
                    raise SessionFailure(GapReason.STT_PROVIDER_FAILURE) from None
                self._require_current()
                self.state = State.ACTIVE
                results = tasks.create_task(self._results())
                forwarding = tasks.create_task(self._forward())
                await self._produce(audio)
                await forwarding
                self._finishing = True
                try:
                    async with asyncio.timeout(self.timeout):
                        await self._stream.finish()
                        await results
                except (OSError, TimeoutError):
                    raise SessionFailure(GapReason.STT_PROVIDER_FAILURE) from None
                self._reason = GapReason.TRACK_UNAVAILABLE
                self._stop.set()
                watch.cancel()
        except BaseExceptionGroup as errors:
            known, unknown = errors.split((SessionFailure, TimeoutError))
            if unknown is not None:
                failed = True
                self._reason = self._reason or GapReason.WORKER_INTERRUPTED
                raise unknown from None
            failed = True
            pending: list[BaseException] = list(known.exceptions) if known else []
            while pending:
                error = pending.pop(0)
                if isinstance(error, BaseExceptionGroup):
                    pending.extend(error.exceptions)
                elif isinstance(error, SessionFailure):
                    self._reason = error.reason
                    classification = error.classification
                    break
            self._reason = self._reason or GapReason.WORKER_INTERRUPTED
        except SessionFailure as error:
            failed, self._reason = True, error.reason
            classification = error.classification
        except asyncio.CancelledError:
            cancelled = True
            self._reason = self._reason or GapReason.WORKER_INTERRUPTED
        finally:
            self._stop.set()
            self.state = State.STOPPING
            while not self.queue.empty():
                self.queue.get_nowait()
            close_audio = getattr(audio, "aclose", None)
            cleanup_succeeded = False
            try:
                try:
                    if close_audio is not None:
                        try:
                            async with asyncio.timeout(self.timeout):
                                await close_audio()
                        except (OSError, TimeoutError):
                            self.metrics["cleanup_failures"] += 1
                            logger.error('{"event":"transcription.audio.cleanup_failed"}')
                finally:
                    try:
                        if self._stream is not None:
                            try:
                                async with asyncio.timeout(self.timeout):
                                    await self._stream.aclose()
                            except (OSError, TimeoutError):
                                self.metrics["cleanup_failures"] += 1
                                logger.error('{"event":"transcription.cleanup.failed"}')
                    finally:
                        if self._reason is not None:
                            try:
                                async with asyncio.timeout(self.timeout):
                                    await self.control.gap(self.permit.lease, self._reason)
                            except (SessionFailure, OSError, TimeoutError):
                                self.metrics["gap_persistence_failures"] += 1
                                logger.warning('{"event":"transcription.gap.persistence_failed"}')
                cleanup_succeeded = True
            finally:
                self.metrics["active_sessions"] -= 1
                if self._reason == GapReason.STT_PROVIDER_FAILURE:
                    self.metrics["provider_failures"] += 1
                self.state = State.FAILED if failed or not cleanup_succeeded else State.STOPPED
        if cancelled and self._reason == GapReason.WORKER_INTERRUPTED:
            raise asyncio.CancelledError
        return Outcome(self.state, self._reason, classification)

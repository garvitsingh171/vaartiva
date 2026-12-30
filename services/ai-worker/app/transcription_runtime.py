"""Bounded meeting supervisors; provider adapters require reviewed code."""

import asyncio
import logging
import random
import time
from collections import Counter
from dataclasses import dataclass
from typing import Literal
from uuid import UUID, uuid4

import httpx
from pydantic import BaseModel, ConfigDict, Field

from app.assistant_barge_in import BargeInDetector
from app.config import Settings
from app.transcription import (
    GapReason,
    Outcome,
    SessionFailure,
    SpeechProvider,
    State,
    TrackAuthority,
    TrackSession,
)
from app.transcription_client import CaptureControl
from app.transcription_media import MediaFactory

logger = logging.getLogger("vaartiva.transcription")


CaptureActivity = Literal[
    "CONNECTING",
    "WAITING_FOR_AUDIO",
    "RECONNECTING",
    "PROVIDER_BILLING",
    "PROVIDER_AUTHORIZATION",
    "PROVIDER_RATE_LIMIT",
    "PROVIDER_FAILURE",
    "USAGE_LIMIT",
    "CAPACITY_LIMIT",
    "RETRY_REQUIRED",
    "UNCONFIRMED",
]


class StartCaptureJob(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)
    session_id: UUID = Field(alias="sessionId")
    request_revision: int = Field(alias="requestRevision", strict=True, ge=1, le=2147483647)
    capture_grant: str = Field(alias="captureGrant", min_length=1, max_length=2048, repr=False)
    media_url: str = Field(alias="mediaUrl", min_length=1, max_length=2048)
    media_token: str = Field(alias="mediaToken", min_length=1, max_length=8192, repr=False)


@dataclass
class RunningTrack:
    authority: TrackAuthority
    session: TrackSession
    task: asyncio.Task[Outcome]


class TranscriptionRuntime:
    def __init__(self, settings: Settings, provider: SpeechProvider | None, media: MediaFactory):
        self.settings, self.provider, self.media = settings, provider, media
        self.jobs: dict[UUID, asyncio.Task[None]] = {}
        self.metrics: Counter[str] = Counter()
        self._reserved = 0
        self._slots = asyncio.Lock()
        self._owner = uuid4()
        self._provider_retry_at = 0.0
        self._start_lock = asyncio.Lock()
        self._job_revisions: dict[UUID, int] = {}
        self._activity: dict[UUID, CaptureActivity] = {}

    def activity(self, session_id: UUID, revision: int) -> CaptureActivity:
        # No inference from process-wide counters or a previous meeting revision.
        if self._job_revisions.get(session_id) != revision:
            return "UNCONFIRMED"
        task = self.jobs.get(session_id)
        if task is None or task.done():
            return "RETRY_REQUIRED"
        return self._activity.get(session_id, "CONNECTING")

    @property
    def available(self) -> bool:
        return bool(self.settings.transcription_enabled and self.provider and self.media.available)

    async def start(self, job: StartCaptureJob) -> None:
        async with self._start_lock:
            await self._start(job)

    async def _start(self, job: StartCaptureJob) -> None:
        if not self.available or job.media_url != self.settings.transcription_livekit_url:
            raise SessionFailure(GapReason.TRACK_UNAVAILABLE)
        existing = self.jobs.get(job.session_id)
        if existing is not None and not existing.done():
            revision = self._job_revisions[job.session_id]
            if job.request_revision == revision:
                return
            if job.request_revision < revision:
                raise SessionFailure(GapReason.TRACK_UNAVAILABLE)
            existing.cancel()
            await asyncio.gather(existing, return_exceptions=True)
        if (
            sum(not t.done() for t in self.jobs.values())
            >= self.settings.transcription_max_meetings
        ):
            raise SessionFailure(GapReason.CAPACITY_LIMIT)
        # Completed meeting task handles are removed so repeated meetings cannot
        # become an unbounded in-memory identity/history cache.
        self.jobs = {sid: task for sid, task in self.jobs.items() if not task.done()}
        self._job_revisions = {
            sid: rev for sid, rev in self._job_revisions.items() if sid in self.jobs
        }
        self._activity = {sid: state for sid, state in self._activity.items() if sid in self.jobs}
        self._activity[job.session_id] = "CONNECTING"
        task = asyncio.create_task(self._meeting(job))
        self.jobs[job.session_id] = task
        self._job_revisions[job.session_id] = job.request_revision
        task.add_done_callback(self._completed)

    def _completed(self, task: asyncio.Task[None]) -> None:
        if not task.cancelled() and task.exception() is not None:
            self.metrics["meeting_failures"] += 1
            logger.error('{"event":"transcription.meeting.failed"}')

    async def _reserve(self) -> bool:
        async with self._slots:
            if self._reserved >= self.settings.transcription_max_streams:
                return False
            self._reserved += 1
            return True

    async def _meeting(self, job: StartCaptureJob) -> None:
        assert self.provider is not None
        running: dict[UUID, RunningTrack] = {}
        attempts: dict[UUID, int] = {}
        retry_at: dict[UUID, float] = {}
        provider_issue: CaptureActivity | None = None
        provider_issue_until = 0.0
        # Records only the current observation, not every publication ever seen.
        excluded: set[tuple[UUID, str, GapReason]] = set()
        room = None
        barge_in = BargeInDetector(
            self.settings.assistant_barge_in_activation_seconds,
            self.settings.assistant_barge_in_silence_seconds,
        )
        client = httpx.AsyncClient(
            base_url=self.settings.transcription_api_url,
            timeout=self.settings.transcription_api_timeout_seconds,
            follow_redirects=False,
            trust_env=False,
            limits=httpx.Limits(max_connections=16, max_keepalive_connections=16),
        )
        try:
            control = CaptureControl(
                client,
                self.settings.transcript_producer_key.get_secret_value(),
                job.capture_grant,
                job.session_id,
            )
            await control.tracks()  # current authorization before joining the media room
            async with asyncio.timeout(3):
                room = await self.media.connect(job.media_url, job.media_token)
            budget_retry_at = 0.0
            failures = 0
            while True:
                try:
                    tracks = await control.tracks()
                    failures = 0
                except SessionFailure as error:
                    # Never forward while authority is uncertain. Re-check only transient
                    # transport errors, never a denied or malformed grant.
                    if (
                        not error.retryable
                        or failures >= self.settings.transcription_retry_attempts
                    ):
                        raise
                    self._activity[job.session_id] = "RECONNECTING"
                    await asyncio.gather(
                        *(
                            item.session.stop(GapReason.WORKER_INTERRUPTED)
                            for item in running.values()
                        )
                    )
                    async with self._slots:
                        self._reserved -= len(running)
                    running.clear()
                    failures += 1
                    await asyncio.sleep(min(2, 0.25 * 2**failures) + random.uniform(0, 0.1))
                    continue
                current = {t.track_id: t for t in tracks}
                for tid, owned in list(running.items()):
                    track = current.get(tid)
                    if (
                        track is None
                        or not track.eligible
                        or track.consent_revision != owned.authority.consent_revision
                    ):
                        await owned.session.stop(
                            GapReason.CONSENT_REVOKED
                            if track is not None and track.consent_state == "WITHDRAWN"
                            else GapReason.TRACK_UNAVAILABLE
                        )
                    if owned.task.done():
                        outcome = await owned.task
                        del running[tid]
                        async with self._slots:
                            self._reserved -= 1
                        if outcome.classification:
                            self.metrics[outcome.classification] += 1
                            self._provider_retry_at = time.monotonic() + 60
                            provider_issue_until = self._provider_retry_at
                            provider_issue = {
                                "provider_billing": "PROVIDER_BILLING",
                                "provider_authorization": "PROVIDER_AUTHORIZATION",
                                "provider_rate_limit": "PROVIDER_RATE_LIMIT",
                            }.get(outcome.classification, "PROVIDER_FAILURE")
                            logger.warning('{"event":"transcription.provider.unavailable"}')
                        elif outcome.reason == GapReason.STT_PROVIDER_FAILURE:
                            if time.monotonic() >= provider_issue_until:
                                provider_issue = "PROVIDER_FAILURE"
                                provider_issue_until = time.monotonic() + 5
                        if (
                            outcome.state == State.FAILED
                            and outcome.reason != GapReason.STREAM_RESTART
                            or outcome.reason == GapReason.TRACK_UNAVAILABLE
                        ):
                            attempts[tid] = attempts.get(tid, 0) + 1
                            retry_at[tid] = (
                                time.monotonic()
                                + min(4, 0.25 * 2 ** attempts[tid])
                                + random.uniform(0, 0.1)
                            )
                            self.metrics["provider_retries"] += 1
                observations: set[tuple[UUID, str, GapReason]] = set()
                for track in tracks:
                    if not track.eligible:
                        key = (
                            track.track_id,
                            track.consent_revision,
                            GapReason.CONSENT_NOT_GRANTED,
                        )
                        observations.add(key)
                        if key not in excluded:
                            await control.track_gap(track, key[2])
                        continue
                    if track.track_id in running:
                        continue
                    if (
                        attempts.get(track.track_id, 0)
                        >= self.settings.transcription_retry_attempts
                    ):
                        continue
                    if time.monotonic() < max(
                        retry_at.get(track.track_id, 0), self._provider_retry_at, budget_retry_at
                    ):
                        continue
                    if len(running) >= 6 or not await self._reserve():
                        key = (track.track_id, track.consent_revision, GapReason.CAPACITY_LIMIT)
                        observations.add(key)
                        if key not in excluded:
                            await control.track_gap(track, key[2])
                        continue
                    transferred = False
                    try:
                        permit = await control.claim(track, uuid4(), self._owner)
                        if (
                            self.settings.ai_worker_env == "production"
                            and self.provider.provider_id == "deepgram"
                            and permit.audio_budget_ms is None
                            or permit.audio_budget_ms is not None
                            and not self.settings.transcription_managed_enabled
                        ):
                            raise SessionFailure(GapReason.WORKER_INTERRUPTED)
                        session = TrackSession(
                            control,
                            self.provider,
                            permit,
                            buffer_ms=self.settings.transcription_buffer_ms,
                            timeout_seconds=self.settings.transcription_provider_timeout_seconds,
                            max_seconds=(
                                permit.audio_budget_ms / 1000 - 0.5
                                if permit.audio_budget_ms is not None
                                else 600
                            ),
                            metrics=self.metrics,
                            cost_per_minute_micro_usd=self.settings.transcription_cost_per_minute_micro_usd,
                        )
                        task = asyncio.create_task(session.run(room.audio(track, permit)))
                        running[track.track_id] = RunningTrack(track, session, task)
                        transferred = True
                    except SessionFailure as failure:
                        self.metrics["ownership_denials"] += 1
                        if failure.classification == "usage_budget_exhausted":
                            self.metrics["usage_budget_exhausted"] += 1
                            budget_retry_at = time.monotonic() + 60
                            await control.track_gap(track, GapReason.CAPACITY_LIMIT)
                        retry_at[track.track_id] = time.monotonic() + 2 + random.uniform(0, 1)
                        continue
                    finally:
                        if not transferred:
                            async with self._slots:
                                self._reserved -= 1
                now = time.monotonic()
                eligible = [t.track_id for t in tracks if t.eligible]
                activity: CaptureActivity = "WAITING_FOR_AUDIO"
                if eligible:
                    if provider_issue and now < provider_issue_until:
                        activity = provider_issue
                    elif now < budget_retry_at:
                        activity = "USAGE_LIMIT"
                    elif any(
                        attempts.get(tid, 0) >= self.settings.transcription_retry_attempts
                        for tid in eligible
                    ):
                        activity = "RETRY_REQUIRED"
                    elif any(reason == GapReason.CAPACITY_LIMIT for _, _, reason in observations):
                        activity = "CAPACITY_LIMIT"
                    elif now < self._provider_retry_at or any(
                        tid in retry_at and tid not in running for tid in eligible
                    ):
                        activity = "RECONNECTING"
                    else:
                        activity = "CONNECTING"
                self._activity[job.session_id] = activity
                excluded = observations
                attempts = {tid: n for tid, n in attempts.items() if tid in current}
                retry_at = {tid: n for tid, n in retry_at.items() if tid in current}
                await self._barge_in(room, control, running, current, barge_in, time.monotonic())
                await self._facilitation_turn(room, control, running, current, time.monotonic())
                await asyncio.sleep(0.5)
        except (SessionFailure, OSError, TimeoutError):
            self.metrics["eligibility_or_media_failures"] += 1
            logger.warning('{"event":"transcription.meeting.interrupted"}')
        finally:
            try:
                await asyncio.gather(
                    *(
                        owned.session.stop(GapReason.WORKER_INTERRUPTED)
                        for owned in running.values()
                    ),
                    return_exceptions=False,
                )
                async with self._slots:
                    self._reserved -= len(running)
                if room is not None:
                    try:
                        async with asyncio.timeout(2):
                            await room.aclose()
                    except (OSError, TimeoutError):
                        self.metrics["cleanup_failures"] += 1
                        logger.error('{"event":"transcription.media.cleanup_failed"}')
            finally:
                await client.aclose()

    async def _facilitation_turn(self, room, control, running, current, now):
        if (
            not self.settings.facilitation_enabled
            or now >= control.facilitation_observer_until
            or not getattr(room, "speaker_snapshot_known", False)
        ):
            return
        leases = [
            owned.session.permit.lease
            for owned in running.values()
            if not owned.task.done()
            and owned.session.state == State.ACTIVE
            and owned.session.permit.deadline > now
            and current.get(owned.authority.track_id) is not None
            and current[owned.authority.track_id].eligible
            and current[owned.authority.track_id].consent_revision
            == owned.authority.consent_revision
        ]
        try:
            accepted = await control.turn_observation(leases, bool(room.active_microphones()))
            self.metrics[
                "turn_observation_accepted" if accepted else "turn_observation_rejected"
            ] += 1
        except SessionFailure:
            self.metrics["turn_observation_unavailable"] += 1
            logger.warning('{"event":"transcription.turn_observation.unavailable"}')

    async def _barge_in(
        self,
        room,
        control,
        running: dict[UUID, RunningTrack],
        current: dict[UUID, TrackAuthority],
        detector: BargeInDetector,
        now: float,
    ):
        signal = getattr(room, "active_microphones", None)
        if self.settings.assistant_barge_in_enabled and callable(signal):
            eligible = {
                (
                    owned.authority.identity,
                    owned.authority.participant_sid,
                    owned.authority.track_sid,
                ): owned
                for owned in running.values()
                if not owned.task.done()
                and owned.session.state == State.ACTIVE
                and owned.session.permit.deadline > now
                and current.get(owned.authority.track_id) is not None
                and current[owned.authority.track_id].eligible
                and current[owned.authority.track_id].consent_revision
                == owned.authority.consent_revision
            }
            speaker = detector.observe(tuple(s for s in signal() if s in eligible), now)
            if speaker is not None:
                try:
                    accepted = await control.barge_in(
                        eligible[speaker].session.permit.lease, uuid4()
                    )
                    self.metrics["barge_in_accepted" if accepted else "barge_in_rejected"] += 1
                except SessionFailure:
                    # An optional interruption failure cannot stop capture or
                    # relax its independent permit/consent enforcement.
                    self.metrics["barge_in_delivery_failures"] += 1
                    logger.warning('{"event":"transcription.barge_in.delivery_failed"}')

    async def aclose(self) -> None:
        tasks = list(self.jobs.values())
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        self.jobs.clear()
        self._job_revisions.clear()
        self._activity.clear()

"""Authenticated API callbacks. No database, user cookie, or API signing key."""

import asyncio
import json
import time
from datetime import UTC, datetime
from uuid import UUID, uuid5

import httpx
from pydantic import ValidationError

from app.transcription import (
    GapReason,
    Lease,
    Permit,
    RecognitionResult,
    SessionFailure,
    TrackAuthority,
)


def timestamp(milliseconds: int) -> str:
    return (
        datetime.fromtimestamp(milliseconds / 1000, UTC)
        .isoformat(timespec="milliseconds")
        .replace("+00:00", "Z")
    )


class CaptureControl:
    def __init__(self, client: httpx.AsyncClient, service_key: str, grant: str, session_id: UUID):
        self.client, self._service_key, self._grant = client, service_key, grant
        self.session_id = session_id
        self._refresh_at = time.monotonic() + 45
        self._grant_lock = asyncio.Lock()
        self.facilitation_observer_until = 0.0

    async def _raw(self, path: str, body: dict[str, object]) -> dict:
        try:
            async with self.client.stream(
                "POST",
                f"/internal/transcripts/capture/{path}",
                json=body,
                headers={
                    "authorization": f"Bearer {self._grant}",
                    "x-transcript-service-key": self._service_key,
                },
            ) as response:
                data = bytearray()
                async for chunk in response.aiter_bytes():
                    data.extend(chunk)
                    if len(data) > 65536:
                        raise SessionFailure(GapReason.WORKER_INTERRUPTED)
                value = json.loads(data)
                if response.status_code >= 400:
                    error = value.get("error") if isinstance(value, dict) else None
                    code = error.get("code") if isinstance(error, dict) else None
                    raise SessionFailure(
                        GapReason.CONSENT_REVOKED
                        if code == "CONSENT_REVOKED"
                        else GapReason.CAPACITY_LIMIT
                        if response.status_code == 429
                        else GapReason.STT_PROVIDER_FAILURE
                        if response.status_code == 400 and path == "events"
                        else GapReason.WORKER_INTERRUPTED,
                        retryable=response.status_code >= 500,
                        classification="usage_budget_exhausted"
                        if code == "TRANSCRIPTION_BUDGET_EXHAUSTED"
                        else None,
                    )
                if not isinstance(value, dict):
                    raise SessionFailure(GapReason.WORKER_INTERRUPTED)
                return value
        except httpx.HTTPError:
            raise SessionFailure(GapReason.WORKER_INTERRUPTED, retryable=True) from None
        except ValueError:
            raise SessionFailure(GapReason.WORKER_INTERRUPTED) from None

    async def _request(self, path: str, body: dict[str, object]) -> dict:
        async with self._grant_lock:
            if time.monotonic() >= self._refresh_at:
                value = await self._raw("grants/renew", {})
                token = value.get("token")
                if not isinstance(token, str) or len(token) > 2048:
                    raise SessionFailure(GapReason.WORKER_INTERRUPTED)
                self._grant = token
                self._refresh_at = time.monotonic() + 45
        return await self._raw(path, body)

    async def tracks(self) -> list[TrackAuthority]:
        started = time.monotonic()
        value = await self._request("tracks", {})
        observer_ms = value.get("facilitationObserverMs", 0)
        if type(observer_ms) is not int or observer_ms not in (0, 500):
            raise SessionFailure(GapReason.WORKER_INTERRUPTED)
        self.facilitation_observer_until = started + observer_ms / 1000
        tracks = value.get("tracks")
        if not isinstance(tracks, list) or len(tracks) > 24:
            raise SessionFailure(GapReason.WORKER_INTERRUPTED)
        try:
            result = [TrackAuthority.model_validate(t) for t in tracks]
        except ValidationError:
            raise SessionFailure(GapReason.WORKER_INTERRUPTED) from None
        if any(t.session_id != self.session_id for t in result):
            raise SessionFailure(GapReason.WORKER_INTERRUPTED)
        return result

    def _permit(self, value: dict, started: float) -> Permit:
        try:
            lease = Lease.model_validate(value)
        except ValidationError:
            raise SessionFailure(GapReason.WORKER_INTERRUPTED) from None
        deadline = started + lease.valid_for_ms / 1000
        if (
            not lease.eligible
            or lease.session_id != self.session_id
            or time.monotonic() >= deadline
        ):
            raise SessionFailure(GapReason.WORKER_INTERRUPTED)
        return Permit(lease, deadline, lease.audio_budget_ms)

    async def claim(self, track: TrackAuthority, stream_id: UUID, owner_id: UUID) -> Permit:
        started = time.monotonic()
        value = await self._request(
            "streams/claim",
            {"trackId": str(track.track_id), "streamId": str(stream_id), "ownerId": str(owner_id)},
        )
        permit = self._permit(value, started)
        if (
            permit.lease.stream_id != stream_id
            or permit.lease.track_id != track.track_id
            or permit.lease.identity != track.identity
            or permit.lease.track_sid != track.track_sid
            or permit.lease.participant_sid != track.participant_sid
            or permit.lease.consent_revision != track.consent_revision
        ):
            raise SessionFailure(GapReason.WORKER_INTERRUPTED)
        return permit

    async def turn_observation(self, leases: list[Lease], speaking: bool) -> bool:
        value = await self._request(
            "turn-observation",
            {
                "leases": [
                    {
                        "trackId": str(item.track_id),
                        "streamId": str(item.stream_id),
                        "leaseToken": str(item.lease_token),
                    }
                    for item in leases
                ],
                "speaking": speaking,
                "observedAt": int(time.time() * 1000),
            },
        )
        if type(value.get("accepted")) is not bool:
            raise SessionFailure(GapReason.WORKER_INTERRUPTED)
        return value["accepted"]

    async def barge_in(self, lease: Lease, activity_id: UUID) -> bool:
        value = await self._request(
            "barge-in",
            {
                "trackId": str(lease.track_id),
                "streamId": str(lease.stream_id),
                "leaseToken": str(lease.lease_token),
                "activityId": str(activity_id),
            },
        )
        if type(value.get("accepted")) is not bool:
            raise SessionFailure(GapReason.WORKER_INTERRUPTED)
        return value["accepted"]

    async def renew(
        self, lease: Lease, audio_start_ms: int | None, audio_end_ms: int | None, active: bool
    ) -> Permit:
        started = time.monotonic()
        value = await self._request(
            "streams/renew",
            {
                "trackId": str(lease.track_id),
                "streamId": str(lease.stream_id),
                "leaseToken": str(lease.lease_token),
                "audioStartedAt": timestamp(audio_start_ms) if audio_start_ms is not None else None,
                "audioThrough": timestamp(audio_end_ms) if audio_end_ms is not None else None,
                "providerActive": active,
            },
        )
        return self._permit(value, started)

    async def persist(self, lease: Lease, result: RecognitionResult, origin_ms: int) -> None:
        body = {
            "trackId": str(lease.track_id),
            "streamId": str(lease.stream_id),
            "leaseToken": str(lease.lease_token),
            "event": {
                "eventId": str(result.event_id),
                "kind": "FINAL",
                "final": True,
                "startedAt": timestamp(origin_ms + result.start_ms),
                "endedAt": timestamp(origin_ms + result.end_ms),
                "text": result.text,
                "language": result.language,
            },
        }
        if result.confidence is not None:
            body["event"]["confidence"] = result.confidence
        # A retry retains exactly the same event ID/body. It never replays audio.
        for attempt in range(3):
            try:
                await self._request("events", body)
                return
            except SessionFailure as error:
                if not error.retryable or attempt == 2:
                    raise
                await asyncio.sleep(0.025 * (2**attempt))

    async def partial(self, lease: Lease, result: RecognitionResult, origin_ms: int) -> None:
        await self._request(
            "captions",
            {
                "trackId": str(lease.track_id),
                "streamId": str(lease.stream_id),
                "leaseToken": str(lease.lease_token),
                "revision": result.revision,
                "event": {
                    "eventId": str(result.event_id),
                    "kind": "PARTIAL",
                    "final": False,
                    "startedAt": timestamp(origin_ms + result.start_ms),
                    "endedAt": timestamp(origin_ms + result.end_ms),
                    "text": result.text,
                    "language": result.language,
                },
            },
        )

    async def gap(self, lease: Lease, reason: GapReason) -> None:
        await self._request(
            "events",
            {
                "trackId": str(lease.track_id),
                "streamId": str(lease.stream_id),
                "leaseToken": str(lease.lease_token),
                "event": {
                    "eventId": str(uuid5(lease.stream_id, reason.value)),
                    "kind": "GAP",
                    "reason": reason.value,
                    "startedAt": None,
                    "endedAt": None,
                },
            },
        )

    async def track_gap(self, track: TrackAuthority, reason: GapReason) -> None:
        await self._request(
            "events",
            {
                "trackId": str(track.track_id),
                "streamId": None,
                "leaseToken": None,
                "event": {
                    "eventId": str(uuid5(track.track_id, f"{reason}:{track.consent_revision}")),
                    "kind": "GAP",
                    "reason": reason.value,
                    "startedAt": None,
                    "endedAt": None,
                },
            },
        )

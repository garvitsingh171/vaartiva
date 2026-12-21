"""Selective LiveKit transport boundary; imported only for configured speech processing.

The SDK dependency and real transport acceptance are rollout blockers when unavailable.
No fallback microphone, recording, browser audio, or synthetic production media is used.
"""

from __future__ import annotations

import asyncio
import importlib
import importlib.util
import logging
import time
from collections.abc import AsyncIterator
from typing import TYPE_CHECKING, Protocol

from app.transcription import AudioFrame, GapReason, Permit, SessionFailure, TrackAuthority

if TYPE_CHECKING:
    from livekit import rtc


class MediaRoom(Protocol):
    def audio(self, track: TrackAuthority, permit: Permit) -> AsyncIterator[AudioFrame]: ...
    async def aclose(self) -> None: ...


class MediaFactory(Protocol):
    available: bool

    async def connect(self, url: str, token: str) -> MediaRoom: ...


class MediaLogFilter(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        record.msg = (
            "transcription.media.transport_error"
            if record.levelno >= logging.ERROR
            else "transcription.media.transport_diagnostic"
        )
        record.args = ()
        record.exc_info = None
        record.exc_text = None
        record.stack_info = None
        return True


class LiveKitMedia:
    def __init__(self):
        # SDK warnings can otherwise contain ICE credentials or participant
        # details. Keep the severity and a fixed event, without raw diagnostics.
        logger = logging.getLogger("livekit")
        if not any(isinstance(item, MediaLogFilter) for item in logger.filters):
            logger.addFilter(MediaLogFilter())

    @property
    def available(self) -> bool:
        try:
            return importlib.util.find_spec("livekit.rtc") is not None
        except ModuleNotFoundError:
            return False

    async def connect(self, url: str, token: str) -> LiveKitRoom:
        if not self.available:
            raise SessionFailure(GapReason.TRACK_UNAVAILABLE)
        rtc = importlib.import_module("livekit.rtc")
        room = rtc.Room()
        try:
            await room.connect(url, token, options=rtc.RoomOptions(auto_subscribe=False))
        except asyncio.CancelledError:
            await room.disconnect()
            raise
        except Exception:
            await room.disconnect()
            raise SessionFailure(GapReason.TRACK_UNAVAILABLE) from None
        return LiveKitRoom(room)


class LiveKitRoom:
    def __init__(self, room: rtc.Room):
        self.room = room
        self._active_identities: set[str] = set()
        self._speaker_snapshot_known = False
        self._subscriptions: set[tuple[str, str, str]] = set()
        room.on("active_speakers_changed", self._speakers_changed)

    @property
    def speaker_snapshot_known(self) -> bool:
        return self._speaker_snapshot_known

    @property
    def speaker_identities(self) -> tuple[str, ...]:
        return tuple(sorted(self._active_identities))

    def _speakers_changed(self, speakers):
        self._speaker_snapshot_known = True
        self._active_identities = {p.identity for p in speakers}

    def active_microphones(self) -> tuple[tuple[str, str, str], ...]:
        """Metadata only for tracks already subscribed through audio(permit).

        LiveKit scopes speaker updates to subscribers. This never subscribes or
        reads PCM; the runtime separately rechecks each live capture permit.
        """
        rtc = importlib.import_module("livekit.rtc")
        if not self.room.isconnected():
            return ()
        result = []
        for identity in self._active_identities:
            participant = self.room.remote_participants.get(identity)
            if participant is None:
                continue
            microphones = [
                p
                for p in participant.track_publications.values()
                if p.source == rtc.TrackSource.SOURCE_MICROPHONE
                and not p.muted
                and p.track is not None
                and (identity, participant.sid, p.sid) in self._subscriptions
            ]
            if len(microphones) == 1:
                result.append((identity, participant.sid, microphones[0].sid))
        return tuple(sorted(result))

    async def audio(self, track: TrackAuthority, permit: Permit) -> AsyncIterator[AudioFrame]:
        rtc = importlib.import_module("livekit.rtc")
        if not track.eligible or time.monotonic() >= permit.deadline:
            raise SessionFailure(GapReason.TRACK_UNAVAILABLE)
        participant = self.room.remote_participants.get(track.identity)
        if participant is None or participant.sid != track.participant_sid:
            raise SessionFailure(GapReason.TRACK_UNAVAILABLE)
        publication = participant.track_publications.get(track.track_sid)
        if publication is None or publication.source != rtc.TrackSource.SOURCE_MICROPHONE:
            raise SessionFailure(GapReason.TRACK_UNAVAILABLE)
        subscribed = asyncio.Event()

        def on_subscribed(_media: rtc.Track, pub: rtc.RemoteTrackPublication, _p: rtc.Participant):
            if pub.sid == track.track_sid:
                subscribed.set()

        self.room.on("track_subscribed", on_subscribed)
        stream = None
        key = (track.identity, track.participant_sid, track.track_sid)
        try:
            self._subscriptions.add(key)
            publication.set_subscribed(True)
            if publication.track is None:
                async with asyncio.timeout(max(0, permit.deadline - time.monotonic())):
                    await subscribed.wait()
            if publication.track is None or time.monotonic() >= permit.deadline:
                raise SessionFailure(GapReason.TRACK_UNAVAILABLE)
            stream = rtc.AudioStream(
                publication.track, sample_rate=16000, num_channels=1, frame_size_ms=20, capacity=1
            )
            origin_ms: int | None = None
            offset = 0
            last_arrival: float | None = None
            async for event in stream:
                arrival = time.monotonic()
                if last_arrival is not None and arrival - last_arrival > 0.1:
                    raise SessionFailure(GapReason.AUDIO_BUFFER_DROPPED)
                last_arrival = arrival
                if origin_ms is None:
                    origin_ms = int(time.time() * 1000)
                pcm = bytes(event.frame.data)
                if len(pcm) != 640:
                    raise SessionFailure(GapReason.AUDIO_BUFFER_DROPPED)
                yield AudioFrame(pcm, origin_ms + offset, origin_ms + offset + 20)
                offset += 20
        finally:
            self._subscriptions.discard(key)
            try:
                publication.set_subscribed(False)
            finally:
                try:
                    self.room.off("track_subscribed", on_subscribed)
                finally:
                    if stream is not None:
                        await stream.aclose()

    async def aclose(self) -> None:
        self._active_identities.clear()
        self._subscriptions.clear()
        try:
            self.room.off("active_speakers_changed", self._speakers_changed)
        finally:
            await self.room.disconnect()

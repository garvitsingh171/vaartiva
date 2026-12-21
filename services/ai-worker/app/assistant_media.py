"""Visible RTC presence using the installed transport; never subscribe to media."""

from typing import Protocol

from app.assistant_providers import AudioChunk, AudioOutput
from app.transcription_media import LiveKitMedia, LiveKitRoom


class AgentRoom(Protocol):
    name: str
    identity: str
    connected: bool
    human_speaking: bool

    async def audio_output(self) -> AudioOutput: ...
    async def aclose(self) -> None: ...


class AgentMedia(Protocol):
    available: bool

    async def connect(self, url: str, token: str) -> AgentRoom: ...


class AgentPresence:
    def __init__(self, transport: LiveKitRoom):
        self.transport = transport

    @property
    def name(self) -> str:
        return self.transport.room.name

    @property
    def identity(self) -> str:
        return self.transport.room.local_participant.identity

    @property
    def connected(self) -> bool:
        return self.transport.room.isconnected()

    @property
    def human_speaking(self) -> bool:
        # SFU metadata only; never subscribe to a human microphone.
        return any(p.startswith(("r_", "a_", "g_")) for p in self.transport.speaker_identities)

    async def audio_output(self) -> AudioOutput:
        return LiveKitAudioOutput(self)

    async def aclose(self) -> None:
        await self.transport.aclose()


class LiveKitAgentMedia:
    def __init__(self):
        self.transport = LiveKitMedia()

    @property
    def available(self) -> bool:
        return self.transport.available

    async def connect(self, url: str, token: str) -> AgentRoom:
        return AgentPresence(await self.transport.connect(url, token))


class LiveKitAudioOutput:
    """One bounded microphone track. API grants publication per explicit response."""

    def __init__(self, room: AgentPresence):
        from livekit import rtc

        self.room = room.transport.room
        self.source = rtc.AudioSource(24000, 1, queue_size_ms=20)
        self.track = rtc.LocalAudioTrack.create_audio_track("Vaartiva AI", self.source)
        self.sid: str | None = None

    async def publish(self, chunk: AudioChunk) -> None:
        from livekit import rtc

        if self.sid is None:
            publication = await self.room.local_participant.publish_track(
                self.track, rtc.TrackPublishOptions(source=rtc.TrackSource.SOURCE_MICROPHONE)
            )
            self.sid = publication.sid
        await self.source.capture_frame(
            rtc.AudioFrame(
                data=chunk.pcm,
                sample_rate=24000,
                num_channels=1,
                samples_per_channel=len(chunk.pcm) // 2,
            )
        )

    async def finish(self) -> None:
        await self.source.wait_for_playout()

    async def clear(self) -> None:
        try:
            self.source.clear_queue()
            if self.sid is not None:
                await self.room.local_participant.unpublish_track(self.sid)
        finally:
            await self.source.aclose()

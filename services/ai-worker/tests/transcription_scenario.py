"""Deterministic media/provider integration against the real authenticated business API."""

import asyncio
import json
import sys
import time
from collections import Counter
from uuid import UUID, uuid4

import httpx
from test_transcription import Provider as TestProvider
from test_transcription import Stream

from app.transcription import AudioFrame, GapReason, SessionFailure, State, TrackSession
from app.transcription_client import CaptureControl
from app.transcription_deepgram import DeepgramProvider


class Provider(TestProvider):
    provider_id = "deepgram"


class DeepgramWire:
    def __init__(self):
        self.messages = asyncio.Queue(maxsize=8)

    async def send(self, value):
        if isinstance(value, bytes):
            final = {
                "type": "Results",
                "channel_index": [0, 1],
                "is_final": True,
                "start": 0,
                "duration": 0.02,
                "channel": {
                    "alternatives": [
                        {
                            "transcript": "Synthetic नमस्ते English",
                            "confidence": 0.93,
                            "languages": ["hi", "en"],
                        }
                    ]
                },
            }
            for message in [final | {"is_final": False}, final, final]:
                await self.messages.put(json.dumps(message))
        elif json.loads(value)["type"] == "CloseStream":
            await self.messages.put('{"type":"Metadata"}')

    async def recv(self):
        return await self.messages.get()

    async def close(self):
        pass


def phase(name):
    print(json.dumps({"phase": name}), flush=True)


async def command():
    return json.loads(await asyncio.to_thread(sys.stdin.readline))


async def source(count=1, wait=None):
    if wait is not None:
        await wait.wait()
    origin = int(time.time() * 1000) + 1
    for index in range(count):
        yield AudioFrame(bytes(640), origin + index * 20, origin + (index + 1) * 20)


async def scenario(config):
    metrics = Counter()
    async with httpx.AsyncClient(base_url=config["url"], timeout=0.5, trust_env=False) as client:
        control = CaptureControl(
            client, config["serviceKey"], config["grant"], UUID(config["sessionId"])
        )
        tracks = await control.tracks()
        assert sum(t.eligible for t in tracks) == 1
        host = next(t for t in tracks if t.identity == config["hostIdentity"])
        participant = next(t for t in tracks if t.identity == config["participantIdentity"])
        guest = next(t for t in tracks if t.identity not in (host.identity, participant.identity))
        assert not participant.eligible and participant.consent_state == "DENIED"
        try:
            await control.claim(participant, uuid4(), uuid4())
        except SessionFailure:
            pass
        else:
            raise AssertionError("Declined participant obtained processing authority")
        await control.track_gap(participant, GapReason.CONSENT_NOT_GRANTED)
        await control.track_gap(guest, GapReason.CONSENT_NOT_GRANTED)
        initial = await control.claim(host, uuid4(), uuid4())

        async def connect(_url, _key, _timeout):
            return DeepgramWire()

        assert (
            await TrackSession(
                control,
                DeepgramProvider("synthetic-test-key", connector=connect),
                initial,
                metrics=metrics,
            ).run(source())
        ).state == State.STOPPED
        phase("grant_ready")
        await command()
        tracks = await control.tracks()
        participant = next(t for t in tracks if t.identity == participant.identity)
        assert participant.eligible and participant.consent_state == "GRANTED"
        host_permit = await control.claim(host, uuid4(), uuid4())
        participant_permit = await control.claim(participant, uuid4(), uuid4())
        blocked, continue_other = Provider(Stream(blocked=True)), asyncio.Event()
        revoked = TrackSession(control, blocked, host_permit, metrics=metrics)
        continuing = TrackSession(control, Provider(), participant_permit, metrics=metrics)
        host_task = asyncio.create_task(revoked.run(source(2)))
        other_task = asyncio.create_task(continuing.run(source(2, continue_other)))
        await blocked.stream.sending.wait()
        phase("revoke_ready")
        await command()
        try:
            await control.renew(host_permit.lease, None, None, True)
        except SessionFailure as error:
            assert error.reason == GapReason.CONSENT_REVOKED
        else:
            raise AssertionError("Revocation did not fence the real API lease")
        await revoked.stop(GapReason.CONSENT_REVOKED)
        assert (await host_task).reason == GapReason.CONSENT_REVOKED
        assert len(blocked.stream.accepted) == 1 and blocked.stream.closed
        continue_other.set()
        assert (await other_task).state == State.STOPPED
        phase("replace_ready")
        await command()
        tracks = await control.tracks()
        replacement = next(t for t in tracks if t.identity == host.identity)
        assert replacement.track_id != host.track_id and replacement.track_sid != host.track_sid
        permit = await control.claim(replacement, uuid4(), uuid4())
        assert (
            await TrackSession(control, Provider(), permit, metrics=metrics).run(source())
        ).state == State.STOPPED
        prior_participant = participant
        participant = next(t for t in tracks if t.identity == participant.identity)
        assert participant.track_id != prior_participant.track_id
        assert participant.track_sid != prior_participant.track_sid
        try:
            await control.claim(prior_participant, uuid4(), uuid4())
        except SessionFailure:
            pass
        else:
            raise AssertionError("Replaced publication obtained processing authority")
        failed_permit = await control.claim(participant, uuid4(), uuid4())
        failure = await TrackSession(
            control, Provider(Stream(fail_send=True)), failed_permit, metrics=metrics
        ).run(source())
        assert failure.reason == GapReason.STT_PROVIDER_FAILURE
        recovered = await control.claim(participant, uuid4(), uuid4())
        assert (
            await TrackSession(control, Provider(), recovered, metrics=metrics).run(source())
        ).state == State.STOPPED
        ending = await control.claim(participant, uuid4(), uuid4())
        phase("end_ready")
        await command()
        try:
            await control.renew(ending.lease, None, None, False)
        except SessionFailure:
            pass
        else:
            raise AssertionError("Ended meeting still permitted processing")
        assert metrics["active_sessions"] == 0
        phase("done")


if __name__ == "__main__":
    asyncio.run(scenario(json.loads(sys.stdin.readline())))

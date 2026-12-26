import { multiAgentEnabled } from './meeting-agents.service.js';
import { RoomServiceClient, TrackSource } from 'livekit-server-sdk';
import type { PrismaClient } from '../../database/client.js';
import { parseEnvironment } from '../../config/env.js';
import { AppError } from '../../middleware/app-error.js';
import { aiState, withAssistant, type AiAuthority } from './assistant.service.js';

function mediaService() {
  const c = parseEnvironment().livekit;
  if (!c) throw new AppError(503, 'AI_UNAVAILABLE', 'Assistant media unavailable.');
  return new RoomServiceClient(
    (c.internalUrl ?? c.url).replace(/^ws/, 'http'),
    c.apiKey,
    c.apiSecret,
    {
      requestTimeout: 0.1,
      failover: false,
    },
  );
}
export async function voicePermission(
  db: PrismaClient,
  g: AiAuthority,
  owner: string,
  rid: string,
  enable: boolean,
) {
  const s = await aiState(db, g.principal, g.meetingId, g.sessionId);
  if (s.generation !== g.generation || s.dispatchId !== g.dispatchId || !s.identity) return false;
  const controlled = await withAssistant(
    db,
    g.principal,
    g.meetingId,
    async (tx) =>
      (
        await tx.$queryRaw<
          { allowed: boolean }[]
        >`SELECT vaartiva_ai_voice_control(${g.sessionId}::uuid,${rid}::uuid,${g.generation}::integer,${g.dispatchId}::uuid,${owner}::uuid) AS allowed`
      )[0]?.allowed === true,
  );
  if (!controlled) return false;
  const [provenance] = await withAssistant(
    db,
    g.principal,
    g.meetingId,
    (tx) =>
      tx.$queryRaw<
        { instance: string | null }[]
      >`SELECT vaartiva_public_request_agent(${g.sessionId}::uuid,${rid}::uuid) AS instance`,
  );
  const rtc = mediaService();
  let published = false;
  const permitted = async () => {
    if (provenance?.instance && !multiAgentEnabled()) return false;
    const participants = await rtc.listParticipants(s.roomName);
    const identities = participants.map((p) => p.identity);
    published = participants.some(
      (p) =>
        p.identity === s.identity &&
        p.tracks.some((track) => track.source === TrackSource.MICROPHONE && !track.muted),
    );
    return withAssistant(
      db,
      g.principal,
      g.meetingId,
      async (tx) =>
        (
          await tx.$queryRaw<
            { allowed: boolean }[]
          >`SELECT vaartiva_ai_voice_audience(${g.sessionId}::uuid,${rid}::uuid,${g.generation}::integer,${g.dispatchId}::uuid,${owner}::uuid,${identities}::text[]) AS allowed`
        )[0]?.allowed === true,
    );
  };
  const allowed = enable && (await permitted());
  await rtc.updateParticipant(s.roomName, s.identity, {
    permission: {
      canPublish: allowed,
      canPublishSources: allowed ? [TrackSource.MICROPHONE] : [],
      canSubscribe: false,
      canPublishData: false,
      canUpdateMetadata: false,
      hidden: false,
      recorder: false,
    },
  });
  // A policy/consent change during the RTC call cannot issue a new permit.
  if (allowed && !(await permitted())) {
    await rtc.updateParticipant(s.roomName, s.identity, { permission: { canPublish: false } });
    return false;
  }
  if (allowed) {
    if (published) {
      await withAssistant(
        db,
        g.principal,
        g.meetingId,
        (tx) =>
          tx.$queryRaw`SELECT vaartiva_ai_voice_started(${g.sessionId}::uuid,${rid}::uuid,${g.generation}::integer,${g.dispatchId}::uuid,${owner}::uuid)`,
      );
    }
  }
  return allowed;
}
export async function removeAssistantMedia(room: string, identity: string) {
  const rtc = mediaService();
  const participants = await rtc.listParticipants(room);
  if (participants.some((p) => p.identity === identity))
    await rtc.removeParticipant(room, identity);
}

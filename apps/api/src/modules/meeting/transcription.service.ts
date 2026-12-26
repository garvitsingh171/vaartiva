import {
  RoomServiceClient,
  TrackSource,
  TrackType,
  type ParticipantInfo,
} from 'livekit-server-sdk';
import type { PrismaClient } from '../../database/client.js';
import type { AuthPrincipal } from '../../auth/require-auth.js';
import { parseEnvironment } from '../../config/env.js';
import { AppError } from '../../middleware/app-error.js';
import { withKnowledge } from '../knowledge/knowledge.service.js';

export interface AudioPublication {
  identity: string;
  participantSid: string;
  trackSid: string;
  kind: 'AUDIO';
  source: 'MICROPHONE';
  muted: boolean;
  connectionId: string;
  connectionRevision: string;
}
export interface AttributedTrack {
  id: string;
  identity: string;
  participantSid: string;
  trackSid: string;
  muted: boolean;
}
export interface TrackGate {
  eligible: boolean;
  consentRevision: string;
  consentState: string;
  policyVersion: string | null;
  providerId: string | null;
  sessionId: string;
  meetingId: string;
  workspaceId: string;
  occurrenceId: string | null;
  identity: string;
  participantSid: string;
  trackSid: string;
  trackId: string;
}

/** This function accepts SDK snapshots, never an HTTP request's publications. */
export function microphonePublications(participants: ParticipantInfo[]): AudioPublication[] {
  const publications: AudioPublication[] = [];
  if (participants.length > 12)
    throw new AppError(409, 'TRANSCRIPTION_CAPACITY', 'Room capacity exceeded.');
  for (const participant of participants) {
    if (
      !/^[rag]_[0-9a-f-]{36}$/i.test(participant.identity) ||
      participant.metadata.length > 1024 ||
      participant.permission?.canUpdateMetadata
    )
      continue;
    let metadata: unknown;
    try {
      metadata = JSON.parse(participant.metadata);
    } catch {
      continue;
    }
    if (typeof metadata !== 'object' || !metadata || Array.isArray(metadata)) continue;
    const connectionId = Reflect.get(metadata, 'vaartivaConnectionId');
    const connectionRevision = Reflect.get(metadata, 'vaartivaConnectionRevision');
    if (
      typeof connectionId !== 'string' ||
      !/^[0-9a-f-]{36}$/i.test(connectionId) ||
      typeof connectionRevision !== 'string' ||
      !/^[1-9]\d{0,18}$/.test(connectionRevision)
    )
      continue;
    for (const track of participant.tracks) {
      if (track.type !== TrackType.AUDIO || track.source !== TrackSource.MICROPHONE) continue;
      publications.push({
        identity: participant.identity,
        participantSid: participant.sid,
        trackSid: track.sid,
        kind: 'AUDIO',
        source: 'MICROPHONE',
        muted: track.muted,
        connectionId,
        connectionRevision,
      });
    }
  }
  if (publications.length > 24)
    throw new AppError(409, 'TRANSCRIPTION_CAPACITY', 'Track capacity exceeded.');
  return publications;
}

export async function reconcileAudioTracks(
  db: PrismaClient,
  principal: AuthPrincipal,
  workspaceId: string,
  sessionId: string,
  listParticipants?: (room: string) => Promise<ParticipantInfo[]>,
): Promise<AttributedTrack[]> {
  const scope = await withKnowledge(db, principal, workspaceId, async (tx) => {
    const [row] = await tx.$queryRaw<{ snapshot: { roomName: string; observation: string } }[]>`
      SELECT vaartiva_begin_audio_snapshot(${sessionId}::uuid) AS snapshot`;
    return row!.snapshot;
  });
  if (!listParticipants) {
    const config = parseEnvironment().livekit;
    if (!config) throw new AppError(503, 'MEDIA_UNAVAILABLE', 'Media service is unavailable.');
    const service = new RoomServiceClient(
      (config.internalUrl ?? config.url).replace(/^ws/, 'http'),
      config.apiKey,
      config.apiSecret,
      { requestTimeout: 2, failover: false },
    );
    listParticipants = (room) => service.listParticipants(room);
  }
  let publications: AudioPublication[];
  try {
    publications = microphonePublications(await listParticipants(scope.roomName));
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(503, 'MEDIA_UNAVAILABLE', 'Track verification failed.');
  }
  return withKnowledge(db, principal, workspaceId, async (tx) => {
    const [row] = await tx.$queryRaw<{ tracks: AttributedTrack[] }[]>`
      SELECT vaartiva_commit_audio_snapshot(${sessionId}::uuid,${BigInt(scope.observation)},${JSON.stringify(publications)}::jsonb) AS tracks`;
    return row!.tracks;
  });
}

export function audioTrackGate(
  db: PrismaClient,
  principal: AuthPrincipal,
  workspaceId: string,
  trackId: string,
) {
  return withKnowledge(db, principal, workspaceId, async (tx) => {
    const [row] = await tx.$queryRaw<
      { gate: TrackGate }[]
    >`SELECT vaartiva_audio_track_gate(${trackId}::uuid) AS gate`;
    if (row!.gate.workspaceId !== workspaceId)
      throw new AppError(404, 'NOT_FOUND', 'Track unavailable.');
    return row!.gate;
  });
}

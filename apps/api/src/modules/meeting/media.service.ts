import { sessionOverview } from './session-overview.js';
import { AccessToken, RoomServiceClient, TrackSource } from 'livekit-server-sdk';
import type { PrismaClient } from '../../database/client.js';
import type { AuthPrincipal } from '../../auth/require-auth.js';
import type { GuestPrincipal } from '../guest/guest.session.js';
import { withAuthorizationContext } from '../../database/authorization-context.js';
import { parseEnvironment } from '../../config/env.js';
import { AppError } from '../../middleware/app-error.js';
import { publishAgendaEvent } from './agenda.events.js';
import { recordAccessChange } from '../access/audit.js';
import type { Prisma } from '../../database/generated/prisma/client.js';
import type { CollaborationGrant } from './collaboration-grant.js';
import { authorizeDocumentGrant } from './agenda.service.js';

type MediaState = {
  session_id: string;
  room_name: string;
  workspace_id: string;
  identity: string;
  meeting_role: string;
  admission_expiry: Date | null;
};
type ConnectionState = {
  result: 'OWNED' | 'CONFLICT';
  revision: bigint;
  room_name: string;
  identity: string;
};
const unavailable = () => new AppError(404, 'NOT_FOUND', 'Active media access is unavailable.');
const connectionContext = (principal: AuthPrincipal | GuestPrincipal, meetingId: string) =>
  principal.kind === 'guest'
    ? { kind: 'guest' as const, principal }
    : { kind: 'registered' as const, principal, meetingId };

export async function currentMediaSession(
  database: PrismaClient,
  principal: AuthPrincipal | GuestPrincipal,
  meetingId: string,
) {
  return withAuthorizationContext(database, connectionContext(principal, meetingId), async (tx) => {
    const [active] = await tx.$queryRaw<
      { session_id: string }[]
    >`SELECT session_id FROM vaartiva_media_credential_state(${meetingId}::uuid)`;
    if (!active) throw unavailable();
    return { sessionId: active.session_id };
  });
}

export async function heartbeatMediaConnection(
  database: PrismaClient,
  principal: AuthPrincipal | GuestPrincipal,
  meetingId: string,
  connectionId: string,
  synchronize = false,
) {
  const context = connectionContext(principal, meetingId);
  const state = await withAuthorizationContext(database, context, async (tx) => {
    const [eligible] = await tx.$queryRaw<
      Pick<MediaState, 'room_name' | 'session_id'>[]
    >`SELECT room_name,session_id FROM vaartiva_media_credential_state(${meetingId}::uuid)`;
    if (!eligible) throw unavailable();
    const rows = await tx.$queryRaw<{ owned: boolean }[]>`
      SELECT vaartiva_heartbeat_meeting_connection(${meetingId}::uuid,${connectionId}::uuid) AS owned`;
    if (!rows[0]?.owned)
      throw new AppError(409, 'OBSOLETE_CONNECTION', 'This meeting moved to another connection.');
    return eligible;
  });
  // Keep SFU I/O outside the transaction. Clients never supply timestamps or room names.
  let created: Date | null = null;
  if (synchronize) {
    const config = parseEnvironment().livekit;
    if (!config) return { owned: true };
    try {
      const rooms = await new RoomServiceClient(
        (config.internalUrl ?? config.url).replace(/^ws/, 'http'),
        config.apiKey,
        config.apiSecret,
        { requestTimeout: 3 },
      ).listRooms([state.room_name]);
      const room = rooms.find((item) => item.name === state.room_name);
      if (!room?.creationTime) return { owned: true };
      created = new Date(Number(room.creationTimeMs || room.creationTime * 1000n));
    } catch {
      // The lease remains valid and the client retries synchronization on its next renewal.
      return { owned: true };
    }
  }
  return withAuthorizationContext(database, context, async (tx) => {
    const [clock] = await tx.$queryRaw<{ origin: Date | null; now: Date }[]>`
      SELECT vaartiva_observe_call(${meetingId}::uuid,${state.session_id}::uuid,${connectionId}::uuid,${created}::timestamptz) AS origin, clock_timestamp() AS now`;
    return {
      owned: true,
      ...(clock?.origin && {
        startedAt: clock.origin.toISOString(),
        serverTime: clock.now.toISOString(),
      }),
    };
  });
}

export async function releaseMediaConnection(
  database: PrismaClient,
  principal: AuthPrincipal | GuestPrincipal,
  meetingId: string,
  connectionId: string,
) {
  return withAuthorizationContext(database, connectionContext(principal, meetingId), async (tx) => {
    await tx.$queryRaw`SELECT vaartiva_release_meeting_connection(${meetingId}::uuid,${connectionId}::uuid)`;
    return { released: true };
  });
}

export async function confirmMediaHandoff(
  database: PrismaClient,
  principal: AuthPrincipal | GuestPrincipal,
  meetingId: string,
  connectionId: string,
  expectedRevision: bigint,
) {
  const config = parseEnvironment().livekit;
  if (!config) throw new AppError(503, 'MEDIA_UNAVAILABLE', 'Media service is not configured.');
  let state: { result: string; room_name: string; identity: string };
  try {
    state = await withAuthorizationContext(
      database,
      connectionContext(principal, meetingId),
      async (tx) => {
        const rows = await tx.$queryRaw<{ result: string; room_name: string; identity: string }[]>`
        SELECT * FROM vaartiva_begin_meeting_handoff(${meetingId}::uuid,${connectionId}::uuid,${expectedRevision})`;
        return rows[0]!;
      },
    );
  } catch (cause) {
    const code =
      typeof cause === 'object' &&
      cause !== null &&
      'meta' in cause &&
      typeof cause.meta === 'object' &&
      cause.meta !== null &&
      'code' in cause.meta
        ? cause.meta.code
        : undefined;
    if (code === '23505')
      throw new AppError(409, 'HANDOFF_CONFLICT', 'Meeting connection changed. Retry joining.');
    if (code === '42501') throw unavailable();
    throw cause;
  }
  if (state.result === 'TRANSFERRING') {
    try {
      const service = new RoomServiceClient(
        (config.internalUrl ?? config.url).replace(/^ws/, 'http'),
        config.apiKey,
        config.apiSecret,
      );
      const present = await service.listParticipants(state.room_name);
      if (present.some((participant) => participant.identity === state.identity))
        await service.removeParticipant(state.room_name, state.identity);
    } catch {
      await withAuthorizationContext(
        database,
        connectionContext(principal, meetingId),
        async (tx) => {
          await tx.$queryRaw`SELECT vaartiva_abort_meeting_handoff(${meetingId}::uuid,${connectionId}::uuid)`;
        },
      );
      throw new AppError(
        503,
        'HANDOFF_UNAVAILABLE',
        'Could not transfer the media connection. Retry.',
      );
    }
    try {
      await withAuthorizationContext(
        database,
        connectionContext(principal, meetingId),
        async (tx) => {
          await tx.$queryRaw`SELECT vaartiva_finish_meeting_handoff(${meetingId}::uuid,${connectionId}::uuid)`;
          const rows = await tx.$queryRaw<
            MediaState[]
          >`SELECT * FROM vaartiva_media_credential_state(${meetingId}::uuid)`;
          if (!rows[0]) throw unavailable();
          await recordAccessChange(tx, {
            workspaceId: rows[0].workspace_id,
            meetingId,
            ...(principal.kind === 'guest'
              ? { actorGuestId: principal.guestId }
              : { actorUserId: principal.userId }),
            action: 'media.connection.transferred',
            targetType: 'meeting_media_session',
            targetId: rows[0].session_id,
          });
        },
      );
    } catch {
      throw new AppError(
        503,
        'HANDOFF_UNAVAILABLE',
        'Transfer needs recovery. Retry joining shortly.',
      );
    }
  }
  return { transferred: true };
}

export async function startMediaSession(
  database: PrismaClient,
  principal: AuthPrincipal,
  meetingId: string,
  expectedOccurrenceId?: string,
) {
  return withAuthorizationContext(
    database,
    { kind: 'registered', principal, meetingId },
    async (tx) => {
      const authority = await tx.$queryRaw<
        { allowed: boolean }[]
      >`SELECT vaartiva_can_manage_meeting(${meetingId}::uuid) AS allowed`;
      if (!authority[0]?.allowed) throw unavailable();
      const rows = await tx.$queryRaw<
        { vaartiva_start_media_session: string }[]
      >`SELECT vaartiva_start_media_session(${meetingId}::uuid)`;
      const sessionId = rows[0]?.vaartiva_start_media_session;
      if (!sessionId) throw unavailable();
      if (
        expectedOccurrenceId &&
        (await sessionOverview(tx, meetingId, sessionId))?.occurrenceId !== expectedOccurrenceId
      )
        throw new AppError(
          409,
          'CONFLICT',
          'This occurrence cannot be started now. Refresh the schedule.',
        );
      await recordAccessChange(tx, {
        workspaceId: (
          await tx.$queryRaw<
            { workspace_id: string }[]
          >`SELECT workspace_id FROM meetings WHERE id=${meetingId}::uuid`
        )[0]!.workspace_id,
        meetingId,
        actorUserId: principal.userId,
        action: 'media.session.started',
        targetType: 'meeting_media_session',
        targetId: sessionId,
      });
      return { sessionId, meetingId, status: 'IN_PROGRESS' as const };
    },
  );
}

/** Called by the daemon while completion writes are fenced, with fresh API authorization. */
export async function commitMediaSessionEnd(database: PrismaClient, grant: CollaborationGrant) {
  if (grant.kind !== 'registered' || grant.readOnly) throw unavailable();
  const principal: AuthPrincipal = {
    kind: 'registered',
    userId: grant.userId,
    sessionId: grant.sessionId,
  };
  return authorizeDocumentGrant(database, grant, 'document.version.restore', async (tx) => {
    const active = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM vaartiva_active_occurrences(${grant.meetingId}::uuid)`;
    if ((active[0]?.id ?? null) !== grant.occurrenceId) throw unavailable();
    return endMediaSessionState(tx, principal, grant.meetingId);
  });
}

async function endMediaSessionState(
  tx: Prisma.TransactionClient,
  principal: AuthPrincipal,
  meetingId: string,
  expectedSessionId?: string,
) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'meeting-end:' + meetingId.toLowerCase()},0)) IS NULL AS locked`;
  const authority = await tx.$queryRaw<
    { allowed: boolean }[]
  >`SELECT vaartiva_can_manage_meeting(${meetingId}::uuid) AS allowed`;
  if (!authority[0]?.allowed) throw unavailable();
  const target = await sessionOverview(tx, meetingId, expectedSessionId);
  if (!target) throw unavailable();
  if (target.endedAt)
    return {
      sessionId: target.id,
      meetingId,
      status: 'ENDED' as const,
      roomName: undefined,
      occurrenceId: target.occurrenceId,
      alreadyEnded: true,
    };
  const media = await tx.$queryRaw<
    MediaState[]
  >`SELECT * FROM vaartiva_media_credential_state(${meetingId}::uuid)`;
  const scope = await tx.$queryRaw<
    { occurrence_id: string | null }[]
  >`SELECT id AS occurrence_id FROM vaartiva_active_occurrences(${meetingId}::uuid)`;
  if (media[0]?.session_id !== target.id) throw unavailable();
  const notes = await tx.collaborativeDocument.findMany({
    where: {
      meetingId,
      occurrenceId: scope[0]?.occurrence_id ?? null,
      documentType: 'MEETING_NOTES',
    },
    select: { id: true, generation: true },
  });
  for (const document of notes) {
    const key = `collaborative-state:${document.id}`;
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key},0)) IS NULL AS locked`;
    const { checkpointState } = await import('./notes-history.service.js');
    const fresh = await tx.collaborativeDocument.findUniqueOrThrow({
      where: { id: document.id },
      select: { generation: true },
    });
    await checkpointState(
      tx,
      document.id,
      fresh.generation,
      'MEETING_END',
      principal.userId,
      null,
      true,
    );
  }
  const rows = await tx.$queryRaw<
    { vaartiva_end_media_session: string }[]
  >`SELECT vaartiva_end_media_session(${meetingId}::uuid)`;
  const sessionId = rows[0]?.vaartiva_end_media_session;
  if (!sessionId) throw unavailable();
  await recordAccessChange(tx, {
    workspaceId: (
      await tx.$queryRaw<
        { workspace_id: string }[]
      >`SELECT workspace_id FROM meetings WHERE id=${meetingId}::uuid`
    )[0]!.workspace_id,
    meetingId,
    actorUserId: principal.userId,
    action: 'media.session.ended',
    targetType: 'meeting_media_session',
    targetId: sessionId,
  });
  return {
    sessionId,
    meetingId,
    status: 'ENDED' as const,
    alreadyEnded: false,
    roomName: media[0]?.room_name,
    occurrenceId: scope[0]?.occurrence_id ?? null,
  };
}

export async function endMediaSession(
  database: PrismaClient,
  principal: AuthPrincipal,
  meetingId: string,
  expectedSessionId?: string,
) {
  let notesCheckpoint: 'NONE' | 'FLUSHED' | 'DURABLE_ONLY' = 'NONE';
  let result: Awaited<ReturnType<typeof commitMediaSessionEnd>> | undefined;
  const notesScope = await withAuthorizationContext(
    database,
    { kind: 'registered', principal, meetingId },
    async (tx) => {
      const authority = await tx.$queryRaw<
        { allowed: boolean }[]
      >`SELECT vaartiva_can_manage_meeting(${meetingId}::uuid) AS allowed`;
      if (!authority[0]?.allowed) throw unavailable();
      const media = await tx.$queryRaw<
        MediaState[]
      >`SELECT * FROM vaartiva_media_credential_state(${meetingId}::uuid)`;
      if (!media.length || (expectedSessionId && media[0]?.session_id !== expectedSessionId)) {
        const session = await sessionOverview(tx, meetingId, expectedSessionId);
        if (!session?.endedAt) throw unavailable();
        return {
          document: null,
          meetingId,
          occurrenceId: session.occurrenceId,
          sessionId: session.id,
        };
      }
      const occurrences = await tx.$queryRaw<
        { id: string }[]
      >`SELECT id FROM vaartiva_active_occurrences(${meetingId}::uuid)`;
      const occurrenceId = occurrences[0]?.id ?? null;
      const document = await tx.collaborativeDocument.findFirst({
        where: { meetingId, occurrenceId, documentType: 'MEETING_NOTES' },
        select: { id: true },
      });
      return { document, meetingId, occurrenceId, sessionId: media[0]!.session_id };
    },
  );
  if (notesScope?.document) {
    notesCheckpoint = 'DURABLE_ONLY';
    if (parseEnvironment().collaborationControlUrl) {
      try {
        const { notesCommand } = await import('./notes-history.service.js');
        result = (await notesCommand(
          database,
          principal,
          { meetingId, occurrenceId: notesScope.occurrenceId },
          {
            type: 'complete',
          },
        )) as Awaited<ReturnType<typeof commitMediaSessionEnd>>;
        notesCheckpoint = 'FLUSHED';
      } catch {
        // Ending media must remain available during a collaboration outage. The lifecycle
        // transaction still checkpoints durable state and reports the reduced guarantee.
        console.warn(JSON.stringify({ event: 'notes.completion.flush_failed', meetingId }));
      }
    }
  }
  result ??= await withAuthorizationContext(
    database,
    { kind: 'registered', principal, meetingId },
    (tx) =>
      endMediaSessionState(tx, principal, meetingId, expectedSessionId ?? notesScope?.sessionId),
  );
  if (result.alreadyEnded)
    return { sessionId: result.sessionId, meetingId, status: result.status, alreadyEnded: true };
  publishAgendaEvent({
    type: 'meeting.scope.ended',
    meetingId,
    occurrenceId: result.occurrenceId,
    revision: 0,
  });
  const config = parseEnvironment().livekit;
  if (config && result.roomName) {
    try {
      await new RoomServiceClient(
        (config.internalUrl ?? config.url).replace(/^ws/, 'http'),
        config.apiKey,
        config.apiSecret,
      ).deleteRoom(result.roomName);
    } catch {
      /* The durable meeting state still blocks fresh application tokens. */
    }
  }
  return { sessionId: result.sessionId, meetingId, status: result.status, notesCheckpoint };
}

export async function issueMediaToken(
  database: PrismaClient,
  principal: AuthPrincipal | GuestPrincipal,
  meetingId: string,
  connectionId: string,
) {
  const context = connectionContext(principal, meetingId);
  return withAuthorizationContext(database, context, async (tx) => {
    await tx.$queryRaw`SELECT vaartiva_lock_media_meeting(${meetingId}::uuid)`;
    const rows = await tx.$queryRaw<
      MediaState[]
    >`SELECT * FROM vaartiva_media_credential_state(${meetingId}::uuid)`;
    const state = rows[0];
    if (!state) throw unavailable();
    const config = parseEnvironment().livekit;
    if (!config) throw new AppError(503, 'MEDIA_UNAVAILABLE', 'Media service is not configured.');
    const connections = await tx.$queryRaw<ConnectionState[]>`
      SELECT * FROM vaartiva_claim_meeting_connection(${meetingId}::uuid,${connectionId}::uuid)`;
    if (connections[0]?.result !== 'OWNED') {
      await recordAccessChange(tx, {
        workspaceId: state.workspace_id,
        meetingId,
        ...(principal.kind === 'guest'
          ? { actorGuestId: principal.guestId }
          : { actorUserId: principal.userId }),
        action: 'media.connection.conflict',
        targetType: 'meeting_media_session',
        targetId: state.session_id,
      });
      return { handoffRequired: true as const, revision: connections[0]!.revision.toString() };
    }
    const ttl = Math.min(
      config.tokenTtlSeconds,
      state.admission_expiry
        ? Math.floor((state.admission_expiry.getTime() - Date.now()) / 1000)
        : config.tokenTtlSeconds,
    );
    if (ttl < 1) throw unavailable();
    const displayName =
      principal.kind === 'guest'
        ? principal.displayName
        : (
            await tx.user.findUnique({
              where: { id: principal.userId },
              select: { displayName: true },
            })
          )?.displayName;
    const access = new AccessToken(config.apiKey, config.apiSecret, {
      identity: state.identity,
      metadata: JSON.stringify({
        vaartivaConnectionId: connectionId,
        vaartivaConnectionRevision: connections[0].revision.toString(),
      }),
      ...(displayName ? { name: displayName } : {}),
      ttl,
    });
    access.addGrant({
      roomJoin: true,
      room: state.room_name,
      canSubscribe: true,
      canPublish: true,
      canPublishData: false,
      canUpdateOwnMetadata: false,
      canPublishSources: [
        TrackSource.MICROPHONE,
        TrackSource.CAMERA,
        TrackSource.SCREEN_SHARE,
        TrackSource.SCREEN_SHARE_AUDIO,
      ],
    });
    let token: string;
    try {
      token = await access.toJwt();
    } catch {
      throw new AppError(503, 'MEDIA_UNAVAILABLE', 'Media credentials are unavailable.');
    }
    await recordAccessChange(tx, {
      workspaceId: state.workspace_id,
      meetingId,
      ...(principal.kind === 'guest'
        ? { actorGuestId: principal.guestId }
        : { actorUserId: principal.userId }),
      action: 'media.token.issued',
      targetType: 'meeting_media_session',
      targetId: state.session_id,
    });
    const session = await sessionOverview(tx, meetingId, state.session_id);
    if (!session || session.endedAt) throw unavailable();
    return {
      session,
      media: {
        serverUrl: config.url,
        token,
        expiresAt: new Date(Date.now() + ttl * 1000).toISOString(),
      },
      participant: {
        identity: state.identity,
        role: state.meeting_role,
        permissions: {
          canSubscribe: true,
          canPublishMicrophone: true,
          canPublishCamera: true,
          canShareScreen: true,
        },
      },
    };
  });
}

import { AccessToken, RoomServiceClient, TrackSource } from 'livekit-server-sdk';
import type { PrismaClient } from '../../database/client.js';
import type { AuthPrincipal } from '../../auth/require-auth.js';
import type { GuestPrincipal } from '../guest/guest.session.js';
import { withAuthorizationContext } from '../../database/authorization-context.js';
import { parseEnvironment } from '../../config/env.js';
import { AppError } from '../../middleware/app-error.js';
import { recordAccessChange } from '../access/audit.js';

type MediaState = {
  session_id: string;
  room_name: string;
  workspace_id: string;
  identity: string;
  meeting_role: string;
  admission_expiry: Date | null;
};
const unavailable = () => new AppError(404, 'NOT_FOUND', 'Active media access is unavailable.');

export async function startMediaSession(
  database: PrismaClient,
  principal: AuthPrincipal,
  meetingId: string,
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

export async function endMediaSession(
  database: PrismaClient,
  principal: AuthPrincipal,
  meetingId: string,
) {
  const result = await withAuthorizationContext(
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
      return { sessionId, meetingId, status: 'ENDED' as const, roomName: media[0]?.room_name };
    },
  );
  const config = parseEnvironment().livekit;
  if (config && result.roomName) {
    try {
      await new RoomServiceClient(
        config.url.replace(/^ws/, 'http'),
        config.apiKey,
        config.apiSecret,
      ).deleteRoom(result.roomName);
    } catch {
      /* The durable meeting state still blocks fresh application tokens. */
    }
  }
  return { sessionId: result.sessionId, meetingId, status: result.status };
}

export async function issueMediaToken(
  database: PrismaClient,
  principal: AuthPrincipal | GuestPrincipal,
  meetingId: string,
) {
  const context =
    principal.kind === 'guest'
      ? { kind: 'guest' as const, principal }
      : { kind: 'registered' as const, principal, meetingId };
  return withAuthorizationContext(database, context, async (tx) => {
    await tx.$queryRaw`SELECT vaartiva_lock_media_meeting(${meetingId}::uuid)`;
    const rows = await tx.$queryRaw<
      MediaState[]
    >`SELECT * FROM vaartiva_media_credential_state(${meetingId}::uuid)`;
    const state = rows[0];
    if (!state) throw unavailable();
    const config = parseEnvironment().livekit;
    if (!config) throw new AppError(503, 'MEDIA_UNAVAILABLE', 'Media service is not configured.');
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
      ...(displayName ? { name: displayName } : {}),
      ttl,
    });
    access.addGrant({
      roomJoin: true,
      room: state.room_name,
      canSubscribe: true,
      canPublish: true,
      canPublishData: false,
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
    return {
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

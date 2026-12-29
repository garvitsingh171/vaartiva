import type { PrismaClient } from '../../database/client.js';
import type { AuthPrincipal } from '../../auth/require-auth.js';
import type { GuestPrincipal } from '../guest/guest.session.js';
import { withAuthorizationContext } from '../../database/authorization-context.js';
import { AppError } from '../../middleware/app-error.js';
import {
  reactionTopic,
  type MeetingReaction,
  type ReactionInput,
} from '@vaartiva/contracts/reactions';
import { RoomServiceClient, DataPacket_Kind } from 'livekit-server-sdk';
import { parseEnvironment } from '../../config/env.js';
import { changeGuestAdmission } from '../guest/guest.service.js';
import { revokeAdmission } from './admission.service.js';

type Principal = AuthPrincipal | GuestPrincipal;
type Hand = { identity: string; raised_at: Date; hand_order: bigint; revision: bigint };
type Message = {
  id: string;
  author_identity: string;
  body: string;
  sequence: bigint;
  created_at: Date;
};

const context = (principal: Principal, meetingId: string) =>
  principal.kind === 'guest'
    ? { kind: 'guest' as const, principal }
    : { kind: 'registered' as const, principal, meetingId };
const inaccessible = () => new AppError(404, 'NOT_FOUND', 'Active meeting unavailable.');
async function guarded<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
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
    if (code === '42501') throw inaccessible();
    if (code === '23505')
      throw new AppError(409, 'CONFLICT', 'Request identifier was already used.');
    throw cause;
  }
}
const message = (row: Message) => ({
  id: row.id,
  authorIdentity: row.author_identity,
  body: row.body,
  sequence: row.sequence.toString(),
  createdAt: row.created_at.toISOString(),
});

export async function listHands(database: PrismaClient, principal: Principal, meetingId: string) {
  return guarded(() =>
    withAuthorizationContext(database, context(principal, meetingId), async (tx) => {
      const authorized = await tx.$queryRaw<{ session_id: string }[]>`
      SELECT session_id FROM vaartiva_media_credential_state(${meetingId}::uuid)`;
      if (!authorized.length) throw inaccessible();
      const rows = await tx.$queryRaw<Hand[]>`
      SELECT * FROM vaartiva_meeting_hands(${meetingId}::uuid)`;
      return rows.map((row) => ({
        identity: row.identity,
        raisedAt: row.raised_at.toISOString(),
        order: row.hand_order.toString(),
        revision: row.revision.toString(),
      }));
    }),
  );
}

export async function listEngagementParticipants(
  database: PrismaClient,
  principal: Principal,
  meetingId: string,
) {
  return guarded(() =>
    withAuthorizationContext(database, context(principal, meetingId), async (tx) => {
      const authorized = await tx.$queryRaw<{ session_id: string }[]>`
      SELECT session_id FROM vaartiva_media_credential_state(${meetingId}::uuid)`;
      if (!authorized.length) throw inaccessible();
      const rows = await tx.$queryRaw<
        { identity: string; display_name: string; meeting_role: string }[]
      >`
      SELECT * FROM vaartiva_meeting_engagement_participants(${meetingId}::uuid)`;
      return rows.map((row) => ({
        identity: row.identity,
        name: row.display_name,
        role: row.meeting_role,
      }));
    }),
  );
}

export async function setHand(
  database: PrismaClient,
  principal: Principal,
  meetingId: string,
  raised: boolean,
  target: string | null,
  connectionId: string,
) {
  return guarded(() =>
    withAuthorizationContext(database, context(principal, meetingId), async (tx) => {
      const owner = await tx.$queryRaw<{ owned: boolean }[]>`
      SELECT vaartiva_meeting_connection_owned(${meetingId}::uuid,${connectionId}::uuid) AS owned`;
      if (!owner[0]?.owned)
        throw new AppError(409, 'OBSOLETE_CONNECTION', 'This meeting moved to another connection.');
      const rows = await tx.$queryRaw<{ vaartiva_set_meeting_hand: bigint }[]>`
      SELECT vaartiva_set_meeting_hand(${meetingId}::uuid,${target},${raised})`;
      return { revision: rows[0]!.vaartiva_set_meeting_hand.toString() };
    }),
  );
}

export async function listChat(
  database: PrismaClient,
  principal: Principal,
  meetingId: string,
  before: bigint | null,
  after: bigint | null,
) {
  return guarded(() =>
    withAuthorizationContext(database, context(principal, meetingId), async (tx) => {
      const authorized = await tx.$queryRaw<{ session_id: string }[]>`
      SELECT session_id FROM vaartiva_media_credential_state(${meetingId}::uuid)`;
      if (!authorized.length) throw inaccessible();
      const rows = await tx.$queryRaw<Message[]>`
      SELECT * FROM vaartiva_meeting_chat(${meetingId}::uuid,${before},${after},50)`;
      return rows.map(message);
    }),
  );
}

export async function sendChat(
  database: PrismaClient,
  principal: Principal,
  meetingId: string,
  requestId: string,
  body: string,
  connectionId: string,
) {
  return guarded(() =>
    withAuthorizationContext(database, context(principal, meetingId), async (tx) => {
      const owner = await tx.$queryRaw<{ owned: boolean }[]>`
      SELECT vaartiva_meeting_connection_owned(${meetingId}::uuid,${connectionId}::uuid) AS owned`;
      if (!owner[0]?.owned)
        throw new AppError(409, 'OBSOLETE_CONNECTION', 'This meeting moved to another connection.');
      const rows = await tx.$queryRaw<Message[]>`
      SELECT * FROM vaartiva_send_meeting_chat(${meetingId}::uuid,${requestId}::uuid,${body})`;
      return message(rows[0]!);
    }),
  );
}

export async function removeEngagementParticipant(
  database: PrismaClient,
  principal: AuthPrincipal,
  meetingId: string,
  target: string,
  connectionId: string,
) {
  if (!/^(?:a_|g_)[0-9a-f-]{36}$/i.test(target))
    throw new AppError(400, 'BAD_REQUEST', 'Only admitted participants can be removed here.');
  const config = parseEnvironment().livekit;
  if (!config) throw new AppError(503, 'MEDIA_UNAVAILABLE', 'Media service is not configured.');
  const roomName = await withAuthorizationContext(
    database,
    { kind: 'registered', principal, meetingId },
    async (tx) => {
      const rows = await tx.$queryRaw<{ room_name: string; allowed: boolean; owned: boolean }[]>`
      SELECT state.room_name,vaartiva_can_manage_meeting(${meetingId}::uuid) AS allowed,
        vaartiva_meeting_connection_owned(${meetingId}::uuid,${connectionId}::uuid) AS owned
      FROM vaartiva_media_credential_state(${meetingId}::uuid) state`;
      if (!rows[0]?.allowed) throw inaccessible();
      if (!rows[0].owned)
        throw new AppError(409, 'OBSOLETE_CONNECTION', 'This meeting moved to another connection.');
      return rows[0].room_name;
    },
  );
  const targetId = target.slice(2);
  if (target.startsWith('g_'))
    await changeGuestAdmission(database, meetingId, principal, targetId, 'revoke');
  else await revokeAdmission(database, principal, meetingId, targetId);
  try {
    const room = new RoomServiceClient(
      (config.internalUrl ?? config.url).replace(/^ws/, 'http'),
      config.apiKey,
      config.apiSecret,
    );
    const present = await room.listParticipants(roomName);
    if (present.some((participant) => participant.identity === target))
      await room.removeParticipant(roomName, target);
  } catch {
    throw new AppError(
      503,
      'MEDIA_REMOVAL_PENDING',
      'Access was revoked; media removal needs a retry.',
    );
  }
  return { removed: true };
}

// Clients cannot publish arbitrary data packets. Derive both sender and destination
// from the currently owned connection, exactly as for a raised hand.
export async function sendReaction(
  database: PrismaClient,
  principal: Principal,
  meetingId: string,
  connectionId: string,
  input: ReactionInput,
) {
  const state = await guarded(() =>
    withAuthorizationContext(database, context(principal, meetingId), async (tx) => {
      const [row] = await tx.$queryRaw<
        { identity: string; room_name: string; session_id: string; owned: boolean }[]
      >`
    SELECT identity,room_name,session_id,vaartiva_meeting_connection_owned(${meetingId}::uuid,${connectionId}::uuid) AS owned
    FROM vaartiva_media_credential_state(${meetingId}::uuid)`;
      if (!row) throw inaccessible();
      if (!row.owned)
        throw new AppError(409, 'OBSOLETE_CONNECTION', 'This meeting moved to another connection.');
      return row;
    }),
  );
  const config = parseEnvironment().livekit;
  if (!config) throw new AppError(503, 'MEDIA_UNAVAILABLE', 'Media service is not configured.');
  const event: MeetingReaction = {
    ...input,
    sender: state.identity,
    session: state.session_id,
    sentAt: Date.now(),
  };
  const client = new RoomServiceClient(
    (config.internalUrl ?? config.url).replace(/^ws/, 'http'),
    config.apiKey,
    config.apiSecret,
  );
  try {
    await client.sendData(
      state.room_name,
      new TextEncoder().encode(JSON.stringify(event)),
      DataPacket_Kind.LOSSY,
      { topic: reactionTopic },
    );
  } catch {
    throw new AppError(503, 'MEDIA_UNAVAILABLE', 'Reaction could not be sent.');
  }
}

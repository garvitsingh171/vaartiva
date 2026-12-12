import type { Prisma } from './generated/prisma/client.js';
import type { PrismaClient } from './client.js';
import type { AuthPrincipal } from '../auth/require-auth.js';
import type { GuestPrincipal } from '../modules/guest/guest.session.js';
import { currentRequestId } from '../middleware/request-context.js';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const digest = /^[a-f0-9]{64}$/;

export type DatabaseContext =
  | {
      kind: 'registered';
      principal: AuthPrincipal;
      workspaceId?: string;
      meetingId?: string;
      occurrenceId?: string | null;
      purpose?: 'workspace_create' | 'meeting_create' | 'invitation_accept' | 'meeting_join';
      tokenHash?: string;
    }
  | { kind: 'guest'; principal: GuestPrincipal }
  | {
      kind: 'token';
      purpose: 'workspace_inspect' | 'guest_inspect' | 'guest_redeem' | 'guest_verify';
      tokenHash: string;
      bootstrapGuestId?: string;
    };

function validUuid(value: string | undefined): boolean {
  return value === undefined || uuid.test(value);
}

function validateContext(context: DatabaseContext): void {
  if (context.kind === 'registered') {
    if (
      context.principal.kind !== 'registered' ||
      !uuid.test(context.principal.userId) ||
      !uuid.test(context.principal.sessionId) ||
      !validUuid(context.workspaceId) ||
      !validUuid(context.meetingId) ||
      (context.occurrenceId !== undefined &&
        context.occurrenceId !== null &&
        !uuid.test(context.occurrenceId)) ||
      (context.tokenHash !== undefined && !digest.test(context.tokenHash)) ||
      (context.purpose === 'invitation_accept' && !context.tokenHash) ||
      (context.purpose === 'meeting_join' && (!context.tokenHash || !context.meetingId)) ||
      (context.purpose === 'workspace_create' && !context.workspaceId) ||
      (context.purpose === 'meeting_create' && (!context.workspaceId || !context.meetingId)) ||
      (context.tokenHash !== undefined &&
        context.purpose !== 'invitation_accept' &&
        context.purpose !== 'meeting_join') ||
      (context.purpose !== undefined &&
        context.purpose !== 'workspace_create' &&
        context.purpose !== 'meeting_create' &&
        context.purpose !== 'invitation_accept' &&
        context.purpose !== 'meeting_join')
    ) {
      throw new Error('Invalid registered database authorization context.');
    }
  } else if (context.kind === 'guest') {
    if (
      context.principal.kind !== 'guest' ||
      !uuid.test(context.principal.guestId) ||
      !uuid.test(context.principal.sessionId) ||
      !uuid.test(context.principal.workspaceId) ||
      !uuid.test(context.principal.meetingId)
    )
      throw new Error('Invalid guest database authorization context.');
  } else if (context.kind === 'token') {
    if (
      !digest.test(context.tokenHash) ||
      !['workspace_inspect', 'guest_inspect', 'guest_redeem', 'guest_verify'].includes(
        context.purpose,
      ) ||
      (context.bootstrapGuestId !== undefined &&
        (context.purpose !== 'guest_redeem' || !uuid.test(context.bootstrapGuestId)))
    )
      throw new Error('Invalid token bootstrap context.');
  } else {
    throw new Error('Unsupported database authorization context.');
  }
}

export async function withAuthorizationContext<T>(
  database: PrismaClient,
  context: DatabaseContext,
  execute: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  validateContext(context);
  const principalKind = context.kind === 'token' ? 'token' : context.kind;
  const userId = context.kind === 'registered' ? context.principal.userId : '';
  const guestId = context.kind === 'guest' ? context.principal.guestId : '';
  const sessionId = context.kind === 'token' ? '' : context.principal.sessionId;
  const workspaceId =
    context.kind === 'registered'
      ? (context.workspaceId ?? '')
      : context.kind === 'guest'
        ? context.principal.workspaceId
        : '';
  const meetingId =
    context.kind === 'registered'
      ? (context.meetingId ?? '')
      : context.kind === 'guest'
        ? context.principal.meetingId
        : '';
  const occurrenceId =
    context.kind === 'registered'
      ? (context.occurrenceId ?? '')
      : context.kind === 'guest'
        ? (context.principal.occurrenceId ?? '')
        : '';
  const tokenHash = context.kind === 'guest' ? '' : (context.tokenHash ?? '');
  const purpose = context.kind === 'guest' ? '' : (context.purpose ?? '');
  const bootstrapGuestId = context.kind === 'token' ? (context.bootstrapGuestId ?? '') : '';
  const requestId = currentRequestId() ?? '';
  return database.$transaction(async (tx) => {
    await tx.$queryRaw`
      SELECT set_config('vaartiva.principal_kind', ${principalKind}, true),
        set_config('vaartiva.user_id', ${userId}, true),
        set_config('vaartiva.guest_id', ${guestId}, true),
        set_config('vaartiva.session_id', ${sessionId}, true),
        set_config('vaartiva.workspace_id', ${workspaceId}, true),
        set_config('vaartiva.meeting_id', ${meetingId}, true),
        set_config('vaartiva.occurrence_id', ${occurrenceId}, true),
        set_config('vaartiva.token_hash', ${tokenHash}, true),
        set_config('vaartiva.purpose', ${purpose}, true),
        set_config('vaartiva.bootstrap_guest_id', ${bootstrapGuestId}, true),
        set_config('vaartiva.request_id', ${requestId}, true)
    `;
    return execute(tx);
  });
}

import type { PrismaClient } from '../../database/client.js';
import { randomUUID } from 'node:crypto';
import type { AuthPrincipal } from '../../auth/require-auth.js';
import { authorize } from '../../authorization/policy.js';
import { withAuthorizationContext } from '../../database/authorization-context.js';
import type { Prisma } from '../../database/generated/prisma/client.js';
import { AppError } from '../../middleware/app-error.js';
import { requireValidOccurrence, resolveJoinOccurrence } from '../meeting/meeting-schedule.js';
import { recordAccessChange } from '../access/audit.js';
import { digestToken, issueToken } from '../access/opaque-token.js';
import type { GuestPrincipal } from './guest.session.js';
import { publishAdmissionEvent } from '../meeting/admission.events.js';

const invitationLifetimeMs = 24 * 60 * 60 * 1000;
const sessionLifetimeMs = 12 * 60 * 60 * 1000;
type MeetingLock = {
  id: string;
  workspaceId: string;
  status: string;
  creatorId: string;
  title: string;
};

function eligible(status: string) {
  return status === 'SCHEDULED' || status === 'IN_PROGRESS';
}
function unavailable() {
  return new AppError(404, 'NOT_FOUND', 'Meeting not found.');
}

async function lockMeeting(tx: Prisma.TransactionClient, meetingId: string): Promise<MeetingLock> {
  const rows = await tx.$queryRaw<MeetingLock[]>`
    SELECT * FROM vaartiva_lock_meeting(${meetingId}::uuid)
  `;
  if (!rows[0]) throw unavailable();
  return rows[0];
}

async function memberCanManage(
  tx: Prisma.TransactionClient,
  meeting: MeetingLock,
  membershipId: string,
) {
  const member = await tx.workspaceMember.findFirst({
    where: {
      id: membershipId,
      workspaceId: meeting.workspaceId,
      removedAt: null,
    },
    select: { id: true, userId: true },
  });
  if (!member) return null;
  if (meeting.creatorId === member.id) return member;
  const roster = await tx.meetingParticipant.findFirst({
    where: {
      workspaceId: meeting.workspaceId,
      meetingId: meeting.id,
      workspaceMemberId: member.id,
      role: { in: ['HOST', 'CO_HOST'] },
    },
    select: { id: true },
  });
  return roster ? member : null;
}

async function authorizedHost(
  tx: Prisma.TransactionClient,
  meetingId: string,
  principal: AuthPrincipal,
  action:
    | 'meeting.guests.invite'
    | 'meeting.guests.read'
    | 'meeting.guests.manage'
    | 'meeting.guestInvitations.read'
    | 'meeting.guestInvitations.revoke',
) {
  const userId = principal.userId;
  const meeting = await lockMeeting(tx, meetingId);
  const membership = await tx.workspaceMember.findFirst({
    where: {
      workspaceId: meeting.workspaceId,
      userId,
      removedAt: null,
    },
    select: { id: true },
  });
  const hostAuthority = !!membership && !!(await memberCanManage(tx, meeting, membership.id));
  authorize(
    {
      action,
      principal,
      workspaceId: meeting.workspaceId,
      meetingId,
      membership: membership ? { userId, active: true } : null,
      hostAuthority,
    },
    unavailable(),
  );
  if (!membership) throw unavailable();
  return { meeting, membershipId: membership.id };
}

function guestView(guest: {
  id: string;
  displayName: string;
  status: string;
  expiresAt: Date;
  admittedAt: Date | null;
  deniedAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
}) {
  return {
    id: guest.id,
    displayName: guest.displayName,
    status: guest.expiresAt <= new Date() ? 'EXPIRED' : guest.status,
    createdAt: guest.createdAt.toISOString(),
    expiresAt: guest.expiresAt.toISOString(),
    admittedAt: guest.admittedAt?.toISOString() ?? null,
    deniedAt: guest.deniedAt?.toISOString() ?? null,
    revokedAt: guest.revokedAt?.toISOString() ?? null,
  };
}

function guestInvitationView(invitation: {
  id: string;
  expiresAt: Date;
  redeemedAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
}) {
  return {
    id: invitation.id,
    status: invitation.revokedAt
      ? 'REVOKED'
      : invitation.redeemedAt
        ? 'REDEEMED'
        : invitation.expiresAt <= new Date()
          ? 'EXPIRED'
          : 'PENDING',
    expiresAt: invitation.expiresAt.toISOString(),
    createdAt: invitation.createdAt.toISOString(),
  };
}

export async function issueGuestInvitation(
  database: PrismaClient,
  meetingId: string,
  principal: AuthPrincipal,
  publicOrigin: string,
) {
  const userId = principal.userId;
  const result = await withAuthorizationContext(
    database,
    { kind: 'registered', principal, meetingId },
    async (tx) => {
      const { meeting, membershipId } = await authorizedHost(
        tx,
        meetingId,
        principal,
        'meeting.guests.invite',
      );
      if (!eligible(meeting.status))
        throw new AppError(409, 'CONFLICT', 'Meeting cannot receive guests.');
      if (
        (await tx.guestInvitation.count({
          where: {
            meetingId,
            issuedByMembershipId: membershipId,
            createdAt: { gte: new Date(Date.now() - 60 * 60 * 1000) },
          },
        })) >= 20
      )
        throw new AppError(429, 'RATE_LIMITED', 'Guest invitation limit reached.');
      const issued = issueToken('gi');
      const invitation = await tx.guestInvitation.create({
        data: {
          workspaceId: meeting.workspaceId,
          meetingId,
          issuedByMembershipId: membershipId,
          tokenHash: issued.digest,
          expiresAt: new Date(Date.now() + invitationLifetimeMs),
        },
      });
      await recordAccessChange(tx, {
        workspaceId: meeting.workspaceId,
        meetingId,
        actorUserId: userId,
        actorMembershipId: membershipId,
        action: 'guest_invitation.created',
        targetType: 'guest_invitation',
        targetId: invitation.id,
        resultingValue: 'PENDING',
      });
      return { invitation, token: issued.token };
    },
  );
  return {
    ...guestInvitationView(result.invitation),
    url: `${publicOrigin}/join#token=${encodeURIComponent(result.token)}`,
  };
}

export async function listGuestInvitations(
  database: PrismaClient,
  meetingId: string,
  principal: AuthPrincipal,
  cursor: string | null,
  limit: number,
) {
  return withAuthorizationContext(
    database,
    { kind: 'registered', principal, meetingId },
    async (tx) => {
      const { meeting } = await authorizedHost(
        tx,
        meetingId,
        principal,
        'meeting.guestInvitations.read',
      );
      if (
        cursor &&
        !(await tx.guestInvitation.findFirst({
          where: { id: cursor, workspaceId: meeting.workspaceId, meetingId },
          select: { id: true },
        }))
      ) {
        throw new AppError(400, 'BAD_REQUEST', 'Invalid invitation cursor.');
      }
      const invitations = await tx.guestInvitation.findMany({
        where: { workspaceId: meeting.workspaceId, meetingId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        take: limit + 1,
      });
      return {
        invitations: invitations.slice(0, limit).map(guestInvitationView),
        nextCursor: invitations.length > limit ? invitations[limit - 1].id : null,
      };
    },
  );
}

export async function revokeGuestInvitation(
  database: PrismaClient,
  meetingId: string,
  principal: AuthPrincipal,
  invitationId: string,
) {
  const userId = principal.userId;
  return withAuthorizationContext(
    database,
    { kind: 'registered', principal, meetingId },
    async (tx) => {
      const { meeting, membershipId } = await authorizedHost(
        tx,
        meetingId,
        principal,
        'meeting.guestInvitations.revoke',
      );
      const current = await tx.guestInvitation.findFirst({
        where: { id: invitationId, workspaceId: meeting.workspaceId, meetingId },
      });
      if (!current) throw new AppError(404, 'NOT_FOUND', 'Invitation not found.');
      if (current.redeemedAt || current.revokedAt)
        throw new AppError(409, 'CONFLICT', 'Invitation is no longer unused.');
      const updated = await tx.guestInvitation.update({
        where: { id: current.id },
        data: { revokedAt: new Date() },
      });
      await recordAccessChange(tx, {
        workspaceId: meeting.workspaceId,
        meetingId,
        actorUserId: userId,
        actorMembershipId: membershipId,
        action: 'guest_invitation.revoked',
        targetType: 'guest_invitation',
        targetId: current.id,
        previousValue: 'PENDING',
        resultingValue: 'REVOKED',
      });
      return guestInvitationView(updated);
    },
  );
}

function invitationDigest(token: string) {
  try {
    return digestToken('gi', token);
  } catch {
    throw new AppError(400, 'BAD_REQUEST', 'Invalid guest invitation.');
  }
}

export async function inspectGuestInvitation(database: PrismaClient, token: string) {
  const tokenHash = invitationDigest(token);
  const invitation = await withAuthorizationContext(
    database,
    { kind: 'token', purpose: 'guest_inspect', tokenHash },
    (tx) =>
      tx.guestInvitation.findUnique({
        where: { tokenHash },
        select: {
          meetingId: true,
          expiresAt: true,
          revokedAt: true,
          redeemedAt: true,
          meeting: { select: { title: true, status: true } },
        },
      }),
  );
  if (!invitation) return { status: 'INVALID' as const };
  const status = invitation.revokedAt
    ? 'REVOKED'
    : invitation.redeemedAt
      ? 'REDEEMED'
      : invitation.expiresAt <= new Date() || !eligible(invitation.meeting.status)
        ? 'EXPIRED'
        : 'VALID';
  const scheduleState =
    status === 'VALID'
      ? await withAuthorizationContext(
          database,
          { kind: 'token', purpose: 'guest_inspect', tokenHash },
          async (tx) => {
            const schedule = await tx.$queryRaw<{ scheduled: boolean }[]>`
        SELECT vaartiva_has_schedule(${invitation.meetingId}::uuid) AS scheduled`;
            const upcoming = await tx.$queryRaw<
              { occurrence_id: string; starts_at: Date; ends_at: Date; timezone: string }[]
            >`
        SELECT * FROM vaartiva_next_occurrence_preview(${invitation.meetingId}::uuid)`;
            return { scheduled: schedule[0]?.scheduled === true, upcoming };
          },
        )
      : { scheduled: false, upcoming: [] };
  const upcoming = scheduleState.upcoming;
  return {
    status: status === 'VALID' && scheduleState.scheduled && !upcoming[0] ? 'EXPIRED' : status,
    meetingTitle: invitation.meeting.title,
    expiresAt: invitation.expiresAt.toISOString(),
    nextOccurrence: upcoming[0]
      ? {
          id: upcoming[0].occurrence_id,
          startsAt: upcoming[0].starts_at.toISOString(),
          endsAt: upcoming[0].ends_at.toISOString(),
          timezone: upcoming[0].timezone,
        }
      : null,
  };
}

export async function redeemGuestInvitation(
  database: PrismaClient,
  token: string,
  displayName: string,
) {
  const tokenHash = invitationDigest(token);
  const anchor = await withAuthorizationContext(
    database,
    { kind: 'token', purpose: 'guest_redeem', tokenHash },
    (tx) =>
      tx.guestInvitation.findUnique({
        where: { tokenHash },
        select: { id: true, meetingId: true },
      }),
  );
  if (!anchor) throw new AppError(400, 'BAD_REQUEST', 'Invalid guest invitation.');
  const sessionToken = issueToken('gs');
  const guestId = randomUUID();
  const result = await withAuthorizationContext(
    database,
    { kind: 'token', purpose: 'guest_redeem', tokenHash, bootstrapGuestId: guestId },
    async (tx) => {
      const meeting = await lockMeeting(tx, anchor.meetingId);
      if (!eligible(meeting.status))
        throw new AppError(409, 'CONFLICT', 'Meeting cannot receive guests.');
      const invitation = await tx.guestInvitation.findUnique({ where: { id: anchor.id } });
      if (
        !invitation ||
        invitation.tokenHash !== tokenHash ||
        invitation.meetingId !== meeting.id ||
        invitation.workspaceId !== meeting.workspaceId ||
        invitation.redeemedAt ||
        invitation.revokedAt ||
        invitation.expiresAt <= new Date()
      )
        throw new AppError(409, 'CONFLICT', 'Guest invitation is no longer available.');
      const issuerAuthority = await tx.$queryRaw<{ allowed: boolean }[]>`
      SELECT vaartiva_guest_issuer_authorized() AS allowed
    `;
      if (!issuerAuthority[0]?.allowed) {
        throw new AppError(409, 'CONFLICT', 'Guest invitation issuer is no longer authorized.');
      }
      const expiresAt = new Date(Date.now() + sessionLifetimeMs);
      const occurrenceId = await resolveJoinOccurrence(tx, meeting.id);
      const guest = await tx.guestIdentity.create({
        data: {
          id: guestId,
          workspaceId: meeting.workspaceId,
          meetingId: meeting.id,
          occurrenceId,
          invitationId: invitation.id,
          displayName,
          expiresAt,
        },
      });
      const session = await tx.guestSession.create({
        data: {
          guestId: guest.id,
          tokenHash: sessionToken.digest,
          expiresAt,
        },
      });
      await recordAccessChange(tx, {
        workspaceId: meeting.workspaceId,
        meetingId: meeting.id,
        actorGuestId: guest.id,
        action: 'guest_invitation.redeemed',
        targetType: 'guest_identity',
        targetId: guest.id,
        resultingValue: 'PENDING',
      });
      await tx.guestInvitation.update({
        where: { id: invitation.id },
        data: { redeemedAt: new Date() },
      });
      return {
        token: sessionToken.token,
        expiresAt,
        guest: guestView(guest),
        sessionId: session.id,
      };
    },
  );
  publishAdmissionEvent({
    type: 'admission.requested',
    meetingId: anchor.meetingId,
    admissionId: guestId,
    status: 'PENDING',
    version: 1,
    participantGuestId: guestId,
  });
  return result;
}

export async function listMeetingGuests(
  database: PrismaClient,
  meetingId: string,
  principal: AuthPrincipal,
  cursor: string | null,
  limit: number,
) {
  return withAuthorizationContext(
    database,
    { kind: 'registered', principal, meetingId },
    async (tx) => {
      const { meeting } = await authorizedHost(tx, meetingId, principal, 'meeting.guests.read');
      if (
        cursor &&
        !(await tx.guestIdentity.findFirst({
          where: { id: cursor, meetingId, workspaceId: meeting.workspaceId },
          select: { id: true },
        }))
      ) {
        throw new AppError(400, 'BAD_REQUEST', 'Invalid guest cursor.');
      }
      const guests = await tx.guestIdentity.findMany({
        where: { meetingId, workspaceId: meeting.workspaceId },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        take: limit + 1,
      });
      return {
        guests: guests.slice(0, limit).map(guestView),
        nextCursor: guests.length > limit ? guests[limit - 1].id : null,
      };
    },
  );
}

export async function changeGuestAdmission(
  database: PrismaClient,
  meetingId: string,
  principal: AuthPrincipal,
  guestId: string,
  action: 'admit' | 'deny' | 'revoke',
) {
  const userId = principal.userId;
  const result = await withAuthorizationContext(
    database,
    { kind: 'registered', principal, meetingId },
    async (tx) => {
      const { meeting, membershipId } = await authorizedHost(
        tx,
        meetingId,
        principal,
        'meeting.guests.manage',
      );
      if (action !== 'revoke' && !eligible(meeting.status))
        throw new AppError(409, 'CONFLICT', 'Meeting cannot admit guests.');
      const guest = await tx.guestIdentity.findFirst({
        where: { id: guestId, meetingId, workspaceId: meeting.workspaceId },
      });
      if (!guest) throw new AppError(404, 'NOT_FOUND', 'Guest not found.');
      if (action === 'admit') await requireValidOccurrence(tx, guest.occurrenceId);
      if (guest.expiresAt <= new Date())
        throw new AppError(409, 'CONFLICT', 'Guest access has expired.');
      if (action === 'revoke' && guest.status === 'REVOKED') return guestView(guest);
      if ((action === 'admit' || action === 'deny') && guest.status !== 'PENDING')
        throw new AppError(409, 'CONFLICT', 'Guest request is no longer pending.');
      if (action === 'revoke' && guest.status !== 'PENDING' && guest.status !== 'ADMITTED')
        throw new AppError(409, 'CONFLICT', 'Guest cannot be revoked from this state.');
      const [updated] = await tx.guestIdentity.updateManyAndReturn({
        where: { id: guest.id, status: guest.status },
        data:
          action === 'admit'
            ? { status: 'ADMITTED', admittedAt: new Date(), admittedByMembershipId: membershipId }
            : action === 'deny'
              ? { status: 'DENIED', deniedAt: new Date() }
              : { status: 'REVOKED', revokedAt: new Date() },
      });
      if (!updated) throw new AppError(409, 'CONFLICT', 'Guest request already handled.');
      if (action === 'admit')
        await tx.meetingParticipant.create({
          data: {
            workspaceId: meeting.workspaceId,
            meetingId,
            guestIdentityId: guest.id,
            role: 'PARTICIPANT',
          },
        });
      await recordAccessChange(tx, {
        workspaceId: meeting.workspaceId,
        meetingId,
        actorUserId: userId,
        actorMembershipId: membershipId,
        action: `guest.${action}`,
        targetType: 'guest_identity',
        targetId: guest.id,
        previousValue: guest.status,
        resultingValue: updated.status,
      });
      return guestView(updated);
    },
  );
  publishAdmissionEvent({
    type: `admission.${result.status.toLowerCase()}`,
    meetingId,
    admissionId: guestId,
    status: result.status,
    version: 1,
    participantGuestId: guestId,
  });
  return result;
}

export async function signOutGuest(database: PrismaClient, principal: GuestPrincipal) {
  authorize({
    action: 'guest.session.revoke',
    principal,
    guestId: principal.guestId,
    sessionId: principal.sessionId,
    workspaceId: principal.workspaceId,
    meetingId: principal.meetingId,
  });
  const withdrawn = await withAuthorizationContext(
    database,
    { kind: 'guest', principal },
    async (tx) => {
      const [result] = await tx.$queryRaw<{ withdrawn: boolean }[]>`
      SELECT public.vaartiva_withdraw_pending_guest() AS withdrawn`;
      if (result.withdrawn)
        await recordAccessChange(tx, {
          workspaceId: principal.workspaceId,
          meetingId: principal.meetingId,
          actorGuestId: principal.guestId,
          action: 'guest.request.withdrawn',
          targetType: 'guest_identity',
          targetId: principal.guestId,
          previousValue: 'PENDING',
          resultingValue: 'REVOKED',
        });
      await recordAccessChange(tx, {
        workspaceId: principal.workspaceId,
        meetingId: principal.meetingId,
        actorGuestId: principal.guestId,
        action: 'guest.session.signed_out',
        targetType: 'guest_session',
        targetId: principal.sessionId,
        resultingValue: 'REVOKED',
      });
      await tx.guestSession.update({
        where: { id: principal.sessionId },
        data: { revokedAt: new Date() },
      });
      return result.withdrawn;
    },
  );
  if (withdrawn)
    publishAdmissionEvent({
      type: 'admission.revoked',
      meetingId: principal.meetingId,
      admissionId: principal.guestId,
      status: 'REVOKED',
      version: 1,
      participantGuestId: principal.guestId,
    });
}

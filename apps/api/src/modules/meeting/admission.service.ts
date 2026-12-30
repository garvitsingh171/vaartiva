import { randomUUID } from 'node:crypto';
import type { Prisma } from '../../database/generated/prisma/client.js';
import type { PrismaClient } from '../../database/client.js';
import type { AuthPrincipal } from '../../auth/require-auth.js';
import { authorize } from '../../authorization/policy.js';
import { withAuthorizationContext } from '../../database/authorization-context.js';
import { findActiveWorkspaceMembership } from '../../database/repositories/workspace.repository.js';
import { AppError } from '../../middleware/app-error.js';
import { requireValidOccurrence, resolveJoinOccurrence } from './meeting-schedule.js';
import { recordAccessChange } from '../access/audit.js';
import { digestToken } from '../access/opaque-token.js';
import { verifyPasscode } from './meeting-credentials.js';
import { publishAdmissionEvent } from './admission.events.js';

const admissionLifetimeMs = 30 * 60 * 1000;
type InvitationDetails = {
  id: string;
  workspace_id: string;
  title: string;
  public_meeting_id: string | null;
  requires_passcode: boolean;
  passcode_hash: string | null;
  status: string;
};
export type WaitingState = { status: string; title: string; moderatorActive: boolean };
type AdmissionRow = {
  id: string;
  meetingId: string;
  occurrenceId?: string | null;
  workspaceId: string;
  userId: string;
  status: string;
  version: number;
  createdAt: Date;
  expiresAt: Date;
  decidedAt: Date | null;
};

function unavailable(): AppError {
  return new AppError(404, 'NOT_FOUND', 'Meeting invitation is unavailable.');
}

function view(row: AdmissionRow, meetingAvailable = true) {
  return {
    id: row.id,
    meetingId: row.meetingId,
    occurrenceId: row.occurrenceId ?? null,
    status:
      ['PENDING', 'ADMITTED'].includes(row.status) &&
      (!meetingAvailable || row.expiresAt <= new Date())
        ? 'EXPIRED'
        : row.status,
    version: row.version,
    requestedAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    decidedAt: row.decidedAt?.toISOString() ?? null,
  };
}

async function invitationDetails(database: PrismaClient, principal: AuthPrincipal, token: string) {
  let tokenHash: string;
  try {
    tokenHash = digestToken(token.startsWith('gi_') ? 'gi' : 'mi', token);
  } catch {
    throw unavailable();
  }
  const anchor = await withAuthorizationContext(
    database,
    { kind: 'registered', principal },
    async (tx) => {
      const rows = await tx.$queryRaw<
        { id: string | null }[]
      >`SELECT vaartiva_join_invitation_anchor(${tokenHash}) AS id`;
      return rows[0]?.id;
    },
  );
  if (!anchor) throw unavailable();
  const details = await withAuthorizationContext(
    database,
    { kind: 'registered', principal, meetingId: anchor, purpose: 'meeting_join', tokenHash },
    async (tx) => {
      const rows = await tx.$queryRaw<
        InvitationDetails[]
      >`SELECT * FROM vaartiva_join_invitation_details(${anchor}::uuid)`;
      return rows[0];
    },
  );
  if (!details) throw unavailable();
  return { details, tokenHash };
}

async function verifiedInvitation(
  database: PrismaClient,
  principal: AuthPrincipal,
  token: string,
  passcode: string | null,
) {
  const result = await invitationDetails(database, principal, token);
  const { details } = result;
  if (details.requires_passcode) {
    if (
      !passcode ||
      !/^\d{6}$/.test(passcode) ||
      !details.passcode_hash ||
      !(await verifyPasscode(passcode, details.passcode_hash))
    )
      throw new AppError(403, 'PASSCODE_REQUIRED', 'A valid meeting passcode is required.');
  }
  return result;
}

export async function resolveMeetingInvitation(
  database: PrismaClient,
  principal: AuthPrincipal,
  token: string,
  passcode: string | null,
) {
  const { details, tokenHash } = await verifiedInvitation(database, principal, token, passcode);
  const upcoming = await withAuthorizationContext(
    database,
    { kind: 'registered', principal, meetingId: details.id, purpose: 'meeting_join', tokenHash },
    (tx) => tx.$queryRaw<
      { occurrence_id: string; starts_at: Date; ends_at: Date; timezone: string }[]
    >`
      SELECT * FROM vaartiva_next_occurrence_preview(${details.id}::uuid)`,
  );
  const current =
    details.status === 'IN_PROGRESS'
      ? await withAuthorizationContext(
          database,
          { kind: 'registered', principal, meetingId: details.id },
          async (tx) =>
            (
              await tx.$queryRaw<
                { identity: string }[]
              >`SELECT identity FROM vaartiva_media_credential_state(${details.id}::uuid)`
            )[0],
        )
      : null;
  return {
    meetingId: details.id,
    title: details.title,
    publicMeetingId: details.public_meeting_id,
    status: details.status,
    direct: !!current,
    admissionId: current?.identity.startsWith('a_') ? current.identity.slice(2) : null,
    requiresPasscode: details.requires_passcode,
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

export async function requestAdmission(
  database: PrismaClient,
  principal: AuthPrincipal,
  token: string,
  passcode: string | null,
) {
  const { details, tokenHash } = await verifiedInvitation(database, principal, token, passcode);
  const context = {
    kind: 'registered' as const,
    principal,
    meetingId: details.id,
    purpose: 'meeting_join' as const,
    tokenHash,
  };
  const perform = () =>
    withAuthorizationContext(database, context, async (tx) => {
      const [lock] = await tx.$queryRaw<
        { valid: boolean }[]
      >`SELECT vaartiva_lock_join_link(${details.id}::uuid) AS valid`;
      if (!lock?.valid) throw unavailable();
      const consume = async (id: string) => {
        if (!token.startsWith('gi_')) return;
        const [result] = await tx.$queryRaw<
          { ok: boolean }[]
        >`SELECT vaartiva_consume_guest_link(${details.id}::uuid,${id}::uuid) AS ok`;
        if (!result?.ok) throw unavailable();
      };
      const meeting = await tx.meeting.findFirst({
        where: { id: details.id },
        select: { id: true, workspaceId: true, status: true },
      });
      if (!meeting || !['SCHEDULED', 'IN_PROGRESS'].includes(meeting.status)) throw unavailable();
      const occurrenceId = await resolveJoinOccurrence(tx, meeting.id);
      const existing = await tx.admissionRequest.findFirst({
        where: {
          meetingId: meeting.id,
          occurrenceId,
          userId: principal.userId,
          status: { in: ['PENDING', 'ADMITTED'] },
        },
        orderBy: { createdAt: 'desc' },
      });
      if (existing && existing.expiresAt > new Date()) {
        await consume(existing.id);
        return { row: existing, created: false };
      }
      if (existing) {
        await tx.admissionRequest.updateMany({
          where: { id: existing.id, status: existing.status },
          data: { status: 'EXPIRED', decidedAt: new Date() },
        });
        await recordAccessChange(tx, {
          workspaceId: meeting.workspaceId,
          meetingId: meeting.id,
          actorUserId: principal.userId,
          action: 'admission.expired',
          targetType: 'admission_request',
          targetId: existing.id,
          previousValue: existing.status,
          resultingValue: 'EXPIRED',
        });
      }
      const row = await tx.admissionRequest.create({
        data: {
          id: randomUUID(),
          workspaceId: meeting.workspaceId,
          meetingId: meeting.id,
          occurrenceId,
          userId: principal.userId,
          status: 'PENDING',
          expiresAt: new Date(Date.now() + admissionLifetimeMs),
        },
      });
      await recordAccessChange(tx, {
        workspaceId: meeting.workspaceId,
        meetingId: meeting.id,
        actorUserId: principal.userId,
        action: 'admission.requested',
        targetType: 'admission_request',
        targetId: row.id,
        resultingValue: 'PENDING',
      });
      await consume(row.id);
      return { row, created: true };
    });
  let result: Awaited<ReturnType<typeof perform>>;
  try {
    result = await perform();
  } catch (error) {
    if (!(typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002'))
      throw error;
    result = await withAuthorizationContext(database, context, async (tx) => {
      const row = await tx.admissionRequest.findFirst({
        where: {
          meetingId: details.id,
          occurrenceId: await resolveJoinOccurrence(tx, details.id),
          userId: principal.userId,
          status: { in: ['PENDING', 'ADMITTED'] },
        },
      });
      if (!row) throw new AppError(409, 'CONFLICT', 'Admission request changed. Retry.');
      return { row, created: false };
    });
  }
  if (result.created)
    publishAdmissionEvent({
      type: 'admission.requested',
      meetingId: details.id,
      admissionId: result.row.id,
      status: result.row.status,
      version: result.row.version,
      participantUserId: principal.userId,
    });
  return view(result.row);
}

export async function getAdmission(
  database: PrismaClient,
  principal: AuthPrincipal,
  meetingId: string,
  admissionId: string,
) {
  return withAuthorizationContext(
    database,
    { kind: 'registered', principal, meetingId },
    async (tx) => {
      const row = await tx.admissionRequest.findFirst({
        where: { id: admissionId, meetingId, userId: principal.userId },
      });
      if (!row) throw new AppError(404, 'NOT_FOUND', 'Admission request not found.');
      const statusRows = await tx.$queryRaw<
        { status: string | null }[]
      >`SELECT vaartiva_admission_meeting_status(${meetingId}::uuid) AS status`;
      let occurrenceValid = true;
      if (row.occurrenceId) {
        const check = await tx.$queryRaw<{ valid: boolean }[]>`
          SELECT vaartiva_occurrence_admission_valid(${row.occurrenceId}::uuid) AS valid`;
        occurrenceValid = check[0]?.valid === true;
      }
      const [state] = await tx.$queryRaw<
        { room: WaitingState | null }[]
      >`SELECT vaartiva_waiting_room_state(${meetingId}::uuid) AS room`;
      return {
        ...view(
          row,
          occurrenceValid && ['SCHEDULED', 'IN_PROGRESS'].includes(statusRows[0]?.status ?? ''),
        ),
        room: state?.room,
      };
    },
  );
}

export async function cancelAdmission(
  database: PrismaClient,
  principal: AuthPrincipal,
  meetingId: string,
  admissionId: string,
) {
  const result = await withAuthorizationContext(
    database,
    { kind: 'registered', principal, meetingId },
    async (tx) => {
      const row = await tx.admissionRequest.findFirst({
        where: { id: admissionId, meetingId, userId: principal.userId },
      });
      if (!row) throw new AppError(404, 'NOT_FOUND', 'Admission request not found.');
      await requireValidOccurrence(tx, row.occurrenceId);
      if (row.status !== 'PENDING' || row.expiresAt <= new Date())
        throw new AppError(409, 'CONFLICT', 'Admission request is no longer pending.');
      const updated = await tx.admissionRequest.updateMany({
        where: { id: row.id, status: 'PENDING' },
        data: { status: 'CANCELLED', decidedAt: new Date() },
      });
      if (updated.count !== 1)
        throw new AppError(409, 'CONFLICT', 'Admission request already changed.');
      const next = await tx.admissionRequest.findUniqueOrThrow({ where: { id: row.id } });
      await recordAccessChange(tx, {
        workspaceId: row.workspaceId,
        meetingId,
        actorUserId: principal.userId,
        action: 'admission.cancelled',
        targetType: 'admission_request',
        targetId: row.id,
        previousValue: 'PENDING',
        resultingValue: 'CANCELLED',
      });
      return next;
    },
  );
  publishAdmissionEvent({
    type: 'admission.cancelled',
    meetingId,
    admissionId,
    status: 'CANCELLED',
    version: result.version,
    participantUserId: principal.userId,
  });
  return view(result);
}

export async function hostContext(
  tx: Prisma.TransactionClient,
  meetingId: string,
  principal: AuthPrincipal,
) {
  const rows = await tx.$queryRaw<
    { id: string; workspaceId: string; status: string }[]
  >`SELECT id,"workspaceId",status FROM vaartiva_lock_meeting(${meetingId}::uuid)`;
  const meeting = rows[0];
  if (!meeting) throw new AppError(404, 'NOT_FOUND', 'Meeting not found.');
  const member = await findActiveWorkspaceMembership(tx, principal.userId, meeting.workspaceId);
  const authority = await tx.$queryRaw<
    { allowed: boolean }[]
  >`SELECT vaartiva_can_manage_meeting(${meetingId}::uuid) AS allowed`;
  authorize(
    {
      action: 'meeting.guests.manage',
      principal,
      workspaceId: meeting.workspaceId,
      meetingId,
      membership: member ? { userId: member.userId, active: true } : null,
      hostAuthority: !!authority[0]?.allowed,
    },
    new AppError(404, 'NOT_FOUND', 'Meeting not found.'),
  );
  if (!member) throw new AppError(404, 'NOT_FOUND', 'Meeting not found.');
  return { meeting, membershipId: member.id };
}

export async function listHostAdmissions(
  database: PrismaClient,
  principal: AuthPrincipal,
  meetingId: string,
) {
  return withAuthorizationContext(
    database,
    { kind: 'registered', principal, meetingId },
    async (tx) => {
      await hostContext(tx, meetingId, principal);
      const rows = await tx.$queryRaw<(AdmissionRow & { displayName: string })[]>`
      SELECT a.id,a.meeting_id AS "meetingId",a.workspace_id AS "workspaceId",a.user_id AS "userId",
        a.status,a.version,a.created_at AS "createdAt",a.expires_at AS "expiresAt",a.decided_at AS "decidedAt",
        vaartiva_admission_display_name(a.user_id,a.meeting_id) AS "displayName"
      FROM admission_requests a WHERE a.meeting_id=${meetingId}::uuid AND a.status='PENDING'
        AND a.expires_at>CURRENT_TIMESTAMP ORDER BY a.created_at,a.id LIMIT 100`;
      return {
        admissions: rows.map((row) => ({
          ...view(row),
          displayName: row.displayName,
          identity: 'REGISTERED' as const,
        })),
      };
    },
  );
}

export async function decideAdmission(
  database: PrismaClient,
  principal: AuthPrincipal,
  meetingId: string,
  admissionId: string,
  action: 'admit' | 'deny',
) {
  const result = await withAuthorizationContext(
    database,
    { kind: 'registered', principal, meetingId },
    async (tx) => {
      const { meeting, membershipId } = await hostContext(tx, meetingId, principal);
      if (!['SCHEDULED', 'IN_PROGRESS'].includes(meeting.status))
        throw new AppError(409, 'CONFLICT', 'Meeting cannot admit participants.');
      const row = await tx.admissionRequest.findFirst({
        where: { id: admissionId, meetingId, workspaceId: meeting.workspaceId },
      });
      if (!row) throw new AppError(404, 'NOT_FOUND', 'Admission request not found.');
      if (row.status !== 'PENDING' || row.expiresAt <= new Date())
        throw new AppError(409, 'CONFLICT', 'Admission request is no longer pending.');
      const status = action === 'admit' ? 'ADMITTED' : 'DENIED';
      const changed = await tx.admissionRequest.updateMany({
        where: { id: row.id, meetingId, status: 'PENDING', expiresAt: { gt: new Date() } },
        data: { status, decidedAt: new Date(), decidedByMembershipId: membershipId },
      });
      if (changed.count !== 1)
        throw new AppError(409, 'CONFLICT', 'Admission request already changed.');
      const next = await tx.admissionRequest.findUniqueOrThrow({ where: { id: row.id } });
      await recordAccessChange(tx, {
        workspaceId: meeting.workspaceId,
        meetingId,
        actorUserId: principal.userId,
        actorMembershipId: membershipId,
        action: `admission.${action}`,
        targetType: 'admission_request',
        targetId: row.id,
        previousValue: 'PENDING',
        resultingValue: status,
      });
      return next;
    },
  );
  publishAdmissionEvent({
    type: action === 'admit' ? 'admission.admitted' : 'admission.denied',
    meetingId,
    admissionId,
    status: result.status,
    version: result.version,
    participantUserId: result.userId,
  });
  return view(result);
}

export async function revokeAdmission(
  database: PrismaClient,
  principal: AuthPrincipal,
  meetingId: string,
  admissionId: string,
) {
  const result = await withAuthorizationContext(
    database,
    { kind: 'registered', principal, meetingId },
    async (tx) => {
      const { meeting, membershipId } = await hostContext(tx, meetingId, principal);
      const row = await tx.admissionRequest.findFirst({
        where: { id: admissionId, meetingId, workspaceId: meeting.workspaceId },
      });
      if (!row) throw new AppError(404, 'NOT_FOUND', 'Admission not found.');
      if (row.status !== 'ADMITTED' && row.status !== 'REVOKED')
        throw new AppError(409, 'CONFLICT', 'Participant is not admitted.');
      if (row.status === 'ADMITTED') {
        const changed = await tx.admissionRequest.updateMany({
          where: { id: row.id, status: 'ADMITTED' },
          data: { status: 'REVOKED', decidedAt: new Date(), decidedByMembershipId: membershipId },
        });
        if (changed.count !== 1) throw new AppError(409, 'CONFLICT', 'Admission changed.');
        await recordAccessChange(tx, {
          workspaceId: meeting.workspaceId,
          meetingId,
          actorUserId: principal.userId,
          actorMembershipId: membershipId,
          action: 'admission.revoked',
          targetType: 'admission_request',
          targetId: row.id,
          previousValue: 'ADMITTED',
          resultingValue: 'REVOKED',
        });
      }
      return { id: row.id, userId: row.userId, version: row.version, status: 'REVOKED' as const };
    },
  );
  publishAdmissionEvent({
    type: 'admission.revoked',
    meetingId,
    admissionId,
    status: 'REVOKED',
    version: result.version,
    participantUserId: result.userId,
  });
  return result;
}

import { randomUUID } from 'node:crypto';
import type { Prisma } from '../../database/generated/prisma/client.js';
import type { PrismaClient } from '../../database/client.js';
import type { AuthPrincipal } from '../../auth/require-auth.js';
import { authorize } from '../../authorization/policy.js';
import { withAuthorizationContext } from '../../database/authorization-context.js';
import { findActiveWorkspaceMembership } from '../../database/repositories/workspace.repository.js';
import {
  findMeeting,
  listWorkspaceMeetings,
} from '../../database/repositories/meeting.repository.js';
import { AppError } from '../../middleware/app-error.js';
import { recordAccessChange } from '../access/audit.js';
import {
  hashPasscode,
  generatedPasscode,
  invitationUrl,
  isGeneratedCredentialCollision,
  issueMeetingCredentials,
  maxCredentialAttempts,
} from './meeting-credentials.js';

type MeetingRole = 'HOST' | 'CO_HOST' | 'PARTICIPANT';
type Status = 'SCHEDULED' | 'IN_PROGRESS' | 'ENDED' | 'CANCELLED';
type MeetingRecord = NonNullable<Awaited<ReturnType<typeof findMeeting>>>;

export type MeetingInput = {
  title: string;
  description?: string | null;
  scheduledAt?: Date | null;
  requirePasscode?: boolean;
};
export type MeetingPatch = Partial<MeetingInput> & { expectedVersion: number };

function unavailable(): AppError {
  return new AppError(404, 'NOT_FOUND', 'Meeting not found.');
}

function view(row: MeetingRecord, role: MeetingRole) {
  return {
    id: row.id,
    meetingId: row.publicMeetingId,
    requiresPasscode: row.requiresPasscode,
    workspaceId: row.workspaceId,
    title: row.title,
    description: row.description,
    status: row.status,
    scheduledAt: row.scheduledAt?.toISOString() ?? null,
    startedAt: row.startedAt?.toISOString() ?? null,
    endedAt: row.endedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    version: row.version,
    myRole: role,
  };
}

async function meetingRole(tx: Prisma.TransactionClient, id: string): Promise<MeetingRole | null> {
  const rows = await tx.$queryRaw<{ role: MeetingRole | null }[]>`
    SELECT vaartiva_meeting_role(${id}::uuid) AS role`;
  return rows[0]?.role ?? null;
}

export async function createMeeting(
  database: PrismaClient,
  principal: AuthPrincipal,
  workspaceId: string,
  input: MeetingInput,
  publicOrigin: string,
) {
  const requirePasscode = input.requirePasscode !== false;
  const passcode = requirePasscode ? generatedPasscode() : null;
  const passcodeHash = passcode ? await hashPasscode(passcode) : null;
  for (let attempt = 0; attempt < maxCredentialAttempts; attempt++) {
    const id = randomUUID();
    const credentials = issueMeetingCredentials();
    try {
      const meeting = await withAuthorizationContext(
        database,
        { kind: 'registered', principal, workspaceId, meetingId: id, purpose: 'meeting_create' },
        async (tx) => {
          const locked = await tx.$queryRaw<{ id: string; type: 'PERSONAL' | 'ORGANIZATION' }[]>`
        SELECT id,type FROM vaartiva_lock_workspace(${workspaceId}::uuid)`;
          if (!locked[0]) throw new AppError(404, 'NOT_FOUND', 'Workspace not found.');
          const member = await findActiveWorkspaceMembership(tx, principal.userId, workspaceId);
          if (!member) throw new AppError(404, 'NOT_FOUND', 'Workspace not found.');
          authorize(
            {
              action: 'meeting.create',
              principal,
              workspaceId,
              type: locked[0].type,
              membership: { userId: member.userId, role: member.role, active: true },
            },
            new AppError(403, 'FORBIDDEN', 'Meeting creation is unavailable.'),
          );
          await tx.$executeRaw`
        INSERT INTO meetings(id,workspace_id,created_by_membership_id,title,description,scheduled_at,
          public_meeting_id,invitation_token_digest,requires_passcode,passcode_hash)
        VALUES (${id}::uuid,${workspaceId}::uuid,${member.id}::uuid,
          ${input.title},${input.description ?? null},${input.scheduledAt ?? null}::timestamptz,
          ${credentials.meetingId},${credentials.tokenDigest},${requirePasscode},${passcodeHash})`;
          const meeting = await findMeeting(tx, id);
          if (!meeting) throw unavailable();
          await tx.meetingParticipant.create({
            data: { workspaceId, meetingId: id, workspaceMemberId: member.id, role: 'HOST' },
            select: { id: true },
          });
          await recordAccessChange(tx, {
            workspaceId,
            meetingId: id,
            actorUserId: principal.userId,
            actorMembershipId: member.id,
            action: 'meeting.created',
            targetType: 'meeting',
            targetId: id,
            resultingValue: 'version:1',
          });
          return view(meeting, 'HOST');
        },
      );
      return {
        ...meeting,
        invitation: { joinUrl: invitationUrl(publicOrigin, credentials.token), passcode },
      };
    } catch (error) {
      if (!isGeneratedCredentialCollision(error)) throw error;
    }
  }
  throw new AppError(
    503,
    'MEETING_CREDENTIAL_UNAVAILABLE',
    'Could not issue meeting credentials. Try again.',
  );
}

export async function getMeeting(database: PrismaClient, principal: AuthPrincipal, id: string) {
  return withAuthorizationContext(
    database,
    { kind: 'registered', principal, meetingId: id },
    async (tx) => {
      const meeting = await findMeeting(tx, id);
      if (!meeting) throw unavailable();
      const member = await findActiveWorkspaceMembership(tx, principal.userId, meeting.workspaceId);
      const role = await meetingRole(tx, id);
      authorize(
        {
          action: 'meeting.read',
          principal,
          workspaceId: meeting.workspaceId,
          meetingId: id,
          membership: member ? { userId: member.userId, active: true } : null,
          meetingRole: role,
          status: meeting.status,
        },
        unavailable(),
      );
      if (!role) throw unavailable();
      return view(meeting, role);
    },
  );
}

export async function listMeetings(
  database: PrismaClient,
  principal: AuthPrincipal,
  workspaceId: string,
  cursor: string | null,
  limit: number,
  status: Status | null,
) {
  return withAuthorizationContext(
    database,
    { kind: 'registered', principal, workspaceId },
    async (tx) => {
      const member = await findActiveWorkspaceMembership(tx, principal.userId, workspaceId);
      if (!member) throw new AppError(404, 'NOT_FOUND', 'Workspace not found.');
      authorize(
        {
          action: 'meeting.list',
          principal,
          workspaceId,
          type: member.workspace.type,
          membership: { userId: member.userId, role: member.role, active: true },
        },
        new AppError(404, 'NOT_FOUND', 'Workspace not found.'),
      );
      if (cursor) {
        const anchor = await tx.meeting.findFirst({
          where: { id: cursor, workspaceId, ...(status ? { status } : {}) },
          select: { id: true },
        });
        if (!anchor) throw new AppError(400, 'BAD_REQUEST', 'Invalid meeting cursor.');
      }
      const rows = await listWorkspaceMeetings(tx, workspaceId, limit, cursor, status);
      const items = await Promise.all(
        rows.slice(0, limit).map(async (row) => {
          const role = await meetingRole(tx, row.id);
          if (!role) throw unavailable();
          return view(row, role);
        }),
      );
      return { meetings: items, nextCursor: rows.length > limit ? rows[limit - 1]!.id : null };
    },
  );
}

export async function updateMeeting(
  database: PrismaClient,
  principal: AuthPrincipal,
  id: string,
  patch: MeetingPatch,
) {
  return withAuthorizationContext(
    database,
    { kind: 'registered', principal, meetingId: id },
    async (tx) => {
      const locked = await tx.$queryRaw<{ id: string; workspaceId: string }[]>`
      SELECT id,"workspaceId" FROM vaartiva_lock_meeting(${id}::uuid)`;
      if (!locked[0]) throw unavailable();
      const current = await findMeeting(tx, id);
      if (!current) throw unavailable();
      const member = await findActiveWorkspaceMembership(tx, principal.userId, current.workspaceId);
      const role = await meetingRole(tx, id);
      authorize(
        {
          action: 'meeting.update',
          principal,
          workspaceId: current.workspaceId,
          meetingId: id,
          membership: member ? { userId: member.userId, active: true } : null,
          meetingRole: role,
          status: current.status,
        },
        current.status === 'SCHEDULED'
          ? unavailable()
          : new AppError(
              409,
              'MEETING_STATE_CONFLICT',
              'Meeting metadata can no longer be changed.',
            ),
      );
      if (current.version !== patch.expectedVersion)
        throw new AppError(409, 'MEETING_VERSION_CONFLICT', 'Meeting version has changed.');
      const changed =
        (patch.title !== undefined && patch.title !== current.title) ||
        (patch.description !== undefined && patch.description !== current.description) ||
        (patch.scheduledAt !== undefined &&
          patch.scheduledAt?.getTime() !== current.scheduledAt?.getTime());
      if (!changed) return view(current, role!);
      const data = {
        ...(patch.title !== undefined ? { title: patch.title } : {}),
        ...(patch.description !== undefined ? { description: patch.description } : {}),
        ...(patch.scheduledAt !== undefined ? { scheduledAt: patch.scheduledAt } : {}),
      };
      const updated = await tx.meeting.updateMany({
        where: {
          id,
          workspaceId: current.workspaceId,
          version: patch.expectedVersion,
          status: 'SCHEDULED',
        },
        data,
      });
      if (updated.count !== 1)
        throw new AppError(409, 'MEETING_VERSION_CONFLICT', 'Meeting version has changed.');
      const result = await findMeeting(tx, id);
      if (!result) throw unavailable();
      const fields = [
        ...(patch.title !== undefined && patch.title !== current.title ? ['title'] : []),
        ...(patch.description !== undefined && patch.description !== current.description
          ? ['description']
          : []),
        ...(patch.scheduledAt !== undefined &&
        patch.scheduledAt?.getTime() !== current.scheduledAt?.getTime()
          ? ['scheduledAt']
          : []),
      ];
      await recordAccessChange(tx, {
        workspaceId: current.workspaceId,
        meetingId: id,
        actorUserId: principal.userId,
        actorMembershipId: member!.id,
        action: 'meeting.updated',
        targetType: 'meeting',
        targetId: id,
        previousValue: `version:${current.version}`,
        resultingValue: `version:${result.version};fields:${fields.join(',')}`,
      });
      return view(result, role!);
    },
  );
}

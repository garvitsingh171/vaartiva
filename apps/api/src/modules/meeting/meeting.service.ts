import { sessionOverview } from './session-overview.js';
import { randomUUID } from 'node:crypto';
import { Prisma } from '../../database/generated/prisma/client.js';
import type { PrismaClient } from '../../database/client.js';
import type { AuthPrincipal } from '../../auth/require-auth.js';
import { authorize } from '../../authorization/policy.js';
import { withAuthorizationContext } from '../../database/authorization-context.js';
import { findActiveWorkspaceMembership } from '../../database/repositories/workspace.repository.js';
import {
  findMeeting,
  meetingListWhere,
  listWorkspaceMeetings,
} from '../../database/repositories/meeting.repository.js';
import { AppError } from '../../middleware/app-error.js';
import { generateOccurrences, type ScheduleInput } from './meeting-schedule.js';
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
  schedule?: ScheduleInput;
  requirePasscode?: boolean;
};
export type MeetingPatch = Partial<MeetingInput> & { expectedVersion: number };

function unavailable(): AppError {
  return new AppError(404, 'NOT_FOUND', 'Meeting not found.');
}

function view(
  row: MeetingRecord,
  role: MeetingRole,
  organizerName: string | null,
  meetingType: 'INSTANT' | 'SCHEDULED' | 'RECURRING' = row.scheduledAt ? 'SCHEDULED' : 'INSTANT',
) {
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
    meetingType,
    organizerName,
  };
}

async function organizerNames(tx: Prisma.TransactionClient, membershipIds: string[]) {
  if (!membershipIds.length) return new Map<string, string>();
  const members = await tx.workspaceMember.findMany({
    where: { id: { in: membershipIds } },
    select: { id: true, user: { select: { displayName: true } } },
  });
  return new Map(members.map((member) => [member.id, member.user.displayName]));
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
  const occurrences = input.schedule ? generateOccurrences(input.schedule) : [];
  const scheduledAt = occurrences[0]?.startsAt ?? input.scheduledAt ?? null;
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
          ${input.title},${input.description ?? null},${scheduledAt}::timestamptz,
          ${credentials.meetingId},${credentials.tokenDigest},${requirePasscode},${passcodeHash})`;
          const meeting = await findMeeting(tx, id);
          if (!meeting) throw unavailable();
          await tx.meetingParticipant.create({
            data: { workspaceId, meetingId: id, workspaceMemberId: member.id, role: 'HOST' },
            select: { id: true },
          });
          if (input.schedule) {
            const scheduleId = randomUUID();
            await tx.meetingSchedule.create({
              data: {
                id: scheduleId,
                workspaceId,
                meetingId: id,
                localDate: input.schedule.localDate,
                localTime: input.schedule.localTime,
                timezone: input.schedule.timezone,
                disambiguation: input.schedule.disambiguation,
                durationMinutes: input.schedule.durationMinutes,
                recurrence: input.schedule.recurrence ?? undefined,
              },
              select: { id: true },
            });
            await tx.meetingOccurrence.createMany({
              data: occurrences.map((item) => ({
                id: randomUUID(),
                workspaceId,
                meetingId: id,
                scheduleId,
                recurrenceKey: item.recurrenceKey,
                startsAt: item.startsAt,
                endsAt: item.endsAt,
              })),
            });
          }
          await recordAccessChange(tx, {
            workspaceId,
            meetingId: id,
            actorUserId: principal.userId,
            actorMembershipId: member.id,
            action: input.schedule
              ? input.schedule.recurrence
                ? 'meeting.series.created'
                : 'meeting.scheduled'
              : 'meeting.created',
            targetType: 'meeting',
            targetId: id,
            resultingValue: 'version:1',
          });
          return {
            ...view(
              meeting,
              'HOST',
              (await organizerNames(tx, [member.id])).get(member.id) ?? null,
              input.schedule ? (input.schedule.recurrence ? 'RECURRING' : 'SCHEDULED') : 'INSTANT',
            ),
            ...(input.schedule
              ? {
                  schedule: input.schedule,
                  occurrences: occurrences.map((item) => ({
                    recurrenceKey: item.recurrenceKey,
                    startsAt: item.startsAt.toISOString(),
                    endsAt: item.endsAt.toISOString(),
                  })),
                }
              : {}),
          };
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
      const organizerName =
        (await organizerNames(tx, [meeting.createdByMembershipId])).get(
          meeting.createdByMembershipId,
        ) ?? null;
      const schedule = await tx.meetingSchedule.findUnique({
        where: { meetingId: id },
        select: {
          id: true,
          localDate: true,
          localTime: true,
          timezone: true,
          durationMinutes: true,
          recurrence: true,
          version: true,
          cancelledAt: true,
        },
      });
      const session = await sessionOverview(tx, id);
      if (!schedule) return { ...view(meeting, role, organizerName), session };
      const occurrences = await tx.meetingOccurrence.findMany({
        where: { meetingId: id },
        orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
        take: 100,
        select: {
          id: true,
          recurrenceKey: true,
          startsAt: true,
          endsAt: true,
          status: true,
          version: true,
          overriddenAt: true,
        },
      });
      return {
        session,
        ...view(meeting, role, organizerName, schedule.recurrence ? 'RECURRING' : 'SCHEDULED'),
        schedule: { ...schedule, cancelledAt: schedule.cancelledAt?.toISOString() ?? null },
        occurrences: occurrences.map((row) => ({
          ...row,
          startsAt: row.startsAt.toISOString(),
          endsAt: row.endsAt.toISOString(),
          overriddenAt: row.overriddenAt?.toISOString() ?? null,
        })),
      };
    },
  );
}

export async function getMeetingOccurrence(
  database: PrismaClient,
  principal: AuthPrincipal,
  meetingId: string,
  occurrenceId: string,
) {
  return withAuthorizationContext(
    database,
    { kind: 'registered', principal, meetingId },
    async (tx) => {
      const meeting = await findMeeting(tx, meetingId);
      if (!meeting) throw unavailable();
      const member = await findActiveWorkspaceMembership(tx, principal.userId, meeting.workspaceId);
      const role = await meetingRole(tx, meetingId);
      authorize(
        {
          action: 'meeting.read',
          principal,
          workspaceId: meeting.workspaceId,
          meetingId,
          membership: member ? { userId: member.userId, active: true } : null,
          meetingRole: role,
          status: meeting.status,
        },
        unavailable(),
      );
      const row = await tx.meetingOccurrence.findFirst({
        where: { id: occurrenceId, meetingId, workspaceId: meeting.workspaceId },
      });
      if (!row) throw unavailable();
      return {
        id: row.id,
        meetingId,
        session: await sessionOverview(tx, meetingId, undefined, occurrenceId),
        recurrenceKey: row.recurrenceKey,
        startsAt: row.startsAt.toISOString(),
        endsAt: row.endsAt.toISOString(),
        status: row.status,
        version: row.version,
        overriddenAt: row.overriddenAt?.toISOString() ?? null,
      };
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
  options: {
    search?: string | null;
    scope?: 'all' | 'upcoming' | 'active' | 'previous';
    sort?: 'newest' | 'oldest';
  } = {},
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
      const now = new Date();
      if (cursor) {
        const anchor = await tx.meeting.findFirst({
          where: { id: cursor, ...meetingListWhere(workspaceId, status, options, now) },
          select: { id: true },
        });
        if (!anchor) throw new AppError(400, 'BAD_REQUEST', 'Invalid meeting cursor.');
      }
      const rows = await listWorkspaceMeetings(
        tx,
        workspaceId,
        limit,
        cursor,
        status,
        options,
        now,
      );
      const page = rows.slice(0, limit);
      const roles = page.length
        ? await tx.$queryRaw<{ id: string; role: MeetingRole | null; present: boolean | null }[]>`
            SELECT m.id,vaartiva_meeting_role(m.id) AS role, (SELECT present FROM vaartiva_call_clock(m.id,NULL)) AS present FROM meetings m
            WHERE m.id IN (${Prisma.join(page.map((row) => Prisma.sql`${row.id}::uuid`))})`
        : [];
      const roleById = new Map(roles.map((row) => [row.id, row]));
      const schedules = page.length
        ? await tx.meetingSchedule.findMany({
            where: { meetingId: { in: page.map((row) => row.id) } },
            select: { meetingId: true, recurrence: true },
          })
        : [];
      const scheduleByMeeting = new Map(schedules.map((row) => [row.meetingId, row]));
      const names = await organizerNames(
        tx,
        page.map((row) => row.createdByMembershipId),
      );
      const items = page.map((row) => {
        const access = roleById.get(row.id);
        const role = access?.role;
        if (!role) throw unavailable();
        const schedule = scheduleByMeeting.get(row.id);
        return {
          ...view(
            row,
            role,
            names.get(row.createdByMembershipId) ?? null,
            schedule
              ? schedule.recurrence
                ? 'RECURRING'
                : 'SCHEDULED'
              : row.scheduledAt
                ? 'SCHEDULED'
                : 'INSTANT',
          ),
          hasConnections: access.present === true,
        };
      });
      return { meetings: items, nextCursor: rows.length > limit ? rows[limit - 1]!.id : null };
    },
  );
}

export async function listUpcomingOccurrences(
  database: PrismaClient,
  principal: AuthPrincipal,
  workspaceId: string,
  from: Date,
  to: Date,
  limit: number,
  cursor: string | null,
) {
  return withAuthorizationContext(
    database,
    { kind: 'registered', principal, workspaceId },
    async (tx) => {
      const member = await findActiveWorkspaceMembership(tx, principal.userId, workspaceId);
      if (!member) throw unavailable();
      authorize(
        {
          action: 'meeting.list',
          principal,
          workspaceId,
          type: member.workspace.type,
          membership: { userId: member.userId, role: member.role, active: true },
        },
        unavailable(),
      );
      const anchor = cursor
        ? await tx.meetingOccurrence.findFirst({
            where: {
              id: cursor,
              workspaceId,
              status: 'SCHEDULED',
              startsAt: { gte: from, lt: to },
            },
            select: { id: true, startsAt: true },
          })
        : null;
      if (cursor && !anchor) throw new AppError(400, 'BAD_REQUEST', 'Invalid upcoming cursor.');
      const rows = await tx.meetingOccurrence.findMany({
        where: {
          workspaceId,
          status: 'SCHEDULED',
          startsAt: { gte: from, lt: to },
          ...(anchor
            ? {
                OR: [
                  { startsAt: { gt: anchor.startsAt } },
                  { startsAt: anchor.startsAt, id: { gt: anchor.id } },
                ],
              }
            : {}),
        },
        orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
        take: limit + 1,
        select: {
          id: true,
          meetingId: true,
          recurrenceKey: true,
          startsAt: true,
          endsAt: true,
          meeting: { select: { title: true, status: true, publicMeetingId: true } },
          schedule: { select: { timezone: true, cancelledAt: true } },
        },
      });
      return {
        occurrences: rows
          .slice(0, limit)
          .filter((row) => !row.schedule.cancelledAt && row.meeting.status !== 'CANCELLED')
          .map((row) => ({
            id: row.id,
            meetingId: row.meetingId,
            title: row.meeting.title,
            publicMeetingId: row.meeting.publicMeetingId,
            recurrenceKey: row.recurrenceKey,
            timezone: row.schedule.timezone,
            startsAt: row.startsAt.toISOString(),
            endsAt: row.endsAt.toISOString(),
          })),
        nextCursor: rows.length > limit ? rows[limit - 1]!.id : null,
      };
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
      const organizerName =
        (await organizerNames(tx, [current.createdByMembershipId])).get(
          current.createdByMembershipId,
        ) ?? null;
      const schedule = await tx.meetingSchedule.findUnique({
        where: { meetingId: id },
        select: { recurrence: true },
      });
      const meetingType = schedule ? (schedule.recurrence ? 'RECURRING' : 'SCHEDULED') : undefined;
      if (patch.scheduledAt !== undefined && schedule)
        throw new AppError(
          409,
          'MEETING_STATE_CONFLICT',
          'Use the schedule or occurrence endpoint to change a scheduled time.',
        );
      const changed =
        (patch.title !== undefined && patch.title !== current.title) ||
        (patch.description !== undefined && patch.description !== current.description) ||
        (patch.scheduledAt !== undefined &&
          patch.scheduledAt?.getTime() !== current.scheduledAt?.getTime());
      if (!changed) return view(current, role!, organizerName, meetingType);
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
      return view(result, role!, organizerName, meetingType);
    },
  );
}

export async function changeOccurrence(
  database: PrismaClient,
  principal: AuthPrincipal,
  meetingId: string,
  occurrenceId: string,
  expectedVersion: number,
  schedule: ScheduleInput | null,
) {
  const candidate = schedule
    ? generateOccurrences({ ...schedule, recurrence: undefined })[0]
    : null;
  return withAuthorizationContext(
    database,
    { kind: 'registered', principal, meetingId },
    async (tx) => {
      await tx.$queryRaw`SELECT id FROM vaartiva_lock_meeting(${meetingId}::uuid)`;
      const meeting = await findMeeting(tx, meetingId);
      if (!meeting) throw unavailable();
      const member = await findActiveWorkspaceMembership(tx, principal.userId, meeting.workspaceId);
      const role = await meetingRole(tx, meetingId);
      authorize(
        {
          action: 'meeting.schedule',
          principal,
          workspaceId: meeting.workspaceId,
          meetingId,
          membership: member ? { userId: member.userId, active: true } : null,
          meetingRole: role,
          status: meeting.status,
        },
        unavailable(),
      );
      const current = await tx.meetingOccurrence.findFirst({
        where: { id: occurrenceId, meetingId, workspaceId: meeting.workspaceId },
      });
      if (!current) throw unavailable();
      if (current.version !== expectedVersion)
        throw new AppError(409, 'MEETING_VERSION_CONFLICT', 'Occurrence version has changed.');
      if (current.status !== 'SCHEDULED' || current.startsAt <= new Date())
        throw new AppError(409, 'MEETING_STATE_CONFLICT', 'Occurrence cannot be changed.');
      const activeSessions = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM vaartiva_active_occurrences(${meetingId}::uuid)`;
      if (activeSessions.some((row) => row.id === occurrenceId))
        throw new AppError(409, 'MEETING_STATE_CONFLICT', 'Active occurrence cannot be changed.');
      if (candidate) {
        const overlap = await tx.meetingOccurrence.findFirst({
          where: {
            meetingId,
            id: { not: occurrenceId },
            status: 'SCHEDULED',
            startsAt: { lt: candidate.endsAt },
            endsAt: { gt: candidate.startsAt },
          },
          select: { id: true },
        });
        if (overlap)
          throw new AppError(409, 'MEETING_STATE_CONFLICT', 'Occurrence overlaps another meeting.');
      }
      const update = await tx.meetingOccurrence.updateMany({
        where: {
          id: occurrenceId,
          meetingId,
          workspaceId: meeting.workspaceId,
          version: expectedVersion,
          status: 'SCHEDULED',
        },
        data: candidate
          ? { startsAt: candidate.startsAt, endsAt: candidate.endsAt, overriddenAt: new Date() }
          : { status: 'CANCELLED', cancelledAt: new Date() },
      });
      if (update.count !== 1)
        throw new AppError(409, 'MEETING_VERSION_CONFLICT', 'Occurrence version has changed.');
      if (meeting.status === 'SCHEDULED') {
        const next = await tx.meetingOccurrence.findFirst({
          where: { meetingId, status: 'SCHEDULED' },
          orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
          select: { startsAt: true },
        });
        let cancelledOneTime = false;
        if (!next && !candidate) {
          const series = await tx.meetingSchedule.findUniqueOrThrow({ where: { meetingId } });
          if (!series.recurrence) {
            await tx.meetingSchedule.update({
              where: { id: series.id },
              data: { cancelledAt: new Date() },
            });
            await tx.$executeRaw`CALL vaartiva_cancel_scheduled_meeting(${meetingId}::uuid)`;
            cancelledOneTime = true;
          }
        }
        if (!cancelledOneTime)
          await tx.meeting.updateMany({
            where: { id: meetingId },
            data: { scheduledAt: next?.startsAt ?? null },
          });
      }
      await recordAccessChange(tx, {
        workspaceId: meeting.workspaceId,
        meetingId,
        actorUserId: principal.userId,
        actorMembershipId: member!.id,
        action: candidate ? 'meeting.occurrence.updated' : 'meeting.occurrence.cancelled',
        targetType: 'meeting_occurrence',
        targetId: occurrenceId,
        previousValue: `version:${expectedVersion}`,
        resultingValue: `version:${expectedVersion + 1}`,
      });
      const result = await tx.meetingOccurrence.findUniqueOrThrow({ where: { id: occurrenceId } });
      return {
        id: result.id,
        meetingId,
        recurrenceKey: result.recurrenceKey,
        startsAt: result.startsAt.toISOString(),
        endsAt: result.endsAt.toISOString(),
        status: result.status,
        version: result.version,
      };
    },
  );
}

export async function changeSeries(
  database: PrismaClient,
  principal: AuthPrincipal,
  meetingId: string,
  expectedVersion: number,
  schedule: ScheduleInput | null,
) {
  const generated = schedule ? generateOccurrences(schedule) : [];
  return withAuthorizationContext(
    database,
    { kind: 'registered', principal, meetingId },
    async (tx) => {
      await tx.$queryRaw`SELECT id FROM vaartiva_lock_meeting(${meetingId}::uuid)`;
      const meeting = await findMeeting(tx, meetingId);
      if (!meeting) throw unavailable();
      const member = await findActiveWorkspaceMembership(tx, principal.userId, meeting.workspaceId);
      const role = await meetingRole(tx, meetingId);
      authorize(
        {
          action: 'meeting.schedule',
          principal,
          workspaceId: meeting.workspaceId,
          meetingId,
          membership: member ? { userId: member.userId, active: true } : null,
          meetingRole: role,
          status: meeting.status,
        },
        unavailable(),
      );
      const current = await tx.meetingSchedule.findUnique({ where: { meetingId } });
      if (!current) throw unavailable();
      if (current.cancelledAt)
        throw new AppError(409, 'MEETING_STATE_CONFLICT', 'Series is cancelled.');
      if (current.version !== expectedVersion)
        throw new AppError(409, 'MEETING_VERSION_CONFLICT', 'Schedule version has changed.');
      if (!current.recurrence && schedule?.recurrence)
        throw new AppError(
          409,
          'MEETING_STATE_CONFLICT',
          'A one-time meeting cannot become a series.',
        );
      const now = new Date();
      const existing = await tx.meetingOccurrence.findMany({
        where: { scheduleId: current.id },
        orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
      });
      const activeSessions = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM vaartiva_active_occurrences(${meetingId}::uuid)`;
      const activeIds = new Set(activeSessions.map((row) => row.id));
      if (schedule) {
        const generatedByKey = new Map(generated.map((item) => [item.recurrenceKey, item]));
        const existingKeys = new Set(existing.map((item) => item.recurrenceKey));
        for (const occurrence of existing) {
          if (
            occurrence.startsAt <= now ||
            occurrence.status !== 'SCHEDULED' ||
            occurrence.overriddenAt
          )
            continue;
          if (activeIds.has(occurrence.id)) continue;
          const replacement = generatedByKey.get(occurrence.recurrenceKey);
          if (!replacement) {
            await tx.meetingOccurrence.update({
              where: { id: occurrence.id },
              data: { status: 'CANCELLED', cancelledAt: now },
            });
          } else if (
            replacement.startsAt.getTime() !== occurrence.startsAt.getTime() ||
            replacement.endsAt.getTime() !== occurrence.endsAt.getTime()
          ) {
            await tx.meetingOccurrence.update({
              where: { id: occurrence.id },
              data: { startsAt: replacement.startsAt, endsAt: replacement.endsAt },
            });
          }
        }
        for (const occurrence of generated) {
          if (existingKeys.has(occurrence.recurrenceKey) || occurrence.startsAt <= now) continue;
          await tx.meetingOccurrence.create({
            data: {
              workspaceId: meeting.workspaceId,
              meetingId,
              scheduleId: current.id,
              recurrenceKey: occurrence.recurrenceKey,
              startsAt: occurrence.startsAt,
              endsAt: occurrence.endsAt,
            },
          });
        }
      } else {
        await tx.meetingOccurrence.updateMany({
          where: {
            scheduleId: current.id,
            status: 'SCHEDULED',
            startsAt: { gt: now },
            ...(activeIds.size ? { id: { notIn: [...activeIds] } } : {}),
          },
          data: { status: 'CANCELLED', cancelledAt: now },
        });
      }
      if (schedule) {
        const future = await tx.meetingOccurrence.findMany({
          where: { meetingId, status: 'SCHEDULED', endsAt: { gt: now } },
          orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
          select: { startsAt: true, endsAt: true },
        });
        if (!future.some((item) => item.startsAt > now))
          throw new AppError(400, 'BAD_REQUEST', 'Updated schedule needs a future occurrence.');
        for (let index = 1; index < future.length; index++) {
          if (future[index]!.startsAt < future[index - 1]!.endsAt)
            throw new AppError(
              409,
              'MEETING_STATE_CONFLICT',
              'Schedule overlaps an existing occurrence.',
            );
        }
      }
      const changed = await tx.meetingSchedule.updateMany({
        where: { id: current.id, version: expectedVersion, cancelledAt: null },
        data: schedule
          ? {
              localDate: schedule.localDate,
              localTime: schedule.localTime,
              timezone: schedule.timezone,
              disambiguation: schedule.disambiguation ?? null,
              durationMinutes: schedule.durationMinutes,
              recurrence: schedule.recurrence ?? Prisma.DbNull,
            }
          : { cancelledAt: now },
      });
      if (changed.count !== 1)
        throw new AppError(409, 'MEETING_VERSION_CONFLICT', 'Schedule version has changed.');
      if (schedule && meeting.status === 'SCHEDULED') {
        const next = await tx.meetingOccurrence.findFirst({
          where: { meetingId, status: 'SCHEDULED' },
          orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
          select: { startsAt: true },
        });
        await tx.meeting.updateMany({
          where: { id: meetingId },
          data: { scheduledAt: next?.startsAt ?? null },
        });
      }
      if (!schedule && meeting.status === 'SCHEDULED') {
        await tx.$executeRaw`CALL vaartiva_cancel_scheduled_meeting(${meetingId}::uuid)`;
      }
      await recordAccessChange(tx, {
        workspaceId: meeting.workspaceId,
        meetingId,
        actorUserId: principal.userId,
        actorMembershipId: member!.id,
        action: schedule ? 'meeting.schedule.updated' : 'meeting.schedule.cancelled',
        targetType: 'meeting_schedule',
        targetId: current.id,
        previousValue: `version:${expectedVersion}`,
        resultingValue: `version:${expectedVersion + 1}`,
      });
      return {
        id: current.id,
        meetingId,
        version: expectedVersion + 1,
        status: schedule ? 'SCHEDULED' : 'CANCELLED',
      };
    },
  );
}

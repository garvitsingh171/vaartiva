import { randomUUID, createHash } from 'node:crypto';
import {
  taskStatuses,
  taskTransitions,
  type TaskStatus,
  type TaskPriority,
  type Task,
} from '@vaartiva/contracts/tasks';
import type { Prisma } from '../../database/generated/prisma/client.js';
import type { PrismaClient } from '../../database/client.js';
import type { AuthPrincipal } from '../../auth/require-auth.js';
import { withAuthorizationContext } from '../../database/authorization-context.js';
import { findActiveWorkspaceMembership } from '../../database/repositories/workspace.repository.js';
import { authorize, evaluatePolicy } from '../../authorization/policy.js';
import { AppError } from '../../middleware/app-error.js';
import { recordAccessChange } from '../access/audit.js';
import { contextFor } from '../meeting/agenda.service.js';
import { publishAgendaEvent } from '../meeting/agenda.events.js';

export type TaskScope = { workspaceId: string; meetingId?: string; occurrenceId?: string };
export type TaskFields = {
  title: string;
  description: string | null;
  priority: TaskPriority;
  dueAt: Date | null;
  assigneeMembershipId: string | null;
  decisionId: string | null;
  agendaItemId: string | null;
};
export type TaskQuery = {
  status?: TaskStatus;
  priority?: TaskPriority;
  assigneeMembershipId?: string;
  creatorMembershipId?: string;
  q?: string;
  overdue?: boolean;
  upcoming?: boolean;
  dueFrom?: Date;
  dueTo?: Date;
  archived?: boolean;
  offset: number;
};
const unavailable = () => new AppError(404, 'NOT_FOUND', 'Tasks unavailable.');
const conflict = () =>
  new AppError(409, 'CONFLICT', 'The board changed. Refresh and review your change.');
const include = {
  assignee: { select: { id: true, removedAt: true, user: { select: { displayName: true } } } },
} as const;
type Row = Prisma.WorkspaceTaskGetPayload<{ include: typeof include }>;
async function factsFor(tx: Prisma.TransactionClient, principal: AuthPrincipal, scope: TaskScope) {
  const membership = await findActiveWorkspaceMembership(tx, principal.userId, scope.workspaceId);
  if (!membership) throw unavailable();
  const facts = scope.meetingId
    ? await contextFor(tx, principal, scope.meetingId, scope.occurrenceId, 'decision.read')
    : null;
  if (facts && (facts.meeting.workspaceId !== scope.workspaceId || !facts.role))
    throw unavailable();
  const policy = {
    principal,
    workspaceId: scope.workspaceId,
    meetingId: scope.meetingId ?? null,
    membership: { ...membership, active: true },
    meetingRole: facts?.role ?? null,
  };
  authorize({ ...policy, action: 'task.read' }, unavailable());
  return {
    policy,
    membership,
    manage: evaluatePolicy({ ...policy, action: 'task.manage' }).allowed,
  };
}
type Facts = Awaited<ReturnType<typeof factsFor>>;
function capabilities(facts: Facts, row: Row) {
  const data = {
    ...facts.policy,
    creatorMembershipId: row.creatorMembershipId,
    assigneeMembershipId: row.assigneeMembershipId,
    taskStatus: row.status,
  };
  return {
    update: !row.archivedAt && evaluatePolicy({ ...data, action: 'task.update' }).allowed,
    manage: !row.archivedAt && facts.manage,
    transition: !row.archivedAt && evaluatePolicy({ ...data, action: 'task.transition' }).allowed,
  };
}
function view(row: Row, facts: Facts): Task {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    meetingId: row.meetingId,
    occurrenceId: row.occurrenceId,
    title: row.title,
    description: row.description,
    status: row.status as TaskStatus,
    priority: row.priority as TaskPriority,
    creatorMembershipId: row.creatorMembershipId,
    assigneeMembershipId: row.assigneeMembershipId,
    assignee: row.assignee
      ? {
          id: row.assignee.id,
          name: row.assignee.user.displayName,
          active: row.assignee.removedAt === null,
        }
      : null,
    decisionId: row.decisionId,
    agendaItemId: row.agendaItemId,
    position: row.position,
    revision: row.revision,
    dueAt: row.dueAt?.toISOString() ?? null,
    completedAt: row.completedAt?.toISOString() ?? null,
    archivedAt: row.archivedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    capabilities: capabilities(facts, row),
  };
}
function whereScope(scope: TaskScope) {
  return {
    workspaceId: scope.workspaceId,
    meetingId: scope.meetingId ?? null,
    occurrenceId: scope.occurrenceId ?? null,
  };
}
async function lock(tx: Prisma.TransactionClient, scope: TaskScope) {
  const key = `tasks:${scope.workspaceId}:${scope.meetingId ?? 'workspace'}:${scope.occurrenceId ?? 'meeting'}`;
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key},0)) IS NULL AS locked`;
}
async function validateLinks(
  tx: Prisma.TransactionClient,
  scope: TaskScope,
  fields: Partial<TaskFields>,
) {
  if (fields.assigneeMembershipId) {
    const member = await tx.workspaceMember.findFirst({
      where: { id: fields.assigneeMembershipId, workspaceId: scope.workspaceId, removedAt: null },
      select: { id: true },
    });
    if (
      !member ||
      (scope.meetingId &&
        !(await tx.meetingParticipant.findFirst({
          where: { meetingId: scope.meetingId, workspaceMemberId: member.id },
          select: { id: true },
        })))
    )
      throw new AppError(
        400,
        'INVALID_ASSIGNEE',
        'Choose an active member with access to this task scope.',
      );
  }
  if (
    fields.decisionId &&
    (!scope.meetingId ||
      !(await tx.meetingDecision.findFirst({
        where: {
          id: fields.decisionId,
          workspaceId: scope.workspaceId,
          meetingId: scope.meetingId,
          occurrenceId: scope.occurrenceId ?? null,
          archivedAt: null,
        },
        select: { id: true },
      })))
  )
    throw new AppError(
      400,
      'INVALID_DECISION',
      'Choose an accessible decision from this meeting occurrence.',
    );
  if (
    fields.agendaItemId &&
    (!scope.meetingId ||
      !(await tx.agendaItem.findFirst({
        where: {
          id: fields.agendaItemId,
          workspaceId: scope.workspaceId,
          meetingId: scope.meetingId,
          agenda: { occurrenceId: scope.occurrenceId ?? null },
        },
        select: { id: true },
      })))
  )
    throw new AppError(
      400,
      'INVALID_AGENDA_ITEM',
      'Choose an agenda item from this meeting occurrence.',
    );
}
async function audit(
  tx: Prisma.TransactionClient,
  principal: AuthPrincipal,
  scope: TaskScope,
  facts: Facts,
  row: Row,
  action: string,
) {
  await recordAccessChange(tx, {
    workspaceId: scope.workspaceId,
    ...(scope.meetingId ? { meetingId: scope.meetingId } : {}),
    actorUserId: principal.userId,
    actorMembershipId: facts.membership.id,
    action,
    targetType: 'workspace_task',
    targetId: row.id,
    resultingValue: `revision:${row.revision}`,
  });
}
export function changed(scope: TaskScope, row: Task) {
  // Workspace streams use the existing authorized invalidation bus with workspace ID as scope key.
  publishAgendaEvent({
    type: 'task.changed',
    meetingId: scope.meetingId ?? scope.workspaceId,
    occurrenceId: scope.occurrenceId ?? null,
    revision: row.revision,
    itemId: row.id,
  });
  return row;
}
export function listTasks(
  database: PrismaClient,
  principal: AuthPrincipal,
  scope: TaskScope,
  query: TaskQuery,
) {
  return withAuthorizationContext(
    database,
    { kind: 'registered', principal, ...scope },
    async (tx) => {
      const facts = await factsFor(tx, principal, scope);
      const where: Prisma.WorkspaceTaskWhereInput = {
        ...whereScope(scope),
        archivedAt: query.archived ? { not: null } : null,
        ...(query.priority ? { priority: query.priority } : {}),
        ...(query.assigneeMembershipId
          ? {
              assigneeMembershipId:
                query.assigneeMembershipId === 'unassigned' ? null : query.assigneeMembershipId,
            }
          : {}),
        ...(query.creatorMembershipId ? { creatorMembershipId: query.creatorMembershipId } : {}),
        ...(query.q
          ? {
              OR: [
                { title: { contains: query.q, mode: 'insensitive' } },
                { description: { contains: query.q, mode: 'insensitive' } },
              ],
            }
          : {}),
        ...(query.dueFrom || query.dueTo || query.overdue || query.upcoming
          ? {
              dueAt: {
                ...(query.dueFrom ? { gte: query.dueFrom } : {}),
                ...(query.dueTo ? { lte: query.dueTo } : {}),
                ...(query.overdue ? { lt: new Date() } : {}),
                ...(query.upcoming ? { gte: new Date() } : {}),
              },
            }
          : {}),
        ...(query.overdue || query.upcoming ? { status: { notIn: ['DONE', 'CANCELED'] } } : {}),
      };
      const groups = await tx.workspaceTask.groupBy({ by: ['status'], where, _count: true });
      const rows = await tx.workspaceTask.findMany({
        where: { AND: [where, ...(query.status ? [{ status: query.status }] : [])] },
        include,
        orderBy: [{ status: 'asc' }, { position: 'asc' }, { id: 'asc' }],
        skip: query.offset,
        take: 51,
      });
      const members = facts.manage
        ? await tx.workspaceMember.findMany({
            where: {
              workspaceId: scope.workspaceId,
              removedAt: null,
              ...(scope.meetingId
                ? { meetingParticipation: { some: { meetingId: scope.meetingId } } }
                : {}),
            },
            select: { id: true, user: { select: { displayName: true } } },
            take: 100,
            orderBy: { id: 'asc' },
          })
        : [];
      return {
        tasks: rows.slice(0, 50).map((row) => view(row, facts)),
        nextOffset: rows.length > 50 ? query.offset + 50 : null,
        counts: Object.fromEntries(
          taskStatuses.map((status) => [
            status,
            groups.find((group) => group.status === status)?._count ?? 0,
          ]),
        ),
        capabilities: { create: true, manage: facts.manage },
        members: members.map((member) => ({ id: member.id, name: member.user.displayName })),
        myMembershipId: facts.membership.id,
      };
    },
  );
}
export function getTask(
  database: PrismaClient,
  principal: AuthPrincipal,
  scope: TaskScope,
  taskId: string,
) {
  return withAuthorizationContext(
    database,
    { kind: 'registered', principal, ...scope },
    async (tx) => {
      const facts = await factsFor(tx, principal, scope);
      const row = await tx.workspaceTask.findFirst({
        where: { id: taskId, ...whereScope(scope) },
        include,
      });
      if (!row) throw unavailable();
      return view(row, facts);
    },
  );
}
/** Shared domain mutation for ordinary HTTP and atomic approved-action execution. */
export async function createTaskInTransaction(
  tx: Prisma.TransactionClient,
  principal: AuthPrincipal,
  scope: TaskScope,
  fields: TaskFields,
  requestId: string,
) {
  await lock(tx, scope);
  const facts = await factsFor(tx, principal, scope);
  authorize({ ...facts.policy, action: 'task.create' }, unavailable());
  if (!facts.manage && (fields.assigneeMembershipId || fields.priority !== 'MEDIUM'))
    throw new AppError(
      403,
      'FORBIDDEN',
      'Task management permission is required to assign or prioritize tasks.',
    );
  const digest = createHash('sha256')
    .update(
      JSON.stringify({
        ...fields,
        dueAt: fields.dueAt?.toISOString() ?? null,
        ...whereScope(scope),
      }),
    )
    .digest('hex');
  const prior = await tx.workspaceTask.findUnique({
    where: { workspaceId_requestId: { workspaceId: scope.workspaceId, requestId } },
    include,
  });
  if (prior) {
    if (prior.creatorMembershipId !== facts.membership.id || prior.requestDigest !== digest)
      throw conflict();
    return view(prior, facts);
  }
  if ((await tx.workspaceTask.count({ where: whereScope(scope) })) >= 500)
    throw new AppError(409, 'BOARD_FULL', 'This task scope contains the maximum 500 tasks.');
  await validateLinks(tx, scope, fields);
  const last = await tx.workspaceTask.aggregate({
    where: { ...whereScope(scope), status: 'TODO' },
    _max: { position: true },
  });
  const created = await tx.workspaceTask.create({
    data: {
      id: randomUUID(),
      ...whereScope(scope),
      ...fields,
      creatorMembershipId: facts.membership.id,
      requestId,
      requestDigest: digest,
      position: (last._max.position ?? -1) + 1,
    },
    include,
  });
  await audit(tx, principal, scope, facts, created, 'task.created');
  return view(created, facts);
}
export async function createTask(
  database: PrismaClient,
  principal: AuthPrincipal,
  scope: TaskScope,
  fields: TaskFields,
  requestId: string,
) {
  const row = await withAuthorizationContext(
    database,
    { kind: 'registered', principal, ...scope },
    (tx) => createTaskInTransaction(tx, principal, scope, fields, requestId),
  );
  return changed(scope, row);
}

export async function updateTask(
  database: PrismaClient,
  principal: AuthPrincipal,
  scope: TaskScope,
  taskId: string,
  input: Partial<TaskFields> & {
    expectedRevision: number;
    status?: TaskStatus;
    archive?: true;
    beforeTaskId?: string | null;
    expectedTargetRevision?: number;
  },
) {
  const row = await withAuthorizationContext(
    database,
    { kind: 'registered', principal, ...scope },
    async (tx) => {
      await lock(tx, scope);
      const facts = await factsFor(tx, principal, scope);
      const current = await tx.workspaceTask.findFirst({
        where: { id: taskId, ...whereScope(scope) },
        include,
      });
      if (!current) throw unavailable();
      if (current.revision !== input.expectedRevision || current.archivedAt) throw conflict();
      const { expectedRevision, status, archive, beforeTaskId, expectedTargetRevision, ...fields } =
        input;
      const caps = capabilities(facts, current);
      if (Object.keys(fields).length && !caps.update)
        throw new AppError(403, 'FORBIDDEN', 'You cannot edit this task.');
      if (
        (archive ||
          beforeTaskId !== undefined ||
          fields.priority !== undefined ||
          fields.assigneeMembershipId !== undefined) &&
        !facts.manage
      )
        throw new AppError(403, 'FORBIDDEN', 'Task management permission is required.');
      if (status !== undefined && status !== current.status) {
        if (!caps.transition)
          throw new AppError(403, 'FORBIDDEN', 'You cannot transition this task.');
        if (!taskTransitions[current.status as TaskStatus].includes(status))
          throw new AppError(409, 'INVALID_TRANSITION', 'Task status transition is not allowed.');
      }
      await validateLinks(tx, scope, fields);
      let position = current.position;
      if (beforeTaskId !== undefined) {
        const targetStatus = status ?? current.status;
        const column = await tx.workspaceTask.findMany({
          where: {
            ...whereScope(scope),
            status: targetStatus,
            archivedAt: null,
            id: { not: current.id },
          },
          orderBy: [{ position: 'asc' }, { id: 'asc' }],
          select: { id: true, revision: true, position: true },
        });
        const index =
          beforeTaskId === null
            ? column.length
            : column.findIndex((task) => task.id === beforeTaskId);
        if (
          index < 0 ||
          (beforeTaskId !== null && column[index]!.revision !== expectedTargetRevision)
        )
          throw conflict();
        column.splice(index, 0, { id: current.id, revision: expectedRevision, position: -1 });
        for (let i = 0; i < column.length; i++) {
          const task = column[i]!;
          if (task.id === current.id) position = i;
          else if (task.position !== i)
            await tx.workspaceTask.update({
              where: { id: task.id, revision: task.revision },
              data: { position: i, revision: { increment: 1 } },
            });
        }
      } else if (status && status !== current.status) {
        const last = await tx.workspaceTask.aggregate({
          where: { ...whereScope(scope), status },
          _max: { position: true },
        });
        // Assignees transition without management of other tasks. Stable ID resolves historical ties.
        position = (last._max.position ?? -1) + 1;
        if (!facts.manage) position = current.position;
      }
      const updated = await tx.workspaceTask.update({
        where: { id: taskId, revision: expectedRevision },
        data: {
          ...fields,
          ...(status ? { status, completedAt: status === 'DONE' ? new Date() : null } : {}),
          position,
          ...(archive ? { archivedAt: new Date() } : {}),
          revision: { increment: 1 },
        },
        include,
      });
      await audit(
        tx,
        principal,
        scope,
        facts,
        updated,
        archive
          ? 'task.archived'
          : status
            ? 'task.transitioned'
            : beforeTaskId !== undefined
              ? 'task.moved'
              : 'task.updated',
      );
      return view(updated, facts);
    },
  );
  return changed(scope, row);
}

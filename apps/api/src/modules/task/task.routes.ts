import { Router } from 'express';
import {
  taskPriorities,
  taskStatuses,
  type TaskPriority,
  type TaskStatus,
} from '@vaartiva/contracts/tasks';
import type { AuthInstance } from '../../auth/auth.js';
import { requireAuth, requireSameOrigin } from '../../auth/require-auth.js';
import type { PrismaClient } from '../../database/client.js';
import { AppError } from '../../middleware/app-error.js';
import { enforceRateLimit } from '../access/rate-limit.js';
import {
  id,
  object,
  title,
  description,
  occurrence,
  revision,
  streamAgendaEvents,
} from '../meeting/agenda.routes.js';
import { agendaEventKey } from '../meeting/agenda.events.js';
import {
  createTask,
  getTask,
  listTasks,
  updateTask,
  type TaskFields,
  type TaskQuery,
} from './task.service.js';

export function taskStatus(value: unknown): TaskStatus {
  if (typeof value !== 'string' || !taskStatuses.includes(value as TaskStatus))
    throw new AppError(400, 'BAD_REQUEST', 'Invalid task status.');
  return value as TaskStatus;
}
function priority(value: unknown): TaskPriority {
  if (typeof value !== 'string' || !taskPriorities.includes(value as TaskPriority))
    throw new AppError(400, 'BAD_REQUEST', 'Invalid task priority.');
  return value as TaskPriority;
}
export function instant(value: unknown): Date {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value) ||
    !Number.isFinite(Date.parse(value))
  )
    throw new AppError(400, 'BAD_REQUEST', 'Use an ISO timestamp with timezone.');
  const date = new Date(value);
  // Reject normalized impossible calendar dates, even when an offset is supplied.
  const day = value.slice(0, 10);
  if (new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) !== day)
    throw new AppError(400, 'BAD_REQUEST', 'Invalid calendar date.');
  return date;
}
export function taskFields(value: unknown, partial = false) {
  const data = object(value, [
    'title',
    'description',
    'priority',
    'assigneeMembershipId',
    'dueAt',
    'decisionId',
    'agendaItemId',
    'meetingId',
    'occurrenceId',
    ...(partial
      ? ['expectedRevision', 'status', 'archive', 'beforeTaskId', 'expectedTargetRevision']
      : ['requestId']),
  ]);
  const fields: Partial<TaskFields> = {};
  if (!partial || Object.hasOwn(data, 'title')) fields.title = title(data.title);
  if (!partial || Object.hasOwn(data, 'description'))
    fields.description = data.description === undefined ? null : description(data.description);
  if (!partial || Object.hasOwn(data, 'priority'))
    fields.priority = data.priority === undefined ? 'MEDIUM' : priority(data.priority);
  if (!partial || Object.hasOwn(data, 'dueAt'))
    fields.dueAt = data.dueAt == null ? null : instant(data.dueAt);
  for (const key of ['assigneeMembershipId', 'decisionId', 'agendaItemId'] as const)
    if (!partial || Object.hasOwn(data, key))
      fields[key] =
        data[key] == null ? null : id(typeof data[key] === 'string' ? data[key] : undefined, key);
  if (partial && data.archive !== undefined && data.archive !== true)
    throw new AppError(400, 'BAD_REQUEST', 'Archive must be true.');
  return { data, fields };
}
export function taskQuery(value: Record<string, unknown>): TaskQuery {
  object(value, [
    'meetingId',
    'occurrenceId',
    'status',
    'priority',
    'assigneeMembershipId',
    'creatorMembershipId',
    'q',
    'overdue',
    'upcoming',
    'dueFrom',
    'dueTo',
    'archived',
    'offset',
  ]);
  for (const key of ['overdue', 'upcoming', 'archived'])
    if (value[key] !== undefined && !['true', 'false'].includes(String(value[key])))
      throw new AppError(400, 'BAD_REQUEST', `Invalid ${key} filter.`);
  if (
    value.q !== undefined &&
    (typeof value.q !== 'string' || value.q.length > 100 || /[\p{Cc}]/u.test(value.q))
  )
    throw new AppError(400, 'BAD_REQUEST', 'Invalid search.');
  if (
    value.upcoming === 'true' &&
    (value.overdue === 'true' || value.dueFrom !== undefined || value.dueTo !== undefined)
  )
    throw new AppError(400, 'BAD_REQUEST', 'Use upcoming separately from a due range or overdue.');
  const offset =
    value.offset === undefined
      ? 0
      : typeof value.offset === 'string' && /^\d{1,4}$/.test(value.offset)
        ? Number(value.offset)
        : NaN;
  if (!Number.isSafeInteger(offset) || offset > 500)
    throw new AppError(400, 'BAD_REQUEST', 'Invalid offset.');
  return {
    offset,
    ...(value.status ? { status: taskStatus(value.status) } : {}),
    ...(value.priority ? { priority: priority(value.priority) } : {}),
    ...(value.assigneeMembershipId
      ? {
          assigneeMembershipId:
            value.assigneeMembershipId === 'unassigned'
              ? 'unassigned'
              : id(
                  typeof value.assigneeMembershipId === 'string'
                    ? value.assigneeMembershipId
                    : undefined,
                  'assignee',
                ),
        }
      : {}),
    ...(value.creatorMembershipId
      ? {
          creatorMembershipId: id(
            typeof value.creatorMembershipId === 'string' ? value.creatorMembershipId : undefined,
            'creator',
          ),
        }
      : {}),
    ...(typeof value.q === 'string' ? { q: value.q.trim() } : {}),
    ...(value.dueFrom ? { dueFrom: instant(value.dueFrom) } : {}),
    ...(value.dueTo ? { dueTo: instant(value.dueTo) } : {}),
    overdue: value.overdue === 'true',
    upcoming: value.upcoming === 'true',
    archived: value.archived === 'true',
  };
}
export function createTaskRouter(dependencies: {
  auth: AuthInstance;
  database: PrismaClient;
  publicOrigin: string;
}) {
  const router = Router();
  router.use(requireAuth(dependencies.auth, dependencies.database));
  router.use(requireSameOrigin(dependencies.publicOrigin));
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
  });
  function scope(workspaceId: string | string[] | undefined, data: Record<string, unknown>) {
    const meetingId =
      data.meetingId === undefined
        ? undefined
        : id(typeof data.meetingId === 'string' ? data.meetingId : undefined, 'meeting ID');
    const occurrenceId = occurrence(data.occurrenceId);
    if (occurrenceId && !meetingId)
      throw new AppError(400, 'BAD_REQUEST', 'Occurrence requires a meeting.');
    return {
      workspaceId: id(workspaceId, 'workspace ID'),
      ...(meetingId ? { meetingId } : {}),
      ...(occurrenceId ? { occurrenceId } : {}),
    };
  }
  router.get('/:workspaceId/tasks', async (req, res) =>
    res.json(
      await listTasks(
        dependencies.database,
        req.principal!,
        scope(req.params.workspaceId, req.query),
        taskQuery(req.query),
      ),
    ),
  );
  router.get('/:workspaceId/tasks/events', async (req, res) => {
    object(req.query, ['meetingId', 'occurrenceId']);
    const target = scope(req.params.workspaceId, req.query);
    const verify = () => listTasks(dependencies.database, req.principal!, target, { offset: 0 });
    await verify();
    streamAgendaEvents(
      res,
      agendaEventKey(target.meetingId ?? target.workspaceId, target.occurrenceId),
      verify,
      true,
    );
  });
  router.get('/:workspaceId/tasks/:taskId', async (req, res) => {
    object(req.query, ['meetingId', 'occurrenceId']);
    res.json(
      await getTask(
        dependencies.database,
        req.principal!,
        scope(req.params.workspaceId, req.query),
        id(req.params.taskId, 'task ID'),
      ),
    );
  });
  router.post('/:workspaceId/tasks', async (req, res) => {
    const { data, fields } = taskFields(req.body);
    await enforceRateLimit(dependencies.database, `task:${req.principal!.userId}`, 60000, 60);
    // Required title and default fields have been fully validated before passing the input.
    if (!fields.title || fields.priority === undefined)
      throw new AppError(400, 'BAD_REQUEST', 'Task fields required.');
    res.status(201).json(
      await createTask(
        dependencies.database,
        req.principal!,
        scope(req.params.workspaceId, data),
        {
          title: fields.title,
          description: fields.description ?? null,
          priority: fields.priority,
          dueAt: fields.dueAt ?? null,
          assigneeMembershipId: fields.assigneeMembershipId ?? null,
          decisionId: fields.decisionId ?? null,
          agendaItemId: fields.agendaItemId ?? null,
        },
        id(typeof data.requestId === 'string' ? data.requestId : undefined, 'request ID'),
      ),
    );
  });
  router.patch('/:workspaceId/tasks/:taskId', async (req, res) => {
    const { data, fields } = taskFields(req.body, true);
    if (
      !Object.keys(fields).length &&
      data.status === undefined &&
      data.archive === undefined &&
      data.beforeTaskId === undefined
    )
      throw new AppError(400, 'BAD_REQUEST', 'Provide a task change.');
    if (
      data.archive &&
      (Object.keys(fields).length || data.status !== undefined || data.beforeTaskId !== undefined)
    )
      throw new AppError(400, 'BAD_REQUEST', 'Archive must be a separate action.');
    await enforceRateLimit(dependencies.database, `task:${req.principal!.userId}`, 60000, 60);
    res.json(
      await updateTask(
        dependencies.database,
        req.principal!,
        scope(req.params.workspaceId, data),
        id(req.params.taskId, 'task ID'),
        {
          ...fields,
          expectedRevision: revision(data.expectedRevision),
          ...(data.status !== undefined ? { status: taskStatus(data.status) } : {}),
          ...(data.archive ? { archive: true } : {}),
          ...(data.beforeTaskId !== undefined
            ? {
                beforeTaskId:
                  data.beforeTaskId === null
                    ? null
                    : id(
                        typeof data.beforeTaskId === 'string' ? data.beforeTaskId : undefined,
                        'target task ID',
                      ),
              }
            : {}),
          ...(data.expectedTargetRevision !== undefined
            ? { expectedTargetRevision: revision(data.expectedTargetRevision) }
            : {}),
        },
      ),
    );
  });
  return router;
}

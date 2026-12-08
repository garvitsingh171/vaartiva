import { Router } from 'express';
import type { AuthInstance } from '../../auth/auth.js';
import { requireAuth, requireSameOrigin } from '../../auth/require-auth.js';
import type { PrismaClient } from '../../database/client.js';
import { AppError } from '../../middleware/app-error.js';
import { enforceRateLimit } from '../access/rate-limit.js';
import { generateOccurrences, parseSchedule } from './meeting-schedule.js';
import {
  createMeeting,
  changeOccurrence,
  changeSeries,
  getMeeting,
  getMeetingOccurrence,
  listMeetings,
  listUpcomingOccurrences,
  updateMeeting,
  type MeetingInput,
  type MeetingPatch,
} from './meeting.service.js';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const timestamp =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/;
const statuses = ['SCHEDULED', 'IN_PROGRESS', 'ENDED', 'CANCELLED'] as const;

function identifier(value: string | undefined): string {
  if (!value || !uuid.test(value)) throw new AppError(400, 'BAD_REQUEST', 'Invalid identifier.');
  return value;
}

function objectBody(value: unknown, keys: string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new AppError(400, 'BAD_REQUEST', 'Request body must be an object.');
  const body = value as Record<string, unknown>;
  if (Object.keys(body).some((key) => !keys.includes(key)))
    throw new AppError(400, 'BAD_REQUEST', 'Unsupported meeting field.');
  return body;
}

function title(value: unknown): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text || Array.from(text).length > 200 || /[\p{Cc}]/u.test(text))
    throw new AppError(400, 'BAD_REQUEST', 'Title must be 1 to 200 characters.');
  return text;
}

function description(value: unknown): string | null {
  if (value === null) return null;
  if (
    typeof value !== 'string' ||
    Array.from(value).length > 5000 ||
    /[\p{Cc}]/u.test(value.replace(/[\r\n\t]/g, ''))
  )
    throw new AppError(400, 'BAD_REQUEST', 'Invalid meeting description.');
  return value;
}

function scheduledAt(value: unknown): Date | null {
  if (value === null) return null;
  if (typeof value !== 'string') throw new AppError(400, 'BAD_REQUEST', 'Invalid scheduled time.');
  const match = timestamp.exec(value);
  if (!match) throw new AppError(400, 'BAD_REQUEST', 'Use a timezone-qualified scheduled time.');
  const [year, month, day, hour, minute, second] = match.slice(1, 7).map(Number);
  const offset = match[7]!;
  const leap = year! % 4 === 0 && (year! % 100 !== 0 || year! % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (
    year! < 1 ||
    month! < 1 ||
    month! > 12 ||
    day! < 1 ||
    day! > days[month! - 1]! ||
    hour! > 23 ||
    minute! > 59 ||
    second! > 59 ||
    (offset !== 'Z' && (Number(offset.slice(1, 3)) > 23 || Number(offset.slice(4, 6)) > 59))
  )
    throw new AppError(400, 'BAD_REQUEST', 'Invalid scheduled time.');
  const result = new Date(value);
  if (!Number.isFinite(result.getTime()) || result.getTime() <= Date.now())
    throw new AppError(400, 'BAD_REQUEST', 'Scheduled time must be in the future.');
  return result;
}

export function parseCreateMeeting(value: unknown): MeetingInput {
  const body = objectBody(value, [
    'title',
    'description',
    'scheduledAt',
    'schedule',
    'requirePasscode',
  ]);
  if (body.schedule !== undefined && Object.hasOwn(body, 'scheduledAt'))
    throw new AppError(400, 'BAD_REQUEST', 'Use schedule or scheduledAt, not both.');
  if (body.requirePasscode !== undefined && typeof body.requirePasscode !== 'boolean')
    throw new AppError(400, 'BAD_REQUEST', 'Passcode setting must be true or false.');
  return {
    title: title(body.title),
    ...(Object.hasOwn(body, 'description') ? { description: description(body.description) } : {}),
    ...(Object.hasOwn(body, 'scheduledAt') ? { scheduledAt: scheduledAt(body.scheduledAt) } : {}),
    ...(body.schedule !== undefined ? { schedule: parseSchedule(body.schedule) } : {}),
    ...(Object.hasOwn(body, 'requirePasscode')
      ? { requirePasscode: body.requirePasscode as boolean }
      : {}),
  };
}

export function parseMeetingPatch(value: unknown): MeetingPatch {
  const body = objectBody(value, ['title', 'description', 'scheduledAt', 'expectedVersion']);
  if (
    !Number.isInteger(body.expectedVersion) ||
    (body.expectedVersion as number) < 1 ||
    (body.expectedVersion as number) > 2147483647 ||
    !['title', 'description', 'scheduledAt'].some((key) => Object.hasOwn(body, key))
  )
    throw new AppError(400, 'BAD_REQUEST', 'Provide a version and at least one meeting field.');
  return {
    expectedVersion: body.expectedVersion as number,
    ...(Object.hasOwn(body, 'title') ? { title: title(body.title) } : {}),
    ...(Object.hasOwn(body, 'description') ? { description: description(body.description) } : {}),
    ...(Object.hasOwn(body, 'scheduledAt') ? { scheduledAt: scheduledAt(body.scheduledAt) } : {}),
  };
}

function pagination(query: Record<string, unknown>) {
  if (
    Object.keys(query).some(
      (key) => !['cursor', 'limit', 'status', 'search', 'scope', 'sort'].includes(key),
    )
  )
    throw new AppError(400, 'BAD_REQUEST', 'Invalid meeting query.');
  const cursor = query.cursor === undefined ? null : query.cursor;
  if (cursor !== null && (typeof cursor !== 'string' || !uuid.test(cursor)))
    throw new AppError(400, 'BAD_REQUEST', 'Invalid meeting cursor.');
  if (
    query.limit !== undefined &&
    (typeof query.limit !== 'string' || !/^[1-9]\d*$/.test(query.limit))
  )
    throw new AppError(400, 'BAD_REQUEST', 'Invalid page size.');
  const limit = query.limit === undefined ? 25 : Number(query.limit);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100)
    throw new AppError(400, 'BAD_REQUEST', 'Invalid page size.');
  const status = query.status === undefined ? null : query.status;
  if (status !== null && !statuses.includes(status as (typeof statuses)[number]))
    throw new AppError(400, 'BAD_REQUEST', 'Invalid meeting status.');
  if (query.search !== undefined && typeof query.search !== 'string')
    throw new AppError(400, 'BAD_REQUEST', 'Invalid meeting search.');
  const search = typeof query.search === 'string' ? query.search.trim() : null;
  if (search && (Array.from(search).length > 120 || /[\p{Cc}]/u.test(search)))
    throw new AppError(400, 'BAD_REQUEST', 'Meeting search must be at most 120 characters.');
  const scope = query.scope === undefined ? 'all' : query.scope;
  if (typeof scope !== 'string' || !['all', 'upcoming', 'active', 'previous'].includes(scope))
    throw new AppError(400, 'BAD_REQUEST', 'Invalid meeting scope.');
  const sort = query.sort === undefined ? 'newest' : query.sort;
  if (typeof sort !== 'string' || !['newest', 'oldest'].includes(sort))
    throw new AppError(400, 'BAD_REQUEST', 'Invalid meeting sort.');
  if (status && scope !== 'all')
    throw new AppError(400, 'BAD_REQUEST', 'Use status or scope, not both.');
  return {
    cursor: cursor as string | null,
    limit,
    status: status as (typeof statuses)[number] | null,
    search,
    scope: scope as 'all' | 'upcoming' | 'active' | 'previous',
    sort: sort as 'newest' | 'oldest',
  };
}

export function createMeetingRouters(dependencies: {
  auth: AuthInstance;
  database: PrismaClient;
  publicOrigin: string;
}) {
  const workspace = Router();
  const meeting = Router();
  for (const router of [workspace, meeting]) {
    router.use((_request, response, next) => {
      response.set('Cache-Control', 'private, no-store');
      next();
    });
    router.use(requireAuth(dependencies.auth, dependencies.database));
    router.use(requireSameOrigin(dependencies.publicOrigin));
  }
  workspace.post('/:workspaceId/meetings', async (request, response) => {
    const workspaceId = identifier(request.params.workspaceId);
    const input = parseCreateMeeting(request.body);
    await enforceRateLimit(
      dependencies.database,
      `meeting-create:${request.principal!.userId}`,
      60_000,
      20,
    );
    const result = await createMeeting(
      dependencies.database,
      request.principal!,
      workspaceId,
      input,
      dependencies.publicOrigin,
    );
    response.location(`/meetings/${result.id}`).status(201).json(result);
  });
  meeting.post('/schedule-preview', async (request, response) => {
    await enforceRateLimit(
      dependencies.database,
      `schedule-preview:${request.principal!.userId}`,
      60_000,
      30,
    );
    const schedule = parseSchedule(request.body, new Date(), true);
    const now = new Date();
    response.json({
      timezone: schedule.timezone,
      occurrences: generateOccurrences(schedule)
        .filter((item) => item.endsAt > now)
        .slice(0, 10)
        .map((item) => ({
          recurrenceKey: item.recurrenceKey,
          localDate: item.localDate,
          localTime: item.localTime,
          startsAt: item.startsAt.toISOString(),
          endsAt: item.endsAt.toISOString(),
        })),
    });
  });
  workspace.get('/:workspaceId/meetings', async (request, response) => {
    const page = pagination(request.query);
    response.json(
      await listMeetings(
        dependencies.database,
        request.principal!,
        identifier(request.params.workspaceId),
        page.cursor,
        page.limit,
        page.status,
        { search: page.search, scope: page.scope, sort: page.sort },
      ),
    );
  });
  workspace.get('/:workspaceId/meetings/upcoming', async (request, response) => {
    const workspaceId = identifier(request.params.workspaceId);
    const query = request.query;
    if (Object.keys(query).some((key) => !['from', 'to', 'limit', 'cursor'].includes(key)))
      throw new AppError(400, 'BAD_REQUEST', 'Invalid upcoming query.');
    const from = query.from === undefined ? new Date() : new Date(String(query.from));
    const to =
      query.to === undefined
        ? new Date(from.getTime() + 31 * 86_400_000)
        : new Date(String(query.to));
    const limit = query.limit === undefined ? 25 : Number(query.limit);
    const cursor = query.cursor === undefined ? null : identifier(String(query.cursor));
    if (
      !Number.isFinite(from.getTime()) ||
      !Number.isFinite(to.getTime()) ||
      to <= from ||
      to.getTime() - from.getTime() > 93 * 86_400_000 ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 50
    )
      throw new AppError(400, 'BAD_REQUEST', 'Invalid upcoming range or limit.');
    response.json(
      await listUpcomingOccurrences(
        dependencies.database,
        request.principal!,
        workspaceId,
        from,
        to,
        limit,
        cursor,
      ),
    );
  });
  meeting.get('/:meetingId', async (request, response) => {
    if (Object.keys(request.query).length)
      throw new AppError(400, 'BAD_REQUEST', 'Unexpected query.');
    response.json(
      await getMeeting(
        dependencies.database,
        request.principal!,
        identifier(request.params.meetingId),
      ),
    );
  });
  meeting.patch('/:meetingId', async (request, response) => {
    response.json(
      await updateMeeting(
        dependencies.database,
        request.principal!,
        identifier(request.params.meetingId),
        parseMeetingPatch(request.body),
      ),
    );
  });
  meeting.get('/:meetingId/occurrences/:occurrenceId', async (request, response) => {
    if (Object.keys(request.query).length)
      throw new AppError(400, 'BAD_REQUEST', 'Unexpected query.');
    response.json(
      await getMeetingOccurrence(
        dependencies.database,
        request.principal!,
        identifier(request.params.meetingId),
        identifier(request.params.occurrenceId),
      ),
    );
  });
  meeting.patch('/:meetingId/occurrences/:occurrenceId', async (request, response) => {
    const body = objectBody(request.body, ['expectedVersion', 'schedule']);
    if (
      !Number.isInteger(body.expectedVersion) ||
      Number(body.expectedVersion) < 1 ||
      !body.schedule
    )
      throw new AppError(400, 'BAD_REQUEST', 'Provide a version and occurrence schedule.');
    const schedule = parseSchedule(body.schedule);
    if (schedule.recurrence) throw new AppError(400, 'BAD_REQUEST', 'An occurrence cannot recur.');
    response.json(
      await changeOccurrence(
        dependencies.database,
        request.principal!,
        identifier(request.params.meetingId),
        identifier(request.params.occurrenceId),
        Number(body.expectedVersion),
        schedule,
      ),
    );
  });
  meeting.delete('/:meetingId/occurrences/:occurrenceId', async (request, response) => {
    const body = objectBody(request.body, ['expectedVersion']);
    if (!Number.isInteger(body.expectedVersion) || Number(body.expectedVersion) < 1)
      throw new AppError(400, 'BAD_REQUEST', 'Provide an occurrence version.');
    response.json(
      await changeOccurrence(
        dependencies.database,
        request.principal!,
        identifier(request.params.meetingId),
        identifier(request.params.occurrenceId),
        Number(body.expectedVersion),
        null,
      ),
    );
  });
  meeting.patch('/:meetingId/schedule', async (request, response) => {
    const body = objectBody(request.body, ['expectedVersion', 'schedule']);
    if (
      !Number.isInteger(body.expectedVersion) ||
      Number(body.expectedVersion) < 1 ||
      !body.schedule
    )
      throw new AppError(400, 'BAD_REQUEST', 'Provide a version and schedule.');
    response.json(
      await changeSeries(
        dependencies.database,
        request.principal!,
        identifier(request.params.meetingId),
        Number(body.expectedVersion),
        parseSchedule(body.schedule, new Date(), true),
      ),
    );
  });
  meeting.delete('/:meetingId/schedule', async (request, response) => {
    const body = objectBody(request.body, ['expectedVersion']);
    if (!Number.isInteger(body.expectedVersion) || Number(body.expectedVersion) < 1)
      throw new AppError(400, 'BAD_REQUEST', 'Provide a schedule version.');
    response.json(
      await changeSeries(
        dependencies.database,
        request.principal!,
        identifier(request.params.meetingId),
        Number(body.expectedVersion),
        null,
      ),
    );
  });
  return { workspace, meeting };
}

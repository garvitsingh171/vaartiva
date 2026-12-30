import { Router, type Response } from 'express';
import type { AuthInstance } from '../../auth/auth.js';
import { requireAuth, requireSameOrigin } from '../../auth/require-auth.js';
import type { PrismaClient } from '../../database/client.js';
import { AppError } from '../../middleware/app-error.js';
import {
  createAgendaItem,
  deleteAgendaItem,
  getAgenda,
  getMeetingNotesDocument,
  reorderAgenda,
  updateAgendaItem,
} from './agenda.service.js';
import { agendaEventKey, subscribeAgenda, type AgendaEvent } from './agenda.events.js';
import { facilitatorSnapshot, respondToFacilitatorSuggestion } from './facilitator.service.js';
import { enforceRateLimit } from '../access/rate-limit.js';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const statuses = ['PENDING', 'IN_PROGRESS', 'COMPLETED', 'SKIPPED'] as const;
export function id(value: string | string[] | undefined, label: string) {
  if (typeof value !== 'string' || !uuid.test(value))
    throw new AppError(400, 'BAD_REQUEST', `Invalid ${label}.`);
  return value;
}
export function object(value: unknown, allowed: string[]) {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new AppError(400, 'BAD_REQUEST', 'Request body must be an object.');
  const data = value as Record<string, unknown>;
  if (Object.keys(data).some((key) => !allowed.includes(key)))
    throw new AppError(400, 'BAD_REQUEST', 'Unsupported request field.');
  return data;
}
export function revision(value: unknown) {
  if (!Number.isSafeInteger(value) || (value as number) < 1 || (value as number) > 2_147_483_647)
    throw new AppError(400, 'BAD_REQUEST', 'A valid expectedRevision is required.');
  return value as number;
}
export function title(value: unknown) {
  const clean = typeof value === 'string' ? value.trim() : '';
  if (!clean || Array.from(clean).length > 200 || /[\p{Cc}]/u.test(clean))
    throw new AppError(400, 'BAD_REQUEST', 'Title must be 1 to 200 characters.');
  return clean;
}
export function description(value: unknown) {
  if (value === null) return null;
  if (
    typeof value !== 'string' ||
    Array.from(value).length > 2000 ||
    /[\p{Cc}]/u.test(value.replace(/[\r\n\t]/g, ''))
  )
    throw new AppError(400, 'BAD_REQUEST', 'Description must be at most 2,000 characters.');
  return value;
}
function duration(value: unknown) {
  if (value === null) return null;
  if (!Number.isInteger(value) || (value as number) < 1 || (value as number) > 1440)
    throw new AppError(400, 'BAD_REQUEST', 'Duration must be between 1 and 1,440 minutes.');
  return value as number;
}
export function occurrence(value: unknown) {
  if (value === undefined) return undefined;
  return id(value as string, 'occurrence ID');
}
function request(meetingId: string, occurrenceId: string | undefined) {
  return { meetingId, occurrenceId };
}

export function streamAgendaEvents(
  response: Response,
  key: string,
  verify: () => Promise<unknown>,
  includeTasks = false,
) {
  // Authorization may outlive the client. A past close event will never fire again.
  if (response.destroyed || response.writableEnded || response.socket?.destroyed) return;
  response.set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'private, no-store, no-transform',
    'Content-Encoding': 'identity',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  response.flushHeaders();
  response.write('retry: 3000\n\nevent: agenda.reconcile\ndata: {}\n\n');
  let active = true;
  const send = (event: AgendaEvent) => {
    if (
      ['task.changed', 'poll.changed', 'file.changed', 'comment.changed'].includes(event.type) &&
      !includeTasks
    )
      return;
    void verify()
      .then(() => {
        if (active && !response.write(`id: ${event.id}\ndata: ${JSON.stringify(event)}\n\n`))
          response.end();
      })
      .catch(() => response.end());
  };
  const unsubscribe = subscribeAgenda(key, send);
  const heartbeat = setInterval(() => {
    void verify()
      .then(() => {
        if (active && !response.write(': heartbeat\n\n')) response.end();
      })
      .catch(() => response.end());
  }, 15_000);
  const renew = setTimeout(() => response.end(), 60_000);
  heartbeat.unref();
  renew.unref();
  response.once('close', () => {
    active = false;
    unsubscribe();
    clearInterval(heartbeat);
    clearTimeout(renew);
  });
}

export function createAgendaRouter(dependencies: {
  auth: AuthInstance;
  database: PrismaClient;
  publicOrigin: string;
}) {
  const router = Router();
  router.use(requireAuth(dependencies.auth, dependencies.database));
  router.use((_request, response, next) => {
    response.set('Cache-Control', 'private, no-store');
    next();
  });
  router.get('/:meetingId/facilitator', async (req, res) => {
    const meetingId = id(req.params.meetingId, 'meeting ID');
    if (Object.keys(req.query).some((key) => key !== 'occurrenceId'))
      throw new AppError(400, 'BAD_REQUEST', 'Invalid facilitator query.');
    await enforceRateLimit(
      dependencies.database,
      `facilitator:${req.principal!.userId}:${meetingId}`,
      60000,
      60,
    );
    res.json(
      await facilitatorSnapshot(
        dependencies.database,
        req.principal!,
        meetingId,
        occurrence(req.query.occurrenceId) ?? null,
      ),
    );
  });
  router.post(
    '/:meetingId/facilitator/:suggestionId',
    requireSameOrigin(dependencies.publicOrigin),
    async (req, res) => {
      const data = object(req.body, ['occurrenceId', 'action']);
      if (data.action !== 'acknowledge' && data.action !== 'dismiss')
        throw new AppError(400, 'BAD_REQUEST', 'Choose a supported suggestion action.');
      await enforceRateLimit(
        dependencies.database,
        `facilitator-action:${req.principal!.userId}`,
        60000,
        30,
      );
      res.json(
        await respondToFacilitatorSuggestion(
          dependencies.database,
          req.principal!,
          id(req.params.meetingId, 'meeting ID'),
          occurrence(data.occurrenceId) ?? null,
          id(req.params.suggestionId, 'suggestion ID'),
          data.action,
        ),
      );
    },
  );
  router.get(
    '/:meetingId/agenda/events',
    requireSameOrigin(dependencies.publicOrigin),
    async (req, res) => {
      const meetingId = id(req.params.meetingId, 'meeting ID');
      if (Object.keys(req.query).some((key) => key !== 'occurrenceId'))
        throw new AppError(400, 'BAD_REQUEST', 'Invalid agenda query.');
      const agendaRequest = request(meetingId, occurrence(req.query.occurrenceId));
      const principal = req.principal!;
      const verify = () => getAgenda(dependencies.database, principal, agendaRequest);
      await verify();
      streamAgendaEvents(res, agendaEventKey(meetingId, agendaRequest.occurrenceId), verify);
    },
  );
  router.get('/:meetingId/agenda', async (req, res) => {
    const meetingId = id(req.params.meetingId, 'meeting ID');
    if (Object.keys(req.query).some((key) => key !== 'occurrenceId'))
      throw new AppError(400, 'BAD_REQUEST', 'Invalid agenda query.');
    res.json(
      await getAgenda(
        dependencies.database,
        req.principal!,
        request(meetingId, occurrence(req.query.occurrenceId)),
      ),
    );
  });
  router.post(
    '/:meetingId/agenda/items',
    requireSameOrigin(dependencies.publicOrigin),
    async (req, res) => {
      const meetingId = id(req.params.meetingId, 'meeting ID');
      const body = object(req.body, ['title', 'description', 'estimatedMinutes', 'occurrenceId']);
      const result = await createAgendaItem(
        dependencies.database,
        req.principal!,
        request(meetingId, occurrence(body.occurrenceId)),
        {
          title: title(body.title),
          description: body.description === undefined ? null : description(body.description),
          estimatedMinutes:
            body.estimatedMinutes === undefined ? null : duration(body.estimatedMinutes),
        },
      );
      res.status(201).json(result);
    },
  );
  router.patch(
    '/:meetingId/agenda/items/:itemId',
    requireSameOrigin(dependencies.publicOrigin),
    async (req, res) => {
      const meetingId = id(req.params.meetingId, 'meeting ID');
      const itemId = id(req.params.itemId, 'agenda item ID');
      const body = object(req.body, [
        'title',
        'description',
        'estimatedMinutes',
        'status',
        'expectedRevision',
        'occurrenceId',
      ]);
      if (
        !['title', 'description', 'estimatedMinutes', 'status'].some((key) =>
          Object.hasOwn(body, key),
        )
      )
        throw new AppError(400, 'BAD_REQUEST', 'Provide an agenda field to update.');
      if (
        body.status !== undefined &&
        (typeof body.status !== 'string' ||
          !statuses.includes(body.status as (typeof statuses)[number]))
      )
        throw new AppError(400, 'BAD_REQUEST', 'Invalid agenda status.');
      res.json(
        await updateAgendaItem(
          dependencies.database,
          req.principal!,
          request(meetingId, occurrence(body.occurrenceId)),
          itemId,
          {
            expectedRevision: revision(body.expectedRevision),
            ...(Object.hasOwn(body, 'title') ? { title: title(body.title) } : {}),
            ...(Object.hasOwn(body, 'description')
              ? { description: description(body.description) }
              : {}),
            ...(Object.hasOwn(body, 'estimatedMinutes')
              ? { estimatedMinutes: duration(body.estimatedMinutes) }
              : {}),
            ...(Object.hasOwn(body, 'status')
              ? { status: body.status as (typeof statuses)[number] }
              : {}),
          },
        ),
      );
    },
  );
  router.delete(
    '/:meetingId/agenda/items/:itemId',
    requireSameOrigin(dependencies.publicOrigin),
    async (req, res) => {
      const meetingId = id(req.params.meetingId, 'meeting ID');
      const itemId = id(req.params.itemId, 'agenda item ID');
      const body = object(req.body, ['expectedRevision', 'occurrenceId']);
      res.json(
        await deleteAgendaItem(
          dependencies.database,
          req.principal!,
          request(meetingId, occurrence(body.occurrenceId)),
          itemId,
          revision(body.expectedRevision),
        ),
      );
    },
  );
  router.patch(
    '/:meetingId/agenda/reorder',
    requireSameOrigin(dependencies.publicOrigin),
    async (req, res) => {
      const meetingId = id(req.params.meetingId, 'meeting ID');
      const body = object(req.body, ['itemIds', 'expectedRevision', 'occurrenceId']);
      if (
        !Array.isArray(body.itemIds) ||
        body.itemIds.length > 100 ||
        body.itemIds.some((item) => typeof item !== 'string' || !uuid.test(item))
      )
        throw new AppError(400, 'BAD_REQUEST', 'itemIds must contain up to 100 valid identifiers.');
      res.json(
        await reorderAgenda(
          dependencies.database,
          req.principal!,
          request(meetingId, occurrence(body.occurrenceId)),
          body.itemIds as string[],
          revision(body.expectedRevision),
        ),
      );
    },
  );
  router.get('/:meetingId/notes', async (req, res) => {
    const meetingId = id(req.params.meetingId, 'meeting ID');
    if (Object.keys(req.query).some((key) => key !== 'occurrenceId'))
      throw new AppError(400, 'BAD_REQUEST', 'Invalid notes query.');
    res.json(
      await getMeetingNotesDocument(
        dependencies.database,
        req.principal!,
        request(meetingId, occurrence(req.query.occurrenceId)),
      ),
    );
  });
  return router;
}

import { Router } from 'express';
import { decisionStatuses, type DecisionStatus } from '@vaartiva/contracts/decisions';
import type { AuthInstance } from '../../auth/auth.js';
import { requireAuth, requireSameOrigin } from '../../auth/require-auth.js';
import type { PrismaClient } from '../../database/client.js';
import { AppError } from '../../middleware/app-error.js';
import { requireGuestSession } from '../guest/guest.session.js';
import { enforceRateLimit } from '../access/rate-limit.js';
import { id, object, occurrence, revision, title, description } from './agenda.routes.js';
import {
  createDecision,
  getDecision,
  listDecisions,
  listGuestDecisions,
  updateDecision,
  type DecisionFields,
  type DecisionQuery,
} from './decision.service.js';

function status(value: unknown): DecisionStatus {
  if (!decisionStatuses.includes(value as DecisionStatus))
    throw new AppError(400, 'BAD_REQUEST', 'Invalid decision status.');
  return value as DecisionStatus;
}
export function decisionFields(value: unknown, partial = false) {
  const data = object(value, [
    'title',
    'description',
    'rationale',
    'ownerMembershipId',
    'agendaItemId',
    ...(partial ? ['expectedRevision', 'status', 'archive'] : ['requestId']),
    'occurrenceId',
  ]);
  const fields: Partial<DecisionFields> = {};
  if (!partial || Object.hasOwn(data, 'title')) fields.title = title(data.title);
  for (const field of ['description', 'rationale'] as const)
    if (!partial || Object.hasOwn(data, field))
      fields[field] = data[field] === undefined ? null : description(data[field]);
  for (const field of ['ownerMembershipId', 'agendaItemId'] as const)
    if (!partial || Object.hasOwn(data, field))
      fields[field] =
        data[field] === null || data[field] === undefined ? null : id(data[field] as string, field);
  return { data, fields };
}
function query(value: Record<string, unknown>): DecisionQuery {
  if (
    Object.keys(value).some(
      (key) =>
        ![
          'occurrenceId',
          'status',
          'ownerMembershipId',
          'agendaItemId',
          'q',
          'before',
          'archived',
        ].includes(key),
    )
  )
    throw new AppError(400, 'BAD_REQUEST', 'Invalid decision query.');
  if (
    value.q !== undefined &&
    (typeof value.q !== 'string' || value.q.length > 100 || /[\p{Cc}]/u.test(value.q))
  )
    throw new AppError(400, 'BAD_REQUEST', 'Search must be at most 100 characters.');
  if (value.archived !== undefined && !['true', 'false'].includes(value.archived as string))
    throw new AppError(400, 'BAD_REQUEST', 'Invalid archive filter.');
  return {
    ...(value.status !== undefined ? { status: status(value.status) } : {}),
    ...(value.ownerMembershipId !== undefined
      ? { ownerMembershipId: id(value.ownerMembershipId as string, 'owner ID') }
      : {}),
    ...(value.agendaItemId !== undefined
      ? { agendaItemId: id(value.agendaItemId as string, 'agenda item ID') }
      : {}),
    ...(value.before !== undefined ? { before: id(value.before as string, 'cursor') } : {}),
    ...(typeof value.q === 'string' ? { q: value.q.trim() } : {}),
    archived: value.archived === 'true',
  };
}
export function createDecisionRouters(dependencies: {
  auth: AuthInstance;
  database: PrismaClient;
  publicOrigin: string;
}) {
  const meeting = Router();
  meeting.use(requireAuth(dependencies.auth, dependencies.database));
  meeting.use((_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
  });
  meeting.get('/:meetingId/decisions', async (req, res) => {
    res.json(
      await listDecisions(
        dependencies.database,
        req.principal!,
        {
          meetingId: id(req.params.meetingId, 'meeting ID'),
          occurrenceId: occurrence(req.query.occurrenceId),
        },
        query(req.query),
      ),
    );
  });
  meeting.get('/:meetingId/decisions/:decisionId', async (req, res) => {
    if (Object.keys(req.query).some((key) => key !== 'occurrenceId'))
      throw new AppError(400, 'BAD_REQUEST', 'Invalid decision query.');
    res.json(
      await getDecision(
        dependencies.database,
        req.principal!,
        {
          meetingId: id(req.params.meetingId, 'meeting ID'),
          occurrenceId: occurrence(req.query.occurrenceId),
        },
        id(req.params.decisionId, 'decision ID'),
      ),
    );
  });
  meeting.post(
    '/:meetingId/decisions',
    requireSameOrigin(dependencies.publicOrigin),
    async (req, res) => {
      const { data, fields } = decisionFields(req.body);
      await enforceRateLimit(dependencies.database, `decision:${req.principal!.userId}`, 60000, 30);
      res.status(201).json(
        await createDecision(
          dependencies.database,
          req.principal!,
          {
            meetingId: id(req.params.meetingId, 'meeting ID'),
            occurrenceId: occurrence(data.occurrenceId),
          },
          fields as DecisionFields,
          id(data.requestId as string, 'request ID'),
        ),
      );
    },
  );
  meeting.patch(
    '/:meetingId/decisions/:decisionId',
    requireSameOrigin(dependencies.publicOrigin),
    async (req, res) => {
      const { data, fields } = decisionFields(req.body, true);
      if (!Object.keys(fields).length && data.status === undefined && data.archive === undefined)
        throw new AppError(400, 'BAD_REQUEST', 'Provide a decision change.');
      if (
        data.archive !== undefined &&
        (data.archive !== true || Object.keys(fields).length || data.status !== undefined)
      )
        throw new AppError(400, 'BAD_REQUEST', 'Archive must be a separate action.');
      await enforceRateLimit(dependencies.database, `decision:${req.principal!.userId}`, 60000, 30);
      res.json(
        await updateDecision(
          dependencies.database,
          req.principal!,
          {
            meetingId: id(req.params.meetingId, 'meeting ID'),
            occurrenceId: occurrence(data.occurrenceId),
          },
          id(req.params.decisionId, 'decision ID'),
          {
            ...fields,
            expectedRevision: revision(data.expectedRevision),
            ...(data.status !== undefined ? { status: status(data.status) } : {}),
            ...(data.archive ? { archive: true } : {}),
          },
        ),
      );
    },
  );
  const guest = Router();
  guest.get('/decisions', requireGuestSession(dependencies.database), async (req, res) => {
    if (req.query.occurrenceId !== undefined)
      throw new AppError(400, 'BAD_REQUEST', 'Guest scope is derived from its session.');
    res
      .set('Cache-Control', 'private, no-store')
      .json(await listGuestDecisions(dependencies.database, req.guestPrincipal!, query(req.query)));
  });
  return { meeting, guest };
}

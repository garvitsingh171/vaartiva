import { Router } from 'express';
import { pollStatuses, type PollStatus } from '@vaartiva/contracts/polls';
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
} from './agenda.routes.js';
import { agendaEventKey } from './agenda.events.js';
import { instant } from '../task/task.routes.js';
import {
  createPoll,
  listPolls,
  updatePoll,
  votePoll,
  listNamedBallots,
  type PollFields,
} from './poll.service.js';

export function pollFields(value: unknown): PollFields {
  const data = object(value, [
    'question',
    'description',
    'selectionMode',
    'anonymous',
    'resultVisibility',
    'minSelections',
    'maxSelections',
    'closesAt',
    'options',
  ]);
  if (
    typeof data.selectionMode !== 'string' ||
    typeof data.resultVisibility !== 'string' ||
    !['SINGLE', 'MULTIPLE'].includes(data.selectionMode) ||
    !['AFTER_CLOSE', 'HOST_ONLY'].includes(data.resultVisibility) ||
    typeof data.anonymous !== 'boolean'
  )
    throw new AppError(400, 'BAD_REQUEST', 'Invalid poll settings.');
  if (!Array.isArray(data.options) || data.options.length < 2 || data.options.length > 10)
    throw new AppError(400, 'BAD_REQUEST', 'Provide 2 to 10 options.');
  const options = data.options.map(title);
  if (new Set(options.map((option) => option.toLocaleLowerCase())).size !== options.length)
    throw new AppError(400, 'BAD_REQUEST', 'Poll options must be distinct.');
  const min = data.minSelections,
    max = data.maxSelections;
  if (
    typeof min !== 'number' ||
    typeof max !== 'number' ||
    !Number.isInteger(min) ||
    !Number.isInteger(max) ||
    min < 1 ||
    max < min ||
    max > options.length ||
    (data.selectionMode === 'SINGLE' && (min !== 1 || max !== 1))
  )
    throw new AppError(400, 'BAD_REQUEST', 'Invalid selection limits.');
  return {
    question: title(data.question),
    description: data.description === undefined ? null : description(data.description),
    selectionMode: data.selectionMode as PollFields['selectionMode'],
    anonymous: data.anonymous,
    resultVisibility: data.resultVisibility as PollFields['resultVisibility'],
    minSelections: min,
    maxSelections: max,
    closesAt: data.closesAt == null ? null : instant(data.closesAt),
    options,
  };
}
export function createPollRouter(dependencies: {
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
  router.get('/:meetingId/polls', async (req, res) => {
    object(req.query, ['occurrenceId', 'offset']);
    const offset =
      req.query.offset === undefined
        ? 0
        : typeof req.query.offset === 'string' && /^\d{1,3}$/.test(req.query.offset)
          ? Number(req.query.offset)
          : NaN;
    if (!Number.isSafeInteger(offset) || offset > 100)
      throw new AppError(400, 'BAD_REQUEST', 'Invalid offset.');
    res.json(
      await listPolls(
        dependencies.database,
        req.principal!,
        {
          meetingId: id(req.params.meetingId, 'meeting ID'),
          occurrenceId: occurrence(req.query.occurrenceId),
        },
        offset,
      ),
    );
  });
  router.get('/:meetingId/polls/events', async (req, res) => {
    object(req.query, ['occurrenceId']);
    const scope = {
      meetingId: id(req.params.meetingId, 'meeting ID'),
      occurrenceId: occurrence(req.query.occurrenceId),
    };
    const verify = () => listPolls(dependencies.database, req.principal!, scope);
    await verify();
    streamAgendaEvents(res, agendaEventKey(scope.meetingId, scope.occurrenceId), verify, true);
  });
  router.get('/:meetingId/polls/:pollId/ballots', async (req, res) => {
    object(req.query, ['occurrenceId', 'offset']);
    const offset =
      req.query.offset === undefined
        ? 0
        : typeof req.query.offset === 'string' && /^\d{1,5}$/.test(req.query.offset)
          ? Number(req.query.offset)
          : NaN;
    if (!Number.isSafeInteger(offset) || offset > 10000)
      throw new AppError(400, 'BAD_REQUEST', 'Invalid offset.');
    res.json(
      await listNamedBallots(
        dependencies.database,
        req.principal!,
        {
          meetingId: id(req.params.meetingId, 'meeting ID'),
          occurrenceId: occurrence(req.query.occurrenceId),
        },
        id(req.params.pollId, 'poll ID'),
        offset,
      ),
    );
  });
  router.post('/:meetingId/polls', async (req, res) => {
    const body = object(req.body, ['fields', 'requestId', 'occurrenceId']);
    await enforceRateLimit(dependencies.database, `poll:${req.principal!.userId}`, 60000, 30);
    res.status(201).json(
      await createPoll(
        dependencies.database,
        req.principal!,
        {
          meetingId: id(req.params.meetingId, 'meeting ID'),
          occurrenceId: occurrence(body.occurrenceId),
        },
        pollFields(body.fields),
        id(typeof body.requestId === 'string' ? body.requestId : undefined, 'request ID'),
      ),
    );
  });
  router.patch('/:meetingId/polls/:pollId', async (req, res) => {
    const body = object(req.body, ['expectedRevision', 'status', 'fields', 'occurrenceId']);
    if ((body.fields === undefined) === (body.status === undefined))
      throw new AppError(400, 'BAD_REQUEST', 'Provide either draft fields or a lifecycle action.');
    if (body.status !== undefined && !pollStatuses.includes(body.status as PollStatus))
      throw new AppError(400, 'BAD_REQUEST', 'Invalid poll status.');
    await enforceRateLimit(dependencies.database, `poll:${req.principal!.userId}`, 60000, 30);
    res.json(
      await updatePoll(
        dependencies.database,
        req.principal!,
        {
          meetingId: id(req.params.meetingId, 'meeting ID'),
          occurrenceId: occurrence(body.occurrenceId),
        },
        id(req.params.pollId, 'poll ID'),
        {
          expectedRevision: revision(body.expectedRevision),
          ...(body.status !== undefined ? { status: body.status as PollStatus } : {}),
          ...(body.fields !== undefined ? { fields: pollFields(body.fields) } : {}),
        },
      ),
    );
  });
  router.post('/:meetingId/polls/:pollId/vote', async (req, res) => {
    const body = object(req.body, ['optionIds', 'requestId', 'occurrenceId']);
    if (!Array.isArray(body.optionIds) || body.optionIds.length < 1 || body.optionIds.length > 10)
      throw new AppError(400, 'BAD_REQUEST', 'Choose 1 to 10 options.');
    const options = body.optionIds.map((option) =>
      id(typeof option === 'string' ? option : undefined, 'option ID'),
    );
    if (new Set(options).size !== options.length)
      throw new AppError(400, 'BAD_REQUEST', 'Duplicate option selections.');
    await enforceRateLimit(dependencies.database, `vote:${req.principal!.userId}`, 60000, 60);
    res.json(
      await votePoll(
        dependencies.database,
        req.principal!,
        {
          meetingId: id(req.params.meetingId, 'meeting ID'),
          occurrenceId: occurrence(body.occurrenceId),
        },
        id(req.params.pollId, 'poll ID'),
        options,
        id(typeof body.requestId === 'string' ? body.requestId : undefined, 'request ID'),
      ),
    );
  });
  return router;
}

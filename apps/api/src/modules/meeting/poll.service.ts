import { randomUUID, createHash } from 'node:crypto';
import {
  pollTransitions,
  type Poll,
  type PollStatus,
  type PollResults,
} from '@vaartiva/contracts/polls';
import type { Prisma } from '../../database/generated/prisma/client.js';
import type { PrismaClient } from '../../database/client.js';
import type { AuthPrincipal } from '../../auth/require-auth.js';
import { withAuthorizationContext } from '../../database/authorization-context.js';
import { evaluatePolicy } from '../../authorization/policy.js';
import { AppError } from '../../middleware/app-error.js';
import { recordAccessChange } from '../access/audit.js';
import { contextFor } from './agenda.service.js';
import { publishAgendaEvent } from './agenda.events.js';

export type PollScope = { meetingId: string; occurrenceId?: string };
export type PollFields = {
  question: string;
  description: string | null;
  selectionMode: 'SINGLE' | 'MULTIPLE';
  anonymous: boolean;
  resultVisibility: 'AFTER_CLOSE' | 'HOST_ONLY';
  minSelections: number;
  maxSelections: number;
  closesAt: Date | null;
  options: string[];
};
const include = { options: { orderBy: { position: 'asc' as const } } };
type Row = Prisma.MeetingPollGetPayload<{ include: typeof include }>;
const unavailable = () => new AppError(404, 'NOT_FOUND', 'Poll unavailable.');
const conflict = () => new AppError(409, 'CONFLICT', 'This poll changed. Refresh before retrying.');
async function lockPollScope(tx: Prisma.TransactionClient, meetingId: string) {
  // Admission and meeting management lock the workspace before the meeting.
  // Take shared locks in the same order before any poll row is locked.
  const [scope] = await tx.$queryRaw<{ locked: boolean }[]>`
    SELECT vaartiva_lock_poll_scope(${meetingId}::uuid) AS locked
  `;
  if (!scope?.locked) throw unavailable();
}
async function lockPoll(tx: Prisma.TransactionClient, pollId: string) {
  await tx.$queryRaw`SELECT id FROM meeting_polls WHERE id=${pollId}::uuid FOR UPDATE`;
}
function whereScope(scope: PollScope) {
  return { meetingId: scope.meetingId, occurrenceId: scope.occurrenceId ?? null };
}
async function closedIfExpired(
  tx: Prisma.TransactionClient,
  row: Row,
  principal: AuthPrincipal,
  memberId: string,
) {
  if (row.status === 'OPEN' && row.closesAt) {
    const [clock] = await tx.$queryRaw<
      { expired: boolean }[]
    >`SELECT clock_timestamp()>=${row.closesAt}::timestamptz AS expired`;
    if (clock?.expired) {
      const closed = await tx.meetingPoll.update({
        where: { id: row.id },
        data: { status: 'CLOSED', closedAt: new Date(), revision: { increment: 1 } },
        include,
      });
      await recordAccessChange(tx, {
        workspaceId: row.workspaceId,
        meetingId: row.meetingId,
        actorUserId: principal.userId,
        actorMembershipId: memberId,
        action: 'poll.deadline.closed',
        targetType: 'meeting_poll',
        targetId: row.id,
        resultingValue: `revision:${closed.revision}`,
      });
      return closed;
    }
  }
  return row;
}
async function view(
  tx: Prisma.TransactionClient,
  row: Row,
  userId: string,
  manage: boolean,
): Promise<Poll> {
  const ballot = await tx.pollBallot.findUnique({
    where: { pollId_voterUserId: { pollId: row.id, voterUserId: userId } },
    select: { submittedAt: true, selections: { select: { optionId: true } } },
  });
  const [eligibility] = await tx.$queryRaw<
    { allowed: boolean }[]
  >`SELECT vaartiva_can_vote_poll(${row.id}::uuid) AS allowed`;
  const [aggregate] = await tx.$queryRaw<
    { results: PollResults | null }[]
  >`SELECT vaartiva_poll_results(${row.id}::uuid) AS results`;
  return {
    id: row.id,
    question: row.question,
    description: row.description,
    status: row.status as PollStatus,
    revision: row.revision,
    selectionMode: row.selectionMode as Poll['selectionMode'],
    anonymous: row.anonymous,
    resultVisibility: row.resultVisibility as Poll['resultVisibility'],
    minSelections: row.minSelections,
    maxSelections: row.maxSelections,
    closesAt: row.closesAt?.toISOString() ?? null,
    openedAt: row.openedAt?.toISOString() ?? null,
    closedAt: row.closedAt?.toISOString() ?? null,
    options: row.options.map((option) => ({
      id: option.id,
      label: option.label,
      position: option.position,
    })),
    myVote: ballot
      ? {
          submittedAt: ballot.submittedAt.toISOString(),
          optionIds: ballot.selections.map((selection) => selection.optionId),
        }
      : null,
    results: aggregate?.results ?? null,
    capabilities: {
      manage,
      vote: row.status === 'OPEN' && !ballot && Boolean(eligibility?.allowed),
    },
  };
}
function event(scope: PollScope, row: { id: string; revision: number }) {
  publishAgendaEvent({
    type: 'poll.changed',
    meetingId: scope.meetingId,
    occurrenceId: scope.occurrenceId ?? null,
    itemId: row.id,
    revision: row.revision,
  });
}
export function listPolls(
  database: PrismaClient,
  principal: AuthPrincipal,
  scope: PollScope,
  offset = 0,
) {
  const expired: { id: string; revision: number }[] = [];
  return withAuthorizationContext(
    database,
    { kind: 'registered', principal, ...scope },
    async (tx) => {
      await lockPollScope(tx, scope.meetingId);
      const facts = await contextFor(
        tx,
        principal,
        scope.meetingId,
        scope.occurrenceId,
        'poll.read',
      );
      if (!facts.membership || !facts.role) throw unavailable();
      const manage =
        !facts.scopeClosed &&
        evaluatePolicy({
          action: 'poll.manage',
          principal,
          workspaceId: facts.meeting.workspaceId,
          meetingId: scope.meetingId,
          membership: { userId: principal.userId, active: true },
          meetingRole: facts.role,
          status: facts.meeting.status,
        }).allowed;
      const rows = await tx.meetingPoll.findMany({
        where: whereScope(scope),
        include,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: offset,
        take: 21,
      });
      const polls: Poll[] = [];
      for (const row of rows.slice(0, 20)) {
        await lockPoll(tx, row.id);
        const current = await tx.meetingPoll.findUniqueOrThrow({ where: { id: row.id }, include });
        const resolved = await closedIfExpired(tx, current, principal, facts.membership.id);
        if (resolved.status !== current.status) expired.push(resolved);
        polls.push(await view(tx, resolved, principal.userId, manage));
      }
      return {
        polls,
        nextOffset: rows.length > 20 ? offset + 20 : null,
        capabilities: { create: manage },
      };
    },
  ).then((page) => {
    for (const row of expired) event(scope, row);
    return page;
  });
}
export async function createPoll(
  database: PrismaClient,
  principal: AuthPrincipal,
  scope: PollScope,
  fields: PollFields,
  requestId: string,
) {
  const result = await withAuthorizationContext(
    database,
    { kind: 'registered', principal, ...scope },
    async (tx) => {
      await lockPollScope(tx, scope.meetingId);
      const key = `polls:${scope.meetingId}:${scope.occurrenceId ?? 'meeting'}`;
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key},0)) IS NULL AS locked`;
      const facts = await contextFor(
        tx,
        principal,
        scope.meetingId,
        scope.occurrenceId,
        'poll.create',
      );
      if (!facts.membership) throw unavailable();
      const requestDigest = createHash('sha256')
        .update(
          JSON.stringify({
            ...fields,
            closesAt: fields.closesAt?.toISOString() ?? null,
            ...whereScope(scope),
          }),
        )
        .digest('hex');
      const prior = await tx.meetingPoll.findUnique({
        where: { meetingId_requestId: { meetingId: scope.meetingId, requestId } },
        include,
      });
      if (prior) {
        if (
          prior.requestDigest !== requestDigest ||
          prior.creatorMembershipId !== facts.membership.id
        )
          throw conflict();
        return view(tx, prior, principal.userId, true);
      }
      if ((await tx.meetingPoll.count({ where: whereScope(scope) })) >= 100)
        throw new AppError(409, 'POLL_LIMIT', 'This meeting scope contains the maximum 100 polls.');
      const { options, ...data } = fields;
      const row = await tx.meetingPoll.create({
        data: {
          id: randomUUID(),
          workspaceId: facts.meeting.workspaceId,
          ...whereScope(scope),
          creatorMembershipId: facts.membership.id,
          requestId,
          requestDigest,
          ...data,
          options: {
            create: options.map((label, position) => ({ id: randomUUID(), label, position })),
          },
        },
        include,
      });
      await recordAccessChange(tx, {
        workspaceId: row.workspaceId,
        meetingId: scope.meetingId,
        actorUserId: principal.userId,
        actorMembershipId: facts.membership.id,
        action: 'poll.created',
        targetType: 'meeting_poll',
        targetId: row.id,
        resultingValue: 'revision:1',
      });
      return view(tx, row, principal.userId, true);
    },
  );
  event(scope, result);
  return result;
}
export async function updatePoll(
  database: PrismaClient,
  principal: AuthPrincipal,
  scope: PollScope,
  pollId: string,
  input: { expectedRevision: number; status?: PollStatus; fields?: PollFields },
) {
  const result = await withAuthorizationContext(
    database,
    { kind: 'registered', principal, ...scope },
    async (tx) => {
      await lockPollScope(tx, scope.meetingId);
      await lockPoll(tx, pollId);
      const facts = await contextFor(
        tx,
        principal,
        scope.meetingId,
        scope.occurrenceId,
        'poll.manage',
      );
      if (!facts.membership) throw unavailable();
      const prior = await tx.meetingPoll.findFirst({
        where: { id: pollId, ...whereScope(scope) },
        include,
      });
      if (!prior) throw unavailable();
      const row = await closedIfExpired(tx, prior, principal, facts.membership.id);
      if (
        input.status === row.status &&
        !input.fields &&
        ['CLOSED', 'CANCELED'].includes(row.status)
      )
        return view(tx, row, principal.userId, true);
      if (row.revision !== input.expectedRevision) throw conflict();
      if (input.fields && row.status !== 'DRAFT')
        throw new AppError(409, 'POLL_FROZEN', 'Only draft polls may be edited.');
      if (input.status && !pollTransitions[row.status as PollStatus].includes(input.status))
        throw new AppError(409, 'INVALID_TRANSITION', 'Poll transition is not allowed.');
      if (
        input.status === 'OPEN' &&
        (facts.meeting.status !== 'IN_PROGRESS' || (row.closesAt && row.closesAt <= new Date()))
      )
        throw new AppError(
          409,
          'POLL_CLOSED',
          'An active meeting and future deadline are required.',
        );
      const { options, ...fields } = input.fields ?? {};
      if (options) await tx.pollOption.deleteMany({ where: { pollId } });
      const updated = await tx.meetingPoll.update({
        where: { id: pollId, revision: input.expectedRevision },
        data: {
          ...fields,
          ...(options
            ? {
                options: {
                  create: options.map((label, position) => ({ id: randomUUID(), label, position })),
                },
              }
            : {}),
          ...(input.status
            ? {
                status: input.status,
                ...(input.status === 'OPEN' ? { openedAt: new Date() } : { closedAt: new Date() }),
              }
            : {}),
          revision: { increment: 1 },
        },
        include,
      });
      await recordAccessChange(tx, {
        workspaceId: row.workspaceId,
        meetingId: scope.meetingId,
        actorUserId: principal.userId,
        actorMembershipId: facts.membership.id,
        action: input.status ? 'poll.transitioned' : 'poll.updated',
        targetType: 'meeting_poll',
        targetId: pollId,
        resultingValue: `${updated.status}:revision:${updated.revision}`,
      });
      return view(tx, updated, principal.userId, true);
    },
  );
  event(scope, result);
  return result;
}
export async function votePoll(
  database: PrismaClient,
  principal: AuthPrincipal,
  scope: PollScope,
  pollId: string,
  optionIds: string[],
  requestId: string,
) {
  return withAuthorizationContext(
    database,
    { kind: 'registered', principal, ...scope },
    async (tx) => {
      await lockPollScope(tx, scope.meetingId);
      await lockPoll(tx, pollId);
      const facts = await contextFor(
        tx,
        principal,
        scope.meetingId,
        scope.occurrenceId,
        'poll.vote',
      );
      if (!facts.membership) throw unavailable();
      const row = await tx.meetingPoll.findFirst({
        where: { id: pollId, ...whereScope(scope) },
        include,
      });
      if (!row) throw unavailable();
      const existing = await tx.pollBallot.findUnique({
        where: { pollId_voterUserId: { pollId, voterUserId: principal.userId } },
        include: { selections: true },
      });
      if (existing) {
        if (
          existing.requestId === requestId &&
          JSON.stringify(existing.selections.map((v) => v.optionId).sort()) ===
            JSON.stringify([...optionIds].sort())
        )
          return { submitted: true };
        console.warn(
          JSON.stringify({ event: 'poll.vote.rejected', pollId, reason: 'DUPLICATE_BALLOT' }),
        );
        throw new AppError(
          409,
          'DUPLICATE_BALLOT',
          'Your final ballot has already been submitted.',
        );
      }
      const [clock] = await tx.$queryRaw<
        { expired: boolean }[]
      >`SELECT ${row.closesAt}::timestamptz<=clock_timestamp() AS expired`;
      if (row.status !== 'OPEN' || clock?.expired)
        throw new AppError(409, 'POLL_CLOSED', 'Voting is closed.');
      const [eligibility] = await tx.$queryRaw<
        { allowed: boolean }[]
      >`SELECT vaartiva_can_vote_poll(${pollId}::uuid) AS allowed`;
      if (!eligibility?.allowed) {
        console.warn(JSON.stringify({ event: 'poll.vote.rejected', pollId, reason: 'INELIGIBLE' }));
        throw new AppError(
          403,
          'POLL_INELIGIBLE',
          'You are not currently eligible to vote in this poll.',
        );
      }
      if (
        optionIds.length < row.minSelections ||
        optionIds.length > row.maxSelections ||
        new Set(optionIds).size !== optionIds.length ||
        optionIds.some((choice) => !row.options.some((option) => option.id === choice))
      )
        throw new AppError(
          400,
          'INVALID_CHOICES',
          'Choose the permitted number of options from this poll.',
        );
      // Database function has no arbitrary identity parameter and atomically creates the complete ballot.
      await tx.$queryRaw`SELECT vaartiva_cast_poll_ballot(${pollId}::uuid,${requestId}::uuid,${optionIds}::uuid[]) AS ballot_id`;
      // Deliberately emit no per-voter audit or realtime event linking an anonymous voter to a poll.
      return { submitted: true };
    },
  ).catch((error: unknown) => {
    const code =
      typeof error === 'object' &&
      error !== null &&
      'meta' in error &&
      typeof error.meta === 'object' &&
      error.meta !== null &&
      'code' in error.meta
        ? error.meta.code
        : undefined;
    if (code === '23505')
      throw new AppError(409, 'DUPLICATE_BALLOT', 'Your final ballot has already been submitted.');
    if (code === '23514')
      throw new AppError(
        409,
        'POLL_CLOSED',
        'Voting is closed or the ballot no longer satisfies poll limits.',
      );
    if (code === '42501') throw unavailable();
    if (code === '40P01') throw conflict();
    throw error;
  });
}

export function listNamedBallots(
  database: PrismaClient,
  principal: AuthPrincipal,
  scope: PollScope,
  pollId: string,
  offset: number,
) {
  return withAuthorizationContext(
    database,
    { kind: 'registered', principal, ...scope },
    async (tx) => {
      const facts = await contextFor(
        tx,
        principal,
        scope.meetingId,
        scope.occurrenceId,
        'poll.read',
      );
      if (!facts.membership || !facts.role) throw unavailable();
      const row = await tx.meetingPoll.findFirst({ where: { id: pollId, ...whereScope(scope) } });
      if (!row || row.anonymous || row.status !== 'CLOSED') throw unavailable();
      const [permission] = await tx.$queryRaw<
        { results: PollResults | null }[]
      >`SELECT vaartiva_poll_results(${pollId}::uuid) AS results`;
      if (!permission?.results) throw unavailable();
      const rows = await tx.$queryRaw<
        { membership_id: string; name: string; submitted_at: Date; option_ids: string[] }[]
      >`SELECT * FROM vaartiva_named_poll_ballots(${pollId}::uuid,${offset}::integer)`;
      return {
        ballots: rows.slice(0, 50).map((row) => ({
          membershipId: row.membership_id,
          name: row.name,
          submittedAt: row.submitted_at.toISOString(),
          optionIds: row.option_ids,
        })),
        nextOffset: rows.length > 50 ? offset + 50 : null,
      };
    },
  );
}

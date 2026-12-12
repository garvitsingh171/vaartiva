import { randomUUID, createHash } from 'node:crypto';
import { decisionTransitions, type DecisionStatus } from '@vaartiva/contracts/decisions';
import type { Prisma } from '../../database/generated/prisma/client.js';
import type { PrismaClient } from '../../database/client.js';
import type { AuthPrincipal } from '../../auth/require-auth.js';
import type { GuestPrincipal } from '../guest/guest.session.js';
import { evaluatePolicy, authorize } from '../../authorization/policy.js';
import { withAuthorizationContext } from '../../database/authorization-context.js';
import { AppError } from '../../middleware/app-error.js';
import { recordAccessChange } from '../access/audit.js';
import { contextFor } from './agenda.service.js';
import { publishAgendaEvent } from './agenda.events.js';

type Scope = { meetingId: string; occurrenceId?: string | null };
export type DecisionFields = {
  title: string;
  description: string | null;
  rationale: string | null;
  ownerMembershipId: string | null;
  agendaItemId: string | null;
};
export type DecisionQuery = {
  status?: DecisionStatus;
  ownerMembershipId?: string;
  agendaItemId?: string;
  q?: string;
  before?: string;
  archived?: boolean;
};
const unavailable = () => new AppError(404, 'NOT_FOUND', 'Meeting decisions unavailable.');
const conflict = () =>
  new AppError(409, 'CONFLICT', 'This decision changed. Refresh before applying your change.');
const include = {
  owner: { select: { id: true, removedAt: true, user: { select: { displayName: true } } } },
  agendaItem: { select: { id: true, title: true } },
} as const;
type Row = Prisma.MeetingDecisionGetPayload<{ include: typeof include }>;
function view(row: Row) {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    rationale: row.rationale,
    status: row.status,
    revision: row.revision,
    creatorMembershipId: row.creatorMembershipId,
    ownerMembershipId: row.ownerMembershipId,
    owner: row.owner
      ? { id: row.owner.id, name: row.owner.user.displayName, active: row.owner.removedAt === null }
      : null,
    agendaItem: row.agendaItem,
    agendaItemId: row.agendaItemId,
    finalizedById: row.finalizedById,
    decidedAt: row.decidedAt?.toISOString() ?? null,
    archivedAt: row.archivedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
async function validateLinks(
  tx: Prisma.TransactionClient,
  scope: Scope,
  workspaceId: string,
  fields: Partial<DecisionFields>,
) {
  if (fields.ownerMembershipId) {
    // An owner has an active membership AND a durable role in this meeting. Assignment grants no authority.
    const member = await tx.workspaceMember.findFirst({
      where: { id: fields.ownerMembershipId, workspaceId, removedAt: null },
      select: { id: true },
    });
    const participant =
      member &&
      (await tx.meetingParticipant.findFirst({
        where: { workspaceId, meetingId: scope.meetingId, workspaceMemberId: member.id },
        select: { id: true },
      }));
    if (!participant)
      throw new AppError(400, 'INVALID_OWNER', 'Choose a current registered meeting participant.');
  }
  if (fields.agendaItemId) {
    const item = await tx.agendaItem.findFirst({
      where: {
        id: fields.agendaItemId,
        workspaceId,
        meetingId: scope.meetingId,
        agenda: { occurrenceId: scope.occurrenceId ?? null },
      },
      select: { id: true },
    });
    if (!item)
      throw new AppError(
        400,
        'INVALID_AGENDA_ITEM',
        'Choose an agenda item from this meeting occurrence.',
      );
  }
}
async function lock(tx: Prisma.TransactionClient, scope: Scope) {
  const key = `decisions:${scope.meetingId}:${scope.occurrenceId ?? 'meeting'}`;
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key},0)) IS NULL AS locked`;
}
async function queryRows(tx: Prisma.TransactionClient, scope: Scope, query: DecisionQuery) {
  const where: Prisma.MeetingDecisionWhereInput = {
    meetingId: scope.meetingId,
    occurrenceId: scope.occurrenceId ?? null,
    archivedAt: query.archived ? { not: null } : null,
    ...(query.status ? { status: query.status } : {}),
    ...(query.ownerMembershipId ? { ownerMembershipId: query.ownerMembershipId } : {}),
    ...(query.agendaItemId ? { agendaItemId: query.agendaItemId } : {}),
    ...(query.q
      ? {
          OR: [
            { title: { contains: query.q, mode: 'insensitive' } },
            { description: { contains: query.q, mode: 'insensitive' } },
          ],
        }
      : {}),
  };
  const cursor =
    query.before &&
    (await tx.meetingDecision.findFirst({
      where: {
        id: query.before,
        meetingId: scope.meetingId,
        occurrenceId: scope.occurrenceId ?? null,
      },
      select: { id: true, createdAt: true },
    }));
  if (query.before && !cursor)
    throw new AppError(400, 'INVALID_CURSOR', 'Decision cursor unavailable.');
  const rows = await tx.meetingDecision.findMany({
    where: {
      AND: [
        where,
        ...(cursor
          ? [
              {
                OR: [
                  { createdAt: { lt: cursor.createdAt } },
                  { createdAt: cursor.createdAt, id: { lt: cursor.id } },
                ],
              },
            ]
          : []),
      ],
    },
    include,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 21,
  });
  return {
    decisions: rows.slice(0, 20).map(view),
    nextBefore: rows.length > 20 ? rows[19]!.id : null,
  };
}
export function listDecisions(
  database: PrismaClient,
  principal: AuthPrincipal,
  scope: Scope,
  query: DecisionQuery,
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
        'decision.read',
      );
      const policyFacts = {
        principal,
        workspaceId: facts.meeting.workspaceId,
        meetingId: scope.meetingId,
        membership: facts.membership ? { userId: facts.membership.userId, active: true } : null,
        meetingRole: facts.role,
        status: facts.meeting.status,
      };
      const capabilities = {
        create:
          !facts.scopeClosed &&
          evaluatePolicy({ ...policyFacts, action: 'decision.create' }).allowed,
        manage:
          !facts.scopeClosed &&
          evaluatePolicy({ ...policyFacts, action: 'decision.manage' }).allowed,
      };
      // Eligible choices are bounded by the meeting roster, not the workspace directory.
      const owners = capabilities.manage
        ? await tx.meetingParticipant.findMany({
            where: { meetingId: scope.meetingId, workspaceMember: { removedAt: null } },
            select: {
              workspaceMember: { select: { id: true, user: { select: { displayName: true } } } },
            },
            take: 100,
          })
        : [];
      return {
        ...(await queryRows(tx, scope, query)),
        capabilities,
        owners: owners.flatMap((row) =>
          row.workspaceMember
            ? [{ id: row.workspaceMember.id, name: row.workspaceMember.user.displayName }]
            : [],
        ),
      };
    },
  );
}
export function listGuestDecisions(
  database: PrismaClient,
  principal: GuestPrincipal,
  query: DecisionQuery,
) {
  authorize(
    {
      action: 'decision.read',
      principal,
      workspaceId: principal.workspaceId,
      meetingId: principal.meetingId,
      membership: null,
      meetingRole: null,
      status: 'IN_PROGRESS',
    },
    unavailable(),
  );
  return withAuthorizationContext(database, { kind: 'guest', principal }, async (tx) => ({
    ...(await queryRows(
      tx,
      { meetingId: principal.meetingId, occurrenceId: principal.occurrenceId },
      query,
    )),
    capabilities: { create: false, manage: false },
    owners: [],
  }));
}
export function getDecision(
  database: PrismaClient,
  principal: AuthPrincipal,
  scope: Scope,
  decisionId: string,
) {
  return withAuthorizationContext(
    database,
    { kind: 'registered', principal, ...scope },
    async (tx) => {
      await contextFor(tx, principal, scope.meetingId, scope.occurrenceId, 'decision.read');
      const row = await tx.meetingDecision.findFirst({
        where: {
          id: decisionId,
          meetingId: scope.meetingId,
          occurrenceId: scope.occurrenceId ?? null,
        },
        include,
      });
      if (!row) throw unavailable();
      return view(row);
    },
  );
}
export async function createDecision(
  database: PrismaClient,
  principal: AuthPrincipal,
  scope: Scope,
  fields: DecisionFields,
  requestId: string,
) {
  const result = await withAuthorizationContext(
    database,
    { kind: 'registered', principal, ...scope },
    async (tx) => {
      await lock(tx, scope);
      const { meeting, membership } = await contextFor(
        tx,
        principal,
        scope.meetingId,
        scope.occurrenceId,
        'decision.create',
      );
      if (!membership) throw unavailable();
      const digest = createHash('sha256').update(JSON.stringify(fields)).digest('hex');
      const existing = await tx.meetingDecision.findFirst({
        where: { meetingId: scope.meetingId, requestId },
        include,
      });
      if (existing) {
        if (
          existing.creatorMembershipId !== membership.id ||
          existing.requestDigest !== digest ||
          existing.occurrenceId !== (scope.occurrenceId ?? null)
        )
          throw conflict();
        return view(existing);
      }
      if (
        (await tx.meetingDecision.count({
          where: { meetingId: scope.meetingId, occurrenceId: scope.occurrenceId ?? null },
        })) >= 500
      )
        throw new AppError(409, 'REGISTER_FULL', 'This meeting decision register is full.');
      // Proposers may suggest text. Assignment and agenda linking require decision-management authority.
      if (fields.ownerMembershipId || fields.agendaItemId)
        await contextFor(tx, principal, scope.meetingId, scope.occurrenceId, 'decision.manage');
      await validateLinks(tx, scope, meeting.workspaceId, fields);
      const row = await tx.meetingDecision.create({
        data: {
          id: randomUUID(),
          workspaceId: meeting.workspaceId,
          meetingId: scope.meetingId,
          occurrenceId: scope.occurrenceId ?? null,
          creatorMembershipId: membership.id,
          requestId,
          requestDigest: digest,
          ...fields,
        },
        include,
      });
      await recordAccessChange(tx, {
        workspaceId: meeting.workspaceId,
        meetingId: scope.meetingId,
        actorUserId: principal.userId,
        actorMembershipId: membership.id,
        action: 'decision.created',
        targetType: 'meeting_decision',
        targetId: row.id,
        resultingValue: 'revision:1',
      });
      return view(row);
    },
  );
  publishAgendaEvent({
    type: 'decision.changed',
    meetingId: scope.meetingId,
    occurrenceId: scope.occurrenceId ?? null,
    revision: result.revision,
    itemId: result.id,
  });
  return result;
}
export async function updateDecision(
  database: PrismaClient,
  principal: AuthPrincipal,
  scope: Scope,
  decisionId: string,
  input: Partial<DecisionFields> & {
    expectedRevision: number;
    status?: DecisionStatus;
    archive?: boolean;
  },
) {
  const result = await withAuthorizationContext(
    database,
    { kind: 'registered', principal, ...scope },
    async (tx) => {
      await lock(tx, scope);
      const { meeting, membership } = await contextFor(
        tx,
        principal,
        scope.meetingId,
        scope.occurrenceId,
        'decision.manage',
      );
      if (!membership) throw unavailable();
      const current = await tx.meetingDecision.findFirst({
        where: {
          id: decisionId,
          meetingId: scope.meetingId,
          occurrenceId: scope.occurrenceId ?? null,
        },
        include,
      });
      if (!current) throw unavailable();
      if (current.revision !== input.expectedRevision || current.archivedAt) throw conflict();
      const { archive, status, ...rest } = input;
      const fields = { ...rest };
      delete (fields as Partial<typeof rest>).expectedRevision;
      if (
        ['ACCEPTED', 'REJECTED', 'SUPERSEDED'].includes(current.status) &&
        Object.keys(fields).length
      )
        throw new AppError(
          409,
          'FINALIZED_DECISION',
          'Final decisions are immutable. Supersede this outcome and create a new proposal.',
        );
      if (
        status !== undefined &&
        !decisionTransitions[current.status as DecisionStatus].includes(status)
      )
        throw new AppError(409, 'INVALID_TRANSITION', 'Decision status transition is not allowed.');
      await validateLinks(tx, scope, meeting.workspaceId, fields);
      const now = new Date();
      const row = await tx.meetingDecision.update({
        where: { id: current.id, revision: input.expectedRevision },
        data: {
          ...fields,
          ...(status
            ? {
                status,
                ...(['ACCEPTED', 'REJECTED'].includes(status)
                  ? { finalizedById: membership.id, decidedAt: now }
                  : {}),
              }
            : {}),
          ...(archive ? { archivedAt: now } : {}),
          revision: { increment: 1 },
        },
        include,
      });
      await recordAccessChange(tx, {
        workspaceId: meeting.workspaceId,
        meetingId: scope.meetingId,
        actorUserId: principal.userId,
        actorMembershipId: membership.id,
        action: archive
          ? 'decision.archived'
          : status
            ? 'decision.transitioned'
            : 'decision.updated',
        targetType: 'meeting_decision',
        targetId: row.id,
        previousValue: `${current.status}:revision:${current.revision}`,
        resultingValue: `${row.status}:revision:${row.revision}`,
      });
      return view(row);
    },
  );
  publishAgendaEvent({
    type: 'decision.changed',
    meetingId: scope.meetingId,
    occurrenceId: scope.occurrenceId ?? null,
    revision: result.revision,
    itemId: result.id,
  });
  return result;
}

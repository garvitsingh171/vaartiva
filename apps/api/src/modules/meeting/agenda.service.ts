import { randomUUID } from 'node:crypto';
import type { Prisma } from '../../database/generated/prisma/client.js';
import type { PrismaClient } from '../../database/client.js';
import type { AuthPrincipal } from '../../auth/require-auth.js';
import type { GuestPrincipal } from '../guest/guest.session.js';
import { authorize, evaluatePolicy } from '../../authorization/policy.js';
import { withAuthorizationContext } from '../../database/authorization-context.js';
import { AppError } from '../../middleware/app-error.js';
import { findActiveWorkspaceMembership } from '../../database/repositories/workspace.repository.js';
import { recordAccessChange } from '../access/audit.js';
import { issueCollaborationGrant, type CollaborationGrant } from './collaboration-grant.js';
import { publishAgendaEvent } from './agenda.events.js';

type Status = 'SCHEDULED' | 'IN_PROGRESS' | 'ENDED' | 'CANCELLED';
type Role = 'HOST' | 'CO_HOST' | 'PARTICIPANT';
export type CollaborativeAction =
  | 'agenda.read'
  | 'agenda.create'
  | 'agenda.update'
  | 'agenda.delete'
  | 'agenda.reorder'
  | 'agenda.manageStatus'
  | 'document.read'
  | 'document.connect'
  | 'document.version.read'
  | 'document.version.create'
  | 'document.version.restore'
  | 'poll.read'
  | 'poll.create'
  | 'poll.manage'
  | 'poll.vote'
  | 'decision.read'
  | 'decision.create'
  | 'decision.manage';
type Request = { meetingId: string; occurrenceId?: string | null };
type ItemInput = {
  title?: string;
  description?: string | null;
  estimatedMinutes?: number | null;
  status?: 'PENDING' | 'IN_PROGRESS' | 'COMPLETED' | 'SKIPPED';
  expectedRevision: number;
};

const unavailable = () => new AppError(404, 'NOT_FOUND', 'Meeting agenda unavailable.');
const conflict = () => new AppError(409, 'CONFLICT', 'The agenda changed. Refresh and try again.');

export async function contextFor(
  tx: Prisma.TransactionClient,
  principal: AuthPrincipal,
  meetingId: string,
  occurrenceId: string | null | undefined,
  action: CollaborativeAction,
) {
  const meeting = await tx.meeting.findUnique({
    where: { id: meetingId },
    select: { id: true, workspaceId: true, status: true },
  });
  if (!meeting) throw unavailable();
  if (
    !occurrenceId &&
    (await tx.meetingSchedule.findUnique({ where: { meetingId }, select: { id: true } }))
  )
    throw new AppError(
      400,
      'OCCURRENCE_REQUIRED',
      'Choose a meeting occurrence to access its collaboration artifacts.',
    );
  let scopeClosed = false;
  if (occurrenceId) {
    const occurrence = await tx.meetingOccurrence.findFirst({
      where: { id: occurrenceId, meetingId, workspaceId: meeting.workspaceId },
      select: { id: true, status: true },
    });
    if (!occurrence) throw unavailable();
    scopeClosed = occurrence.status === 'COMPLETED' || occurrence.status === 'CANCELLED';
  }
  const membership = await findActiveWorkspaceMembership(tx, principal.userId, meeting.workspaceId);
  const roles = await tx.$queryRaw<
    { role: Role | null }[]
  >`SELECT vaartiva_meeting_role(${meetingId}::uuid) AS role`;
  const role = roles[0]?.role ?? null;
  const admitted =
    role === null &&
    (action === 'agenda.read' || action === 'document.read' || action === 'decision.read')
      ? await tx.admissionRequest.findFirst({
          where: {
            meetingId,
            userId: principal.userId,
            occurrenceId: occurrenceId ?? null,
            status: 'ADMITTED',
            expiresAt: { gt: new Date() },
          },
          select: { id: true },
        })
      : null;
  authorize(
    {
      action,
      principal,
      workspaceId: meeting.workspaceId,
      meetingId,
      membership: membership ? { userId: membership.userId, active: true } : null,
      meetingRole: role,
      status: meeting.status as Status,
      ...(admitted ? { admission: { active: true } } : {}),
    },
    unavailable(),
  );
  if (
    scopeClosed &&
    action !== 'agenda.read' &&
    action !== 'document.read' &&
    action !== 'document.version.read' &&
    action !== 'poll.read' &&
    action !== 'decision.read'
  )
    throw unavailable();
  return { meeting, membership, role, scopeClosed, admitted: Boolean(admitted) };
}

async function ensureAgenda(
  tx: Prisma.TransactionClient,
  meetingId: string,
  workspaceId: string,
  occurrenceId?: string | null,
) {
  const lockKey = `agenda:${meetingId}:${occurrenceId ?? 'meeting'}`;
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0)) IS NULL AS locked`;
  const existing = await tx.meetingAgenda.findFirst({
    where: { meetingId, occurrenceId: occurrenceId ?? null },
    select: { id: true, revision: true },
  });
  if (existing) return existing;
  return tx.meetingAgenda.create({
    data: { id: randomUUID(), workspaceId, meetingId, occurrenceId: occurrenceId ?? null },
    select: { id: true, revision: true },
  });
}

async function run<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    const code =
      typeof error === 'object' &&
      error !== null &&
      'meta' in error &&
      typeof error.meta === 'object' &&
      error.meta !== null &&
      'code' in error.meta
        ? error.meta.code
        : undefined;
    if (code === '42501') throw unavailable();
    throw error;
  }
}

export async function getAgenda(
  database: PrismaClient,
  principal: AuthPrincipal,
  request: Request,
  createIfMissing = true,
) {
  return run(() =>
    withAuthorizationContext(
      database,
      { kind: 'registered', principal, meetingId: request.meetingId },
      async (tx) => {
        const { meeting, admitted } = await contextFor(
          tx,
          principal,
          request.meetingId,
          request.occurrenceId,
          'agenda.read',
        );
        const agenda =
          admitted || !createIfMissing
            ? await tx.meetingAgenda.findFirst({
                where: { meetingId: request.meetingId, occurrenceId: request.occurrenceId ?? null },
                select: { id: true, revision: true },
              })
            : await ensureAgenda(tx, request.meetingId, meeting.workspaceId, request.occurrenceId);
        if (!agenda) return { agendaId: null, revision: 0, readOnly: true, items: [] };
        const items = await tx.agendaItem.findMany({
          where: { agendaId: agenda.id },
          orderBy: [{ position: 'asc' }, { id: 'asc' }],
        });
        return {
          agendaId: agenda.id,
          revision: agenda.revision,
          readOnly: admitted,
          items: items.map(itemView),
        };
      },
    ),
  );
}

export function getGuestAgenda(database: PrismaClient, principal: GuestPrincipal) {
  if (principal.status !== 'ADMITTED') throw unavailable();
  authorize(
    {
      action: 'agenda.read',
      principal,
      workspaceId: principal.workspaceId,
      meetingId: principal.meetingId,
      membership: null,
      meetingRole: null,
      status: 'IN_PROGRESS',
    },
    unavailable(),
  );
  return run(() =>
    withAuthorizationContext(database, { kind: 'guest', principal }, async (tx) => {
      const agenda = await tx.meetingAgenda.findFirst({
        where: { meetingId: principal.meetingId, occurrenceId: principal.occurrenceId },
        select: { id: true, revision: true },
      });
      if (!agenda) return { agendaId: null, revision: 0, readOnly: true, items: [] };
      const items = await tx.agendaItem.findMany({
        where: { agendaId: agenda.id },
        orderBy: [{ position: 'asc' }, { id: 'asc' }],
      });
      return {
        agendaId: agenda.id,
        revision: agenda.revision,
        readOnly: true,
        items: items.map(itemView),
      };
    }),
  );
}

function itemView(item: {
  id: string;
  title: string;
  description: string | null;
  position: number;
  estimatedMinutes: number | null;
  status: string;
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: item.id,
    title: item.title,
    description: item.description,
    position: item.position,
    estimatedMinutes: item.estimatedMinutes,
    status: item.status,
    completedAt: item.completedAt?.toISOString() ?? null,
    createdAt: item.createdAt.toISOString(),
    updatedAt: item.updatedAt.toISOString(),
  };
}

export async function createAgendaItem(
  database: PrismaClient,
  principal: AuthPrincipal,
  request: Request,
  input: { title: string; description: string | null; estimatedMinutes: number | null },
) {
  return run(() =>
    withAuthorizationContext(
      database,
      { kind: 'registered', principal, meetingId: request.meetingId },
      async (tx) => {
        const { meeting, membership } = await contextFor(
          tx,
          principal,
          request.meetingId,
          request.occurrenceId,
          'agenda.create',
        );
        if (!membership) throw unavailable();
        const agenda = await ensureAgenda(
          tx,
          request.meetingId,
          meeting.workspaceId,
          request.occurrenceId,
        );
        const position = await tx.agendaItem.count({ where: { agendaId: agenda.id } });
        if (position >= 100)
          throw new AppError(409, 'AGENDA_FULL', 'An agenda can contain at most 100 items.');
        const created = await tx.agendaItem.create({
          data: {
            id: randomUUID(),
            workspaceId: meeting.workspaceId,
            meetingId: request.meetingId,
            agendaId: agenda.id,
            creatorMembershipId: membership.id,
            title: input.title,
            description: input.description,
            estimatedMinutes: input.estimatedMinutes,
            position,
          },
        });
        const updated = await tx.meetingAgenda.update({
          where: { id: agenda.id },
          data: { revision: { increment: 1 }, updatedAt: new Date() },
          select: { revision: true },
        });
        await recordAccessChange(tx, {
          workspaceId: meeting.workspaceId,
          meetingId: request.meetingId,
          actorUserId: principal.userId,
          actorMembershipId: membership.id,
          action: 'meeting.agenda.item.created',
          targetType: 'agenda_item',
          targetId: created.id,
          resultingValue: `revision:${updated.revision}`,
        });
        return { revision: updated.revision, item: itemView(created) };
      },
    ),
  ).then((result) => {
    publishAgendaEvent({
      type: 'agenda.item.created',
      meetingId: request.meetingId,
      occurrenceId: request.occurrenceId ?? null,
      revision: result.revision,
      itemId: result.item.id,
    });
    return result;
  });
}

export async function updateAgendaItem(
  database: PrismaClient,
  principal: AuthPrincipal,
  request: Request,
  itemId: string,
  input: ItemInput,
) {
  return run(() =>
    withAuthorizationContext(
      database,
      { kind: 'registered', principal, meetingId: request.meetingId },
      async (tx) => {
        const { meeting, membership } = await contextFor(
          tx,
          principal,
          request.meetingId,
          request.occurrenceId,
          input.status === undefined ? 'agenda.update' : 'agenda.manageStatus',
        );
        const agenda = await ensureAgenda(
          tx,
          request.meetingId,
          meeting.workspaceId,
          request.occurrenceId,
        );
        const current = await tx.agendaItem.findFirst({
          where: { id: itemId, agendaId: agenda.id },
          select: { id: true, status: true },
        });
        if (!current) throw unavailable();
        if (agenda.revision !== input.expectedRevision) throw conflict();
        if (input.status !== undefined) {
          const transitions: Record<string, readonly string[]> = {
            PENDING: ['IN_PROGRESS', 'COMPLETED', 'SKIPPED'],
            IN_PROGRESS: ['PENDING', 'COMPLETED', 'SKIPPED'],
            COMPLETED: ['PENDING', 'IN_PROGRESS'],
            SKIPPED: ['PENDING'],
          };
          if (
            current.status !== input.status &&
            !transitions[current.status]?.includes(input.status)
          )
            throw new AppError(
              409,
              'INVALID_TRANSITION',
              'Agenda status transition is not allowed.',
            );
        }
        const now = new Date();
        const updatedItem = await tx.agendaItem.update({
          where: { id: current.id },
          data: {
            ...(input.title !== undefined ? { title: input.title } : {}),
            ...(input.description !== undefined ? { description: input.description } : {}),
            ...(input.estimatedMinutes !== undefined
              ? { estimatedMinutes: input.estimatedMinutes }
              : {}),
            ...(input.status !== undefined
              ? { status: input.status, completedAt: input.status === 'COMPLETED' ? now : null }
              : {}),
            updatedAt: now,
          },
        });
        const updatedAgenda = await tx.meetingAgenda.update({
          where: { id: agenda.id },
          data: { revision: { increment: 1 }, updatedAt: now },
          select: { revision: true },
        });
        if (membership)
          await recordAccessChange(tx, {
            workspaceId: meeting.workspaceId,
            meetingId: request.meetingId,
            actorUserId: principal.userId,
            actorMembershipId: membership.id,
            action: 'meeting.agenda.item.updated',
            targetType: 'agenda_item',
            targetId: current.id,
            resultingValue: `revision:${updatedAgenda.revision}`,
          });
        return { revision: updatedAgenda.revision, item: itemView(updatedItem) };
      },
    ),
  ).then((result) => {
    publishAgendaEvent({
      type: 'agenda.item.updated',
      meetingId: request.meetingId,
      occurrenceId: request.occurrenceId ?? null,
      revision: result.revision,
      itemId: result.item.id,
    });
    return result;
  });
}

export async function deleteAgendaItem(
  database: PrismaClient,
  principal: AuthPrincipal,
  request: Request,
  itemId: string,
  expectedRevision: number,
) {
  return run(() =>
    withAuthorizationContext(
      database,
      { kind: 'registered', principal, meetingId: request.meetingId },
      async (tx) => {
        const { meeting, membership } = await contextFor(
          tx,
          principal,
          request.meetingId,
          request.occurrenceId,
          'agenda.delete',
        );
        const agenda = await ensureAgenda(
          tx,
          request.meetingId,
          meeting.workspaceId,
          request.occurrenceId,
        );
        if (agenda.revision !== expectedRevision) throw conflict();
        const item = await tx.agendaItem.findFirst({
          where: { id: itemId, agendaId: agenda.id },
          select: { id: true, position: true },
        });
        if (!item) throw unavailable();
        await tx.agendaItem.updateMany({
          where: { agendaId: agenda.id, position: { gt: item.position } },
          data: { position: { increment: 1000 } },
        });
        await tx.agendaItem.delete({ where: { id: item.id } });
        await tx.agendaItem.updateMany({
          where: { agendaId: agenda.id, position: { gt: 1000 } },
          data: { position: { decrement: 1001 } },
        });
        const updated = await tx.meetingAgenda.update({
          where: { id: agenda.id },
          data: { revision: { increment: 1 }, updatedAt: new Date() },
          select: { revision: true },
        });
        if (membership)
          await recordAccessChange(tx, {
            workspaceId: meeting.workspaceId,
            meetingId: request.meetingId,
            actorUserId: principal.userId,
            actorMembershipId: membership.id,
            action: 'meeting.agenda.item.deleted',
            targetType: 'agenda_item',
            targetId: item.id,
            resultingValue: `revision:${updated.revision}`,
          });
        return { revision: updated.revision };
      },
    ),
  ).then((result) => {
    publishAgendaEvent({
      type: 'agenda.item.deleted',
      meetingId: request.meetingId,
      occurrenceId: request.occurrenceId ?? null,
      revision: result.revision,
      itemId,
    });
    return result;
  });
}

export async function reorderAgenda(
  database: PrismaClient,
  principal: AuthPrincipal,
  request: Request,
  itemIds: string[],
  expectedRevision: number,
) {
  return run(() =>
    withAuthorizationContext(
      database,
      { kind: 'registered', principal, meetingId: request.meetingId },
      async (tx) => {
        const { meeting, membership } = await contextFor(
          tx,
          principal,
          request.meetingId,
          request.occurrenceId,
          'agenda.reorder',
        );
        const agenda = await ensureAgenda(
          tx,
          request.meetingId,
          meeting.workspaceId,
          request.occurrenceId,
        );
        if (agenda.revision !== expectedRevision) throw conflict();
        const rows = await tx.agendaItem.findMany({
          where: { agendaId: agenda.id },
          select: { id: true },
        });
        if (
          rows.length !== itemIds.length ||
          new Set(itemIds).size !== itemIds.length ||
          itemIds.some((id) => !rows.some((row) => row.id === id))
        )
          throw new AppError(
            400,
            'BAD_REQUEST',
            'Reorder must include every agenda item exactly once.',
          );
        await tx.agendaItem.updateMany({
          where: { agendaId: agenda.id },
          data: { position: { increment: 1000 } },
        });
        for (const [position, id] of itemIds.entries())
          await tx.agendaItem.update({ where: { id }, data: { position, updatedAt: new Date() } });
        const updated = await tx.meetingAgenda.update({
          where: { id: agenda.id },
          data: { revision: { increment: 1 }, updatedAt: new Date() },
          select: { revision: true },
        });
        if (membership)
          await recordAccessChange(tx, {
            workspaceId: meeting.workspaceId,
            meetingId: request.meetingId,
            actorUserId: principal.userId,
            actorMembershipId: membership.id,
            action: 'meeting.agenda.reordered',
            targetType: 'meeting_agenda',
            targetId: agenda.id,
            resultingValue: `revision:${updated.revision}`,
          });
        return { revision: updated.revision };
      },
    ),
  ).then((result) => {
    publishAgendaEvent({
      type: 'agenda.reordered',
      meetingId: request.meetingId,
      occurrenceId: request.occurrenceId ?? null,
      revision: result.revision,
    });
    return result;
  });
}

export async function getMeetingNotesDocument(
  database: PrismaClient,
  principal: AuthPrincipal,
  request: Request,
  documentType: 'MEETING_NOTES' | 'WHITEBOARD' = 'MEETING_NOTES',
) {
  return run(() =>
    withAuthorizationContext(
      database,
      { kind: 'registered', principal, meetingId: request.meetingId },
      async (tx) => {
        const { meeting, membership, role, scopeClosed, admitted } = await contextFor(
          tx,
          principal,
          request.meetingId,
          request.occurrenceId,
          'document.read',
        );
        const lockKey = `${documentType}:${request.meetingId}:${request.occurrenceId ?? 'meeting'}`;
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0)) IS NULL AS locked`;
        let document = await tx.collaborativeDocument.findFirst({
          where: {
            meetingId: request.meetingId,
            occurrenceId: request.occurrenceId ?? null,
            documentType,
          },
          select: { id: true, documentType: true, updatedAt: true, generation: true },
        });
        if (!document)
          document = await tx.collaborativeDocument.create({
            data: {
              id: randomUUID(),
              documentType,
              workspaceId: meeting.workspaceId,
              meetingId: request.meetingId,
              occurrenceId: request.occurrenceId ?? null,
            },
            select: { id: true, documentType: true, updatedAt: true, generation: true },
          });
        let readOnly = admitted || scopeClosed || meeting.status !== 'IN_PROGRESS';
        if (!readOnly && membership && role) {
          try {
            authorize(
              {
                action: 'document.connect',
                principal,
                workspaceId: meeting.workspaceId,
                meetingId: meeting.id,
                membership: { userId: membership.userId, active: true },
                meetingRole: role,
                status: meeting.status as Status,
              },
              unavailable(),
            );
          } catch {
            readOnly = true;
          }
        } else readOnly = true;
        return {
          documentId: document.id,
          generation: document.generation,
          documentType: document.documentType,
          updatedAt: document.updatedAt.toISOString(),
          readOnly,
          capabilities: {
            history: documentType === 'MEETING_NOTES' && Boolean(membership && role),
            createVersion: documentType === 'MEETING_NOTES' && !readOnly,
            restore:
              documentType === 'MEETING_NOTES' &&
              !readOnly &&
              evaluatePolicy({
                action: 'document.version.restore',
                principal,
                workspaceId: meeting.workspaceId,
                meetingId: meeting.id,
                membership: membership ? { userId: membership.userId, active: true } : null,
                meetingRole: role,
                status: meeting.status as Status,
              }).allowed,
          },
          grant: issueCollaborationGrant({
            kind: 'registered',
            documentId: document.id,
            generation: document.generation,
            meetingId: meeting.id,
            occurrenceId: request.occurrenceId ?? null,
            userId: principal.userId,
            sessionId: principal.sessionId,
            readOnly,
          }),
        };
      },
    ),
  );
}

export function getGuestMeetingNotesDocument(
  database: PrismaClient,
  principal: GuestPrincipal,
  documentType: 'MEETING_NOTES' | 'WHITEBOARD' = 'MEETING_NOTES',
) {
  if (principal.status !== 'ADMITTED') throw unavailable();
  authorize(
    {
      action: 'document.read',
      principal,
      workspaceId: principal.workspaceId,
      meetingId: principal.meetingId,
      membership: null,
      meetingRole: null,
      status: 'IN_PROGRESS',
    },
    unavailable(),
  );
  return run(() =>
    withAuthorizationContext(database, { kind: 'guest', principal }, async (tx) => {
      const lockKey = `${documentType}:${principal.meetingId}:${principal.occurrenceId ?? 'meeting'}`;
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0)) IS NULL AS locked`;
      let document = await tx.collaborativeDocument.findFirst({
        where: {
          meetingId: principal.meetingId,
          occurrenceId: principal.occurrenceId,
          documentType,
        },
        select: { id: true, documentType: true, updatedAt: true, generation: true },
      });
      if (!document)
        document = await tx.collaborativeDocument.create({
          data: {
            id: randomUUID(),
            documentType,
            workspaceId: principal.workspaceId,
            meetingId: principal.meetingId,
            occurrenceId: principal.occurrenceId,
          },
          select: { id: true, documentType: true, updatedAt: true, generation: true },
        });
      return {
        documentId: document.id,
        generation: document.generation,
        documentType: document.documentType,
        updatedAt: document.updatedAt.toISOString(),
        readOnly: true,
        capabilities: { history: false, createVersion: false, restore: false },
        grant: issueCollaborationGrant({
          kind: 'guest',
          documentId: document.id,
          generation: document.generation,
          meetingId: principal.meetingId,
          occurrenceId: principal.occurrenceId,
          guestId: principal.guestId,
          workspaceId: principal.workspaceId,
          sessionId: principal.sessionId,
          readOnly: true,
        }),
      };
    }),
  );
}

export async function authorizeDocumentGrant<T>(
  database: PrismaClient,
  grant: CollaborationGrant,
  action: CollaborativeAction,
  operation: (tx: Prisma.TransactionClient) => Promise<T>,
) {
  if (action === 'document.connect' && grant.readOnly)
    throw new AppError(403, 'FORBIDDEN', 'This document is read-only.');
  if (grant.kind === 'guest') {
    const principal: GuestPrincipal = {
      kind: 'guest',
      guestId: grant.guestId,
      sessionId: grant.sessionId,
      workspaceId: grant.workspaceId,
      meetingId: grant.meetingId,
      occurrenceId: grant.occurrenceId,
      displayName: '',
      status: 'ADMITTED',
    };
    authorize(
      {
        action,
        principal,
        workspaceId: grant.workspaceId,
        meetingId: grant.meetingId,
        membership: null,
        meetingRole: null,
        status: 'IN_PROGRESS',
      },
      unavailable(),
    );
    return run(() =>
      withAuthorizationContext(database, { kind: 'guest', principal }, async (tx) => {
        const key = `collaborative-state:${grant.documentId}`;
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0)) IS NULL AS locked`;
        const document = await tx.collaborativeDocument.findFirst({
          where: {
            id: grant.documentId,
            generation: grant.generation,
            meetingId: grant.meetingId,
            occurrenceId: grant.occurrenceId,
            workspaceId: grant.workspaceId,
          },
          select: { id: true },
        });
        if (!document) throw unavailable();
        return operation(tx);
      }),
    );
  }
  return run(() =>
    withAuthorizationContext(
      database,
      {
        kind: 'registered',
        principal: { kind: 'registered', userId: grant.userId, sessionId: grant.sessionId },
        meetingId: grant.meetingId,
        occurrenceId: grant.occurrenceId,
      },
      async (tx) => {
        const stateKey = `collaborative-state:${grant.documentId}`;
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${stateKey}, 0)) IS NULL AS locked`;
        const { meeting } = await contextFor(
          tx,
          { kind: 'registered', userId: grant.userId, sessionId: grant.sessionId },
          grant.meetingId,
          grant.occurrenceId,
          action,
        );
        const document = await tx.collaborativeDocument.findFirst({
          where: {
            id: grant.documentId,
            generation: grant.generation,
            meetingId: grant.meetingId,
            occurrenceId: grant.occurrenceId,
            workspaceId: meeting.workspaceId,
          },
          select: { id: true },
        });
        if (!document) throw unavailable();
        return operation(tx);
      },
    ),
  );
}

export function loadCollaborativeSnapshot(database: PrismaClient, grant: CollaborationGrant) {
  return authorizeDocumentGrant(database, grant, 'document.read', async (tx) => {
    const [state, participant] = await Promise.all([
      tx.collaborativeDocumentState.findUnique({
        where: { documentId: grant.documentId },
        select: { snapshot: true, revision: true },
      }),
      grant.kind === 'registered'
        ? tx.user.findUnique({ where: { id: grant.userId }, select: { displayName: true } })
        : tx.guestIdentity.findUnique({
            where: { id: grant.guestId },
            select: { displayName: true },
          }),
    ]);
    if (!participant) throw unavailable();
    const metadata = await tx.collaborativeDocument.findUniqueOrThrow({
      where: { id: grant.documentId },
      select: { documentType: true },
    });
    return {
      documentType: metadata.documentType,
      snapshot: Buffer.from(state?.snapshot ?? new Uint8Array()),
      revision: Number(state?.revision ?? 0),
      participant: {
        id: grant.kind === 'registered' ? grant.userId : grant.guestId,
        displayName: participant.displayName,
      },
    };
  });
}

export async function storeCollaborativeSnapshot(
  database: PrismaClient,
  grant: CollaborationGrant,
  snapshot: Uint8Array<ArrayBuffer>,
  expectedRevision: number,
) {
  if (snapshot.byteLength > 5 * 1024 * 1024)
    throw new AppError(413, 'PAYLOAD_TOO_LARGE', 'Collaborative document exceeds 5 MiB.');
  return authorizeDocumentGrant(database, grant, 'document.connect', async (tx) => {
    const metadata = await tx.collaborativeDocument.findUniqueOrThrow({
      where: { id: grant.documentId },
      select: { documentType: true },
    });
    const key = `collaborative-state:${grant.documentId}`;
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0)) IS NULL AS locked`;
    const current = await tx.collaborativeDocumentState.findUnique({
      where: { documentId: grant.documentId },
      select: { revision: true, snapshot: true },
    });
    if (Number(current?.revision ?? 0) !== expectedRevision)
      throw new AppError(409, 'CONFLICT', 'Collaborative state changed; reconnect to recover it.');
    if (metadata.documentType === 'WHITEBOARD') {
      const { validateCanvasSnapshot } = await import('./whiteboard.service.js');
      validateCanvasSnapshot(snapshot, current?.snapshot ?? undefined);
    } else {
      const { snapshotPreview } = await import('./notes-history.service.js');
      snapshotPreview(snapshot);
    }
    const revision = expectedRevision + 1;
    await tx.collaborativeDocumentState.upsert({
      where: { documentId: grant.documentId },
      create: { documentId: grant.documentId, snapshot, revision },
      update: { snapshot, revision, formatVersion: 1, stateVector: null },
    });
    await tx.collaborativeDocument.update({
      where: { id: grant.documentId },
      data: { updatedAt: new Date() },
    });
    const { checkpointState } = await import('./notes-history.service.js');
    const meeting = await tx.meeting.findUnique({
      where: { id: grant.meetingId },
      select: { status: true },
    });
    if (metadata.documentType === 'MEETING_NOTES')
      await checkpointState(
        tx,
        grant.documentId,
        grant.generation,
        meeting?.status === 'ENDED' ? 'MEETING_END' : 'AUTOMATIC',
        null,
        null,
        true,
      );
    return { revision };
  });
}

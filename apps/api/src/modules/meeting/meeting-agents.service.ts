import { cancelAgentWorker } from './agent-worker.js';
import { meetingAgentDefinition, publicAgentDefinitions } from '@vaartiva/contracts/meeting-agents';
import type { AuthPrincipal } from '../../auth/require-auth.js';
import type { PrismaClient } from '../../database/client.js';
import type { Prisma } from '../../database/generated/prisma/client.js';
import { withAuthorizationContext } from '../../database/authorization-context.js';
import { AppError } from '../../middleware/app-error.js';
import { recordAccessChange } from '../access/audit.js';
import { authorizeAgent, sourceDigest, type AgentScope } from './agent-context.js';
import { contextFor } from './agenda.service.js';
import { facilitatorSnapshot } from './facilitator.service.js';
import { aiState, withAssistant } from './assistant.service.js';
export function multiAgentEnabled() {
  return (
    process.env.MULTI_AGENT_ENABLED === 'true' &&
    process.env.NODE_ENV !== 'production' &&
    process.env.ASSISTANT_PROVIDER === 'mock'
  );
}
export function requireMultiAgent() {
  if (!multiAgentEnabled())
    throw new AppError(
      503,
      'PROCESSING_DISABLED',
      'Multi-agent execution requires explicit synthetic local mode.',
    );
}
const unavailable = () => new AppError(404, 'NOT_FOUND', 'Agent authority unavailable.');
export const representativeCapability: Readonly<Record<string, string>> = Object.freeze({
  'knowledge-specialist': 'knowledge_retrieval',
  'decision-analyst': 'structured_analysis',
  'meeting-summary': 'draft_summary',
});
function scoped<T>(
  db: PrismaClient,
  p: AuthPrincipal,
  s: AgentScope,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
) {
  return withAuthorizationContext(
    db,
    {
      kind: 'registered',
      principal: p,
      workspaceId: s.workspaceId,
      meetingId: s.meetingId!,
      occurrenceId: s.occurrenceId,
    },
    fn,
  );
}
export async function ensureMeetingAgent(
  tx: Prisma.TransactionClient,
  p: AuthPrincipal,
  s: AgentScope,
  definitionId: string,
  visibility: 'PUBLIC' | 'PRIVATE' | 'BACKGROUND',
) {
  if (
    !s.meetingId ||
    !meetingAgentDefinition(definitionId) ||
    (visibility === 'PUBLIC') !== Object.hasOwn(publicAgentDefinitions, definitionId)
  )
    throw unavailable();
  if (
    (visibility === 'BACKGROUND') !== (definitionId === 'meeting-summary') &&
    visibility !== 'PUBLIC'
  )
    throw unavailable();
  const identityKey = sourceDigest({
    workspaceId: s.workspaceId,
    meetingId: s.meetingId,
    occurrenceId: s.occurrenceId ?? null,
    ownerId: visibility === 'PUBLIC' ? null : p.userId,
    definitionId,
    visibility,
    version: '1.0.0',
  });
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`meeting-agent:${s.meetingId}`},0)) IS NULL AS locked`;
  const old = await tx.meetingAgentInstance.findUnique({ where: { identityKey } });
  if (old) {
    if (old.status !== 'AVAILABLE')
      throw new AppError(409, 'AGENT_STOPPED', 'Enable the agent before requesting work.');
    return old;
  }
  if (
    (await tx.meetingAgentInstance.count({
      where: {
        meetingId: s.meetingId,
        occurrenceId: s.occurrenceId ?? null,
        visibility: visibility === 'PUBLIC' ? 'PUBLIC' : { in: ['PRIVATE', 'BACKGROUND'] },
        ...(visibility === 'PUBLIC' ? {} : { ownerId: p.userId }),
      },
    })) >= 12
  )
    throw new AppError(429, 'CAPACITY_LIMIT', 'Meeting agent limit reached.');
  return tx.meetingAgentInstance.create({
    data: {
      workspaceId: s.workspaceId,
      meetingId: s.meetingId,
      occurrenceId: s.occurrenceId ?? null,
      ownerId: p.userId,
      definitionId,
      visibility,
      identityKey,
    },
  });
}
export async function registerMeetingAgent(
  db: PrismaClient,
  p: AuthPrincipal,
  s: AgentScope,
  definitionId: string,
  visibility: 'PUBLIC' | 'PRIVATE' | 'BACKGROUND',
) {
  requireMultiAgent();
  await authorizeAgent(db, p, s);
  return scoped(db, p, s, async (tx) => {
    const c = await contextFor(tx, p, s.meetingId!, s.occurrenceId, 'agenda.read');
    if (c.scopeClosed || c.meeting.status !== 'IN_PROGRESS') throw unavailable();
    if (visibility === 'PUBLIC' && !['HOST', 'CO_HOST'].includes(c.role ?? '')) throw unavailable();
    const row = await ensureMeetingAgent(tx, p, s, definitionId, visibility);
    await recordAccessChange(tx, {
      workspaceId: s.workspaceId,
      actorUserId: p.userId,
      meetingId: s.meetingId!,
      action: 'meeting_agent.registered',
      targetType: 'meeting_agent',
      targetId: row.id,
      requestId: row.id,
    });
    return { id: row.id };
  });
}
export async function meetingAgentRoster(db: PrismaClient, p: AuthPrincipal, s: AgentScope) {
  await authorizeAgent(db, p, s);
  return scoped(db, p, s, async (tx) => {
    const c = await contextFor(tx, p, s.meetingId!, s.occurrenceId, 'agenda.read');
    const rows = await tx.meetingAgentInstance.findMany({
      where: {
        workspaceId: s.workspaceId,
        meetingId: s.meetingId!,
        occurrenceId: s.occurrenceId ?? null,
        visibility: 'PUBLIC',
      },
      orderBy: { createdAt: 'asc' },
      take: 12,
    });
    const agents = [];
    for (const r of rows) {
      const [work] = await tx.$queryRaw<
        { status: string }[]
      >`SELECT vaartiva_meeting_agent_activity(${r.id}::uuid) AS status`;
      agents.push({
        id: r.id,
        definitionId: r.definitionId,
        definitionVersion: r.definitionVersion,
        name: publicAgentDefinitions[r.definitionId]!.name,
        visibility: 'PUBLIC' as const,
        status:
          c.scopeClosed || c.meeting.status !== 'IN_PROGRESS'
            ? 'STOPPED'
            : r.status === 'STOPPED'
              ? 'STOPPED'
              : work?.status === 'SPEAKING'
                ? 'SPEAKING'
                : work
                  ? 'EXECUTING'
                  : 'AVAILABLE',
        revision: r.revision,
        transport: 'shared_public_publisher' as const,
      });
    }
    return {
      enabled: multiAgentEnabled(),
      canManage: ['HOST', 'CO_HOST'].includes(c.role ?? ''),
      workspaceId: s.workspaceId,
      meetingId: s.meetingId!,
      occurrenceId: s.occurrenceId ?? null,
      agents,
    };
  });
}
export async function setMeetingAgent(
  db: PrismaClient,
  p: AuthPrincipal,
  s: AgentScope,
  id: string,
  revision: number,
  enabled: boolean,
) {
  if (enabled) requireMultiAgent();
  await authorizeAgent(db, p, s);
  const result = await scoped(db, p, s, async (tx) => {
    const c = await contextFor(tx, p, s.meetingId!, s.occurrenceId, 'agenda.read');
    if (enabled && (c.scopeClosed || c.meeting.status !== 'IN_PROGRESS')) throw unavailable();
    const active = enabled
      ? []
      : await tx.agentExecution.findMany({
          where: { agentInstanceId: id, status: { in: ['QUEUED', 'PROCESSING'] } },
          select: { id: true },
        });
    const changed = await tx.meetingAgentInstance.updateMany({
      where: {
        id,
        workspaceId: s.workspaceId,
        meetingId: s.meetingId!,
        occurrenceId: s.occurrenceId ?? null,
        revision,
      },
      data: {
        status: enabled ? 'AVAILABLE' : 'STOPPED',
        revision: { increment: 1 },
        updatedAt: new Date(),
      },
    });
    if (!changed.count)
      throw new AppError(409, 'AGENT_STATE_CHANGED', 'Agent state or authority changed.');
    await recordAccessChange(tx, {
      workspaceId: s.workspaceId,
      actorUserId: p.userId,
      meetingId: s.meetingId!,
      action: enabled ? 'meeting_agent.enabled' : 'meeting_agent.stopped',
      targetType: 'meeting_agent',
      targetId: id,
      requestId: id,
    });
    return { id, active };
  });
  await cancelAffected(result.active);
  return { id: result.id };
}
export async function requireAgentAuthority(
  tx: Prisma.TransactionClient,
  instanceId: string | null,
  delegationId: string | null,
) {
  const [row] = await tx.$queryRaw<
    { ok: boolean }[]
  >`SELECT vaartiva_agent_authority_current(${instanceId}::uuid,${delegationId}::uuid) AS ok`;
  if (!row?.ok) throw unavailable();
}
export async function createDelegation(
  db: PrismaClient,
  p: AuthPrincipal,
  s: AgentScope,
  id: string,
  instanceId: string,
  capability: string,
  expiresAt: Date,
) {
  requireMultiAgent();
  await authorizeAgent(db, p, s);
  if (
    !Number.isFinite(expiresAt.getTime()) ||
    expiresAt.getTime() <= Date.now() ||
    expiresAt.getTime() > Date.now() + 3600000
  )
    throw new AppError(400, 'BAD_REQUEST', 'Delegation must expire within one hour.');
  return scoped(db, p, s, async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`delegation:${p.userId}:${s.workspaceId}`},0)) IS NULL AS locked`;
    await requireAgentAuthority(tx, instanceId, null);
    const a = await tx.meetingAgentInstance.findFirst({
      where: {
        id: instanceId,
        ownerId: p.userId,
        workspaceId: s.workspaceId,
        meetingId: s.meetingId!,
        occurrenceId: s.occurrenceId ?? null,
        visibility: { not: 'PUBLIC' },
      },
    });
    if (!a || representativeCapability[a.definitionId] !== capability) {
      console.info(
        JSON.stringify({ event: 'agent_delegation.denied', reason: 'CAPABILITY_OR_SCOPE' }),
      );
      throw unavailable();
    }
    const old = await tx.agentDelegation.findUnique({ where: { id } });
    if (old) {
      if (
        old.agentInstanceId !== instanceId ||
        old.capability !== capability ||
        old.expiresAt.getTime() !== expiresAt.getTime() ||
        old.revokedAt
      )
        throw new AppError(409, 'CONFLICT', 'Delegation request changed.');
      return { id };
    }
    if (
      (await tx.agentDelegation.count({
        where: { ownerId: p.userId, revokedAt: null, expiresAt: { gt: new Date() } },
      })) >= 10
    )
      throw new AppError(429, 'CAPACITY_LIMIT', 'Delegation limit reached.');
    await tx.agentDelegation.create({
      data: {
        id,
        workspaceId: s.workspaceId,
        meetingId: s.meetingId!,
        occurrenceId: s.occurrenceId ?? null,
        ownerId: p.userId,
        agentInstanceId: instanceId,
        capability,
        expiresAt,
      },
    });
    await recordAccessChange(tx, {
      workspaceId: s.workspaceId,
      actorUserId: p.userId,
      meetingId: s.meetingId!,
      action: 'agent_delegation.created',
      targetType: 'agent_delegation',
      targetId: id,
      requestId: id,
    });
    return { id };
  });
}
export async function listDelegations(db: PrismaClient, p: AuthPrincipal, s: AgentScope) {
  await authorizeAgent(db, p, s);
  return scoped(db, p, s, async (tx) => ({
    grants: await tx.agentDelegation.findMany({
      where: {
        ownerId: p.userId,
        workspaceId: s.workspaceId,
        meetingId: s.meetingId!,
        occurrenceId: s.occurrenceId ?? null,
      },
      orderBy: { createdAt: 'desc' },
      take: 30,
      select: {
        id: true,
        agentInstanceId: true,
        capability: true,
        audience: true,
        effectiveAt: true,
        expiresAt: true,
        revokedAt: true,
      },
    }),
  }));
}
export async function revokeDelegation(
  db: PrismaClient,
  p: AuthPrincipal,
  s: AgentScope,
  id: string,
) {
  await authorizeAgent(db, p, s);
  const active = await scoped(db, p, s, async (tx) => {
    const old = await tx.agentDelegation.findFirst({
      where: {
        id,
        ownerId: p.userId,
        workspaceId: s.workspaceId,
        meetingId: s.meetingId!,
        occurrenceId: s.occurrenceId ?? null,
      },
    });
    if (!old) throw unavailable();
    const pending = await tx.agentExecution.findMany({
      where: { delegationId: id, status: { in: ['QUEUED', 'PROCESSING'] } },
      select: { id: true },
    });
    if (!old.revokedAt)
      await tx.agentDelegation.update({ where: { id }, data: { revokedAt: new Date() } });
    await recordAccessChange(tx, {
      workspaceId: s.workspaceId,
      actorUserId: p.userId,
      meetingId: s.meetingId!,
      action: 'agent_delegation.revoked',
      targetType: 'agent_delegation',
      targetId: id,
      requestId: id,
    });
    return pending;
  });
  await cancelAffected(active);
  return { revoked: true };
}
/** Requests use an already-authorized structured receipt; no private model output can be promoted. */
export async function requestAgentSpeech(
  db: PrismaClient,
  p: AuthPrincipal,
  meetingId: string,
  sessionId: string,
  instanceId: string,
  suggestionId: string,
  requestId: string,
) {
  requireMultiAgent();
  const state = await aiState(db, p, meetingId, sessionId);
  const snapshot = await facilitatorSnapshot(db, p, meetingId, state.occurrenceId ?? null);
  const suggestion = snapshot.suggestions.find((s) => s.id === suggestionId);
  if (!suggestion) throw unavailable();
  return withAssistant(db, p, meetingId, async (tx) => {
    const [r] = await tx.$queryRaw<
      { id: string | null }[]
    >`SELECT vaartiva_request_agent_speech(${sessionId}::uuid,${instanceId}::uuid,${suggestionId}::uuid,${requestId}::uuid) AS id`;
    if (!r?.id)
      throw new AppError(409, 'FLOOR_UNAVAILABLE', 'Speech is unavailable or the source is stale.');
    return { id: r.id };
  });
}

async function cancelAffected(rows: { id: string }[]) {
  await Promise.all(
    rows.map(async (row) => {
      try {
        await cancelAgentWorker(row.id);
      } catch {
        console.warn(
          JSON.stringify({ event: 'agent_authority.cancel_unavailable', executionId: row.id }),
        );
      }
    }),
  );
}

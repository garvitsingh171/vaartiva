import {
  defaultAgentConfiguration,
  pinnedAgentConfiguration,
} from '@vaartiva/contracts/agent-configurations';
import { validCheckpoint, type AgentCheckpoint } from '@vaartiva/contracts/meeting-agents';
import { ensureMeetingAgent, multiAgentEnabled } from './meeting-agents.service.js';
import { configuredOpenAiDeployment } from './assistant-worker.js';
import { randomUUID } from 'node:crypto';
import type { AgentId } from '@vaartiva/contracts/agents';
import type { AuthPrincipal } from '../../auth/require-auth.js';
import type { PrismaClient } from '../../database/client.js';
import { Prisma } from '../../database/generated/prisma/client.js';
import { AppError } from '../../middleware/app-error.js';
import { withKnowledge } from '../knowledge/knowledge.service.js';
import { recordAccessChange } from '../access/audit.js';
import { enforceRateLimit } from '../access/rate-limit.js';
import {
  agentSources,
  revalidateAgentSources,
  sourceDigest,
  type AgentScope,
  type AgentSource,
} from './agent-context.js';
import { invokeAgent, validateAgentResult, cancelAgentWorker } from './agent-worker.js';
const unavailable = () => new AppError(404, 'NOT_FOUND', 'Agent execution unavailable.');
const purposes = {
  'knowledge-specialist': 'knowledge',
  'decision-analyst': 'decision_analysis',
  'meeting-summary': 'summary',
} as const;
export function agentConfiguration() {
  if (process.env.AGENTS_ENABLED === 'true') {
    if (process.env.ASSISTANT_PROVIDER === 'openai') return 'openai';
    if (process.env.NODE_ENV !== 'production' && process.env.ASSISTANT_PROVIDER === 'mock')
      return 'mock-local';
  }
  throw new AppError(503, 'PROCESSING_DISABLED', 'Specialized agent processing is disabled.');
}
// Access to a document does not by itself authorize sending it to an external model.
export async function requireAgentProvider(
  db: PrismaClient,
  p: AuthPrincipal,
  workspaceId: string,
) {
  if (agentConfiguration() === 'mock-local') return;
  const deployment = configuredOpenAiDeployment();
  const allowed =
    deployment &&
    (await withKnowledge(db, p, workspaceId, async (tx) => {
      const [row] = await tx.$queryRaw<{ allowed: boolean }[]>`SELECT
      approval_scope->'privateAssistantAllowed'='true'::jsonb
      AND vaartiva_workspace_openai_readiness(${workspaceId}::uuid,${deployment}::uuid)->>'model'='gpt-6-luna'
      AS allowed FROM knowledge_governance_policies WHERE workspace_id=${workspaceId}::uuid`;
      return row?.allowed;
    }));
  if (!allowed)
    throw new AppError(503, 'PROCESSING_DISABLED', 'Private AI is unavailable in this workspace.');
}
export function agentId(value: unknown): AgentId {
  if (typeof value !== 'string' || !Object.hasOwn(purposes, value))
    throw new AppError(400, 'BAD_REQUEST', 'Unsupported agent.');
  return value as AgentId;
}
export async function queueAgent(
  db: PrismaClient,
  p: AuthPrincipal,
  scope: AgentScope,
  agent: AgentId,
  question: string,
) {
  await requireAgentProvider(db, p, scope.workspaceId);
  if (agent !== 'knowledge-specialist' && !scope.meetingId)
    throw new AppError(400, 'BAD_REQUEST', 'Meeting context is required.');
  const sources = await agentSources(db, p, scope, question);
  if (!sources.length)
    throw new AppError(409, 'INSUFFICIENT_CONTEXT', 'No authorized document context is available.');
  const identity = sourceDigest({
    workspaceId: scope.workspaceId,
    requester: p.userId,
    meetingId: scope.meetingId ?? null,
    occurrenceId: scope.occurrenceId ?? null,
    agent,
    version: '1.0.0',
    purpose: purposes[agent],
    audience: 'private',
    question,
    sources,
  });
  return withKnowledge(db, p, scope.workspaceId, (tx) =>
    insertAgentExecution(tx, p, scope, agent, question, sources, identity),
  );
}
/** Trusted API callers supply already-authorized sources; insertion shares their transaction. */
export async function insertAgentExecution(
  tx: Prisma.TransactionClient,
  p: AuthPrincipal,
  scope: AgentScope,
  agent: AgentId,
  question: string,
  sources: AgentSource[],
  identity: string,
  routing: {
    agentInstanceId?: string;
    delegationId?: string;
    destination?: 'PRIVATE_ASSISTANT_TEXT' | 'PRIVATE_WHISPER_TEXT';
  } = {},
) {
  const configuration = defaultAgentConfiguration(agent, '1.0.0', agentConfiguration());
  identity = sourceDigest({ identity, profile: configuration.configurationHash });
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${identity},0)) IS NULL AS locked`;
  const old = await tx.agentExecution.findUnique({ where: { identity } });
  if (old) return { id: old.id, status: old.status };
  const instanceId =
    routing.agentInstanceId ??
    (multiAgentEnabled() && scope.meetingId
      ? (
          await ensureMeetingAgent(
            tx,
            p,
            scope,
            agent,
            agent === 'meeting-summary' ? 'BACKGROUND' : 'PRIVATE',
          )
        ).id
      : undefined);
  const grant = routing.delegationId
    ? await tx.agentDelegation.findUnique({
        where: { id: routing.delegationId },
        select: { expiresAt: true },
      })
    : null;
  const deadline = new Date(Math.min(Date.now() + 120000, grant?.expiresAt.getTime() ?? Infinity));
  const row = await tx.agentExecution.create({
    data: {
      agentInstanceId: instanceId,
      delegationId: routing.delegationId,
      destination: routing.destination,
      workspaceId: scope.workspaceId,
      requesterId: p.userId,
      sessionId: p.sessionId,
      meetingId: scope.meetingId,
      occurrenceId: scope.occurrenceId,
      agentId: agent,
      version: '1.0.0',
      purpose: purposes[agent],
      question,
      usage: {
        configuration,
        provenanceSource: 'API_PINNED',
      } as unknown as Prisma.InputJsonValue,
      identity,
      sources: sources.map(({ text, ...source }) => ({
        ...source,
        textHash: sourceDigest(text),
      })) as unknown as Prisma.InputJsonValue,
      deadline,
    },
  });
  await recordAccessChange(tx, {
    workspaceId: scope.workspaceId,
    actorUserId: p.userId,
    ...(scope.meetingId ? { meetingId: scope.meetingId } : {}),
    action: 'agent.queued',
    targetType: 'agent_execution',
    targetId: row.id,
    requestId: row.id,
  });
  return { id: row.id, status: row.status };
}

export async function getAgent(db: PrismaClient, p: AuthPrincipal, w: string, id: string) {
  const row = await withKnowledge(db, p, w, (tx) =>
    tx.agentExecution.findFirst({ where: { id, workspaceId: w, requesterId: p.userId } }),
  );
  if (!row) throw unavailable();
  await revalidateAgentSources(db, p, row);
  return {
    id: row.id,
    status: row.status,
    agentId: row.agentId,
    version: row.version,
    meetingId: row.meetingId,
    occurrenceId: row.occurrenceId,
    audience: row.audience,
    output: row.status === 'COMPLETED' ? row.output : null,
    usage: row.usage,
    errorCode: row.errorCode,
    sources:
      row.status === 'COMPLETED'
        ? (row.sources as unknown as AgentSource[]).map(({ reference, evidence }) => ({
            reference,
            evidence,
          }))
        : [],
    createdAt: row.createdAt.toISOString(),
    generatedAt: row.status === 'COMPLETED' ? row.updatedAt.toISOString() : null,
    sourceLimitations: [
      'Authorized document excerpts only; excludes transcript, agenda, collaborative notes and live discussion. Shared meeting documents do not establish occurrence-specific events.',
    ],
    checkpoint: validCheckpoint(row.checkpoint) ? row.checkpoint : null,
    ownershipGeneration: row.ownershipGeneration,
    destination: row.destination,
    simulation:
      pinnedAgentConfiguration(row.usage, row.agentId, row.version).providerId === 'mock-local',
  };
}
export async function cancelAgent(db: PrismaClient, p: AuthPrincipal, w: string, id: string) {
  const outcome = await withKnowledge(db, p, w, async (tx) => {
    const result = await tx.agentExecution.updateMany({
      where: {
        id,
        workspaceId: w,
        requesterId: p.userId,
        status: { in: ['QUEUED', 'PROCESSING'] },
      },
      data: {
        status: 'CANCELLED',
        output: Prisma.DbNull,
        leaseToken: null,
        leaseUntil: null,
        updatedAt: new Date(),
      },
    });
    if (result.count)
      await recordAccessChange(tx, {
        workspaceId: w,
        actorUserId: p.userId,
        action: 'agent.cancelled',
        targetType: 'agent_execution',
        targetId: id,
        requestId: id,
      });
    return { cancelled: result.count > 0 };
  });
  if (outcome.cancelled) {
    try {
      await cancelAgentWorker(id);
    } catch {
      console.warn(JSON.stringify({ event: 'agent.cancel.delivery_unavailable', executionId: id }));
    }
  }
  return outcome;
}
export async function processAgent(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  id: string,
  invoke = invokeAgent,
) {
  agentConfiguration();
  const started = performance.now();
  const token = randomUUID();
  const row = await withKnowledge(db, p, w, async (tx) => {
    const now = new Date();
    const changed = await tx.agentExecution.updateMany({
      where: {
        id,
        workspaceId: w,
        requesterId: p.userId,
        deadline: { gt: now },
        attempts: { lt: 2 },
        OR: [{ status: 'QUEUED' }, { status: 'PROCESSING', leaseUntil: { lt: now } }],
      },
      data: {
        status: 'PROCESSING',
        ownershipGeneration: { increment: 1 },
        leaseToken: token,
        leaseUntil: new Date(Date.now() + 35000),
        attempts: { increment: 1 },
        updatedAt: now,
      },
    });
    return changed.count ? tx.agentExecution.findUnique({ where: { id } }) : null;
  });
  if (!row) return 'idle';
  const checkpoint = async (stage: AgentCheckpoint['stage']) => {
    const changed = await withKnowledge(db, p, w, (tx) =>
      tx.agentExecution.updateMany({
        where: {
          id,
          leaseToken: token,
          status: 'PROCESSING',
          ownershipGeneration: row.ownershipGeneration,
          leaseUntil: { gt: new Date() },
          deadline: { gt: new Date() },
        },
        data: { checkpoint: { schemaVersion: 1, stage, generation: row.ownershipGeneration } },
      }),
    );
    if (!changed.count) throw unavailable();
  };
  try {
    if (
      !validCheckpoint(row.checkpoint) ||
      row.checkpoint.generation !== row.ownershipGeneration ||
      row.version !== '1.0.0'
    )
      throw new AppError(409, 'CHECKPOINT_INVALID', 'Execution checkpoint is unsupported.');
    const configuration = pinnedAgentConfiguration(row.usage, row.agentId, row.version);
    if (configuration.providerId !== agentConfiguration())
      throw new AppError(409, 'EXECUTION_DENIED', 'The configured provider has changed.');
    await checkpoint('ACCEPTED');
    const contextStarted = performance.now();
    const sources = await revalidateAgentSources(db, p, row);
    const contextDurationMs = Math.round(performance.now() - contextStarted);
    await checkpoint('CONTEXT_READY');
    await requireAgentProvider(db, p, w);
    await checkpoint('INVOKING');
    const providerStarted = performance.now();
    // Reserve at most two calls in the durable attempt counter; original deadline
    // and version persist across worker restart. One active provider call per lease.
    const result = await invoke(row, sources);
    const providerDispatchDurationMs = Math.round(performance.now() - providerStarted);
    const output = validateAgentResult(row.agentId, result.output, sources);
    await requireAgentProvider(db, p, w);
    await checkpoint('RESULT_VALIDATED');
    await revalidateAgentSources(db, p, row);
    await withKnowledge(db, p, w, async (tx) => {
      const changed = await tx.agentExecution.updateMany({
        where: {
          id,
          leaseToken: token,
          status: 'PROCESSING',
          leaseUntil: { gt: new Date() },
          deadline: { gt: new Date() },
        },
        data: {
          status: 'COMPLETED',
          checkpoint: { schemaVersion: 1, stage: 'COMPLETED', generation: row.ownershipGeneration },
          output,
          usage: {
            provenanceSource: 'API_PINNED',
            ...(result.usage && typeof result.usage === 'object' ? result.usage : {}),
            configuration,
            contextDurationMs,
            providerDispatchDurationMs,
            totalDurationMs: Math.round(performance.now() - started),
            retryCount: row.attempts - 1,
            providerInvocationUpperBound: row.attempts,
            estimatedCostMicroUsd: null,
            costBasis: 'UNKNOWN',
          } as unknown as Prisma.InputJsonValue,
          leaseToken: null,
          leaseUntil: null,
          updatedAt: new Date(),
        },
      });
      if (!changed.count) throw unavailable();
      await tx.$queryRaw`SELECT vaartiva_complete_private_message(${id}::uuid)`;
      await recordAccessChange(tx, {
        workspaceId: w,
        actorUserId: p.userId,
        ...(row.meetingId ? { meetingId: row.meetingId } : {}),
        action: 'agent.completed',
        targetType: 'agent_execution',
        targetId: id,
        requestId: id,
      });
    });
    return 'completed';
  } catch (error) {
    const code = error instanceof AppError ? error.code : 'PROVIDER_UNAVAILABLE';
    const retry =
      code === 'PROVIDER_UNAVAILABLE' &&
      row.attempts < 2 &&
      row.deadline.getTime() > Date.now() + 35000;
    await withKnowledge(db, p, w, (tx) =>
      tx.agentExecution.updateMany({
        where: { id, leaseToken: token, status: 'PROCESSING' },
        data: {
          status: retry
            ? 'QUEUED'
            : code === 'TIMED_OUT'
              ? 'TIMED_OUT'
              : code === 'CANCELLED'
                ? 'CANCELLED'
                : 'FAILED',
          errorCode: code,
          checkpoint: {
            schemaVersion: 1,
            stage: retry ? 'ACCEPTED' : 'TERMINAL',
            generation: row.ownershipGeneration,
          },
          leaseToken: null,
          leaseUntil: null,
          updatedAt: new Date(),
        },
      }),
    );
    return retry ? 'queued' : 'failed';
  }
}
export async function agentRateLimit(db: PrismaClient, p: AuthPrincipal, w: string) {
  await enforceRateLimit(db, `agents:${p.userId}:${w}`, 86400000, 20);
}

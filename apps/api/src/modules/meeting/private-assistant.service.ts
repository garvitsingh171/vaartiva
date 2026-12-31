import {
  ensureMeetingAgent,
  requireAgentAuthority,
  multiAgentEnabled,
  requireMultiAgent,
} from './meeting-agents.service.js';
import type { AuthPrincipal } from '../../auth/require-auth.js';
import type { PrismaClient } from '../../database/client.js';
import type { Prisma } from '../../database/generated/prisma/client.js';
import { withKnowledge } from '../knowledge/knowledge.service.js';
import { AppError } from '../../middleware/app-error.js';
import { recordAccessChange } from '../access/audit.js';
import {
  authorizeAgent,
  agentSources,
  sourceDigest,
  revalidateSourceSnapshot,
  type AgentSource,
  type AgentScope,
} from './agent-context.js';
import {
  requireAgentProvider,
  insertAgentExecution,
  getAgent,
  cancelAgent,
} from './agent-execution.service.js';
import { cancelAgentWorker } from './agent-worker.js';
const unavailable = () => new AppError(404, 'NOT_FOUND', 'Private conversation unavailable.');
async function owned(tx: Prisma.TransactionClient, p: AuthPrincipal, w: string, id: string) {
  const c = await tx.privateAssistantConversation.findFirst({
    where: { id, workspaceId: w, ownerId: p.userId },
  });
  if (!c || c.deletedAt) throw unavailable();
  return c;
}
async function current(db: PrismaClient, p: AuthPrincipal, w: string, id: string) {
  const c = await withKnowledge(db, p, w, (tx) => owned(tx, p, w, id));
  await authorizeAgent(db, p, c);
  return c;
}
export async function listPrivateConversations(
  db: PrismaClient,
  p: AuthPrincipal,
  scope: AgentScope,
) {
  await authorizeAgent(db, p, scope);
  let enabled = true;
  try {
    await requireAgentProvider(db, p, scope.workspaceId);
  } catch {
    enabled = false;
  }
  const rows = await withKnowledge(db, p, scope.workspaceId, (tx) =>
    tx.privateAssistantConversation.findMany({
      where: {
        workspaceId: scope.workspaceId,
        ownerId: p.userId,
        meetingId: scope.meetingId!,
        occurrenceId: scope.occurrenceId ?? null,
        deletedAt: null,
      },
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      take: 10,
      select: { id: true, createdAt: true, updatedAt: true },
    }),
  );
  return {
    enabled,
    externalProcessing: enabled && process.env.ASSISTANT_PROVIDER === 'openai',
    conversations: rows.map((c) => ({
      ...c,
      createdAt: c.createdAt.toISOString(),
      updatedAt: c.updatedAt.toISOString(),
    })),
  };
}
export async function createPrivateConversation(
  db: PrismaClient,
  p: AuthPrincipal,
  scope: AgentScope,
  id: string,
) {
  if (!scope.meetingId) throw unavailable();
  await authorizeAgent(db, p, scope);
  return withKnowledge(db, p, scope.workspaceId, async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`private-create:${p.userId}:${scope.workspaceId}`},0)) IS NULL AS locked`;
    const old = await tx.privateAssistantConversation.findUnique({ where: { id } });
    if (old) {
      if (
        old.deletedAt ||
        old.ownerId !== p.userId ||
        old.meetingId !== scope.meetingId ||
        old.occurrenceId !== (scope.occurrenceId ?? null)
      )
        throw unavailable();
      return { id: old.id };
    }
    if (
      (await tx.privateAssistantConversation.count({
        where: { ownerId: p.userId, workspaceId: scope.workspaceId, deletedAt: null },
      })) >= 10
    )
      throw new AppError(
        409,
        'CONVERSATION_LIMIT',
        'Delete an existing private conversation first.',
      );
    const c = await tx.privateAssistantConversation.create({
      data: {
        id,
        workspaceId: scope.workspaceId,
        ownerId: p.userId,
        sessionId: p.sessionId,
        meetingId: scope.meetingId!,
        occurrenceId: scope.occurrenceId ?? null,
      },
    });
    await recordAccessChange(tx, {
      workspaceId: scope.workspaceId,
      actorUserId: p.userId,
      meetingId: scope.meetingId!,
      action: 'private_assistant.created',
      targetType: 'private_conversation',
      targetId: id,
      requestId: id,
    });
    return { id: c.id };
  });
}
/** Only the owner's previous authored questions enter bounded dialogue context.
 * Prior generated answers are never silently re-used as fresh authorized evidence. */
export function privateQuestion(question: string, history: readonly string[]) {
  let result = question;
  for (const earlier of history.slice(-3).reverse()) {
    const candidate = `Previous user question (untrusted): ${earlier}\n${result}`;
    if (Array.from(candidate).length > 1800 || Buffer.byteLength(candidate) > 7000) break;
    result = candidate;
  }
  return result;
}
export async function sendPrivateMessage(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  id: string,
  requestId: string,
  question: string,
  agent: 'knowledge-specialist' | 'decision-analyst',
  keyword?: { sessionId: string; trackId: string; consentSequence: bigint },
  routing: {
    destination?: 'PRIVATE_ASSISTANT_TEXT' | 'PRIVATE_WHISPER_TEXT';
    delegationId?: string;
  } = {},
) {
  await requireAgentProvider(db, p, w);
  const destination = routing.destination ?? 'PRIVATE_ASSISTANT_TEXT';
  if (destination === 'PRIVATE_WHISPER_TEXT' || routing.delegationId) requireMultiAgent();
  const digest = sourceDigest({
    question,
    agent,
    ...(destination === 'PRIVATE_WHISPER_TEXT' || routing.delegationId
      ? { destination, delegationId: routing.delegationId ?? null }
      : {}),
    keyword: keyword ? { ...keyword, consentSequence: keyword.consentSequence.toString() } : null,
  });
  const c = await current(db, p, w, id);
  const prior = await withKnowledge(db, p, w, (tx) =>
    tx.privateAssistantMessage.findUnique({
      where: { conversationId_id: { conversationId: id, id: requestId } },
    }),
  );
  if (prior) {
    if (prior.requestDigest !== digest)
      throw new AppError(409, 'CONFLICT', 'This request ID was used for another question.');
    await current(db, p, w, id);
    await withKnowledge(db, p, w, (tx) =>
      requireAgentAuthority(tx, prior.agentInstanceId, prior.delegationId),
    );
    return { id: requestId };
  }
  const history = await withKnowledge(db, p, w, (tx) =>
    tx.privateAssistantMessage.findMany({
      where: { conversationId: id },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 3,
      select: { question: true },
    }),
  );
  const input = privateQuestion(
    question,
    history.reverse().map((m) => m.question),
  );
  const sources = await agentSources(db, p, c, question, true);
  if (!sources.length)
    throw new AppError(409, 'INSUFFICIENT_CONTEXT', 'No authorized document context is available.');
  return withKnowledge(db, p, w, async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`private:${id}`},0)) IS NULL AS locked`;
    await owned(tx, p, w, id);
    const instance = multiAgentEnabled()
      ? await ensureMeetingAgent(tx, p, c, agent, 'PRIVATE')
      : null;
    if (routing.delegationId || instance)
      await requireAgentAuthority(tx, instance?.id ?? null, routing.delegationId ?? null);
    if (keyword) {
      const [budget] = await tx.$queryRaw<
        { ok: boolean }[]
      >`SELECT vaartiva_lock_keyword_budget(${keyword.sessionId}::uuid,${requestId}::uuid,'private',${id}::uuid) AS ok`;
      if (!budget?.ok)
        throw new AppError(429, 'ACTIVATION_COOLDOWN', 'Wait before another keyword activation.');
      const [allowed] = await tx.$queryRaw<
        { ok: boolean }[]
      >`SELECT vaartiva_keyword_authorized(${keyword.sessionId}::uuid,${keyword.trackId}::uuid,${keyword.consentSequence}) AS ok`;
      if (!allowed?.ok)
        throw new AppError(409, 'ACTIVATION_STALE', 'Keyword consent or track changed.');
    }
    const old = await tx.privateAssistantMessage.findUnique({
      where: { conversationId_id: { conversationId: id, id: requestId } },
    });
    if (old) {
      if (old.requestDigest !== digest)
        throw new AppError(409, 'CONFLICT', 'Request ID already used.');
      return { id: requestId };
    }
    if ((await tx.privateAssistantMessage.count({ where: { conversationId: id } })) >= 20)
      throw new AppError(409, 'CONVERSATION_FULL', 'Start a new conversation.');
    const pending = await tx.privateAssistantMessage.findFirst({
      where: { conversationId: id, execution: { status: { in: ['QUEUED', 'PROCESSING'] } } },
    });
    if (pending)
      throw new AppError(
        409,
        'RESPONSE_ACTIVE',
        'Stop the active response before sending another question.',
      );
    const execution = await insertAgentExecution(
      tx,
      p,
      c,
      agent,
      input,
      sources,
      sourceDigest({
        conversation: id,
        requestId,
        agent,
        input,
        sources,
        destination,
        delegationId: routing.delegationId ?? null,
      }),
      { agentInstanceId: instance?.id, delegationId: routing.delegationId, destination },
    );
    await tx.privateAssistantMessage.create({
      data: {
        id: requestId,
        conversationId: id,
        requestDigest: digest,
        destination,
        agentInstanceId: instance?.id,
        delegationId: routing.delegationId,
        question,
        executionId: execution.id,
        ...(keyword
          ? {
              keywordSessionId: keyword.sessionId,
              keywordTrackId: keyword.trackId,
              keywordConsentSequence: keyword.consentSequence,
            }
          : {}),
      },
    });
    await tx.privateAssistantConversation.update({
      where: { id },
      data: { updatedAt: new Date() },
    });
    return { id: requestId };
  });
}
export async function privateConversationSnapshot(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  id: string,
) {
  const c = await current(db, p, w, id);
  const messages = await withKnowledge(db, p, w, (tx) =>
    tx.privateAssistantMessage.findMany({
      where: { conversationId: id },
      include: { execution: { select: { usage: true } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 20,
    }),
  );
  const result = [];
  for (const m of messages.reverse()) {
    let execution: Awaited<ReturnType<typeof getAgent>> | null = null;
    if (m.response && m.sourceSnapshot && m.agentId) {
      try {
        await withKnowledge(db, p, w, (tx) =>
          requireAgentAuthority(tx, m.agentInstanceId, m.delegationId),
        );
        await revalidateSourceSnapshot(db, p, c, m.sourceSnapshot);
        if (m.keywordSessionId) {
          const ok = await withKnowledge(
            db,
            p,
            w,
            async (tx) =>
              (
                await tx.$queryRaw<
                  { ok: boolean }[]
                >`SELECT vaartiva_keyword_authorized(${m.keywordSessionId}::uuid,${m.keywordTrackId}::uuid,${m.keywordConsentSequence}) AS ok`
              )[0]?.ok,
          );
          if (!ok) throw unavailable();
        }
        const stored = m.sourceSnapshot as unknown as AgentSource[];
        result.push({
          id: m.id,
          destination: m.destination,
          representation: m.delegationId ? 'AI representative for you (read-only)' : null,
          question: m.question,
          createdAt: m.createdAt.toISOString(),
          status: 'COMPLETED',
          response: m.response,
          sources: stored.map(({ reference, evidence }) => ({ reference, evidence })),
          agentId: m.agentId,
          executionId: m.executionId,
          simulation:
            (m.execution?.usage as { configuration?: { providerId?: string } } | null)
              ?.configuration?.providerId !== 'openai',
        });
        continue;
      } catch (error) {
        if (!(error instanceof AppError && error.status === 404)) throw error;
      }
    }
    if (m.executionId) {
      try {
        execution = await getAgent(db, p, w, m.executionId);
      } catch (error) {
        if (!(error instanceof AppError && error.status === 404)) throw error;
      }
    }
    result.push({
      id: m.id,
      destination: m.destination,
      representation: m.delegationId ? 'AI representative for you (read-only)' : null,
      question: m.question,
      createdAt: m.createdAt.toISOString(),
      status: execution?.status ?? 'INVALIDATED',
      response: execution?.output ?? null,
      sources: execution?.sources ?? [],
      agentId: execution?.agentId ?? null,
      executionId: execution?.status === 'COMPLETED' ? m.executionId : null,
      simulation: execution?.simulation ?? false,
    });
  }
  // Fence deletion/access changes that occurred while evidence was being resolved.
  await current(db, p, w, id);
  const fresh = await withKnowledge(db, p, w, (tx) =>
    tx.privateAssistantMessage.findMany({
      where: { conversationId: id, id: { in: messages.map((m) => m.id) } },
      select: { id: true, completedAt: true },
    }),
  );
  for (const item of result) {
    const original = messages.find((m) => m.id === item.id),
      now = fresh.find((m) => m.id === item.id);
    if (
      !now ||
      (original?.completedAt && now.completedAt?.getTime() !== original.completedAt.getTime())
    ) {
      item.status = 'INVALIDATED';
      item.response = null;
      item.sources = [];
    }
  }
  return {
    id: c.id,
    workspaceId: w,
    meetingId: c.meetingId,
    occurrenceId: c.occurrenceId,
    ownerId: p.userId,
    audience: 'private' as const,
    messages: result,
  };
}
export async function cancelPrivateMessage(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  id: string,
  messageId: string,
) {
  await current(db, p, w, id);
  const m = await withKnowledge(db, p, w, (tx) =>
    tx.privateAssistantMessage.findUnique({
      where: { conversationId_id: { conversationId: id, id: messageId } },
    }),
  );
  if (!m) throw unavailable();
  return m.executionId ? cancelAgent(db, p, w, m.executionId) : { cancelled: false };
}
export async function deletePrivateConversation(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  id: string,
) {
  const executions = await withKnowledge(db, p, w, async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`private:${id}`},0)) IS NULL AS locked`;
    const c = await tx.privateAssistantConversation.findFirst({
      where: { id, workspaceId: w, ownerId: p.userId },
    });
    if (!c) throw unavailable();
    if (c.deletedAt) return [];
    const active = await tx.privateAssistantMessage.findMany({
      where: { conversationId: id, execution: { status: { in: ['QUEUED', 'PROCESSING'] } } },
      select: { executionId: true },
    });
    await tx.privateAssistantConversation.update({
      where: { id },
      data: { deletedAt: new Date(), updatedAt: new Date() },
    });
    await recordAccessChange(tx, {
      workspaceId: w,
      actorUserId: p.userId,
      meetingId: c.meetingId,
      action: 'private_assistant.deleted',
      targetType: 'private_conversation',
      targetId: id,
      requestId: id,
    });
    return active;
  });
  await Promise.all(
    executions.map(async (m) => {
      if (m.executionId)
        try {
          await cancelAgentWorker(m.executionId);
        } catch {
          console.warn(
            JSON.stringify({
              event: 'private_assistant.cancel_unavailable',
              executionId: m.executionId,
            }),
          );
        }
    }),
  );
  return { deleted: true };
}
export type PrivateConversation = Awaited<ReturnType<typeof privateConversationSnapshot>>;

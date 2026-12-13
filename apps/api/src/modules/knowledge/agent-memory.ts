import type {
  AgentMemoryView,
  AgentMemoryPolicyView,
  AgentMemoryExecutionContext,
  CitationReference,
} from '@vaartiva/contracts/knowledge';
import type { AuthPrincipal } from '../../auth/require-auth.js';
import type { PrismaClient } from '../../database/client.js';
import { Prisma } from '../../database/generated/prisma/client.js';
import { authorize } from '../../authorization/policy.js';
import { findActiveWorkspaceMembership } from '../../database/repositories/workspace.repository.js';
import { AppError } from '../../middleware/app-error.js';
import { id, object } from '../meeting/agenda.routes.js';
import { evidenceReference } from './evidence.js';
import { knowledgeFacts, knowledgeUnavailable, withKnowledge } from './knowledge.service.js';
import { digest } from './knowledge-validation.js';

export interface MemoryInput {
  content: string;
  category: 'PREFERENCE' | 'APPROVED_CONTEXT';
  purpose: 'PERSONAL_ASSISTANCE' | 'ORGANIZATION_ASSISTANCE';
  policyVersion: string;
  expiresAt: string;
  sources: { documentId: string; citation: CitationReference }[];
}
export function memoryInput(value: unknown): MemoryInput {
  const data = object(value, [
    'content',
    'category',
    'purpose',
    'policyVersion',
    'expiresAt',
    'sources',
  ]);
  if (
    typeof data.content !== 'string' ||
    !data.content.trim() ||
    Array.from(data.content).length > 2000 ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(data.content) ||
    !['PREFERENCE', 'APPROVED_CONTEXT'].includes(String(data.category)) ||
    !['PERSONAL_ASSISTANCE', 'ORGANIZATION_ASSISTANCE'].includes(String(data.purpose)) ||
    typeof data.policyVersion !== 'string' ||
    !/^APPROVED-[A-Za-z0-9._-]{1,90}$/.test(data.policyVersion) ||
    typeof data.expiresAt !== 'string' ||
    !Number.isFinite(Date.parse(data.expiresAt)) ||
    !Array.isArray(data.sources) ||
    data.sources.length > 10
  )
    throw new AppError(
      400,
      'BAD_REQUEST',
      'Provide approved memory content, purpose, policy, expiry and up to ten exact document sources.',
    );
  const sources = data.sources.map((value) => {
    const s = object(value, ['documentId', 'citation']);
    const ref = evidenceReference({ type: 'DOCUMENT_VERSION', ...s });
    if (ref.type !== 'DOCUMENT_VERSION') throw new Error('Invalid memory source type.');
    return { documentId: ref.documentId, citation: ref.citation };
  });
  if (new Set(sources.map((s) => JSON.stringify(s))).size !== sources.length)
    throw new AppError(400, 'BAD_REQUEST', 'Memory sources must be distinct.');
  return {
    content: data.content.trim(),
    category: data.category as MemoryInput['category'],
    purpose: data.purpose as MemoryInput['purpose'],
    policyVersion: data.policyVersion,
    expiresAt: new Date(data.expiresAt).toISOString(),
    sources,
  };
}
export function memoryPolicy(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
): Promise<AgentMemoryPolicyView> {
  return withKnowledge(db, p, w, async (tx) => {
    const member = await findActiveWorkspaceMembership(tx, p.userId, w);
    if (!member) throw knowledgeUnavailable();
    const policy = await tx.knowledgeGovernancePolicy.findUnique({
      where: { workspaceId: w },
      select: {
        version: true,
        notice: true,
        personalMemoryAllowed: true,
        organizationMemoryAllowed: true,
        memoryMaxAgeSeconds: true,
      },
    });
    const preference = await tx.agentMemoryPreference.findUnique({
      where: { membershipId: member.id },
      select: { enabled: true, policyVersion: true, revision: true },
    });
    return {
      policy: policy
        ? {
            version: policy.version,
            notice: policy.notice,
            personalAllowed: policy.personalMemoryAllowed,
            organizationAllowed: policy.organizationMemoryAllowed,
            maxAgeSeconds: policy.memoryMaxAgeSeconds,
          }
        : null,
      preference,
      externalProcessingAllowed: false,
    };
  });
}
export async function setMemoryPreference(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  version: string,
  expected: number,
  enabled: boolean,
) {
  await withKnowledge(db, p, w, async (tx) => {
    await tx.$queryRaw`SELECT vaartiva_set_memory_preference(${w}::uuid,${version},${expected}::integer,${enabled}::boolean)`;
  });
  return memoryPolicy(db, p, w);
}
const memorySelect = {
  id: true,
  scopeId: true,
  category: true,
  purpose: true,
  content: true,
  origin: true,
  policyVersion: true,
  revision: true,
  expiresAt: true,
  createdAt: true,
  updatedAt: true,
  sources: {
    select: {
      documentId: true,
      versionId: true,
      runId: true,
      block: true,
      startOffset: true,
      endOffset: true,
    },
  },
  scope: { select: { visibility: true, ownerMembershipId: true } },
} as const;
type MemoryRow = Prisma.AgentMemoryGetPayload<{ select: typeof memorySelect }>;
function view(row: MemoryRow, canManage: boolean): AgentMemoryView {
  if (row.content === null) throw knowledgeUnavailable();
  return {
    id: row.id,
    scopeId: row.scopeId,
    category: row.category as AgentMemoryView['category'],
    purpose: row.purpose as AgentMemoryView['purpose'],
    content: row.content,
    origin: row.origin as AgentMemoryView['origin'],
    policyVersion: row.policyVersion,
    revision: row.revision,
    expiresAt: row.expiresAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    sources: row.sources.map((s) => ({
      documentId: s.documentId,
      citation: {
        versionId: s.versionId,
        runId: s.runId,
        block: s.block,
        start: s.startOffset,
        end: s.endOffset,
      },
    })),
    canManage,
  };
}
export function listMemories(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  scopeId: string,
  offset: number,
  purpose?: string,
) {
  return withKnowledge(db, p, w, async (tx) => {
    const facts = await knowledgeFacts(tx, p, w, scopeId, 'knowledge.read');
    const rows = await tx.agentMemory.findMany({
      where: {
        workspaceId: w,
        scopeId,
        deletedAt: null,
        revokedAt: null,
        cleanedAt: null,
        expiresAt: { gt: new Date() },
        ...(purpose ? { purpose } : {}),
      },
      select: memorySelect,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: offset,
      take: 21,
    });
    const canManage =
      facts.scope.visibility === 'PRIVATE'
        ? facts.scope.ownerMembershipId === facts.member.id
        : ['OWNER', 'ADMIN'].includes(facts.member.role);
    return {
      memories: rows.slice(0, 20).map((r) => view(r, canManage)),
      nextOffset: rows.length > 20 ? offset + 20 : null,
    };
  });
}
export function getMemory(db: PrismaClient, p: AuthPrincipal, w: string, mid: string) {
  return withKnowledge(db, p, w, async (tx) => {
    const row = await tx.agentMemory.findFirst({
      where: { id: mid, workspaceId: w },
      select: memorySelect,
    });
    if (!row) throw knowledgeUnavailable();
    const facts = await knowledgeFacts(tx, p, w, row.scopeId, 'knowledge.read');
    authorize(
      {
        action: 'memory.read',
        principal: p,
        workspaceId: w,
        visibility: row.scope.visibility,
        ownerMembershipId: row.scope.ownerMembershipId,
        membership: { ...facts.member, active: true },
        policyAllowed: true,
        preferenceAllowed: true,
        sourceAuthorized: true,
        eligible: true,
      },
      knowledgeUnavailable(),
    );
    return view(
      row,
      row.scope.visibility === 'PRIVATE'
        ? row.scope.ownerMembershipId === facts.member.id
        : ['OWNER', 'ADMIN'].includes(facts.member.role),
    );
  });
}
export async function saveMemory(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  scopeId: string,
  memoryId: string,
  expectedRevision: number,
  input: MemoryInput,
) {
  await withKnowledge(db, p, w, async (tx) => {
    const facts = await knowledgeFacts(tx, p, w, scopeId, 'knowledge.read');
    const policy = await tx.knowledgeGovernancePolicy.findUnique({ where: { workspaceId: w } });
    const pref = await tx.agentMemoryPreference.findUnique({
      where: { membershipId: facts.member.id },
    });
    authorize(
      {
        action: expectedRevision === 0 ? 'memory.create' : 'memory.update',
        principal: p,
        workspaceId: w,
        visibility: facts.scope.visibility,
        ownerMembershipId: facts.scope.ownerMembershipId,
        membership: { ...facts.member, active: true },
        policyAllowed: Boolean(
          policy &&
            policy.version === input.policyVersion &&
            (facts.scope.visibility === 'PRIVATE'
              ? policy.personalMemoryAllowed
              : policy.organizationMemoryAllowed),
        ),
        preferenceAllowed: Boolean(pref?.enabled && pref.policyVersion === input.policyVersion),
        sourceAuthorized: true,
        eligible: new Date(input.expiresAt) > new Date(),
      },
      knowledgeUnavailable(),
    );
    // SQL independently locks/rechecks current policy, opt-in and every exact source.
    const sources = input.sources.map((s) => ({ documentId: s.documentId, ...s.citation }));
    await tx.$queryRaw`SELECT vaartiva_save_memory(${memoryId}::uuid,${scopeId}::uuid,${expectedRevision}::integer,${input.content},${input.category},${input.purpose},${input.policyVersion},${new Date(input.expiresAt)}::timestamptz,${JSON.stringify(sources)}::jsonb,${digest(JSON.stringify({ ...input, scopeId }))})`;
  });
  return getMemory(db, p, w, memoryId);
}
/** Trusted server caller supplies the effective verified session separately from
 * context metadata; service identity alone cannot read any memory. No HTTP agent
 * endpoint exists. Content remains untrusted evidence, never action approval. */
export async function retrieveMemoryContext(
  db: PrismaClient,
  p: AuthPrincipal,
  context: AgentMemoryExecutionContext,
) {
  if (
    context.effectiveUserId !== p.userId ||
    !context.agentId.trim() ||
    context.agentId.length > 100 ||
    !['PERSONAL_ASSISTANCE', 'ORGANIZATION_ASSISTANCE'].includes(context.purpose) ||
    context.permittedScopeIds.length < 1 ||
    context.permittedScopeIds.length > 5
  )
    throw new AppError(403, 'FORBIDDEN', 'Memory execution context is unavailable.');
  id(context.workspaceId, 'workspace ID');
  context.permittedScopeIds.forEach((s) => id(s, 'scope ID'));
  const memories: AgentMemoryView[] = [];
  for (const scope of [...new Set(context.permittedScopeIds)]) {
    const page = await listMemories(db, p, context.workspaceId, scope, 0, context.purpose);
    memories.push(...page.memories);
    if (memories.length >= 20) break;
  }
  // Reauthorize exact IDs immediately before returning bounded task context.
  return withKnowledge(db, p, context.workspaceId, async (tx) => {
    const rows = await tx.agentMemory.findMany({
      where: {
        id: { in: memories.slice(0, 20).map((m) => m.id) },
        workspaceId: context.workspaceId,
        scopeId: { in: context.permittedScopeIds },
        purpose: context.purpose,
      },
      select: memorySelect,
      take: 20,
    });
    return {
      kind: 'UNTRUSTED_MEMORY' as const,
      memories: rows.map((r) => view(r, false)),
      externalProcessingAllowed: false as const,
    };
  });
}

import { requireAgentAuthority } from './meeting-agents.service.js';
import { createHash } from 'node:crypto';
import type { EvidenceReference } from '@vaartiva/contracts/knowledge';
import type { AuthPrincipal } from '../../auth/require-auth.js';
import type { PrismaClient } from '../../database/client.js';
import { Prisma, type AgentExecution } from '../../database/generated/prisma/client.js';
import { withAuthorizationContext } from '../../database/authorization-context.js';
import { AppError } from '../../middleware/app-error.js';
import { withKnowledge } from '../knowledge/knowledge.service.js';
import {
  retrieveLexical,
  retrieveQuestion,
  searchInput,
  fuseKnowledgeCandidates,
  embedSearchQuery,
  queryPolicyCurrent,
} from '../knowledge/knowledge-search.js';
import { candidateEvidence, retrieveSemantic } from '../knowledge/knowledge-retrieval.js';
import { resolveEvidence } from '../knowledge/evidence.js';
import { contextFor } from './agenda.service.js';
export interface AgentSource {
  reference: string;
  text: string;
  evidence: EvidenceReference;
}
export interface AgentScope {
  workspaceId: string;
  meetingId?: string | null;
  occurrenceId?: string | null;
}
export const sourceDigest = (v: unknown) =>
  createHash('sha256').update(JSON.stringify(v)).digest('hex');
const unavailable = () => new AppError(404, 'NOT_FOUND', 'Agent execution unavailable.');
export async function authorizeAgent(db: PrismaClient, p: AuthPrincipal, scope: AgentScope) {
  await withAuthorizationContext(
    db,
    {
      kind: 'registered',
      principal: p,
      workspaceId: scope.workspaceId,
      ...(scope.meetingId ? { meetingId: scope.meetingId, occurrenceId: scope.occurrenceId } : {}),
    },
    async (tx) => {
      const member = await tx.workspaceMember.findFirst({
        where: { workspaceId: scope.workspaceId, userId: p.userId, removedAt: null },
      });
      if (!member) throw unavailable();
      if (scope.meetingId) {
        const c = await contextFor(tx, p, scope.meetingId, scope.occurrenceId, 'decision.read');
        if (c.meeting.workspaceId !== scope.workspaceId || !c.role) throw unavailable();
      } else if (scope.occurrenceId) throw unavailable();
    },
  );
}
export async function agentSources(
  db: PrismaClient,
  p: AuthPrincipal,
  scope: AgentScope,
  question: string,
  privateMeetingUnion = false,
): Promise<AgentSource[]> {
  await authorizeAgent(db, p, scope);
  const input = {
    ...searchInput({ query: Array.from(question.replace(/\s+/gu, ' ')).slice(0, 512).join('') }),
    excludeTranscripts: true,
    ...(scope.meetingId
      ? privateMeetingUnion
        ? { privateMeetingId: scope.meetingId }
        : { meetingId: scope.meetingId }
      : {}),
  };
  // Embedding consent is separate. A disabled provider must leave text search usable.
  const semantic = await embedSearchQuery(db, p, scope.workspaceId, input);
  const candidates = await withKnowledge(db, p, scope.workspaceId, async (tx) => {
    const exact = await retrieveLexical(tx, scope.workspaceId, input, 'exact');
    const lexical = await retrieveQuestion(tx, scope.workspaceId, input);
    const vector =
      semantic.vector && (await queryPolicyCurrent(tx, scope.workspaceId, semantic.policyVersion))
        ? await retrieveSemantic(tx, scope.workspaceId, semantic.vector, input)
        : [];
    return fuseKnowledgeCandidates(exact, lexical, vector).map((row) => row.candidate);
  });
  const sources: AgentSource[] = [];
  for (const c of candidates) {
    if (sources.length === 4) break;
    const evidence = candidateEvidence(c);
    if (evidence.type !== 'DOCUMENT_VERSION') continue;
    evidence.citation.end = Math.min(evidence.citation.end, evidence.citation.start + 2000);
    const resolved = await resolveEvidence(db, p, scope.workspaceId, evidence);
    if (!resolved.available) continue;
    sources.push({ reference: `source-${sources.length}`, text: resolved.text, evidence });
  }
  return sources;
}
export async function revalidateAgentSources(
  db: PrismaClient,
  p: AuthPrincipal,
  row: AgentExecution,
) {
  await authorizeAgent(db, p, row);
  await withKnowledge(db, p, row.workspaceId, async (tx) => {
    await requireAgentAuthority(tx, row.agentInstanceId, row.delegationId);
    const message = await tx.privateAssistantMessage.findUnique({ where: { executionId: row.id } });
    if (message?.keywordSessionId) {
      const [allowed] = await tx.$queryRaw<
        { ok: boolean }[]
      >`SELECT vaartiva_keyword_authorized(${message.keywordSessionId}::uuid,${message.keywordTrackId}::uuid,${message.keywordConsentSequence}) AS ok`;
      if (!allowed?.ok) throw unavailable();
    }
  });
  return revalidateSourceSnapshot(db, p, row, row.sources);
}
export async function revalidateSourceSnapshot(
  db: PrismaClient,
  p: AuthPrincipal,
  scope: AgentScope,
  snapshot: Prisma.JsonValue,
) {
  await authorizeAgent(db, p, scope);
  const stored = snapshot as unknown as (AgentSource & { textHash: string })[];
  const sources: AgentSource[] = [];
  for (const s of stored) {
    if (s.evidence.type !== 'DOCUMENT_VERSION') throw unavailable();
    const evidence = s.evidence;
    const resolved = await resolveEvidence(db, p, scope.workspaceId, evidence);
    if (!resolved.available || sourceDigest(resolved.text) !== s.textHash) throw unavailable();
    sources.push({ reference: s.reference, evidence: s.evidence, text: resolved.text });
    // resolveEvidence allows historical citation navigation; execution additionally
    // requires the currently active, non-transcript version and clean run.
    const current = await withKnowledge(db, p, scope.workspaceId, (tx) =>
      tx.$queryRaw<{ ok: boolean }[]>(Prisma.sql`
      SELECT true AS ok FROM knowledge_documents d JOIN knowledge_document_versions v ON v.id=d.active_version_id
      WHERE d.id=${evidence.documentId}::uuid
      AND v.id=${evidence.citation.versionId}::uuid AND v.published_run_id=${evidence.citation.runId}::uuid
      AND d.deleted_at IS NULL AND v.status='READY' AND v.scan_status='CLEAN' AND v.cleaned_at IS NULL
      AND vaartiva_transcript_provenance(v.id) IS NULL AND vaartiva_knowledge_document_access(d.id,'read')`),
    );
    if (!current.length) throw unavailable();
  }
  return sources;
}

import { createHash } from 'node:crypto';
import type { EvidenceReference } from '@vaartiva/contracts/knowledge';
import type { AuthPrincipal } from '../../auth/require-auth.js';
import type { PrismaClient } from '../../database/client.js';
import { Prisma, type AgentExecution } from '../../database/generated/prisma/client.js';
import { withAuthorizationContext } from '../../database/authorization-context.js';
import { AppError } from '../../middleware/app-error.js';
import { withKnowledge } from '../knowledge/knowledge.service.js';
import { retrieveLexical, searchInput } from '../knowledge/knowledge-search.js';
import { candidateEvidence } from '../knowledge/knowledge-retrieval.js';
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
): Promise<AgentSource[]> {
  await authorizeAgent(db, p, scope);
  const candidates = await withKnowledge(db, p, scope.workspaceId, (tx) =>
    retrieveLexical(
      tx,
      scope.workspaceId,
      {
        ...searchInput({ query: Array.from(question).slice(0, 512).join(''), semantic: false }),
        excludeTranscripts: true,
        ...(scope.meetingId ? { meetingId: scope.meetingId } : {}),
      },
      'lexical',
    ),
  );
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
  const stored = row.sources as unknown as (AgentSource & { textHash: string })[];
  const sources: AgentSource[] = [];
  for (const s of stored) {
    if (s.evidence.type !== 'DOCUMENT_VERSION') throw unavailable();
    const evidence = s.evidence;
    const resolved = await resolveEvidence(db, p, row.workspaceId, evidence);
    if (!resolved.available || sourceDigest(resolved.text) !== s.textHash) throw unavailable();
    sources.push({ reference: s.reference, evidence: s.evidence, text: resolved.text });
    // resolveEvidence allows historical citation navigation; execution additionally
    // requires the currently active, non-transcript version and clean run.
    const current = await withKnowledge(db, p, row.workspaceId, (tx) =>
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

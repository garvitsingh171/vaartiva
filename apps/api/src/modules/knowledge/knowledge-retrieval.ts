import { Prisma } from '../../database/generated/prisma/client.js';
import type { CitationReference, EvidenceReference } from '@vaartiva/contracts/knowledge';
import { embeddingConfiguration, validateVectors } from './embedding-processor.js';

export interface KnowledgeSearchFilter {
  /** API-only private assistant union; ACL predicate still precedes ranking. */
  privateMeetingId?: string;
  publicSessionId?: string;
  transcriptsOnly?: boolean;
  excludeTranscripts?: boolean;
  scopeId?: string;
  meetingId?: string;
  meetingsOnly?: boolean;
  meetingIds?: string[];
  dateFrom?: string;
  dateTo?: string;
}
export interface KnowledgeCandidate {
  transcript?: {
    speakerMembershipId?: string;
    segmentId: string;
    sessionId: string;
    meetingId: string;
    occurrenceId: string | null;
    revision: number;
    startedAt: string;
    endedAt: string;
  } | null;
  documentId: string;
  versionId: string;
  runId: string;
  scopeId: string;
  visibility: string;
  title: string;
  chunkIndex: number;
  text: string;
  spans: unknown;
  similarity?: number;
  lexicalScore?: number;
  exact?: number;
  canPublish?: boolean;
}
/** One authorization/lifecycle predicate shared by exact, lexical and semantic branches. */
export function authorizedKnowledgeChunks(workspaceId: string, filter: KnowledgeSearchFilter = {}) {
  return Prisma.sql`FROM knowledge_documents d
 JOIN knowledge_scopes s ON s.id=d.scope_id
 ${filter.meetingsOnly ? Prisma.sql`JOIN meetings m ON m.id=s.meeting_id AND m.workspace_id=s.workspace_id` : Prisma.empty}
 JOIN knowledge_document_versions v ON v.id=d.active_version_id AND v.document_id=d.id
 JOIN knowledge_ingestion_runs r ON r.id=v.published_run_id AND r.version_id=v.id
 JOIN knowledge_chunks k ON k.run_id=r.id
 WHERE s.workspace_id=${workspaceId}::uuid AND d.deleted_at IS NULL
 AND v.status='READY' AND v.scan_status='CLEAN' AND v.cleaned_at IS NULL AND r.status='READY'
 AND vaartiva_knowledge_document_access(d.id,'read')
 ${filter.privateMeetingId ? Prisma.sql`AND (s.visibility IN ('PRIVATE','ORGANIZATION') OR s.meeting_id=${filter.privateMeetingId}::uuid)` : Prisma.empty}
 ${filter.publicSessionId ? Prisma.sql`AND vaartiva_public_ai_source(${filter.publicSessionId}::uuid,d.id,v.id,r.id)` : Prisma.empty}
 ${filter.meetingsOnly ? Prisma.sql`AND s.visibility='MEETING' AND vaartiva_meeting_role(s.meeting_id) IS NOT NULL` : Prisma.empty}
 ${filter.meetingIds?.length ? Prisma.sql`AND s.meeting_id IN (${Prisma.join(filter.meetingIds.map((id) => Prisma.sql`${id}::uuid`))})` : Prisma.empty}
 ${filter.meetingsOnly && filter.dateFrom ? Prisma.sql`AND COALESCE(m.started_at,m.scheduled_at,m.created_at)>=${filter.dateFrom}::timestamptz` : Prisma.empty}
 ${filter.meetingsOnly && filter.dateTo ? Prisma.sql`AND COALESCE(m.started_at,m.scheduled_at,m.created_at)<${filter.dateTo}::timestamptz` : Prisma.empty}
 ${filter.transcriptsOnly ? Prisma.sql`AND vaartiva_transcript_provenance(v.id) IS NOT NULL` : Prisma.empty}
 ${filter.excludeTranscripts ? Prisma.sql`AND vaartiva_transcript_provenance(v.id) IS NULL` : Prisma.empty}
 ${filter.scopeId ? Prisma.sql`AND s.id=${filter.scopeId}::uuid` : Prisma.empty}
 ${filter.meetingId ? Prisma.sql`AND s.meeting_id=${filter.meetingId}::uuid` : Prisma.empty}`;
}
export const candidateFields = Prisma.sql`d.id AS "documentId",v.id AS "versionId",r.id AS "runId",s.id AS "scopeId",s.visibility,d.title,k.index AS "chunkIndex",k.text,k.spans,(vaartiva_transcript_provenance(v.id) IS NULL AND vaartiva_knowledge_access(s.id,'manage')) AS "canPublish",vaartiva_transcript_provenance(v.id) AS transcript`;

export async function retrieveSemantic(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  vector: number[],
  filter: KnowledgeSearchFilter = {},
  limit = 100,
  minSimilarity = 0.2,
): Promise<KnowledgeCandidate[]> {
  validateVectors([vector], 1);
  if (
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 100 ||
    !Number.isFinite(minSimilarity) ||
    minSimilarity < -1 ||
    minSimilarity > 1
  )
    throw new Error('Invalid retrieval limits.');
  const parameter = JSON.stringify(vector);
  // Materialize current authorized candidates before ranking. Exact search has no
  // ANN post-filter starvation; vectors never leave this trusted SQL boundary.
  return tx.$queryRaw<KnowledgeCandidate[]>(Prisma.sql`WITH authorized AS MATERIALIZED (
 SELECT ${candidateFields} ${authorizedKnowledgeChunks(workspaceId, filter)}
 ), scored AS (
 SELECT a.*,1-(e.embedding <=> ${parameter}::vector(1536)) AS similarity
 FROM authorized a JOIN knowledge_embeddings e ON e.run_id=a."runId" AND e.chunk_index=a."chunkIndex"
 WHERE e.configuration_id=${embeddingConfiguration}
 ), best AS (
 SELECT DISTINCT ON ("documentId") * FROM scored WHERE similarity>=${minSimilarity}
 ORDER BY "documentId",similarity DESC,"chunkIndex"
 ) SELECT * FROM best ORDER BY similarity DESC,"documentId","chunkIndex" LIMIT ${limit}`);
}
export function candidateCitation(candidate: KnowledgeCandidate): CitationReference {
  const first = Array.isArray(candidate.spans) ? candidate.spans[0] : null;
  if (
    !first ||
    typeof first !== 'object' ||
    !('block' in first) ||
    !('start' in first) ||
    !('end' in first) ||
    typeof first.block !== 'number' ||
    typeof first.start !== 'number' ||
    typeof first.end !== 'number' ||
    ![first.block, first.start, first.end].every(Number.isSafeInteger) ||
    first.block < 0 ||
    first.start < 0 ||
    first.end <= first.start
  )
    throw new Error('Invalid citation provenance.');
  return {
    versionId: candidate.versionId,
    runId: candidate.runId,
    block: first.block,
    start: first.start,
    end: Math.min(first.end, first.start + 10000),
  };
}

export function candidateEvidence(candidate: KnowledgeCandidate): EvidenceReference {
  const citation = candidateCitation(candidate);
  return candidate.transcript
    ? {
        type: 'TRANSCRIPT_SEGMENT',
        segmentId: candidate.transcript.segmentId,
        sessionId: candidate.transcript.sessionId,
        meetingId: candidate.transcript.meetingId,
        occurrenceId: candidate.transcript.occurrenceId,
        revision: candidate.transcript.revision,
        citation,
      }
    : { type: 'DOCUMENT_VERSION', documentId: candidate.documentId, citation };
}

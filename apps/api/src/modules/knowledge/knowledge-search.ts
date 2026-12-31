import { Prisma } from '../../database/generated/prisma/client.js';
import type { PrismaClient } from '../../database/client.js';
import type { AuthPrincipal } from '../../auth/require-auth.js';
import { parseEnvironment } from '../../config/env.js';
import { workerConfig } from '../../integrations/ai-worker/client.js';
import { AppError } from '../../middleware/app-error.js';
import { withKnowledge } from './knowledge.service.js';
import {
  embeddingConfiguration,
  type EmbeddingInput,
  EmbeddingFailure,
  invokeEmbeddingWorker,
} from './embedding-processor.js';
import {
  authorizedKnowledgeChunks,
  candidateFields,
  candidateCitation,
  candidateEvidence,
  retrieveSemantic,
  type KnowledgeCandidate,
  type KnowledgeSearchFilter,
} from './knowledge-retrieval.js';

export interface KnowledgeSearchInput extends KnowledgeSearchFilter {
  query: string;
  limit: number;
  offset: number;
  minSimilarity: number;
  semantic: boolean;
}
export function searchInput(value: Record<string, unknown>): KnowledgeSearchInput {
  const allowed = ['query', 'limit', 'offset', 'scopeId', 'meetingId', 'minSimilarity', 'semantic'];
  if (Object.keys(value).some((key) => !allowed.includes(key))) throw badSearch();
  if (
    typeof value.query !== 'string' ||
    !value.query.trim() ||
    Array.from(value.query).length > 512 ||
    Buffer.byteLength(value.query) > 2048 ||
    /[\u0000-\u001f\u007f]/u.test(value.query)
  )
    throw badSearch();
  const limit = value.limit ?? 20,
    offset = value.offset ?? 0,
    minSimilarity = value.minSimilarity ?? 0.2;
  if (
    typeof limit !== 'number' ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 20 ||
    typeof offset !== 'number' ||
    !Number.isInteger(offset) ||
    offset < 0 ||
    offset > 80 ||
    typeof minSimilarity !== 'number' ||
    !Number.isFinite(minSimilarity) ||
    minSimilarity < -1 ||
    minSimilarity > 1 ||
    (value.semantic !== undefined && typeof value.semantic !== 'boolean')
  )
    throw badSearch();
  const filters: KnowledgeSearchFilter = {};
  for (const key of ['scopeId', 'meetingId'] as const) {
    if (value[key] !== undefined) {
      if (
        typeof value[key] !== 'string' ||
        !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value[key])
      )
        throw badSearch();
      filters[key] = value[key];
    }
  }
  return {
    query: value.query.trim(),
    limit,
    offset,
    minSimilarity,
    semantic: value.semantic !== false,
    ...filters,
  };
}
const badSearch = () =>
  new AppError(
    400,
    'BAD_REQUEST',
    'Enter a query of 1 to 512 characters and supported search options.',
  );
export async function retrieveLexical(
  tx: Prisma.TransactionClient,
  w: string,
  input: KnowledgeSearchInput,
  strategy: 'exact' | 'lexical',
): Promise<KnowledgeCandidate[]> {
  const q = input.query;
  return tx.$queryRaw<KnowledgeCandidate[]>(Prisma.sql`WITH scored AS MATERIALIZED (
 SELECT ${candidateFields},
 CASE WHEN lower(d.title)=lower(${q}) OR lower(v.display_name)=lower(${q}) THEN 3
 WHEN lower(${q})=ANY(regexp_split_to_array(lower(k.text),'[^[:alnum:]_-]+')) THEN 2
 WHEN strpos(lower(d.title),lower(${q}))>0 THEN 1 ELSE 0 END AS exact,
 ts_rank_cd(setweight(to_tsvector('simple',d.title),'A')||setweight(to_tsvector('simple',k.text),'B'),websearch_to_tsquery('simple',${q})) AS "lexicalScore"
 ${authorizedKnowledgeChunks(w, input)}
 ${strategy === 'lexical' ? Prisma.sql`AND (to_tsvector('simple',d.title) @@ websearch_to_tsquery('simple',${q}) OR to_tsvector('simple',k.text) @@ websearch_to_tsquery('simple',${q}))` : Prisma.sql`AND (lower(d.title)=lower(${q}) OR lower(v.display_name)=lower(${q}) OR lower(${q})=ANY(regexp_split_to_array(lower(k.text),'[^[:alnum:]_-]+')) OR strpos(lower(d.title),lower(${q}))>0)`}
 ), best AS (SELECT DISTINCT ON ("documentId") * FROM scored
 WHERE ${strategy === 'exact' ? Prisma.sql`exact>0` : Prisma.sql`"lexicalScore">0`}
 ORDER BY "documentId",exact DESC,"lexicalScore" DESC,"chunkIndex")
 SELECT * FROM best ORDER BY ${strategy === 'exact' ? Prisma.sql`exact DESC,` : Prisma.empty} "lexicalScore" DESC,"documentId","chunkIndex" LIMIT 100`);
}
/** A question can include words missing from a source. Retry once with content
 * words while retaining the caller's audience, document and transcript filters. */
export async function retrieveQuestion(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  input: KnowledgeSearchInput,
) {
  const matches = await retrieveLexical(tx, workspaceId, input, 'lexical');
  if (matches.length) return matches;
  const terms = input.query
    .match(/[\p{L}\p{M}\p{N}_-]{3,}/gu)
    ?.filter(
      (word) =>
        !/^(?:what|when|where|which|why|who|how|the|for|are|does|and|was|can|about|please|kya|hai)$/iu.test(
          word,
        ),
    )
    .slice(0, 16);
  if (!terms?.length) return [];
  const query = terms.join(' OR ');
  if (query === input.query) return [];
  return retrieveLexical(tx, workspaceId, { ...input, query }, 'lexical');
}
/** Rank positions, not incompatible raw similarity and full-text score scales. */
export function fuseKnowledgeCandidates<T extends { documentId: string; exact?: number }>(
  exact: T[],
  lexical: T[],
  semantic: T[],
) {
  const docs = new Map<string, { candidate: T; score: number; exact: number }>();
  for (const list of [exact, lexical, semantic])
    list.forEach((candidate, index) => {
      const current = docs.get(candidate.documentId);
      if (current) {
        current.score += 1 / (60 + index + 1);
        current.exact = Math.max(current.exact, candidate.exact ?? 0);
      } else
        docs.set(candidate.documentId, {
          candidate,
          score: 1 / (60 + index + 1),
          exact: candidate.exact ?? 0,
        });
    });
  return [...docs.values()]
    .sort(
      (a, b) =>
        b.exact - a.exact ||
        b.score - a.score ||
        a.candidate.documentId.localeCompare(b.candidate.documentId),
    )
    .slice(0, 100);
}
export function searchSnippet(text: string, query: string) {
  const index = text.toLocaleLowerCase().indexOf(query.toLocaleLowerCase());
  const start = index < 0 ? 0 : Math.max(0, Array.from(text.slice(0, index)).length - 80);
  const chars = Array.from(text);
  return `${start ? '…' : ''}${chars.slice(start, start + 320).join('')}${chars.length > start + 320 ? '…' : ''}`;
}
type QueryEmbeddingInvoker = (
  input: EmbeddingInput,
) => Promise<{ vectors: number[][]; inputTokens: number }>;
const productionQueryEmbedding: QueryEmbeddingInvoker = (input) => {
  let config: ReturnType<typeof workerConfig>;
  try {
    config = workerConfig();
  } catch {
    throw new EmbeddingFailure('INVALID_CONFIGURATION');
  }
  return invokeEmbeddingWorker(config, input);
};
export async function embedSearchQuery(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  input: KnowledgeSearchInput,
  invoke: QueryEmbeddingInvoker = productionQueryEmbedding,
): Promise<{ vector: number[] | null; reason: string | null; policyVersion?: string }> {
  if (!input.semantic) return { vector: null, reason: 'NOT_REQUESTED' };
  if (!parseEnvironment().embeddingEnabled) return { vector: null, reason: 'DISABLED' };
  const reservation = await withKnowledge(db, p, w, async (tx) => {
    const available = await tx.$queryRaw<{ available: boolean }[]>(
      Prisma.sql`SELECT EXISTS(SELECT 1 ${authorizedKnowledgeChunks(w, input)} AND EXISTS(SELECT 1 FROM knowledge_embeddings e WHERE e.run_id=r.id AND e.chunk_index=k.index AND e.configuration_id=${embeddingConfiguration})) AS available`,
    );
    if (!available[0]?.available)
      return { id: null, policy: null, reason: 'NO_COMPATIBLE_EMBEDDINGS' };
    const [row] = await tx.$queryRaw<
      { policy: string | null; projectId: string | null; approvalExpiresAt: Date | null }[]
    >`SELECT vaartiva_query_embedding_policy(${w}::uuid,${embeddingConfiguration}) AS policy,
       provider_project_id AS "projectId", expires_at AS "approvalExpiresAt"
       FROM embedding_configurations WHERE id=${embeddingConfiguration}`;
    if (!row?.policy) return { id: null, policy: null, reason: 'PROCESSING_NOT_APPROVED' };
    const [usage] = await tx.$queryRaw<
      { id: string | null }[]
    >`SELECT vaartiva_reserve_query_embedding(${w}::uuid,${embeddingConfiguration},${Buffer.byteLength(input.query)}::integer) AS id`;
    return {
      id: usage?.id ?? null,
      policy: row.policy,
      projectId: row.projectId,
      approvalExpiresAt: row.approvalExpiresAt?.toISOString(),
      reason: usage?.id ? null : 'BUDGET_EXHAUSTED',
    };
  });
  if (!reservation.id || !reservation.policy) return { vector: null, reason: reservation.reason };
  let vector: number[] | null = null,
    tokens: number | null = null,
    reason: string | null = null;
  try {
    const current = await withKnowledge(
      db,
      p,
      w,
      async (tx) =>
        tx.$queryRaw<
          { policy: string | null }[]
        >`SELECT vaartiva_query_embedding_policy(${w}::uuid,${embeddingConfiguration}) AS policy`,
    );
    if (current[0]?.policy !== reservation.policy)
      throw new EmbeddingFailure('PROCESSING_NOT_APPROVED');
    const response = await invoke({
      requestId: reservation.id,
      policyVersion: reservation.policy,
      projectId: reservation.projectId ?? undefined,
      approvalExpiresAt: reservation.approvalExpiresAt,
      purpose: 'QUERY',
      texts: [input.query],
    });
    tokens = response.inputTokens;
    vector = response.vectors[0]!;
  } catch (error) {
    reason = error instanceof EmbeddingFailure ? error.code : 'SEMANTIC_UNAVAILABLE';
  }
  await withKnowledge(
    db,
    p,
    w,
    async (tx) =>
      tx.$queryRaw`SELECT vaartiva_finish_query_embedding(${reservation.id}::uuid,${tokens}::integer,${reason}::text)`,
  );
  return { vector, reason, ...(vector ? { policyVersion: reservation.policy } : {}) };
}
export async function queryPolicyCurrent(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  policyVersion?: string,
) {
  if (!policyVersion) return false;
  const [current] = await tx.$queryRaw<
    { policy: string | null }[]
  >`SELECT vaartiva_query_embedding_policy(${workspaceId}::uuid,${embeddingConfiguration}) AS policy`;
  return current?.policy === policyVersion;
}
export async function searchKnowledge(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  input: KnowledgeSearchInput,
  queryEmbedding: QueryEmbeddingInvoker = productionQueryEmbedding,
) {
  const semantic = await embedSearchQuery(db, p, w, input, queryEmbedding);
  return withKnowledge(db, p, w, async (tx) => {
    const exact = await retrieveLexical(tx, w, input, 'exact'),
      lexical = await retrieveLexical(tx, w, input, 'lexical');
    const stillAuthorized = await queryPolicyCurrent(tx, w, semantic.policyVersion);
    const vector =
      semantic.vector && stillAuthorized
        ? await retrieveSemantic(tx, w, semantic.vector, input, 100, input.minSimilarity)
        : [];
    const ranked = fuseKnowledgeCandidates(exact, lexical, vector);
    // Recheck current rows after all candidate queries; no shared result cache.
    const page = ranked.slice(input.offset, input.offset + input.limit);
    const permitted = await tx.knowledgeDocument.findMany({
      where: { id: { in: page.map((row) => row.candidate.documentId) }, deletedAt: null },
      select: { id: true, activeVersionId: true },
    });
    const results = page
      .filter((row) =>
        permitted.some(
          (d) => d.id === row.candidate.documentId && d.activeVersionId === row.candidate.versionId,
        ),
      )
      .map(({ candidate }) => ({
        documentId: candidate.documentId,
        versionId: candidate.versionId,
        scopeId: candidate.scopeId,
        visibility: candidate.visibility,
        title: candidate.title,
        canPublish: candidate.canPublish ?? false,
        snippet: searchSnippet(candidate.text, input.query),
        citation: candidateCitation(candidate),
        evidence: candidateEvidence(candidate),
      }));
    return {
      results,
      nextOffset:
        input.offset + input.limit < Math.min(100, ranked.length)
          ? input.offset + input.limit
          : null,
      semantic: {
        available: semantic.vector !== null && stillAuthorized,
        degradedReason:
          semantic.vector && !stillAuthorized ? 'PROCESSING_NOT_APPROVED' : semantic.reason,
      },
      pagination: 'BOUNDED_LIVE_RANKING',
    };
  });
}

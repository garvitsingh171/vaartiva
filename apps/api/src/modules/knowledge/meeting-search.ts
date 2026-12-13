import type pg from 'pg';
import { createHash } from 'node:crypto';
import { snapshotPreview } from '../meeting/notes-history.service.js';
import type {
  EvidenceReference,
  MeetingKnowledgeResult,
  MeetingKnowledgeResponse,
} from '@vaartiva/contracts/knowledge';
import type { AuthPrincipal } from '../../auth/require-auth.js';
import type { PrismaClient } from '../../database/client.js';
import { Prisma } from '../../database/generated/prisma/client.js';
import { AppError } from '../../middleware/app-error.js';
import { id } from '../meeting/agenda.routes.js';
import { withKnowledge } from './knowledge.service.js';
import {
  candidateEvidence,
  retrieveSemantic,
  type KnowledgeCandidate,
} from './knowledge-retrieval.js';
import {
  embedSearchQuery,
  fuseKnowledgeCandidates,
  retrieveLexical,
  searchInput,
  searchSnippet,
  type KnowledgeSearchInput,
} from './knowledge-search.js';

const resourceTypes = [
  'TRANSCRIPT',
  'DOCUMENT',
  'MEETING',
  'AGENDA',
  'DECISION',
  'TASK',
  'NOTE_REVISION',
] as const;
type ResourceType = (typeof resourceTypes)[number];
export interface MeetingSearchInput extends KnowledgeSearchInput {
  resourceTypes: ResourceType[];
}
export function meetingSearchInput(value: Record<string, unknown>): MeetingSearchInput {
  const { meetingIds, dateFrom, dateTo, resourceTypes: types, ...base } = value;
  const parsed = searchInput(base);
  if (
    meetingIds !== undefined &&
    (!Array.isArray(meetingIds) || meetingIds.length < 1 || meetingIds.length > 10)
  )
    throw new AppError(400, 'BAD_REQUEST', 'Select up to ten meetings.');
  const ids = Array.isArray(meetingIds)
    ? meetingIds.map((v) => id(typeof v === 'string' ? v : undefined, 'meeting ID'))
    : undefined;
  if (
    types !== undefined &&
    (!Array.isArray(types) ||
      types.length < 1 ||
      types.length > resourceTypes.length ||
      types.some((v) => !resourceTypes.includes(v)))
  )
    throw new AppError(400, 'BAD_REQUEST', 'Choose supported meeting resource types.');
  for (const d of [dateFrom, dateTo])
    if (
      d !== undefined &&
      (typeof d !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(d) ||
        !Number.isFinite(Date.parse(d)) ||
        new Date(d).toISOString() !== d)
    )
      throw new AppError(400, 'BAD_REQUEST', 'Choose valid UTC meeting date bounds.');
  if (typeof dateFrom === 'string' && typeof dateTo === 'string' && dateFrom >= dateTo)
    throw new AppError(400, 'BAD_REQUEST', 'The meeting date range must increase.');
  return {
    ...parsed,
    meetingsOnly: true,
    ...(ids ? { meetingIds: [...new Set(ids)] } : {}),
    ...(typeof dateFrom === 'string' ? { dateFrom } : {}),
    ...(typeof dateTo === 'string' ? { dateTo } : {}),
    resourceTypes: types === undefined ? [...resourceTypes] : (types as ResourceType[]),
  };
}
interface ArtifactRow {
  id: string;
  type: ResourceType;
  meetingId: string;
  meetingTitle: string;
  meetingDate: Date;
  occurrenceId: string | null;
  title: string;
  text: string;
  revision: number;
  versionId: string | null;
  exact: number;
  lexicalScore: number;
}
async function artifacts(
  tx: Prisma.TransactionClient,
  w: string,
  input: MeetingSearchInput,
): Promise<ArtifactRow[]> {
  if (input.scopeId) return []; // A knowledge scope filter does not grant artifact access.
  return tx.$queryRaw<ArtifactRow[]>(Prisma.sql`WITH permitted AS MATERIALIZED (
    SELECT m.id,m.title,COALESCE(m.started_at,m.scheduled_at,m.created_at) AS meeting_date,m.description,m.version
    FROM meetings m WHERE m.workspace_id=${w}::uuid AND vaartiva_meeting_role(m.id) IS NOT NULL
    ${input.meetingId ? Prisma.sql`AND m.id=${input.meetingId}::uuid` : Prisma.empty}
    ${input.meetingIds?.length ? Prisma.sql`AND m.id IN (${Prisma.join(input.meetingIds.map((v) => Prisma.sql`${v}::uuid`))})` : Prisma.empty}
    ${input.dateFrom ? Prisma.sql`AND COALESCE(m.started_at,m.scheduled_at,m.created_at)>=${input.dateFrom}::timestamptz` : Prisma.empty}
    ${input.dateTo ? Prisma.sql`AND COALESCE(m.started_at,m.scheduled_at,m.created_at)<${input.dateTo}::timestamptz` : Prisma.empty}
  ), sources AS (
    SELECT m.id,'MEETING'::text AS type,m.id AS meeting_id,NULL::uuid AS occurrence_id,m.title,COALESCE(m.description,'') AS text,m.version AS revision,NULL::uuid AS version_id FROM permitted m
    UNION ALL SELECT a.id,'AGENDA',a.meeting_id,g.occurrence_id,a.title,COALESCE(a.description,''),g.revision,NULL::uuid FROM agenda_items a JOIN meeting_agendas g ON g.id=a.agenda_id JOIN permitted m ON m.id=a.meeting_id
    UNION ALL SELECT d.id,'DECISION',d.meeting_id,d.occurrence_id,d.title,COALESCE(d.description,'')||E'\n'||COALESCE(d.rationale,''),d.revision,NULL::uuid FROM meeting_decisions d JOIN permitted m ON m.id=d.meeting_id WHERE d.archived_at IS NULL
    UNION ALL SELECT t.id,'TASK',t.meeting_id,t.occurrence_id,t.title,COALESCE(t.description,''),t.revision,NULL::uuid FROM workspace_tasks t JOIN permitted m ON m.id=t.meeting_id WHERE t.archived_at IS NULL
    UNION ALL SELECT v.id,'NOTE_REVISION',d.meeting_id,d.occurrence_id,'Meeting notes',v.search_text,v.number,v.id FROM collaborative_documents d JOIN permitted m ON m.id=d.meeting_id JOIN LATERAL (SELECT x.* FROM document_versions x WHERE x.document_id=d.id ORDER BY x.number DESC LIMIT 1) v ON true WHERE d.document_type='MEETING_NOTES' AND v.search_text IS NOT NULL
  ) SELECT s.id,s.type,s.meeting_id AS "meetingId",m.title AS "meetingTitle",m.meeting_date AS "meetingDate",s.occurrence_id AS "occurrenceId",s.title,s.text,s.revision,s.version_id AS "versionId",
    CASE WHEN lower(s.title)=lower(${input.query}) THEN 3 WHEN lower(${input.query})=ANY(regexp_split_to_array(lower(s.text),'[^[:alnum:]_-]+')) THEN 2 WHEN strpos(lower(s.title),lower(${input.query}))>0 THEN 1 ELSE 0 END AS exact,
    ts_rank_cd(setweight(to_tsvector('simple',s.title),'A')||setweight(to_tsvector('simple',s.text),'B'),websearch_to_tsquery('simple',${input.query})) AS "lexicalScore"
  FROM sources s JOIN permitted m ON m.id=s.meeting_id
  WHERE s.type IN (${Prisma.join(input.resourceTypes)}) AND (strpos(lower(s.title),lower(${input.query}))>0 OR to_tsvector('simple',s.title) @@ websearch_to_tsquery('simple',${input.query}) OR to_tsvector('simple',s.text) @@ websearch_to_tsquery('simple',${input.query}))
  ORDER BY exact DESC,"lexicalScore" DESC,s.type,s.id LIMIT 100`);
}
function artifactEvidence(row: ArtifactRow): EvidenceReference | null {
  const scope = { meetingId: row.meetingId, occurrenceId: row.occurrenceId };
  if (row.type === 'MEETING')
    return {
      type: 'MEETING_REVISION',
      meetingId: row.meetingId,
      occurrenceId: null,
      revision: row.revision,
    };
  if (row.type === 'AGENDA')
    return { type: 'AGENDA_ITEM_REVISION', ...scope, itemId: row.id, revision: row.revision };
  if (row.type === 'DECISION')
    return { type: 'DECISION_REVISION', ...scope, decisionId: row.id, revision: row.revision };
  if (row.type === 'TASK')
    return { type: 'TASK_REVISION', ...scope, taskId: row.id, revision: row.revision };
  if (row.type === 'NOTE_REVISION' && row.versionId && row.text.length)
    return {
      type: 'NOTE_REVISION',
      ...scope,
      versionId: row.versionId,
      start: 0,
      end: Math.min(10000, Array.from(row.text).length),
    };
  return null;
}
export async function searchMeetingKnowledge(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  input: MeetingSearchInput,
): Promise<MeetingKnowledgeResponse> {
  const documents =
    input.resourceTypes.includes('DOCUMENT') || input.resourceTypes.includes('TRANSCRIPT');
  input = {
    ...input,
    transcriptsOnly:
      !input.resourceTypes.includes('DOCUMENT') && input.resourceTypes.includes('TRANSCRIPT'),
    excludeTranscripts: !input.resourceTypes.includes('TRANSCRIPT'),
  };
  const semantic = documents
    ? await embedSearchQuery(db, p, w, input)
    : { vector: null, reason: 'NOT_REQUESTED' };
  return withKnowledge(db, p, w, async (tx) => {
    const exact = documents ? await retrieveLexical(tx, w, input, 'exact') : [],
      lexical = documents ? await retrieveLexical(tx, w, input, 'lexical') : [],
      vector = semantic.vector
        ? await retrieveSemantic(tx, w, semantic.vector, input, 100, input.minSimilarity)
        : [];
    const rows = await artifacts(tx, w, input);
    const scopeIds = [...new Set([...exact, ...lexical, ...vector].map((d) => d.scopeId))];
    const scopes = await tx.knowledgeScope.findMany({
      where: { id: { in: scopeIds }, workspaceId: w, visibility: 'MEETING' },
      select: {
        id: true,
        meeting: {
          select: { id: true, title: true, startedAt: true, scheduledAt: true, createdAt: true },
        },
      },
    });
    type Ranked = {
      documentId: string;
      exact: number;
      lexicalScore: number;
      result: MeetingKnowledgeResult;
    };
    const doc = (d: KnowledgeCandidate): Ranked | null => {
      const meeting = scopes.find((s) => s.id === d.scopeId)?.meeting;
      if (!meeting) return null;
      return {
        documentId: `DOCUMENT:${d.documentId}`,
        exact: d.exact ?? 0,
        lexicalScore: d.lexicalScore ?? 0,
        result: {
          id: d.documentId,
          resourceType: d.transcript ? 'TRANSCRIPT' : 'DOCUMENT',
          title: d.title,
          snippet: searchSnippet(d.text, input.query),
          meetingId: meeting.id,
          meetingTitle: meeting.title,
          meetingDate: (
            meeting.startedAt ??
            meeting.scheduledAt ??
            meeting.createdAt
          ).toISOString(),
          occurrenceId: d.transcript?.occurrenceId ?? null,
          evidence: candidateEvidence(d),
          navigation: `/workspaces/${w}#knowledge-library-heading`,
        },
      };
    };
    const artifactRows: Ranked[] = rows.map((r) => ({
      documentId: `${r.type}:${r.id}`,
      exact: r.exact,
      lexicalScore: r.lexicalScore,
      result: {
        id: r.id,
        resourceType: r.type,
        title: r.title,
        snippet: searchSnippet(r.text, input.query),
        meetingId: r.meetingId,
        meetingTitle: r.meetingTitle,
        meetingDate: r.meetingDate.toISOString(),
        occurrenceId: r.occurrenceId,
        evidence: artifactEvidence(r),
        navigation: `/workspaces/${w}/meetings/${r.meetingId}${r.occurrenceId ? `?occurrence=${r.occurrenceId}` : ''}`,
      },
    }));
    const present = (r: Ranked | null): r is Ranked => r !== null;
    const exactRows = [
      ...exact.map(doc).filter(present),
      ...artifactRows.filter((r) => r.exact > 0),
    ].sort(
      (a, b) =>
        b.exact - a.exact ||
        b.lexicalScore - a.lexicalScore ||
        a.documentId.localeCompare(b.documentId),
    );
    const lexicalRows = [
      ...lexical.map(doc).filter(present),
      ...artifactRows.filter((r) => r.lexicalScore > 0),
    ].sort((a, b) => b.lexicalScore - a.lexicalScore || a.documentId.localeCompare(b.documentId));
    const ranked = fuseKnowledgeCandidates(exactRows, lexicalRows, vector.map(doc).filter(present));
    const page = ranked.slice(input.offset, input.offset + input.limit);
    // Final current-source queries after all ranking work. No shared result cache.
    const currentArtifacts = await artifacts(tx, w, input);
    const currentDocuments = await tx.knowledgeDocument.findMany({
      where: {
        id: {
          in: page
            .filter((r) => ['DOCUMENT', 'TRANSCRIPT'].includes(r.candidate.result.resourceType))
            .map((r) => r.candidate.result.id),
        },
        deletedAt: null,
      },
      select: { id: true, activeVersionId: true },
    });
    const results = page
      .map((r) => r.candidate.result)
      .filter((r) =>
        ['DOCUMENT', 'TRANSCRIPT'].includes(r.resourceType)
          ? currentDocuments.some(
              (d) =>
                d.id === r.id &&
                (r.evidence?.type === 'DOCUMENT_VERSION' ||
                  r.evidence?.type === 'TRANSCRIPT_SEGMENT') &&
                d.activeVersionId === r.evidence.citation.versionId,
            )
          : currentArtifacts.some(
              (a) =>
                a.id === r.id &&
                a.type === r.resourceType &&
                JSON.stringify(artifactEvidence(a)) === JSON.stringify(r.evidence),
            ),
      );
    return {
      results,
      nextOffset: input.offset + input.limit < ranked.length ? input.offset + input.limit : null,
      semantic: { available: semantic.vector !== null, degradedReason: semantic.reason },
      pagination: 'BOUNDED_LIVE_RANKING',
    };
  });
}

export async function processOneHistoricalNotesProjection(
  database: pg.Pool,
): Promise<'processed' | 'idle'> {
  const row = await database.query<{
    job: { id: string; digest: string; snapshot: string } | null;
  }>('SELECT vaartiva_missing_note_projection() AS job');
  const job = row.rows[0]?.job;
  if (!job) return 'idle';
  const snapshot = Buffer.from(job.snapshot, 'base64');
  if (
    snapshot.length > 5242880 ||
    createHash('sha256').update(snapshot).digest('hex') !== job.digest
  )
    throw new Error('Invalid notes projection source.');
  await database.query('SELECT vaartiva_finish_note_projection($1::uuid,$2::text,$3::text)', [
    job.id,
    job.digest,
    snapshotPreview(snapshot),
  ]);
  return 'processed';
}

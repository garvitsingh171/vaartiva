import type { EvidenceReference, EvidenceResolution } from '@vaartiva/contracts/knowledge';
import type { AuthPrincipal } from '../../auth/require-auth.js';
import type { PrismaClient } from '../../database/client.js';
import { AppError } from '../../middleware/app-error.js';
import { id, object } from '../meeting/agenda.routes.js';
import { previewNotesVersion } from '../meeting/notes-history.service.js';
import { getAgenda } from '../meeting/agenda.service.js';
import { getTask } from '../task/task.service.js';
import { getMeeting } from '../meeting/meeting.service.js';
import { getDecision } from '../meeting/decision.service.js';
import { candidateCitation } from './knowledge-retrieval.js';
import {
  knowledgeVersion,
  knowledgeUnavailable,
  resolveKnowledgeCitation,
  withKnowledge,
} from './knowledge.service.js';

export function evidenceReference(value: unknown): EvidenceReference {
  const data = object(value, [
    'type',
    'documentId',
    'citation',
    'versionId',
    'runId',
    'chunkIndex',
    'meetingId',
    'occurrenceId',
    'start',
    'end',
    'decisionId',
    'revision',
    'itemId',
    'taskId',
    'sessionId',
    'segmentId',
  ]);
  const identifier = (key: string) =>
    id(typeof data[key] === 'string' ? data[key] : undefined, key);
  const integer = (v: unknown, min = 0) => {
    if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < min)
      throw new AppError(400, 'BAD_REQUEST', 'Invalid evidence coordinates.');
    return v;
  };
  const strict = (keys: string[]) => {
    if (Object.keys(data).some((k) => !keys.includes(k)))
      throw new AppError(400, 'BAD_REQUEST', 'Unsupported evidence fields.');
  };
  if (data.type === 'TRANSCRIPT_SEGMENT') {
    strict(['type', 'meetingId', 'occurrenceId', 'sessionId', 'segmentId', 'revision', 'citation']);
    const source = evidenceReference({
      type: 'DOCUMENT_VERSION',
      documentId: identifier('segmentId'),
      citation: data.citation,
    });
    if (source.type !== 'DOCUMENT_VERSION') throw new Error('Invalid transcript reference.');
    return {
      type: data.type,
      meetingId: identifier('meetingId'),
      occurrenceId: data.occurrenceId === null ? null : identifier('occurrenceId'),
      sessionId: identifier('sessionId'),
      segmentId: identifier('segmentId'),
      revision: integer(data.revision, 1),
      citation: source.citation,
    };
  }
  if (data.type === 'MEETING_REVISION') {
    strict(['type', 'meetingId', 'occurrenceId', 'revision']);
    if (data.occurrenceId !== null)
      throw new AppError(400, 'BAD_REQUEST', 'Meeting evidence has no occurrence override.');
    return {
      type: data.type,
      meetingId: identifier('meetingId'),
      occurrenceId: null,
      revision: integer(data.revision, 1),
    };
  }
  if (data.type === 'AGENDA_ITEM_REVISION' || data.type === 'TASK_REVISION') {
    const key = data.type === 'TASK_REVISION' ? 'taskId' : 'itemId';
    strict(['type', 'meetingId', 'occurrenceId', key, 'revision']);
    const common = {
      meetingId: identifier('meetingId'),
      occurrenceId: data.occurrenceId === null ? null : identifier('occurrenceId'),
      revision: integer(data.revision, 1),
    };
    return data.type === 'TASK_REVISION'
      ? { type: data.type, ...common, taskId: identifier(key) }
      : { type: data.type, ...common, itemId: identifier(key) };
  }
  if (data.type === 'DOCUMENT_VERSION') {
    strict(['type', 'documentId', 'citation']);
    const c = object(data.citation, ['versionId', 'runId', 'block', 'start', 'end']);
    const start = integer(c.start),
      end = integer(c.end, 1);
    if (end <= start || end - start > 10000)
      throw new AppError(400, 'BAD_REQUEST', 'Invalid evidence range.');
    return {
      type: data.type,
      documentId: identifier('documentId'),
      citation: {
        versionId: id(typeof c.versionId === 'string' ? c.versionId : undefined, 'version ID'),
        runId: id(typeof c.runId === 'string' ? c.runId : undefined, 'run ID'),
        block: integer(c.block),
        start,
        end,
      },
    };
  }
  if (data.type === 'KNOWLEDGE_CHUNK') {
    strict(['type', 'documentId', 'versionId', 'runId', 'chunkIndex']);
    return {
      type: data.type,
      documentId: identifier('documentId'),
      versionId: identifier('versionId'),
      runId: identifier('runId'),
      chunkIndex: integer(data.chunkIndex),
    };
  }
  if (data.type === 'NOTE_REVISION') {
    strict(['type', 'meetingId', 'occurrenceId', 'versionId', 'start', 'end']);
    const start = integer(data.start),
      end = integer(data.end, 1);
    if (end <= start || end - start > 10000)
      throw new AppError(400, 'BAD_REQUEST', 'Invalid evidence range.');
    return {
      type: data.type,
      meetingId: identifier('meetingId'),
      occurrenceId: data.occurrenceId === null ? null : identifier('occurrenceId'),
      versionId: identifier('versionId'),
      start,
      end,
    };
  }
  if (data.type === 'DECISION_REVISION') {
    strict(['type', 'meetingId', 'occurrenceId', 'decisionId', 'revision']);
    return {
      type: data.type,
      meetingId: identifier('meetingId'),
      occurrenceId: data.occurrenceId === null ? null : identifier('occurrenceId'),
      decisionId: identifier('decisionId'),
      revision: integer(data.revision, 1),
    };
  }
  throw new AppError(400, 'BAD_REQUEST', 'Unsupported evidence type.');
}

export async function resolveEvidence(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  reference: EvidenceReference,
): Promise<EvidenceResolution> {
  try {
    if (reference.type === 'TRANSCRIPT_SEGMENT') {
      const source = await withKnowledge(db, p, w, async (tx) => {
        const revision = await tx.transcriptSegmentRevision.findFirst({
          where: {
            segmentId: reference.segmentId,
            revision: reference.revision,
            versionId: reference.citation.versionId,
            segment: {
              workspaceId: w,
              meetingId: reference.meetingId,
              sessionId: reference.sessionId,
            },
          },
          select: {
            documentId: true,
            startedAt: true,
            endedAt: true,
          },
        });
        const [provenance] = await tx.$queryRaw<
          { data: { occurrenceId: string | null } | null }[]
        >`SELECT vaartiva_transcript_provenance(${reference.citation.versionId}::uuid) AS data`;
        if (
          !revision ||
          !provenance?.data ||
          provenance.data.occurrenceId !== reference.occurrenceId
        )
          throw knowledgeUnavailable();
        return revision;
      });
      const resolved = await resolveKnowledgeCitation(
        db,
        p,
        w,
        source.documentId,
        reference.citation,
      );
      return {
        available: true,
        reference,
        title: `Transcript · ${source.startedAt.toISOString()} – ${source.endedAt.toISOString()}`,
        text: resolved.text,
        page: null,
        section: null,
        coordinateSystem: 'unicode-code-points',
        navigation: `/workspaces/${w}/meetings/${reference.meetingId}?${reference.occurrenceId ? `occurrence=${reference.occurrenceId}&` : ''}transcriptSession=${reference.sessionId}&transcriptSegment=${reference.segmentId}&transcriptRevision=${reference.revision}#transcript-${reference.segmentId}`,
      };
    }
    if (reference.type === 'DOCUMENT_VERSION' || reference.type === 'KNOWLEDGE_CHUNK') {
      const citation =
        reference.type === 'DOCUMENT_VERSION'
          ? reference.citation
          : await withKnowledge(db, p, w, async (tx) => {
              await knowledgeVersion(tx, p, w, reference.documentId, reference.versionId);
              const chunk = await tx.knowledgeChunk.findUnique({
                where: { runId_index: { runId: reference.runId, index: reference.chunkIndex } },
                include: { run: { select: { versionId: true } } },
              });
              if (!chunk || chunk.run.versionId !== reference.versionId)
                throw knowledgeUnavailable();
              return candidateCitation({
                documentId: reference.documentId,
                versionId: reference.versionId,
                runId: reference.runId,
                scopeId: '',
                visibility: '',
                title: '',
                chunkIndex: reference.chunkIndex,
                text: chunk.text,
                spans: chunk.spans,
              });
            });
      const result = await resolveKnowledgeCitation(db, p, w, reference.documentId, citation);
      return {
        available: true,
        reference,
        title: result.displayName,
        text: result.text,
        page: typeof result.page === 'number' ? result.page : null,
        section: typeof result.section === 'string' ? result.section : null,
        coordinateSystem: 'unicode-code-points',
        navigation: `/workspaces/${w}#knowledge-library-heading`,
      };
    }
    await withKnowledge(db, p, w, async (tx) => {
      if (
        !(await tx.meeting.findFirst({
          where: { id: reference.meetingId, workspaceId: w },
          select: { id: true },
        }))
      )
        throw knowledgeUnavailable();
    });
    const scope = { meetingId: reference.meetingId, occurrenceId: reference.occurrenceId };
    const navigation = `/workspaces/${w}/meetings/${reference.meetingId}${reference.occurrenceId ? `?occurrence=${reference.occurrenceId}` : ''}`;
    if (reference.type === 'MEETING_REVISION') {
      const meeting = await getMeeting(db, p, reference.meetingId);
      if (meeting.version !== reference.revision) return { available: false };
      return {
        available: true,
        reference,
        title: meeting.title,
        text: meeting.description ?? '',
        page: null,
        section: null,
        coordinateSystem: 'unicode-code-points',
        navigation,
      };
    }
    if (reference.type === 'AGENDA_ITEM_REVISION') {
      const agenda = await getAgenda(db, p, scope, false);
      const item = agenda.items.find((i) => i.id === reference.itemId);
      if (!item || agenda.revision !== reference.revision) return { available: false };
      return {
        available: true,
        reference,
        title: item.title,
        text: item.description ?? '',
        page: null,
        section: null,
        coordinateSystem: 'unicode-code-points',
        navigation,
      };
    }
    if (reference.type === 'TASK_REVISION') {
      const task = await getTask(
        db,
        p,
        {
          workspaceId: w,
          meetingId: reference.meetingId,
          ...(reference.occurrenceId ? { occurrenceId: reference.occurrenceId } : {}),
        },
        reference.taskId,
      );
      if (task.revision !== reference.revision || task.archivedAt) return { available: false };
      return {
        available: true,
        reference,
        title: task.title,
        text: task.description ?? '',
        page: null,
        section: null,
        coordinateSystem: 'unicode-code-points',
        navigation,
      };
    }
    if (reference.type === 'NOTE_REVISION') {
      const version = await previewNotesVersion(db, p, scope, reference.versionId);
      const chars = Array.from(version.text);
      if (reference.end > chars.length) return { available: false };
      return {
        available: true,
        reference,
        title: 'Meeting notes revision',
        text: chars.slice(reference.start, reference.end).join(''),
        page: null,
        section: null,
        coordinateSystem: 'unicode-code-points',
        navigation,
      };
    }
    const decision = await getDecision(db, p, scope, reference.decisionId);
    if (decision.revision !== reference.revision || decision.archivedAt)
      return { available: false };
    return {
      available: true,
      reference,
      title: decision.title,
      text: [decision.description, decision.rationale].filter(Boolean).join('\n\n'),
      page: null,
      section: null,
      coordinateSystem: 'unicode-code-points',
      navigation,
    };
  } catch (error) {
    if (error instanceof AppError && [403, 404].includes(error.status)) return { available: false };
    throw error;
  }
}

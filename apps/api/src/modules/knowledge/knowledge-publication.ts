import type { SourceBlock, SourceSpan } from '@vaartiva/contracts/knowledge';
import type { AuthPrincipal } from '../../auth/require-auth.js';
import type { PrismaClient } from '../../database/client.js';
import type { KnowledgePublication } from '../../database/generated/prisma/client.js';
import { AppError } from '../../middleware/app-error.js';
import {
  knowledgeAudit,
  knowledgeDocument,
  knowledgeFacts,
  knowledgeUnavailable,
  knowledgeVersion,
  withKnowledge,
} from './knowledge.service.js';
import { digest, processingConfig } from './knowledge-validation.js';

export function sanitizePublication(
  blocks: SourceBlock[],
  ranges: unknown,
): { text: string; redactions: SourceSpan[] } {
  const invalid = () =>
    new AppError(
      400,
      'BAD_REQUEST',
      'Redactions must reference valid ranges in the selected source revision.',
    );
  if (!Array.isArray(ranges) || ranges.length > 1000) throw invalid();
  const lengths = blocks.map((block) => Array.from(block.text).length);
  const validated: SourceSpan[] = ranges
    .map((range: unknown) => {
      if (
        !range ||
        typeof range !== 'object' ||
        Array.isArray(range) ||
        Object.keys(range).some((k) => !['block', 'start', 'end'].includes(k)) ||
        !('block' in range) ||
        !('start' in range) ||
        !('end' in range)
      )
        throw invalid();
      const { block, start, end } = range;
      if (
        typeof block !== 'number' ||
        typeof start !== 'number' ||
        typeof end !== 'number' ||
        ![block, start, end].every(Number.isSafeInteger) ||
        block < 0 ||
        block >= blocks.length ||
        start < 0 ||
        end <= start ||
        end > lengths[block]!
      )
        throw invalid();
      return { block, start, end };
    })
    .sort((a, b) => a.block - b.block || a.start - b.start || a.end - b.end);
  const merged: SourceSpan[] = [];
  for (const range of validated) {
    const previous = merged.at(-1);
    if (previous && previous.block === range.block && range.start <= previous.end)
      previous.end = Math.max(previous.end, range.end);
    else merged.push({ ...range });
  }
  const text = blocks
    .map((block, index) => {
      const chars = Array.from(block.text);
      let offset = 0,
        output = '';
      for (const range of merged.filter((r) => r.block === index)) {
        output += chars.slice(offset, range.start).join('') + '[redacted]';
        offset = range.end;
      }
      return output + chars.slice(offset).join('');
    })
    .join('\n\n');
  if (!text.trim() || Array.from(text).length > 200000 || Buffer.byteLength(text) > 1000000)
    throw new AppError(
      400,
      'PUBLICATION_LIMIT',
      'Sanitized publications support up to 200,000 characters and 1 MB.',
    );
  return { text, redactions: merged };
}
function sourceBlocks(value: unknown): SourceBlock[] {
  if (!Array.isArray(value) || !value.length) throw knowledgeUnavailable();
  return value.map((block: unknown, index) => {
    if (!block || typeof block !== 'object' || !('text' in block) || typeof block.text !== 'string')
      throw knowledgeUnavailable();
    // Derivative generation intentionally omits source section/page/file metadata.
    return { index, text: block.text, page: null, section: null };
  });
}
export function publicationView(row: KnowledgePublication) {
  return {
    id: row.id,
    sourceDocumentId: row.sourceDocumentId,
    sourceVersionId: row.sourceVersionId,
    sourceRunId: row.sourceRunId,
    destinationScopeId: row.destinationScopeId,
    title: row.title,
    text: row.status === 'WITHDRAWN' ? null : row.sanitizedText,
    redactions: row.redactions,
    fingerprint: row.fingerprint,
    status: row.status,
    derivativeDocumentId: row.status === 'PUBLISHED' ? row.derivativeDocumentId : null,
    derivativeVersionId: row.status === 'PUBLISHED' ? row.derivativeVersionId : null,
    failureCode: row.failureCode,
    createdAt: row.createdAt.toISOString(),
    format: 'text/plain',
    coordinateSystem: 'unicode-code-points',
    approvalPolicy: 'SOURCE_AND_DESTINATION_MANAGERS',
  };
}
export interface PublicationInput {
  versionId: string;
  runId: string;
  destinationScopeId: string;
  title: string;
  requestId: string;
  redactions: unknown;
}
export function createPublication(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  d: string,
  input: PublicationInput,
) {
  return withKnowledge(db, p, w, async (tx) => {
    await tx.$queryRaw`SELECT id FROM knowledge_documents WHERE id=${d}::uuid FOR UPDATE`;
    const doc = await knowledgeDocument(tx, p, w, d, 'knowledge.publish');
    const version = await knowledgeVersion(tx, p, w, d, input.versionId, 'knowledge.publish');
    const destination = await knowledgeFacts(
      tx,
      p,
      w,
      input.destinationScopeId,
      'knowledge.publish',
    );
    if (
      destination.scope.visibility === 'PRIVATE' ||
      !doc.activeVersionId ||
      version.status !== 'READY' ||
      version.scanStatus !== 'CLEAN' ||
      version.publishedRunId !== input.runId
    )
      throw knowledgeUnavailable();
    const run = await tx.knowledgeIngestionRun.findFirst({
      where: { id: input.runId, versionId: version.id, status: 'READY' },
    });
    if (!run) throw knowledgeUnavailable();
    const head = await tx.knowledgeDocumentVersion.findFirst({
      where: { id: doc.activeVersionId!, documentId: d, status: 'READY', scanStatus: 'CLEAN' },
    });
    if (!head?.publishedRunId) throw knowledgeUnavailable();
    const pipeline = processingConfig();
    const sanitized = sanitizePublication(sourceBlocks(run.blocks), input.redactions);
    const fingerprint = digest(
      JSON.stringify({
        algorithm: 'vaartiva-publication-text-v1',
        sourceHeadVersionId: head.id,
        sourceHeadRunId: head.publishedRunId,
        processingConfig: { ...pipeline.config },
        processingConfigHash: pipeline.configHash,
        documentId: d,
        versionId: version.id,
        runId: run.id,
        destinationScopeId: input.destinationScopeId,
        title: input.title,
        ...sanitized,
      }),
    );
    const prior = await tx.knowledgePublication.findUnique({
      where: { workspaceId_requestId: { workspaceId: w, requestId: input.requestId } },
    });
    if (prior) {
      if (prior.fingerprint !== fingerprint || prior.creatorMembershipId !== destination.member.id)
        throw new AppError(409, 'CONFLICT', 'Publication request changed.');
      return publicationView(prior);
    }
    if ((await tx.knowledgePublication.count({ where: { sourceDocumentId: d } })) >= 100)
      throw new AppError(
        409,
        'PUBLICATION_LIMIT',
        'This document has reached its publication revision limit.',
      );
    const row = await tx.knowledgePublication.create({
      data: {
        workspaceId: w,
        sourceDocumentId: d,
        sourceVersionId: version.id,
        sourceHeadVersionId: head.id,
        sourceHeadRunId: head.publishedRunId,
        sourceRunId: run.id,
        destinationScopeId: input.destinationScopeId,
        creatorMembershipId: destination.member.id,
        requestId: input.requestId,
        title: input.title,
        sanitizedText: sanitized.text,
        processingConfig: { ...pipeline.config },
        processingConfigHash: pipeline.configHash,
        redactions: sanitized.redactions.map((r) => ({ ...r })),
        fingerprint,
      },
    });
    await knowledgeAudit(tx, p, w, row.id, 'publication.created', fingerprint);
    return publicationView(row);
  });
}
export function getPublication(db: PrismaClient, p: AuthPrincipal, w: string, id: string) {
  return withKnowledge(db, p, w, async (tx) => {
    const row = await tx.knowledgePublication.findFirst({ where: { id, workspaceId: w } });
    if (!row) throw knowledgeUnavailable();
    return publicationView(row);
  });
}
export function listPublications(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  d: string,
  offset: number,
) {
  return withKnowledge(db, p, w, async (tx) => {
    await knowledgeDocument(tx, p, w, d, 'knowledge.publish');
    const rows = await tx.knowledgePublication.findMany({
      where: { workspaceId: w, sourceDocumentId: d },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: offset,
      take: 21,
    });
    return {
      publications: rows.slice(0, 20).map(publicationView),
      nextOffset: rows.length > 20 ? offset + 20 : null,
    };
  });
}
export function transitionPublication(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  id: string,
  fingerprint: string,
  decision: 'IN_REVIEW' | 'APPROVED' | 'REJECTED' | 'WITHDRAWN',
) {
  return withKnowledge(db, p, w, async (tx) => {
    const row = await tx.knowledgePublication.findFirst({ where: { id, workspaceId: w } });
    if (!row) throw knowledgeUnavailable();
    await tx.$queryRaw`SELECT vaartiva_transition_publication(${id}::uuid,${fingerprint},${decision})`;
    return publicationView(await tx.knowledgePublication.findUniqueOrThrow({ where: { id } }));
  });
}

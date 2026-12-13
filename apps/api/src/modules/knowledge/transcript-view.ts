import type { AuthPrincipal } from '../../auth/require-auth.js';
import type { PrismaClient } from '../../database/client.js';
import { knowledgeUnavailable, withKnowledge } from './knowledge.service.js';
import type { TranscriptSegmentView } from '@vaartiva/contracts/knowledge';
export function listTranscriptSegments(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  meetingId: string,
  sessionId: string,
  offset: number,
  segmentId?: string,
) {
  return withKnowledge(db, p, w, async (tx) => {
    const [gate] = await tx.$queryRaw<
      { gate: { occurrenceId: string | null } }[]
    >`SELECT vaartiva_transcript_gate(${w}::uuid,${meetingId}::uuid,${sessionId}::uuid) AS gate`;
    if (!gate) throw knowledgeUnavailable();
    const rows = await tx.transcriptSegment.findMany({
      where: {
        ...(segmentId ? { id: segmentId } : {}),
        workspaceId: w,
        meetingId,
        sessionId,
        document: { deletedAt: null },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      skip: offset,
      take: 21,
      select: {
        id: true,
        documentId: true,
        sessionId: true,
        meetingId: true,
        document: { select: { activeVersionId: true } },
        revisions: {
          orderBy: { revision: 'desc' },
          select: {
            revision: true,
            versionId: true,
            startedAt: true,
            endedAt: true,
            retainUntil: true,
            version: { select: { publishedRunId: true, status: true } },
          },
        },
      },
    });
    const segments: TranscriptSegmentView[] = [];
    for (const row of rows.slice(0, 20)) {
      const current = row.revisions.find(
        (r) =>
          r.versionId === row.document.activeVersionId &&
          r.version.status === 'READY' &&
          r.version.publishedRunId,
      );
      if (!current?.version.publishedRunId) continue;
      segments.push({
        segmentId: row.id,
        documentId: row.documentId,
        versionId: current.versionId,
        runId: current.version.publishedRunId,
        revision: current.revision,
        sessionId: row.sessionId,
        meetingId: row.meetingId,
        occurrenceId: gate.gate.occurrenceId,
        startedAt: current.startedAt.toISOString(),
        endedAt: current.endedAt.toISOString(),
        retainUntil: current.retainUntil.toISOString(),
        revisions: row.revisions
          .filter((r) => r.version.status === 'READY')
          .map((r) => ({
            revision: r.revision,
            versionId: r.versionId,
            runId: r.version.publishedRunId,
          })),
      });
    }
    return { segments, nextOffset: rows.length > 20 ? offset + 20 : null };
  });
}

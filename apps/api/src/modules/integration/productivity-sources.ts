import { createHash } from 'node:crypto';
import type { Json, ProposalEnvelope } from '@vaartiva/contracts/connectors';
import type { Prisma } from '../../database/generated/prisma/client.js';
import type { AuthPrincipal } from '../../auth/require-auth.js';
import { AppError } from '../../middleware/app-error.js';
import { contextFor } from '../meeting/agenda.service.js';
import { snapshotPreview } from '../meeting/notes-history.service.js';
import { knowledgeFacts } from '../knowledge/knowledge.service.js';
import { missing, conflict } from './integration-context.js';
export type ActionSource = NonNullable<ProposalEnvelope['source']>;
export const sourceDigest = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');
export async function sourceContent(
  tx: Prisma.TransactionClient,
  p: AuthPrincipal,
  w: string,
  source: ActionSource,
): Promise<{ title: string; body: string; revision: string }> {
  if (source.kind === 'notes') {
    const version = await tx.documentVersion.findUnique({
      where: { id: source.id },
      include: { document: true },
    });
    if (!version || version.document.workspaceId !== w) throw missing();
    const d = version.document;
    await tx.$queryRaw`SELECT set_config('vaartiva.meeting_id',${d.meetingId},true),set_config('vaartiva.occurrence_id',${d.occurrenceId ?? ''},true)`;
    const facts = await contextFor(tx, p, d.meetingId, d.occurrenceId, 'document.version.read');
    if (!['HOST', 'CO_HOST'].includes(facts.role ?? '') || d.generation !== version.generation)
      throw missing();
    const body = snapshotPreview(version.snapshot);
    if (!body || body.length > 12000)
      throw new AppError(
        400,
        'CONTENT_LIMIT',
        'Notes exceed the supported publication size; create a separately reviewed shorter checkpoint.',
      );
    const meeting = await tx.meeting.findUniqueOrThrow({
      where: { id: d.meetingId },
      select: { title: true },
    });
    return { title: meeting.title, body, revision: version.digest };
  }
  if (source.kind === 'task') {
    const task = await tx.workspaceTask.findFirst({
      where: { id: source.id, workspaceId: w, archivedAt: null },
      include: {
        assignee: { select: { removedAt: true, user: { select: { displayName: true } } } },
      },
    });
    if (!task) throw missing();
    const [rights] = await tx.$queryRaw<
      { ok: boolean }[]
    >`SELECT vaartiva_can_manage_task_scope(${w}::uuid,${task.meetingId}::uuid) AS ok`;
    if (!rights?.ok) throw missing();
    return {
      title: task.title,
      body: [
        task.title,
        task.description ?? '',
        task.assignee && task.assignee.removedAt === null
          ? `Assigned to: ${task.assignee.user.displayName}`
          : 'Unassigned',
        task.dueAt ? `Due: ${task.dueAt.toISOString()}` : 'No due date',
      ]
        .filter(Boolean)
        .join('\n'),
      revision: String(task.revision),
    };
  }
  if (source.kind === 'summary') {
    const execution = await tx.agentExecution.findFirst({
      where: {
        id: source.id,
        workspaceId: w,
        requesterId: p.userId,
        status: 'COMPLETED',
        agentId: 'meeting-summary',
        delegationId: null,
        audience: 'private',
      },
    });
    if (!execution) throw missing();
    const [eligible] = await tx.$queryRaw<
      { ok: boolean }[]
    >`SELECT vaartiva_connector_execution_current(${execution.id}::uuid) AS ok`;
    if (!eligible?.ok) throw missing();
    for (const item of execution.sources as unknown as { evidence: { documentId: string } }[]) {
      const doc = await tx.knowledgeDocument.findUnique({
        where: { id: item.evidence.documentId },
        select: { scopeId: true },
      });
      if (!doc) throw missing();
      await knowledgeFacts(tx, p, w, doc.scopeId, 'knowledge.publish');
    }
    const output = execution.output as {
      title: string;
      overview: { text: string };
      discussion: { text: string }[];
      proposed_decisions: { text: string }[];
      suggested_actions: { text: string }[];
      unresolved_questions: { text: string }[];
      limitations: string[];
    };
    const body = [
      `Draft summary: ${output.title}`,
      'Overview',
      output.overview.text,
      'Discussion',
      ...output.discussion.map((v) => v.text),
      'Proposed decisions',
      ...output.proposed_decisions.map((v) => `- ${v.text}`),
      'Suggested actions',
      ...output.suggested_actions.map((v) => `- ${v.text}`),
      'Unresolved questions',
      ...output.unresolved_questions.map((v) => `- ${v.text}`),
      'Limitations',
      ...output.limitations.map((v) => `- ${v}`),
    ].join('\n');
    if (body.length > 12000) throw conflict();
    return { title: output.title, body, revision: sourceDigest(execution.output) };
  }
  if (source.kind === 'drive' || source.kind === 'external-artifact') {
    if (!source.scopeId) throw missing();
    const facts = await knowledgeFacts(tx, p, w, source.scopeId, 'knowledge.write');
    if (facts.scope.visibility !== 'PRIVATE' || facts.scope.ownerMembershipId !== facts.member.id)
      throw missing();
    return {
      title: 'Import selected Drive snapshot',
      body: 'Private knowledge import; scanning and indexing are separate.',
      revision: source.revision,
    };
  }
  throw missing();
}
export async function validateProductivitySource(
  tx: Prisma.TransactionClient,
  p: AuthPrincipal,
  w: string,
  e: ProposalEnvelope,
) {
  if (!e.source) throw missing();
  const content = await sourceContent(tx, p, w, e.source);
  if (content.revision !== e.source.revision) throw conflict();
  const payload = e.payload as Record<string, Json>;
  if (e.source.kind === 'external-artifact') {
    const connection = await tx.integrationConnection.findUnique({ where: { id: e.connectionId } });
    if (
      e.connectorId !== 'google-meet' ||
      !connection ||
      connection.status !== 'CONNECTED' ||
      connection.authorizationRevision !== e.authorizationRevision ||
      (connection.providerMetadata as { simulation?: boolean }).simulation !== true ||
      e.source.policyReference !== 'synthetic-external-import-v1' ||
      payload.policyReference !== e.source.policyReference ||
      typeof payload.body !== 'string' ||
      payload.body.length > 12000 ||
      !payload.body ||
      createHash('sha256').update(payload.body).digest('hex') !== e.source.revision ||
      payload.artifactId !== e.source.id ||
      payload.occurrenceId !== e.source.occurrenceId ||
      payload.spaceId !== e.source.spaceId ||
      payload.scopeId !== e.source.scopeId
    )
      throw conflict();
  }

  if (
    !['drive', 'external-artifact'].includes(e.source.kind) &&
    (payload.title !== content.title || payload.body !== content.body)
  )
    throw conflict();
  if (
    e.source.kind === 'drive' &&
    (payload.fileId !== e.source.id ||
      payload.revision !== e.source.revision ||
      payload.scopeId !== e.source.scopeId)
  )
    throw conflict();
  return content;
}

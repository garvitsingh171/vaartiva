import { createHash, randomUUID } from 'node:crypto';
import * as Y from 'yjs';
import type { Prisma } from '../../database/generated/prisma/client.js';
import type { PrismaClient } from '../../database/client.js';
import type { AuthPrincipal } from '../../auth/require-auth.js';
import { withAuthorizationContext } from '../../database/authorization-context.js';
import { parseEnvironment } from '../../config/env.js';
import { AppError } from '../../middleware/app-error.js';
import { recordAccessChange } from '../access/audit.js';
import { authorizeDocumentGrant, contextFor, getMeetingNotesDocument } from './agenda.service.js';
import type { CollaborationGrant } from './collaboration-grant.js';
import { publishAgendaEvent } from './agenda.events.js';

type Scope = { meetingId: string; occurrenceId?: string | null };
type Reason = 'AUTOMATIC' | 'MANUAL' | 'PRE_RESTORE' | 'MEETING_END';
const conflict = () => new AppError(409, 'CONFLICT', 'Notes changed. Refresh and try again.');
const missing = () => new AppError(404, 'NOT_FOUND', 'Notes history unavailable.');
const maximumVersions = 50;

export function snapshotPreview(snapshot: Uint8Array): string {
  const document = new Y.Doc();
  try {
    if (snapshot.byteLength) Y.applyUpdate(document, snapshot);
    return document.getText('notes').toString().slice(0, 100_000);
  } catch {
    throw new AppError(422, 'INVALID_SNAPSHOT', 'The notes snapshot could not be decoded.');
  } finally {
    document.destroy();
  }
}

/** Called only with the document's transaction-scoped advisory lock held. */
export async function checkpointState(
  tx: Prisma.TransactionClient,
  documentId: string,
  generation: number,
  reason: Reason,
  creatorId: string | null,
  label: string | null,
  automatic = false,
) {
  const state = await tx.collaborativeDocumentState.findUnique({ where: { documentId } });
  const snapshot = state?.snapshot ?? new Uint8Array([0, 0]);
  const digest = createHash('sha256').update(snapshot).digest('hex');
  const last = await tx.documentVersion.findFirst({
    where: { documentId },
    orderBy: { number: 'desc' },
  });
  if (
    automatic &&
    ((last?.digest === digest && (reason === 'AUTOMATIC' || last.reason === reason)) ||
      (reason === 'AUTOMATIC' &&
        last &&
        Date.now() - last.createdAt.getTime() <
          parseEnvironment().notesCheckpointIntervalSeconds * 1000))
  )
    return null;
  const count = await tx.documentVersion.count({ where: { documentId } });
  if (count >= maximumVersions) {
    if (automatic) return null;
    throw new AppError(
      409,
      'HISTORY_FULL',
      'Notes history is full. Contact your workspace administrator to review retention.',
    );
  }
  const version = await tx.documentVersion.create({
    data: {
      id: randomUUID(),
      documentId,
      number: (last?.number ?? 0) + 1,
      generation,
      revision: state?.revision ?? 0n,
      reason,
      label,
      creatorId,
      snapshot,
      searchText: snapshotPreview(snapshot),
      digest,
    },
  });
  console.info(
    JSON.stringify({
      event: 'notes.checkpoint.prepared',
      documentId,
      generation,
      reason,
      number: version.number,
      sizeBytes: snapshot.byteLength,
    }),
  );
  return metadata(version);
}

function metadata(version: {
  id: string;
  number: number;
  generation: number;
  revision: bigint;
  reason: string;
  label: string | null;
  creatorId: string | null;
  createdAt: Date;
  snapshot: Uint8Array;
}) {
  return {
    id: version.id,
    number: version.number,
    generation: version.generation,
    revision: version.revision.toString(),
    reason: version.reason,
    label: version.label,
    creatorId: version.creatorId,
    createdAt: version.createdAt.toISOString(),
    sizeBytes: version.snapshot.byteLength,
  };
}

async function withHistory<T>(
  database: PrismaClient,
  principal: AuthPrincipal,
  scope: Scope,
  action: 'document.version.read' | 'document.version.create' | 'document.version.restore',
  operation: (
    tx: Prisma.TransactionClient,
    document: { id: string; generation: number },
    workspaceId: string,
  ) => Promise<T>,
) {
  return withAuthorizationContext(
    database,
    { kind: 'registered', principal, ...scope },
    async (tx) => {
      const { meeting } = await contextFor(
        tx,
        principal,
        scope.meetingId,
        scope.occurrenceId,
        action,
      );
      const document = await tx.collaborativeDocument.findFirst({
        where: {
          meetingId: scope.meetingId,
          occurrenceId: scope.occurrenceId ?? null,
          documentType: 'MEETING_NOTES',
        },
        select: { id: true, generation: true },
      });
      if (!document) throw missing();
      return operation(tx, document, meeting.workspaceId);
    },
  );
}

export function listNotesVersions(
  database: PrismaClient,
  principal: AuthPrincipal,
  scope: Scope,
  before = 2147483647,
) {
  return withHistory(database, principal, scope, 'document.version.read', async (tx, document) => {
    // Binary snapshots stay in PostgreSQL; list queries select metadata and octet length only.
    const versions = await tx.$queryRaw<
      {
        id: string;
        number: number;
        generation: number;
        revision: bigint;
        reason: string;
        label: string | null;
        creatorId: string | null;
        creatorName: string | null;
        createdAt: Date;
        sizeBytes: number;
      }[]
    >`
      SELECT v.id, v.number, v.generation, v.revision, v.reason, v.label, v.creator_id AS "creatorId",
        u.display_name AS "creatorName", v.created_at AS "createdAt", octet_length(v.snapshot) AS "sizeBytes"
      FROM document_versions v LEFT JOIN users u ON u.id=v.creator_id
      WHERE v.document_id=${document.id}::uuid AND v.number < ${before}
      ORDER BY v.number DESC LIMIT 21`;
    const hasMore = versions.length > 20;
    return {
      documentId: document.id,
      generation: document.generation,
      versions: versions.slice(0, 20).map((v) => ({
        ...v,
        revision: v.revision.toString(),
        createdAt: v.createdAt.toISOString(),
      })),
      nextBefore: hasMore ? versions[19]!.number : null,
    };
  });
}

export function previewNotesVersion(
  database: PrismaClient,
  principal: AuthPrincipal,
  scope: Scope,
  versionId: string,
) {
  return withHistory(database, principal, scope, 'document.version.read', async (tx, document) => {
    const version = await tx.documentVersion.findFirst({
      where: { id: versionId, documentId: document.id },
    });
    if (!version) throw missing();
    const text = snapshotPreview(version.snapshot);
    return { ...metadata(version), text, truncated: text.length === 100_000 };
  });
}

export async function notesCommand(
  database: PrismaClient,
  principal: AuthPrincipal,
  scope: Scope,
  command:
    | { type: 'complete' }
    | { type: 'checkpoint'; label: string | null }
    | { type: 'restore'; versionId: string; expectedGeneration: number; requestId: string },
) {
  const previous = await withHistory(
    database,
    principal,
    scope,
    command.type === 'restore' || command.type === 'complete'
      ? 'document.version.restore'
      : 'document.version.create',
    async (tx, document) => {
      if (command.type !== 'restore') return null;
      const recovery = await tx.documentRecovery.findFirst({
        where: { id: command.requestId, documentId: document.id },
      });
      if (recovery) {
        if (
          recovery.versionId !== command.versionId ||
          recovery.expectedGeneration !== command.expectedGeneration ||
          recovery.actorId !== principal.userId
        )
          throw conflict();
        return { generation: recovery.generation, requestId: recovery.id };
      }
      if (document.generation !== command.expectedGeneration) throw conflict();
      return null;
    },
  );
  if (previous) return previous;
  const access = await getMeetingNotesDocument(database, principal, scope);
  const endpoint = parseEnvironment().collaborationControlUrl;
  if (!endpoint)
    throw new AppError(
      503,
      'COLLABORATION_UNAVAILABLE',
      'Notes checkpoint service is unavailable.',
    );
  try {
    const response = await fetch(`${endpoint}/internal/notes-command`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Collaboration-Service-Key': process.env.COLLABORATION_GRANT_SECRET ?? '',
      },
      body: JSON.stringify({
        documentId: access.documentId,
        generation: access.generation,
        grant: access.grant,
        command,
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) {
      if (response.status === 409) {
        const failure = (await response.json().catch(() => null)) as {
          error?: { code?: string };
        } | null;
        if (failure?.error?.code === 'HISTORY_FULL')
          throw new AppError(
            409,
            'HISTORY_FULL',
            'Notes history is full. Contact your workspace administrator to review retention.',
          );
        throw conflict();
      }
      throw new AppError(
        503,
        'COLLABORATION_UNAVAILABLE',
        'Notes could not be checkpointed. Refresh before retrying.',
      );
    }
    return await response.json();
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(
      503,
      'COLLABORATION_UNAVAILABLE',
      'Notes recovery could not be confirmed. Retry with the same request.',
    );
  }
}

/** The service first freezes the generation and durably flushes all accepted edits. */
export async function commitNotesCommand(
  database: PrismaClient,
  grant: CollaborationGrant,
  command:
    | { type: 'checkpoint'; label: string | null }
    | { type: 'restore'; versionId: string; expectedGeneration: number; requestId: string },
) {
  const result = await authorizeDocumentGrant(
    database,
    grant,
    command.type === 'restore' ? 'document.version.restore' : 'document.version.create',
    async (tx) => {
      if (grant.kind !== 'registered') throw missing();
      const type = await tx.collaborativeDocument.findUniqueOrThrow({
        where: { id: grant.documentId },
        select: { documentType: true },
      });
      if (type.documentType !== 'MEETING_NOTES') throw missing();
      if (command.type === 'checkpoint') {
        const version = await checkpointState(
          tx,
          grant.documentId,
          grant.generation,
          'MANUAL',
          grant.userId,
          command.label,
        );
        const document = await tx.collaborativeDocument.findUniqueOrThrow({
          where: { id: grant.documentId },
        });
        if (version)
          await recordAccessChange(tx, {
            workspaceId: document.workspaceId,
            meetingId: document.meetingId,
            actorUserId: grant.userId,
            action: 'document.version.created',
            targetType: 'document_version',
            targetId: version.id,
            resultingValue: `version:${version.number}`,
          });
        return version;
      }
      const existing = await tx.documentRecovery.findFirst({
        where: { id: command.requestId, documentId: grant.documentId },
      });
      if (existing) {
        if (
          existing.actorId !== grant.userId ||
          existing.versionId !== command.versionId ||
          existing.expectedGeneration !== command.expectedGeneration
        )
          throw conflict();
        return { generation: existing.generation, requestId: existing.id };
      }
      if (grant.generation !== command.expectedGeneration) throw conflict();
      const version = await tx.documentVersion.findFirst({
        where: { id: command.versionId, documentId: grant.documentId },
      });
      if (!version) throw missing();
      snapshotPreview(version.snapshot);
      await checkpointState(
        tx,
        grant.documentId,
        grant.generation,
        'PRE_RESTORE',
        grant.userId,
        null,
      );
      const generation = grant.generation + 1;
      await tx.collaborativeDocumentState.upsert({
        where: { documentId: grant.documentId },
        create: { documentId: grant.documentId, snapshot: version.snapshot, revision: 1 },
        update: {
          snapshot: version.snapshot,
          revision: { increment: 1 },
          formatVersion: 1,
          stateVector: null,
        },
      });
      await tx.collaborativeDocument.update({
        where: { id: grant.documentId },
        data: { generation },
      });
      await tx.documentRecovery.create({
        data: {
          id: command.requestId,
          documentId: grant.documentId,
          versionId: version.id,
          expectedGeneration: command.expectedGeneration,
          generation,
          actorId: grant.userId,
        },
      });
      const document = await tx.collaborativeDocument.findUniqueOrThrow({
        where: { id: grant.documentId },
      });
      await recordAccessChange(tx, {
        workspaceId: document.workspaceId,
        meetingId: document.meetingId,
        actorUserId: grant.userId,
        action: 'document.version.restored',
        targetType: 'collaborative_document',
        targetId: document.id,
        previousValue: `generation:${grant.generation}`,
        resultingValue: `generation:${generation}`,
      });
      return { generation, requestId: command.requestId };
    },
  );
  publishAgendaEvent({
    type: command.type === 'restore' ? 'notes.restored' : 'notes.checkpoint',
    meetingId: grant.meetingId,
    occurrenceId: grant.occurrenceId,
    revision: grant.generation + (command.type === 'restore' ? 1 : 0),
  });
  return result;
}

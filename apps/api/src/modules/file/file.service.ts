import { randomUUID, createHash } from 'node:crypto';
import type { WorkspaceFile as FileView } from '@vaartiva/contracts/files';
import type { Prisma } from '../../database/generated/prisma/client.js';
import type { PrismaClient } from '../../database/client.js';
import type { AuthPrincipal } from '../../auth/require-auth.js';
import { withAuthorizationContext } from '../../database/authorization-context.js';
import { findActiveWorkspaceMembership } from '../../database/repositories/workspace.repository.js';
import { authorize, evaluatePolicy } from '../../authorization/policy.js';
import { AppError } from '../../middleware/app-error.js';
import { parseEnvironment } from '../../config/env.js';
import { recordAccessChange } from '../access/audit.js';
import { contextFor } from '../meeting/agenda.service.js';
import { publishAgendaEvent } from '../meeting/agenda.events.js';
import {
  readVerifiedObject,
  writeFileObject,
  deleteFileObject,
  type FileStorage,
} from './file.storage.js';
export type FileScope = { workspaceId: string; meetingId?: string; occurrenceId?: string };
const include = {
  uploader: { select: { id: true, removedAt: true, user: { select: { displayName: true } } } },
  _count: { select: { comments: { where: { deletedAt: null } } } },
} as const;
export type FileRow = Prisma.WorkspaceFileGetPayload<{ include: typeof include }>;
export const fileUnavailable = () => new AppError(404, 'NOT_FOUND', 'File unavailable.');
export const fileConflict = () =>
  new AppError(409, 'CONFLICT', 'The file changed. Refresh and review the current resource.');
export function fileScopeWhere(scope: FileScope) {
  return {
    workspaceId: scope.workspaceId,
    meetingId: scope.meetingId ?? null,
    occurrenceId: scope.occurrenceId ?? null,
  };
}
export async function fileFacts(
  tx: Prisma.TransactionClient,
  principal: AuthPrincipal,
  scope: FileScope,
) {
  const member = await findActiveWorkspaceMembership(tx, principal.userId, scope.workspaceId);
  if (!member) throw fileUnavailable();
  const meeting = scope.meetingId
    ? await contextFor(tx, principal, scope.meetingId, scope.occurrenceId, 'decision.read')
    : null;
  if (meeting && (!meeting.role || meeting.meeting.workspaceId !== scope.workspaceId))
    throw fileUnavailable();
  const policy = {
    principal,
    workspaceId: scope.workspaceId,
    meetingId: scope.meetingId ?? null,
    meetingRole: meeting?.role ?? null,
    membership: { ...member, active: true },
  };
  authorize({ ...policy, action: 'file.read' }, fileUnavailable());
  return { member, policy, manage: evaluatePolicy({ ...policy, action: 'task.manage' }).allowed };
}
export type FileFacts = Awaited<ReturnType<typeof fileFacts>>;
export function fileView(row: FileRow, facts: FileFacts): FileView {
  return {
    id: row.id,
    displayName: row.displayName,
    contentType: row.contentType,
    sizeBytes: row.sizeBytes,
    status: row.status as FileView['status'],
    revision: row.revision,
    meetingId: row.meetingId,
    occurrenceId: row.occurrenceId,
    createdAt: row.createdAt.toISOString(),
    finalizedAt: row.finalizedAt?.toISOString() ?? null,
    expiresAt: row.expiresAt.toISOString(),
    uploader: {
      id: row.uploader.id,
      name: row.uploader.user.displayName,
      active: row.uploader.removedAt === null,
    },
    commentCount: row._count.comments,
    capabilities: {
      manage: evaluatePolicy({
        ...facts.policy,
        action: 'file.manage',
        creatorMembershipId: row.uploaderMembershipId,
      }).allowed,
      comment: row.status === 'READY',
    },
  };
}
export async function fileRecord(
  tx: Prisma.TransactionClient,
  scope: FileScope,
  fileId: string,
  ready = false,
) {
  const row = await tx.workspaceFile.findFirst({
    where: { id: fileId, ...fileScopeWhere(scope), ...(ready ? { status: 'READY' } : {}) },
    include,
  });
  if (!row) throw fileUnavailable();
  return row;
}
export function fileEvent(
  scope: FileScope,
  row: { id: string; revision: number },
  type: 'file.changed' | 'comment.changed' = 'file.changed',
) {
  publishAgendaEvent({
    type,
    meetingId: scope.meetingId ?? scope.workspaceId,
    occurrenceId: scope.occurrenceId ?? null,
    itemId: row.id,
    revision: row.revision,
  });
}
export function withFileScope<T>(
  database: PrismaClient,
  principal: AuthPrincipal,
  scope: FileScope,
  operation: (tx: Prisma.TransactionClient, facts: FileFacts) => Promise<T>,
) {
  return withAuthorizationContext(
    database,
    { kind: 'registered', principal, ...scope },
    async (tx) => operation(tx, await fileFacts(tx, principal, scope)),
  );
}
function requireManage(facts: FileFacts, row: FileRow) {
  authorize(
    { ...facts.policy, action: 'file.manage', creatorMembershipId: row.uploaderMembershipId },
    fileUnavailable(),
  );
}
async function fileClock(tx: Prisma.TransactionClient) {
  const [clock] = await tx.$queryRaw<{ now: Date }[]>`SELECT clock_timestamp() AS now`;
  if (!clock) throw new Error('Database clock unavailable.');
  return clock.now;
}
async function lockFile(tx: Prisma.TransactionClient, id: string) {
  await tx.$queryRaw`SELECT id FROM workspace_files WHERE id=${id}::uuid FOR UPDATE`;
}
async function audit(
  tx: Prisma.TransactionClient,
  principal: AuthPrincipal,
  scope: FileScope,
  facts: FileFacts,
  row: FileRow,
  action: string,
) {
  await recordAccessChange(tx, {
    workspaceId: scope.workspaceId,
    ...(scope.meetingId ? { meetingId: scope.meetingId } : {}),
    actorUserId: principal.userId,
    actorMembershipId: facts.member.id,
    action,
    targetType: 'workspace_file',
    targetId: row.id,
    resultingValue: `${row.status}:revision:${row.revision}`,
  });
}
export function listFiles(
  database: PrismaClient,
  principal: AuthPrincipal,
  scope: FileScope,
  query: { q?: string; offset: number },
) {
  return withFileScope(database, principal, scope, async (tx, facts) => {
    const rows = await tx.workspaceFile.findMany({
      where: {
        ...fileScopeWhere(scope),
        status: { not: 'DELETED' },
        ...(query.q ? { displayName: { contains: query.q, mode: 'insensitive' } } : {}),
        ...(!facts.manage
          ? { OR: [{ status: 'READY' }, { uploaderMembershipId: facts.member.id }] }
          : {}),
      },
      include,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: query.offset,
      take: 21,
    });
    return {
      files: rows.slice(0, 20).map((row) => fileView(row, facts)),
      nextOffset: rows.length > 20 ? query.offset + 20 : null,
      capabilities: { create: true },
      maxFileBytes: parseEnvironment().workspaceFiles.maxBytes,
    };
  });
}
export function getFile(
  database: PrismaClient,
  principal: AuthPrincipal,
  scope: FileScope,
  fileId: string,
) {
  return withFileScope(database, principal, scope, async (tx, facts) => {
    const row = await fileRecord(tx, scope, fileId);
    if (row.status === 'DELETED') throw fileUnavailable();
    return fileView(row, facts);
  });
}
export async function initializeFile(
  database: PrismaClient,
  principal: AuthPrincipal,
  scope: FileScope,
  input: {
    displayName: string;
    sizeBytes: number;
    contentType: string;
    sha256: string;
    requestId: string;
  },
) {
  const row = await withFileScope(database, principal, scope, async (tx, facts) => {
    authorize({ ...facts.policy, action: 'file.create' }, fileUnavailable());
    const limits = parseEnvironment().workspaceFiles;
    if (input.sizeBytes > limits.maxBytes)
      throw new AppError(413, 'FILE_TOO_LARGE', 'File exceeds the configured size limit.');
    const key = `file-quota:${scope.workspaceId}`;
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key},0)) IS NULL AS locked`;
    const requestDigest = createHash('sha256')
      .update(JSON.stringify({ ...input, ...fileScopeWhere(scope) }))
      .digest('hex');
    const prior = await tx.workspaceFile.findUnique({
      where: {
        workspaceId_requestId: { workspaceId: scope.workspaceId, requestId: input.requestId },
      },
      include,
    });
    if (prior) {
      if (prior.uploaderMembershipId !== facts.member.id || prior.requestDigest !== requestDigest)
        throw fileConflict();
      return fileView(prior, facts);
    }
    const [capacity] = await tx.$queryRaw<
      { allowed: boolean }[]
    >`SELECT vaartiva_can_allocate_workspace_file(${scope.workspaceId}::uuid,${input.sizeBytes}::integer,${limits.quotaBytes}::bigint) AS allowed`;
    if (!capacity?.allowed)
      throw new AppError(
        409,
        'STORAGE_QUOTA',
        'Workspace storage reservation or active-file limit reached.',
      );
    const id = randomUUID();
    const created = await tx.workspaceFile.create({
      data: {
        id,
        ...fileScopeWhere(scope),
        uploaderMembershipId: facts.member.id,
        ...input,
        requestDigest,
        objectKey: `workspaces/${scope.workspaceId}/files/${id}/${randomUUID()}`,
        expiresAt: new Date((await fileClock(tx)).getTime() + limits.uploadTtlSeconds * 1000),
      },
      include,
    });
    await audit(tx, principal, scope, facts, created, 'file.upload.initialized');
    return fileView(created, facts);
  });
  fileEvent(scope, row);
  return row;
}
export function beginFileUpload(
  database: PrismaClient,
  principal: AuthPrincipal,
  scope: FileScope,
  fileId: string,
) {
  return withFileScope(database, principal, scope, async (tx, facts) => {
    await lockFile(tx, fileId);
    let row = await fileRecord(tx, scope, fileId);
    requireManage(facts, row);
    const now = await fileClock(tx);
    if (!['PENDING', 'UPLOADING'].includes(row.status) || row.expiresAt <= now)
      throw new AppError(
        409,
        'UPLOAD_UNAVAILABLE',
        'Upload is expired, finalized, or unavailable.',
      );
    if (row.leaseUntil && row.leaseUntil > now)
      throw new AppError(
        409,
        'UPLOAD_BUSY',
        'Another upload is still being processed. Retry shortly.',
      );
    row = await tx.workspaceFile.update({
      where: { id: fileId, revision: row.revision },
      data: {
        status: 'UPLOADING',
        leaseToken: randomUUID(),
        leaseUntil: new Date(now.getTime() + 180000),
        revision: { increment: 1 },
      },
      include,
    });
    return row;
  });
}
export async function uploadFileBytes(
  database: PrismaClient,
  principal: AuthPrincipal,
  scope: FileScope,
  fileId: string,
  storage: FileStorage,
  bytes: Buffer,
  uploadLease?: FileRow,
) {
  const row = uploadLease
    ? await withFileScope(database, principal, scope, async (tx, facts) => {
        await lockFile(tx, fileId);
        const current = await fileRecord(tx, scope, fileId);
        requireManage(facts, current);
        const now = await fileClock(tx);
        if (
          current.status !== 'UPLOADING' ||
          current.leaseToken !== uploadLease.leaseToken ||
          !current.leaseUntil ||
          current.leaseUntil <= now ||
          current.expiresAt <= now
        )
          throw fileConflict();
        return tx.workspaceFile.update({
          where: { id: fileId, revision: current.revision },
          data: { leaseUntil: new Date(now.getTime() + 180000), revision: { increment: 1 } },
          include,
        });
      })
    : await beginFileUpload(database, principal, scope, fileId);
  try {
    await writeFileObject(storage, row, bytes, parseEnvironment().workspaceFiles.maxBytes);
  } catch (error) {
    console.warn(
      JSON.stringify({
        event: 'file.upload.failed',
        fileId,
        reason: error instanceof AppError ? error.code : 'STORAGE_FAILURE',
      }),
    );
    throw error;
  } finally {
    // Deletion cannot claim this key until the bounded storage operation has completed.
    // A crash/revocation leaves a three-minute lease for the maintenance worker to recover.
    await withFileScope(database, principal, scope, async (tx) => {
      const current = await tx.workspaceFile.findFirst({
        where: { id: fileId, leaseToken: row.leaseToken },
      });
      if (current)
        await tx.workspaceFile.update({
          where: { id: fileId, revision: current.revision },
          data: { leaseToken: null, leaseUntil: null, revision: { increment: 1 } },
        });
    }).catch(() => undefined);
  }
  // Revalidate after storage I/O; finalization remains a separate verified authorization boundary.
  await withFileScope(database, principal, scope, async (tx, facts) => {
    const current = await fileRecord(tx, scope, fileId);
    requireManage(facts, current);
    if (current.status !== 'UPLOADING') throw fileConflict();
  });
  return { uploaded: true };
}
export async function finalizeFile(
  database: PrismaClient,
  principal: AuthPrincipal,
  scope: FileScope,
  fileId: string,
  storage: FileStorage,
) {
  const initial = await withFileScope(database, principal, scope, async (tx, facts) => {
    const row = await fileRecord(tx, scope, fileId);
    requireManage(facts, row);
    const now = await fileClock(tx);
    if (row.status === 'READY') return row;
    if (
      row.status !== 'UPLOADING' ||
      row.expiresAt <= now ||
      (row.leaseUntil && row.leaseUntil > now)
    )
      throw new AppError(409, 'UPLOAD_UNAVAILABLE', 'Upload is not available for finalization.');
    return row;
  });
  if (initial.status !== 'READY') {
    try {
      await readVerifiedObject(storage, initial, parseEnvironment().workspaceFiles.maxBytes);
    } catch (error) {
      console.warn(
        JSON.stringify({
          event: 'file.verification.failed',
          fileId,
          reason: error instanceof AppError ? error.code : 'STORAGE_FAILURE',
        }),
      );
      throw error;
    }
  }
  const row = await withFileScope(database, principal, scope, async (tx, facts) => {
    await lockFile(tx, fileId);
    const current = await fileRecord(tx, scope, fileId);
    requireManage(facts, current);
    if (current.status === 'READY') return fileView(current, facts);
    const now = await fileClock(tx);
    if (
      current.status !== 'UPLOADING' ||
      current.expiresAt <= now ||
      (current.leaseUntil && current.leaseUntil > now)
    )
      throw fileConflict();
    const finalized = await tx.workspaceFile.update({
      where: { id: fileId, revision: current.revision },
      data: { status: 'READY', finalizedAt: now, revision: { increment: 1 } },
      include,
    });
    await audit(tx, principal, scope, facts, finalized, 'file.finalized');
    return fileView(finalized, facts);
  });
  fileEvent(scope, row);
  return row;
}
export async function renameFile(
  database: PrismaClient,
  principal: AuthPrincipal,
  scope: FileScope,
  fileId: string,
  displayName: string,
  expectedRevision: number,
) {
  const row = await withFileScope(database, principal, scope, async (tx, facts) => {
    await lockFile(tx, fileId);
    const current = await fileRecord(tx, scope, fileId, true);
    requireManage(facts, current);
    if (current.revision !== expectedRevision) throw fileConflict();
    const updated = await tx.workspaceFile.update({
      where: { id: fileId, revision: expectedRevision },
      data: { displayName, revision: { increment: 1 } },
      include,
    });
    await audit(tx, principal, scope, facts, updated, 'file.renamed');
    return fileView(updated, facts);
  });
  fileEvent(scope, row);
  return row;
}
export async function downloadFile(
  database: PrismaClient,
  principal: AuthPrincipal,
  scope: FileScope,
  fileId: string,
  storage: FileStorage,
) {
  const initial = await withFileScope(database, principal, scope, async (tx) =>
    fileRecord(tx, scope, fileId, true),
  );
  const bytes = await readVerifiedObject(
    storage,
    initial,
    parseEnvironment().workspaceFiles.maxBytes,
  );
  const current = await withFileScope(database, principal, scope, async (tx) =>
    fileRecord(tx, scope, fileId, true),
  );
  return { bytes, displayName: current.displayName };
}
export async function deleteFile(
  database: PrismaClient,
  principal: AuthPrincipal,
  scope: FileScope,
  fileId: string,
  expectedRevision: number,
  storage: FileStorage,
) {
  const prepared = await withFileScope(database, principal, scope, async (tx, facts) => {
    await lockFile(tx, fileId);
    const row = await fileRecord(tx, scope, fileId);
    requireManage(facts, row);
    if (row.status === 'DELETED') return { row: fileView(row, facts), job: null };
    if (row.status !== 'DELETING') {
      if (row.revision !== expectedRevision) throw fileConflict();
      const [held] = await tx.$queryRaw<
        { held: boolean }[]
      >`SELECT vaartiva_workspace_file_held(${fileId}::uuid) AS held`;
      if (held?.held)
        throw new AppError(409, 'RETENTION_HOLD', 'This file is protected by a retention hold.');
      const deleting = await tx.workspaceFile.update({
        where: { id: fileId, revision: expectedRevision },
        data: { status: 'DELETING', revision: { increment: 1 } },
        include,
      });
      await audit(tx, principal, scope, facts, deleting, 'file.deletion.requested');
    }
    const jobs = await tx.$queryRaw<
      { id: string; object_key: string; lease_token: string }[]
    >`SELECT * FROM vaartiva_claim_workspace_file_cleanup(${fileId}::uuid)`;
    return { row: fileView(await fileRecord(tx, scope, fileId), facts), job: jobs[0] ?? null };
  });
  if (!prepared.job) {
    fileEvent(scope, prepared.row);
    return prepared.row;
  }
  let success = false;
  try {
    await deleteFileObject(storage, prepared.job.object_key);
    success = true;
  } catch {
    console.warn(JSON.stringify({ event: 'file.deletion.retry', fileId }));
  }
  await withFileScope(database, principal, scope, async (tx) => {
    await tx.$queryRaw`SELECT vaartiva_finish_workspace_file_cleanup(${fileId}::uuid,${prepared.job!.lease_token}::uuid,${success}::boolean) AS done`;
  });
  const row = await withFileScope(database, principal, scope, async (tx, facts) =>
    fileView(await fileRecord(tx, scope, fileId), facts),
  );
  fileEvent(scope, row);
  return row;
}

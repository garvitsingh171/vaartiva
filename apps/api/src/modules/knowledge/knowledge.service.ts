import { randomUUID } from 'node:crypto';
import { GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { Prisma } from '../../database/generated/prisma/client.js';
import type { PrismaClient } from '../../database/client.js';
import type { AuthPrincipal } from '../../auth/require-auth.js';
import { withAuthorizationContext } from '../../database/authorization-context.js';
import { findActiveWorkspaceMembership } from '../../database/repositories/workspace.repository.js';
import { authorize, evaluatePolicy, type PolicyInput } from '../../authorization/policy.js';
import { AppError } from '../../middleware/app-error.js';
import { parseEnvironment } from '../../config/env.js';
import { recordAccessChange } from '../access/audit.js';
import {
  readVerifiedObject,
  writeFileObject,
  verifyObjectIntegrity,
  type FileStorage,
} from '../file/file.storage.js';
import { digest, processingConfig, type UploadFields } from './knowledge-validation.js';
import type { CitationReference } from '@vaartiva/contracts/knowledge';
import { downloadFile, type FileScope } from '../file/file.service.js';
import { knowledgeUploadFields } from './knowledge-validation.js';

export const knowledgeUnavailable = () =>
  new AppError(404, 'NOT_FOUND', 'Knowledge source unavailable.');
const conflict = () =>
  new AppError(409, 'CONFLICT', 'Knowledge changed or processing is unavailable.');
export type KnowledgeAction =
  | 'knowledge.read'
  | 'knowledge.write'
  | 'knowledge.manage'
  | 'knowledge.publish';
export async function knowledgeFacts(
  tx: Prisma.TransactionClient,
  principal: AuthPrincipal,
  workspaceId: string,
  scopeId: string,
  action: KnowledgeAction,
) {
  const member = await findActiveWorkspaceMembership(tx, principal.userId, workspaceId);
  const scope = await tx.knowledgeScope.findFirst({
    where: { id: scopeId, workspaceId },
    include: { owner: { select: { removedAt: true } } },
  });
  if (!scope || !member) throw knowledgeUnavailable();
  const roles = scope.meetingId
    ? await tx.$queryRaw<
        { role: 'HOST' | 'CO_HOST' | 'PARTICIPANT' | null }[]
      >`SELECT vaartiva_meeting_role(${scope.meetingId}::uuid) AS role`
    : [];
  const grant = await tx.knowledgeAccessGrant.findUnique({
    where: { scopeId_membershipId: { scopeId, membershipId: member.id } },
  });
  const policy: Extract<PolicyInput, { action: KnowledgeAction }> = {
    action,
    principal,
    workspaceId,
    visibility: scope.visibility,
    ownerMembershipId: scope.ownerMembershipId,
    ownerActive: scope.owner.removedAt === null,
    membership: { ...member, active: true },
    meetingId: scope.meetingId,
    meetingRole: roles[0]?.role ?? null,
    grant: grant?.permission === 'WRITE' ? 'WRITE' : grant?.permission === 'READ' ? 'READ' : null,
  };
  authorize(policy, knowledgeUnavailable());
  return { scope, member, policy };
}
/** Prisma raw-query and adapter errors use several documented wrapper shapes.
 * Inspect only finite SQLSTATE fields; never return database messages to clients. */
export function knowledgeDatabaseCode(error: unknown): string | null {
  const pending: unknown[] = [error];
  for (let i = 0; i < pending.length && i < 12; i++) {
    const value = pending[i];
    if (typeof value !== 'object' || value === null) continue;
    for (const key of ['code', 'originalCode', 'sqlState'] as const) {
      if (key in value) {
        const code = Reflect.get(value, key);
        if (typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code) && !code.startsWith('P'))
          return code;
      }
    }
    for (const key of ['meta', 'cause', 'driverAdapterError'] as const)
      if (key in value) pending.push(Reflect.get(value, key));
  }
  return null;
}
export function withKnowledge<T>(
  database: PrismaClient,
  principal: AuthPrincipal,
  workspaceId: string,
  operation: (tx: Prisma.TransactionClient) => Promise<T>,
) {
  return withAuthorizationContext(
    database,
    { kind: 'registered', principal, workspaceId },
    operation,
  ).catch((error: unknown) => {
    const code = knowledgeDatabaseCode(error);
    if (code === '42501') throw knowledgeUnavailable();
    if (['55000', '23505', '40001', '40P01'].includes(String(code))) throw conflict();
    throw error;
  });
}
export async function knowledgeAudit(
  tx: Prisma.TransactionClient,
  principal: AuthPrincipal,
  workspaceId: string,
  targetId: string,
  action: string,
  resultingValue?: string,
) {
  await recordAccessChange(tx, {
    workspaceId,
    actorUserId: principal.userId,
    targetId,
    targetType: 'knowledge',
    action,
    ...(resultingValue ? { resultingValue } : {}),
  });
}
const scopeView = (s: {
  name?: string | null;
  id: string;
  visibility: string;
  meetingId: string | null;
  sensitivity: string;
}) => ({
  id: s.id,
  name: s.name,
  visibility: s.visibility,
  meetingId: s.meetingId,
  sensitivity: s.sensitivity,
});
export function listKnowledgeScopes(db: PrismaClient, p: AuthPrincipal, w: string, offset: number) {
  return withKnowledge(db, p, w, async (tx) => {
    const member = await findActiveWorkspaceMembership(tx, p.userId, w);
    if (!member) throw knowledgeUnavailable();
    const rows = await tx.knowledgeScope.findMany({
      where: { workspaceId: w },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      skip: offset,
      take: 21,
    });
    const permissions = await tx.$queryRaw<
      { id: string; canWrite: boolean; canManage: boolean }[]
    >`SELECT id,vaartiva_knowledge_access(id,'write') AS "canWrite",vaartiva_knowledge_access(id,'manage') AS "canManage" FROM knowledge_scopes WHERE workspace_id=${w}::uuid ORDER BY created_at DESC,id LIMIT 20 OFFSET ${offset}`;
    return {
      maxBytes: parseEnvironment().knowledge.maxBytes,
      scopes: rows.slice(0, 20).map((s) => ({
        ...scopeView(s),
        permissions: {
          canWrite: permissions.find((r) => r.id === s.id)?.canWrite ?? false,
          canManage: permissions.find((r) => r.id === s.id)?.canManage ?? false,
        },
      })),
      nextOffset: rows.length > 20 ? offset + 20 : null,
    };
  });
}
export function createKnowledgeScope(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  visibility: 'PRIVATE' | 'ORGANIZATION' | 'MEETING',
  meetingId: string | null,
  name: string | null = null,
) {
  return withKnowledge(db, p, w, async (tx) => {
    const member = await findActiveWorkspaceMembership(tx, p.userId, w);
    if (!member) throw knowledgeUnavailable();
    const lock = `file-quota:${w}`;
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lock},0)) IS NULL AS locked`;
    if (
      (await tx.knowledgeScope.count({
        where: { workspaceId: w, ownerMembershipId: member.id },
      })) >= 100
    )
      throw new AppError(409, 'STORAGE_QUOTA', 'Knowledge scope limit reached.');
    const roles = meetingId
      ? await tx.$queryRaw<
          { role: string | null }[]
        >`SELECT vaartiva_meeting_role(${meetingId}::uuid) AS role`
      : [];
    const workspace = await tx.workspace.findUnique({
      where: { id: w },
      select: { type: true, closedAt: true },
    });
    if (
      !workspace ||
      workspace.closedAt ||
      (visibility === 'MEETING' && !['HOST', 'CO_HOST'].includes(roles[0]?.role ?? '')) ||
      (visibility === 'ORGANIZATION' &&
        (workspace.type !== 'ORGANIZATION' || !['OWNER', 'ADMIN'].includes(member.role)))
    )
      throw knowledgeUnavailable();
    const scope = await tx.knowledgeScope.create({
      data: { workspaceId: w, ownerMembershipId: member.id, visibility, meetingId, name },
    });
    await knowledgeAudit(tx, p, w, scope.id, 'knowledge.scope.created', visibility);
    return { ...scopeView(scope), permissions: { canWrite: true, canManage: true } };
  });
}
export function knowledgeGrants(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  s: string,
  offset: number,
) {
  return withKnowledge(db, p, w, async (tx) => {
    await knowledgeFacts(tx, p, w, s, 'knowledge.manage');
    const rows = await tx.knowledgeAccessGrant.findMany({
      where: { scopeId: s },
      orderBy: { membershipId: 'asc' },
      skip: offset,
      take: 21,
      select: { membershipId: true, permission: true, createdAt: true },
    });
    return { grants: rows.slice(0, 20), nextOffset: rows.length > 20 ? offset + 20 : null };
  });
}
export function setKnowledgeGrant(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  s: string,
  membershipId: string,
  permission: 'READ' | 'WRITE' | null,
) {
  return withKnowledge(db, p, w, async (tx) => {
    const facts = await knowledgeFacts(tx, p, w, s, 'knowledge.manage');
    if (facts.scope.visibility !== 'PRIVATE' || facts.scope.ownerMembershipId === membershipId)
      throw new AppError(400, 'BAD_REQUEST', 'Only private scopes support delegated grants.');
    const target = await tx.workspaceMember.findFirst({
      where: {
        id: membershipId,
        workspaceId: w,
        removedAt: null,
        user: { lifecycleState: 'ACTIVE' },
      },
      select: { id: true },
    });
    if (permission && !target) throw knowledgeUnavailable();
    if (permission)
      await tx.knowledgeAccessGrant.upsert({
        where: { scopeId_membershipId: { scopeId: s, membershipId } },
        create: { scopeId: s, workspaceId: w, membershipId, permission },
        update: { permission },
      });
    else await tx.knowledgeAccessGrant.deleteMany({ where: { scopeId: s, membershipId } });
    await knowledgeAudit(
      tx,
      p,
      w,
      s,
      permission ? 'knowledge.access.granted' : 'knowledge.access.revoked',
      `${membershipId}:${permission ?? 'NONE'}`,
    );
    return { membershipId, permission };
  });
}
const documentView = (d: {
  id: string;
  scopeId: string;
  title: string;
  activeVersionId: string | null;
  createdAt: Date;
  updatedAt: Date;
}) => ({
  id: d.id,
  scopeId: d.scopeId,
  title: d.title,
  activeVersionId: d.activeVersionId,
  createdAt: d.createdAt.toISOString(),
  updatedAt: d.updatedAt.toISOString(),
});
const versionView = (v: {
  id: string;
  number: number;
  status: string;
  scanStatus: string;
  displayName: string;
  contentType: string;
  sizeBytes: number;
  publishedRunId: string | null;
  createdAt: Date;
  expiresAt: Date;
}) => ({
  id: v.id,
  number: v.number,
  status: v.status,
  scanStatus: v.scanStatus,
  displayName: v.displayName,
  contentType: v.contentType,
  sizeBytes: v.sizeBytes,
  publishedRunId: v.publishedRunId,
  createdAt: v.createdAt.toISOString(),
  expiresAt: v.expiresAt.toISOString(),
});
export async function knowledgeDocument(
  tx: Prisma.TransactionClient,
  p: AuthPrincipal,
  w: string,
  d: string,
  action: KnowledgeAction,
) {
  const document = await tx.knowledgeDocument.findFirst({
    where: { id: d, deletedAt: null, scope: { workspaceId: w } },
  });
  if (!document) throw knowledgeUnavailable();
  await knowledgeFacts(tx, p, w, document.scopeId, action);
  return document;
}
export function listKnowledgeDocuments(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  s: string,
  offset: number,
) {
  return withKnowledge(db, p, w, async (tx) => {
    await knowledgeFacts(tx, p, w, s, 'knowledge.read');
    const rows = await tx.knowledgeDocument.findMany({
      where: { scopeId: s, deletedAt: null },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: offset,
      take: 21,
    });
    return {
      documents: rows.slice(0, 20).map(documentView),
      nextOffset: rows.length > 20 ? offset + 20 : null,
    };
  });
}
export function createKnowledgeDocument(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  s: string,
  title: string,
) {
  return withKnowledge(db, p, w, (tx) => createKnowledgeDocumentInTransaction(tx, p, w, s, title));
}
export async function createKnowledgeDocumentInTransaction(
  tx: Prisma.TransactionClient,
  p: AuthPrincipal,
  w: string,
  s: string,
  title: string,
) {
  await knowledgeFacts(tx, p, w, s, 'knowledge.write');
  const key = `knowledge-quota:${w}`;
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key},0)) IS NULL AS locked`;
  if ((await tx.knowledgeDocument.count({ where: { scopeId: s, deletedAt: null } })) >= 1000)
    throw new AppError(409, 'STORAGE_QUOTA', 'Knowledge document limit reached.');
  const row = await tx.knowledgeDocument.create({ data: { scopeId: s, title } });
  await knowledgeAudit(tx, p, w, row.id, 'knowledge.document.created');
  return documentView(row);
}

export function getKnowledgeDocument(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  d: string,
  offset: number,
) {
  return withKnowledge(db, p, w, async (tx) => {
    const row = await knowledgeDocument(tx, p, w, d, 'knowledge.read');
    const facts = await knowledgeFacts(tx, p, w, row.scopeId, 'knowledge.read');
    const [capabilities] = await tx.$queryRaw<
      { canWrite: boolean }[]
    >`SELECT vaartiva_knowledge_document_access(${d}::uuid,'write') AS "canWrite"`;
    const versions = await tx.knowledgeDocumentVersion.findMany({
      where: { documentId: d },
      orderBy: { number: 'desc' },
      include: {
        runs: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { status: true, attempts: true, failureCode: true },
        },
      },
      skip: offset,
      take: 21,
    });
    return {
      ...documentView(row),
      visibility: facts.scope.visibility,
      permissions: {
        canWrite:
          Boolean(capabilities?.canWrite) &&
          evaluatePolicy({ ...facts.policy, action: 'knowledge.write' }).allowed,
        canManage: evaluatePolicy({ ...facts.policy, action: 'knowledge.manage' }).allowed,
      },
      destination: facts.scope.name,
      versions: versions.slice(0, 20).map((v) => ({
        ...versionView(v),
        uploadedByYou: v.uploaderUserId === p.userId,
        processing: v.runs[0] ?? null,
      })),
      nextOffset: versions.length > 20 ? offset + 20 : null,
    };
  });
}
export async function knowledgeVersion(
  tx: Prisma.TransactionClient,
  p: AuthPrincipal,
  w: string,
  d: string,
  v: string,
  action: KnowledgeAction = 'knowledge.read',
) {
  const doc = await knowledgeDocument(tx, p, w, d, action);
  const version = await tx.knowledgeDocumentVersion.findFirst({
    where: { id: v, documentId: doc.id, cleanedAt: null },
  });
  if (!version) throw knowledgeUnavailable();
  return version;
}
export async function initiateKnowledgeUpload(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  destination: string | { scopeId: string; title: string },
  input: UploadFields,
  storage: FileStorage,
) {
  // One transaction for a first document and version. A lost ticket response
  // reuses the same scoped reservation instead of allocating a second document.
  const row = await withKnowledge(db, p, w, async (tx) => {
    let d: string;
    if (typeof destination === 'string') d = destination;
    else {
      const lock = 'knowledge-ticket:' + p.userId + ':' + input.requestId;
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lock},0)) IS NULL AS locked`;
      const prior = await tx.knowledgeDocumentVersion.findFirst({
        where: { uploaderUserId: p.userId, requestId: input.requestId },
        select: { document: { select: { id: true, scopeId: true, title: true } } },
      });
      if (
        prior &&
        (prior.document.scopeId !== destination.scopeId ||
          prior.document.title !== destination.title)
      )
        throw conflict();
      d =
        prior?.document.id ??
        (
          await createKnowledgeDocumentInTransaction(
            tx,
            p,
            w,
            destination.scopeId,
            destination.title,
          )
        ).id;
    }
    await knowledgeDocument(tx, p, w, d, 'knowledge.write');
    await tx.$queryRaw`SELECT id FROM knowledge_documents WHERE id=${d}::uuid FOR UPDATE`;
    const doc = await knowledgeDocument(tx, p, w, d, 'knowledge.write');
    const requestDigest = digest(JSON.stringify(input));
    const prior = await tx.knowledgeDocumentVersion.findUnique({
      where: { documentId_requestId: { documentId: d, requestId: input.requestId } },
    });
    if (prior) {
      if (
        prior.uploaderUserId !== p.userId ||
        prior.requestDigest !== requestDigest ||
        prior.status !== 'UPLOAD_PENDING' ||
        prior.expiresAt <= new Date()
      )
        throw conflict();
      return prior;
    }
    if (doc.nextNumber > 100)
      throw new AppError(409, 'STORAGE_QUOTA', 'Document version limit reached.');
    const quotaLock = `file-quota:${w}`;
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${quotaLock},0)) IS NULL AS locked`;
    const [capacity] = await tx.$queryRaw<
      { allowed: boolean }[]
    >`SELECT vaartiva_can_allocate_knowledge(${w}::uuid,${input.sizeBytes}::integer,${parseEnvironment().workspaceFiles.quotaBytes}::bigint) AS allowed`;
    if (!capacity?.allowed)
      throw new AppError(409, 'STORAGE_QUOTA', 'Workspace storage reservation limit reached.');
    const versionId = randomUUID();
    const [clock] = await tx.$queryRaw<{ now: Date }[]>`SELECT clock_timestamp() AS now`;
    const version = await tx.knowledgeDocumentVersion.create({
      data: {
        ...input,
        id: versionId,
        documentId: d,
        number: doc.nextNumber,
        uploaderUserId: p.userId,
        requestDigest,
        stagingKey: `knowledge/staging/${versionId}`,
        objectKey: `knowledge/verified/${versionId}`,
        expiresAt: new Date(
          clock!.now.getTime() + parseEnvironment().knowledge.uploadTtlSeconds * 1000,
        ),
      },
    });
    await knowledgeAudit(tx, p, w, version.id, 'knowledge.upload.initiated');
    return version;
  });
  const ttl = Math.min(
    parseEnvironment().knowledge.uploadTtlSeconds,
    Math.floor((row.expiresAt.getTime() - Date.now()) / 1000),
  );
  if (ttl < 1) throw conflict();
  const uploadUrl = await getSignedUrl(
    storage.signingClient ?? storage.client,
    new PutObjectCommand({
      Bucket: storage.bucket,
      Key: row.stagingKey,
      ContentType: row.contentType,
      ContentLength: row.sizeBytes,
      Metadata: { sha256: row.sha256 },
    }),
    { expiresIn: ttl, signableHeaders: new Set(['content-type', 'content-length']) },
  );
  return {
    documentId: row.documentId,
    version: versionView(row),
    upload: {
      method: 'PUT',
      url: uploadUrl,
      headers: { 'Content-Type': row.contentType, 'Content-Length': String(row.sizeBytes) },
      expiresAt: row.expiresAt.toISOString(),
    },
  };
}
export async function completeKnowledgeUpload(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  d: string,
  v: string,
  storage: FileStorage,
) {
  const initial = await withKnowledge(db, p, w, async (tx) => {
    const row = await knowledgeVersion(tx, p, w, d, v, 'knowledge.write');
    if (row.uploaderUserId !== p.userId) throw knowledgeUnavailable();
    if (row.status !== 'UPLOAD_PENDING') {
      if (['QUARANTINED', 'READY', 'FAILED'].includes(row.status)) return row;
      throw conflict();
    }
    if (row.expiresAt <= new Date()) throw conflict();
    return row;
  });
  if (initial.status === 'UPLOAD_PENDING') {
    const max = parseEnvironment().knowledge.maxBytes;
    const bytes = await readVerifiedObject(
      storage,
      { ...initial, objectKey: initial.stagingKey },
      max,
      verifyObjectIntegrity,
    );
    // The upload capability can mutate staging until expiry. Only this snapshot is processed or served.
    await writeFileObject(storage, initial, bytes, max, verifyObjectIntegrity);
  }
  return withKnowledge(db, p, w, async (tx) => {
    await knowledgeVersion(tx, p, w, d, v, 'knowledge.write');
    const { config, configHash } = processingConfig();
    const [run] = await tx.$queryRaw<
      { id: string }[]
    >`SELECT vaartiva_complete_knowledge_upload(${v}::uuid,${JSON.stringify(config)}::jsonb,${configHash}) AS id`;
    await knowledgeAudit(tx, p, w, v, 'knowledge.upload.completed');
    const version = await tx.knowledgeDocumentVersion.findUniqueOrThrow({ where: { id: v } });
    return { version: versionView(version), runId: run!.id };
  });
}
/** Explicit promotion of an existing attachment; its current ACL is checked before and after I/O. */
export async function ingestWorkspaceFile(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  d: string,
  scope: FileScope,
  fileId: string,
  requestId: string,
  storage: FileStorage,
) {
  const source = await withKnowledge(db, p, w, async (tx) => {
    await knowledgeDocument(tx, p, w, d, 'knowledge.write');
    const file = await tx.workspaceFile.findFirst({
      where: {
        id: fileId,
        workspaceId: w,
        status: 'READY',
        meetingId: scope.meetingId ?? null,
        occurrenceId: scope.occurrenceId ?? null,
      },
    });
    if (!file) throw knowledgeUnavailable();
    return file;
  });
  const fields = knowledgeUploadFields({
    displayName: source.displayName,
    contentType: source.contentType,
    sizeBytes: source.sizeBytes,
    sha256: source.sha256,
    requestId,
  });
  const { bytes } = await downloadFile(db, p, scope, fileId, storage);
  const initiated = await initiateKnowledgeUpload(db, p, w, d, fields, storage);
  const version = await withKnowledge(db, p, w, (tx) =>
    knowledgeVersion(tx, p, w, d, initiated.version.id, 'knowledge.write'),
  );
  await writeFileObject(
    storage,
    { ...version, objectKey: version.stagingKey },
    bytes,
    parseEnvironment().knowledge.maxBytes,
    verifyObjectIntegrity,
  );
  return completeKnowledgeUpload(db, p, w, d, version.id, storage);
}
export function knowledgeStatus(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  d: string,
  v: string,
) {
  return withKnowledge(db, p, w, async (tx) => {
    const version = await knowledgeVersion(tx, p, w, d, v);
    const runs = await tx.knowledgeIngestionRun.findMany({
      where: { versionId: v },
      orderBy: { createdAt: 'desc' },
      take: 20,
      select: {
        id: true,
        status: true,
        attempts: true,
        failureCode: true,
        createdAt: true,
        completedAt: true,
      },
    });
    return { version: versionView(version), runs };
  });
}
export function downloadKnowledge(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  d: string,
  v: string,
  storage: FileStorage,
) {
  return withKnowledge(db, p, w, async (tx) => {
    const row = await knowledgeVersion(tx, p, w, d, v);
    if (row.status !== 'READY' || row.scanStatus !== 'CLEAN' || !row.publishedRunId)
      throw knowledgeUnavailable();
    const ttl = parseEnvironment().knowledge.downloadTtlSeconds;
    const url = await getSignedUrl(
      storage.signingClient ?? storage.client,
      new GetObjectCommand({
        Bucket: storage.bucket,
        Key: row.objectKey,
        ResponseContentType: 'application/octet-stream',
        ResponseContentDisposition: 'attachment',
      }),
      { expiresIn: ttl },
    );
    await knowledgeAudit(tx, p, w, v, 'knowledge.download.authorized');
    return { url, expiresInSeconds: ttl, displayName: row.displayName };
  });
}
export function extractedKnowledge(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  d: string,
  v: string,
  offset: number,
) {
  return withKnowledge(db, p, w, async (tx) => {
    const row = await knowledgeVersion(tx, p, w, d, v);
    if (row.status !== 'READY' || row.scanStatus !== 'CLEAN' || !row.publishedRunId)
      throw knowledgeUnavailable();
    const run = await tx.knowledgeIngestionRun.findUnique({
      where: { id: row.publishedRunId },
      select: { id: true, status: true, blocks: true, configHash: true },
    });
    if (!run || run.status !== 'READY' || !Array.isArray(run.blocks)) throw knowledgeUnavailable();
    return {
      runId: run.id,
      coordinateSystem: 'unicode-code-points',
      blocks: run.blocks.slice(offset, offset + 20),
      nextOffset: run.blocks.length > offset + 20 ? offset + 20 : null,
    };
  });
}
export function resolveKnowledgeCitation(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  d: string,
  c: CitationReference,
) {
  return withKnowledge(db, p, w, async (tx) => {
    const row = await knowledgeVersion(tx, p, w, d, c.versionId);
    if (row.status !== 'READY' || row.scanStatus !== 'CLEAN') throw knowledgeUnavailable();
    const run = await tx.knowledgeIngestionRun.findFirst({
      where: { id: c.runId, versionId: c.versionId, status: 'READY' },
      select: { blocks: true },
    });
    const block = Array.isArray(run?.blocks) ? run.blocks[c.block] : null;
    if (
      !block ||
      typeof block !== 'object' ||
      Array.isArray(block) ||
      typeof block.text !== 'string'
    )
      throw knowledgeUnavailable();
    const chars = Array.from(block.text);
    if (c.start < 0 || c.end <= c.start || c.end > chars.length || c.end - c.start > 10000)
      throw knowledgeUnavailable();
    return {
      citation: c,
      coordinateSystem: 'unicode-code-points',
      displayName: row.displayName,
      text: chars.slice(c.start, c.end).join(''),
      page: block.page,
      section: block.section,
    };
  });
}
export function retryKnowledge(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  d: string,
  v: string,
) {
  return withKnowledge(db, p, w, async (tx) => {
    await knowledgeVersion(tx, p, w, d, v, 'knowledge.manage');
    const { config, configHash } = processingConfig();
    const [run] = await tx.$queryRaw<
      { id: string }[]
    >`SELECT vaartiva_retry_knowledge(${v}::uuid,${JSON.stringify(config)}::jsonb,${configHash}) AS id`;
    await knowledgeAudit(tx, p, w, v, 'knowledge.processing.retried');
    return { runId: run!.id };
  });
}
export function deleteKnowledge(db: PrismaClient, p: AuthPrincipal, w: string, d: string) {
  return withKnowledge(db, p, w, async (tx) => {
    const [result] = await tx.$queryRaw<
      { id: string | null }[]
    >`SELECT vaartiva_request_knowledge_deletion(${d}::uuid) AS id`;
    if (!result?.id)
      throw new AppError(409, 'RETENTION_HOLD', 'This source is protected by a retention hold.');
    const receipt = await tx.knowledgeDeletionOperation.findFirst({
      where: { id: result.id, workspaceId: w },
      select: { id: true },
    });
    if (!receipt) throw knowledgeUnavailable();
    await knowledgeAudit(tx, p, w, d, 'knowledge.document.deleted');
    return { status: 'DELETING', operationId: result.id };
  });
}

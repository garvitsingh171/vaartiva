import { randomUUID, createHash } from 'node:crypto';
import type { Json } from '@vaartiva/contracts/connectors';
import type { PrismaClient } from '../../database/client.js';
import type { AuthPrincipal } from '../../auth/require-auth.js';
import type { ProviderRuntime } from './provider-runtime.js';
import type { ProductivitySecret } from './productivity-contracts.js';
import { DriveAdapter } from './drive.js';
import { providerCredential } from './provider-connections.js';
import { withIntegration, conflict } from './integration-context.js';
import {
  knowledgeFacts,
  createKnowledgeDocumentInTransaction,
  initiateKnowledgeUpload,
  completeKnowledgeUpload,
  withKnowledge,
  knowledgeVersion,
} from '../knowledge/knowledge.service.js';
import { knowledgeUploadFields } from '../knowledge/knowledge-validation.js';
import { writeFileObject, verifyObjectIntegrity, type FileStorage } from '../file/file.storage.js';
import { getObjectStorageClient } from '../../integrations/object-storage/client.js';
import { parseEnvironment } from '../../config/env.js';
import { ActionFailure } from './execution-policy.js';
export function importStorage(): FileStorage {
  const config = parseEnvironment().objectStorage;
  if (!config) throw new ActionFailure('PERMANENT');
  return { client: getObjectStorageClient(), bucket: config.bucket };
}
export async function importDriveSnapshot(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  connectionId: string,
  input: Record<string, Json>,
  runtime: ProviderRuntime,
  signal: AbortSignal,
  storage: FileStorage = importStorage(),
) {
  if (runtime.transport.mode !== 'mock') throw new ActionFailure('AUTHORIZATION'); // Live retention/permission-revocation policy has not been approved.
  const { connection, secret } = await providerCredential(db, p, w, connectionId, runtime),
    adapter = runtime.productivity!['google-drive'] as DriveAdapter;
  const file = await adapter.target(
    secret as unknown as ProductivitySecret,
    String(input.fileId),
    signal,
  );
  if (
    file.revision !== input.revision ||
    file.name !== input.name ||
    file.mimeType !== input.mimeType
  )
    throw new ActionFailure('AUTHORIZATION');
  return importPrivateSnapshot(
    db,
    p,
    w,
    connectionId,
    {
      id: file.id,
      name: file.name,
      mimeType: String(file.mimeType),
      revision: String(file.revision),
    },
    String(input.scopeId),
    connection.authorizationRevision,
    runtime,
    signal,
    () => adapter.download(secret as unknown as ProductivitySecret, file, signal),
    storage,
  );
}
export interface ImportProvenance {
  providerId: 'google-meet';
  externalMeetingId: string;
  externalOccurrenceId: string;
  artifactKind: 'transcript';
  policyReference: string;
}
export async function importPrivateSnapshot(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  connectionId: string,
  file: { id: string; name: string; mimeType: string; revision: string },
  scopeId: string,
  expectedRevision: number,
  runtime: ProviderRuntime,
  signal: AbortSignal,
  acquire: () => Promise<{ bytes: Buffer; contentType: string; displayName: string }>,
  storage: FileStorage = importStorage(),
  provenance?: ImportProvenance,
) {
  if (runtime.transport.mode !== 'mock') throw new ActionFailure('AUTHORIZATION');
  const { connection } = await providerCredential(db, p, w, connectionId, runtime);
  if (connection.authorizationRevision !== expectedRevision)
    throw new ActionFailure('AUTHORIZATION');
  const input = { scopeId };
  const source = await withIntegration(db, p, w, 'connector.propose', async (tx) => {
    const c = await tx.integrationConnection.findUnique({ where: { id: connectionId } });
    if (!c || c.status !== 'CONNECTED' || c.authorizationRevision !== expectedRevision)
      throw conflict();
    const facts = await knowledgeFacts(tx, p, w, String(input.scopeId), 'knowledge.write');
    if (facts.scope.visibility !== 'PRIVATE' || facts.scope.ownerMembershipId !== facts.member.id)
      throw conflict();
    const existing = await tx.connectorDocumentImport.findUnique({
      where: {
        connectionId_externalId_sourceRevision_scopeId: {
          connectionId,
          externalId: file.id,
          sourceRevision: String(file.revision),
          scopeId: facts.scope.id,
        },
      },
    });
    if (existing) return existing;
    const document = await createKnowledgeDocumentInTransaction(
      tx,
      p,
      w,
      facts.scope.id,
      file.name,
    );
    return tx.connectorDocumentImport.create({
      data: {
        id: randomUUID(),
        workspaceId: w,
        ownerId: p.userId,
        connectionId,
        authorizationRevision: connection.authorizationRevision,
        scopeId: facts.scope.id,
        externalId: file.id,
        sourceRevision: String(file.revision),
        documentId: document.id,
        displayName: file.name,
        mimeType: String(file.mimeType),
        ...provenance,
      },
    });
  });
  const prior = await withKnowledge(db, p, w, (tx) =>
    tx.knowledgeDocumentVersion.findUnique({
      where: { documentId_requestId: { documentId: source.documentId, requestId: source.id } },
    }),
  );
  if (prior && prior.status !== 'UPLOAD_PENDING')
    return {
      resourceId: source.documentId,
      url: null,
      summary: `Private snapshot imported; knowledge processing status: ${prior.status}. Indexing is separately gated.`,
      simulation: true,
    };
  const downloaded = await acquire();
  const currentCredential = await providerCredential(db, p, w, connectionId, runtime);
  if (currentCredential.connection.authorizationRevision !== expectedRevision)
    throw new ActionFailure('AUTHORIZATION');
  const fields = knowledgeUploadFields({
    displayName: downloaded.displayName,
    contentType: downloaded.contentType,
    sizeBytes: downloaded.bytes.length,
    sha256: createHash('sha256').update(downloaded.bytes).digest('hex'),
    requestId: source.id,
  });
  const initiated = await initiateKnowledgeUpload(db, p, w, source.documentId, fields, storage);
  const version = await withKnowledge(db, p, w, (tx) =>
    knowledgeVersion(tx, p, w, source.documentId, initiated.version.id, 'knowledge.write'),
  );
  await writeFileObject(
    storage,
    { ...version, objectKey: version.stagingKey },
    downloaded.bytes,
    20971520,
    verifyObjectIntegrity,
  );
  const done = await completeKnowledgeUpload(db, p, w, source.documentId, version.id, storage);
  return {
    resourceId: source.documentId,
    url: null,
    summary: `Private snapshot uploaded; ${done.version.status}. Scanning, extraction and indexing are not yet confirmed.`,
    simulation: true,
  };
}

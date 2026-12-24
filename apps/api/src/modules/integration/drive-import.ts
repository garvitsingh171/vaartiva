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
  const source = await withIntegration(db, p, w, 'connector.propose', async (tx) => {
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
      summary: `Drive snapshot imported; knowledge processing status: ${prior.status}. Indexing is separately gated.`,
      simulation: true,
    };
  const downloaded = await adapter.download(secret as unknown as ProductivitySecret, file, signal);
  await providerCredential(db, p, w, connectionId, runtime);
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
    summary: `Drive snapshot uploaded privately; ${done.version.status}. Scanning, extraction and indexing are not yet confirmed.`,
    simulation: true,
  };
}

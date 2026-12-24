import { createHash } from 'node:crypto';
import type { AuthPrincipal } from '../../auth/require-auth.js';
import type { PrismaClient } from '../../database/client.js';
import type { ProposalEnvelope, Json } from '@vaartiva/contracts/connectors';
import type { FileStorage } from '../file/file.storage.js';
import { AppError } from '../../middleware/app-error.js';
import { providerCredential } from './provider-connections.js';
import type { ProviderRuntime } from './provider-runtime.js';
import type { ProductivitySecret } from './productivity-contracts.js';
import { connectorRegistry } from './reference.js';
import { withIntegration, conflict } from './integration-context.js';
import { knowledgeFacts } from '../knowledge/knowledge.service.js';
import { createSourceProposal } from './proposal.service.js';
import { validateProductivitySource } from './productivity-sources.js';
import { importPrivateSnapshot } from './drive-import.js';
import { ActionFailure } from './execution-policy.js';
import type { ActionHandler } from './execution.service.js';
export const syntheticExternalPolicy = 'synthetic-external-import-v1';
const digest = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
export function externalMeetingConfiguration() {
  if (process.env.EXTERNAL_MEETINGS_ENABLED !== 'true' || process.env.NODE_ENV === 'production')
    throw new AppError(503, 'PROCESSING_DISABLED', 'External meeting adapters are disabled.');
}
async function credential(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  id: string,
  runtime: ProviderRuntime,
) {
  externalMeetingConfiguration();
  connectorRegistry().resolve('google-meet', '1.0.0');
  const c = await providerCredential(db, p, w, id, runtime);
  if (c.connection.connectorId !== 'google-meet' || !runtime.meet) throw conflict();
  return { ...c, secret: c.secret as unknown as ProductivitySecret, adapter: runtime.meet };
}
export async function externalMeetingDiscovery(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  id: string,
  spaceId: string,
  occurrenceId: string | undefined,
  pageToken: string | undefined,
  runtime: ProviderRuntime,
) {
  const c = await credential(db, p, w, id, runtime),
    signal = AbortSignal.timeout(15000);
  let result;
  if (occurrenceId) {
    const space = await c.adapter.space(c.secret, spaceId, signal);
    await c.adapter.occurrence(c.secret, id, occurrenceId, space.id, signal);
    result = await c.adapter.artifacts(c.secret, id, occurrenceId, pageToken, signal);
  } else result = await c.adapter.completed(c.secret, id, spaceId, pageToken, signal);
  const fresh = await credential(db, p, w, id, runtime);
  if (fresh.connection.authorizationRevision !== c.connection.authorizationRevision)
    throw conflict();
  return { ...result, simulation: runtime.transport.mode === 'mock', untrusted: true as const };
}
export async function proposeExternalImport(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  input: {
    connectionId: string;
    requestId: string;
    spaceId: string;
    occurrenceId: string;
    artifactId: string;
    scopeId: string;
  },
  runtime: ProviderRuntime,
) {
  const c = await credential(db, p, w, input.connectionId, runtime);
  if (
    runtime.transport.mode !== 'mock' ||
    process.env.EXTERNAL_MEET_SYNTHETIC_IMPORTS_ENABLED !== 'true'
  )
    throw new AppError(
      409,
      'EXTERNAL_CONSENT_POLICY_REQUIRED',
      'Real external artifact consent, processing purpose and retention mapping are not approved. Synthetic import must be explicitly enabled.',
    );
  await withIntegration(db, p, w, 'connector.propose', async (tx) => {
    const facts = await knowledgeFacts(tx, p, w, input.scopeId, 'knowledge.write');
    if (facts.scope.visibility !== 'PRIVATE' || facts.scope.ownerMembershipId !== facts.member.id)
      throw conflict();
  });
  const signal = AbortSignal.timeout(15000),
    space = await c.adapter.space(c.secret, input.spaceId, signal);
  await c.adapter.occurrence(c.secret, c.connection.id, input.occurrenceId, space.id, signal);
  const artifact = await c.adapter.artifact(c.secret, c.connection.id, input.artifactId, signal);
  if (artifact.occurrenceId !== input.occurrenceId) throw conflict();
  const bytes = await c.adapter.transcript(c.secret, artifact, signal),
    revision = digest(bytes);
  const payload = {
    spaceId: space.id,
    occurrenceId: artifact.occurrenceId,
    artifactId: artifact.id,
    revision,
    name: 'Synthetic Meet transcript.txt',
    body: bytes.toString('utf8'),
    scopeId: input.scopeId,
    policyReference: syntheticExternalPolicy,
    operationId: input.requestId,
  };
  return createSourceProposal(db, p, w, {
    connectionId: input.connectionId,
    requestId: input.requestId,
    capabilityId: 'artifacts.import',
    source: {
      kind: 'external-artifact',
      id: artifact.id,
      revision,
      spaceId: space.id,
      occurrenceId: artifact.occurrenceId,
      scopeId: input.scopeId,
      policyReference: syntheticExternalPolicy,
    },
    payload,
  });
}
export function externalImportHandler(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  runtime: ProviderRuntime,
  e: ProposalEnvelope,
  storage?: FileStorage,
): ActionHandler {
  const payload = e.payload as Record<string, Json>;
  const acquire = async (signal: AbortSignal) => {
    if (
      e.connectorId !== 'google-meet' ||
      e.capabilityId !== 'artifacts.import' ||
      runtime.transport.mode !== 'mock' ||
      process.env.EXTERNAL_MEET_SYNTHETIC_IMPORTS_ENABLED !== 'true' ||
      payload.policyReference !== syntheticExternalPolicy
    )
      throw new ActionFailure('AUTHORIZATION');
    const c = await credential(db, p, w, e.connectionId, runtime);
    if (c.connection.authorizationRevision !== e.authorizationRevision)
      throw new ActionFailure('AUTHORIZATION');
    const space = await c.adapter.space(c.secret, String(payload.spaceId), signal);
    await c.adapter.occurrence(
      c.secret,
      e.connectionId,
      String(payload.occurrenceId),
      space.id,
      signal,
    );
    const artifact = await c.adapter.artifact(
      c.secret,
      e.connectionId,
      String(payload.artifactId),
      signal,
    );
    if (artifact.occurrenceId !== payload.occurrenceId) throw new ActionFailure('AUTHORIZATION');
    const bytes = await c.adapter.transcript(c.secret, artifact, signal);
    if (digest(bytes) !== payload.revision || bytes.toString('utf8') !== payload.body)
      throw new ActionFailure('AUTHORIZATION');
    return { bytes, contentType: 'text/plain', displayName: String(payload.name) };
  };
  const execute = async (signal: AbortSignal) => {
    const downloaded = await acquire(signal);
    return importPrivateSnapshot(
      db,
      p,
      w,
      e.connectionId,
      {
        id: String(payload.artifactId),
        name: String(payload.name),
        mimeType: 'text/plain',
        revision: String(payload.revision),
      },
      String(payload.scopeId),
      e.authorizationRevision,
      runtime,
      signal,
      async () => downloaded,
      storage,
      {
        providerId: 'google-meet',
        externalMeetingId: String(payload.spaceId),
        externalOccurrenceId: String(payload.occurrenceId),
        artifactKind: 'transcript',
        policyReference: syntheticExternalPolicy,
      },
    );
  };
  return {
    simulation: true,
    prepare: async (_envelope, signal) => {
      await withIntegration(db, p, w, 'connector.propose', (tx) =>
        validateProductivitySource(tx, p, w, e),
      );
      await acquire(signal);
    },
    execute: async (_e, _key, signal) => execute(signal),
    reconcile: async (_e, _key, signal) => execute(signal),
  };
}

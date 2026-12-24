import type { Json, ProposalEnvelope } from '@vaartiva/contracts/connectors';
import type { PrismaClient } from '../../database/client.js';
import type { AuthPrincipal } from '../../auth/require-auth.js';
import { AppError } from '../../middleware/app-error.js';
import type { ProviderRuntime } from './provider-runtime.js';
import { isProductivity, type ProductivitySecret } from './productivity-contracts.js';
import { providerCredential } from './provider-connections.js';
import {
  sourceContent,
  validateProductivitySource,
  type ActionSource,
} from './productivity-sources.js';
import { createSourceProposal } from './proposal.service.js';
import { withIntegration, conflict, missing } from './integration-context.js';
import { connectorRegistry } from './reference.js';
import { JiraAdapter } from './jira.js';
import { notionBlocks } from './notion.js';
import { slackText } from './slack.js';
import { draftMime } from './gmail.js';
import type { ActionHandler } from './execution.service.js';
import { ActionFailure } from './execution-policy.js';
import { importDriveSnapshot } from './drive-import.js';
import type { FileStorage } from '../file/file.storage.js';
export async function sourceOptions(db: PrismaClient, p: AuthPrincipal, w: string, kind: string) {
  return withIntegration(db, p, w, 'connector.propose', async (tx) => {
    const sources: ActionSource[] =
      kind === 'notes'
        ? (
            await tx.documentVersion.findMany({
              where: { document: { workspaceId: w } },
              orderBy: { createdAt: 'desc' },
              take: 20,
            })
          ).map((v) => ({ kind: 'notes', id: v.id, revision: v.digest }))
        : kind === 'task'
          ? (
              await tx.workspaceTask.findMany({
                where: { workspaceId: w, archivedAt: null },
                take: 20,
                orderBy: { createdAt: 'desc' },
              })
            ).map((t) => ({ kind: 'task', id: t.id, revision: String(t.revision) }))
          : kind === 'summary'
            ? (
                await tx.agentExecution.findMany({
                  where: {
                    workspaceId: w,
                    requesterId: p.userId,
                    agentId: 'meeting-summary',
                    status: 'COMPLETED',
                    delegationId: null,
                    audience: 'private',
                  },
                  take: 20,
                  orderBy: { createdAt: 'desc' },
                })
              ).map((e) => ({ kind: 'summary', id: e.id, revision: '' }))
            : [];
    const items = [];
    for (const source of sources) {
      try {
        const content = await sourceContent(tx, p, w, source);
        items.push({
          source: { ...source, revision: content.revision },
          title: content.title,
          preview: content.body,
        });
      } catch (error) {
        if (!(error instanceof AppError && [400, 403, 404, 409].includes(error.status)))
          throw error;
      }
    }
    return { items, limit: 20 };
  });
}
export async function proposeProductivity(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  input: {
    connectionId: string;
    requestId: string;
    capabilityId: string;
    source: ActionSource;
    parameters: Record<string, Json>;
  },
  runtime: ProviderRuntime,
) {
  const { connection: c, secret } = await providerCredential(db, p, w, input.connectionId, runtime);
  if (!isProductivity(c.connectorId)) throw missing();
  if (runtime.transport.mode !== 'mock')
    throw new AppError(
      409,
      'EXTERNAL_POLICY_REQUIRED',
      'Live external audience/transfer or Drive snapshot-retention policy requires independent approval.',
    );
  const adapter = runtime.productivity![c.connectorId],
    signal = AbortSignal.timeout(15000);
  let payload: Record<string, Json>;
  const allowed = {
    notion: { 'notes.publish': ['notes'] },
    slack: { 'summary.publish': ['summary'], 'actions.notify': ['task'] },
    jira: { 'issues.create': ['task'] },
    gmail: { 'drafts.create': ['notes', 'summary', 'task'] },
    'google-drive': { 'files.import': ['drive'] },
  };
  const supported = (allowed[c.connectorId] as Record<string, string[]>)[input.capabilityId];
  if (!supported?.includes(input.source.kind))
    throw new AppError(400, 'BAD_REQUEST', 'Unsupported capability and source combination.');
  const content = await withIntegration(db, p, w, 'connector.propose', (tx) =>
    sourceContent(tx, p, w, input.source),
  );
  if (content.revision !== input.source.revision) throw conflict();
  if (c.connectorId === 'google-drive') {
    const file = await adapter.target(
      secret as unknown as ProductivitySecret,
      input.source.id,
      signal,
    );
    if (file.revision !== input.source.revision) throw conflict();
    payload = {
      ...input.parameters,
      fileId: file.id,
      name: file.name,
      mimeType: file.mimeType!,
      revision: String(file.revision),
      scopeId: input.source.scopeId!,
      operationId: input.requestId,
    };
  } else {
    const target = await adapter.target(
      secret as unknown as ProductivitySecret,
      String(input.parameters.destinationId),
      signal,
    );
    payload = {
      ...input.parameters,
      destinationId: target.id,
      destinationName: target.name,
      title: content.title,
      body: content.body,
      operationId: input.requestId,
    };
    if (c.connectorId === 'notion') notionBlocks(content.body);
    if (c.connectorId === 'slack') slackText(content.body);
    if (c.connectorId === 'jira')
      await (adapter as JiraAdapter).validateFields(
        secret as unknown as ProductivitySecret,
        payload,
        signal,
      );
    if (c.connectorId === 'gmail') {
      payload.sender = String(secret.accountName);
      const prior = await withIntegration(db, p, w, 'connector.propose', (tx) =>
        tx.connectorActionProposal.findUnique({
          where: {
            workspaceId_ownerId_requestId: {
              workspaceId: w,
              ownerId: p.userId,
              requestId: input.requestId,
            },
          },
        }),
      );
      payload.createdAt = prior
        ? ((prior.envelope as unknown as ProposalEnvelope).payload as Record<string, Json>)
            .createdAt!
        : new Date().toISOString();
      await draftMime(payload, String(secret.accountName));
    }
  }
  connectorRegistry().validate(c.connectorId, input.capabilityId, 'input', payload);
  return createSourceProposal(db, p, w, { ...input, payload });
}
export function productivityHandler(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  runtime: ProviderRuntime,
  e: ProposalEnvelope,
  storage?: FileStorage,
): ActionHandler {
  if (!isProductivity(e.connectorId)) throw missing();
  const adapter = runtime.productivity![e.connectorId];
  let secret: ProductivitySecret;
  const payload = e.payload as Record<string, Json>;
  return {
    simulation: runtime.transport.mode === 'mock',
    prepare: async (_envelope, signal) => {
      if (runtime.transport.mode !== 'mock') throw new ActionFailure('AUTHORIZATION');
      await withIntegration(db, p, w, 'connector.propose', (tx) =>
        validateProductivitySource(tx, p, w, e),
      );
      const c = await providerCredential(db, p, w, e.connectionId, runtime);
      secret = c.secret as unknown as ProductivitySecret;
      if (c.connection.authorizationRevision !== e.authorizationRevision)
        throw new ActionFailure('AUTHORIZATION');
      const resource = await adapter.target(
        secret,
        String(payload.destinationId ?? payload.fileId),
        signal,
      );
      if (e.connectorId !== 'google-drive' && resource.name !== payload.destinationName)
        throw new ActionFailure('AUTHORIZATION');
      if (e.connectorId === 'jira')
        await (adapter as JiraAdapter).validateFields(secret, payload, signal);
    },
    execute: async (_envelope, _key, signal) => {
      if (e.connectorId === 'google-drive')
        return importDriveSnapshot(db, p, w, e.connectionId, payload, runtime, signal, storage);
      const result = await adapter.create(secret, payload, signal);
      return {
        ...result,
        simulation: runtime.transport.mode === 'mock',
        summary:
          e.connectorId === 'gmail'
            ? 'Simulated Gmail draft created. No email was sent.'
            : `Simulated ${e.connectorId} operation confirmed.`,
      };
    },
    reconcile: async (_envelope, _key, signal) => {
      // These providers lack a reliable no-extra-scope operation lookup. Never repeat an uncertain external create.
      if (e.connectorId === 'google-drive')
        return importDriveSnapshot(db, p, w, e.connectionId, payload, runtime, signal, storage);
      return null;
    },
  };
}

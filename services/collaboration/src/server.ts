import { Server } from '@hocuspocus/server';
import * as Y from 'yjs';
import { authorizeDevelopmentSession, parseConfig } from './config.js';

type CollaborationContext = {
  grant?: string;
  initialSnapshot?: Uint8Array;
  participantId?: string;
  participantName?: string;
};

const config = parseConfig();
const revisions = new Map<string, number>();
const leases = new Map<string, Set<ReturnType<typeof setTimeout>>>();

async function apiRequest(documentName: string, grant: string, init?: RequestInit) {
  const response = await fetch(
    `${config.apiUrl}/internal/collaboration/documents/${encodeURIComponent(documentName)}/snapshot`,
    {
      ...init,
      headers: {
        Authorization: `Bearer ${grant}`,
        ...(config.grantSecret ? { 'X-Collaboration-Service-Key': config.grantSecret } : {}),
        ...(init?.headers ?? {}),
      },
      signal: AbortSignal.timeout(10_000),
    },
  );
  if (!response.ok)
    throw new Error(`Collaboration API denied the document request (${response.status}).`);
  return response;
}

const server = new Server<CollaborationContext>({
  name: 'vaartiva-collaboration',
  port: config.port,
  address: config.host,
  quiet: true,
  debounce: 500,
  maxDebounce: 5_000,
  unloadImmediately: true,
  maxPendingDocuments: 4,
  maxUnauthenticatedQueueSize: 1_048_576,
  maxUnauthenticatedQueueMessages: 32,
  websocketOptions: { maxPayload: 5 * 1024 * 1024, maxFragments: 128, maxBufferedChunks: 512 },
  stopOnSignals: false,
  async onAuthenticate({ token, documentName, context, connectionConfig }) {
    if (!config.usesApiGrants) {
      authorizeDevelopmentSession(config, token, documentName);
      return;
    }
    if (!/^[0-9a-f-]{36}$/i.test(documentName)) throw new Error('Invalid document name.');
    if (!revisions.has(documentName) && revisions.size >= 100)
      throw new Error('Collaboration service document capacity reached.');
    const response = await apiRequest(documentName, token);
    context.grant = token;
    context.initialSnapshot = new Uint8Array(await response.arrayBuffer());
    context.participantId = response.headers.get('x-participant-id') ?? undefined;
    context.participantName = decodeURIComponent(
      response.headers.get('x-participant-name') ?? 'Participant',
    );
    revisions.set(documentName, Number(response.headers.get('x-document-revision') ?? '0'));
    connectionConfig.readOnly = tokenReadOnlyHint(token);
    const expiresAt = tokenExpiresAtHint(token);
    const leaseDuration =
      expiresAt === undefined ? 90_000 : Math.max(0, Math.min(90_000, expiresAt - Date.now()));
    const lease = setTimeout(() => server.hocuspocus.closeConnections(documentName), leaseDuration);
    lease.unref();
    const documentLeases = leases.get(documentName) ?? new Set();
    documentLeases.add(lease);
    leases.set(documentName, documentLeases);
  },
  async onLoadDocument({ document, context }) {
    if (config.usesApiGrants) {
      if (!context.grant || !context.initialSnapshot)
        throw new Error('Document must be authorized before loading.');
      if (context.initialSnapshot.byteLength > 5 * 1024 * 1024)
        throw new Error('Collaborative document exceeds 5 MiB.');
      if (context.initialSnapshot.byteLength > 0)
        Y.applyUpdate(document, context.initialSnapshot, 'persistence-load');
      delete context.initialSnapshot;
    }
    return document;
  },
  async beforeHandleAwareness({ awareness, context, states, removedClients }) {
    if (!config.usesApiGrants || !context?.participantId || !context.participantName) return;
    const user = {
      id: context.participantId,
      name: context.participantName,
      color: colorFor(context.participantId),
    };
    for (const [clientId, state] of states) {
      const existing = awareness.getStates().get(clientId) as
        | { user?: { id?: string } }
        | undefined;
      if (existing?.user?.id && existing.user.id !== user.id) {
        states.delete(clientId);
        continue;
      }
      const cursor = state.cursor as { anchor?: unknown; head?: unknown } | undefined;
      const safeCursor =
        cursor &&
        Number.isSafeInteger(cursor.anchor) &&
        Number.isSafeInteger(cursor.head) &&
        Number(cursor.anchor) >= 0 &&
        Number(cursor.anchor) <= 5 * 1024 * 1024 &&
        Number(cursor.head) >= 0 &&
        Number(cursor.head) <= 5 * 1024 * 1024
          ? { anchor: Number(cursor.anchor), head: Number(cursor.head) }
          : undefined;
      states.set(clientId, { user, ...(safeCursor ? { cursor: safeCursor } : {}) });
    }
    for (const clientId of removedClients) {
      const existing = awareness.getStates().get(clientId) as
        | { user?: { id?: string } }
        | undefined;
      if (existing?.user?.id !== user.id) removedClients.delete(clientId);
    }
  },
  async onStoreDocument({ document, documentName, lastContext }) {
    if (!config.usesApiGrants) return;
    if (!lastContext.grant) throw new Error('Missing document grant for persistence.');
    const revision = revisions.get(documentName);
    if (revision === undefined) throw new Error('Missing persisted document revision.');
    const snapshot = Y.encodeStateAsUpdate(document);
    if (snapshot.byteLength > 5 * 1024 * 1024)
      throw new Error('Collaborative document exceeds 5 MiB.');
    try {
      const response = await apiRequest(documentName, lastContext.grant, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/octet-stream',
          'If-Match': String(revision),
        },
        body: Buffer.from(snapshot),
      });
      const saved = (await response.json()) as { revision?: number };
      if (!Number.isSafeInteger(saved.revision)) throw new Error('Invalid persistence response.');
      revisions.set(documentName, saved.revision!);
      document.broadcastStateless(JSON.stringify({ type: 'persistence-saved' }));
    } catch (error) {
      document.broadcastStateless(JSON.stringify({ type: 'persistence-error' }));
      throw error;
    }
  },
  async afterUnloadDocument({ documentName }) {
    revisions.delete(documentName);
    for (const lease of leases.get(documentName) ?? []) clearTimeout(lease);
    leases.delete(documentName);
  },
});

function colorFor(value: string): string {
  let hash = 0;
  for (const character of value) hash = (hash * 31 + character.charCodeAt(0)) | 0;
  return `hsl(${Math.abs(hash) % 360} 65% 42%)`;
}

function tokenReadOnlyHint(token: string): boolean {
  // The API validates the signed grant before the document is loaded. The readOnly
  // bit is only used to configure Hocuspocus's protocol gate at authentication.
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[0] ?? '', 'base64url').toString());
    return payload.readOnly !== false;
  } catch {
    return true;
  }
}

function tokenExpiresAtHint(token: string): number | undefined {
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[0] ?? '', 'base64url').toString());
    return Number.isSafeInteger(payload.expiresAt) ? payload.expiresAt : undefined;
  } catch {
    return undefined;
  }
}

let stopping = false;
async function shutdown(): Promise<void> {
  if (stopping) return;
  stopping = true;
  for (const documentLeases of leases.values())
    for (const lease of documentLeases) clearTimeout(lease);
  server.hocuspocus.flushPendingStores();
  try {
    await server.destroy();
  } catch (error) {
    console.error('Collaboration shutdown failed:', error);
    process.exitCode = 1;
  }
}

process.once('SIGINT', () => void shutdown());
process.once('SIGTERM', () => void shutdown());

try {
  await server.listen();
} catch (error) {
  console.error('Collaboration startup failed:', error);
  process.exitCode = 1;
}

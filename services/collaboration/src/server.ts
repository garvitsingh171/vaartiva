import { timingSafeEqual } from 'node:crypto';
import { Server } from '@hocuspocus/server';
import * as Y from 'yjs';
import { applyCanvasUpdate, validateCanvasDocument, allowCanvasPresence } from './canvas.js';
import { authorizeDevelopmentSession, parseConfig } from './config.js';

type CollaborationContext = {
  grant?: string;
  initialSnapshot?: Uint8Array;
  participantId?: string;
  participantName?: string;
  generation?: number;
  documentType?: string;
};

const config = parseConfig();
const frozen = new Set<string>();
const commands = new Set<string>();
const mutations = new WeakMap<Y.Doc, number>();
const durableMutations = new WeakMap<Y.Doc, number>();
const handling = new Map<string, number>();
const drained = new Map<string, () => void>();
const writes = new Map<string, Promise<unknown>>();
const writableGrants = new Map<string, Map<string, string>>();
const revisions = new Map<string, number>();
const documentScopes = new Map<string, string>();
const accessChecks = new Map<string, ReturnType<typeof setInterval>>();
const leases = new Map<string, Set<ReturnType<typeof setTimeout>>>();

class CollaborationApiError extends Error {
  constructor(public readonly status: number) {
    super(`Collaboration API denied the document request (${status}).`);
  }
}

async function apiRequest(
  documentName: string,
  grant: string,
  init?: RequestInit,
  resource: 'snapshot' | 'access' | 'access?write=1' = 'snapshot',
) {
  const logicalId = documentName.split(':')[0]!;
  const binding = JSON.parse(Buffer.from(grant.split('.')[0] ?? '', 'base64url').toString()) as {
    documentId: string;
    generation: number;
  };
  // This is a binding check, not local signature verification; the API verifies the
  // exact same grant before every read or write. Reject mismatches before sending bytes.
  if (`${binding.documentId}:${binding.generation}` !== documentName)
    throw new Error('Document generation binding mismatch.');
  const response = await fetch(
    `${config.apiUrl}/internal/collaboration/documents/${encodeURIComponent(logicalId)}/${resource}`,
    {
      ...init,
      headers: {
        Authorization: `Bearer ${grant}`,
        ...(config.grantSecret ? { 'X-Collaboration-Service-Key': config.grantSecret } : {}),
        ...(init?.headers ?? {}),
      },
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    },
  );
  if (!response.ok) throw new CollaborationApiError(response.status);
  return response;
}

async function saveDocument(documentName: string, document: Y.Doc, grant: string) {
  const previous = writes.get(documentName) ?? Promise.resolve();
  const next = previous
    .catch(() => undefined)
    .then(async () => {
      for (let attempt = 0; attempt < 3; attempt++) {
        const revision = revisions.get(documentName);
        if (revision === undefined) throw new Error('Missing persisted revision.');
        const marker = mutations.get(document) ?? 0;
        const snapshot = Y.encodeStateAsUpdate(document);
        if (snapshot.byteLength > 5 * 1024 * 1024) throw new Error('Document exceeds 5 MiB.');
        try {
          const response = await apiRequest(documentName, grant, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/octet-stream', 'If-Match': String(revision) },
            body: Buffer.from(snapshot),
          });
          const saved = (await response.json()) as { revision: number };
          if (!Number.isSafeInteger(saved.revision))
            throw new Error('Invalid persistence response.');
          revisions.set(documentName, saved.revision);
          durableMutations.set(document, marker);
          return marker === (mutations.get(document) ?? 0);
        } catch (error) {
          if (attempt === 2 || (error instanceof CollaborationApiError && error.status !== 409))
            throw error;
          // A response may be lost after commit. Reconcile the authoritative full state
          // before retrying; the API rechecks this grant's generation on the read too.
          const authoritative = await apiRequest(documentName, grant);
          const current = new Uint8Array(await authoritative.arrayBuffer());
          if (current.byteLength > 5 * 1024 * 1024) throw new Error('Document exceeds 5 MiB.');
          if (current.byteLength) Y.applyUpdate(document, current, 'persistence-reconcile');
          const currentRevision = Number(authoritative.headers.get('x-document-revision'));
          if (!Number.isSafeInteger(currentRevision) || currentRevision < 0)
            throw new Error('Invalid persisted revision.');
          revisions.set(documentName, currentRevision);
        }
      }
      throw new Error('Document persistence reconciliation exhausted.');
    });
  writes.set(documentName, next);
  try {
    return await next;
  } finally {
    if (writes.get(documentName) === next) writes.delete(documentName);
  }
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
    if (!/^[0-9a-f-]{36}:[1-9][0-9]{0,9}$/i.test(documentName) || frozen.has(documentName))
      throw new Error('Invalid document name.');
    if (!revisions.has(documentName) && revisions.size >= 100)
      throw new Error('Collaboration service document capacity reached.');
    const response = await apiRequest(documentName, token);
    const verifiedScope = JSON.parse(Buffer.from(token.split('.')[0]!, 'base64url').toString()) as {
      documentId: string;
      generation: number;
      meetingId: string;
      occurrenceId: string | null;
    };
    if (`${verifiedScope.documentId}:${verifiedScope.generation}` !== documentName)
      throw new Error('Retired document generation.');
    context.documentType = response.headers.get('x-document-type') ?? 'MEETING_NOTES';
    documentScopes.set(
      documentName,
      `${verifiedScope.meetingId}:${verifiedScope.occurrenceId ?? 'meeting'}`,
    );
    context.grant = token;
    context.initialSnapshot = new Uint8Array(await response.arrayBuffer());
    context.participantId = response.headers.get('x-participant-id') ?? undefined;
    context.participantName = decodeURIComponent(
      response.headers.get('x-participant-name') ?? 'Participant',
    );
    if (!revisions.has(documentName))
      revisions.set(documentName, Number(response.headers.get('x-document-revision') ?? '0'));
    connectionConfig.readOnly = tokenReadOnlyHint(token);
    const expiresAt = tokenExpiresAtHint(token);
    const leaseDuration =
      expiresAt === undefined ? 90_000 : Math.max(0, Math.min(90_000, expiresAt - Date.now()));
    const flushMargin = Math.min(15000, Math.floor(leaseDuration / 4));
    const lease = setTimeout(
      () => server.hocuspocus.closeConnections(documentName),
      leaseDuration - flushMargin,
    );
    lease.unref();
    const documentLeases = leases.get(documentName) ?? new Set();
    documentLeases.add(lease);
    leases.set(documentName, documentLeases);
  },
  async onLoadDocument({ document, context }) {
    // Deletions need a mutation counter: Yjs state vectors alone do not track delete sets.
    mutations.set(document, 0);
    document.on('update', () => mutations.set(document, (mutations.get(document) ?? 0) + 1));
    if (config.usesApiGrants) {
      if (frozen.has(document.name)) throw new Error('Document generation is recovering.');
      if (!context.grant || !context.initialSnapshot)
        throw new Error('Document must be authorized before loading.');
      const latest = await apiRequest(document.name, context.grant);
      if (frozen.has(document.name)) throw new Error('Document generation is recovering.');
      context.initialSnapshot = new Uint8Array(await latest.arrayBuffer());
      revisions.set(document.name, Number(latest.headers.get('x-document-revision') ?? '0'));
      if (context.initialSnapshot.byteLength > 5 * 1024 * 1024)
        throw new Error('Collaborative document exceeds 5 MiB.');
      if (context.initialSnapshot.byteLength > 0)
        Y.applyUpdate(document, context.initialSnapshot, 'persistence-load');
      if (context.documentType === 'WHITEBOARD') validateCanvasDocument(document);
      delete context.initialSnapshot;
    }
    durableMutations.set(document, mutations.get(document) ?? 0);
    return document;
  },
  async beforeHandleAwareness({ awareness, context, states, removedClients }) {
    if (!config.usesApiGrants || !context?.participantId || !context.participantName) return;
    if (
      context.documentType === 'WHITEBOARD' &&
      !allowCanvasPresence(context, states.keys(), removedClients)
    ) {
      states.clear();
      removedClients.clear();
      return;
    }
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
      const drawing = state.drawing as { x?: unknown; y?: unknown } | undefined;
      const safeDrawing =
        context.documentType === 'WHITEBOARD' &&
        drawing &&
        typeof drawing.x === 'number' &&
        typeof drawing.y === 'number' &&
        Number.isFinite(drawing.x) &&
        Number.isFinite(drawing.y) &&
        Math.abs(drawing.x) <= 100000 &&
        Math.abs(drawing.y) <= 100000
          ? { x: drawing.x, y: drawing.y }
          : undefined;
      states.set(clientId, {
        user,
        ...(safeCursor ? { cursor: safeCursor } : {}),
        ...(safeDrawing ? { drawing: safeDrawing } : {}),
      });
    }
    for (const clientId of removedClients) {
      const existing = awareness.getStates().get(clientId) as
        | { user?: { id?: string } }
        | undefined;
      if (existing?.user?.id !== user.id) removedClients.delete(clientId);
    }
  },
  async connected({ context, documentName, connection, socketId }) {
    if (!config.usesApiGrants || !context.grant) return;
    if (!connection.readOnly) {
      const candidates = writableGrants.get(documentName) ?? new Map<string, string>();
      candidates.set(socketId, context.grant);
      writableGrants.set(documentName, candidates);
    }
    let checking = false;
    const timer = setInterval(() => {
      if (checking) return;
      checking = true;
      void apiRequest(documentName, context.grant!, undefined, 'access')
        .catch(() => {
          // No content is sent under a lease that cannot be revalidated. A temporary
          // API outage closes this binding; the provider retains its local Y.Doc.
          connection.close({ code: 4403, reason: 'Document access must be renewed.' });
        })
        .finally(() => {
          checking = false;
        });
    }, 5000);
    timer.unref();
    accessChecks.set(socketId, timer);
  },
  async onDisconnect({ socketId, documentName }) {
    const candidates = writableGrants.get(documentName);
    candidates?.delete(socketId);
    if (candidates?.size === 0) writableGrants.delete(documentName);
    const timer = accessChecks.get(socketId);
    if (timer) clearInterval(timer);
    accessChecks.delete(socketId);
  },
  async beforeSync({ documentName, document, context, connection, type, payload }) {
    if (!config.usesApiGrants) return;
    if (!context.grant || frozen.has(documentName)) throw new Error('Document access unavailable.');
    // SyncStep1 only reads. SyncStep2 and Update can upload pending offline edits;
    // recheck current API authority before Yjs applies either message.
    const writes = !connection.readOnly && (type === 1 || type === 2);
    await apiRequest(documentName, context.grant, undefined, writes ? 'access?write=1' : 'access');
    if (frozen.has(documentName)) throw new Error('Document generation is recovering.');
    if (writes && context.documentType === 'WHITEBOARD') applyCanvasUpdate(document, payload);
  },
  async beforeHandleMessage({ documentName, context }) {
    if (context.grant && (tokenExpiresAtHint(context.grant) ?? 0) <= Date.now())
      throw new Error('Document grant expired.');
    if (frozen.has(documentName)) throw new Error('Document generation is recovering.');
    handling.set(documentName, (handling.get(documentName) ?? 0) + 1);
  },
  async afterHandleMessage({ documentName }) {
    const remaining = (handling.get(documentName) ?? 1) - 1;
    if (remaining > 0) handling.set(documentName, remaining);
    else {
      handling.delete(documentName);
      drained.get(documentName)?.();
      drained.delete(documentName);
    }
  },
  async onRequest({ request, response }) {
    if (request.url !== '/internal/notes-command') return;
    const expected = Buffer.from(config.grantSecret ?? '');
    const supplied = Buffer.from(String(request.headers['x-collaboration-service-key'] ?? ''));
    if (
      !config.usesApiGrants ||
      request.method !== 'POST' ||
      expected.length < 32 ||
      expected.length !== supplied.length ||
      !timingSafeEqual(expected, supplied)
    ) {
      response.writeHead(403).end();
      throw null; // Hocuspocus's documented HTTP hook stops the default handler on an empty rejection.
    }
    let name: string | undefined;
    let restoring = false;
    let flushed = false;
    let ownsFence = false;
    let releaseDocument: (() => void) | undefined;
    const related: { name: string; release?: () => void }[] = [];
    try {
      const chunks: Buffer[] = [];
      let length = 0;
      for await (const chunk of request) {
        length += chunk.length;
        if (length > 16_384) throw new Error('Control request too large.');
        chunks.push(Buffer.from(chunk));
      }
      const body = JSON.parse(Buffer.concat(chunks).toString()) as {
        documentId: string;
        generation: number;
        grant: string;
        command: { type: string };
      };
      if (
        !/^[0-9a-f-]{36}$/i.test(body.documentId) ||
        !Number.isSafeInteger(body.generation) ||
        body.generation < 1
      )
        throw new Error('Invalid document.');
      name = `${body.documentId}:${body.generation}`;
      if (frozen.has(name)) {
        response.writeHead(409).end();
        throw null;
      }
      // Revalidate before freezing or flushing. The API also revalidates at the commit boundary.
      await apiRequest(name, body.grant);
      restoring = body.command.type === 'restore';
      if (restoring || body.command.type === 'complete') {
        if (frozen.has(name)) {
          response.writeHead(409).end();
          throw null;
        }
        frozen.add(name);
        commands.add(name);
        ownsFence = true;
        // The SDK mutex also pins the live Y.Doc against disconnect-driven unload.
        // Acquire before awaiting the drain, so accepted bytes cannot disappear from
        // the document registry while a completion or restore command is running.
        const live = server.hocuspocus.documents.get(name);
        if (live) releaseDocument = await live.saveMutex.acquire();
        if (handling.has(name))
          await new Promise<void>((resolve, reject) => {
            const key = name!;
            const timer = setTimeout(() => {
              drained.delete(key);
              reject(new Error('Notes writes did not drain.'));
            }, 10000);
            drained.set(key, () => {
              clearTimeout(timer);
              resolve();
            });
          });
      }
      if (body.command.type === 'complete') {
        const binding = JSON.parse(
          Buffer.from(body.grant.split('.')[0]!, 'base64url').toString(),
        ) as { meetingId: string; occurrenceId: string | null };
        const scope = `${binding.meetingId}:${binding.occurrenceId ?? 'meeting'}`;
        for (const relatedName of [...server.hocuspocus.documents.keys()].sort()) {
          if (relatedName === name || documentScopes.get(relatedName) !== scope) continue;
          if (frozen.has(relatedName)) throw new Error('Another document operation is active.');
          frozen.add(relatedName);
          commands.add(relatedName);
          const entry: { name: string; release?: () => void } = { name: relatedName };
          related.push(entry);
          const live = server.hocuspocus.documents.get(relatedName);
          if (live) entry.release = await live.saveMutex.acquire();
          if (handling.has(relatedName))
            await new Promise<void>((resolve, reject) => {
              const timer = setTimeout(() => {
                drained.delete(relatedName);
                reject(new Error('Canvas writes did not drain.'));
              }, 10000);
              drained.set(relatedName, () => {
                clearTimeout(timer);
                resolve();
              });
            });
          if (live && durableMutations.get(live) !== mutations.get(live)) {
            let saved = false;
            for (const grant of new Set(writableGrants.get(relatedName)?.values() ?? [])) {
              try {
                saved = await saveDocument(relatedName, live, grant);
                if (saved) break;
              } catch (error) {
                if (
                  !(error instanceof CollaborationApiError) ||
                  ![401, 403, 404].includes(error.status)
                )
                  throw error;
              }
            }
            if (!saved) throw new Error('Canvas persistence could not be confirmed.');
          }
        }
      }
      const document = server.hocuspocus.documents.get(name);
      if (document && !(await saveDocument(name, document, body.grant)))
        throw new Error('Notes changed during the command flush.');
      flushed = true;
      // Completion, like restore, commits through the API while inbound writes remain
      // fenced. A flush acknowledgement followed by a separate lifecycle request leaves
      // a window in which accepted edits can outlive their persistence authorization.
      const result = await fetch(
        `${config.apiUrl}/internal/collaboration/documents/${body.documentId}/command`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${body.grant}`,
            'X-Collaboration-Service-Key': config.grantSecret!,
          },
          body: JSON.stringify(body.command),
          redirect: 'error',
          signal: AbortSignal.timeout(10_000),
        },
      );
      response.writeHead(result.status, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
      });
      response.end(await result.text());
      if (restoring && document && result.ok)
        document.broadcastStateless(JSON.stringify({ type: 'generation-retired' }));
    } catch (error) {
      if (error && !response.headersSent)
        response
          .writeHead(
            error instanceof CollaborationApiError && [404, 409].includes(error.status) ? 409 : 503,
          )
          .end(JSON.stringify({ error: { code: 'COLLABORATION_UNAVAILABLE' } }));
    } finally {
      for (const entry of related) {
        commands.delete(entry.name);
        if (!flushed) frozen.delete(entry.name);
        else server.hocuspocus.closeConnections(entry.name);
        entry.release?.();
        const live = server.hocuspocus.documents.get(entry.name);
        if (flushed && live) await server.hocuspocus.unloadDocument(live);
        if (!server.hocuspocus.documents.has(entry.name)) {
          frozen.delete(entry.name);
          revisions.delete(entry.name);
          documentScopes.delete(entry.name);
        }
      }
      if (name && ownsFence) {
        commands.delete(name);
        if (!flushed) frozen.delete(name);
        else server.hocuspocus.closeConnections(name);
        releaseDocument?.();
        const live = server.hocuspocus.documents.get(name);
        if (flushed && live) await server.hocuspocus.unloadDocument(live);
        // Frozen documents skip delayed stores on unload. New auth must query the API
        // again, where the committed generation or ended lifecycle rejects stale writes.
        if (!server.hocuspocus.documents.has(name)) {
          frozen.delete(name);
          revisions.delete(name);
        }
      }
    }
    throw null;
  },
  async onStoreDocument({ document, documentName, lastContext }) {
    if (!config.usesApiGrants || frozen.has(documentName)) return;
    if (durableMutations.get(document) === mutations.get(document)) return;
    const candidates = [
      ...new Set([
        ...(writableGrants.get(documentName)?.values() ?? []),
        ...(lastContext.grant ? [lastContext.grant] : []),
      ]),
    ].reverse();
    if (!candidates.length) throw new Error('Missing document grant for persistence.');
    try {
      let current = false;
      for (const [index, grant] of candidates.entries()) {
        try {
          current = await saveDocument(documentName, document, grant);
          break;
        } catch (error) {
          if (
            !(error instanceof CollaborationApiError) ||
            ![401, 403, 404].includes(error.status) ||
            index === candidates.length - 1
          )
            throw error;
        }
      }
      document.broadcastStateless(
        JSON.stringify({ type: current ? 'persistence-saved' : 'persistence-pending' }),
      );
    } catch (error) {
      document.broadcastStateless(JSON.stringify({ type: 'persistence-error' }));
      throw error;
    }
  },
  async afterUnloadDocument({ documentName }) {
    // Disconnect/unload must not release a command's fence before its API commit.
    if (!commands.has(documentName)) {
      revisions.delete(documentName);
      documentScopes.delete(documentName);
      frozen.delete(documentName);
    }
    writableGrants.delete(documentName);
    writes.delete(documentName);
    for (const lease of leases.get(documentName) ?? []) clearTimeout(lease);
    leases.delete(documentName);
  },
});

function colorFor(value: string): string {
  let hash = 0;
  for (const character of value) hash = (hash * 31 + character.charCodeAt(0)) | 0;
  return ['#9C3D20', '#315B73', '#80531B', '#A12E28'][Math.abs(hash) % 4]!;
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
  for (const timer of accessChecks.values()) clearInterval(timer);
  accessChecks.clear();
  for (const documentLeases of leases.values())
    for (const lease of documentLeases) clearTimeout(lease);
  try {
    server.hocuspocus.flushPendingStores();
    await server.destroy();
  } catch {
    console.error(JSON.stringify({ event: 'collaboration.shutdown.failed' }));
    process.exitCode = 1;
  }
}

process.once('SIGINT', () => void shutdown());
process.once('SIGTERM', () => void shutdown());

try {
  await server.listen();
} catch {
  console.error(JSON.stringify({ event: 'collaboration.startup.failed' }));
  process.exitCode = 1;
}

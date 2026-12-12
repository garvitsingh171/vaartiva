import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { HocuspocusProvider } from '@hocuspocus/provider';
import * as Y from 'yjs';
import { expect, test } from 'bun:test';

const secret = 'integration-test-collaboration-secret-32-bytes';
const documentId = 'd5f6a0a0-2184-4985-85e8-2555a38d2d32';

async function freePort() {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  await new Promise((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
  return port;
}

async function waitFor(check, timeout = 10_000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    try {
      const value = await check();
      if (value) return value;
    } catch {}
    await delay(50);
  }
  throw new Error('Timed out waiting for collaboration integration condition.');
}

async function startApi() {
  const persisted = new Map();
  let expiredRequests = 0;
  const api = createServer(async (request, response) => {
    if (request.headers['x-collaboration-service-key'] !== secret) {
      response.writeHead(403).end();
      return;
    }
    const url = new URL(request.url ?? '/', 'http://localhost');
    const id = decodeURIComponent(url.pathname.split('/').at(-2) ?? '');
    if (!['snapshot', 'access'].includes(url.pathname.split('/').at(-1)) || id !== documentId) {
      response.writeHead(404).end();
      return;
    }
    const encodedGrant = request.headers.authorization?.replace(/^Bearer /, '').split('.')[0];
    const grant = encodedGrant
      ? JSON.parse(Buffer.from(encodedGrant, 'base64url').toString('utf8'))
      : null;
    if (!Number.isSafeInteger(grant?.expiresAt) || grant.expiresAt <= Date.now()) {
      expiredRequests += 1;
      response.writeHead(401).end();
      return;
    }
    if (url.pathname.endsWith('/access')) {
      response.writeHead(url.searchParams.has('write') && grant.readOnly ? 403 : 204).end();
      return;
    }
    const current = persisted.get(id) ?? { snapshot: Buffer.alloc(0), revision: 0 };
    if (request.method === 'GET') {
      response.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'X-Document-Revision': String(current.revision),
        'X-Participant-Id': '2d4ed454-dd47-425b-a38d-35eb3238ec90',
        'X-Participant-Name': 'Test%20Participant',
      });
      response.end(current.snapshot);
      return;
    }
    if (request.method !== 'PUT' || request.headers['if-match'] !== String(current.revision)) {
      response.writeHead(409).end();
      return;
    }
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const next = { snapshot: Buffer.concat(chunks), revision: current.revision + 1 };
    persisted.set(id, next);
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ revision: next.revision }));
  });
  api.listen(0, '127.0.0.1');
  await once(api, 'listening');
  return {
    api,
    persisted,
    get expiredRequests() {
      return expiredRequests;
    },
    url: `http://127.0.0.1:${api.address().port}`,
  };
}

async function startCollaboration(apiUrl) {
  const port = await freePort();
  const child = spawn('node', ['--import', 'tsx', 'src/server.ts'], {
    cwd: new URL('../../../services/collaboration/', import.meta.url),
    env: {
      ...process.env,
      NODE_ENV: 'test',
      COLLABORATION_API_URL: apiUrl,
      COLLABORATION_GRANT_SECRET: secret,
      COLLABORATION_HOST: '127.0.0.1',
      COLLABORATION_PORT: String(port),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const output = [];
  child.stdout.on('data', (chunk) => output.push(String(chunk)));
  child.stderr.on('data', (chunk) => output.push(String(chunk)));
  try {
    await waitFor(async () => {
      if (child.exitCode !== null) return false;
      try {
        await fetch(`http://127.0.0.1:${port}`);
        return true;
      } catch {
        return false;
      }
    });
  } catch {
    child.kill('SIGKILL');
    throw new Error(`Collaboration service failed to start: ${output.join('')}`);
  }
  return {
    child,
    url: `ws://127.0.0.1:${port}`,
    async stop() {
      if (child.exitCode !== null) return;
      child.kill('SIGTERM');
      await Promise.race([once(child, 'exit'), delay(5_000).then(() => child.kill('SIGKILL'))]);
    },
  };
}

function token(readOnly = false, expiresAt = Date.now() + 90_000) {
  const header = Buffer.from(
    JSON.stringify({ documentId, generation: 1, readOnly, expiresAt }),
    'utf8',
  ).toString('base64url');
  return `${header}.integration-signature`;
}

async function connect(
  serverUrl,
  document,
  readOnly = false,
  expiresAt,
  { onAuthenticationFailed, onStatus, onClose } = {},
) {
  let resolveSynced;
  let rejectSynced;
  const synced = new Promise((resolve, reject) => {
    resolveSynced = resolve;
    rejectSynced = reject;
  });
  const provider = new HocuspocusProvider({
    url: serverUrl,
    name: `${documentId}:1`,
    document,
    token: token(readOnly, expiresAt),
    onSynced: ({ state }) => {
      if (state) resolveSynced();
    },
    onAuthenticationFailed: (event) => {
      onAuthenticationFailed?.(event);
      rejectSynced(new Error('Collaboration auth failed.'));
    },
    onStatus: ({ status }) => onStatus?.(status),
    onClose: (event) => onClose?.(event),
  });
  provider.connect();
  await Promise.race([
    synced,
    delay(10_000).then(() => {
      throw new Error('Timed out waiting for a synced collaboration provider.');
    }),
  ]);
  return provider;
}

test('two web clients sync, persist, enforce server read-only, and recover after restart', async () => {
  const { api, persisted, url: apiUrl } = await startApi();
  let collaboration = await startCollaboration(apiUrl);
  const firstDoc = new Y.Doc();
  const secondDoc = new Y.Doc();
  const readOnlyDoc = new Y.Doc();
  let first;
  let second;
  let readOnly;
  try {
    [first, second] = await Promise.all([
      connect(collaboration.url, firstDoc),
      connect(collaboration.url, secondDoc),
    ]);
    first.awareness.setLocalStateField('user', {
      id: 'spoofed-user',
      name: 'Impersonator',
      color: 'red',
    });
    await waitFor(() =>
      Array.from(second.awareness.getStates().values()).some(
        (state) => state.user?.name === 'Test Participant',
      ),
    );
    expect(
      Array.from(second.awareness.getStates().values()).some(
        (state) => state.user?.name === 'Impersonator',
      ),
    ).toBe(false);

    firstDoc.getText('notes').insert(0, 'host');
    secondDoc.getText('notes').insert(0, 'participant');
    await waitFor(() => {
      const firstText = firstDoc.getText('notes').toString();
      const secondText = secondDoc.getText('notes').toString();
      return (
        firstText === secondText && firstText.includes('host') && firstText.includes('participant')
      );
    });
    const finalNotes = firstDoc.getText('notes').toString();
    await waitFor(() => (persisted.get(documentId)?.revision ?? 0) > 0);

    readOnly = await connect(collaboration.url, readOnlyDoc, true);
    readOnlyDoc.getText('notes').insert(0, 'unauthorized ');
    await delay(1_000);
    expect(secondDoc.getText('notes').toString()).toBe(finalNotes);

    first.destroy();
    second.destroy();
    readOnly.destroy();
    first = undefined;
    second = undefined;
    readOnly = undefined;
    await collaboration.stop();
    collaboration = await startCollaboration(apiUrl);
    const recoveredDoc = new Y.Doc();
    const recovered = await connect(collaboration.url, recoveredDoc);
    try {
      expect(recoveredDoc.getText('notes').toString()).toBe(finalNotes);
    } finally {
      recovered.destroy();
      recoveredDoc.destroy();
    }
  } finally {
    first?.destroy();
    second?.destroy();
    readOnly?.destroy();
    firstDoc.destroy();
    secondDoc.destroy();
    readOnlyDoc.destroy();
    await collaboration.stop();
    await new Promise((resolve, reject) =>
      api.close((error) => (error ? reject(error) : resolve())),
    );
  }
}, 30_000);

test('an expired collaboration grant closes its established socket and cannot reconnect', async () => {
  const access = await startApi();
  const { api, url: apiUrl } = access;
  const collaboration = await startCollaboration(apiUrl);
  const doc = new Y.Doc();
  let provider;
  try {
    let resolveClosed;
    const socketClosed = new Promise((resolve) => {
      resolveClosed = resolve;
    });
    provider = await connect(collaboration.url, doc, false, Date.now() + 1_000, {
      onClose: resolveClosed,
    });
    await Promise.race([
      socketClosed,
      delay(5_000).then(() => {
        throw new Error('Expired grant did not close its established socket.');
      }),
    ]);
    const staleDoc = new Y.Doc();
    await expect(connect(collaboration.url, staleDoc, false, Date.now() - 1)).rejects.toThrow(
      'Collaboration auth failed.',
    );
    expect(access.expiredRequests).toBeGreaterThan(0);
    staleDoc.destroy();
  } finally {
    provider?.destroy();
    doc.destroy();
    await collaboration.stop();
    await new Promise((resolve, reject) =>
      api.close((error) => (error ? reject(error) : resolve())),
    );
  }
}, 30_000);

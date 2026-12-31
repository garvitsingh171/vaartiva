import assert from 'node:assert/strict';
import test from 'node:test';
import { randomBytes } from 'node:crypto';
import { ConnectorRegistry, authorizeConnectorAgent } from '../src/modules/integration/registry.js';
import {
  referenceDefinition,
  buildReferenceProposal,
} from '../src/modules/integration/reference.js';
import { canonicalJson, proposalDigest } from '../src/modules/integration/integrity.js';
import { CredentialStore, type CredentialContext } from '../src/modules/integration/credentials.js';

test('registry validates pinned schemas, versions, effects, duplicates and disabled definitions', () => {
  const r = new ConnectorRegistry();
  r.register(referenceDefinition, buildReferenceProposal);
  assert.throws(() => r.register(referenceDefinition));
  assert.throws(() => r.resolve('synthetic-notes', '2'));
  assert.throws(() => r.capability('synthetic-notes', '1.0.0', 'unknown'));
  r.validate('synthetic-notes', 'notes.draft', 'input', { title: 'Test', body: 'Synthetic' });
  assert.throws(() =>
    r.validate('synthetic-notes', 'notes.draft', 'input', {
      title: 'Test',
      body: 'Synthetic',
      token: 'secret',
    }),
  );
  const d = r.resolve('synthetic-notes', '1.0.0');
  d.enabled = false;
  assert.equal(r.resolve('synthetic-notes', '1.0.0').enabled, true);
  const off = new ConnectorRegistry();
  off.register({ ...referenceDefinition, enabled: false });
  assert.throws(() => off.resolve('synthetic-notes', '1.0.0'));
  const asynchronous = structuredClone(referenceDefinition);
  asynchronous.capabilities[0]!.inputSchema = {
    ...asynchronous.capabilities[0]!.inputSchema,
    $async: true,
  };
  assert.throws(() => new ConnectorRegistry().register(asynchronous));
  const bad = structuredClone(referenceDefinition);
  bad.capabilities[1]!.approval = 'none';
  assert.throws(() => new ConnectorRegistry().register(bad));
  const action = r.buildProposal(
    'synthetic-notes',
    '1.0.0',
    { candidates: [{ title: 'Synthetic', proposed_decision: 'Exact action' }] },
    0,
  );
  assert.deepEqual(action, {
    capabilityId: 'notes.draft',
    payload: { title: 'Synthetic', body: 'Exact action' },
  });
  assert.throws(() => r.buildProposal('synthetic-notes', '1.0.0', { candidates: [] }, 0));
  const c = r.capability('synthetic-notes', '1.0.0', 'notes.draft');
  authorizeConnectorAgent('decision-analyst', '1.0.0', 'decision_analysis', c);
  assert.throws(() => authorizeConnectorAgent('knowledge-specialist', '1.0.0', 'knowledge', c));
  assert.throws(() => authorizeConnectorAgent('decision-analyst', '2', 'decision_analysis', c));
  assert.throws(() => authorizeConnectorAgent('__proto__', '1.0.0', 'decision_analysis', c));
});
test('canonical JSON preserves semantics and rejects unsupported values', () => {
  assert.equal(canonicalJson({ b: [2, null], a: 'é' }), '{"a":"é","b":[2,null]}');
  assert.equal(canonicalJson({ b: 1, a: 2 }), canonicalJson({ a: 2, b: 1 }));
  for (const v of [
    undefined,
    NaN,
    Infinity,
    0.1,
    Number.MAX_SAFE_INTEGER + 1,
    new Date(),
    { a: undefined },
    '\ud800',
    Array(2),
  ])
    assert.throws(() => canonicalJson(v));
  assert.notEqual(canonicalJson({ a: null }), canonicalJson({}));
  assert.notEqual(canonicalJson([1, 2]), canonicalJson([2, 1]));
  const e = { schemaVersion: 1, id: 'synthetic' } as Parameters<typeof proposalDigest>[0];
  assert.match(proposalDigest(e), /^sha256:v1:[a-f0-9]{64}$/);
  assert.notEqual(proposalDigest(e), proposalDigest({ ...e, id: 'other' }));
});
test('credential encryption binds context, authenticates contents and supports key rotation', () => {
  const old = randomBytes(32),
    next = randomBytes(32);
  const store = new CredentialStore('old', new Map([['old', old]]));
  const context: CredentialContext = {
    workspaceId: 'w',
    ownerId: 'u',
    connectionId: 'c',
    connectorId: 'synthetic-notes',
    revision: 1,
    purpose: 'credential',
  };
  const sealed = store.seal({ accessToken: 'synthetic' }, context);
  assert.notEqual(sealed.nonce, store.seal({ accessToken: 'synthetic' }, context).nonce);
  assert.deepEqual(store.open(sealed, context), { accessToken: 'synthetic' });
  assert.throws(() => store.open(sealed, { ...context, ownerId: 'other' }));
  assert.throws(() =>
    store.open({ ...sealed, ciphertext: Buffer.from('modified').toString('base64') }, context),
  );
  assert.throws(() => new CredentialStore('missing', new Map()));
  const rotated = new CredentialStore(
    'new',
    new Map([
      ['old', old],
      ['new', next],
    ]),
  );
  assert.deepEqual(rotated.open(sealed, context), { accessToken: 'synthetic' });
  const resealed = rotated.seal(rotated.open(sealed, context) as object, context);
  assert.equal(resealed.keyId, 'new');
  assert.throws(() => new CredentialStore('new', new Map([['new', next]])).open(sealed, context));
});

test('connector HTTP boundary rejects anonymous, cross-origin and untrusted callback fields', async () => {
  const { default: express } = await import('express');
  const { default: request } = await import('supertest');
  const { createIntegrationRouter } = await import(
    '../src/modules/integration/integration.routes.js'
  );
  const { errorHandler } = await import('../src/middleware/error-handler.js');
  let signedIn = false;
  const auth = {
    api: {
      getSession: async () => ({
        headers: new Headers(),
        response: signedIn
          ? {
              user: { id: '11111111-1111-4111-8111-111111111112', emailVerified: true },
              session: { id: '11111111-1111-4111-8111-111111111113' },
            }
          : null,
      }),
    },
  } as unknown as import('../src/auth/auth.js').AuthInstance;
  const db = {
    user: { findUnique: async () => ({ lifecycleState: 'ACTIVE' }) },
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({ $queryRaw: async () => [], securityEvent: { create: async () => ({}) } }),
  } as unknown as import('../src/database/client.js').PrismaClient;
  const app = express();
  app.use(express.json());
  app.use(
    createIntegrationRouter({ auth, database: db, publicOrigin: 'https://app.example.test' }),
  );
  app.use(errorHandler);
  await request(app).get('/11111111-1111-4111-8111-111111111111/integrations').expect(401);
  signedIn = true;
  await request(app)
    .post('/11111111-1111-4111-8111-111111111111/integrations/callback')
    .set('Origin', 'https://evil.example.test')
    .send({})
    .expect(403);
  await request(app)
    .post('/11111111-1111-4111-8111-111111111111/integrations/callback')
    .set('Origin', 'https://app.example.test')
    .send({ redirectUri: 'https://evil.example.test' })
    .expect(400);
  await request(app)
    .post('/11111111-1111-4111-8111-111111111111/integrations/callback')
    .set('Origin', 'https://app.example.test')
    .send({
      attemptId: '11111111-1111-4111-8111-111111111114',
      state: 's'.repeat(43),
      decision: 'allow',
    })
    .expect(400);
});

test('reference provider validates code, PKCE, redirect, response scopes and sanitized errors', async () => {
  const { createHash } = await import('node:crypto');
  const { referenceLifecycle, referenceRedirectUri, validateCredential, providerOperation } =
    await import('../src/modules/integration/reference.js');
  const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
  const input = {
    code: 's'.repeat(43),
    expectedCodeHash: createHash('sha256').update('s'.repeat(43)).digest('hex'),
    verifier,
    challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    redirectUri: referenceRedirectUri,
    signal: new AbortController().signal,
  };
  const credential = await referenceLifecycle.exchange(input);
  assert.equal(
    validateCredential(credential, ['notes:read']).accessToken,
    'synthetic-fixture-only',
  );
  for (const wrong of [
    { code: 'x'.repeat(43) },
    { verifier: 'x'.repeat(43) },
    { redirectUri: 'https://evil.example.test' },
  ])
    await assert.rejects(referenceLifecycle.exchange({ ...input, ...wrong }));
  assert.throws(() =>
    validateCredential({ ...credential, scopes: ['notes:read'] }, ['notes:draft']),
  );
  await assert.rejects(
    providerOperation(async () => {
      throw new Error('raw-provider-secret');
    }),
    (e) => e instanceof Error && !e.message.includes('raw-provider-secret'),
  );
});

test('real connector setup distinguishes approval, provider credentials and sealed storage', async () => {
  const { connectorSetupIssue } = await import('../src/modules/integration/reference.js');
  const provider = {
    ...referenceDefinition,
    id: 'github',
    simulation: false,
    authentication: 'github-app' as const,
  };
  const env: NodeJS.ProcessEnv = {
    CONNECTOR_PROVIDER_MODE: 'live',
    CONNECTOR_REAL_READS_ENABLED: 'false',
  };
  assert.equal(connectorSetupIssue(provider, env), 'OPERATOR_APPROVAL_REQUIRED');
  env.CONNECTOR_REAL_READS_ENABLED = 'true';
  assert.equal(connectorSetupIssue(provider, env), 'CREDENTIALS_REQUIRED');
  Object.assign(env, {
    GITHUB_APP_ID: '1',
    GITHUB_APP_PRIVATE_KEY_FILE: '/unused/key',
    GITHUB_APP_CLIENT_ID: 'test',
    GITHUB_APP_CLIENT_SECRET: 'synthetic',
  });
  assert.equal(connectorSetupIssue(provider, env), 'KEY_STORE_REQUIRED');
  env.CONNECTOR_CREDENTIAL_KEY = randomBytes(32).toString('hex');
  assert.equal(connectorSetupIssue(provider, env), undefined);
  env.NODE_ENV = 'production';
  assert.equal(connectorSetupIssue(provider, env), 'KEY_STORE_REQUIRED');
  env.CONNECTOR_CREDENTIAL_ACTIVE_KEY_ID = 'v1';
  env.CONNECTOR_CREDENTIAL_KEYS = JSON.stringify({ v1: randomBytes(32).toString('hex') });
  assert.equal(connectorSetupIssue(provider, env), undefined);
  assert.equal(connectorSetupIssue({ ...provider, id: 'jira' }, env), 'OPERATOR_APPROVAL_REQUIRED');
});

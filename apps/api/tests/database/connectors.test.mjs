import assert from 'node:assert/strict';
import test from 'node:test';
import { randomBytes, randomUUID } from 'node:crypto';
import { discoveryFixture } from './discovery-fixture.mjs';
import { withAuthorizationContext } from '../../dist/database/authorization-context.js';
import {
  initiateConnection,
  completeConnection as exchangeConnection,
  grantReferenceCode,
  listConnections,
  revokeConnection,
} from '../../dist/modules/integration/integration.service.js';

async function completeConnection(db, p, w, id, state, decision = 'allow', adapter) {
  const code =
    decision === 'allow' ? (await grantReferenceCode(db, p, w, id, state)).code : undefined;
  return exchangeConnection(db, p, w, id, state, decision, code, adapter);
}
test(
  'connectors: restricted-role connection lifecycle, state replay, isolation and ciphertext cleanup',
  { timeout: 120000 },
  async (t) => {
    const f = await discoveryFixture(t),
      p = f.users[0],
      w = f.workspaceId;
    const env = {
      CONNECTORS_ENABLED: process.env.CONNECTORS_ENABLED,
      CONNECTOR_CREDENTIAL_KEY: process.env.CONNECTOR_CREDENTIAL_KEY,
    };
    Object.assign(process.env, {
      CONNECTORS_ENABLED: 'true',
      CONNECTOR_CREDENTIAL_KEY: randomBytes(32).toString('hex'),
    });
    t.after(() => {
      for (const [k, v] of Object.entries(env))
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
    });
    const a = await initiateConnection(f.db, p, w);
    await assert.rejects(completeConnection(f.db, f.users[1], w, a.attemptId, a.state, 'allow'));
    await assert.rejects(
      completeConnection(f.db, p, w, a.attemptId, randomBytes(32).toString('base64url'), 'allow'),
    );
    const { code } = await grantReferenceCode(f.db, p, w, a.attemptId, a.state);
    const outcomes = await Promise.allSettled([
      exchangeConnection(f.db, p, w, a.attemptId, a.state, 'allow', code),
      exchangeConnection(f.db, p, w, a.attemptId, a.state, 'allow', code),
    ]);
    assert.equal(outcomes.filter((r) => r.status === 'fulfilled').length, 1);
    const c = outcomes.find((r) => r.status === 'fulfilled').value.connection;
    assert.equal(c.status, 'CONNECTED');
    assert.equal(c.simulation, true);
    assert.equal('credential' in c, false);
    assert.equal((await listConnections(f.db, f.users[1], w)).connections.length, 0);
    await assert.rejects(revokeConnection(f.db, f.users[1], w, c.id));
    const stored = (
      await f.owner.query('SELECT credential FROM integration_connections WHERE id=$1', [c.id])
    ).rows[0].credential;
    assert.equal(JSON.stringify(stored).includes('synthetic-fixture-only'), false);
    await revokeConnection(f.db, p, w, c.id);
    assert.equal((await listConnections(f.db, p, w)).connections[0].status, 'REVOKED');
    assert.equal(
      (await f.owner.query('SELECT credential FROM integration_connections WHERE id=$1', [c.id]))
        .rows[0].credential,
      null,
    );
    const denied = await initiateConnection(f.db, p, w);
    assert.equal(
      (await completeConnection(f.db, p, w, denied.attemptId, denied.state, 'deny')).denied,
      true,
    );
    await assert.rejects(completeConnection(f.db, p, w, denied.attemptId, denied.state, 'allow'));
    await assert.rejects(
      withAuthorizationContext(f.db, { kind: 'registered', principal: p, workspaceId: w }, (tx) =>
        tx.integrationConnection.update({
          where: { id: c.id },
          data: { status: 'CONNECTED', authorizationRevision: { increment: 1 } },
        }),
      ),
    );
    await assert.rejects(listConnections(f.db, f.users[2], w));
    // Foreign-workspace/user inserts must fail under the actual runtime RLS identity.
    await assert.rejects(
      withAuthorizationContext(f.db, { kind: 'registered', principal: p, workspaceId: w }, (tx) =>
        tx.integrationConnection.create({
          data: {
            id: randomUUID(),
            workspaceId: w,
            ownerId: f.users[1].userId,
            connectorId: 'synthetic-notes',
            connectorVersion: '1.0.0',
            providerAccount: 'synthetic',
            scopes: [],
            status: 'CONNECTED',
          },
        }),
      ),
    );
  },
);

test(
  'connectors: exact proposal binding, immutable snapshots, concurrent decisions and revocation',
  { timeout: 120000 },
  async (t) => {
    const { transcriptionFixture } = await import('./transcription-fixture.mjs');
    const { seedKnowledge } = await import('./discovery-fixture.mjs');
    const { queueAgent, processAgent } = await import(
      '../../dist/modules/meeting/agent-execution.service.js'
    );
    const {
      createProposal,
      decideProposal,
      listProposals,
      readReferenceNote,
      validateApprovedProposal,
    } = await import('../../dist/modules/integration/proposal.service.js');
    const f = await transcriptionFixture(t),
      p = f.users[0],
      w = f.workspaceId;
    const saved = {};
    for (const key of [
      'CONNECTORS_ENABLED',
      'CONNECTOR_CREDENTIAL_KEY',
      'AGENTS_ENABLED',
      'ASSISTANT_PROVIDER',
    ])
      saved[key] = process.env[key];
    Object.assign(process.env, {
      CONNECTORS_ENABLED: 'true',
      CONNECTOR_CREDENTIAL_KEY: randomBytes(32).toString('hex'),
      AGENTS_ENABLED: 'true',
      ASSISTANT_PROVIDER: 'mock',
    });
    t.after(() => {
      for (const [k, v] of Object.entries(saved))
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
    });
    const source = await seedKnowledge(f, { text: 'Synthetic budget policy', title: 'budget' });
    await f.owner.query(
      "UPDATE knowledge_scopes SET meeting_id=$1,visibility='MEETING' WHERE id=$2",
      [f.meetingId, source.scopeId],
    );
    const execution = await queueAgent(
      f.db,
      p,
      { workspaceId: w, meetingId: f.meetingId },
      'decision-analyst',
      'budget',
    );
    await processAgent(f.db, p, w, execution.id, async () => ({
      output: { candidates: [], limitations: ['Synthetic advisory analysis only'] },
      usage: null,
    }));
    const a = await initiateConnection(f.db, p, w);
    const { connection: c } = await completeConnection(f.db, p, w, a.attemptId, a.state, 'allow');
    const input = {
      connectionId: c.id,
      executionId: execution.id,
      requestId: randomUUID(),
      capabilityId: 'notes.draft',
      payload: { title: 'Synthetic budget', body: 'Review a synthetic note' },
    };
    const [one, two] = await Promise.all([
      createProposal(f.db, p, w, input),
      createProposal(f.db, p, w, input),
    ]);
    assert.equal(one.id, two.id);
    assert.equal(one.executed, false);
    await assert.rejects(
      createProposal(f.db, p, w, { ...input, payload: { ...input.payload, body: 'Changed' } }),
    );
    await assert.rejects(
      createProposal(f.db, f.users[1], w, { ...input, requestId: randomUUID() }),
    );
    assert.equal((await listProposals(f.db, f.users[1], w)).proposals.length, 0);
    await assert.rejects(
      f.owner.query(
        "UPDATE connector_action_proposals SET envelope=jsonb_set(envelope,'{payload,title}','\"Changed\"') WHERE id=$1",
        [one.id],
      ),
    );
    await assert.rejects(
      decideProposal(f.db, p, w, one.id, 'sha256:v1:' + '0'.repeat(64), 'APPROVED'),
    );
    await assert.rejects(decideProposal(f.db, f.users[1], w, one.id, one.digest, 'APPROVED'));
    const decisions = await Promise.allSettled([
      decideProposal(f.db, p, w, one.id, one.digest, 'APPROVED'),
      decideProposal(f.db, p, w, one.id, one.digest, 'REJECTED'),
    ]);
    assert.equal(
      decisions.filter((x) => x.status === 'fulfilled').length,
      1,
      decisions.map((x) => x.reason?.stack ?? x.status).join('\n'),
    );
    assert.equal(decisions.find((x) => x.status === 'fulfilled').value.executed, false);
    await assert.rejects(decideProposal(f.db, p, w, one.id, one.digest, 'APPROVED'));
    const terminal = decisions.find((x) => x.status === 'fulfilled').value;
    if (terminal.status === 'APPROVED')
      assert.equal(
        (await validateApprovedProposal(f.db, p, w, one.id, one.digest)).readyForExecution,
        true,
      );
    const changedDraft = await createProposal(f.db, p, w, {
      ...input,
      requestId: randomUUID(),
      payload: { ...input.payload, body: 'Materially changed action' },
    });
    assert.notEqual(changedDraft.digest, one.digest);
    assert.equal(changedDraft.status, 'PENDING');
    const reader = await queueAgent(
      f.db,
      p,
      { workspaceId: w, meetingId: f.meetingId },
      'knowledge-specialist',
      'budget',
    );
    await processAgent(f.db, p, w, reader.id, async () => ({
      output: {
        status: 'answered',
        claims: [{ text: 'Synthetic budget policy', evidence: ['source-0'] }],
        limitations: [],
      },
      usage: null,
    }));
    const note = await readReferenceNote(f.db, p, w, c.id, reader.id);
    assert.match(note.text, /Synthetic reference note/);
    await assert.rejects(readReferenceNote(f.db, f.users[1], w, c.id, reader.id));
    await assert.rejects(readReferenceNote(f.db, p, w, c.id, execution.id));
    const pending = await createProposal(f.db, p, w, { ...input, requestId: randomUUID() });
    await revokeConnection(f.db, p, w, c.id);
    await assert.rejects(validateApprovedProposal(f.db, p, w, one.id, one.digest));
    await assert.rejects(decideProposal(f.db, p, w, pending.id, pending.digest, 'APPROVED'));
    assert.equal(
      (await listProposals(f.db, p, w)).proposals.find((x) => x.id === pending.id).status,
      'INVALIDATED',
    );
  },
);

test(
  'connectors: refresh leases, revocation fencing, encrypted rotation, failure handling and privacy cleanup',
  { timeout: 120000 },
  async (t) => {
    const f = await discoveryFixture(t),
      p = f.users[0],
      w = f.workspaceId;
    const { refreshConnection, rotateConnectionCredential } = await import(
      '../../dist/modules/integration/credential-lifecycle.js'
    );
    const { referenceLifecycle, ConnectorProviderError } = await import(
      '../../dist/modules/integration/reference.js'
    );
    const { credentialStore } = await import('../../dist/modules/integration/credentials.js');
    const { context } = await import('../../dist/modules/integration/integration-context.js');
    const saved = Object.fromEntries(
      [
        'CONNECTORS_ENABLED',
        'CONNECTOR_CREDENTIAL_KEY',
        'CONNECTOR_CREDENTIAL_KEYS',
        'CONNECTOR_CREDENTIAL_ACTIVE_KEY_ID',
      ].map((k) => [k, process.env[k]]),
    );
    const oldKey = randomBytes(32).toString('hex');
    Object.assign(process.env, { CONNECTORS_ENABLED: 'true', CONNECTOR_CREDENTIAL_KEY: oldKey });
    delete process.env.CONNECTOR_CREDENTIAL_KEYS;
    delete process.env.CONNECTOR_CREDENTIAL_ACTIVE_KEY_ID;
    t.after(() => {
      for (const [k, v] of Object.entries(saved))
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
    });
    const connect = async () => {
      const a = await initiateConnection(f.db, p, w);
      return (await completeConnection(f.db, p, w, a.attemptId, a.state)).connection;
    };
    const c = await connect();
    const read = async (id) =>
      (
        await f.owner.query(
          'SELECT credential,credential_version,authorization_revision,status,refresh_lease FROM integration_connections WHERE id=$1',
          [id],
        )
      ).rows[0];
    let started, release;
    const began = new Promise((r) => (started = r)),
      wait = new Promise((r) => (release = r));
    let calls = 0;
    const delayed = {
      ...referenceLifecycle,
      refresh: async (credential) => {
        calls++;
        started();
        await wait;
        return {
          ...credential,
          refreshToken: undefined,
          expiresAt: new Date(Date.now() + 3600000).toISOString(),
        };
      },
    };
    const refreshing = refreshConnection(f.db, p, w, c.id, delayed);
    await began;
    await assert.rejects(
      refreshConnection(f.db, p, w, c.id, delayed),
      (e) => e.code === 'REFRESH_IN_PROGRESS',
    );
    release();
    await refreshing;
    assert.equal(calls, 1);
    let row = await read(c.id);
    assert.equal(row.credential_version, 2);
    assert.equal(row.authorization_revision, 1);
    const secret = credentialStore().open(row.credential, context(w, p, c.id, 2));
    assert.equal(secret.refreshToken, 'synthetic-refresh-v1');
    await f.owner.query(
      "UPDATE integration_connections SET expires_at=clock_timestamp()-interval '1 minute' WHERE id=$1",
      [c.id],
    );
    await refreshConnection(f.db, p, w, c.id);
    row = await read(c.id);
    assert.equal(row.credential_version, 3);
    const rotatedKey = randomBytes(32).toString('hex');
    process.env.CONNECTOR_CREDENTIAL_KEYS = JSON.stringify({
      'local-v1': oldKey,
      next: rotatedKey,
    });
    process.env.CONNECTOR_CREDENTIAL_ACTIVE_KEY_ID = 'next';
    await rotateConnectionCredential(f.db, p, w, c.id);
    row = await read(c.id);
    assert.equal(row.credential.keyId, 'next');
    assert.equal(row.credential_version, 4);
    assert.equal(
      credentialStore().open(row.credential, context(w, p, c.id, 4)).accessToken,
      'synthetic-fixture-only',
    );
    process.env.CONNECTOR_CREDENTIAL_KEYS = JSON.stringify({ 'local-v1': oldKey });
    process.env.CONNECTOR_CREDENTIAL_ACTIVE_KEY_ID = 'local-v1';
    await assert.rejects(
      rotateConnectionCredential(f.db, p, w, c.id),
      (e) => e.code === 'CREDENTIAL_UNAVAILABLE',
    );
    process.env.CONNECTOR_CREDENTIAL_KEYS = JSON.stringify({
      'local-v1': oldKey,
      next: rotatedKey,
    });
    process.env.CONNECTOR_CREDENTIAL_ACTIVE_KEY_ID = 'next';
    // A transient failure releases its lease and preserves usable authorization.
    await assert.rejects(
      refreshConnection(f.db, p, w, c.id, {
        ...referenceLifecycle,
        refresh: async () => {
          throw new ConnectorProviderError('UNAVAILABLE');
        },
      }),
    );
    assert.equal((await read(c.id)).status, 'CONNECTED');
    assert.equal((await read(c.id)).refresh_lease, null);
    // Stale provider results cannot restore locally revoked credentials.
    let begun, finish;
    const begunP = new Promise((r) => (begun = r)),
      hold = new Promise((r) => (finish = r));
    const stale = refreshConnection(f.db, p, w, c.id, {
      ...referenceLifecycle,
      refresh: async (credential) => {
        begun();
        await hold;
        return { ...credential, expiresAt: new Date(Date.now() + 3600000).toISOString() };
      },
    });
    await begunP;
    const revocation = await revokeConnection(f.db, p, w, c.id, {
      ...referenceLifecycle,
      revoke: async () => {
        throw new ConnectorProviderError('UNAVAILABLE');
      },
    });
    assert.equal(revocation.providerRevocation, 'FAILED');
    finish();
    await assert.rejects(stale);
    row = await read(c.id);
    assert.equal(row.status, 'REVOKED');
    assert.equal(row.credential, null);
    const permanent = await connect();
    await assert.rejects(
      refreshConnection(f.db, p, w, permanent.id, {
        ...referenceLifecycle,
        refresh: async () => {
          throw new ConnectorProviderError('REAUTHORIZATION_REQUIRED');
        },
      }),
    );
    assert.equal((await read(permanent.id)).status, 'REAUTHORIZATION_REQUIRED');
    const active = await connect();
    // Export uses a leased privacy function and never includes sealed data.
    const exportId = randomUUID(),
      lease = randomUUID(),
      key = `privacy-exports/${p.userId}/${exportId}/${randomUUID()}.zip`;
    await f.owner.query(
      "INSERT INTO data_export_requests(id,user_id,status,object_key,object_keys,lease_token,lease_until) VALUES($1,$2,'PROCESSING',$3,ARRAY[$3],$4,clock_timestamp()+interval '1 minute')",
      [exportId, p.userId, key, lease],
    );
    const exported = (
      await f.worker.query('SELECT vaartiva_connector_export($1,$2) AS connections', [
        exportId,
        lease,
      ])
    ).rows[0].connections;
    assert.ok(exported.some((x) => x.id === active.id));
    assert.equal(JSON.stringify(exported).includes('ciphertext'), false);
    assert.equal(JSON.stringify(exported).includes('synthetic-fixture-only'), false);
    await assert.rejects(
      f.worker.query('SELECT vaartiva_connector_export($1,$2)', [exportId, randomUUID()]),
    );
    const n = (await f.worker.query('SELECT vaartiva_connector_cleanup_attempts() AS n')).rows[0].n;
    assert.ok(n >= 3);
    await f.owner.query(
      "UPDATE users SET lifecycle_state='DELETION_PENDING',deletion_requested_at=clock_timestamp() WHERE id=$1",
      [p.userId],
    );
    assert.equal((await read(active.id)).credential, null);
    assert.equal((await read(active.id)).status, 'REVOKED');
    await assert.rejects(listConnections(f.db, p, w));
  },
);

test(
  'connectors: wrong session/provider/redirect, expired state, partial scopes and exchange failure consume safely',
  { timeout: 120000 },
  async (t) => {
    const f = await discoveryFixture(t),
      p = f.users[0],
      w = f.workspaceId;
    const { referenceLifecycle, ConnectorProviderError } = await import(
      '../../dist/modules/integration/reference.js'
    );
    const saved = {
      CONNECTORS_ENABLED: process.env.CONNECTORS_ENABLED,
      CONNECTOR_CREDENTIAL_KEY: process.env.CONNECTOR_CREDENTIAL_KEY,
    };
    Object.assign(process.env, {
      CONNECTORS_ENABLED: 'true',
      CONNECTOR_CREDENTIAL_KEY: randomBytes(32).toString('hex'),
    });
    t.after(() => {
      for (const [k, v] of Object.entries(saved))
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
    });
    const a = await initiateConnection(f.db, p, w);
    const session = randomUUID();
    await f.owner.query(
      "INSERT INTO auth_sessions(id,user_id,token,expires_at) VALUES($1,$2,$3,clock_timestamp()+interval '1 day')",
      [session, p.userId, randomUUID()],
    );
    await assert.rejects(
      grantReferenceCode(f.db, { ...p, sessionId: session }, w, a.attemptId, a.state),
    );
    const { code } = await grantReferenceCode(f.db, p, w, a.attemptId, a.state);
    await assert.rejects(
      exchangeConnection(
        f.db,
        p,
        w,
        a.attemptId,
        a.state,
        'allow',
        randomBytes(32).toString('base64url'),
      ),
    );
    await assert.rejects(
      exchangeConnection(f.db, p, w, a.attemptId, a.state, 'allow', code, {
        ...referenceLifecycle,
        exchange: async () => {
          throw new ConnectorProviderError('UNAVAILABLE');
        },
      }),
    );
    await assert.rejects(exchangeConnection(f.db, p, w, a.attemptId, a.state, 'allow', code));
    const consumed = (
      await f.owner.query(
        'SELECT sealed,code_hash FROM integration_authorization_attempts WHERE id=$1',
        [a.attemptId],
      )
    ).rows[0];
    assert.deepEqual(consumed.sealed, {});
    assert.equal(consumed.code_hash, null);
    const partial = await initiateConnection(f.db, p, w);
    await assert.rejects(
      completeConnection(f.db, p, w, partial.attemptId, partial.state, 'allow', {
        ...referenceLifecycle,
        exchange: async (input) => ({
          ...(await referenceLifecycle.exchange(input)),
          scopes: ['notes:read'],
        }),
      }),
    );
    assert.equal((await listConnections(f.db, p, w)).connections.length, 0);
    // Build synthetic provider mix-up/redirect/expiry fixtures without mutating protected attempts.
    const original = await initiateConnection(f.db, p, w);
    for (const [connector, redirect, expired] of [
      ['wrong-provider', 'https://synthetic.invalid/vaartiva/callback', false],
      ['synthetic-notes', 'https://evil.example.test', false],
      ['synthetic-notes', 'https://synthetic.invalid/vaartiva/callback', true],
    ]) {
      const id = randomUUID();
      await f.owner.query(
        "INSERT INTO integration_authorization_attempts(id,workspace_id,owner_id,session_id,state_hash,challenge,sealed,expires_at,connector_id,redirect_uri) SELECT $1,workspace_id,owner_id,session_id,encode(sha256($2::bytea),'hex'),challenge,sealed,CASE WHEN $5 THEN clock_timestamp()-interval '1 minute' ELSE expires_at END,$3,$4 FROM integration_authorization_attempts WHERE id=$6",
        [id, Buffer.from(id), connector, redirect, expired, original.attemptId],
      );
      await assert.rejects(exchangeConnection(f.db, p, w, id, id, 'deny'));
    }
    const separate = await initiateConnection(f.db, p, w);
    const c = (await completeConnection(f.db, p, w, separate.attemptId, separate.state)).connection;
    // Membership loss destroys credential material before any stale operation can resume.
    await f.owner.query("UPDATE workspace_members SET role='OWNER' WHERE id=$1", [
      f.users[1].memberId,
    ]);
    await f.owner.query('UPDATE workspace_members SET removed_at=clock_timestamp() WHERE id=$1', [
      p.memberId,
    ]);
    assert.equal(
      (await f.owner.query('SELECT credential FROM integration_connections WHERE id=$1', [c.id]))
        .rows[0].credential,
      null,
    );
  },
);

test(
  'connectors: complete HTTP authorization-to-agent-proposal workflow, private decisions and source deletion',
  { timeout: 120000 },
  async (t) => {
    const { transcriptionFixture } = await import('./transcription-fixture.mjs');
    const { seedKnowledge } = await import('./discovery-fixture.mjs');
    const { queueAgent, processAgent } = await import(
      '../../dist/modules/meeting/agent-execution.service.js'
    );
    const { createIntegrationRouter } = await import(
      '../../dist/modules/integration/integration.routes.js'
    );
    const { createPrivateAssistantRouter } = await import(
      '../../dist/modules/meeting/private-assistant.routes.js'
    );
    const { createPrivateConversation, sendPrivateMessage } = await import(
      '../../dist/modules/meeting/private-assistant.service.js'
    );
    const { errorHandler } = await import('../../dist/middleware/error-handler.js');
    const { default: express } = await import('express');
    const { default: request } = await import('supertest');
    const f = await transcriptionFixture(t),
      p = f.users[0],
      w = f.workspaceId;
    const saved = Object.fromEntries(
      [
        'CONNECTORS_ENABLED',
        'CONNECTOR_CREDENTIAL_KEY',
        'AGENTS_ENABLED',
        'ASSISTANT_PROVIDER',
        'FACILITATION_ENABLED',
      ].map((k) => [k, process.env[k]]),
    );
    Object.assign(process.env, {
      CONNECTORS_ENABLED: 'true',
      CONNECTOR_CREDENTIAL_KEY: randomBytes(32).toString('hex'),
      AGENTS_ENABLED: 'true',
      ASSISTANT_PROVIDER: 'mock',
      FACILITATION_ENABLED: 'true',
    });
    t.after(() => {
      for (const [k, v] of Object.entries(saved))
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
    });
    const source = await seedKnowledge(f, { text: 'Synthetic budget policy', title: 'budget' });
    await f.owner.query(
      "UPDATE knowledge_scopes SET meeting_id=$1,visibility='MEETING' WHERE id=$2",
      [f.meetingId, source.scopeId],
    );
    const execution = await queueAgent(
      f.db,
      p,
      { workspaceId: w, meetingId: f.meetingId },
      'decision-analyst',
      'budget',
    );
    const candidate = {
      title: 'Synthetic decision',
      classification: 'proposal',
      owner: null,
      approval: 'unconfirmed',
      problem: 'A synthetic budget needs review',
      proposed_decision: 'Review this exact synthetic note.',
      alternatives: [],
      rationale: 'Synthetic evidence supports review',
      risks: [],
      assumptions: [],
      open_questions: [],
      evidence: ['source-0'],
    };
    await processAgent(f.db, p, w, execution.id, async () => ({
      output: { candidates: [candidate], limitations: ['Advisory synthetic fixture only'] },
      usage: null,
    }));
    const auth = {
      api: {
        getSession: async ({ headers }) => {
          const u = f.users[Number(headers.get('x-fixture-user') ?? 0)];
          return {
            headers: new Headers(),
            response: { user: { id: u.userId, emailVerified: true }, session: { id: u.sessionId } },
          };
        },
      },
    };
    const app = express();
    app.use(express.json());
    const deps = { auth, database: f.db, publicOrigin: 'http://app.test' };
    app.use('/workspaces', createIntegrationRouter(deps));
    app.use('/workspaces', createPrivateAssistantRouter(deps));
    app.use(errorHandler);
    const api = (path, body, actor = 0) => {
      const r =
        body === undefined
          ? request(app).get(`/workspaces/${w}/${path}`)
          : request(app).post(`/workspaces/${w}/${path}`).send(body);
      return r.set('Origin', 'http://app.test').set('x-fixture-user', String(actor));
    };
    const a = (await api('integrations/authorize', {}).expect(201)).body;
    const { code } = (
      await api('integrations/grant', { attemptId: a.attemptId, state: a.state }).expect(200)
    ).body;
    const c = (
      await api('integrations/callback', {
        attemptId: a.attemptId,
        state: a.state,
        decision: 'allow',
        code,
      }).expect(200)
    ).body.connection;
    await api('integrations/callback', {
      attemptId: a.attemptId,
      state: a.state,
      decision: 'allow',
      code,
    }).expect(409);
    const input = {
      connectionId: c.id,
      executionId: execution.id,
      requestId: randomUUID(),
      candidateIndex: 0,
    };
    const proposal = (await api('action-proposals', input).expect(201)).body;
    assert.deepEqual(proposal.envelope.payload, {
      title: candidate.title,
      body: candidate.proposed_decision,
    });
    assert.equal(proposal.executed, false);
    assert.equal(
      (await api('action-proposals').expect(200)).headers['cache-control'],
      'private, no-store',
    );
    assert.deepEqual((await api('action-proposals', undefined, 1).expect(200)).body.proposals, []);
    await api(
      `action-proposals/${proposal.id}/decision`,
      { decision: 'APPROVED', digest: proposal.digest },
      1,
    ).expect(404);
    await api('action-proposals', { ...input, payload: { title: 'Untrusted override' } }).expect(
      400,
    );
    const approved = (
      await api(`action-proposals/${proposal.id}/decision`, {
        decision: 'APPROVED',
        digest: proposal.digest,
      }).expect(200)
    ).body;
    assert.equal(approved.status, 'APPROVED');
    assert.equal(approved.executed, false);
    await api(`action-proposals/${proposal.id}/decision`, {
      decision: 'APPROVED',
      digest: proposal.digest,
    }).expect(409);
    const metadata = (await api('integrations').expect(200)).body;
    assert.equal(JSON.stringify(metadata).includes('ciphertext'), false);
    assert.equal(JSON.stringify(metadata).includes('synthetic-fixture-only'), false);
    // Expiry is authoritative in SQL and produces a durable expiry audit.
    const { createProposal: makeExpiring } = await import(
      '../../dist/modules/integration/proposal.service.js'
    );
    const expired = await makeExpiring(
      f.db,
      p,
      w,
      {
        connectionId: c.id,
        executionId: execution.id,
        requestId: randomUUID(),
        capabilityId: 'notes.draft',
        payload: proposal.envelope.payload,
      },
      2000,
    );
    const expiredId = expired.id;
    await new Promise((resolve) => setTimeout(resolve, 2100));
    await api(`action-proposals/${expiredId}/decision`, {
      decision: 'APPROVED',
      digest: expired.digest,
    }).expect(409);
    assert.equal(
      (await api('action-proposals').expect(200)).body.proposals.find((x) => x.id === expiredId)
        .status,
      'EXPIRED',
    );
    const audits = (
      await f.owner.query('SELECT action FROM access_audits WHERE target_id=$1', [expiredId])
    ).rows.map((x) => x.action);
    assert.ok(audits.includes('connector.proposal.expired'));
    const security = (
      await f.owner.query(
        "SELECT count(*)::int AS n FROM security_events WHERE actor_user_id=$1 AND reason_code='CONNECTOR_ACCESS_DENIED'",
        [p.userId],
      )
    ).rows[0].n;
    assert.ok(security >= 2);
    // Real private-assistant snapshots accept the execution reference used by the shared action component.
    const conversation = await createPrivateConversation(
      f.db,
      p,
      { workspaceId: w, meetingId: f.meetingId, occurrenceId: null },
      randomUUID(),
    );
    const message = await sendPrivateMessage(
      f.db,
      p,
      w,
      conversation.id,
      randomUUID(),
      'budget',
      'decision-analyst',
    );
    const mid = (
      await f.owner.query(
        'SELECT execution_id FROM private_assistant_messages WHERE conversation_id=$1 AND id=$2',
        [conversation.id, message.id],
      )
    ).rows[0].execution_id;
    await processAgent(f.db, p, w, mid, async () => ({
      output: { candidates: [candidate], limitations: ['Synthetic advisory fixture'] },
      usage: null,
    }));
    const snapshot = (await api(`private-assistant/${conversation.id}`).expect(200)).body;
    const { validPrivateSnapshot } = await import('@vaartiva/contracts/private-assistant');
    assert.equal(validPrivateSnapshot(snapshot), true);
    assert.equal(snapshot.messages[0].executionId, mid);
    const privateProposal = (
      await api('action-proposals', { ...input, executionId: mid, requestId: randomUUID() }).expect(
        201,
      )
    ).body;
    await request(app)
      .delete(`/workspaces/${w}/private-assistant/${conversation.id}`)
      .set('Origin', 'http://app.test')
      .expect(200);
    assert.equal(
      (await api('action-proposals').expect(200)).body.proposals.some(
        (x) => x.id === privateProposal.id,
      ),
      false,
    );
    // Source lifecycle invalidates executions; the provenance FK erases derived proposal content.
    await f.owner.query('DELETE FROM agent_executions WHERE id=$1', [execution.id]);
    assert.equal(
      (
        await f.owner.query(
          'SELECT count(*)::int AS n FROM connector_action_proposals WHERE execution_id=$1',
          [execution.id],
        )
      ).rows[0].n,
      0,
    );
    assert.equal((await api('action-proposals').expect(200)).body.proposals.length, 0);
  },
);

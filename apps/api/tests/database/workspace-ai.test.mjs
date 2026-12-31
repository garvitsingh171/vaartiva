import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID, generateKeyPairSync, createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import supertest from 'supertest';
import { jwtVerify } from 'jose';
import { discoveryFixture } from './discovery-fixture.mjs';
import {
  attributedFixture,
  addTranscriptionGuest,
  transcriptionFixture,
} from './transcription-fixture.mjs';
import { assertAccessContract } from './access-contract.assert.mjs';
import { createWorkspaceRouters } from '../../dist/modules/workspace/workspace.routes.js';
import { createAssistantRouters } from '../../dist/modules/meeting/assistant.routes.js';
import { initializePersonalWorkspace } from '../../dist/modules/workspace/workspace.service.js';
import {
  saveWorkspaceAiSettings,
  workspaceAiSettings,
} from '../../dist/modules/workspace/workspace-ai.service.js';
import { withAuthorizationContext } from '../../dist/database/authorization-context.js';
import { assertRestrictedRuntime } from '../../dist/database/client.js';
import { correlateRequest } from '../../dist/middleware/request-context.js';
import { errorHandler } from '../../dist/middleware/error-handler.js';
import { configureLocalAi, localAiDeploymentConfig } from '../../scripts/configure-local-ai.mjs';

async function providers(t) {
  const dir = await mkdtemp(join(tmpdir(), 'vaartiva-ai-governance-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const keys = generateKeyPairSync('ed25519');
  const keyFile = join(dir, 'private.pem');
  await writeFile(keyFile, keys.privateKey.export({ type: 'pkcs8', format: 'pem' }));
  const env = {
    NODE_ENV: 'development',
    ASSISTANT_PROVIDER: 'mock',
    AI_LOCAL_SYNTHETIC_AUTHORIZATION: 'local-synthetic-only',
    AI_WORKER_INTERNAL_URL: 'http://worker.test',
    SERVICE_AUTH_KEY_ID: 'governance-test',
    SERVICE_AUTH_PRIVATE_KEY_FILE: keyFile,
    TRANSCRIPT_PRODUCER_KEY: 'synthetic-producer-key-at-least-32-chars',
    TRANSCRIPT_GRANT_SECRET: 'synthetic-grant-secret-at-least-32-chars',
    LIVEKIT_URL: 'ws://media.test',
    LIVEKIT_API_KEY: 'synthetic-key',
    LIVEKIT_API_SECRET: 'synthetic-media-secret-at-least-32-chars',
    LIVEKIT_DEPLOYMENT_MODE: 'self_hosted',
    LIVEKIT_INTERNAL_URL: 'ws://media.test',
  };
  const previous = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
  Object.assign(process.env, env);
  t.after(() => {
    for (const [key, value] of Object.entries(previous))
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
  });
  const state = { assistant: true, local: true, transcription: false, stagedOpenAI: false };
  const originalFetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (!String(url).startsWith('http://worker.test/')) {
      assert.ok(['127.0.0.1', 'localhost'].includes(new URL(url).hostname));
      return originalFetch(url, init);
    }
    assert.ok(url.startsWith('http://worker.test/internal/'));
    const token = init.headers.authorization.slice(7);
    const { payload } = await jwtVerify(token, keys.publicKey, {
      issuer: 'vaartiva-api',
      audience: 'vaartiva-ai-worker',
    });

    const speech = url.endsWith('/transcription/capabilities');
    assert.deepEqual(payload.scope, [speech ? 'transcription:manage' : 'assistant:manage']);
    if (url.endsWith('/assistant/start')) {
      assert.equal(payload.bodySha256, createHash('sha256').update(init.body).digest('hex'));
      await state.onStart?.(JSON.parse(init.body));
      return new Response('{}', { status: 202 });
    }
    return Response.json(
      speech
        ? {
            available: state.transcription,
            providerId: state.transcription ? 'deepgram' : null,
            configured: state.transcription,
            runtimeEnabled: state.transcription,
            regionalValidation: state.transcription,
            modelImprovementOptOut: state.transcription,
          }
        : state.stagedOpenAI
          ? {
              available: false,
              providerId: 'openai',
              model: 'gpt-6-luna',
              voiceRegion: 'eu',
              voiceAvailable: false,
              voiceConfigured: true,
              configured: true,
              runtimeEnabled: false,
            }
          : {
              available: state.assistant,
              providerId: 'mock-local',
              voiceAvailable: true,
              voiceConfigured: true,
              configured: true,
              runtimeEnabled: state.assistant,
              localSyntheticAuthorized: state.local,
              facilitationAvailable: false,
            },
    );
  });
  return state;
}

test(
  'AI settings HTTP: safe defaults, owner-only synthetic provisioning, RLS, CAS, audit, retention and revocation',
  { timeout: 120000 },
  async (t) => {
    const f = await discoveryFixture(t);
    const provider = await providers(t);
    await assertRestrictedRuntime(f.db);
    const auth = {
      api: {
        getSession: async ({ headers }) => {
          const index = Number(headers.get('x-test-user') ?? -1),
            user = f.users[index];
          return {
            headers: new Headers(),
            response: user
              ? { user: { id: user.userId, emailVerified: true }, session: { id: user.sessionId } }
              : null,
          };
        },
      },
    };
    const app = express();
    app.use(correlateRequest, express.json());
    app.use(
      '/api/business/workspaces',
      createWorkspaceRouters({ auth, database: f.db, publicOrigin: 'http://localhost:3000' })
        .workspace,
    );
    app.use(errorHandler);
    const http = supertest(app),
      path = `/api/business/workspaces/${f.workspaceId}/settings/ai`;
    const contract = '/workspaces/{workspaceId}/settings/ai';
    const get = (index = 0, url = path) => http.get(url).set('x-test-user', String(index));
    const patch = (body, index = 0, origin = 'http://localhost:3000') =>
      http.patch(path).set('x-test-user', String(index)).set('Origin', origin).send(body);
    const command = (expectedRevision, changes) => ({ expectedRevision, changes, confirmed: true });
    let result = await get();
    assertAccessContract(contract, 'get', result);
    assert.equal(result.status, 200);
    assert.equal(result.headers['cache-control'], 'private, no-store');
    assert.equal(result.body.revision, 0);
    assert.equal(result.body.status, 'MISSING');
    assert.equal(result.body.preferences.publicAiAllowed, false);
    assert.equal(result.body.canManage, true);
    provider.stagedOpenAI = true;
    const staged = await get();
    assertAccessContract(contract, 'get', staged);
    assert.equal(staged.body.providers.find((p) => p.id === 'openai').model, 'gpt-6-luna');
    for (const id of ['openai', 'deepgram-voice']) {
      const candidate = staged.body.providers.find((p) => p.id === id);
      assert.equal(candidate.configured, true);
      assert.equal(candidate.runtimeAvailable, false);
      assert.equal(candidate.approvalRequired, true);
    }
    assert.equal((await patch(command(0, { publicAiAllowed: true }))).status, 409);
    provider.stagedOpenAI = false;
    assert.equal(
      (await f.owner.query('SELECT count(*) FROM knowledge_governance_policies')).rows[0].count,
      '0',
    );
    assert.equal((await get(-1)).status, 401);
    assert.equal((await get(2)).status, 404);
    assert.equal((await get(1)).body.canManage, false);
    assert.equal((await patch(command(0, { publicAiAllowed: true }), 1)).status, 403);
    assert.equal((await patch(command(0, { publicAiAllowed: true }), 2)).status, 404);
    assert.equal(
      (await patch(command(0, { publicAiAllowed: true }), 0, 'http://evil.test')).status,
      403,
    );
    result = await patch(command(0, { publicAiAllowed: true }));
    assert.equal(result.status, 409, JSON.stringify(result.body)); // API env alone grants no deployment authority.
    const deploymentConfig = localAiDeploymentConfig({
      NODE_ENV: 'development',
      ASSISTANT_PROVIDER: 'mock',
      MIGRATION_DATABASE_URL: 'postgresql://vaartiva_local:synthetic@127.0.0.1:5433/vaartiva',
      AI_LOCAL_SYNTHETIC_AUTHORIZATION: 'local-synthetic-only',
      AI_LOCAL_SYNTHETIC_MAX_AGE_SECONDS: '3600',
    });
    const deployment = await f.owner.connect();
    try {
      await configureLocalAi(deployment, deploymentConfig);
    } finally {
      deployment.release();
    }
    provider.local = false;
    assert.equal((await patch(command(0, { publicAiAllowed: true }))).status, 409);
    provider.local = true;
    result = await patch(command(0, { publicAiAllowed: true }));
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assertAccessContract(contract, 'patch', result);
    assert.equal(result.body.revision, 1);
    assert.equal(result.body.status, 'LOCAL_SYNTHETIC');
    assert.equal(result.body.preferences.publicAiAllowed, true);
    assert.equal(result.body.preferences.liveTranscriptionAllowed, false);
    assert.equal(result.body.participantConsent, 'MEETING_SPECIFIC');
    assert.equal(result.body.processing, 'MEETING_SPECIFIC');
    assert.equal(
      (await f.owner.query('SELECT count(*) FROM meeting_processing_consents')).rows[0].count,
      '0',
    );
    const policy = (
      await f.owner.query('SELECT * FROM knowledge_governance_policies WHERE workspace_id=$1', [
        f.workspaceId,
      ])
    ).rows[0];
    assert.match(policy.approval_reference, new RegExp(`^local-synthetic:${f.users[0].userId}:`));
    assert.equal(policy.public_ai_provider_id, 'mock-local');
    assert.equal(JSON.stringify(result.body).includes(policy.approval_reference), false);
    const audit = (
      await f.owner.query("SELECT * FROM access_audits WHERE action='workspace.ai.updated'")
    ).rows[0];
    assert.equal(audit.actor_user_id, f.users[0].userId);
    assert.equal(audit.request_id, result.headers['x-request-id']);
    assert.equal(JSON.parse(audit.resulting_value).revision, 1);
    assert.equal((await patch(command(0, { publicAiAllowed: false }))).status, 409);
    assert.equal(
      (await patch({ ...command(1, { publicAiAllowed: false }), approvalReference: 'fabricated' }))
        .status,
      400,
    );
    assert.equal((await patch(command(1, { publicAiProviderId: 'google' }))).status, 400);
    assert.equal((await patch(command(1, { liveTranscriptionAllowed: true }))).status, 409);
    await assert.rejects(
      f.as(
        0,
        (tx) =>
          tx.$executeRaw`UPDATE knowledge_governance_policies SET live_transcription_allowed=true WHERE workspace_id=${f.workspaceId}::uuid`,
      ),
    );
    await assert.rejects(
      f.as(
        0,
        (tx) => tx.$executeRaw`UPDATE ai_deployment_authorizations SET max_age_seconds=86400`,
      ),
    );
    await assert.rejects(
      f.as(
        0,
        (tx) =>
          tx.$queryRaw`SELECT vaartiva_save_workspace_ai(${f.workspaceId}::uuid,1,'{"liveTranscriptionAllowed":true}'::jsonb,true,true)`,
      ),
    );
    // A normal organization admin is not implicitly an AI governance administrator.
    await f.owner.query("UPDATE workspace_members SET role='ADMIN' WHERE id=$1", [
      f.users[1].memberId,
    ]);
    assert.equal((await patch(command(1, { publicAiAllowed: false }), 1)).status, 403);
    assert.equal((await get(1, path + '/history')).status, 403);
    result = await get(0, path + '/history');
    assertAccessContract(contract + '/history', 'get', result);
    assert.deepEqual(result.body.changes[0].changedFields, ['publicAiAllowed']);
    await f.owner.query(
      "DELETE FROM auth_rate_limits WHERE key LIKE 'access:workspace-ai-write:%'",
    );
    // Competing owner writes have one commit. A no-op with the current revision is harmless.
    const racing = await Promise.all([
      patch(command(1, { publicAiMaxAgeSeconds: 1800 })),
      patch(command(1, { publicAiMaxAgeSeconds: 900 })),
    ]);
    assert.deepEqual(racing.map((r) => r.status).sort(), [200, 409]);
    let saved = (await get()).body;
    assert.equal(saved.revision, 2);
    assert.notEqual(saved.version, policy.version);
    assert.equal((await patch(command(2, { publicAiMaxAgeSeconds: 3601 }))).status, 400);
    const version = saved.version;
    const disabled = await patch(command(2, { publicAiAllowed: false }));
    assert.equal(disabled.status, 200);
    assert.equal(disabled.body.version, version); // Restriction need not invalidate unrelated consent.
    provider.assistant = false;
    assert.equal(
      (await patch(command(disabled.body.revision, { publicAiAllowed: true }))).status,
      409,
    );
    provider.assistant = true;
    const enabled = await patch(command(disabled.body.revision, { publicAiAllowed: true }));
    assert.equal(enabled.status, 200);
    assert.notEqual(enabled.body.version, disabled.body.version);
    // Removal revokes settings reads, history and writes at the database boundary.
    await f.owner.query('UPDATE workspace_members SET removed_at=clock_timestamp() WHERE id=$1', [
      f.users[1].memberId,
    ]);
    assert.equal((await get(1)).status, 404);
    assert.equal(
      (await patch(command(enabled.body.revision, { publicAiAllowed: false }), 1)).status,
      404,
    );
    // Personal owners use the same capability; no new policy is seeded on a read.
    const personalWorkspace = await initializePersonalWorkspace(f.db, f.users[2]);
    const personal = await get(2, `/api/business/workspaces/${personalWorkspace.id}/settings/ai`);
    assert.equal(personal.status, 200);
    assert.equal(personal.body.canManage, true);
    const own = await saveWorkspaceAiSettings(
      f.db,
      f.users[2],
      personalWorkspace.id,
      command(0, { publicAiAllowed: true }),
    );
    assert.equal(own.preferences.publicAiAllowed, true);
    const operator = await f.owner.connect();
    try {
      await configureLocalAi(operator, { enabled: true, age: 300 });
      const limited = await workspaceAiSettings(f.db, f.users[2], personalWorkspace.id);
      assert.equal(limited.approvedScope.publicAiMaxAgeSeconds, 300);
      assert.equal(limited.preferences.publicAiMaxAgeSeconds, 300);
      const grantLocked = Promise.withResolvers(),
        releaseGrant = Promise.withResolvers();
      const revocation = configureLocalAi(
        {
          query: async (sql, values) => {
            const result = await operator.query(sql, values);
            if (sql.includes('SET revoked_at=')) {
              grantLocked.resolve();
              await releaseGrant.promise;
            }
            return result;
          },
        },
        { enabled: false, age: 0 },
      );
      await grantLocked.promise;
      const racingOwnerSave = saveWorkspaceAiSettings(f.db, f.users[2], personalWorkspace.id, {
        expectedRevision: limited.revision,
        confirmed: true,
        changes: { publicAiVoiceAllowed: true },
      });
      // Let the owner reach its transaction while the deployment row is locked.
      await delay(40);
      releaseGrant.resolve();
      await revocation;
      await assert.rejects(racingOwnerSave, (error) => error.status === 409);
      const revoked = await workspaceAiSettings(f.db, f.users[2], personalWorkspace.id);
      assert.equal(revoked.preferences.publicAiAllowed, false);
      assert.equal(revoked.providers.find((p) => p.id === 'mock-local').approvalRequired, true);
    } finally {
      operator.release();
    }
  },
);

test(
  'governance changes preserve operator scope and consent history, fence active work and never extend retention',
  { timeout: 120000 },
  async (t) => {
    const f = await attributedFixture(t);
    const provider = await providers(t);
    provider.transcription = true;
    const guest = await addTranscriptionGuest(f);
    const guestContext = { kind: 'guest', principal: guest.principal };
    await assert.rejects(
      withAuthorizationContext(
        f.db,
        guestContext,
        (tx) =>
          tx.$queryRaw`SELECT vaartiva_save_workspace_ai(${f.workspaceId}::uuid,1,'{"publicAiAllowed":true}'::jsonb,true,true)`,
      ),
    );
    await f.owner.query(
      "UPDATE guest_identities SET status='REVOKED',revoked_at=clock_timestamp() WHERE id=$1",
      [guest.guestId],
    );
    // Owner connection represents a separately reviewed operator policy in this synthetic fixture.
    await f.owner.query(
      `UPDATE knowledge_governance_policies SET version='APPROVED-operator-synthetic',
    public_ai_allowed=true,public_ai_provider_id='mock-local',public_ai_max_age_seconds=3600,
    transcription_provider_id='deepgram',approval_scope=approval_scope||'{"publicAiAllowed":true,"publicAiMaxAgeSeconds":3600,"liveTranscriptionAllowed":true,"transcriptionMaxAgeSeconds":3600}'::jsonb
    WHERE workspace_id=$1`,
      [f.workspaceId],
    );
    const before = (
      await f.owner.query('SELECT * FROM knowledge_governance_policies WHERE workspace_id=$1', [
        f.workspaceId,
      ])
    ).rows[0];
    const status = await workspaceAiSettings(f.db, f.users[0], f.workspaceId);
    assert.equal(status.providers.find((p) => p.id === 'deepgram').runtimeAvailable, true);
    assert.equal(status.providers.find((p) => p.id === 'deepgram').approvalRequired, false);
    const consentId = randomUUID();
    await f.as(
      0,
      (tx) =>
        tx.$queryRaw`SELECT vaartiva_decide_processing_consent(${f.sessionId}::uuid,'LIVE_TRANSCRIPTION','GRANTED',${before.version},${consentId}::uuid,0::bigint)`,
    );
    const ledger = (await f.owner.query('SELECT * FROM meeting_processing_consents')).rows;
    // Install a connected synthetic session and pending interaction; no audio/provider call occurs.
    const state = await f.as(
      0,
      async (tx) =>
        (
          await tx.$queryRaw`SELECT vaartiva_request_ai(${f.sessionId}::uuid,${randomUUID()}::uuid,true) AS s`
        )[0].s,
    );
    const owner = randomUUID();
    await f.as(
      0,
      (tx) =>
        tx.$queryRaw`SELECT vaartiva_ai_heartbeat(${f.sessionId}::uuid,${state.dispatchId}::uuid,${state.generation}::integer,${owner}::uuid,false)`,
    );
    await f.as(
      0,
      (tx) =>
        tx.$queryRaw`SELECT vaartiva_ai_heartbeat(${f.sessionId}::uuid,${state.dispatchId}::uuid,${state.generation}::integer,${owner}::uuid,true)`,
    );
    const rid = randomUUID();
    await f.as(
      0,
      (tx) =>
        tx.$queryRaw`SELECT vaartiva_ai_enqueue(${f.sessionId}::uuid,${rid}::uuid,'Synthetic question')`,
    );
    const originalExpiry = (
      await f.owner.query('SELECT retain_until FROM meeting_ai_interactions WHERE id=$1', [rid])
    ).rows[0].retain_until;
    await f.owner.query(
      "UPDATE meeting_ai_interactions SET response='Synthetic held partial' WHERE id=$1",
      [rid],
    );
    await f.owner.query(
      "INSERT INTO retention_holds(category,resource_id,reason_code,approved_by,review_at,policy_version) VALUES('AI_INTERACTION',$1,'SYNTHETIC_REVIEW','synthetic-operator',clock_timestamp()+interval '1 day','SYNTHETIC-TEST')",
      [rid],
    );
    const shortened = await saveWorkspaceAiSettings(f.db, f.users[0], f.workspaceId, {
      expectedRevision: before.revision,
      confirmed: true,
      changes: { publicAiMaxAgeSeconds: 600, transcriptionMaxAgeSeconds: 600 },
    });
    assert.notEqual(shortened.version, before.version);
    assert.deepEqual(
      (await f.owner.query('SELECT * FROM meeting_processing_consents')).rows,
      ledger,
    );
    const after = (
      await f.owner.query('SELECT * FROM knowledge_governance_policies WHERE workspace_id=$1', [
        f.workspaceId,
      ])
    ).rows[0];
    assert.equal(after.approval_reference, before.approval_reference);
    assert.equal(after.notice, before.notice);
    assert.equal(after.transcript_indexing_allowed, before.transcript_indexing_allowed);
    const interaction = (
      await f.owner.query(
        'SELECT status,retain_until,response,invalidated_at FROM meeting_ai_interactions WHERE id=$1',
        [rid],
      )
    ).rows[0];
    assert.equal(interaction.status, 'CANCELLED');
    assert.equal(interaction.response, 'Synthetic held partial');
    assert.ok(interaction.invalidated_at);
    const heldHistory = await f.as(
      0,
      async (tx) =>
        (await tx.$queryRaw`SELECT vaartiva_ai_history(${f.sessionId}::uuid,NULL,NULL) AS items`)[0]
          .items,
    );
    assert.equal(heldHistory.find((item) => item.id === rid).response, null);
    assert.ok(interaction.retain_until < originalExpiry);
    const extended = await saveWorkspaceAiSettings(f.db, f.users[0], f.workspaceId, {
      expectedRevision: shortened.revision,
      confirmed: true,
      changes: { publicAiMaxAgeSeconds: 3600 },
    });
    assert.equal(
      (
        await f.owner.query('SELECT retain_until FROM meeting_ai_interactions WHERE id=$1', [rid])
      ).rows[0].retain_until.getTime(),
      interaction.retain_until.getTime(),
    );
    await assert.rejects(
      f.as(
        0,
        (tx) =>
          tx.$queryRaw`SELECT vaartiva_ai_heartbeat(${f.sessionId}::uuid,${state.dispatchId}::uuid,${state.generation}::integer,${owner}::uuid,true)`,
      ),
    );
    // Old consent cannot grant under the new version; withdrawal still appends normally.
    const receipt = await f.current(0);
    await f.as(
      0,
      (tx) =>
        tx.$queryRaw`SELECT vaartiva_decide_processing_consent(${f.sessionId}::uuid,'LIVE_TRANSCRIPTION','WITHDRAWN',${before.version},${randomUUID()}::uuid,${BigInt(receipt.revision)})`,
    );
    const withdrawnRevision = (await f.current(0)).revision;
    await assert.rejects(
      f.as(
        0,
        (tx) =>
          tx.$queryRaw`SELECT vaartiva_decide_processing_consent(${f.sessionId}::uuid,'LIVE_TRANSCRIPTION','GRANTED',${before.version},${randomUUID()}::uuid,${BigInt(withdrawnRevision)})`,
      ),
    );
    const disabled = await saveWorkspaceAiSettings(f.db, f.users[0], f.workspaceId, {
      expectedRevision: extended.revision,
      confirmed: true,
      changes: { publicAiAllowed: false, liveTranscriptionAllowed: false },
    });
    assert.equal(disabled.version, extended.version);
    assert.equal(
      (
        await f.owner.query(
          'SELECT transcription_requested FROM meeting_media_sessions WHERE id=$1',
          [f.sessionId],
        )
      ).rows[0].transcription_requested,
      false,
    );
    await assert.rejects(
      f.as(
        0,
        (tx) =>
          tx.$queryRaw`SELECT vaartiva_request_ai(${f.sessionId}::uuid,${randomUUID()}::uuid,true)`,
      ),
    );
    await assert.rejects(
      f.as(0, (tx) => tx.$queryRaw`SELECT vaartiva_set_transcription(${f.sessionId}::uuid,0,true)`),
    );
  },
);

test(
  'owner provisions mock policy through HTTP, adds AI, receives canonical mock reply and revokes the worker',
  { timeout: 120000 },
  async (t) => {
    const f = await discoveryFixture(t);
    const provider = await providers(t);
    const deployment = await f.owner.connect();
    try {
      await configureLocalAi(deployment, { enabled: true, age: 3600 });
    } finally {
      deployment.release();
    }
    const mid = randomUUID(),
      sid = randomUUID();
    await f.owner.query(
      "INSERT INTO meetings(id,workspace_id,created_by_membership_id,title,status,started_at) VALUES($1,$2,$3,'Synthetic settings acceptance','IN_PROGRESS',clock_timestamp())",
      [mid, f.workspaceId, f.users[0].memberId],
    );
    await f.owner.query(
      "INSERT INTO meeting_participants(workspace_id,meeting_id,workspace_member_id,role) VALUES($1,$2,$3,'HOST')",
      [f.workspaceId, mid, f.users[0].memberId],
    );
    await f.owner.query(
      'INSERT INTO meeting_media_sessions(id,workspace_id,meeting_id,room_name) VALUES($1,$2,$3,$4)',
      [sid, f.workspaceId, mid, `synthetic-governance-${sid}`],
    );
    const auth = {
      api: {
        getSession: async () => ({
          headers: new Headers(),
          response: {
            user: { id: f.users[0].userId, emailVerified: true },
            session: { id: f.users[0].sessionId },
          },
        }),
      },
    };
    const app = express();
    app.use(correlateRequest, express.json());
    app.use(
      '/api/business/workspaces',
      createWorkspaceRouters({ auth, database: f.db, publicOrigin: 'http://localhost:3000' })
        .workspace,
    );
    const assistants = createAssistantRouters({
      auth,
      database: f.db,
      publicOrigin: 'http://localhost:3000',
    });
    app.use('/api/business/meetings', assistants.meeting);
    app.use('/internal/assistant', assistants.internal);
    app.use(errorHandler);
    const server = createServer(app);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => new Promise((resolve) => server.close(resolve)));
    const origin = `http://127.0.0.1:${server.address().port}`;
    let child,
      childExit,
      errors = '';
    t.after(() => {
      if (child?.exitCode === null) child.kill('SIGTERM');
    });
    provider.onStart = (job) => {
      child = spawn(
        'uv',
        ['run', '--locked', '--no-sync', 'python', 'tests/workspace_ai_scenario.py'],
        {
          cwd: new URL('../../../../services/ai-worker', import.meta.url),
          env: {
            PATH: process.env.PATH,
            UV_CACHE_DIR: '/tmp/vaartiva-uv-cache',
            UV_OFFLINE: '1',
            PYTHONPATH: '.',
            ASSISTANT_API_URL: origin,
            TRANSCRIPT_PRODUCER_KEY: process.env.TRANSCRIPT_PRODUCER_KEY,
          },
          stdio: ['pipe', 'ignore', 'pipe'],
        },
      );
      child.stderr.on('data', (chunk) => {
        errors += chunk;
      });
      childExit = once(child, 'exit');
      child.stdin.end(JSON.stringify(job));
    };
    const http = supertest(app),
      policyPath = `/api/business/workspaces/${f.workspaceId}/settings/ai`,
      assistantPath = `/api/business/meetings/${mid}/assistant`;
    const enabled = await http
      .patch(policyPath)
      .set('Origin', 'http://localhost:3000')
      .send({ expectedRevision: 0, confirmed: true, changes: { publicAiAllowed: true } });
    assert.equal(enabled.status, 200, JSON.stringify(enabled.body));
    const added = await http
      .put(assistantPath)
      .set('Origin', 'http://localhost:3000')
      .send({ sessionId: sid, requestId: randomUUID(), enabled: true });
    assert.equal(added.status, 200, JSON.stringify(added.body));
    const until = async (check) => {
      const deadline = Date.now() + 10000;
      while (Date.now() < deadline) {
        if (await check()) return;
        if (child?.exitCode !== null) assert.fail('Synthetic worker exited: ' + errors);
        await delay(100);
      }
      assert.fail('Synthetic callback workflow did not converge: ' + errors);
    };
    await until(async () => (await http.get(assistantPath)).body.session?.state === 'CONNECTED');
    const requestId = randomUUID();
    const asked = await http
      .post(assistantPath + '/interactions')
      .set('Origin', 'http://localhost:3000')
      .send({
        sessionId: sid,
        requestId,
        question: 'Synthetic test question',
        voiceRequested: false,
      });
    assert.equal(asked.status, 202, JSON.stringify(asked.body));
    let interaction;
    await until(async () => {
      const history = await http.get(assistantPath + '/interactions').query({ sessionId: sid });
      interaction = history.body.interactions?.find((item) => item.id === requestId);
      return interaction?.status === 'COMPLETED';
    });
    assert.match(interaction.response, /^Local test response\./);
    assert.deepEqual(interaction.sources, []);
    assert.equal(
      (await f.owner.query('SELECT count(*) FROM meeting_processing_consents')).rows[0].count,
      '0',
    );
    const disabled = await http
      .patch(policyPath)
      .set('Origin', 'http://localhost:3000')
      .send({
        expectedRevision: enabled.body.revision,
        confirmed: true,
        changes: { publicAiAllowed: false },
      });
    assert.equal(disabled.status, 200, JSON.stringify(disabled.body));
    const exit = await childExit;
    assert.equal(exit[0], 0, errors);
    const denied = await http
      .post(assistantPath + '/interactions')
      .set('Origin', 'http://localhost:3000')
      .send({
        sessionId: sid,
        requestId: randomUUID(),
        question: 'Denied after disabling',
        voiceRequested: false,
      });
    assert.equal(denied.status, 409);
  },
);

test(
  'facilitation permissions revoke independently through HTTP without replacing consent versions',
  { timeout: 120000 },
  async (t) => {
    const f = await transcriptionFixture(t);
    await providers(t);
    const version = 'APPROVED-facilitation-revocation';
    await f.owner.query(
      `UPDATE knowledge_governance_policies SET version=$2,
    keyword_activation_allowed=true,proactive_facilitation_allowed=true,
    approval_scope=approval_scope||'{"keywordActivationAllowed":true,"proactiveFacilitationAllowed":true}'::jsonb
    WHERE workspace_id=$1`,
      [f.workspaceId, version],
    );
    for (const purpose of ['KEYWORD_ACTIVATION', 'PROACTIVE_FACILITATION'])
      await f.as(
        0,
        (tx) =>
          tx.$queryRaw`SELECT vaartiva_decide_processing_consent(${f.sessionId}::uuid,${purpose},'GRANTED',${version},${randomUUID()}::uuid,0::bigint)`,
      );
    const ledger = (
      await f.owner.query('SELECT * FROM meeting_processing_consents ORDER BY sequence')
    ).rows;
    await f.owner.query(
      `INSERT INTO meeting_ai_sessions(session_id,generation,dispatch_id,request_id,status,policy_version,provider_id,lease_until,keyword_enabled,proactive_enabled)
    VALUES($1,1,$2,$3,'CONNECTED',$4,'synthetic-test',clock_timestamp()+interval '1 hour',true,true)`,
      [f.sessionId, randomUUID(), randomUUID(), version],
    );
    const keyword = randomUUID(),
      proactive = randomUUID();
    for (const [id, kind] of [
      [keyword, 'KEYWORD'],
      [proactive, 'PROACTIVE'],
    ])
      await f.owner.query(
        `INSERT INTO meeting_ai_interactions(id,session_id,requester_id,prompt,status,generation,retain_until,invocation_kind)
      VALUES($1,$2,$3,'Synthetic pending facilitation','QUEUED',1,clock_timestamp()+interval '1 hour',$4)`,
        [id, f.sessionId, f.users[0].userId, kind],
      );
    const auth = {
      api: {
        getSession: async () => ({
          headers: new Headers(),
          response: {
            user: { id: f.users[0].userId, emailVerified: true },
            session: { id: f.users[0].sessionId },
          },
        }),
      },
    };
    const app = express();
    app.use(correlateRequest, express.json());
    app.use(
      '/api/business/workspaces',
      createWorkspaceRouters({ auth, database: f.db, publicOrigin: 'http://localhost:3000' })
        .workspace,
    );
    app.use(errorHandler);
    const http = supertest(app),
      path = `/api/business/workspaces/${f.workspaceId}/settings/ai`;
    let saved = (await http.get(path)).body;
    for (const [field, other, id, otherId] of [
      ['keywordActivationAllowed', 'proactiveFacilitationAllowed', keyword, proactive],
      ['proactiveFacilitationAllowed', 'keywordActivationAllowed', proactive, keyword],
    ]) {
      const prior = saved;
      const result = await http
        .patch(path)
        .set('Origin', 'http://localhost:3000')
        .send({ expectedRevision: prior.revision, changes: { [field]: false }, confirmed: true });
      assert.equal(result.status, 200, JSON.stringify(result.body));
      assertAccessContract('/workspaces/{workspaceId}/settings/ai', 'patch', result);
      saved = result.body;
      assert.equal(saved.version, version);
      assert.equal(saved.revision, prior.revision + 1);
      assert.equal(saved.preferences[field], false);
      assert.equal(saved.preferences[other], prior.preferences[other]);
      const rows = (
        await f.owner.query('SELECT id,status FROM meeting_ai_interactions WHERE session_id=$1', [
          f.sessionId,
        ])
      ).rows;
      assert.equal(rows.find((r) => r.id === id).status, 'CANCELLED');
      if (prior.preferences[other])
        assert.equal(rows.find((r) => r.id === otherId).status, 'QUEUED');
      assert.deepEqual(
        (await f.owner.query('SELECT * FROM meeting_processing_consents ORDER BY sequence')).rows,
        ledger,
      );
    }
    const host = (
      await f.owner.query(
        'SELECT keyword_enabled,proactive_enabled FROM meeting_ai_sessions WHERE session_id=$1',
        [f.sessionId],
      )
    ).rows[0];
    assert.deepEqual(host, { keyword_enabled: false, proactive_enabled: false });
    const audit = (
      await f.owner.query(
        "SELECT actor_user_id FROM access_audits WHERE action='workspace.ai.updated' AND workspace_id=$1",
        [f.workspaceId],
      )
    ).rows;
    assert.equal(audit.length, 2);
    assert.ok(audit.every((row) => row.actor_user_id === f.users[0].userId));
    for (const column of ['keyword_activation_allowed', 'proactive_facilitation_allowed'])
      await assert.rejects(
        f.owner.query(
          `UPDATE knowledge_governance_policies SET ${column}=true WHERE workspace_id=$1`,
          [f.workspaceId],
        ),
        (error) => error.code === '23514',
      );
    await assert.rejects(
      f.owner.query(
        `UPDATE knowledge_governance_policies SET keyword_phrases='["hey vaartiva"]'::jsonb WHERE workspace_id=$1`,
        [f.workspaceId],
      ),
      (error) => error.code === '23514',
    );
    await f.as(
      0,
      (tx) =>
        tx.$queryRaw`SELECT vaartiva_save_workspace_ai(${f.workspaceId}::uuid,${saved.revision}::integer,'{"keywordActivationAllowed":true,"proactiveFacilitationAllowed":true}'::jsonb,true,false)`,
    );
    const renewed = await workspaceAiSettings(f.db, f.users[0], f.workspaceId);
    assert.notEqual(renewed.version, version);
    assert.equal(renewed.preferences.keywordActivationAllowed, true);
    assert.equal(renewed.preferences.proactiveFacilitationAllowed, true);
    for (const purpose of ['KEYWORD_ACTIVATION', 'PROACTIVE_FACILITATION'])
      assert.deepEqual(
        (
          await f.owner.query(
            'SELECT vaartiva_processing_policy_allows($1,$2,$3) AS old,vaartiva_processing_policy_allows($1,$2,$4) AS current',
            [f.workspaceId, purpose, version, renewed.version],
          )
        ).rows[0],
        { old: false, current: true },
      );
    assert.deepEqual(
      (await f.owner.query('SELECT * FROM meeting_processing_consents ORDER BY sequence')).rows,
      ledger,
    );
  },
);

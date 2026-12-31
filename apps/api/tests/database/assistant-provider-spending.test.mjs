import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import express from 'express';
import { RoomServiceClient, TrackSource } from 'livekit-server-sdk';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { transcriptionFixture } from './transcription-fixture.mjs';
import { discoveryFixture } from './discovery-fixture.mjs';
import { configureAssistantProvider } from '../../scripts/configure-assistant-provider.mjs';
import { createAssistantRouters } from '../../dist/modules/meeting/assistant.routes.js';
import { issueAssistantGrant } from '../../dist/modules/meeting/assistant-worker.js';
import { errorHandler } from '../../dist/middleware/error-handler.js';

test(
  'authorized Global text dispatch reserves, measures, fences replay and retains cancelled spend',
  { timeout: 45000 },
  async (t) => {
    const f = await transcriptionFixture(t);
    const deployment = randomUUID();
    const producer = 'synthetic-assistant-producer-key-32';
    Object.assign(process.env, {
      ASSISTANT_OPENAI_DEPLOYMENT_ID: deployment,
      TRANSCRIPT_PRODUCER_KEY: producer,
      TRANSCRIPT_GRANT_SECRET: 'synthetic-assistant-control-grant-key-32',
      LIVEKIT_URL: 'ws://media.test',
      LIVEKIT_API_KEY: 'synthetic-key',
      LIVEKIT_API_SECRET: 'synthetic-media-secret-at-least-32-chars',
      LIVEKIT_DEPLOYMENT_MODE: 'self_hosted',
    });
    await f.owner.query(
      `UPDATE knowledge_governance_policies
     SET version='APPROVED-GLOBAL-TEXT-TEST',public_ai_provider_id='openai',
       public_ai_allowed=true,public_ai_voice_allowed=true,public_ai_max_age_seconds=3600,
       approval_scope=approval_scope||'{"publicAiAllowed":true,"publicAiVoiceAllowed":true}'::jsonb
     WHERE workspace_id=$1`,
      [f.workspaceId],
    );
    const approval = () =>
      f.as(
        0,
        async (tx) =>
          (
            await tx.$queryRaw`SELECT vaartiva_openai_approval(${f.sessionId}::uuid,${deployment}::uuid) AS approval`
          )[0].approval,
      );
    assert.equal(await approval(), null);
    await f.owner.query(
      `INSERT INTO assistant_provider_deployments
      (id,project_id,model,approval_reference,entitlement_reference,pricing_version,input_rate,
       output_rate,max_input_bytes,max_output_tokens,max_requests,budget_micro_usd,expires_at,
       speech_model,speech_rate)
     VALUES($1,'proj_synthetic','synthetic-model',$2,'synthetic-entitlement','synthetic-price',
      1000000,1000000,4096,64,10,5300,clock_timestamp()+interval '1 hour','flux-rajesh-hi',1000000)`,
      [deployment, randomUUID()],
    );
    assert.equal(await approval(), null);
    await f.owner.query(
      `INSERT INTO assistant_provider_grants
      (deployment_id,workspace_id,meeting_id,policy_reference,approval_reference,max_requests,
       budget_micro_usd,meeting_micro_usd,user_micro_usd,speech_allowed)
     VALUES($1,$2,$3,'Synthetic local approval',$4,10,5300,5300,5300,true)`,
      [deployment, f.workspaceId, f.meetingId, randomUUID()],
    );
    assert.equal((await approval()).model, 'synthetic-model');
    await assert.rejects(
      f.as(0, (tx) => tx.$queryRaw`SELECT count(*) FROM assistant_provider_reservations`),
    );

    const state = await f.as(
      0,
      async (tx) =>
        (
          await tx.$queryRaw`SELECT vaartiva_request_ai(${f.sessionId}::uuid,${randomUUID()}::uuid,true) AS state`
        )[0].state,
    );
    const g = {
      principal: f.users[0],
      sessionId: f.sessionId,
      meetingId: f.meetingId,
      dispatchId: state.dispatchId,
      generation: state.generation,
      openAiDeploymentId: deployment,
    };
    const app = express();
    app.use(express.json());
    app.use(
      '/internal/assistant',
      createAssistantRouters({
        database: f.db,
        auth: {},
        publicOrigin: 'http://127.0.0.1:3000',
      }).internal,
    );
    app.use(errorHandler);
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => new Promise((resolve) => server.close(resolve)));
    const url = `http://127.0.0.1:${server.address().port}`;
    const child = spawn(
      'uv',
      [
        'run',
        '--directory',
        '../../services/ai-worker',
        '--locked',
        '--no-sync',
        'python',
        'tests/assistant_scenario.py',
      ],
      {
        env: { ...process.env, PYTHONPATH: '.', ASSISTANT_API_URL: url, ASSISTANT_TEST_FLUX: '1' },
        stdio: ['pipe', 'pipe', 'pipe'],
      },
    );
    t.after(() => child.kill());
    let output = '',
      errors = '';
    child.stdout.on('data', (data) => {
      output += data;
    });
    child.stderr.on('data', (data) => {
      errors += data;
    });
    child.stdin.end(
      JSON.stringify({
        ...{ sessionId: g.sessionId, dispatchId: g.dispatchId, generation: g.generation },
        identity: state.identity,
        roomName: state.roomName,
        providerId: 'openai',
        deploymentId: deployment,
        mediaUrl: 'ws://media.test',
        mediaToken: 'synthetic',
        grant: await issueAssistantGrant(g),
      }),
    );
    async function observe(predicate) {
      for (let attempts = 0; attempts < 150; attempts++) {
        if (await predicate()) return;
        assert.equal(child.exitCode, null, errors);
        await delay(50);
      }
      assert.fail(`Timed out waiting for synthetic worker. ${output}\n${errors}`);
    }
    async function enqueue(prompt, voice = false) {
      const id = randomUUID();
      await f.as(
        0,
        (tx) =>
          tx.$queryRaw`SELECT vaartiva_ai_enqueue_voice(${f.sessionId}::uuid,${id}::uuid,${prompt},${voice})`,
      );
      return id;
    }
    const ledger = async (id) =>
      (
        await f.owner.query(
          'SELECT status,input_tokens,output_tokens,reserved_micro_usd,charged_micro_usd FROM assistant_provider_reservations WHERE request_id=$1 AND segment=-1',
          [id],
        )
      ).rows[0];

    await observe(() => output.includes('READY'));
    t.mock.method(RoomServiceClient.prototype, 'listParticipants', async () => [
      { identity: state.identity, tracks: [{ source: TrackSource.MICROPHONE, muted: false }] },
      ...f.participants.map((id) => ({ identity: `r_${id}`, tracks: [] })),
    ]);
    t.mock.method(RoomServiceClient.prototype, 'updateParticipant', async () => ({}));
    await f.as(0, (tx) => tx.$queryRaw`SELECT vaartiva_ai_set_speech(${f.sessionId}::uuid,true)`);
    for (const i of [0, 1])
      await f.as(
        i,
        (tx) => tx.$queryRaw`SELECT vaartiva_ai_speech_decide(
       ${f.sessionId}::uuid,'GRANTED','APPROVED-GLOBAL-TEXT-TEST',${randomUUID()}::uuid,0)`,
      );
    const first = await enqueue('Synthetic public question?', true);
    await observe(() => output.includes(`COMPLETED:${first}`));
    assert.deepEqual(await ledger(first), {
      status: 'MEASURED',
      input_tokens: 12,
      output_tokens: 8,
      reserved_micro_usd: 5184,
      charged_micro_usd: 20,
    });
    assert.ok(output.includes('FLUX_CLOSED'));
    const [speech] = (
      await f.owner.query(
        `SELECT status,speech_characters,charged_micro_usd FROM assistant_provider_reservations
       WHERE request_id=$1 AND segment=0`,
        [first],
      )
    ).rows;
    assert.deepEqual(speech, { status: 'MEASURED', speech_characters: 17, charged_micro_usd: 17 });

    const waiting = await enqueue('WAIT');
    await observe(async () => (await ledger(waiting))?.status === 'RESERVED');
    const owner = (
      await f.owner.query('SELECT owner_token FROM meeting_ai_sessions WHERE session_id=$1', [
        f.sessionId,
      ])
    ).rows[0].owner_token;
    const replay = await Promise.all(
      [0, 1].map(() =>
        f.as(
          0,
          async (tx) =>
            (
              await tx.$queryRaw`SELECT vaartiva_reserve_openai_turn(${f.sessionId}::uuid,${g.dispatchId}::uuid,${g.generation}::integer,${owner}::uuid,${waiting}::uuid,${deployment}::uuid) AS status`
            )[0].status,
        ),
      ),
    );
    assert.deepEqual(replay, ['ALREADY_RESERVED', 'ALREADY_RESERVED']);
    await f.as(
      0,
      (tx) => tx.$queryRaw`SELECT vaartiva_ai_cancel(${f.sessionId}::uuid,${waiting}::uuid)`,
    );
    assert.equal((await ledger(waiting)).status, 'UNCERTAIN');

    const denied = await enqueue('This must never reach the provider');
    await observe(() => output.includes(`FAILED:${denied}`));
    assert.equal(await ledger(denied), undefined);
    assert.equal(
      (
        await f.owner.query('SELECT failure_code FROM meeting_ai_interactions WHERE id=$1', [
          denied,
        ])
      ).rows[0].failure_code,
      'BUDGET_EXHAUSTED',
    );
    assert.equal((output.match(/PROVIDER_RESERVED/g) ?? []).length, 2);
    await f.owner.query(
      'UPDATE assistant_provider_deployments SET revoked_at=clock_timestamp() WHERE id=$1',
      [deployment],
    );
    await observe(() => output.includes('MEDIA_CLOSED'));
    assert.equal(await approval(), null);
  },
);

test(
  'two independent workspace owners cannot reserve beyond the shared deployment ceiling',
  { timeout: 60000 },
  async (t) => {
    const left = await transcriptionFixture(t);
    const right = await transcriptionFixture(t, {
      ...left,
      users: [left.users[2]],
      workspaceId: left.otherWorkspaceId,
    });
    const workspaces = [left, right];
    const deployment = randomUUID();
    await left.owner.query(
      `INSERT INTO assistant_provider_deployments
      (id,project_id,model,approval_reference,entitlement_reference,pricing_version,input_rate,
       output_rate,max_input_bytes,max_output_tokens,max_requests,budget_micro_usd,expires_at)
     VALUES($1,'proj_synthetic','synthetic-model',$2,'synthetic-entitlement','synthetic-price',
      1000000,1000000,1024,64,10,2112,clock_timestamp()+interval '1 hour')`,
      [deployment, randomUUID()],
    );
    const requests = await Promise.all(
      workspaces.map(async (f) => {
        await f.owner.query(
          `UPDATE knowledge_governance_policies
       SET version='APPROVED-GLOBAL-RESERVATION-TEST',public_ai_provider_id='openai',
        public_ai_allowed=true,public_ai_max_age_seconds=3600,
        approval_scope=approval_scope||'{"publicAiAllowed":true}'::jsonb
       WHERE workspace_id=$1`,
          [f.workspaceId],
        );
        await f.owner.query(
          `INSERT INTO assistant_provider_grants
       (deployment_id,workspace_id,meeting_id,policy_reference,approval_reference,max_requests,
        budget_micro_usd,meeting_micro_usd,user_micro_usd)
        VALUES($1,$2,$3,'Synthetic local approval',$4,10,2112,2112,2112)`,
          [deployment, f.workspaceId, f.meetingId, randomUUID()],
        );
        return f.as(0, async (tx) => {
          const sid = f.sessionId,
            rid = randomUUID(),
            owner = randomUUID();
          const [{ state }] =
            await tx.$queryRaw`SELECT vaartiva_request_ai(${sid}::uuid,${randomUUID()}::uuid,true) AS state`;
          const { dispatchId: dispatch, generation: gen } = state;
          await tx.$queryRaw`SELECT vaartiva_ai_heartbeat(${sid}::uuid,${dispatch}::uuid,${gen}::integer,${owner}::uuid,false)`;
          await tx.$queryRaw`SELECT vaartiva_ai_heartbeat(${sid}::uuid,${dispatch}::uuid,${gen}::integer,${owner}::uuid,true)`;
          await tx.$queryRaw`SELECT vaartiva_ai_enqueue_voice(${sid}::uuid,${rid}::uuid,'Synthetic question',false)`;
          await tx.$queryRaw`SELECT vaartiva_ai_work(${sid}::uuid,${dispatch}::uuid,${gen}::integer,${owner}::uuid,NULL,'claim',NULL,'[]',NULL)`;
          await tx.$queryRaw`SELECT vaartiva_ai_work(${sid}::uuid,${dispatch}::uuid,${gen}::integer,${owner}::uuid,${rid}::uuid,'context',NULL,'[]','{}')`;
          return { f, sid, rid, owner, dispatch, gen };
        });
      }),
    );
    const results = await Promise.all(
      requests.map(({ f, sid, rid, owner, dispatch, gen }) =>
        f.as(
          0,
          async (tx) =>
            (
              await tx.$queryRaw`SELECT vaartiva_reserve_openai_turn(${sid}::uuid,${dispatch}::uuid,${gen}::integer,${owner}::uuid,${rid}::uuid,${deployment}::uuid) AS status`
            )[0].status,
        ),
      ),
    );
    assert.deepEqual(results.sort(), ['BUDGET_EXHAUSTED', 'RESERVED']);
    const lookup = () =>
      left.owner.query(
        'SELECT status,charged_micro_usd FROM assistant_provider_reservations WHERE deployment_id=$1',
        [deployment],
      );
    assert.deepEqual((await lookup()).rows, [{ status: 'RESERVED', charged_micro_usd: 2112 }]);
    await left.owner.query(
      "UPDATE assistant_provider_reservations SET expires_at=clock_timestamp()-interval '1 second' WHERE deployment_id=$1",
      [deployment],
    );
    const operator = await left.owner.connect();
    try {
      await configureAssistantProvider(operator, {
        action: 'recover',
        deployment,
        approval: 'synthetic-recovery',
        apply: false,
      });
      assert.equal((await lookup()).rows[0].status, 'RESERVED');
      await configureAssistantProvider(operator, {
        action: 'recover',
        deployment,
        approval: 'synthetic-recovery',
        apply: true,
      });
      assert.deepEqual((await lookup()).rows, [{ status: 'EXPIRED', charged_micro_usd: 2112 }]);
    } finally {
      operator.release();
    }
  },
);

test('operator previews, installs an inactive policy and scopes grants to the reviewed meeting', async (t) => {
  const f = await discoveryFixture(t);
  const meetingId = randomUUID();
  await f.owner.query(
    "INSERT INTO meetings(id,workspace_id,created_by_membership_id,title,status,started_at) VALUES($1,$2,$3,'Fictional provider trial','IN_PROGRESS',clock_timestamp())",
    [meetingId, f.workspaceId, f.users[0].memberId],
  );
  const operator = await f.owner.connect();
  try {
    const config = {
      projectId: 'proj_synthetic',
      model: 'synthetic-model',
      entitlementReference: 'synthetic-entitlement',
      pricingVersion: 'synthetic-price',
      inputRate: 1000000,
      outputRate: 1000000,
      maxInputBytes: 4096,
      maxOutputTokens: 64,
      maxRequests: 4,
      budgetMicroUsd: 10000,
      expiresAt: new Date(Date.now() + 3600000).toISOString().replace(/\.\d{3}Z$/, 'Z'),
      speechModel: null,
      speechRate: null,
    };
    const draft = { action: 'deploy', approval: 'synthetic-deployment', config, apply: false };
    assert.equal((await configureAssistantProvider(operator, draft)).deploymentId, null);
    const { deploymentId: deployment } = await configureAssistantProvider(operator, {
      ...draft,
      apply: true,
    });
    const policy = {
      workspaceId: f.workspaceId,
      meetingId,
      policyVersion: 'APPROVED-GLOBAL-FIXTURE',
      notice: 'Fictional Global text trial with a strict request cap and no real meeting data.',
      retentionSeconds: 600,
      speechAllowed: false,
      proactiveAllowed: false,
    };
    const prepare = {
      action: 'prepare-policy',
      deployment,
      approval: 'synthetic-policy',
      config: policy,
      apply: false,
    };
    const stored = () =>
      f.owner.query(
        'SELECT public_ai_allowed,public_ai_voice_allowed FROM knowledge_governance_policies WHERE workspace_id=$1',
        [f.workspaceId],
      );
    await configureAssistantProvider(operator, prepare);
    assert.equal((await stored()).rowCount, 0);
    await configureAssistantProvider(operator, { ...prepare, apply: true });
    assert.deepEqual((await stored()).rows, [
      { public_ai_allowed: false, public_ai_voice_allowed: false },
    ]);
    const grant = {
      workspaceId: f.workspaceId,
      meetingId,
      policyVersion: policy.policyVersion,
      maxRequests: 2,
      budgetMicroUsd: 10000,
      meetingMicroUsd: 10000,
      userMicroUsd: 10000,
      speechAllowed: false,
    };
    await assert.rejects(
      configureAssistantProvider(operator, {
        action: 'grant',
        deployment,
        approval: 'synthetic-grant',
        config: { ...grant, meetingId: randomUUID() },
        apply: false,
      }),
    );
    await configureAssistantProvider(operator, {
      action: 'grant',
      deployment,
      approval: 'synthetic-grant',
      config: grant,
      apply: true,
    });
    assert.equal((await stored()).rows[0].public_ai_allowed, false);
    const revoke = {
      action: 'revoke-grant',
      deployment,
      approval: 'synthetic-revocation',
      config: { workspaceId: f.workspaceId },
      apply: true,
    };
    assert.equal((await configureAssistantProvider(operator, revoke)).active, false);
    assert.equal(
      (
        await f.owner.query(
          'SELECT length(revocation_reference) AS proof FROM assistant_provider_grants WHERE deployment_id=$1',
          [deployment],
        )
      ).rows[0].proof,
      64,
    );
  } finally {
    operator.release();
  }
});

import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID, generateKeyPairSync } from 'node:crypto';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { jwtVerify } from 'jose';
import {
  dispatchAssistant,
  verifyAssistantGrant,
} from '../../dist/modules/meeting/assistant-worker.js';
import { transcriptionFixture } from './transcription-fixture.mjs';

test(
  'VRT-108/109/111: policy, identity, dispatch ownership, queue cancellation, fencing and meeting termination',
  { timeout: 120000 },
  async (t) => {
    const f = await transcriptionFixture(t),
      sid = f.sessionId,
      request = randomUUID();
    let owner = randomUUID();
    const start = (i, rid = randomUUID()) =>
      f.as(
        i,
        async (tx) =>
          (await tx.$queryRaw`SELECT vaartiva_request_ai(${sid}::uuid,${rid}::uuid,true) AS s`)[0]
            .s,
      );
    const diff = spawnSync('bun', ['run', 'diff:check'], {
      cwd: new URL('../../', import.meta.url),
      env: { ...process.env, MIGRATION_DATABASE_URL: f.owner.options.connectionString },
      encoding: 'utf8',
      timeout: 30000,
    });
    assert.equal(
      diff.status,
      0,
      (diff.stdout + diff.stderr).replaceAll(f.owner.options.connectionString, '[redacted]'),
    );
    await assert.rejects(start(0));
    await f.owner.query(
      "UPDATE knowledge_governance_policies SET version='APPROVED-AI-TEST',public_ai_allowed=true,public_ai_provider_id='synthetic-test',public_ai_max_age_seconds=3600 WHERE workspace_id=$1",
      [f.workspaceId],
    );
    await assert.rejects(start(1));
    await assert.rejects(start(2));
    const [a, b] = await Promise.all([start(0, request), start(0, request)]);
    assert.equal(a.generation, b.generation);
    assert.equal(a.dispatchId, b.dispatchId);
    assert.equal(a.identity, `ai_${sid}_1`);
    assert.equal(a.state, 'REQUESTED');
    const dir = await mkdtemp(join(tmpdir(), 'vaartiva-ai-identity-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const keys = generateKeyPairSync('ed25519'),
      keyFile = join(dir, 'private.pem');
    await writeFile(keyFile, keys.privateKey.export({ type: 'pkcs8', format: 'pem' }));
    const vars = {
      LIVEKIT_URL: 'ws://media.test',
      LIVEKIT_API_KEY: 'synthetic-key',
      LIVEKIT_API_SECRET: 'synthetic-livekit-secret-at-least-32-chars',
      LIVEKIT_DEPLOYMENT_MODE: 'self_hosted',
      AI_WORKER_INTERNAL_URL: 'http://worker.test',
      SERVICE_AUTH_KEY_ID: 'test-key',
      SERVICE_AUTH_PRIVATE_KEY_FILE: keyFile,
      TRANSCRIPT_PRODUCER_KEY: 'synthetic-producer-key-at-least-32-chars',
      TRANSCRIPT_GRANT_SECRET: 'synthetic-grant-secret-at-least-32-chars',
    };
    const saved = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
    Object.assign(process.env, vars);
    t.after(() => {
      for (const [k, v] of Object.entries(saved))
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
    });
    let job;
    const stub = t.mock.method(globalThis, 'fetch', async (_url, init) => {
      job = JSON.parse(init.body);
      return new Response('{}', { status: 202 });
    });
    await dispatchAssistant(f.db, {
      principal: f.users[0],
      meetingId: f.meetingId,
      sessionId: sid,
      dispatchId: a.dispatchId,
      generation: a.generation,
    });
    stub.mock.restore();
    const media = (
      await jwtVerify(job.mediaToken, new TextEncoder().encode(vars.LIVEKIT_API_SECRET))
    ).payload;
    assert.equal(media.sub, a.identity);
    assert.equal(media.video.room, a.roomName);
    for (const permission of [
      'canSubscribe',
      'canPublish',
      'canPublishData',
      'canUpdateOwnMetadata',
      'recorder',
      'hidden',
    ])
      assert.equal(media.video[permission], false);
    assert.equal(JSON.parse(media.metadata).kind, 'PUBLIC_AI');
    assert.equal((await verifyAssistantGrant(job.grant)).dispatchId, a.dispatchId);
    const beat = (token = owner, gen = a.generation, dispatch = a.dispatchId, connected = false) =>
      f.as(
        0,
        async (tx) =>
          (
            await tx.$queryRaw`SELECT vaartiva_ai_heartbeat(${sid}::uuid,${dispatch}::uuid,${gen}::integer,${token}::uuid,${connected}) AS s`
          )[0].s,
      );
    const contender = randomUUID();
    const claims = await Promise.allSettled([beat(), beat(contender)]);
    assert.equal(claims.filter((c) => c.status === 'fulfilled').length, 1);
    if (claims[0].status !== 'fulfilled') owner = contender;
    await beat(owner, a.generation, a.dispatchId, true);
    const rid = randomUUID(),
      enqueue = (r = rid, q = 'Explicit public question') =>
        f.as(1, (tx) => tx.$queryRaw`SELECT vaartiva_ai_enqueue(${sid}::uuid,${r}::uuid,${q})`);
    await enqueue();
    await enqueue();
    await assert.rejects(enqueue(rid, 'changed question'));
    const work = (op, r = rid, text = null) =>
      f.as(
        0,
        async (tx) =>
          (
            await tx.$queryRaw`SELECT vaartiva_ai_work(${sid}::uuid,${a.dispatchId}::uuid,${a.generation}::integer,${owner}::uuid,${r}::uuid,${op},${text},'[]'::jsonb,'{}'::jsonb) AS w`
          )[0].w,
      );
    assert.equal((await work('claim', null)).id, rid);
    assert.equal(await work('claim', null), null);
    await f.as(1, (tx) => tx.$queryRaw`SELECT vaartiva_ai_cancel(${sid}::uuid,${rid}::uuid)`);
    assert.equal(await work('complete', rid, 'late answer'), null);
    await assert.rejects(
      f.as(2, (tx) => tx.$queryRaw`SELECT vaartiva_ai_history(${sid}::uuid,NULL,NULL)`),
    );
    const orphan = randomUUID();
    await enqueue(orphan);
    assert.equal((await work('claim', null)).id, orphan);
    await f.owner.query(
      "UPDATE meeting_ai_sessions SET lease_until=clock_timestamp()-interval '1 second' WHERE session_id=$1",
      [sid],
    );
    const unavailable = await f.as(
      1,
      async (tx) =>
        (await tx.$queryRaw`SELECT vaartiva_ai_history(${sid}::uuid,NULL,NULL) AS h`)[0].h,
    );
    assert.equal(unavailable.find((r) => r.id === orphan).status, 'FAILED');
    await assert.rejects(beat(owner, a.generation, a.dispatchId, true));
    const newer = await start(0);
    assert.equal(newer.generation, 2);
    await assert.rejects(beat());
    await f.owner.query(
      'UPDATE meeting_media_sessions SET ended_at=clock_timestamp() WHERE id=$1',
      [sid],
    );
    await assert.rejects(start(0));
    assert.equal(
      (await f.owner.query('SELECT status FROM meeting_ai_interactions WHERE id=$1', [rid])).rows[0]
        .status,
      'CANCELLED',
    );
    const v = await f.as(
      0,
      async (tx) => (await tx.$queryRaw`SELECT vaartiva_ai_view(${sid}::uuid) AS s`)[0].s,
    );
    assert.equal(v.state, 'STOPPED');
    const hold = randomUUID();
    await f.owner.query(
      "UPDATE meeting_ai_interactions SET retain_until=clock_timestamp()-interval '1 second' WHERE id=$1",
      [rid],
    );
    await f.owner.query(
      "INSERT INTO retention_holds(id,category,resource_id,reason_code,approved_by,review_at,policy_version) VALUES($1,'AI_INTERACTION',$2,'SYNTHETIC_HOLD','test',clock_timestamp()+interval '1 day','APPROVED-AI-TEST')",
      [hold, rid],
    );
    await f.worker.query('SELECT vaartiva_ai_retention(100)');
    assert.equal(
      (await f.owner.query('SELECT count(*) FROM meeting_ai_interactions WHERE id=$1', [rid]))
        .rows[0].count,
      '1',
    );
    const retained = await f.as(
      1,
      async (tx) =>
        (await tx.$queryRaw`SELECT vaartiva_ai_history(${sid}::uuid,NULL,NULL) AS h`)[0].h,
    );
    assert.equal(
      retained.some((r) => r.id === rid),
      false,
    );
    await f.owner.query('UPDATE retention_holds SET released_at=clock_timestamp() WHERE id=$1', [
      hold,
    ]);
    await f.worker.query('SELECT vaartiva_ai_retention(100)');
    assert.equal(
      (await f.owner.query('SELECT count(*) FROM meeting_ai_interactions WHERE id=$1', [rid]))
        .rows[0].count,
      '0',
    );
  },
);

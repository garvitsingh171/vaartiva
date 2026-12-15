import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { attributedFixture } from './transcription-fixture.mjs';
import express from 'express';
import supertest from 'supertest';
import { createCaptureIngressRouter } from '../../dist/modules/meeting/transcription.routes.js';
import { issueCaptureGrant } from '../../dist/modules/meeting/transcription-grant.js';
import { errorHandler } from '../../dist/middleware/error-handler.js';

test(
  'VRT-112: barge-in requires the current requester microphone, capture consent and actual AI publication',
  { timeout: 120000 },
  async (t) => {
    const f = await attributedFixture(t),
      sid = f.sessionId,
      owner = randomUUID();
    await f.owner.query(
      "UPDATE knowledge_governance_policies SET version='APPROVED-BARGE-TEST',public_ai_allowed=true,public_ai_provider_id='synthetic-test',public_ai_max_age_seconds=3600,public_ai_voice_allowed=true WHERE workspace_id=$1",
      [f.workspaceId],
    );
    for (const i of [0, 1]) {
      await f.as(
        i,
        (tx) =>
          tx.$queryRaw`SELECT vaartiva_decide_processing_consent(${sid}::uuid,'LIVE_TRANSCRIPTION','GRANTED','APPROVED-BARGE-TEST',${randomUUID()}::uuid,0)`,
      );
      await f.as(
        i,
        (tx) =>
          tx.$queryRaw`SELECT vaartiva_ai_speech_decide(${sid}::uuid,'GRANTED','APPROVED-BARGE-TEST',${randomUUID()}::uuid,0)`,
      );
    }
    const tracks = await f.snapshot(),
      tid = tracks[0].id;
    const captureLease = await f.as(
      0,
      async (tx) =>
        (
          await tx.$queryRaw`SELECT vaartiva_claim_transcription(${tid}::uuid,${randomUUID()}::uuid,${randomUUID()}::uuid,1) AS lease`
        )[0].lease,
    );
    const renewCapture = () =>
      f.as(
        0,
        (tx) =>
          tx.$queryRaw`SELECT vaartiva_renew_transcription(${captureLease.streamId}::uuid,${captureLease.leaseToken}::uuid,NULL,NULL,true,1)`,
      );
    await renewCapture();
    const a = await f.as(
      0,
      async (tx) =>
        (
          await tx.$queryRaw`SELECT vaartiva_request_ai(${sid}::uuid,${randomUUID()}::uuid,true) AS s`
        )[0].s,
    );
    const beat = (connected = true) =>
      f.as(
        0,
        (tx) =>
          tx.$queryRaw`SELECT vaartiva_ai_heartbeat(${sid}::uuid,${a.dispatchId}::uuid,1,${owner}::uuid,${connected})`,
      );
    await beat(false);
    await beat();
    await f.as(0, (tx) => tx.$queryRaw`SELECT vaartiva_ai_set_speech(${sid}::uuid,true)`);
    const work = (op, rid = null, text = null) =>
      f.as(
        0,
        async (tx) =>
          (
            await tx.$queryRaw`SELECT vaartiva_ai_work(${sid}::uuid,${a.dispatchId}::uuid,1,${owner}::uuid,${rid}::uuid,${op},${text},'[]'::jsonb,'{}'::jsonb) AS w`
          )[0].w,
      );
    const invoke = async (i) => {
      const rid = randomUUID();
      await f.as(
        i,
        (tx) =>
          tx.$queryRaw`SELECT vaartiva_ai_enqueue_voice(${sid}::uuid,${rid}::uuid,'Synthetic request',true)`,
      );
      await work('claim');
      await work('complete', rid, 'Synthetic response');
      return rid;
    };
    const barge = (rid, identity = f.identity) =>
      f.as(
        0,
        async (tx) =>
          (
            await tx.$queryRaw`SELECT vaartiva_ai_barge_in(${sid}::uuid,${a.dispatchId}::uuid,1,${owner}::uuid,${rid}::uuid,${identity},'PA_test','TR_test') AS accepted`
          )[0].accepted,
      );
    const values = {
      TRANSCRIPT_PRODUCER_KEY: 'synthetic-barge-service-key-at-least-32',
      TRANSCRIPT_GRANT_SECRET: 'synthetic-barge-grant-key-at-least-32-different',
      ASSISTANT_BARGE_IN_ENABLED: 'false',
      AI_WORKER_INTERNAL_URL: '',
    };
    const prior = Object.fromEntries(Object.keys(values).map((k) => [k, process.env[k]]));
    Object.assign(process.env, values);
    t.after(() => {
      for (const [k, v] of Object.entries(prior))
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
    });
    const captureGrant = await issueCaptureGrant(f.db, {
      principal: f.users[0],
      workspaceId: f.workspaceId,
      meetingId: f.meetingId,
      sessionId: sid,
      revision: 1,
    });
    const app = express();
    app.use(express.json());
    app.use('/capture', createCaptureIngressRouter(f.db));
    app.use(errorHandler);
    const body = (activityId = randomUUID()) => ({
      trackId: tid,
      streamId: captureLease.streamId,
      leaseToken: captureLease.leaseToken,
      activityId,
    });
    const post = (data) =>
      supertest(app)
        .post('/capture/barge-in')
        .set('x-transcript-service-key', values.TRANSCRIPT_PRODUCER_KEY)
        .set('authorization', `Bearer ${captureGrant.token}`)
        .send(data);
    assert.equal((await supertest(app).post('/capture/barge-in').send(body())).status, 403);
    assert.equal(
      (
        await supertest(app)
          .post('/capture/barge-in')
          .set('x-transcript-service-key', values.TRANSCRIPT_PRODUCER_KEY)
          .send(body())
      ).status,
      401,
    );
    assert.equal((await post({ ...body(), identity: f.identity })).status, 400);
    assert.equal(
      (await post(body())).body.accepted,
      false,
      'API switch independently disables automatic interruption',
    );
    process.env.ASSISTANT_BARGE_IN_ENABLED = 'true';
    const idleActivity = randomUUID();
    await renewCapture();
    assert.equal((await post(body(idleActivity))).body.accepted, false);
    const own = await invoke(0);
    assert.equal(await barge(own), false, 'Ready text is not observed audio publication');
    await f.as(
      0,
      (tx) =>
        tx.$queryRaw`SELECT vaartiva_ai_voice_started(${sid}::uuid,${own}::uuid,1,${a.dispatchId}::uuid,${owner}::uuid)`,
    );
    assert.equal(await barge(own, a.identity), false, 'AI cannot interrupt itself');
    await renewCapture();
    await f.snapshot();
    await beat();
    assert.equal(
      (await post(body(idleActivity))).body.accepted,
      false,
      'An idle activity cannot be replayed to cancel a later turn',
    );
    assert.equal((await post({ ...body(), leaseToken: randomUUID() })).body.accepted, false);
    const acceptedActivity = randomUUID();
    const cancelled = await post(body(acceptedActivity));
    assert.equal(cancelled.status, 200);
    assert.equal(cancelled.body.accepted, true);
    assert.equal((await post(body(acceptedActivity))).body.accepted, false);
    assert.equal(await barge(own), false);
    assert.equal(await work('complete', own, 'Late text'), null);
    await beat();
    await f.snapshot();
    const other = await invoke(1);
    await f.as(
      0,
      (tx) =>
        tx.$queryRaw`SELECT vaartiva_ai_voice_started(${sid}::uuid,${other}::uuid,1,${a.dispatchId}::uuid,${owner}::uuid)`,
    );
    assert.equal(
      await barge(other),
      false,
      'Automatic interruption does not grant room moderation',
    );
    const revision = (await f.current(0)).revision;
    await f.as(
      0,
      (tx) =>
        tx.$queryRaw`SELECT vaartiva_decide_processing_consent(${sid}::uuid,'LIVE_TRANSCRIPTION','WITHDRAWN','APPROVED-BARGE-TEST',${randomUUID()}::uuid,${revision}::bigint)`,
    );
    assert.equal(await barge(other), false);
    assert.equal(
      (await post(body())).body.accepted,
      false,
      'Revoked capture consent cannot interrupt',
    );
  },
);

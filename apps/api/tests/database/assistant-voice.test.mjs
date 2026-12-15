import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { RoomServiceClient } from 'livekit-server-sdk';
import { voicePermission } from '../../dist/modules/meeting/assistant-voice.js';
import { withAuthorizationContext } from '../../dist/database/authorization-context.js';
import { transcriptionFixture, addTranscriptionGuest } from './transcription-fixture.mjs';

test(
  'VRT-110: voice consent, audience, stale callbacks, preserved text and stop',
  { timeout: 120000 },
  async (t) => {
    const f = await transcriptionFixture(t),
      sid = f.sessionId,
      owner = randomUUID();
    await f.owner.query(
      "UPDATE knowledge_governance_policies SET version='APPROVED-VOICE-TEST',public_ai_allowed=true,public_ai_provider_id='mock-local',public_ai_max_age_seconds=3600,public_ai_voice_allowed=true WHERE workspace_id=$1",
      [f.workspaceId],
    );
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
          tx.$queryRaw`SELECT vaartiva_ai_heartbeat(${sid}::uuid,${a.dispatchId}::uuid,${a.generation}::integer,${owner}::uuid,${connected})`,
      );
    await beat(false);
    await beat();
    await assert.rejects(
      f.as(1, (tx) => tx.$queryRaw`SELECT vaartiva_ai_set_speech(${sid}::uuid,true)`),
    );
    await f.as(0, (tx) => tx.$queryRaw`SELECT vaartiva_ai_set_speech(${sid}::uuid,true)`);
    const consent = (i, d = 'GRANTED', revision = '0', request = randomUUID()) =>
      f.as(
        i,
        async (tx) =>
          (
            await tx.$queryRaw`SELECT vaartiva_ai_speech_decide(${sid}::uuid,${d},'APPROVED-VOICE-TEST',${request}::uuid,${revision}::bigint) AS s`
          )[0].s,
      );
    const request = randomUUID(),
      c0 = await consent(0, 'GRANTED', '0', request);
    assert.equal((await consent(0, 'GRANTED', '0', request)).revision, c0.revision);
    await assert.rejects(consent(0, 'DENIED', '0'));
    const work = (op, rid = null, text = null, token = owner) =>
      f.as(
        0,
        async (tx) =>
          (
            await tx.$queryRaw`SELECT vaartiva_ai_work(${sid}::uuid,${a.dispatchId}::uuid,${a.generation}::integer,${token}::uuid,${rid}::uuid,${op},${text},'[]'::jsonb,'{"inputTokens":10,"outputTokens":3}'::jsonb) AS w`
          )[0].w,
      );
    const enqueue = async () => {
      await beat();
      const rid = randomUUID();
      await f.as(
        1,
        (tx) =>
          tx.$queryRaw`SELECT vaartiva_ai_enqueue_voice(${sid}::uuid,${rid}::uuid,'Public question',true)`,
      );
      assert.equal((await work('claim')).voiceRequested, true);
      return rid;
    };
    const rid = await enqueue();
    const partial = (revision, text) =>
      f.as(
        0,
        async (tx) =>
          (
            await tx.$queryRaw`SELECT vaartiva_ai_partial(${sid}::uuid,${a.dispatchId}::uuid,${a.generation}::integer,${owner}::uuid,${rid}::uuid,${revision}::integer,${text}) AS accepted`
          )[0].accepted,
      );
    assert.equal(await partial(1, 'Text'), true);
    assert.equal(await partial(1, 'Text'), true);
    assert.equal(await partial(1, 'Changed'), false);
    assert.equal(await partial(3, 'Text skipped'), false);
    assert.equal(await partial(2, 'Text survives missing consent'), true);
    assert.equal((await work('complete', rid, 'Text survives missing consent')).speak, undefined);
    assert.equal(await partial(3, 'Text survives missing consent late'), false);
    const c1 = await consent(1),
      r2 = await enqueue();
    assert.equal((await work('complete', r2, 'Authorized public response')).speak, true);
    const audience = (identities, token = owner) =>
      f.as(
        0,
        async (tx) =>
          (
            await tx.$queryRaw`SELECT vaartiva_ai_voice_audience(${sid}::uuid,${r2}::uuid,${a.generation}::integer,${a.dispatchId}::uuid,${token}::uuid,${identities}::text[]) AS allowed`
          )[0].allowed,
      );
    assert.equal(await audience([a.identity, ...f.participants.map((id) => 'r_' + id)]), true);
    assert.equal(await audience([a.identity, 'fake-participant']), false);
    assert.equal(await audience([a.identity], randomUUID()), false);
    const guest = await addTranscriptionGuest(f);
    assert.equal(await audience([a.identity, `g_${guest.guestId}`]), false);
    await withAuthorizationContext(
      f.db,
      { kind: 'guest', principal: guest.principal },
      (tx) =>
        tx.$queryRaw`SELECT vaartiva_ai_speech_decide(${sid}::uuid,'GRANTED','APPROVED-VOICE-TEST',${randomUUID()}::uuid,0::bigint)`,
    );
    assert.equal(await audience([a.identity, `g_${guest.guestId}`]), true);
    const mediaEnv = {
      LIVEKIT_URL: 'ws://synthetic-media.test',
      LIVEKIT_API_KEY: 'synthetic-key',
      LIVEKIT_API_SECRET: 'synthetic-test-secret-that-is-at-least-32',
      LIVEKIT_DEPLOYMENT_MODE: 'self_hosted',
    };
    const old = Object.fromEntries(Object.keys(mediaEnv).map((k) => [k, process.env[k]]));
    Object.assign(process.env, mediaEnv);
    t.after(() => {
      for (const [k, v] of Object.entries(old))
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
    });
    t.mock.method(RoomServiceClient.prototype, 'listParticipants', async () => [
      { identity: a.identity, tracks: [] },
      { identity: `g_${guest.guestId}`, tracks: [] },
    ]);
    const updates = t.mock.method(
      RoomServiceClient.prototype,
      'updateParticipant',
      async () => ({}),
    );
    const authority = {
      principal: f.users[0],
      meetingId: f.meetingId,
      sessionId: sid,
      generation: a.generation,
      dispatchId: a.dispatchId,
    };
    assert.equal(await voicePermission(f.db, authority, owner, r2, true), true);
    assert.equal(updates.mock.calls[0].arguments[2].permission.canPublish, true);
    assert.deepEqual(updates.mock.calls[0].arguments[2].permission.canPublishSources, [2]);
    assert.equal(updates.mock.calls[0].arguments[2].permission.canSubscribe, false);
    const updateCount = updates.mock.callCount();
    assert.equal(await voicePermission(f.db, authority, randomUUID(), r2, true), false);
    assert.equal(updates.mock.callCount(), updateCount);

    await assert.rejects(work('check', r2, null, randomUUID()));
    assert.equal(await work('claim'), null);
    await consent(1, 'WITHDRAWN', c1.revision);
    assert.equal(await audience([a.identity]), false);
    assert.equal(await voicePermission(f.db, authority, owner, r2, true), false);
    assert.equal(updates.mock.calls.at(-1).arguments[2].permission.canPublish, false);
    assert.equal(await work('check', r2), null);
    const history = await f.as(
        1,
        async (tx) =>
          (await tx.$queryRaw`SELECT vaartiva_ai_history(${sid}::uuid,NULL,NULL) AS h`)[0].h,
      ),
      saved = history.find((r) => r.id === r2);
    assert.equal(saved.response, 'Authorized public response');
    assert.equal(saved.audioState, 'UNAVAILABLE');
    assert.equal((await f.current(1)).decision, 'UNKNOWN');
    await consent(1, 'GRANTED', (await f.current(1, 'AI_SPEECH')).revision);
    const r3 = await enqueue();
    await work('complete', r3, 'Failure keeps text');
    await f.as(
      0,
      (tx) =>
        tx.$queryRaw`SELECT vaartiva_ai_voice_finish(${sid}::uuid,${r3}::uuid,${a.generation}::integer,${owner}::uuid,true)`,
    );
    const row = (
      await f.owner.query('SELECT response,audio_state FROM meeting_ai_interactions WHERE id=$1', [
        r3,
      ])
    ).rows[0];
    assert.equal(row.response, 'Failure keeps text');
    assert.equal(row.audio_state, 'FAILED');
    const r4 = await enqueue();
    await work('complete', r4, 'Stop clears speech');
    await f.as(1, (tx) => tx.$queryRaw`SELECT vaartiva_ai_cancel(${sid}::uuid,${r4}::uuid)`);
    const unfinished = await enqueue();
    await f.as(
      0,
      (tx) =>
        tx.$queryRaw`SELECT vaartiva_ai_partial(${sid}::uuid,${a.dispatchId}::uuid,${a.generation}::integer,${owner}::uuid,${unfinished}::uuid,1,'Incomplete streamed text')`,
    );

    await f.as(
      0,
      (tx) => tx.$queryRaw`SELECT vaartiva_request_ai(${sid}::uuid,${randomUUID()}::uuid,false)`,
    );
    const stopping = await f.as(
      0,
      async (tx) => (await tx.$queryRaw`SELECT vaartiva_ai_view(${sid}::uuid) AS s`)[0].s,
    );
    assert.equal(stopping.state, 'STOPPING');
    const cancelled = (
      await f.owner.query('SELECT status,response FROM meeting_ai_interactions WHERE id=$1', [
        unfinished,
      ])
    ).rows[0];
    assert.equal(cancelled.status, 'CANCELLED');
    assert.equal(cancelled.response, null);

    await f.as(
      0,
      (tx) =>
        tx.$queryRaw`SELECT vaartiva_ai_removed(${sid}::uuid,${a.generation}::integer,${a.dispatchId}::uuid)`,
    );
    assert.equal(
      (
        await f.as(
          0,
          async (tx) => (await tx.$queryRaw`SELECT vaartiva_ai_view(${sid}::uuid) AS s`)[0].s,
        )
      ).state,
      'STOPPED',
    );
    assert.equal(
      (await f.owner.query('SELECT audio_state FROM meeting_ai_interactions WHERE id=$1', [r4]))
        .rows[0].audio_state,
      'CANCELLED',
    );
  },
);

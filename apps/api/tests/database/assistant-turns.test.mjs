import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { transcriptionFixture } from './transcription-fixture.mjs';

test(
  'VRT-112/115/116: concurrent claims, stable cancellation, segments, stale output and deadlines',
  { timeout: 120000 },
  async (t) => {
    const f = await transcriptionFixture(t),
      sid = f.sessionId,
      owner = randomUUID();
    await f.owner.query(
      "UPDATE knowledge_governance_policies SET version='APPROVED-TURNS-TEST',public_ai_allowed=true,public_ai_provider_id='synthetic-test',public_ai_max_age_seconds=3600,public_ai_voice_allowed=true WHERE workspace_id=$1",
      [f.workspaceId],
    );
    const state = await f.as(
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
          tx.$queryRaw`SELECT vaartiva_ai_heartbeat(${sid}::uuid,${state.dispatchId}::uuid,1,${owner}::uuid,${connected})`,
      );
    await beat(false);
    await beat();
    const enqueue = (rid, voice = false) =>
      f.as(
        1,
        (tx) =>
          tx.$queryRaw`SELECT vaartiva_ai_enqueue_voice(${sid}::uuid,${rid}::uuid,'Synthetic question',${voice})`,
      );
    const work = (op, rid = null, text = null, token = owner) =>
      f.as(
        0,
        async (tx) =>
          (
            await tx.$queryRaw`SELECT vaartiva_ai_work(${sid}::uuid,${state.dispatchId}::uuid,1,${token}::uuid,${rid}::uuid,${op},${text},'[]'::jsonb,'{}'::jsonb) AS w`
          )[0].w,
      );
    const cancel = (rid, i = 1) =>
      f.as(
        i,
        async (tx) =>
          (await tx.$queryRaw`SELECT vaartiva_ai_cancel(${sid}::uuid,${rid}::uuid) AS cancelled`)[0]
            .cancelled,
      );
    const first = randomUUID(),
      second = randomUUID();
    await Promise.all([enqueue(first), enqueue(second)]);
    const claims = await Promise.all([work('claim'), work('claim')]);
    assert.equal(claims.filter(Boolean).length, 1);
    const active = claims.find(Boolean).id;
    const member = randomUUID();
    await f.owner.query(
      "INSERT INTO workspace_members(id,workspace_id,user_id,role) VALUES($1,$2,$3,'MEMBER')",
      [member, f.workspaceId, f.users[2].userId],
    );
    await f.owner.query(
      "INSERT INTO meeting_participants(workspace_id,meeting_id,workspace_member_id,role) VALUES($1,$2,$3,'PARTICIPANT')",
      [f.workspaceId, f.meetingId, member],
    );
    await assert.rejects(cancel(active, 2));
    assert.deepEqual(await Promise.all([cancel(active), cancel(active), cancel(active)]), [
      true,
      true,
      true,
    ]);
    assert.equal(await work('complete', active, 'Late text'), null);
    await assert.rejects(work('check', active, null, randomUUID()));
    const following = (await work('claim')).id;
    assert.notEqual(following, active);
    await cancel(following);
    const terminal = await f.owner.query('SELECT status FROM meeting_ai_interactions WHERE id=$1', [
      active,
    ]);
    assert.equal(terminal.rows[0].status, 'CANCELLED');
    for (const status of ['QUEUED', 'GENERATING', 'SPEAKING', 'COMPLETED', 'FAILED', 'TIMED_OUT'])
      await assert.rejects(
        f.owner.query('UPDATE meeting_ai_interactions SET status=$2 WHERE id=$1', [active, status]),
      );
    const timeout = randomUUID();
    await enqueue(timeout);
    await work('claim');
    await f.owner.query(
      "UPDATE meeting_ai_interactions SET deadline_at=clock_timestamp()-interval '1 second' WHERE id=$1",
      [timeout],
    );
    assert.equal(await work('complete', timeout, 'Too late'), null);
    assert.equal(
      (await f.owner.query('SELECT status FROM meeting_ai_interactions WHERE id=$1', [timeout]))
        .rows[0].status,
      'TIMED_OUT',
    );
    // Voice is a separate audience gate, including the added third participant.
    await f.as(0, (tx) => tx.$queryRaw`SELECT vaartiva_ai_set_speech(${sid}::uuid,true)`);
    for (const i of [0, 1, 2])
      await f.as(
        i,
        (tx) =>
          tx.$queryRaw`SELECT vaartiva_ai_speech_decide(${sid}::uuid,'GRANTED','APPROVED-TURNS-TEST',${randomUUID()}::uuid,0)`,
      );
    await beat();
    const voiced = randomUUID();
    await enqueue(voiced, true);
    await work('claim');
    const partial = (rev, text) =>
      f.as(
        0,
        async (tx) =>
          (
            await tx.$queryRaw`SELECT vaartiva_ai_partial(${sid}::uuid,${state.dispatchId}::uuid,1,${owner}::uuid,${voiced}::uuid,${rev}::integer,${text}) AS accepted`
          )[0].accepted,
      );
    const segment = (seq, start, end, published = false) =>
      f.as(
        0,
        async (tx) =>
          (
            await tx.$queryRaw`SELECT vaartiva_ai_segment(${sid}::uuid,${state.dispatchId}::uuid,1,${owner}::uuid,${voiced}::uuid,${seq}::integer,${start}::integer,${end}::integer,${published}) AS accepted`
          )[0].accepted,
      );
    assert.equal(await segment(0, 0, 7), false, 'No synthesis commitment before accepted text');
    assert.equal(await partial(1, 'First. Second.'), true);
    await assert.rejects(work('complete', voiced, 'A rewritten answer'));
    assert.equal(await segment(1, 7, 14), false);
    assert.equal(await segment(0, 0, 7), true);
    assert.equal(await segment(0, 0, 7), true);
    assert.equal(await segment(0, 0, 6), false);
    assert.equal(await segment(0, 0, 7, true), false, 'Text commit alone is not audio publication');
    await f.as(
      0,
      (tx) =>
        tx.$queryRaw`SELECT vaartiva_ai_voice_started(${sid}::uuid,${voiced}::uuid,1,${state.dispatchId}::uuid,${owner}::uuid)`,
    );
    assert.equal(await segment(0, 0, 7, true), true);
    assert.equal(await segment(0, 0, 7, true), true);
    assert.equal(await segment(1, 7, 14), true);
    await cancel(voiced);
    assert.equal(await segment(1, 7, 14, true), false);
    assert.equal(await partial(2, 'First. Second. late'), false);
    assert.equal(await work('complete', voiced, 'First. Second.'), null);
    const saved = (
      await f.owner.query(
        'SELECT status,response,published_characters,stream_segments FROM meeting_ai_interactions WHERE id=$1',
        [voiced],
      )
    ).rows[0];
    assert.equal(saved.status, 'CANCELLED');
    assert.equal(saved.response, null);
    assert.equal(saved.published_characters, 7);
    assert.equal(saved.stream_segments.length, 2);
    await beat();
    const race = randomUUID();
    await enqueue(race);
    await work('claim');
    await Promise.all([cancel(race), work('complete', race, 'Race answer')]);
    assert.ok(
      ['CANCELLED', 'COMPLETED'].includes(
        (await f.owner.query('SELECT status FROM meeting_ai_interactions WHERE id=$1', [race]))
          .rows[0].status,
      ),
    );
    const transitions = {
      QUEUED: ['QUEUED', 'GENERATING', 'CANCELLED', 'FAILED', 'TIMED_OUT'],
      GENERATING: ['GENERATING', 'SPEAKING', 'COMPLETED', 'CANCELLED', 'FAILED', 'TIMED_OUT'],
      SPEAKING: ['SPEAKING', 'COMPLETED', 'CANCELLED', 'FAILED', 'TIMED_OUT'],
      COMPLETED: ['COMPLETED'],
      CANCELLED: ['CANCELLED'],
      FAILED: ['FAILED'],
      TIMED_OUT: ['TIMED_OUT'],
    };
    const client = await f.owner.connect();
    try {
      for (const [from, allowed] of Object.entries(transitions))
        for (const to of Object.keys(transitions)) {
          await client.query('BEGIN');
          try {
            const id = randomUUID();
            await client.query(
              "INSERT INTO meeting_ai_interactions(id,session_id,requester_id,prompt,response,status,generation,retain_until) VALUES($1,$2,$3,'State test','Valid text',$4,1,clock_timestamp()+interval '1 hour')",
              [id, sid, f.users[0].userId, from],
            );
            const change = () =>
              client.query('UPDATE meeting_ai_interactions SET status=$2 WHERE id=$1', [id, to]);
            if (allowed.includes(to)) await change();
            else await assert.rejects(change());
          } finally {
            await client.query('ROLLBACK');
          }
        }
    } finally {
      client.release();
    }
  },
);

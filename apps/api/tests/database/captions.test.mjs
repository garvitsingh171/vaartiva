import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { attributedFixture } from './transcription-fixture.mjs';

test(
  'VRT-106: interim expiry, revision CAS, meeting authorization and final precedence',
  { timeout: 120000 },
  async (t) => {
    const f = await attributedFixture(t);
    await f.consent(0);
    await f.consent(1);
    const [track] = await f.snapshot();
    const lease = await f.as(
      0,
      async (tx) =>
        (
          await tx.$queryRaw`SELECT vaartiva_claim_transcription(${track.id}::uuid,${randomUUID()}::uuid,${randomUUID()}::uuid) AS l`
        )[0].l,
    );
    const start = new Date(Date.parse(lease.startedAt) + 1),
      end = new Date(start.getTime() + 1),
      id = randomUUID();
    await f.as(
      0,
      (tx) =>
        tx.$queryRaw`SELECT vaartiva_renew_transcription(${lease.streamId}::uuid,${lease.leaseToken}::uuid,${start}::timestamptz,${end}::timestamptz,true)`,
    );
    const put = (rev, text) =>
      f.as(
        0,
        (tx) =>
          tx.$queryRaw`SELECT vaartiva_store_caption(${lease.streamId}::uuid,${lease.leaseToken}::uuid,${id}::uuid,${rev}::integer,${text},${start}::timestamptz,${end}::timestamptz,1)`,
      );
    const read = (i) =>
      f.as(
        i,
        async (tx) =>
          (await tx.$queryRaw`SELECT vaartiva_read_captions(${f.sessionId}::uuid) AS p`)[0].p,
      );
    await put(2, 'current');
    await put(1, 'stale');
    assert.equal((await read(1))[0].text, 'current');
    assert.equal(
      (await f.owner.query('SELECT count(*) FROM meeting_transcript_events')).rows[0].count,
      '0',
    );
    await assert.rejects(read(2));
    await f.owner.query(
      "UPDATE meeting_caption_partials SET expires_at=clock_timestamp()-interval '1 second'",
    );
    assert.deepEqual(await read(0), []);
    await f.worker.query('SELECT vaartiva_caption_retention(1000)');
    assert.equal(
      (await f.owner.query('SELECT count(*) FROM meeting_caption_partials')).rows[0].count,
      '0',
    );
    await put(3, 'new');
    await f.owner.query(
      "INSERT INTO meeting_transcript_events(id,track_id,stream_id,kind,started_at,ended_at,body,request_digest,retain_until) VALUES($1,$2,$3,'FINAL',$4,$5,'final',$6,clock_timestamp()+interval '1 hour')",
      [id, track.id, lease.streamId, start, end, '0'.repeat(64)],
    );
    assert.deepEqual(await read(1), []);
    assert.equal(
      (await f.owner.query('SELECT count(*) FROM meeting_caption_partials')).rows[0].count,
      '0',
    );
    await put(99, 'late');
    assert.deepEqual(await read(0), []);
  },
);

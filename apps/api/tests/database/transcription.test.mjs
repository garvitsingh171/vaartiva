import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { attributedFixture } from './transcription-fixture.mjs';
import {
  captureEvent,
  persistCaptureEvent,
} from '../../dist/modules/meeting/transcription-persistence.js';

function barrier() {
  let resolve;
  const promise = new Promise((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

test(
  'VRT-104/105: leased stream ownership, authorized finals/gaps, revocation, rollback and retention',
  { timeout: 120000 },
  async (t) => {
    const f = await attributedFixture(t),
      [track] = await f.snapshot();
    const claim = (streamId = randomUUID(), ownerId = randomUUID()) =>
      f.as(
        0,
        async (tx) =>
          (
            await tx.$queryRaw`SELECT vaartiva_claim_transcription(${track.id}::uuid,${streamId}::uuid,${ownerId}::uuid) AS lease`
          )[0].lease,
      );
    let lease, event, interval;
    const persist = (e) =>
      persistCaptureEvent(
        f.db,
        f.users[0],
        f.workspaceId,
        track.id,
        lease.streamId,
        lease.leaseToken,
        captureEvent(e),
        1,
      );
    await t.test(
      'unknown consent denies streams and two workers cannot own the same track generation',
      async () => {
        await assert.rejects(claim());
        await f.consent(0);
        await f.consent(1);
        await f.snapshot();
        const results = await Promise.allSettled([claim(), claim()]);
        assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
        lease = results.find((r) => r.status === 'fulfilled').value;
        assert.ok(lease.validForMs > 0 && lease.validForMs <= 1000);
      },
    );
    await t.test(
      'only reported authorized audio intervals can produce finalized events',
      async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
        const now = (await f.owner.query('SELECT clock_timestamp() AS now')).rows[0].now;
        interval = {
          start: new Date(Date.parse(lease.startedAt) + 1).toISOString(),
          end: new Date(now).toISOString(),
        };
        event = {
          eventId: randomUUID(),
          kind: 'FINAL',
          final: true,
          startedAt: interval.start,
          endedAt: interval.end,
          text: 'Synthetic finalized words',
          language: 'en',
        };
        await assert.rejects(persist(event));
        await f.as(
          0,
          (tx) =>
            tx.$queryRaw`SELECT vaartiva_renew_transcription(${lease.streamId}::uuid,${lease.leaseToken}::uuid,${new Date(interval.start)}::timestamptz,${new Date(interval.end)}::timestamptz,true)`,
        );
        assert.equal((await persist(event)).eventId, event.eventId);
        assert.equal(
          (await f.owner.query('SELECT count(*) FROM knowledge_documents')).rows[0].count,
          '0',
        );
      },
    );
    await t.test(
      'exact callback retries are idempotent; altered payload and unauthorized intervals conflict',
      async () => {
        await persist(event);
        await assert.rejects(persist({ ...event, text: 'different' }), { status: 409 });
        await assert.rejects(
          persist({
            ...event,
            eventId: randomUUID(),
            startedAt: new Date(Date.parse(interval.start) - 10000).toISOString(),
          }),
          { status: 400 },
        );
        assert.equal(
          (await f.owner.query('SELECT count(*) FROM meeting_transcript_events')).rows[0].count,
          '1',
        );
        await assert.rejects(
          f.as(
            2,
            (tx) =>
              tx.$queryRaw`SELECT vaartiva_read_transcript_events(${f.sessionId}::uuid,NULL,NULL)`,
          ),
        );
        await assert.rejects(
          f.as(
            0,
            (tx) =>
              tx.$queryRaw`SELECT vaartiva_store_transcript_event(${track.id}::uuid,${lease.streamId}::uuid,${randomUUID()}::uuid,${randomUUID()}::uuid,'FINAL',NULL,NULL,'forged',NULL,NULL,${'a'.repeat(64)})`,
          ),
        );
      },
    );
    await t.test(
      'out-of-order distinct finals persist by stable event identity, never by text deduplication',
      async () => {
        const start = Date.parse(interval.start),
          end = Date.parse(interval.end),
          middle = Math.floor((start + end) / 2);
        assert.ok(middle > start && middle < end);
        for (const [a, b] of [
          [middle, end],
          [start, middle],
        ])
          await persist({
            ...event,
            eventId: randomUUID(),
            startedAt: new Date(a).toISOString(),
            endedAt: new Date(b).toISOString(),
          });
        assert.equal(
          (await f.owner.query('SELECT count(*) FROM meeting_transcript_events')).rows[0].count,
          '3',
        );
      },
    );
    await t.test(
      'revocation serialized ahead of a pending callback fences the old processing generation',
      async () => {
        const ready = barrier(),
          release = barrier(),
          c = await f.current(0);
        const revoke = f.as(0, async (tx) => {
          await tx.$queryRaw`SELECT vaartiva_decide_processing_consent(${f.sessionId}::uuid,'LIVE_TRANSCRIPTION','WITHDRAWN','APPROVED-TRANSCRIPTION-TEST-2',${randomUUID()}::uuid,${BigInt(c.revision)})`;
          ready.resolve();
          await release.promise;
        });
        await ready.promise;
        const result = persist({ ...event, eventId: randomUUID() });
        release.resolve();
        await revoke;
        await assert.rejects(result, { status: 409 });
        await assert.rejects(
          f.as(
            0,
            (tx) =>
              tx.$queryRaw`SELECT vaartiva_renew_transcription(${lease.streamId}::uuid,${lease.leaseToken}::uuid,NULL,NULL,true)`,
          ),
        );
        const current = await f.current(0);
        await f.consent(0, 'GRANTED', current.revision);
        await f.snapshot();
        await assert.rejects(persist({ ...event, eventId: randomUUID() }), { status: 409 });
      },
    );
    await t.test(
      'gap insertion and stream invalidation roll back together on a database failure',
      async () => {
        await f.owner.query(
          "CREATE FUNCTION test_reject_stream_stop() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.stopped_at IS NOT NULL THEN RAISE EXCEPTION 'Synthetic stop failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER test_reject_stream_stop BEFORE UPDATE ON meeting_transcription_streams FOR EACH ROW EXECUTE FUNCTION test_reject_stream_stop()",
        );
        const key = randomUUID();
        await assert.rejects(
          persist({
            eventId: key,
            kind: 'GAP',
            reason: 'CONSENT_REVOKED',
            startedAt: null,
            endedAt: null,
          }),
        );
        assert.equal(
          (await f.owner.query('SELECT count(*) FROM meeting_transcript_events WHERE id=$1', [key]))
            .rows[0].count,
          '0',
        );
        assert.equal(
          (
            await f.owner.query(
              'SELECT stopped_at FROM meeting_transcription_streams WHERE id=$1',
              [lease.streamId],
            )
          ).rows[0].stopped_at,
          null,
        );
        await f.owner.query(
          'DROP TRIGGER test_reject_stream_stop ON meeting_transcription_streams; DROP FUNCTION test_reject_stream_stop()',
        );
      },
    );
    await t.test(
      'operational gaps close only their own stream, deduplicate, and never invent a speech interval',
      async () => {
        const gap = {
          eventId: randomUUID(),
          kind: 'GAP',
          reason: 'CONSENT_REVOKED',
          startedAt: null,
          endedAt: null,
        };
        assert.equal((await persist(gap)).eventId, gap.eventId);
        await persist(gap);
        assert.equal((await persist({ ...gap, eventId: randomUUID() })).eventId, gap.eventId);
        lease = await claim();
        await f.owner.query(
          `UPDATE meeting_transcription_streams SET lease_until=clock_timestamp()-interval '1 second' WHERE id=$1`,
          [lease.streamId],
        );
        const replacement = await claim();
        assert.notEqual(replacement.streamId, lease.streamId);
        await persist({
          eventId: randomUUID(),
          kind: 'GAP',
          reason: 'WORKER_INTERRUPTED',
          startedAt: null,
          endedAt: null,
        });
        assert.equal(
          (
            await f.owner.query(
              'SELECT stopped_at FROM meeting_transcription_streams WHERE id=$1',
              [replacement.streamId],
            )
          ).rows[0].stopped_at,
          null,
        );
        lease = replacement;
      },
    );
    await t.test(
      'retention honors exact holds, denies expired reads, and deletes through the restricted maintenance role',
      async () => {
        await f.owner.query(
          "UPDATE knowledge_governance_policies SET version='APPROVED-RETENTION-CLAMP',transcription_max_age_seconds=1 WHERE workspace_id=$1",
          [f.workspaceId],
        );
        assert.equal(
          (
            await f.owner.query(
              "SELECT bool_and(retain_until<=COALESCE(started_at,created_at)+interval '1 second') AS clamped FROM meeting_transcript_events",
            )
          ).rows[0].clamped,
          true,
        );
        assert.equal(
          (
            await f.owner.query(
              'SELECT max(retention_seconds) AS maximum FROM meeting_transcription_streams',
            )
          ).rows[0].maximum,
          1,
        );
        await f.owner.query(
          `UPDATE meeting_transcript_events SET retain_until=clock_timestamp()-interval '1 second' WHERE id=$1`,
          [event.eventId],
        );
        const hold = randomUUID();
        await f.owner.query(
          `INSERT INTO retention_holds(id,category,resource_id,reason_code,approved_by,review_at,policy_version) VALUES($1,'TRANSCRIPT_CAPTURE',$2,'SYNTHETIC_HOLD','test',clock_timestamp()+interval '1 day','APPROVED-TRANSCRIPTION-TEST-2')`,
          [hold, event.eventId],
        );
        await f.worker.query('SELECT vaartiva_transcription_retention(100)');
        assert.equal(
          (
            await f.owner.query('SELECT count(*) FROM meeting_transcript_events WHERE id=$1', [
              event.eventId,
            ])
          ).rows[0].count,
          '1',
        );
        const rows = await f.as(
          0,
          async (tx) =>
            (
              await tx.$queryRaw`SELECT vaartiva_read_transcript_events(${f.sessionId}::uuid,NULL,NULL) AS events`
            )[0].events,
        );
        assert.equal(
          rows.some((e) => e.id === event.eventId),
          false,
        );
        await f.owner.query(
          'UPDATE retention_holds SET released_at=clock_timestamp() WHERE id=$1',
          [hold],
        );
        await f.worker.query('SELECT vaartiva_transcription_retention(100)');
        assert.equal(
          (
            await f.owner.query('SELECT count(*) FROM meeting_transcript_events WHERE id=$1', [
              event.eventId,
            ])
          ).rows[0].count,
          '0',
        );
      },
    );
    await t.test(
      'authorized capture deletion tombstones content, closes all owned streams and cleans retained bytes',
      async () => {
        await f.as(
          0,
          (tx) => tx.$queryRaw`SELECT vaartiva_delete_transcript_capture(${f.sessionId}::uuid)`,
        );
        const rows = await f.as(
          0,
          async (tx) =>
            (
              await tx.$queryRaw`SELECT vaartiva_read_transcript_events(${f.sessionId}::uuid,NULL,NULL) AS events`
            )[0].events,
        );
        assert.deepEqual(rows, []);
        await f.worker.query('SELECT vaartiva_transcription_retention(100)');
        assert.equal(
          (await f.owner.query('SELECT count(*) FROM meeting_transcript_events')).rows[0].count,
          '0',
        );
        assert.equal((await f.gate(track.id)).eligible, false);
      },
    );
    await t.test(
      'session event capacity is bounded and returns an explicit retry-safe limit',
      async () => {
        await f.owner.query(
          `INSERT INTO meeting_transcript_events(id,track_id,kind,reason,request_digest,retain_until) SELECT gen_random_uuid(),$1,'GAP','CONSENT_NOT_GRANTED',repeat('a',64),clock_timestamp()+interval '1 hour' FROM generate_series(1,1200)`,
          [track.id],
        );
        await assert.rejects(
          persistCaptureEvent(
            f.db,
            f.users[0],
            f.workspaceId,
            track.id,
            null,
            null,
            captureEvent({
              eventId: randomUUID(),
              kind: 'GAP',
              reason: 'CAPACITY_LIMIT',
              startedAt: null,
              endedAt: null,
            }),
            1,
          ),
          { status: 429, code: 'CAPACITY_LIMIT' },
        );
        assert.equal(
          (await f.owner.query('SELECT count(*) FROM meeting_transcript_events')).rows[0].count,
          '1200',
        );
      },
    );
  },
);

test(
  'VRT-104/105: stop/start revision fences stale claim, renew and finalized callbacks atomically',
  { timeout: 120000 },
  async (t) => {
    const f = await attributedFixture(t);
    await f.consent(0);
    await f.consent(1);
    const [track] = await f.snapshot();
    const claim = (revision) =>
      f.as(
        0,
        async (tx) =>
          (
            await tx.$queryRaw`SELECT vaartiva_claim_transcription(${track.id}::uuid,${randomUUID()}::uuid,${randomUUID()}::uuid,${revision}::integer) AS lease`
          )[0].lease,
      );
    const lease = await claim(1);
    await new Promise((resolve) => setTimeout(resolve, 10));
    const clock = (await f.owner.query('SELECT clock_timestamp() AS now')).rows[0].now;
    const start = new Date(Date.parse(lease.startedAt) + 1).toISOString(),
      end = new Date(clock).toISOString();
    await f.as(
      0,
      (tx) =>
        tx.$queryRaw`SELECT vaartiva_renew_transcription(${lease.streamId}::uuid,${lease.leaseToken}::uuid,${new Date(start)}::timestamptz,${new Date(end)}::timestamptz,true,1)`,
    );
    const event = captureEvent({
      eventId: randomUUID(),
      kind: 'FINAL',
      final: true,
      startedAt: start,
      endedAt: end,
      text: 'Synthetic pre-stop speech',
      language: null,
    });
    const persist = (value) =>
      persistCaptureEvent(
        f.db,
        f.users[0],
        f.workspaceId,
        track.id,
        lease.streamId,
        lease.leaseToken,
        value,
        1,
      );
    await persist(event);
    await f.as(
      0,
      (tx) => tx.$queryRaw`SELECT vaartiva_set_transcription(${f.sessionId}::uuid,1,false)`,
    );
    await f.as(
      0,
      (tx) => tx.$queryRaw`SELECT vaartiva_set_transcription(${f.sessionId}::uuid,2,true)`,
    );
    await assert.rejects(claim(1));
    await assert.rejects(
      f.as(
        0,
        (tx) =>
          tx.$queryRaw`SELECT vaartiva_renew_transcription(${lease.streamId}::uuid,${lease.leaseToken}::uuid,NULL,NULL,true,1)`,
      ),
    );
    await assert.rejects(persist({ ...event, eventId: randomUUID() }), { status: 409 });
    assert.equal((await persist(event)).eventId, event.eventId);
    await persist(
      captureEvent({
        eventId: randomUUID(),
        kind: 'GAP',
        reason: 'STREAM_RESTART',
        startedAt: null,
        endedAt: null,
      }),
    );
    await f.snapshot();
    const next = await claim(3);
    assert.notEqual(next.streamId, lease.streamId);
    assert.equal(
      (
        await f.owner.query(
          'SELECT request_revision FROM meeting_transcription_streams WHERE id=$1',
          [next.streamId],
        )
      ).rows[0].request_revision,
      3,
    );
    await assert.rejects(
      f.as(
        0,
        (tx) =>
          tx.$queryRaw`SELECT vaartiva_renew_transcription(${next.streamId}::uuid,${next.leaseToken}::uuid,NULL,NULL,true,1)`,
      ),
    );
  },
);

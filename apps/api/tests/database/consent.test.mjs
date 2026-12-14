import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { transcriptionFixture } from './transcription-fixture.mjs';
import {
  recordTranscriptConsent,
  transcriptIndexingStatus,
} from '../../dist/modules/knowledge/transcript-indexing.js';

test(
  'VRT-102: ledger transitions, concurrency, authorization, retries and transaction rollback',
  { timeout: 120000 },
  async (t) => {
    const f = await transcriptionFixture(t);
    await t.test('unknown is durable absence; withdrawal and invalid scopes fail', async () => {
      assert.equal((await f.current(0)).decision, 'UNKNOWN');
      await assert.rejects(f.decide(0, 'WITHDRAWN'));
      await assert.rejects(f.decide(0, 'GRANTED', '0', randomUUID(), 'RECORDING'));
      assert.equal((await f.current(0)).revision, '0');
    });
    let grantRevision;
    await t.test(
      'grant is attributed to the authenticated actor, append-oriented and idempotent',
      async () => {
        const key = randomUUID(),
          id = await f.decide(0, 'GRANTED', '0', key);
        assert.equal(await f.decide(0, 'GRANTED', '0', key), id);
        await assert.rejects(f.decide(0, 'DENIED', '0', key));
        const c = await f.current(0);
        grantRevision = c.revision;
        assert.equal(c.previousDecision, 'UNKNOWN');
        assert.equal(c.userId, f.users[0].userId);
        assert.equal((await f.current(1)).decision, 'UNKNOWN');
        await assert.rejects(
          f.as(
            0,
            (tx) =>
              tx.$executeRaw`UPDATE meeting_processing_consents SET decision='DENIED' WHERE id=${id}::uuid`,
          ),
        );
        await assert.rejects(
          f.as(
            0,
            (tx) => tx.$executeRaw`DELETE FROM meeting_processing_consents WHERE id=${id}::uuid`,
          ),
        );
      },
    );
    await t.test(
      'concurrent decline/withdrawal has one winner; stale grants cannot resurrect it',
      async () => {
        const results = await Promise.allSettled([
          f.decide(0, 'WITHDRAWN', grantRevision),
          f.decide(0, 'DENIED', grantRevision),
        ]);
        assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
        assert.notEqual((await f.current(0)).decision, 'GRANTED');
        await assert.rejects(f.decide(0, 'GRANTED', grantRevision));
        await assert.rejects(
          f.as(
            0,
            (tx) =>
              tx.$queryRaw`SELECT vaartiva_record_processing_consent(${f.sessionId}::uuid,'LIVE_TRANSCRIPTION','GRANTED','APPROVED-TRANSCRIPTION-TEST',${randomUUID()}::uuid)`,
          ),
        );
        const rows = await f.owner.query(
          'SELECT decision,previous_decision FROM meeting_processing_consents WHERE session_id=$1 AND user_id=$2 ORDER BY sequence',
          [f.sessionId, f.users[0].userId],
        );
        assert.equal(rows.rows.length, 2);
        assert.equal(rows.rows[1].previous_decision, 'GRANTED');
      },
    );
    await t.test(
      'decline and fresh regrant require the observed revision; no-op creates no transition',
      async () => {
        await f.decide(1, 'DENIED');
        const c = await f.current(1);
        await f.decide(1, 'GRANTED', c.revision);
        const g = await f.current(1);
        assert.equal(g.previousDecision, 'DENIED');
        assert.equal(await f.decide(1, 'GRANTED', g.revision), g.id);
      },
    );
    await t.test(
      'outsider cannot read or mutate another workspace/session; absence does not authorize',
      async () => {
        await assert.rejects(f.decide(2, 'GRANTED'));
        assert.equal(
          await f.as(2, (tx) =>
            tx.meetingProcessingConsent.count({ where: { sessionId: f.sessionId } }),
          ),
          0,
        );
        await assert.rejects(
          f.as(
            0,
            (tx) =>
              tx.$queryRaw`SELECT vaartiva_decide_processing_consent(${randomUUID()}::uuid,'LIVE_TRANSCRIPTION','GRANTED','APPROVED-TRANSCRIPTION-TEST',${randomUUID()}::uuid,0::bigint)`,
          ),
        );
      },
    );
    await t.test('audit failure rolls back the ledger and projection together', async () => {
      const c = await f.current(1);
      await f.owner
        .query(`CREATE FUNCTION test_reject_consent_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='knowledge.consent.decided' THEN RAISE EXCEPTION 'Synthetic audit failure'; END IF; RETURN NEW; END $$;
      CREATE TRIGGER test_reject_consent_audit BEFORE INSERT ON access_audits FOR EACH ROW EXECUTE FUNCTION test_reject_consent_audit()`);
      await assert.rejects(f.decide(1, 'WITHDRAWN', c.revision));
      assert.equal((await f.current(1)).revision, c.revision);
      await f.owner.query(
        'DROP TRIGGER test_reject_consent_audit ON access_audits; DROP FUNCTION test_reject_consent_audit()',
      );
    });
  },
);

test('VRT-102: current revisions for both purposes survive a long history of changes to one purpose', async (t) => {
  const f = await transcriptionFixture(t);
  await f.decide(0, 'GRANTED', '0', randomUUID(), 'TRANSCRIPT_INDEXING');
  const indexing = await f.current(0, 'TRANSCRIPT_INDEXING');
  for (let i = 0; i < 22; i++) {
    await f.decide(0, i % 2 === 0 ? 'GRANTED' : 'DENIED', (await f.current(0)).revision);
  }
  const status = await transcriptIndexingStatus(f.db, f.users[0], f.workspaceId, f.meetingId);
  assert.equal(status.myDecisions.length, 2);
  assert.equal(
    status.myDecisions.find((receipt) => receipt.purpose === 'TRANSCRIPT_INDEXING').revision,
    indexing.revision,
  );
  assert.equal(
    status.myDecisions.find((receipt) => receipt.purpose === 'LIVE_TRANSCRIPTION').revision,
    (await f.current(0)).revision,
  );
  await recordTranscriptConsent(f.db, f.users[0], f.workspaceId, f.meetingId, {
    sessionId: f.sessionId,
    purpose: 'TRANSCRIPT_INDEXING',
    decision: 'WITHDRAWN',
    policyVersion: 'APPROVED-TRANSCRIPTION-TEST',
    requestId: randomUUID(),
    expectedRevision: indexing.revision,
  });
  assert.equal((await f.current(0, 'TRANSCRIPT_INDEXING')).decision, 'WITHDRAWN');
});

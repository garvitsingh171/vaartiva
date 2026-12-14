import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { attributedFixture } from './transcription-fixture.mjs';

test(
  'VRT-103: trusted attribution, publication lifecycle, source filters and current consent',
  { timeout: 120000 },
  async (t) => {
    const f = await attributedFixture(t);
    let track;
    await t.test('unknown consent denies and duplicate publications are idempotent', async () => {
      [track] = await f.snapshot();
      assert.ok(track.id);
      assert.equal((await f.gate(track.id)).eligible, false);
      assert.equal((await f.snapshot())[0].id, track.id);
      await assert.rejects(f.gate(randomUUID()));
    });
    await t.test(
      'whole-room policy blocks one missing decision; explicit selective policy excludes only that contributor',
      async () => {
        await f.consent(0);
        assert.equal((await f.gate(track.id)).eligible, false);
        await f.owner.query(
          `UPDATE knowledge_governance_policies SET version='APPROVED-TRANSCRIPTION-TEST-3',selective_transcription_allowed=true WHERE workspace_id=$1`,
          [f.workspaceId],
        );
        const current = await f.current(0);
        await f.as(
          0,
          (tx) =>
            tx.$queryRaw`SELECT vaartiva_decide_processing_consent(${f.sessionId}::uuid,'LIVE_TRANSCRIPTION','GRANTED','APPROVED-TRANSCRIPTION-TEST-3',${randomUUID()}::uuid,${BigInt(current.revision)})`,
        );
        await f.snapshot();
        assert.equal((await f.gate(track.id)).eligible, true);
      },
    );
    await t.test('mute excludes audio without creating a new attribution generation', async () => {
      assert.equal((await f.snapshot([{ ...f.publication, muted: true }]))[0].id, track.id);
      assert.equal((await f.gate(track.id)).eligible, false);
      await f.snapshot();
      assert.equal((await f.gate(track.id)).eligible, true);
    });
    await t.test('out-of-order observations cannot resurrect stale mappings', async () => {
      const begin = () =>
        f.as(
          0,
          async (tx) =>
            (await tx.$queryRaw`SELECT vaartiva_begin_audio_snapshot(${f.sessionId}::uuid) AS s`)[0]
              .s,
        );
      const old = await begin(),
        fresh = await begin();
      await f.as(
        0,
        (tx) =>
          tx.$queryRaw`SELECT vaartiva_commit_audio_snapshot(${f.sessionId}::uuid,${BigInt(fresh.observation)},'[]'::jsonb)`,
      );
      await assert.rejects(
        f.as(
          0,
          (tx) =>
            tx.$queryRaw`SELECT vaartiva_commit_audio_snapshot(${f.sessionId}::uuid,${BigInt(old.observation)},${JSON.stringify([f.publication])}::jsonb)`,
        ),
      );
      assert.equal((await f.gate(track.id)).eligible, false);
    });
    await t.test(
      'republishing creates a new generation; stale cleanup and old connection metadata cannot own it',
      async () => {
        const next = { ...f.publication, trackSid: 'TR_new' };
        const [replacement] = await f.snapshot([next]);
        assert.notEqual(replacement.id, track.id);
        assert.equal((await f.gate(track.id)).eligible, false);
        assert.equal((await f.gate(replacement.id)).eligible, true);
        await f.owner.query(
          `UPDATE meeting_connections SET revision=revision+1,active_connection_id=$3 WHERE session_id=$1 AND identity=$2`,
          [f.sessionId, f.identity, randomUUID()],
        );
        assert.equal((await f.gate(replacement.id)).eligible, false);
        assert.deepEqual(await f.snapshot([next]), []);
      },
    );
    await t.test(
      'spoofed, unsupported, duplicate microphones and cross-meeting identities never map',
      async () => {
        for (const p of [
          { ...f.publication, source: 'SCREEN_SHARE_AUDIO' },
          { ...f.publication, kind: 'VIDEO' },
          { ...f.publication, identity: `r_${randomUUID()}` },
        ])
          assert.deepEqual(await f.snapshot([p]), []);
        assert.deepEqual(
          await f.snapshot([f.publication, { ...f.publication, trackSid: 'TR_other' }]),
          [],
        );
        await assert.rejects(
          f.as(2, (tx) => tx.$queryRaw`SELECT vaartiva_begin_audio_snapshot(${f.sessionId}::uuid)`),
        );
      },
    );
  },
);

test(
  'VRT-103: admitted guest grants are attributed, remain purpose-scoped, and stop immediately on admission revocation',
  { timeout: 120000 },
  async (t) => {
    const { addTranscriptionGuest } = await import('./transcription-fixture.mjs');
    const { withAuthorizationContext } = await import(
      '../../dist/database/authorization-context.js'
    );
    const f = await attributedFixture(t),
      guest = await addTranscriptionGuest(f);
    await f.owner.query(
      "UPDATE knowledge_governance_policies SET version='APPROVED-GUEST-TRACK',selective_transcription_allowed=true WHERE workspace_id=$1",
      [f.workspaceId],
    );
    const asGuest = (fn) =>
      withAuthorizationContext(f.db, { kind: 'guest', principal: guest.principal }, fn);
    await asGuest(
      (tx) =>
        tx.$queryRaw`SELECT vaartiva_decide_processing_consent(${f.sessionId}::uuid,'LIVE_TRANSCRIPTION','GRANTED','APPROVED-GUEST-TRACK',${randomUUID()}::uuid,0::bigint)`,
    );
    await assert.rejects(
      asGuest(
        (tx) =>
          tx.$queryRaw`SELECT vaartiva_decide_processing_consent(${f.sessionId}::uuid,'TRANSCRIPT_INDEXING','GRANTED','APPROVED-GUEST-TRACK',${randomUUID()}::uuid,0::bigint)`,
      ),
    );
    const [track] = await f.snapshot([guest.publication]);
    assert.equal((await f.gate(track.id)).eligible, true);
    const [receipt] = await asGuest((tx) =>
      tx.meetingProcessingConsent.findMany({ where: { sessionId: f.sessionId } }),
    );
    assert.equal(receipt.guestId, guest.guestId);
    assert.equal(receipt.userId, null);
    await f.as(0, (tx) =>
      tx.guestIdentity.update({
        where: { id: guest.guestId },
        data: { status: 'REVOKED', revokedAt: new Date() },
      }),
    );
    assert.equal((await f.gate(track.id)).eligible, false);
    await assert.rejects(
      asGuest(
        (tx) =>
          tx.$queryRaw`SELECT vaartiva_decide_processing_consent(${f.sessionId}::uuid,'LIVE_TRANSCRIPTION','GRANTED','APPROVED-GUEST-TRACK',${randomUUID()}::uuid,${receipt.sequence})`,
      ),
    );
  },
);

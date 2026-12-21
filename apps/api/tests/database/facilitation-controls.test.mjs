import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { attributedFixture } from './transcription-fixture.mjs';
import {
  facilitationStatus,
  setFacilitation,
  decideFacilitation,
  queueProactiveSuggestion,
} from '../../dist/modules/meeting/facilitation-controls.js';
import { createAgendaItem, updateAgendaItem } from '../../dist/modules/meeting/agenda.service.js';
import { facilitatorSnapshot } from '../../dist/modules/meeting/facilitator.service.js';

test(
  'facilitation purposes: opt-in, host control, keyword track fences and proactive turn integration',
  { timeout: 120000 },
  async (t) => {
    const f = await attributedFixture(t),
      p = f.users[0],
      sid = f.sessionId,
      mid = f.meetingId;
    const vars = {
      FACILITATION_ENABLED: 'true',
      ASSISTANT_PROVIDER: 'mock',
      FACILITATOR_REMINDERS_ENABLED: 'true',
    };
    const saved = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
    Object.assign(process.env, vars);
    t.after(() => {
      for (const [k, v] of Object.entries(saved))
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
    });
    await f.owner.query(
      "UPDATE knowledge_governance_policies SET version='APPROVED-LOCAL-FACILITATION',public_ai_allowed=true,public_ai_voice_allowed=true,public_ai_provider_id='mock-local',public_ai_max_age_seconds=3600,keyword_activation_allowed=true,proactive_facilitation_allowed=true WHERE workspace_id=$1",
      [f.workspaceId],
    );
    const a = await f.as(
        0,
        async (tx) =>
          (
            await tx.$queryRaw`SELECT vaartiva_request_ai(${sid}::uuid,${randomUUID()}::uuid,true) s`
          )[0].s,
      ),
      owner = randomUUID();
    const beat = (connected = true) =>
      f.as(
        0,
        (tx) =>
          tx.$queryRaw`SELECT vaartiva_ai_heartbeat(${sid}::uuid,${a.dispatchId}::uuid,${a.generation}::integer,${owner}::uuid,${connected})`,
      );
    await beat(false);
    await beat();
    const initial = await facilitationStatus(f.db, p, mid, sid);
    assert.deepEqual(initial.keywordPhrases, ['hey vaartiva', 'हे वार्तिवा', 'हे वार्टीवा']);
    await assert.rejects(
      f.owner.query(
        'UPDATE knowledge_governance_policies SET keyword_phrases=\'["unknown"]\' WHERE workspace_id=$1',
        [f.workspaceId],
      ),
    );
    await assert.rejects(
      f.owner.query(
        'UPDATE knowledge_governance_policies SET keyword_phrases=\'["hey vaartiva"]\' WHERE workspace_id=$1',
        [f.workspaceId],
      ),
      'phrase changes require a fresh policy version and renewed purpose consent',
    );
    assert.equal(initial.proactiveEnabled, false);
    assert.equal(initial.keywordEnabled, false);
    assert.equal(initial.consents.KEYWORD_ACTIVATION.decision, 'UNKNOWN');
    await assert.rejects(setFacilitation(f.db, f.users[1], mid, sid, 1, true, true));
    await setFacilitation(f.db, p, mid, sid, 1, true, true);
    await assert.rejects(setFacilitation(f.db, p, mid, sid, 1, false, false));
    const decide = (i, purpose, decision = 'GRANTED', revision = '0', request = randomUUID()) =>
      decideFacilitation(
        f.db,
        f.users[i],
        mid,
        sid,
        purpose,
        decision,
        'APPROVED-LOCAL-FACILITATION',
        request,
        revision,
      );
    const c = await decide(0, 'KEYWORD_ACTIVATION');
    await assert.rejects(decide(0, 'KEYWORD_ACTIVATION', 'DENIED', '0'));
    const tracks = await f.snapshot();
    const track = tracks[0].id;
    const allowed = (i, revision = c.consents.KEYWORD_ACTIVATION.revision) =>
      f.as(
        i,
        async (tx) =>
          (
            await tx.$queryRaw`SELECT vaartiva_keyword_authorized(${sid}::uuid,${track}::uuid,${BigInt(revision)}) ok`
          )[0].ok,
      );
    assert.equal(await allowed(0), true);
    assert.equal(await allowed(1), false);
    assert.equal(await allowed(0, '0'), false);
    const rid = randomUUID();
    await beat();
    const enqueue = () =>
      f.as(
        0,
        (tx) =>
          tx.$queryRaw`SELECT vaartiva_enqueue_keyword(${sid}::uuid,${rid}::uuid,${track}::uuid,${BigInt(c.consents.KEYWORD_ACTIVATION.revision)},'Synthetic budget question')`,
      );
    await enqueue();
    await enqueue();
    assert.equal(
      (
        await f.owner.query('SELECT count(*)::int n FROM meeting_ai_interactions WHERE id=$1', [
          rid,
        ])
      ).rows[0].n,
      1,
    );
    await decide(0, 'KEYWORD_ACTIVATION', 'WITHDRAWN', c.consents.KEYWORD_ACTIVATION.revision);
    assert.equal(await allowed(0), false);
    assert.equal(
      (await f.owner.query('SELECT status FROM meeting_ai_interactions WHERE id=$1', [rid])).rows[0]
        .status,
      'CANCELLED',
    );
    await f.snapshot([{ ...f.publication, muted: true }]);
    assert.equal(await allowed(0), false);
    const item = await createAgendaItem(
      f.db,
      p,
      { meetingId: mid },
      { title: 'Synthetic active item', description: null, estimatedMinutes: null },
    );
    await updateAgendaItem(f.db, p, { meetingId: mid }, item.item.id, {
      expectedRevision: item.revision,
      status: 'IN_PROGRESS',
    });
    for (let i = 0; i < 5; i++) {
      await new Promise((r) => setTimeout(r, 500));
      await beat();
    }
    const g = {
      principal: p,
      meetingId: mid,
      sessionId: sid,
      generation: a.generation,
      dispatchId: a.dispatchId,
    };
    await f.as(0, (tx) => tx.$queryRaw`SELECT vaartiva_ai_set_speech(${sid}::uuid,true)`);
    for (const i of [0, 1])
      await f.as(
        i,
        (tx) =>
          tx.$queryRaw`SELECT vaartiva_ai_speech_decide(${sid}::uuid,'GRANTED','APPROVED-LOCAL-FACILITATION',${randomUUID()}::uuid,0::bigint)`,
      );
    assert.equal(
      await queueProactiveSuggestion(f.db, g),
      false,
      'host enablement does not grant the roster consent',
    );
    await decide(0, 'PROACTIVE_FACILITATION');
    await decide(1, 'PROACTIVE_FACILITATION');
    await beat();
    const snapshot = await facilitatorSnapshot(f.db, p, mid, null);
    assert.equal(snapshot.suggestions.length, 1);
    assert.equal(
      await queueProactiveSuggestion(f.db, g),
      false,
      'unknown human turn metadata must never be treated as silence permission',
    );
    for (const i of [0, 1])
      await f.as(
        i,
        (tx) =>
          tx.$queryRaw`SELECT vaartiva_decide_processing_consent(${sid}::uuid,'LIVE_TRANSCRIPTION','GRANTED','APPROVED-LOCAL-FACILITATION',${randomUUID()}::uuid,0::bigint)`,
      );
    const activeTrack = (await f.snapshot())[0];
    const lease = await f.as(
      0,
      async (tx) =>
        (
          await tx.$queryRaw`SELECT vaartiva_claim_transcription(${activeTrack.id}::uuid,${randomUUID()}::uuid,${randomUUID()}::uuid,1::integer) AS lease`
        )[0].lease,
    );
    await f.as(
      0,
      (tx) =>
        tx.$queryRaw`SELECT vaartiva_renew_transcription(${lease.streamId}::uuid,${lease.leaseToken}::uuid,NULL,NULL,true,1::integer)`,
    );
    const leases = [
      { trackId: activeTrack.id, streamId: lease.streamId, leaseToken: lease.leaseToken },
    ];
    const observation = (speaking = false, proof = leases, at = Date.now()) =>
      f.as(
        0,
        async (tx) =>
          (
            await tx.$queryRaw`SELECT vaartiva_record_turn_observation(${sid}::uuid,1::integer,${JSON.stringify(proof)}::jsonb,${speaking},${BigInt(at)}) AS ok`
          )[0].ok,
      );
    assert.equal(
      await observation(false, []),
      false,
      'incomplete track coverage cannot authorize silence',
    );
    assert.equal(
      await observation(false, leases, Date.now() - 2000),
      false,
      'stale observations are rejected',
    );
    assert.equal(await observation(), true);
    await beat();
    assert.equal(await queueProactiveSuggestion(f.db, g), true);
    const work = (op, id = null, text = null, actor = 0) =>
      f.as(
        actor,
        async (tx) =>
          (
            await tx.$queryRaw`SELECT vaartiva_ai_work(${sid}::uuid,${a.dispatchId}::uuid,${a.generation}::integer,${owner}::uuid,${id}::uuid,${op},${text},'[]'::jsonb,'{}'::jsonb) w`
          )[0].w,
      );
    const claimed = await work('claim');
    assert.equal(claimed.deterministicText.includes('agenda'), true);
    assert.equal(claimed.voiceRequested, true);
    await assert.rejects(
      work('check', claimed.id, null, 1),
      'a participant cannot mutate work with a guessed owner token',
    );
    assert.equal(
      await queueProactiveSuggestion(f.db, g),
      false,
      'cooldown and active turn prevent concurrency',
    );
    await f.as(
      0,
      (tx) =>
        tx.$queryRaw`SELECT vaartiva_renew_transcription(${lease.streamId}::uuid,${lease.leaseToken}::uuid,NULL,NULL,true,1::integer)`,
    );
    assert.equal(
      await observation(true),
      true,
      'active human metadata cancels queued or publishing proactive speech',
    );
    const last = await facilitationStatus(f.db, f.users[1], mid, sid);
    await decide(
      1,
      'PROACTIVE_FACILITATION',
      'WITHDRAWN',
      last.consents.PROACTIVE_FACILITATION.revision,
    );
    assert.equal(await work('check', claimed.id), null);
    assert.equal(
      (await f.owner.query('SELECT status FROM meeting_ai_interactions WHERE id=$1', [claimed.id]))
        .rows[0].status,
      'CANCELLED',
    );
    const rev = (await facilitationStatus(f.db, p, mid, sid)).revision;
    await setFacilitation(f.db, p, mid, sid, rev, false, false);
    assert.equal((await facilitationStatus(f.db, p, mid, sid)).proactiveEnabled, false);
  },
);

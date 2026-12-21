import { RoomServiceClient } from 'livekit-server-sdk';
import { voicePermission } from '../../dist/modules/meeting/assistant-voice.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { attributedFixture } from './transcription-fixture.mjs';
import {
  registerMeetingAgent,
  requestAgentSpeech,
  setMeetingAgent,
} from '../../dist/modules/meeting/meeting-agents.service.js';
import {
  setFacilitation,
  decideFacilitation,
} from '../../dist/modules/meeting/facilitation-controls.js';
import { createAgendaItem, updateAgendaItem } from '../../dist/modules/meeting/agenda.service.js';
import { createDecision } from '../../dist/modules/meeting/decision.service.js';
import { facilitatorSnapshot } from '../../dist/modules/meeting/facilitator.service.js';
test(
  'public floor: simultaneous agents, durable single ownership, lease fencing, quarantine and human interruption',
  { timeout: 120000 },
  async (t) => {
    const vars = {
        MULTI_AGENT_ENABLED: 'true',
        FACILITATION_ENABLED: 'true',
        FACILITATOR_REMINDERS_ENABLED: 'true',
        ASSISTANT_PROVIDER: 'mock',
        LIVEKIT_URL: 'ws://media.test',
        LIVEKIT_API_KEY: 'synthetic-key',
        LIVEKIT_API_SECRET: 'synthetic-secret-at-least-32-characters',
        LIVEKIT_DEPLOYMENT_MODE: 'self_hosted',
      },
      saved = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
    Object.assign(process.env, vars);
    t.after(() => {
      for (const [k, v] of Object.entries(saved))
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
    });
    const f = await attributedFixture(t),
      p = f.users[0],
      sid = f.sessionId,
      mid = f.meetingId,
      scope = { workspaceId: f.workspaceId, meetingId: mid, occurrenceId: null },
      sourceScope = { meetingId: mid };
    await f.owner.query(
      "UPDATE knowledge_governance_policies SET version='APPROVED-LOCAL-MULTI',public_ai_allowed=true,public_ai_voice_allowed=true,public_ai_provider_id='mock-local',public_ai_max_age_seconds=3600,proactive_facilitation_allowed=true WHERE workspace_id=$1",
      [f.workspaceId],
    );
    const a = await f.as(
        0,
        async (tx) =>
          (
            await tx.$queryRaw`SELECT vaartiva_request_ai(${sid}::uuid,${randomUUID()}::uuid,true) AS s`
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
    await setFacilitation(f.db, p, mid, sid, 1, true, false);
    await f.as(0, (tx) => tx.$queryRaw`SELECT vaartiva_ai_set_speech(${sid}::uuid,true)`);
    for (const i of [0, 1]) {
      await decideFacilitation(
        f.db,
        f.users[i],
        mid,
        sid,
        'PROACTIVE_FACILITATION',
        'GRANTED',
        'APPROVED-LOCAL-MULTI',
        randomUUID(),
        '0',
      );
      await f.as(
        i,
        (tx) =>
          tx.$queryRaw`SELECT vaartiva_ai_speech_decide(${sid}::uuid,'GRANTED','APPROVED-LOCAL-MULTI',${randomUUID()}::uuid,0::bigint)`,
      );
      await f.as(
        i,
        (tx) =>
          tx.$queryRaw`SELECT vaartiva_decide_processing_consent(${sid}::uuid,'LIVE_TRANSCRIPTION','GRANTED','APPROVED-LOCAL-MULTI',${randomUUID()}::uuid,0::bigint)`,
      );
    }
    const agenda = await createAgendaItem(f.db, p, sourceScope, {
      title: 'Synthetic active item',
      description: null,
      estimatedMinutes: null,
    });
    await updateAgendaItem(f.db, p, sourceScope, agenda.item.id, {
      expectedRevision: agenda.revision,
      status: 'IN_PROGRESS',
    });
    await createDecision(
      f.db,
      p,
      sourceScope,
      {
        title: 'Synthetic pending proposal',
        description: null,
        rationale: null,
        ownerMembershipId: null,
        agendaItemId: null,
      },
      randomUUID(),
    );
    const agendaAgent = await registerMeetingAgent(f.db, p, scope, 'agenda-facilitator', 'PUBLIC'),
      decisionAgent = await registerMeetingAgent(f.db, p, scope, 'decision-facilitator', 'PUBLIC');
    for (let i = 0; i < 5; i++) {
      await new Promise((r) => setTimeout(r, 500));
      await beat();
    }
    const first = await facilitatorSnapshot(f.db, p, mid, null);
    assert.equal(first.suggestions.length, 1);
    await f.owner.query(
      "UPDATE facilitator_suggestions SET created_at=clock_timestamp()-interval '61 seconds' WHERE id=$1",
      [first.suggestions[0].id],
    );
    const suggestions = (await facilitatorSnapshot(f.db, p, mid, null)).suggestions;
    assert.equal(suggestions.length, 2);
    const track = (await f.snapshot())[0],
      lease = await f.as(
        0,
        async (tx) =>
          (
            await tx.$queryRaw`SELECT vaartiva_claim_transcription(${track.id}::uuid,${randomUUID()}::uuid,${randomUUID()}::uuid,1::integer) AS lease`
          )[0].lease,
      ),
      proof = [{ trackId: track.id, streamId: lease.streamId, leaseToken: lease.leaseToken }];
    const quiet = async (speaking = false) => {
      await f.snapshot();
      await beat();
      await f.as(
        0,
        (tx) =>
          tx.$queryRaw`SELECT vaartiva_renew_transcription(${lease.streamId}::uuid,${lease.leaseToken}::uuid,NULL,NULL,true,1::integer)`,
      );
      return f.as(
        0,
        async (tx) =>
          (
            await tx.$queryRaw`SELECT vaartiva_record_turn_observation(${sid}::uuid,1::integer,${JSON.stringify(proof)}::jsonb,${speaking},${BigInt(Date.now())}) AS ok`
          )[0].ok,
      );
    };
    await quiet();
    const requests = [randomUUID(), randomUUID()];
    const ids = [agendaAgent.id, decisionAgent.id];
    await Promise.all(
      ids.map((iid, i) =>
        requestAgentSpeech(
          f.db,
          p,
          mid,
          sid,
          iid,
          suggestions.find((s) => s.source.kind === (i === 0 ? 'agenda' : 'decision')).id,
          requests[i],
        ),
      ),
    );
    const work = (op, rid = null, token = owner) =>
      f.as(
        0,
        async (tx) =>
          (
            await tx.$queryRaw`SELECT vaartiva_ai_work(${sid}::uuid,${a.dispatchId}::uuid,${a.generation}::integer,${token}::uuid,${rid}::uuid,${op},NULL,'[]'::jsonb,'{}'::jsonb) AS w`
          )[0].w,
      );
    const claimed = await Promise.all([work('claim'), work('claim')]);
    assert.equal(claimed.filter(Boolean).length, 1);
    const current = claimed.find(Boolean);
    assert.ok(ids.includes(current.agentInstanceId));
    assert.equal(current.floorGeneration, 1);
    const authority = {
      principal: p,
      meetingId: mid,
      sessionId: sid,
      generation: a.generation,
      dispatchId: a.dispatchId,
    };
    t.mock.method(RoomServiceClient.prototype, 'listParticipants', async () => [
      { identity: a.identity, tracks: [] },
    ]);
    const updates = t.mock.method(
      RoomServiceClient.prototype,
      'updateParticipant',
      async () => ({}),
    );
    const text = current.deterministicText;
    await f.as(
      0,
      (tx) =>
        tx.$queryRaw`SELECT vaartiva_ai_partial(${sid}::uuid,${a.dispatchId}::uuid,${a.generation}::integer,${owner}::uuid,${current.id}::uuid,1::integer,${text})`,
    );
    await f.as(
      0,
      (tx) =>
        tx.$queryRaw`SELECT vaartiva_ai_segment(${sid}::uuid,${a.dispatchId}::uuid,${a.generation}::integer,${owner}::uuid,${current.id}::uuid,0::integer,0::integer,${text.length}::integer,false)`,
    );
    assert.equal(await voicePermission(f.db, authority, owner, current.id, true), true);
    assert.equal(updates.mock.calls.at(-1).arguments[2].permission.canPublish, true);
    assert.equal(updates.mock.calls.at(-1).arguments[2].permission.canSubscribe, false);

    process.env.MULTI_AGENT_ENABLED = 'false';
    assert.equal(await voicePermission(f.db, authority, owner, current.id, true), false);
    assert.equal(
      updates.mock.calls.at(-1).arguments[2].permission.canPublish,
      false,
      'runtime disable revokes publication instead of leaving permissions enabled',
    );
    process.env.MULTI_AGENT_ENABLED = 'true';
    await quiet();
    const gate = (rid) =>
      f.as(
        0,
        async (tx) =>
          (
            await tx.$queryRaw`SELECT vaartiva_ai_voice_gate(${sid}::uuid,${rid}::uuid,${a.generation}::integer,${a.dispatchId}::uuid,${owner}::uuid) AS ok`
          )[0].ok,
      );
    assert.equal(await gate(current.id), true);
    assert.equal(await gate(requests.find((id) => id !== current.id)), false);
    await assert.rejects(work('check', current.id, randomUUID()));
    await f.owner.query(
      "UPDATE meeting_ai_sessions SET floor_lease_until=clock_timestamp()-interval '1 second' WHERE session_id=$1",
      [sid],
    );
    assert.equal(await gate(current.id), false);
    assert.equal(await work('check', current.id), null);
    assert.equal(
      await work('claim'),
      null,
      'replacement waits until short publication permits drain',
    );
    // Keep existing independently authorized capture leases live while quarantine elapses.
    for (let i = 0; i < 5; i++) {
      await new Promise((r) => setTimeout(r, 250));
      await quiet();
    }
    const replacement = await work('claim');
    assert.ok(replacement);
    assert.notEqual(replacement.id, current.id);
    assert.equal(replacement.floorGeneration, 2);
    const changes = updates.mock.callCount();
    assert.equal(await voicePermission(f.db, authority, owner, current.id, false), false);
    assert.equal(
      updates.mock.callCount(),
      changes,
      'stale release cannot touch the new floor publisher permissions',
    );
    assert.equal(await gate(current.id), false);
    await quiet(true);
    assert.equal(await gate(replacement.id), false);
    assert.equal(await work('check', replacement.id), null);
    await setMeetingAgent(f.db, p, scope, replacement.agentInstanceId, 1, false);
    assert.equal(
      (await f.as(0, (tx) => tx.$queryRaw`SELECT vaartiva_agent_floor_state(${sid}::uuid) AS s`))[0]
        .s.agentInstanceId,
      null,
    );
    assert.equal(
      (
        await f.owner.query(
          "SELECT count(*)::int n FROM meeting_ai_interactions WHERE session_id=$1 AND status IN ('GENERATING','SPEAKING')",
          [sid],
        )
      ).rows[0].n,
      0,
    );
  },
);

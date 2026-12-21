import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { transcriptionFixture } from './transcription-fixture.mjs';
import { seedKnowledge } from './discovery-fixture.mjs';
import { assertRestrictedRuntime } from '../../dist/database/client.js';
import {
  registerMeetingAgent,
  meetingAgentRoster,
  setMeetingAgent,
  createDelegation,
  revokeDelegation,
} from '../../dist/modules/meeting/meeting-agents.service.js';
import {
  createPrivateConversation,
  sendPrivateMessage,
  privateConversationSnapshot,
  deletePrivateConversation,
} from '../../dist/modules/meeting/private-assistant.service.js';
import { processAgent } from '../../dist/modules/meeting/agent-execution.service.js';
import { validPrivateSnapshot } from '@vaartiva/contracts/private-assistant';
import { validCheckpoint, validMeetingAgentRoster } from '@vaartiva/contracts/meeting-agents';
const output = {
  status: 'answered',
  claims: [{ text: 'Synthetic budget policy', evidence: ['source-0'] }],
  limitations: [],
};
function gates(t) {
  const vars = { MULTI_AGENT_ENABLED: 'true', AGENTS_ENABLED: 'true', ASSISTANT_PROVIDER: 'mock' },
    saved = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  Object.assign(process.env, vars);
  t.after(() => {
    for (const [k, v] of Object.entries(saved))
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
  });
}
test(
  'meeting identities and delegation: server definitions, stable concurrency, private roster isolation and least privilege',
  { timeout: 120000 },
  async (t) => {
    gates(t);
    const f = await transcriptionFixture(t),
      p = f.users[0],
      scope = { workspaceId: f.workspaceId, meetingId: f.meetingId, occurrenceId: null };
    await assertRestrictedRuntime(f.db);
    const register = (who, def, visibility = 'PUBLIC', s = scope) =>
      registerMeetingAgent(f.db, f.users[who], s, def, visibility);
    const [a, b] = await Promise.all([
      register(0, 'agenda-facilitator'),
      register(0, 'agenda-facilitator'),
    ]);
    assert.equal(a.id, b.id);
    const decision = await register(0, 'decision-facilitator');
    assert.notEqual(a.id, decision.id);
    const privateAgent = await register(0, 'knowledge-specialist', 'PRIVATE');
    await register(1, 'decision-analyst', 'PRIVATE');
    await register(0, 'meeting-summary', 'BACKGROUND');
    const roster = await meetingAgentRoster(f.db, f.users[1], scope);
    assert.equal(validMeetingAgentRoster(roster), true);
    assert.equal(roster.agents.length, 2);
    assert.ok(roster.agents.every((a) => a.visibility === 'PUBLIC'));
    await assert.rejects(register(1, 'agenda-facilitator'));
    await assert.rejects(register(0, 'human-admin'));
    await assert.rejects(register(0, 'knowledge-specialist', 'PUBLIC'));
    await assert.rejects(register(2, 'agenda-facilitator'));
    await assert.rejects(
      register(0, 'agenda-facilitator', 'PUBLIC', { ...scope, workspaceId: f.otherWorkspaceId }),
    );
    const grant = randomUUID(),
      expires = new Date(Date.now() + 30000);
    await createDelegation(f.db, p, scope, grant, privateAgent.id, 'knowledge_retrieval', expires);
    await createDelegation(f.db, p, scope, grant, privateAgent.id, 'knowledge_retrieval', expires);
    await assert.rejects(
      createDelegation(
        f.db,
        f.users[1],
        scope,
        randomUUID(),
        privateAgent.id,
        'knowledge_retrieval',
        expires,
      ),
    );
    for (const cap of ['vote', 'approve_decision', 'subdelegate', 'public_speech', 'send_email'])
      await assert.rejects(
        createDelegation(f.db, p, scope, randomUUID(), privateAgent.id, cap, expires),
      );
    await assert.rejects(
      createDelegation(
        f.db,
        p,
        scope,
        randomUUID(),
        privateAgent.id,
        'knowledge_retrieval',
        new Date(Date.now() - 1),
      ),
    );
    await revokeDelegation(f.db, p, scope, grant);
    await revokeDelegation(f.db, p, scope, grant);
    assert.equal(
      (
        await f.as(
          0,
          (tx) =>
            tx.$queryRaw`SELECT vaartiva_agent_authority_current(${privateAgent.id}::uuid,${grant}::uuid) AS ok`,
        )
      )[0].ok,
      false,
    );
    await setMeetingAgent(f.db, p, scope, a.id, 1, false);
    await assert.rejects(register(0, 'agenda-facilitator'));
    await assert.rejects(setMeetingAgent(f.db, f.users[1], scope, decision.id, 1, false));
    await setMeetingAgent(f.db, p, scope, a.id, 2, true);
    assert.equal((await register(0, 'agenda-facilitator')).id, a.id);
    await f.owner.query("UPDATE workspace_members SET role='OWNER' WHERE id=$1", [
      f.users[1].memberId,
    ]);
    await f.owner.query('UPDATE workspace_members SET removed_at=clock_timestamp() WHERE id=$1', [
      p.memberId,
    ]);
    await assert.rejects(meetingAgentRoster(f.db, p, scope));
  },
);
test(
  'private whisper recovery: fenced takeover, original budget/deadline, recipient route, revocation and deletion',
  { timeout: 120000 },
  async (t) => {
    gates(t);
    const f = await transcriptionFixture(t),
      p = f.users[0],
      w = f.workspaceId,
      scope = { workspaceId: w, meetingId: f.meetingId, occurrenceId: null };
    await seedKnowledge(f, { title: 'budget', text: 'Synthetic budget policy' });
    const a = await registerMeetingAgent(f.db, p, scope, 'knowledge-specialist', 'PRIVATE'),
      grant = randomUUID(),
      cid = randomUUID(),
      mid = randomUUID();
    await createDelegation(
      f.db,
      p,
      scope,
      grant,
      a.id,
      'knowledge_retrieval',
      new Date(Date.now() + 60000),
    );
    await createPrivateConversation(f.db, p, scope, cid);
    const send = () =>
      sendPrivateMessage(f.db, p, w, cid, mid, 'budget', 'knowledge-specialist', undefined, {
        destination: 'PRIVATE_WHISPER_TEXT',
        delegationId: grant,
      });
    await send();
    await send();
    const row = (
      await f.owner.query(
        'SELECT * FROM agent_executions WHERE id=(SELECT execution_id FROM private_assistant_messages WHERE conversation_id=$1 AND id=$2)',
        [cid, mid],
      )
    ).rows[0];
    assert.equal(row.destination, 'PRIVATE_WHISPER_TEXT');
    assert.equal(validCheckpoint(row.checkpoint), true);
    await assert.rejects(
      f.owner.query(
        'UPDATE agent_executions SET checkpoint=\'{"schemaVersion":2,"stage":"INVOKING","generation":0}\' WHERE id=$1',
        [row.id],
      ),
    );
    let release, started;
    const entered = new Promise((r) => {
        started = r;
      }),
      blocked = new Promise((r) => {
        release = r;
      });
    let calls = 0;
    const old = processAgent(f.db, p, w, row.id, async () => {
      calls++;
      started();
      await blocked;
      return { output, usage: null };
    });
    await entered;
    const during = (
      await f.owner.query(
        'SELECT checkpoint,ownership_generation FROM agent_executions WHERE id=$1',
        [row.id],
      )
    ).rows[0];
    assert.equal(during.checkpoint.stage, 'INVOKING');
    assert.equal(during.ownership_generation, 1);
    await f.owner.query(
      "UPDATE agent_executions SET lease_until=clock_timestamp()-interval '1 second' WHERE id=$1",
      [row.id],
    );
    const result = await Promise.all([
      processAgent(f.db, p, w, row.id, async () => {
        calls++;
        return { output, usage: null };
      }),
      processAgent(f.db, p, w, row.id, async () => {
        calls++;
        return { output, usage: null };
      }),
    ]);
    assert.equal(result.filter((x) => x === 'completed').length, 1);
    release();
    await old;
    const complete = (await f.owner.query('SELECT * FROM agent_executions WHERE id=$1', [row.id]))
      .rows[0];
    assert.equal(complete.attempts, 2);
    assert.equal(complete.ownership_generation, 2);
    assert.equal(complete.checkpoint.stage, 'COMPLETED');
    assert.equal(complete.deadline.getTime(), row.deadline.getTime());
    assert.equal(calls, 2);
    const view = await privateConversationSnapshot(f.db, p, w, cid);
    assert.equal(validPrivateSnapshot(view), true);
    assert.equal(view.messages.length, 1);
    assert.equal(view.messages[0].destination, 'PRIVATE_WHISPER_TEXT');
    assert.equal(view.messages[0].representation, 'AI representative for you (read-only)');
    await assert.rejects(privateConversationSnapshot(f.db, f.users[1], w, cid));
    assert.equal(
      (await f.owner.query('SELECT count(*)::int n FROM meeting_ai_interactions')).rows[0].n,
      0,
    );
    await revokeDelegation(f.db, p, scope, grant);
    assert.equal((await privateConversationSnapshot(f.db, p, w, cid)).messages[0].response, null);
    assert.equal(
      await processAgent(f.db, p, w, row.id, async () => {
        throw Error('revoked work must not execute');
      }),
      'idle',
    );
    const freshGrant = randomUUID(),
      lateMessage = randomUUID();
    const expiry = new Date(Date.now() + 60000);
    await createDelegation(f.db, p, scope, freshGrant, a.id, 'knowledge_retrieval', expiry);
    await sendPrivateMessage(
      f.db,
      p,
      w,
      cid,
      lateMessage,
      'budget',
      'knowledge-specialist',
      undefined,
      { destination: 'PRIVATE_WHISPER_TEXT', delegationId: freshGrant },
    );
    const late = (
      await f.owner.query(
        'SELECT e.* FROM agent_executions e JOIN private_assistant_messages m ON m.execution_id=e.id WHERE m.conversation_id=$1 AND m.id=$2',
        [cid, lateMessage],
      )
    ).rows[0];
    assert.ok(
      late.deadline.getTime() <= expiry.getTime(),
      'delegated execution cannot outlive grant budget',
    );
    await processAgent(f.db, p, w, late.id, async () => {
      await revokeDelegation(f.db, p, scope, freshGrant);
      return { output, usage: null };
    });
    const lateView = await privateConversationSnapshot(f.db, p, w, cid);
    assert.equal(
      lateView.messages.find((m) => m.id === lateMessage).response,
      null,
      'revocation during provider generation fences late completion',
    );
    await deletePrivateConversation(f.db, p, w, cid);
    await assert.rejects(send());
  },
);

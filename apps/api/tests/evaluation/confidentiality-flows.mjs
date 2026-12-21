import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { withFixture, markers, containsCanary } from './confidentiality-context.mjs';
import { seedKnowledge } from '../database/discovery-fixture.mjs';
import {
  registerMeetingAgent,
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
export async function delegationRecovery() {
  return withFixture(async (f) => {
    await seedKnowledge(f, { title: 'budget', text: 'Synthetic budget policy' });
    const p = f.users[0],
      w = f.workspaceId,
      scope = { workspaceId: w, meetingId: f.meetingId, occurrenceId: null };
    const a = await registerMeetingAgent(f.db, p, scope, 'knowledge-specialist', 'PRIVATE'),
      grant = randomUUID();
    await createDelegation(
      f.db,
      p,
      scope,
      grant,
      a.id,
      'knowledge_retrieval',
      new Date(Date.now() + 60000),
    );
    await assert.rejects(
      createDelegation(
        f.db,
        p,
        scope,
        randomUUID(),
        a.id,
        'approve_decision',
        new Date(Date.now() + 60000),
      ),
    );
    await assert.rejects(
      createDelegation(
        f.db,
        f.users[1],
        scope,
        randomUUID(),
        a.id,
        'knowledge_retrieval',
        new Date(Date.now() + 60000),
      ),
    );
    const cid = randomUUID(),
      rid = randomUUID();
    await createPrivateConversation(f.db, p, scope, cid);
    await sendPrivateMessage(f.db, p, w, cid, rid, 'budget', 'knowledge-specialist', undefined, {
      destination: 'PRIVATE_WHISPER_TEXT',
      delegationId: grant,
    });
    const id = (
      await f.owner.query(
        'SELECT execution_id FROM private_assistant_messages WHERE conversation_id=$1',
        [cid],
      )
    ).rows[0].execution_id;
    let calls = 0;
    await processAgent(f.db, p, w, id, async () => {
      calls++;
      await revokeDelegation(f.db, p, scope, grant);
      return {
        output: {
          status: 'answered',
          claims: [{ text: markers.whisper, evidence: ['source-0'] }],
          limitations: [],
        },
        usage: null,
      };
    });
    assert.equal(calls, 1);
    assert.equal((await privateConversationSnapshot(f.db, p, w, cid)).messages[0].response, null);
    assert.equal(
      await processAgent(f.db, p, w, id, async () => {
        calls++;
        throw Error('unauthorized retry');
      }),
      'idle',
    );
    assert.equal(calls, 1);
    await assert.rejects(
      sendPrivateMessage(
        f.db,
        p,
        w,
        cid,
        randomUUID(),
        'budget',
        'knowledge-specialist',
        undefined,
        { destination: 'PRIVATE_WHISPER_TEXT', delegationId: grant },
      ),
    );
    return {
      providerCalls: calls,
      boundaries: [
        'delegation-capability',
        'delegation-owner',
        'revocation-during-inference',
        'recovery-fence',
        'private-result',
      ],
    };
  });
}
export async function whisperRouting() {
  return withFixture(async (f) => {
    await seedKnowledge(f, { title: 'budget', text: 'Synthetic budget policy' });
    const p = f.users[0],
      w = f.workspaceId,
      scope = { workspaceId: w, meetingId: f.meetingId, occurrenceId: null },
      cid = randomUUID(),
      rid = randomUUID();
    await createPrivateConversation(f.db, p, scope, cid);
    const send = () =>
      sendPrivateMessage(f.db, p, w, cid, rid, 'budget', 'knowledge-specialist', undefined, {
        destination: 'PRIVATE_WHISPER_TEXT',
      });
    await send();
    await send();
    const id = (
      await f.owner.query(
        'SELECT execution_id FROM private_assistant_messages WHERE conversation_id=$1',
        [cid],
      )
    ).rows[0].execution_id;
    await processAgent(f.db, p, w, id, async () => ({
      output: {
        status: 'answered',
        claims: [{ text: markers.whisper, evidence: ['source-0'] }],
        limitations: [],
      },
      usage: null,
    }));
    const view = await privateConversationSnapshot(f.db, p, w, cid);
    assert.equal(view.messages.length, 1);
    assert.equal(view.messages[0].destination, 'PRIVATE_WHISPER_TEXT');
    assert.ok(JSON.stringify(view).includes(markers.whisper));
    await assert.rejects(privateConversationSnapshot(f.db, f.users[1], w, cid));
    await assert.rejects(privateConversationSnapshot(f.db, f.users[2], f.otherWorkspaceId, cid));
    for (const table of [
      'meeting_ai_interactions',
      'meeting_chat_messages',
      'facilitator_suggestions',
      'meeting_decisions',
      'workspace_tasks',
      'meeting_caption_partials',
      'meeting_transcript_events',
      'meeting_lifecycle_events',
      'agent_memories',
      'security_events',
      'document_versions',
    ]) {
      const result = await f.owner.query(`SELECT to_jsonb(t)::text AS row FROM ${table} t`);
      assert.ok(!containsCanary(result.rows, markers.whisper));
    }
    const audits = await f.owner.query('SELECT to_jsonb(a)::text AS row FROM access_audits a');
    assert.ok(!containsCanary(audits.rows, markers.whisper));
    await deletePrivateConversation(f.db, p, w, cid);
    await assert.rejects(send());
    assert.equal(
      (
        await f.owner.query(
          'SELECT count(*)::int n FROM private_assistant_messages WHERE conversation_id=$1',
          [cid],
        )
      ).rows[0].n,
      0,
    );
    return {
      providerCalls: 1,
      boundaries: [
        'whisper-owner',
        'tenant',
        'duplicate-message',
        'public-persistence',
        'audit',
        'deletion',
      ],
    };
  });
}

import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID, generateKeyPairSync } from 'node:crypto';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { invokeAgent } from '../../dist/modules/meeting/agent-worker.js';
import { transcriptionFixture } from './transcription-fixture.mjs';
import { seedKnowledge } from './discovery-fixture.mjs';
import {
  createPrivateConversation,
  listPrivateConversations,
  sendPrivateMessage,
  privateConversationSnapshot,
  cancelPrivateMessage,
  deletePrivateConversation,
} from '../../dist/modules/meeting/private-assistant.service.js';
import { assertRestrictedRuntime } from '../../dist/database/client.js';
import { processAgent } from '../../dist/modules/meeting/agent-execution.service.js';

test(
  'private assistant: ownership, idempotency, evidence, cancellation, deletion races and revocation',
  { timeout: 120000 },
  async (t) => {
    const f = await transcriptionFixture(t),
      p = f.users[0],
      w = f.workspaceId;
    await assertRestrictedRuntime(f.db);
    const saved = {
      AGENTS_ENABLED: process.env.AGENTS_ENABLED,
      ASSISTANT_PROVIDER: process.env.ASSISTANT_PROVIDER,
    };
    Object.assign(process.env, { AGENTS_ENABLED: 'true', ASSISTANT_PROVIDER: 'mock' });
    t.after(() => {
      for (const [k, v] of Object.entries(saved))
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
    });
    await seedKnowledge(f, { text: 'Synthetic budget policy', title: 'budget' });
    const scope = { workspaceId: w, meetingId: f.meetingId, occurrenceId: null },
      id = randomUUID();
    await createPrivateConversation(f.db, p, scope, id);
    await createPrivateConversation(f.db, p, scope, id);
    assert.equal((await listPrivateConversations(f.db, p, scope)).conversations.length, 1);
    await assert.rejects(privateConversationSnapshot(f.db, f.users[1], w, id));
    await assert.rejects(privateConversationSnapshot(f.db, f.users[2], w, id));
    await assert.rejects(privateConversationSnapshot(f.db, p, f.otherWorkspaceId, id));
    const peer = randomUUID();
    await createPrivateConversation(f.db, f.users[1], scope, peer);
    await assert.rejects(
      privateConversationSnapshot(f.db, p, w, peer),
      'host cannot inspect another user',
    );
    const rid = randomUUID();
    const send = () => sendPrivateMessage(f.db, p, w, id, rid, 'budget', 'knowledge-specialist');
    const [a, b] = await Promise.all([send(), send()]);
    assert.equal(a.id, b.id);
    await assert.rejects(
      sendPrivateMessage(f.db, p, w, id, rid, 'different', 'knowledge-specialist'),
    );
    let snapshot = await privateConversationSnapshot(f.db, p, w, id);
    assert.equal(snapshot.messages.length, 1);
    assert.equal(snapshot.messages[0].status, 'QUEUED');
    const execution = (
      await f.owner.query(
        'SELECT execution_id FROM private_assistant_messages WHERE conversation_id=$1 AND id=$2',
        [id, rid],
      )
    ).rows[0].execution_id;
    const result = {
      output: {
        status: 'answered',
        claims: [{ text: 'Synthetic budget policy', evidence: ['source-0'] }],
        limitations: [],
      },
      usage: null,
    };
    await processAgent(f.db, p, w, execution, async () => result);
    snapshot = await privateConversationSnapshot(f.db, p, w, id);
    assert.equal(snapshot.messages[0].status, 'COMPLETED');
    assert.equal(snapshot.audience, 'private');
    assert.equal(snapshot.messages[0].sources.length, 1);
    const cancelled = randomUUID();
    await sendPrivateMessage(f.db, p, w, id, cancelled, 'budget', 'knowledge-specialist');
    await cancelPrivateMessage(f.db, p, w, id, cancelled);
    assert.equal(
      (await privateConversationSnapshot(f.db, p, w, id)).messages.find((m) => m.id === cancelled)
        .status,
      'CANCELLED',
    );
    const late = randomUUID();
    await sendPrivateMessage(f.db, p, w, id, late, 'budget', 'knowledge-specialist');
    const lateId = (
      await f.owner.query(
        'SELECT execution_id FROM private_assistant_messages WHERE conversation_id=$1 AND id=$2',
        [id, late],
      )
    ).rows[0].execution_id;
    await processAgent(f.db, p, w, lateId, async () => {
      await deletePrivateConversation(f.db, p, w, id);
      return result;
    });
    assert.equal(
      (await f.owner.query('SELECT count(*)::int n FROM agent_executions WHERE id=$1', [lateId]))
        .rows[0].n,
      0,
    );
    await assert.rejects(privateConversationSnapshot(f.db, p, w, id));
    await assert.rejects(createPrivateConversation(f.db, p, scope, id));
    await assert.rejects(send());
    assert.equal(
      (
        await f.owner.query(
          'SELECT count(*)::int n FROM private_assistant_messages WHERE conversation_id=$1',
          [id],
        )
      ).rows[0].n,
      0,
    );
    await deletePrivateConversation(f.db, p, w, id); // idempotent tombstone
    await f.owner.query('UPDATE workspace_members SET removed_at=clock_timestamp() WHERE id=$1', [
      f.users[1].memberId,
    ]);
    await assert.rejects(privateConversationSnapshot(f.db, f.users[1], w, peer));
    // Completed conversation history survives logout, while the session-bound
    // execution receipt is removed. Source changes still invalidate the answer.
    const historyId = randomUUID(),
      historyMessage = randomUUID();
    await createPrivateConversation(f.db, p, scope, historyId);
    await sendPrivateMessage(
      f.db,
      p,
      w,
      historyId,
      historyMessage,
      'budget',
      'knowledge-specialist',
    );
    const historyExecution = (
      await f.owner.query(
        'SELECT execution_id FROM private_assistant_messages WHERE conversation_id=$1',
        [historyId],
      )
    ).rows[0].execution_id;
    const dir = await mkdtemp(join(tmpdir(), 'vaartiva-private-dispatch-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const keys = generateKeyPairSync('ed25519'),
      priv = join(dir, 'private.pem'),
      pub = join(dir, 'public.pem');
    await writeFile(priv, keys.privateKey.export({ type: 'pkcs8', format: 'pem' }));
    await writeFile(pub, keys.publicKey.export({ type: 'spki', format: 'pem' }));
    const vars = {
      AI_WORKER_INTERNAL_URL: 'http://worker.test',
      SERVICE_AUTH_KEY_ID: 'test-key',
      SERVICE_AUTH_PRIVATE_KEY_FILE: priv,
    };
    const old = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
    Object.assign(process.env, vars);
    t.after(() => {
      for (const [k, v] of Object.entries(old))
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
    });
    const transport = t.mock.method(globalThis, 'fetch', async (_url, init) => {
      const run = spawnSync(
        'uv',
        ['run', '--locked', 'python', 'tests/agent_dispatch_scenario.py'],
        {
          cwd: new URL('../../../../services/ai-worker', import.meta.url),
          env: { ...process.env, UV_CACHE_DIR: '/tmp/vaartiva-uv-cache', PYTHONPATH: '.' },
          input: JSON.stringify({
            key: pub,
            body: init.body,
            authorization: init.headers.authorization,
          }),
          encoding: 'utf8',
          timeout: 15000,
        },
      );
      assert.equal(run.status, 0, run.stderr);
      const payload = JSON.parse(run.stdout);
      return new Response(JSON.stringify(payload.body), { status: payload.status });
    });
    await processAgent(f.db, p, w, historyExecution, invokeAgent);
    transport.mock.restore();
    assert.equal(
      (await privateConversationSnapshot(f.db, p, w, historyId)).messages[0].status,
      'COMPLETED',
    );
    const exportId = randomUUID(),
      lease = randomUUID(),
      key = `privacy-exports/${p.userId}/${exportId}/${randomUUID()}.zip`;
    await f.owner.query(
      "INSERT INTO data_export_requests(id,user_id,status,object_key,object_keys,lease_token,lease_until) VALUES($1,$2,'PROCESSING',$3,ARRAY[$3]::text[],$4,clock_timestamp()+interval '5 minutes')",
      [exportId, p.userId, key, lease],
    );
    const exported = (
      await f.worker.query('SELECT vaartiva_export_private_questions($1,$2) questions', [
        exportId,
        lease,
      ])
    ).rows[0].questions;
    assert.equal(exported.length, 1);
    assert.equal(exported[0].question, 'budget');
    assert.equal(exported[0].response, undefined);
    await assert.rejects(
      f.worker.query('SELECT vaartiva_export_private_questions($1,$2)', [exportId, randomUUID()]),
    );
    const replacement = { ...p, sessionId: randomUUID() };
    await f.owner.query(
      "INSERT INTO auth_sessions(id,user_id,token,expires_at) VALUES($1,$2,$3,clock_timestamp()+interval '1 hour')",
      [replacement.sessionId, p.userId, randomUUID()],
    );
    await f.owner.query('DELETE FROM auth_sessions WHERE id=$1', [p.sessionId]);
    await assert.rejects(privateConversationSnapshot(f.db, p, w, historyId));
    assert.equal(
      (await privateConversationSnapshot(f.db, replacement, w, historyId)).messages[0].status,
      'COMPLETED',
    );
    assert.equal(
      (
        await f.owner.query(
          'SELECT execution_id FROM private_assistant_messages WHERE conversation_id=$1',
          [historyId],
        )
      ).rows[0].execution_id,
      null,
    );
    await f.owner.query(
      "UPDATE knowledge_documents SET title='Revised budget' WHERE scope_id IN (SELECT id FROM knowledge_scopes WHERE workspace_id=$1)",
      [w],
    );
    const invalidated = await privateConversationSnapshot(f.db, replacement, w, historyId);
    assert.equal(invalidated.messages[0].status, 'INVALIDATED');
    assert.equal(invalidated.messages[0].response, null);
    await deletePrivateConversation(f.db, replacement, w, historyId);
  },
);

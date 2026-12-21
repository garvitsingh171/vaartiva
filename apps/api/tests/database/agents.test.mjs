import { AppError } from '../../dist/middleware/app-error.js';
import { invokeAgent } from '../../dist/modules/meeting/agent-worker.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID, generateKeyPairSync } from 'node:crypto';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { transcriptionFixture } from './transcription-fixture.mjs';
import { deleteKnowledge } from '../../dist/modules/knowledge/knowledge.service.js';
import { seedKnowledge } from './discovery-fixture.mjs';
import {
  queueAgent,
  processAgent,
  getAgent,
  cancelAgent,
} from '../../dist/modules/meeting/agent-execution.service.js';

const output = {
  status: 'answered',
  claims: [{ text: 'Synthetic budget policy', evidence: ['source-0'] }],
  limitations: [],
};

test(
  'agents: tenant isolation, durable concurrency, retries, cancellation, deletion and pinned summaries',
  { timeout: 120000 },
  async (t) => {
    const f = await transcriptionFixture(t),
      p = f.users[0],
      w = f.workspaceId;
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
    let source = await seedKnowledge(f, { text: 'Synthetic budget policy', title: 'budget' });
    const scope = { workspaceId: w };
    const queue = () => queueAgent(f.db, p, scope, 'knowledge-specialist', 'budget');
    const [a, b] = await Promise.all([queue(), queue()]);
    assert.equal(a.id, b.id);
    const pinned = (await getAgent(f.db, p, w, a.id)).usage.configuration;
    assert.equal(pinned.configurationId, 'specialized-baseline');
    assert.equal(pinned.configurationVersion, '1');
    await assert.rejects(getAgent(f.db, f.users[1], w, a.id));
    await assert.rejects(queueAgent(f.db, f.users[2], scope, 'knowledge-specialist', 'budget'));
    await assert.rejects(queueAgent(f.db, p, scope, 'meeting-summary', 'budget'));
    let calls = 0;
    const fake = async () => {
      calls++;
      await new Promise((r) => setTimeout(r, 20));
      return { output, usage: { input_tokens: null, output_tokens: null } };
    };
    await Promise.all([processAgent(f.db, p, w, a.id, fake), processAgent(f.db, p, w, a.id, fake)]);
    assert.equal(calls, 1);
    const complete = await getAgent(f.db, p, w, a.id);
    assert.equal(complete.status, 'COMPLETED');
    assert.equal(complete.version, '1.0.0');
    assert.deepEqual(complete.usage.configuration, pinned);
    assert.equal(await processAgent(f.db, p, w, a.id, fake), 'idle');
    assert.equal(calls, 1);
    const rows = await f.owner.query('SELECT sources FROM agent_executions WHERE id=$1', [a.id]);
    assert.equal(
      rows.rows[0].sources[0].text,
      undefined,
      'snapshot must not retain deleted source text',
    );
    await f.owner.query("UPDATE knowledge_documents SET title='budget revised' WHERE id=$1", [
      source.documentId,
    ]);
    await assert.rejects(getAgent(f.db, p, w, a.id));
    const c = await queue();
    await processAgent(f.db, p, w, c.id, async () => {
      await cancelAgent(f.db, p, w, c.id);
      return { output, usage: null };
    });
    assert.equal((await getAgent(f.db, p, w, c.id)).status, 'CANCELLED');
    await f.owner.query('DELETE FROM agent_executions WHERE id=$1', [c.id]);
    const d = await queue();
    await processAgent(f.db, p, w, d.id, async () => {
      await deleteKnowledge(f.db, p, w, source.documentId);
      return { output, usage: null };
    });
    assert.equal(
      (await f.owner.query('SELECT count(*)::int AS n FROM agent_executions WHERE id=$1', [d.id]))
        .rows[0].n,
      0,
    );
    source = await seedKnowledge(f, { text: 'Synthetic budget policy', title: 'budget' });
    const invalid = await queue();
    await processAgent(f.db, p, w, invalid.id, async () => ({
      output: { ...output, status: 'approved' },
      usage: null,
    }));
    assert.equal((await getAgent(f.db, p, w, invalid.id)).status, 'FAILED');
    assert.equal(
      (
        await f.owner.query('SELECT attempts,output FROM agent_executions WHERE id=$1', [
          invalid.id,
        ])
      ).rows[0].attempts,
      1,
    );
    await f.owner.query('DELETE FROM agent_executions WHERE id=$1', [invalid.id]);
    const timeout = await queue();
    await processAgent(f.db, p, w, timeout.id, async () => {
      throw new AppError(422, 'TIMED_OUT', 'Synthetic timeout');
    });
    assert.equal((await getAgent(f.db, p, w, timeout.id)).status, 'TIMED_OUT');
    await f.owner.query('DELETE FROM agent_executions WHERE id=$1', [timeout.id]);
    const e = await queue();
    await processAgent(f.db, p, w, e.id, async () => {
      throw Error('synthetic transport error');
    });
    assert.equal((await getAgent(f.db, p, w, e.id)).status, 'QUEUED');
    assert.deepEqual((await getAgent(f.db, p, w, e.id)).usage.configuration, pinned);
    await processAgent(f.db, p, w, e.id, async () => {
      throw Error('synthetic transport error');
    });
    assert.equal((await getAgent(f.db, p, w, e.id)).status, 'FAILED');
    await f.owner.query('DELETE FROM agent_executions WHERE id=$1', [e.id]);
    const restart = await queue();
    await f.owner.query(
      "UPDATE agent_executions SET status='PROCESSING',attempts=1,lease_token=$2,lease_until=clock_timestamp()-interval '1 second' WHERE id=$1",
      [restart.id, randomUUID()],
    );
    await processAgent(f.db, p, w, restart.id, fake);
    assert.equal((await getAgent(f.db, p, w, restart.id)).status, 'COMPLETED');
    assert.deepEqual((await getAgent(f.db, p, w, restart.id)).usage.configuration, pinned);
    await f.owner.query(
      "UPDATE knowledge_scopes SET visibility='MEETING',meeting_id=$2 WHERE id=$1",
      [source.scopeId, f.meetingId],
    );
    const summary = await queueAgent(
      f.db,
      p,
      { workspaceId: w, meetingId: f.meetingId },
      'meeting-summary',
      'budget',
    );
    const dir = await mkdtemp(join(tmpdir(), 'vaartiva-agent-test-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const keys = generateKeyPairSync('ed25519'),
      privatePath = join(dir, 'private.pem'),
      publicPath = join(dir, 'public.pem');
    await writeFile(privatePath, keys.privateKey.export({ type: 'pkcs8', format: 'pem' }));
    await writeFile(publicPath, keys.publicKey.export({ type: 'spki', format: 'pem' }));
    const variables = {
      AI_WORKER_INTERNAL_URL: 'http://worker.test',
      SERVICE_AUTH_KEY_ID: 'test-key',
      SERVICE_AUTH_PRIVATE_KEY_FILE: privatePath,
    };
    const previous = Object.fromEntries(Object.keys(variables).map((k) => [k, process.env[k]]));
    Object.assign(process.env, variables);
    t.after(() => {
      for (const [k, v] of Object.entries(previous))
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
    });
    const transport = t.mock.method(globalThis, 'fetch', async (_url, init) => {
      const result = spawnSync(
        'uv',
        ['run', '--locked', 'python', 'tests/agent_dispatch_scenario.py'],
        {
          cwd: new URL('../../../../services/ai-worker', import.meta.url),
          env: { ...process.env, UV_CACHE_DIR: '/tmp/vaartiva-uv-cache', PYTHONPATH: '.' },
          input: JSON.stringify({
            key: publicPath,
            body: init.body,
            authorization: init.headers.authorization,
          }),
          encoding: 'utf8',
          timeout: 15000,
        },
      );
      assert.equal(result.status, 0, result.stderr);
      const payload = JSON.parse(result.stdout);
      return new Response(JSON.stringify(payload.body), { status: payload.status });
    });

    await processAgent(f.db, p, w, summary.id, invokeAgent);
    transport.mock.restore();
    assert.equal((await getAgent(f.db, p, w, summary.id)).status, 'COMPLETED');
    assert.equal(
      (
        await queueAgent(
          f.db,
          p,
          { workspaceId: w, meetingId: f.meetingId },
          'meeting-summary',
          'budget',
        )
      ).id,
      summary.id,
    );
    const analysis = await queueAgent(
      f.db,
      p,
      { workspaceId: w, meetingId: f.meetingId },
      'decision-analyst',
      'budget',
    );
    await processAgent(f.db, p, w, analysis.id, async () => ({
      output: { candidates: [], limitations: ['Synthetic advisory analysis only'] },
      usage: null,
    }));
    assert.equal((await getAgent(f.db, p, w, analysis.id)).status, 'COMPLETED');
    assert.equal(
      (
        await f.owner.query(
          'SELECT count(*)::int AS n FROM meeting_decisions WHERE meeting_id=$1',
          [f.meetingId],
        )
      ).rows[0].n,
      0,
      'analysis must never mutate the decision register',
    );

    await f.owner.query("UPDATE workspace_members SET role='OWNER' WHERE id=$1", [
      f.users[1].memberId,
    ]);
    await f.owner.query('UPDATE workspace_members SET removed_at=clock_timestamp() WHERE id=$1', [
      p.memberId,
    ]);
    await assert.rejects(getAgent(f.db, p, w, summary.id));
    assert.equal(
      (
        await f.owner.query(
          'SELECT count(*)::int AS n FROM agent_executions WHERE workspace_id=$1',
          [w],
        )
      ).rows[0].n,
      0,
    );
  },
);

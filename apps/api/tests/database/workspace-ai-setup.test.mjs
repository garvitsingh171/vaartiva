import assert from 'node:assert/strict';
import test from 'node:test';
import { setupWorkspaceAI } from '../../scripts/setup-workspace-ai.mjs';
import {
  requireAgentProvider,
  queueAgent,
  processAgent,
  getAgent,
} from '../../dist/modules/meeting/agent-execution.service.js';
import { discoveryFixture, seedKnowledge } from './discovery-fixture.mjs';

test('one workspace setup is bounded, atomic, opt-in and never overwrites settings', async (t) => {
  const f = await discoveryFixture(t);
  const client = await f.owner.connect();
  try {
    const {
      rows: [{ name }],
    } = await client.query('SELECT current_database() AS name');
    const env = {
      AGENTS_ENABLED: 'true',
      ASSISTANT_OPENAI_PROJECT_ID: 'proj_fiction',
      AI_BUDGET_MICRO_USD: '10000',
      EMBEDDING_BUDGET_MICRO_USD: '5000',
      ASSISTANT_DEEPGRAM_SPEECH_MODEL: 'flux-rohan-en',
      AI_SPEECH_RATE_PER_MILLION: '1000000',
      TRANSCRIPTION_DAILY_MICRO_USD: '20000',
      TRANSCRIPTION_MODE: 'synthetic',
      TRANSCRIPTION_COST_PER_MINUTE_MICRO_USD: '1000',
    };
    await assert.rejects(
      setupWorkspaceAI(client, 'wrong', f.workspaceId, env),
      /Unexpected database/,
    );
    await assert.rejects(
      setupWorkspaceAI(client, name, f.workspaceId, { ...env, AI_BUDGET_MICRO_USD: '0' }),
      /budget/,
    );
    const result = await setupWorkspaceAI(client, name, f.workspaceId, env);
    assert.match(result.EMBEDDING_APPROVED_POLICY_VERSION, /^APPROVED-GLOBAL-/);
    const [row] = await f.as(0, (tx) =>
      tx.$queryRawUnsafe(
        'SELECT vaartiva_workspace_openai_readiness($1::uuid,$2::uuid) AS readiness,vaartiva_managed_transcription_mode($1::uuid) AS mode',
        f.workspaceId,
        result.ASSISTANT_OPENAI_DEPLOYMENT_ID,
      ),
    );
    assert.equal(row.readiness.model, 'gpt-6-luna');
    assert.equal(row.readiness.speechModel, 'flux-rohan-en');
    assert.equal(row.mode, 'synthetic');
    const active = await client.query(
      'SELECT 1 FROM knowledge_governance_policies WHERE public_ai_allowed OR live_transcription_allowed OR saved_transcription_allowed',
    );
    assert.equal(active.rowCount, 0);
    await assert.rejects(setupWorkspaceAI(client, name, f.workspaceId, env), /fresh/);
    await assert.rejects(setupWorkspaceAI(client, name, f.otherWorkspaceId, env), {
      code: '23505',
    });
    const count = await client.query('SELECT * FROM assistant_provider_grants');
    assert.equal(count.rowCount, 1);
    assert.equal(count.rows[0].meeting_id, null);
    Object.assign(process.env, {
      AGENTS_ENABLED: 'true',
      ASSISTANT_PROVIDER: 'openai',
      ASSISTANT_OPENAI_DEPLOYMENT_ID: result.ASSISTANT_OPENAI_DEPLOYMENT_ID,
      EMBEDDING_ENABLED: 'false',
    });
    const actor = f.users[0];
    await assert.rejects(requireAgentProvider(f.db, actor, f.otherWorkspaceId));
    await seedKnowledge(f, { title: 'Atlas', text: 'Atlas ships in March.' });
    const enqueue = (q) =>
      queueAgent(f.db, actor, { workspaceId: f.workspaceId }, 'knowledge-specialist', q);
    const queued = await enqueue('Atlas');
    const fake = async () => ({
      output: {
        status: 'answered',
        claims: [{ text: 'March', evidence: ['source-0'] }],
        limitations: [],
      },
      usage: { input_tokens: null, output_tokens: null },
    });
    await processAgent(f.db, actor, f.workspaceId, queued.id, fake);
    const completed = await getAgent(f.db, actor, f.workspaceId, queued.id);
    assert.equal(completed.status, 'COMPLETED');
    assert.equal(completed.usage.configuration.providerId, 'openai');
    const pending = await enqueue('Atlas ships');
    await client.query(
      'UPDATE assistant_provider_grants SET revoked_at=now() WHERE workspace_id=$1',
      [f.workspaceId],
    );
    let called = false;
    await processAgent(f.db, actor, f.workspaceId, pending.id, async () => {
      called = true;
      return fake();
    });
    assert.equal(called, false);
    await assert.rejects(enqueue('Atlas'), { code: 'PROCESSING_DISABLED' });
  } finally {
    client.release();
  }
});

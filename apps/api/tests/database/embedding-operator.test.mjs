import assert from 'node:assert/strict';
import test from 'node:test';
import { configureEmbeddingProvider } from '../../scripts/configure-embedding-provider.mjs';
import { discoveryFixture, seedKnowledge } from './discovery-fixture.mjs';
import {
  embeddingProcessingNotice,
  setDocumentProcessingApproval,
  setQueryProcessingApproval,
} from '../../dist/modules/knowledge/embedding.service.js';
import { processOneEmbedding } from '../../dist/modules/knowledge/embedding-processor.js';

test(
  'regional deployment and workspace review fence embedding egress and stale writes',
  { timeout: 90000 },
  async (t) => {
    const f = await discoveryFixture(t);
    const doc = await seedKnowledge(f);
    const utc = (time) => new Date(time).toISOString().replace(/\.\d{3}Z$/, 'Z');
    const config = {
      region: 'global',
      projectId: 'proj_fictional',
      transferReview: 'fictional-transfer-review',
      retentionReview: 'fictional-retention-review',
      notice: 'Fictional text only in this mocked database test; terms reviewed.',
      expiresAt: utc(Date.now() + 3_600_000),
      pricingVersion: 'fictional-rate-v1',
      pricingReference: 'fictional-price-review',
      pricingEffectiveAt: utc(Date.now() - 60_000),
      microUsdPerMillionTokens: 20_000,
      dailyMicroUsd: 10_000,
      monthlyMicroUsd: 40_000,
    };
    async function operator(command) {
      const client = await f.owner.connect();
      try {
        return await configureEmbeddingProvider(client, command);
      } finally {
        client.release();
      }
    }
    async function apply(command, extra = {}) {
      const preview = await operator(command);
      return operator({ ...command, ...extra, apply: true, confirm: preview.planHash });
    }
    const deploy = { action: 'deploy', approval: 'deployment-fixture-1', config };
    const status = () => operator({ action: 'status' });
    assert.equal((await status()).status, 'AWAITING_DEPLOYMENT_AUTHORIZATION');
    await assert.rejects(
      operator({ ...deploy, config: { ...config, region: 'in' } }),
      /regional transfer/,
    );
    await assert.rejects(apply(deploy), /explicit authorization/);
    assert.equal((await status()).status, 'AWAITING_DEPLOYMENT_AUTHORIZATION');
    const active = await apply(deploy, { transferAuthorized: true });
    assert.match(active.policyVersion, /^APPROVED-GLOBAL-/);
    assert.equal(active.worker.EMBEDDING_OPENAI_PROJECT_ID, config.projectId);
    assert.equal((await apply(deploy)).alreadyApplied, true);
    assert.equal((await status()).status, 'AWAITING_WORKSPACE_AUTHORIZATION');
    await assert.rejects(
      f.as(0, (tx) => tx.$executeRaw`UPDATE embedding_configurations SET enabled=false`),
    );
    const policy = (person = 0) => embeddingProcessingNotice(f.db, f.users[person], f.workspaceId);
    assert.equal((await policy()).policy, null);
    const grant = {
      action: 'grant',
      workspaceId: f.workspaceId,
      approval: 'workspace-fixture-1',
      policyVersion: active.policyVersion,
      config: { queriesAllowed: true, dailyMicroUsd: 1000, monthlyMicroUsd: 3000 },
    };
    await assert.rejects(apply(grant), /workspace transfer/);
    await apply(grant, { transferAuthorized: true });
    assert.equal((await status()).status, 'APPROVED');
    assert.equal((await policy()).policy.region, 'global');
    const approveDocument = (version) =>
      setDocumentProcessingApproval(
        f.db,
        f.users[0],
        f.workspaceId,
        doc.documentId,
        doc.versionId,
        version,
        true,
      );
    const approveQuery = (version) =>
      setQueryProcessingApproval(f.db, f.users[0], f.workspaceId, version, true);
    await assert.rejects(approveDocument('APPROVED-GLOBAL-unknown'));
    await approveDocument(active.policyVersion);
    await approveQuery(active.policyVersion);
    assert.equal((await policy()).policy.queryApproved, true);
    const vector = [1, ...Array(1535).fill(0)];
    await processOneEmbedding(f.worker, async (request) => {
      assert.equal(request.policyVersion, active.policyVersion);
      assert.equal(request.projectId, config.projectId);
      assert.equal(new Date(request.approvalExpiresAt).getTime(), Date.parse(config.expiresAt));
      await f.owner.query(
        "UPDATE embedding_configurations SET expires_at=clock_timestamp()-interval '1 second'",
      );
      return { vectors: [vector], inputTokens: 2 };
    });
    const {
      rows: [counts],
    } = await f.owner.query(
      `SELECT (SELECT count(*)::int FROM knowledge_embeddings) AS vectors,
       (SELECT count(*)::int FROM embedding_usage WHERE status='SUCCEEDED') AS billed`,
    );
    assert.deepEqual(counts, { vectors: 0, billed: 1 });
    assert.equal((await status()).status, 'INACTIVE');
    assert.equal((await policy()).policy, null);
    await assert.rejects(approveQuery(active.policyVersion));
    const next = await apply(
      { ...deploy, approval: 'deployment-fixture-2' },
      { transferAuthorized: true },
    );
    assert.notEqual(next.policyVersion, active.policyVersion);
    assert.equal((await policy()).policy, null);
    await apply(
      { ...grant, approval: 'workspace-fixture-2', policyVersion: next.policyVersion },
      { transferAuthorized: true },
    );
    assert.equal((await policy()).policy.queryApproved, false);
    await approveDocument(next.policyVersion);
    await approveQuery(next.policyVersion);
    await processOneEmbedding(f.worker, async () => ({ vectors: [vector], inputTokens: 2 }));
    assert.equal(
      (await f.owner.query('SELECT count(*)::int AS n FROM knowledge_embeddings')).rows[0].n,
      1,
    );
    const revoke = {
      action: 'revoke-workspace',
      workspaceId: f.workspaceId,
      policyVersion: next.policyVersion,
      approval: 'workspace-revoke-fixture',
    };
    await apply(revoke);
    assert.equal((await policy()).policy, null);
    assert.equal((await status()).audit.length, 5);
  },
);

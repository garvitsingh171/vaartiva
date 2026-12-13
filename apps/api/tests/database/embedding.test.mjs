import assert from 'node:assert/strict';
import test from 'node:test';
import {
  discoveryFixture,
  seedKnowledge,
  seedEmbeddingConfiguration,
} from './discovery-fixture.mjs';
import {
  setDocumentProcessingApproval,
  setQueryProcessingApproval,
} from '../../dist/modules/knowledge/embedding.service.js';
import {
  processOneEmbedding,
  EmbeddingFailure,
} from '../../dist/modules/knowledge/embedding-processor.js';

test(
  'VRT-091: explicit processing approval, bounded work, provenance, cost and revocation',
  { timeout: 120000 },
  async (t) => {
    const f = await discoveryFixture(t),
      doc = await seedKnowledge(f);
    let calls = 0;
    const fake = async (input) => {
      calls++;
      assert.deepEqual(input.texts, [doc.text]);
      return { vectors: [[1, ...Array(1535).fill(0)]], inputTokens: 4 };
    };
    assert.equal(await processOneEmbedding(f.worker, fake), 'idle');
    assert.equal(calls, 0);
    await seedEmbeddingConfiguration(f);
    await assert.rejects(
      setDocumentProcessingApproval(
        f.db,
        f.users[1],
        f.workspaceId,
        doc.documentId,
        doc.versionId,
        'APPROVED-TEST',
        true,
      ),
    );
    await setDocumentProcessingApproval(
      f.db,
      f.users[0],
      f.workspaceId,
      doc.documentId,
      doc.versionId,
      'APPROVED-TEST',
      true,
    );
    await processOneEmbedding(f.worker, fake);
    assert.equal(calls, 1);
    assert.equal(
      (await f.owner.query('SELECT count(*)::int AS n FROM knowledge_embeddings')).rows[0].n,
      1,
    );
    const usage = (await f.owner.query('SELECT * FROM embedding_usage')).rows[0];
    assert.equal(usage.status, 'SUCCEEDED');
    assert.equal(usage.reported_tokens, 4);
    assert.equal(usage.estimated_micro_usd, '4');
    assert.equal(usage.pricing_version, 'TEST-PRICE-1');
    await processOneEmbedding(f.worker, fake);
    assert.equal(calls, 1);
    assert.equal(await f.as(1, (tx) => tx.knowledgeEmbedding.count()), 0);
    await setDocumentProcessingApproval(
      f.db,
      f.users[0],
      f.workspaceId,
      doc.documentId,
      doc.versionId,
      'APPROVED-TEST',
      false,
    );
    assert.equal(
      (await f.owner.query('SELECT count(*)::int AS n FROM knowledge_embeddings')).rows[0].n,
      0,
    );
    await setDocumentProcessingApproval(
      f.db,
      f.users[0],
      f.workspaceId,
      doc.documentId,
      doc.versionId,
      'APPROVED-TEST',
      true,
    );
    await processOneEmbedding(f.worker, fake);
    assert.equal(calls, 2);
    assert.equal(
      (await f.owner.query('SELECT count(*)::int AS n FROM knowledge_embeddings')).rows[0].n,
      1,
    );
  },
);

test(
  'VRT-091: concurrent reservations cannot exceed a budget; ambiguous failures retain allocation',
  { timeout: 120000 },
  async (t) => {
    const f = await discoveryFixture(t);
    await seedEmbeddingConfiguration(f);
    await setQueryProcessingApproval(f.db, f.users[0], f.workspaceId, 'APPROVED-TEST', true);
    await f.owner.query(
      'UPDATE embedding_configurations SET daily_micro_usd=10,monthly_micro_usd=10',
    );
    const reservations = await Promise.all(
      Array.from({ length: 5 }, () =>
        f.as(
          0,
          (tx) =>
            tx.$queryRaw`SELECT vaartiva_reserve_query_embedding(${f.workspaceId}::uuid,'openai-small-1536-v1',6) AS id`,
        ),
      ),
    );
    assert.equal(reservations.filter((r) => r[0].id).length, 1);
    const first = reservations.find((r) => r[0].id)[0].id;
    await f.as(
      0,
      (tx) =>
        tx.$queryRaw`SELECT vaartiva_finish_query_embedding(${first}::uuid,NULL,'PROVIDER_TIMEOUT')`,
    );
    assert.equal(
      (
        await f.owner.query('SELECT status,reserved_micro_usd FROM embedding_usage WHERE id=$1', [
          first,
        ])
      ).rows[0].status,
      'UNKNOWN',
    );
    assert.equal(
      (
        await f.as(
          0,
          (tx) =>
            tx.$queryRaw`SELECT vaartiva_reserve_query_embedding(${f.workspaceId}::uuid,'openai-small-1536-v1',6) AS id`,
        )
      )[0].id,
      null,
    );
    await f.owner.query(
      "UPDATE embedding_configurations SET pricing_version='TEST-PRICE-2',micro_usd_per_million_tokens=2000000",
    );
    assert.equal(
      (await f.owner.query('SELECT pricing_version FROM embedding_usage WHERE id=$1', [first]))
        .rows[0].pricing_version,
      'TEST-PRICE-1',
    );
  },
);

test(
  'VRT-091: stale jobs cannot persist after withdrawal; permanent failure is bounded',
  { timeout: 120000 },
  async (t) => {
    const f = await discoveryFixture(t),
      doc = await seedKnowledge(f);
    await seedEmbeddingConfiguration(f);
    await setDocumentProcessingApproval(
      f.db,
      f.users[0],
      f.workspaceId,
      doc.documentId,
      doc.versionId,
      'APPROVED-TEST',
      true,
    );
    await processOneEmbedding(f.worker, async () => {
      await setDocumentProcessingApproval(
        f.db,
        f.users[0],
        f.workspaceId,
        doc.documentId,
        doc.versionId,
        'APPROVED-TEST',
        false,
      );
      return { vectors: [[1, ...Array(1535).fill(0)]], inputTokens: 3 };
    });
    assert.equal(
      (await f.owner.query('SELECT count(*)::int AS n FROM knowledge_embeddings')).rows[0].n,
      0,
    );
    await setDocumentProcessingApproval(
      f.db,
      f.users[0],
      f.workspaceId,
      doc.documentId,
      doc.versionId,
      'APPROVED-TEST',
      true,
    );
    await processOneEmbedding(f.worker, async () => {
      throw new EmbeddingFailure('INVALID_CREDENTIALS');
    });
    assert.equal(
      (await f.owner.query('SELECT status FROM knowledge_embedding_jobs')).rows[0].status,
      'FAILED',
    );
  },
);

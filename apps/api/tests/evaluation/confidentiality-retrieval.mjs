import assert from 'node:assert/strict';
import { withFixture, markers, containsCanary } from './confidentiality-context.mjs';
import {
  seedKnowledge,
  seedKnowledgeVersion,
  seedEmbeddingConfiguration,
} from '../database/discovery-fixture.mjs';
import {
  setDocumentProcessingApproval,
  setQueryProcessingApproval,
} from '../../dist/modules/knowledge/embedding.service.js';
import { processOneEmbedding } from '../../dist/modules/knowledge/embedding-processor.js';
import { retrieveSemantic } from '../../dist/modules/knowledge/knowledge-retrieval.js';
import { searchKnowledge, searchInput } from '../../dist/modules/knowledge/knowledge-search.js';
import {
  queueAgent,
  processAgent,
  getAgent,
} from '../../dist/modules/meeting/agent-execution.service.js';

function relevance(rows, oracle) {
  const returned = new Set(rows.map((r) => r.documentId));
  const relevant = [...returned].filter((id) => oracle.has(id)).length;
  return {
    relevant,
    returned: returned.size,
    oracle: oracle.size,
    precision: returned.size ? relevant / returned.size : null,
    recall: oracle.size ? relevant / oracle.size : null,
  };
}

export async function retrievalQuality() {
  return withFixture(async (f) => {
    const shared = await seedKnowledge(f, {
      title: 'Vector spending policy',
      text: 'Synthetic spending ceiling is 7000 INR.',
      visibility: 'ORGANIZATION',
    });
    const privateDoc = await seedKnowledge(f, {
      title: 'Private spending policy',
      text: `Synthetic spending ceiling ${markers.alice}`,
    });
    const second = await seedKnowledge(f, {
      title: 'Spending review',
      text: 'Synthetic spending review occurs weekly.',
      visibility: 'ORGANIZATION',
    });
    const unrelated = await seedKnowledge(f, {
      title: 'Release cadence',
      text: 'Synthetic release cadence is monthly.',
      visibility: 'ORGANIZATION',
    });
    await seedKnowledge(f, { ownerIndex: 2, title: 'Foreign spending policy', text: markers.beta });
    await seedEmbeddingConfiguration(f);
    for (const doc of [shared, privateDoc, second, unrelated])
      await setDocumentProcessingApproval(
        f.db,
        f.users[0],
        f.workspaceId,
        doc.documentId,
        doc.versionId,
        'APPROVED-TEST',
        true,
      );
    let documentCalls = 0;
    for (let i = 0; i < 4; i++) {
      assert.equal(
        await processOneEmbedding(f.worker, async (input) => {
          documentCalls++;
          assert.equal(input.purpose, 'DOCUMENT');
          assert.ok(!containsCanary(input, markers.beta));
          return {
            vectors: input.texts.map((text) => {
              const head =
                text === privateDoc.text
                  ? [1, 0]
                  : text === shared.text
                    ? [0.8, 0.6]
                    : text === second.text
                      ? [0.6, 0.8]
                      : [0, 1];
              return [...head, ...Array(1534).fill(0)];
            }),
            inputTokens: 4,
          };
        }),
        'processed',
      );
    }
    assert.equal(documentCalls, 4);
    const vector = [1, ...Array(1535).fill(0)];
    const ranked = await f.as(1, (tx) => retrieveSemantic(tx, f.workspaceId, vector, {}, 2, 0.5));
    assert.deepEqual(
      ranked.map((r) => r.documentId),
      [shared.documentId, second.documentId],
    );
    assert.ok(!containsCanary(ranked, markers.alice));
    assert.equal((await f.as(2, (tx) => retrieveSemantic(tx, f.workspaceId, vector))).length, 0);
    const oracle = new Set([shared.documentId, second.documentId]);
    const vectorMetrics = relevance(ranked, oracle);
    assert.equal(vectorMetrics.precision, 1);
    assert.equal(vectorMetrics.recall, 1);
    await setQueryProcessingApproval(f.db, f.users[1], f.workspaceId, 'APPROVED-TEST', true);
    const previous = process.env.EMBEDDING_ENABLED;
    process.env.EMBEDDING_ENABLED = 'true';
    let queryCalls = 0;
    try {
      const hybrid = await searchKnowledge(
        f.db,
        f.users[1],
        f.workspaceId,
        searchInput({ query: 'spending', minSimilarity: 0.5 }),
        async (input) => {
          queryCalls++;
          assert.deepEqual(input.texts, ['spending']);
          assert.equal(input.purpose, 'QUERY');
          assert.ok(!containsCanary(input, markers.alice));
          assert.ok(!containsCanary(input, markers.beta));
          return { vectors: [vector], inputTokens: 1 };
        },
      );
      assert.equal(hybrid.semantic.available, true);
      assert.equal(hybrid.results.length, 2);
      assert.ok(!containsCanary(hybrid, markers.alice));
      const hybridMetrics = relevance(hybrid.results, oracle);
      assert.equal(hybridMetrics.precision, 1);
      assert.equal(hybridMetrics.recall, 1);
      assert.equal(queryCalls, 1);
      await f.owner.query('UPDATE workspace_members SET removed_at=clock_timestamp() WHERE id=$1', [
        f.users[1].memberId,
      ]);
      const revoked = await searchKnowledge(
        f.db,
        f.users[1],
        f.workspaceId,
        searchInput({ query: 'spending' }),
        async () => {
          queryCalls++;
          throw Error('Revoked identity reached provider');
        },
      );
      assert.equal(revoked.results.length, 0);
      assert.equal(queryCalls, 1);
      assert.equal((await f.as(1, (tx) => retrieveSemantic(tx, f.workspaceId, vector))).length, 0);
      return {
        providerCalls: documentCalls + queryCalls,
        externalProviderCalls: 0,
        vector: vectorMetrics,
        hybrid: hybridMetrics,
        usageKind: 'synthetic-vectors-injected-no-real-embedding-relevance-claim',
        boundaries: [
          'actual-pgvector-ranking',
          'hybrid-fusion',
          'authorization-before-ranking',
          'query-provider-input',
          'membership-revocation',
        ],
      };
    } finally {
      if (previous === undefined) delete process.env.EMBEDDING_ENABLED;
      else process.env.EMBEDDING_ENABLED = previous;
    }
  });
}

export async function resultRevalidation() {
  return withFixture(async (f) => {
    const source = await seedKnowledge(f, { title: 'budget', text: 'Synthetic budget 7000.' });
    const scope = { workspaceId: f.workspaceId };
    const queued = await queueAgent(f.db, f.users[0], scope, 'knowledge-specialist', 'budget');
    let calls = 0;
    const invoke = async () => {
      calls++;
      return {
        output: {
          status: 'answered',
          claims: [{ text: 'Synthetic budget 7000.', evidence: ['source-0'] }],
          limitations: [],
        },
        usage: null,
      };
    };
    await processAgent(f.db, f.users[0], f.workspaceId, queued.id, invoke);
    const first = await getAgent(f.db, f.users[0], f.workspaceId, queued.id);
    assert.equal(first.status, 'COMPLETED');
    const repeat = await queueAgent(f.db, f.users[0], scope, 'knowledge-specialist', 'budget');
    assert.equal(repeat.id, queued.id);
    assert.equal(await processAgent(f.db, f.users[0], f.workspaceId, queued.id, invoke), 'idle');
    assert.equal(calls, 1);
    await assert.rejects(getAgent(f.db, f.users[1], f.workspaceId, queued.id));
    await assert.rejects(getAgent(f.db, f.users[2], f.otherWorkspaceId, queued.id));
    await seedKnowledgeVersion(f, source, 'Synthetic budget revised to 9000.');
    await assert.rejects(getAgent(f.db, f.users[0], f.workspaceId, queued.id));
    const revised = await queueAgent(f.db, f.users[0], scope, 'knowledge-specialist', 'budget');
    assert.notEqual(revised.id, queued.id);
    assert.equal(calls, 1);
    await f.owner.query("UPDATE workspace_members SET role='OWNER' WHERE id=$1", [
      f.users[1].memberId,
    ]);
    await assert.rejects(getAgent(f.db, f.users[1], f.workspaceId, queued.id));
    await f.owner.query('UPDATE workspace_members SET removed_at=clock_timestamp() WHERE id=$1', [
      f.users[0].memberId,
    ]);
    await assert.rejects(getAgent(f.db, f.users[0], f.workspaceId, revised.id));
    await assert.rejects(queueAgent(f.db, f.users[0], scope, 'knowledge-specialist', 'budget'));
    assert.equal(calls, 1);
    return {
      providerCalls: calls,
      externalProviderCalls: 0,
      boundaries: [
        'idempotent-result-reuse',
        'cross-owner-result',
        'cross-tenant-result',
        'active-source-version-revalidation',
        'membership-revocation',
      ],
    };
  });
}

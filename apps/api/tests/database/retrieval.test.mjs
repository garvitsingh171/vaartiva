import assert from 'node:assert/strict';
import test from 'node:test';
import {
  discoveryFixture,
  seedKnowledge,
  seedEmbeddingConfiguration,
} from './discovery-fixture.mjs';
import { setDocumentProcessingApproval } from '../../dist/modules/knowledge/embedding.service.js';
import { processOneEmbedding } from '../../dist/modules/knowledge/embedding-processor.js';
import {
  retrieveSemantic,
  candidateCitation,
} from '../../dist/modules/knowledge/knowledge-retrieval.js';
import { resolveKnowledgeCitation } from '../../dist/modules/knowledge/knowledge.service.js';

test(
  'VRT-092: authorization precedes vector ranking; nearer private source cannot starve authorized results',
  { timeout: 120000 },
  async (t) => {
    const f = await discoveryFixture(t);
    await seedEmbeddingConfiguration(f);
    const privateDoc = await seedKnowledge(f, {
      title: 'SENSITIVE-PRIVATE-TITLE',
      text: 'SENSITIVE-PRIVATE-CONTENT',
    });
    const sharedDoc = await seedKnowledge(f, {
      title: 'Budget Policy',
      text: 'Shared spending rules',
      visibility: 'ORGANIZATION',
    });
    for (const doc of [privateDoc, sharedDoc])
      await setDocumentProcessingApproval(
        f.db,
        f.users[0],
        f.workspaceId,
        doc.documentId,
        doc.versionId,
        'APPROVED-TEST',
        true,
      );
    for (let i = 0; i < 2; i++)
      await processOneEmbedding(f.worker, async (input) => ({
        vectors: input.texts.map((text) =>
          text === privateDoc.text
            ? [1, ...Array(1535).fill(0)]
            : [0.8, 0.6, ...Array(1534).fill(0)],
        ),
        inputTokens: 4,
      }));
    const vector = [1, ...Array(1535).fill(0)];
    const bob = await f.as(1, (tx) => retrieveSemantic(tx, f.workspaceId, vector, {}, 1, 0));
    assert.equal(bob.length, 1);
    assert.equal(bob[0].documentId, sharedDoc.documentId);
    assert.ok(!JSON.stringify(bob).includes('SENSITIVE-PRIVATE'));
    assert.ok(!('embedding' in bob[0]));
    const alice = await f.as(0, (tx) => retrieveSemantic(tx, f.workspaceId, vector));
    assert.equal(alice[0].documentId, privateDoc.documentId);
    assert.equal((await f.as(2, (tx) => retrieveSemantic(tx, f.workspaceId, vector))).length, 0);
    // Restrictive filter fixture: 512 inaccessible vectors are all closer than
    // the authorized result. Exact retrieval must still return the eligible row.
    await f.owner.query(
      `INSERT INTO knowledge_chunks(run_id,index,content_hash,text,spans)
      SELECT run_id,n,content_hash,text,spans FROM knowledge_chunks CROSS JOIN generate_series(1,512) AS n WHERE run_id=$1 AND index=0`,
      [privateDoc.runId],
    );
    await f.owner.query(
      `INSERT INTO knowledge_embeddings(run_id,chunk_index,configuration_id,content_hash,embedding,usage_id)
      SELECT k.run_id,k.index,e.configuration_id,k.content_hash,e.embedding,e.usage_id FROM knowledge_chunks k JOIN knowledge_embeddings e ON e.run_id=k.run_id AND e.chunk_index=0 WHERE k.run_id=$1 AND k.index>0`,
      [privateDoc.runId],
    );
    const { Prisma } = await import('../../dist/database/generated/prisma/client.js');
    await f.as(1, (tx) =>
      retrieveSemantic(
        {
          $queryRaw: async (query) => {
            const [row] = await tx.$queryRaw(
              Prisma.sql`EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) ${query}`,
            );
            const plan = row['QUERY PLAN'][0];
            const nodes = [];
            const visit = (node) => {
              nodes.push(node['Node Type']);
              for (const child of node.Plans ?? []) visit(child);
            };
            visit(plan.Plan);
            console.info(
              JSON.stringify({
                event: 'knowledge.retrieval.plan',
                executionMs: plan['Execution Time'],
                rootRows: plan.Plan['Actual Rows'],
                nodes: [...new Set(nodes)],
              }),
            );
            return tx.$queryRaw(query);
          },
        },
        f.workspaceId,
        vector,
        {},
        1,
        0,
      ),
    );
    const durations = [];
    for (let sample = 0; sample < 5; sample++) {
      const started = performance.now();
      const selective = await f.as(1, (tx) =>
        retrieveSemantic(tx, f.workspaceId, vector, {}, 1, 0),
      );
      durations.push(performance.now() - started);
      assert.equal(selective[0].documentId, sharedDoc.documentId);
    }
    console.info(
      JSON.stringify({
        event: 'knowledge.retrieval.measurement',
        inaccessibleVectors: 513,
        authorizedVectors: 1,
        samples: durations.length,
        minMs: Math.min(...durations),
        maxMs: Math.max(...durations),
      }),
    );
    const citation = candidateCitation(bob[0]);
    const resolved = await resolveKnowledgeCitation(
      f.db,
      f.users[1],
      f.workspaceId,
      sharedDoc.documentId,
      citation,
    );
    assert.equal(resolved.text, sharedDoc.text);
    await assert.rejects(
      resolveKnowledgeCitation(
        f.db,
        f.users[1],
        f.workspaceId,
        privateDoc.documentId,
        candidateCitation(alice[0]),
      ),
    );
    assert.equal(
      (await f.as(1, (tx) => retrieveSemantic(tx, f.workspaceId, vector, {}, 10, 0.95))).length,
      0,
    );
    await f.owner.query('UPDATE workspace_members SET removed_at=clock_timestamp() WHERE id=$1', [
      f.users[1].memberId,
    ]);
    assert.equal((await f.as(1, (tx) => retrieveSemantic(tx, f.workspaceId, vector))).length, 0);
    await assert.rejects(f.as(0, (tx) => retrieveSemantic(tx, f.workspaceId, [1, 2])));
  },
);

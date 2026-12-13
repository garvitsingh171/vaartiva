import assert from 'node:assert/strict';
import test from 'node:test';
import { discoveryFixture, seedKnowledge } from './discovery-fixture.mjs';
import { searchKnowledge, searchInput } from '../../dist/modules/knowledge/knowledge-search.js';
test(
  'VRT-093: exact identifiers, names, English/Hindi phrases, tenant isolation and safe fallback',
  { timeout: 120000 },
  async (t) => {
    const f = await discoveryFixture(t);
    const identifier = await seedKnowledge(f, {
      title: 'VRT-090',
      text: 'Extraction and deterministic chunk processing',
    });
    const english = await seedKnowledge(f, {
      title: 'AI Budget Planning',
      text: 'The budget policy manages spending on AI services.',
    });
    const hindi = await seedKnowledge(f, {
      title: 'खर्च नीति',
      text: 'हम AI सेवाओं के खर्च को सीमित करते हैं।',
    });
    const secret = await seedKnowledge(f, {
      ownerIndex: 2,
      title: 'VRT-090',
      text: 'SECRET-OTHER-TENANT budget खर्च',
    });
    const run = (query, principal = 0) =>
      searchKnowledge(
        f.db,
        f.users[principal],
        f.workspaceId,
        searchInput({ query, semantic: false }),
      );
    assert.equal((await run('VRT-090')).results[0].documentId, identifier.documentId);
    assert.equal((await run('AI Budget Planning')).results[0].documentId, english.documentId);
    assert.equal((await run('budget')).results[0].documentId, english.documentId);
    assert.equal((await run('खर्च')).results[0].documentId, hindi.documentId);
    assert.equal((await run('"spending on AI"')).results[0].documentId, english.documentId);
    assert.equal((await run('budget', 1)).results.length, 0);
    assert.ok(!(await run('budget')).results.some((r) => r.documentId === secret.documentId));
    assert.equal((await run("' OR 1=1; --")).results.length, 0);
    const fallback = await searchKnowledge(
      f.db,
      f.users[0],
      f.workspaceId,
      searchInput({ query: 'budget' }),
    );
    assert.equal(fallback.semantic.available, false);
    assert.equal(fallback.semantic.degradedReason, 'DISABLED');
    assert.equal(fallback.results[0].documentId, english.documentId);
    const filtered = await searchKnowledge(
      f.db,
      f.users[0],
      f.workspaceId,
      searchInput({ query: 'budget', scopeId: identifier.scopeId, semantic: false }),
    );
    assert.equal(filtered.results.length, 0);
  },
);

test(
  'VRT-093: semantic outage/budget fallback and revocation during query embedding',
  { timeout: 120000 },
  async (t) => {
    const { seedEmbeddingConfiguration } = await import('./discovery-fixture.mjs');
    const { setDocumentProcessingApproval, setQueryProcessingApproval } = await import(
      '../../dist/modules/knowledge/embedding.service.js'
    );
    const { processOneEmbedding, EmbeddingFailure } = await import(
      '../../dist/modules/knowledge/embedding-processor.js'
    );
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
    await setQueryProcessingApproval(f.db, f.users[0], f.workspaceId, 'APPROVED-TEST', true);
    await processOneEmbedding(f.worker, async () => ({
      vectors: [[1, ...Array(1535).fill(0)]],
      inputTokens: 2,
    }));
    const previous = process.env.EMBEDDING_ENABLED;
    process.env.EMBEDDING_ENABLED = 'true';
    try {
      const outage = await searchKnowledge(
        f.db,
        f.users[0],
        f.workspaceId,
        searchInput({ query: 'budget' }),
        async () => {
          throw new EmbeddingFailure('PROVIDER_TIMEOUT', true);
        },
      );
      assert.equal(outage.semantic.degradedReason, 'PROVIDER_TIMEOUT');
      assert.ok(outage.results.some((r) => r.documentId === doc.documentId));
      await f.owner.query(
        'UPDATE embedding_configurations SET daily_micro_usd=1,monthly_micro_usd=1',
      );
      let called = false;
      const exhausted = await searchKnowledge(
        f.db,
        f.users[0],
        f.workspaceId,
        searchInput({ query: 'budget' }),
        async () => {
          called = true;
          throw new Error('must not call');
        },
      );
      assert.equal(called, false);
      assert.equal(exhausted.semantic.degradedReason, 'BUDGET_EXHAUSTED');
      assert.ok(exhausted.results.length);
      await f.owner.query(
        'UPDATE embedding_configurations SET daily_micro_usd=100000,monthly_micro_usd=1000000',
      );
      const revoked = await searchKnowledge(
        f.db,
        f.users[0],
        f.workspaceId,
        searchInput({ query: 'budget' }),
        async () => {
          await f.owner.query(
            'UPDATE knowledge_documents SET deleted_at=clock_timestamp() WHERE id=$1',
            [doc.documentId],
          );
          return { vectors: [[1, ...Array(1535).fill(0)]], inputTokens: 2 };
        },
      );
      assert.equal(revoked.results.length, 0);
    } finally {
      if (previous === undefined) delete process.env.EMBEDDING_ENABLED;
      else process.env.EMBEDDING_ENABLED = previous;
    }
  },
);

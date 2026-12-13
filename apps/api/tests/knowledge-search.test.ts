import assert from 'node:assert/strict';
import test from 'node:test';
import {
  searchInput,
  fuseKnowledgeCandidates,
  searchSnippet,
} from '../src/modules/knowledge/knowledge-search.js';
import type { KnowledgeCandidate } from '../src/modules/knowledge/knowledge-retrieval.js';
const row = (documentId: string, exact = 0): KnowledgeCandidate => ({
  documentId,
  versionId: 'v',
  runId: 'r',
  scopeId: 's',
  visibility: 'PRIVATE',
  title: 'title',
  chunkIndex: 0,
  text: 'body',
  spans: [{ block: 0, start: 0, end: 4 }],
  exact,
});
test('search accepts identifiers and multilingual text with bounded pagination', () => {
  for (const query of ['VRT-090', 'Planning Report', 'खर्च नीति', '123_090'])
    assert.equal(searchInput({ query }).query, query);
  for (const input of [
    { query: '' },
    { query: 'x'.repeat(513) },
    { query: 'x', limit: 21 },
    { query: 'x', offset: 81 },
    { query: 'x', scopeId: 'bad' },
    { query: 'x', principal: 'forged' },
    { query: 'x', semantic: 'true' },
    { query: 'x\n' },
  ])
    assert.throws(() => searchInput(input));
});
test('rank fusion is deterministic, prioritizes exact matches, and deduplicates documents', () => {
  const exact = row('exact', 3),
    lexical = row('keyword'),
    semantic = row('meaning');
  assert.deepEqual(
    fuseKnowledgeCandidates([exact], [lexical], [semantic, lexical]).map(
      (x) => x.candidate.documentId,
    ),
    ['exact', 'keyword', 'meaning'],
  );
  assert.equal(fuseKnowledgeCandidates([exact], [exact], [exact]).length, 1);
  assert.deepEqual(
    fuseKnowledgeCandidates([], [row('b'), row('a')], [row('a'), row('b')]).map(
      (x) => x.candidate.documentId,
    ),
    ['a', 'b'],
  );
  assert.equal(searchSnippet('<script>खर्च</script>', 'खर्च'), '<script>खर्च</script>'); // transport is text; UI escapes it.
});

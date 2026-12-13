import assert from 'node:assert/strict';
import test from 'node:test';
import { sanitizePublication } from '../src/modules/knowledge/knowledge-publication.js';
const blocks = [
  { index: 0, text: 'Public 😀 SECRET-MARKER public', page: 4, section: 'PRIVATE-SECTION' },
];
test('redaction uses Unicode source coordinates and merges overlaps deterministically', () => {
  const start = Array.from(blocks[0]!.text).indexOf('S'),
    end = start + 'SECRET-MARKER'.length;
  const clean = sanitizePublication(blocks, [
    { block: 0, start: start + 1, end },
    { block: 0, start, end: start + 3 },
  ]);
  assert.equal(clean.text, 'Public 😀 [redacted] public');
  assert.deepEqual(clean.redactions, [{ block: 0, start, end }]);
  assert.ok(!clean.text.includes('SECRET'));
  assert.equal(sanitizePublication(blocks, []).text, blocks[0]!.text);
  for (const ranges of [
    [{ block: 4, start: 0, end: 1 }],
    [{ block: 0, start: -1, end: 2 }],
    [{ block: 0, start: 1, end: 999 }],
    [{ block: 0, start: 3, end: 2 }],
    [{ block: 0, start: 0, end: 2, unknown: true }],
  ])
    assert.throws(() => sanitizePublication(blocks, ranges));
});

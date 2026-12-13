import assert from 'node:assert/strict';
import test from 'node:test';
import { libraryFilter } from '../src/modules/knowledge/knowledge-library.js';

test('library filters are bounded, scalar, strict and cannot supply identity', () => {
  assert.deepEqual(libraryFilter({}), { query: '', category: 'ALL', offset: 0 });
  assert.deepEqual(
    libraryFilter({ query: '  बजट  ', category: 'SHARED', status: 'FAILED', offset: '20' }),
    { query: 'बजट', category: 'SHARED', status: 'FAILED', offset: 20 },
  );
  for (const input of [
    { userId: 'other' },
    { category: 'PUBLIC' },
    { query: ['a'] },
    { query: '\u0000' },
    { query: 'x'.repeat(201) },
    { offset: -1 },
    { offset: '1.5' },
    { offset: 10001 },
    { status: 'DELETED' },
  ])
    assert.throws(() => libraryFilter(input));
});

import { knowledgeDatabaseCode } from '../src/modules/knowledge/knowledge.service.js';
test('knowledge errors preserve safe conflicts across raw-query and adapter wrappers', () => {
  assert.equal(
    knowledgeDatabaseCode({
      code: 'P2010',
      meta: { driverAdapterError: { cause: { originalCode: '40001' } } },
    }),
    '40001',
  );
  assert.equal(knowledgeDatabaseCode({ meta: { code: '42501' } }), '42501');
  assert.equal(knowledgeDatabaseCode({ code: 'P2010', meta: { code: '40001' } }), '40001');
  assert.equal(knowledgeDatabaseCode(new Error('private database message')), null);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { consentRevision } from '../src/modules/knowledge/transcript-indexing.js';

test('consent revisions preserve bigint precision and reject missing, forged or overflowing values', () => {
  for (const value of ['0', '1', '9007199254740993', '9223372036854775807'])
    assert.equal(consentRevision(value), value);
  for (const value of [undefined, null, 1, -1, '01', '-1', '1.5', '9223372036854775808', '1e3'])
    assert.throws(() => consentRevision(value));
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { pollFields } from '../src/modules/meeting/poll.routes.js';
const fields = {
  question: 'Choose',
  options: ['A', 'B'],
  selectionMode: 'SINGLE',
  minSelections: 1,
  maxSelections: 1,
  anonymous: true,
  resultVisibility: 'AFTER_CLOSE',
};
test('poll fields bound options and selections and reject coercion and attribution', () => {
  assert.equal(pollFields(fields).question, 'Choose');
  for (const extra of [
    { options: ['A'] },
    { options: ['A', 'a'] },
    { maxSelections: 2 },
    { selectionMode: ['SINGLE'] },
    { anonymous: 'true' },
    { creatorMembershipId: 'forged' },
  ])
    assert.throws(() => pollFields({ ...fields, ...extra }));
  assert.equal(
    pollFields({ ...fields, selectionMode: 'MULTIPLE', maxSelections: 2 }).maxSelections,
    2,
  );
});

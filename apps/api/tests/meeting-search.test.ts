import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { meetingSearchInput } from '../src/modules/knowledge/meeting-search.js';
test('cross-meeting filters are bounded, validated and exclusively narrowing', () => {
  assert.equal(meetingSearchInput({ query: 'budget' }).meetingsOnly, true);
  const id = randomUUID();
  assert.deepEqual(meetingSearchInput({ query: 'नीति', meetingIds: [id, id] }).meetingIds, [id]);
  for (const options of [
    { meetingIds: [] },
    { meetingIds: Array(11).fill(id) },
    { meetingIds: ['invalid'] },
    { resourceTypes: ['AUDIO'] },
    { dateFrom: '2027-01-01' },
    { dateFrom: '2027-01-02T00:00:00.000Z', dateTo: '2027-01-01T00:00:00.000Z' },
    { principal: 'admin' },
    { meetingsOnly: false },
  ])
    assert.throws(() => meetingSearchInput({ query: 'budget', ...options }));
});

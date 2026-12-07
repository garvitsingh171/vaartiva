import assert from 'node:assert/strict';
import test from 'node:test';
import { parseCreateMeeting, parseMeetingPatch } from '../src/modules/meeting/meeting.routes.js';

test('meeting create validation accepts the two scheduling modes and rejects unsafe fields', () => {
  assert.deepEqual(parseCreateMeeting({ title: '  Planning  ' }), { title: 'Planning' });
  assert.deepEqual(parseCreateMeeting({ title: 'Room', requirePasscode: false }), {
    title: 'Room',
    requirePasscode: false,
  });
  assert.deepEqual(parseCreateMeeting({ title: 'Room', description: null, scheduledAt: null }), {
    title: 'Room',
    description: null,
    scheduledAt: null,
  });
  assert.equal(
    parseCreateMeeting({
      title: 'Room',
      scheduledAt: '2099-01-01T10:00:00+05:30',
    }).scheduledAt?.toISOString(),
    '2099-01-01T04:30:00.000Z',
  );
  for (const body of [
    undefined,
    [],
    {},
    { title: ' ' },
    { title: 7 },
    { title: 'x'.repeat(201) },
    { title: 'a\u0000b' },
    { title: 'Room', status: 'ENDED' },
    { title: 'Room', requirePasscode: 'false' },
    { title: 'Room', workspaceId: 'forged' },
    { title: 'Room', description: 1 },
    { title: 'Room', description: 'x'.repeat(5001) },
    { title: 'Room', scheduledAt: '2099-01-01T10:00:00' },
    { title: 'Room', scheduledAt: '2099-02-30T10:00:00Z' },
    { title: 'Room', scheduledAt: '2000-01-01T00:00:00Z' },
  ])
    assert.throws(() => parseCreateMeeting(body));
});

test('meeting patch validation requires version and distinguishes omitted and null fields', () => {
  assert.deepEqual(parseMeetingPatch({ expectedVersion: 1, description: null }), {
    expectedVersion: 1,
    description: null,
  });
  assert.deepEqual(parseMeetingPatch({ expectedVersion: 3, scheduledAt: null }), {
    expectedVersion: 3,
    scheduledAt: null,
  });
  for (const body of [
    {},
    { expectedVersion: 1 },
    { expectedVersion: 0, title: 'Room' },
    { expectedVersion: 1.5, title: 'Room' },
    { expectedVersion: '1', title: 'Room' },
    { expectedVersion: 2147483648, title: 'Room' },
    { expectedVersion: 1, title: null },
    { expectedVersion: 1, role: 'HOST' },
    { expectedVersion: 1, startedAt: null },
  ])
    assert.throws(() => parseMeetingPatch(body));
});

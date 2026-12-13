import assert from 'node:assert/strict';
import test from 'node:test';
import { activityCursor } from '../src/modules/activity/activity.routes.js';

test('notification cursors reject forged shapes, excessive input and invalid coordinates', () => {
  assert.equal(activityCursor(undefined), null);
  const valid = {
    createdAt: new Date('2026-12-13T00:00:00.000Z'),
    id: '00000000-0000-4000-8000-000000000001',
  };
  assert.deepEqual(
    activityCursor(
      Buffer.from(`${valid.createdAt.toISOString()}|${valid.id}`).toString('base64url'),
    ),
    valid,
  );
  for (const value of [
    'invalid',
    'a'.repeat(201),
    [],
    Buffer.from('2026-01-01|bad').toString('base64url'),
    Buffer.from(`${valid.createdAt.toISOString()}|${valid.id}|extra`).toString('base64url'),
  ])
    assert.throws(() => activityCursor(value));
});

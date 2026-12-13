import assert from 'node:assert/strict';
import test from 'node:test';
import {
  issueCollaborationGrant,
  verifyCollaborationGrant,
} from '../src/modules/meeting/collaboration-grant.js';

const grant = {
  kind: 'registered' as const,
  generation: 1,
  documentId: 'd5f6a0a0-2184-4985-85e8-2555a38d2d32',
  meetingId: 'b3bf861b-90e7-487f-a99e-79f8d86fc832',
  occurrenceId: null,
  userId: '2d4ed454-dd47-425b-a38d-35eb3238ec90',
  sessionId: 'a012823f-39d8-46b1-8e91-15812dcd0982',
  readOnly: false,
};

test('collaboration grants are signed, scoped and expire quickly', () => {
  const oldSecret = process.env.COLLABORATION_GRANT_SECRET;
  process.env.COLLABORATION_GRANT_SECRET = 'test-only-collaboration-grant-secret-32bytes';
  try {
    const token = issueCollaborationGrant(grant);
    assert.deepEqual(verifyCollaborationGrant(token), {
      ...grant,
      expiresAt: assertIsFuture(token),
    });
    assert.throws(() => verifyCollaborationGrant(`${token.slice(0, -1)}x`), /Invalid/);
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    const equivalent = token.slice(0, -1) + alphabet[alphabet.indexOf(token.at(-1)!) + 1];
    assert.deepEqual(
      Buffer.from(equivalent.split('.')[1]!, 'base64url'),
      Buffer.from(token.split('.')[1]!, 'base64url'),
    );
    assert.throws(() => verifyCollaborationGrant(equivalent), /Invalid/);

    assert.throws(
      () => verifyCollaborationGrant(issueCollaborationGrant({ ...grant, generation: 0 })),
      /invalid/,
    );
  } finally {
    if (oldSecret === undefined) delete process.env.COLLABORATION_GRANT_SECRET;
    else process.env.COLLABORATION_GRANT_SECRET = oldSecret;
  }
});

function assertIsFuture(token: string): number {
  const expiry = Number(
    (JSON.parse(Buffer.from(token.split('.')[0]!, 'base64url').toString()) as { expiresAt: number })
      .expiresAt,
  );
  assert.ok(expiry > Date.now());
  assert.ok(expiry <= Date.now() + 90_000);
  return expiry;
}

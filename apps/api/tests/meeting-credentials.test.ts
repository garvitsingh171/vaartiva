import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import type { PrismaClient } from '../src/database/client.js';
import { createMeeting } from '../src/modules/meeting/meeting.service.js';
import {
  displayPublicMeetingId,
  generatedPasscode,
  hashPasscode,
  invitationUrl,
  isGeneratedCredentialCollision,
  issueMeetingCredentials,
  normalizePublicMeetingId,
  publicMeetingId,
  verifyPasscode,
} from '../src/modules/meeting/meeting-credentials.js';

test('meeting credentials keep leading zeroes, independent opaque token and trusted URL', async () => {
  assert.equal(
    publicMeetingId(() => 7),
    '000000000007',
  );
  assert.equal(
    generatedPasscode(() => 7),
    '000007',
  );
  assert.equal(normalizePublicMeetingId('000 000 000 007'), '000000000007');
  assert.equal(normalizePublicMeetingId('00000000007x'), null);
  assert.equal(displayPublicMeetingId('000000000007'), '000 000 000 007');
  const issued = issueMeetingCredentials();
  assert.match(issued.meetingId, /^\d{12}$/);
  assert.match(issued.token, /^mi_[A-Za-z0-9_-]{43}$/);
  assert.match(issued.tokenDigest, /^[a-f0-9]{64}$/);
  assert.equal(issued.tokenDigest.includes(issued.token), false);
  assert.equal(
    invitationUrl('https://example.test', issued.token),
    `https://example.test/join#meeting=${issued.token}`,
  );
  const hash = await hashPasscode('000007');
  assert.match(hash, /^scrypt\$32768\$8\$1\$/);
  assert.equal(hash.includes('000007'), false);
  assert.equal(await verifyPasscode('000007', hash), true);
  assert.equal(await verifyPasscode('000008', hash), false);
  assert.notEqual(hash, await hashPasscode('000007'));
});

function fakeDatabase(failures: number, collision = true) {
  const workspaceId = randomUUID();
  const userId = randomUUID();
  const memberId = randomUUID();
  let attempts = 0;
  let audits = 0;
  let writes = 0;
  const tx = {
    $queryRaw: async () => {
      if (queries++ % 2 === 0) return [];
      return [{ id: workspaceId, type: 'PERSONAL' }];
    },
    $executeRaw: async () => {
      attempts++;
      if (attempts <= failures)
        throw collision
          ? {
              code: 'P2010',
              meta: { code: '23505', message: 'duplicate key meetings_public_meeting_id_uq' },
            }
          : { code: 'P2010', meta: { code: '23505', message: 'unrelated_unique_index' } };
      writes++;
      return 1;
    },
    workspaceMember: {
      findFirst: async () => ({
        id: memberId,
        userId,
        role: 'OWNER',
        workspace: { type: 'PERSONAL' },
      }),
      findMany: async () => [{ id: memberId, user: { displayName: 'Test host' } }],
    },
    meeting: {
      findFirst: async () => ({
        id: randomUUID(),
        publicMeetingId: '000000000007',
        requiresPasscode: true,
        workspaceId,
        title: 'Planning',
        description: null,
        status: 'SCHEDULED',
        scheduledAt: null,
        startedAt: null,
        endedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        version: 1,
      }),
    },
    meetingParticipant: { create: async () => ({ id: randomUUID() }) },
    accessAudit: {
      create: async () => {
        audits++;
      },
    },
  };
  let queries = 0;
  const database = {
    $transaction: async (work: (client: typeof tx) => Promise<unknown>) => work(tx),
  } as unknown as PrismaClient;
  return {
    database,
    principal: { kind: 'registered' as const, userId, sessionId: randomUUID() },
    workspaceId,
    counts: () => ({ attempts, audits, writes }),
  };
}

test('collision retries use new transactions and audit only the committed meeting', async () => {
  const fixture = fakeDatabase(2);
  const result = await createMeeting(
    fixture.database,
    fixture.principal,
    fixture.workspaceId,
    { title: 'Planning' },
    'https://example.test',
  );
  assert.equal(result.requiresPasscode, true);
  assert.equal(result.organizerName, 'Test host');
  assert.match(result.invitation.passcode!, /^\d{6}$/);
  assert.deepEqual(fixture.counts(), { attempts: 3, audits: 1, writes: 1 });
});

test('collision exhaustion and unrelated uniqueness failures are distinct', async () => {
  const exhausted = fakeDatabase(5);
  await assert.rejects(
    createMeeting(
      exhausted.database,
      exhausted.principal,
      exhausted.workspaceId,
      { title: 'Planning', requirePasscode: false },
      'https://example.test',
    ),
    (error: { code?: string }) => error.code === 'MEETING_CREDENTIAL_UNAVAILABLE',
  );
  assert.deepEqual(exhausted.counts(), { attempts: 5, audits: 0, writes: 0 });
  const unrelated = fakeDatabase(1, false);
  await assert.rejects(
    createMeeting(
      unrelated.database,
      unrelated.principal,
      unrelated.workspaceId,
      { title: 'Planning' },
      'https://example.test',
    ),
  );
  assert.equal(unrelated.counts().attempts, 1);
  assert.equal(
    isGeneratedCredentialCollision({
      code: 'P2010',
      meta: { code: '23505', message: 'unrelated_unique_index' },
    }),
    false,
  );
  assert.equal(
    isGeneratedCredentialCollision({
      code: 'P2010',
      meta: { code: '23505', message: 'duplicate key meetings_invitation_token_digest_uq' },
    }),
    true,
  );
});

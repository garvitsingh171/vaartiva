import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluatePolicy, type PolicyInput } from '../src/authorization/policy.js';

const base: Extract<
  PolicyInput,
  { action: 'knowledge.read' | 'knowledge.write' | 'knowledge.manage' | 'knowledge.publish' }
> = {
  action: 'knowledge.read',
  principal: { kind: 'registered', userId: 'alice' },
  workspaceId: 'tenant-a',
  visibility: 'PRIVATE',
  ownerMembershipId: 'owner',
  ownerActive: true,
  membership: { id: 'alice-member', userId: 'alice', active: true, role: 'ADMIN' },
  meetingId: null,
  meetingRole: null,
  grant: null,
};
test('private knowledge never inherits admin or host authority; grants cannot manage ACLs', () => {
  assert.equal(evaluatePolicy(base).allowed, false);
  assert.equal(evaluatePolicy({ ...base, meetingRole: 'HOST' }).allowed, false);
  assert.equal(evaluatePolicy({ ...base, grant: 'READ' }).allowed, true);
  assert.equal(
    evaluatePolicy({ ...base, grant: 'READ', action: 'knowledge.write' }).allowed,
    false,
  );
  assert.equal(
    evaluatePolicy({ ...base, grant: 'WRITE', action: 'knowledge.write' }).allowed,
    true,
  );
  assert.equal(
    evaluatePolicy({ ...base, grant: 'WRITE', action: 'knowledge.manage' }).allowed,
    false,
  );
  assert.equal(
    evaluatePolicy({ ...base, ownerMembershipId: 'alice-member', action: 'knowledge.manage' })
      .allowed,
    true,
  );
  assert.equal(evaluatePolicy({ ...base, grant: 'WRITE', ownerActive: false }).allowed, false);
});
test('knowledge requires current identity and membership; meeting access is an additional condition', () => {
  for (const visibility of ['PRIVATE', 'ORGANIZATION', 'MEETING', 'PUBLIC', 'unknown']) {
    assert.equal(
      evaluatePolicy({ ...base, visibility, membership: null, grant: 'WRITE' }).allowed,
      false,
    );
  }
  assert.equal(evaluatePolicy({ ...base, visibility: 'ORGANIZATION' }).allowed, true);
  assert.equal(
    evaluatePolicy({ ...base, visibility: 'MEETING', meetingId: 'meeting-a' }).allowed,
    false,
  );
  assert.equal(
    evaluatePolicy({
      ...base,
      visibility: 'MEETING',
      meetingId: 'meeting-a',
      meetingRole: 'PARTICIPANT',
    }).allowed,
    true,
  );
  assert.equal(
    evaluatePolicy({
      ...base,
      visibility: 'MEETING',
      meetingId: 'meeting-a',
      meetingRole: 'PARTICIPANT',
      action: 'knowledge.manage',
    }).allowed,
    false,
  );
  assert.equal(evaluatePolicy({ ...base, visibility: 'PUBLIC' }).allowed, false);
  assert.equal(
    evaluatePolicy({ ...base, membership: { ...base.membership!, userId: 'bob' }, grant: 'WRITE' })
      .allowed,
    false,
  );
});

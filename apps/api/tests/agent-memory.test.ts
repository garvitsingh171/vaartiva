import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluatePolicy, type PolicyInput } from '../src/authorization/policy.js';
import { memoryInput } from '../src/modules/knowledge/agent-memory.js';
const policy: Extract<
  PolicyInput,
  { action: 'memory.read' | 'memory.create' | 'memory.update' | 'memory.delete' }
> = {
  action: 'memory.read',
  principal: { kind: 'registered', userId: 'alice' },
  workspaceId: 'tenant',
  visibility: 'PRIVATE',
  ownerMembershipId: 'alice-member',
  membership: { id: 'alice-member', userId: 'alice', role: 'OWNER', active: true },
  policyAllowed: true,
  preferenceAllowed: true,
  sourceAuthorized: true,
  eligible: true,
};
test('memory policy keeps personal data owner-only and organization writes manager-approved', () => {
  assert.equal(evaluatePolicy(policy).allowed, true);
  for (const change of [
    { ownerMembershipId: 'someone-else' },
    { membership: null },
    { policyAllowed: false },
    { preferenceAllowed: false },
    { sourceAuthorized: false },
    { eligible: false },
    { visibility: 'MEETING' },
  ])
    assert.equal(evaluatePolicy({ ...policy, ...change }).allowed, false);
  assert.equal(
    evaluatePolicy({
      ...policy,
      action: 'memory.delete',
      policyAllowed: false,
      preferenceAllowed: false,
      sourceAuthorized: false,
      eligible: false,
    }).allowed,
    true,
  );
  assert.equal(
    evaluatePolicy({
      ...policy,
      visibility: 'ORGANIZATION',
      membership: { ...policy.membership!, role: 'MEMBER' },
      action: 'memory.create',
    }).allowed,
    false,
  );
  assert.equal(
    evaluatePolicy({
      ...policy,
      visibility: 'ORGANIZATION',
      membership: { ...policy.membership!, role: 'MEMBER' },
    }).allowed,
    true,
  );
});
test('memory input is explicit, bounded and rejects identity, automatic scope promotion and unsupported sources', () => {
  const value = {
    content: 'Prefer concise responses.',
    category: 'PREFERENCE',
    purpose: 'PERSONAL_ASSISTANCE',
    policyVersion: 'APPROVED-TEST',
    expiresAt: '2027-01-01T00:00:00.000Z',
    sources: [],
  };
  assert.equal(memoryInput(value).content, value.content);
  for (const change of [
    { ownerId: 'admin' },
    { content: ' ' },
    { content: 'x'.repeat(2001) },
    { sources: Array(11).fill({}) },
    { expiresAt: 'never' },
    { purpose: 'TRAINING' },
    { category: 'INFERRED_FACT' },
    { policyVersion: 'DRAFT' },
    { scope: 'ORGANIZATION' },
  ])
    assert.throws(() => memoryInput({ ...value, ...change }));
});

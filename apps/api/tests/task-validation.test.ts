import assert from 'node:assert/strict';
import test from 'node:test';
import { taskFields, taskQuery, instant, taskStatus } from '../src/modules/task/task.routes.js';
import { evaluatePolicy } from '../src/authorization/policy.js';

test('task inputs reject mass assignment, invalid dates, pagination and status', () => {
  for (const input of [
    { title: 'Work', creatorMembershipId: 'forged' },
    { title: '' },
    { title: 'Work', dueAt: '2026-12-15' },
    { title: 'Work', dueAt: '2026-02-30T10:00:00Z' },
    { title: 'Work', priority: 'BLOCKER' },
  ])
    assert.throws(() => taskFields(input));
  assert.throws(() => taskQuery({ offset: '-1' }));
  assert.throws(() => taskQuery({ offset: ['1'] }));
  assert.throws(() => taskQuery({ overdue: 'yes' }));
  assert.throws(() => taskStatus('IN_REVIEW'));
  assert.equal(instant('2026-12-15T10:00:00+05:30').toISOString(), '2026-12-15T04:30:00.000Z');
  assert.equal(taskFields({ title: ' Work ' }).fields.title, 'Work');
});
test('task policy separates membership, meeting access, assignment and management', () => {
  const facts = {
    principal: { kind: 'registered' as const, userId: 'user' },
    workspaceId: 'workspace',
    membership: { id: 'member', userId: 'user', role: 'MEMBER' as const, active: true },
    meetingId: null,
    meetingRole: null,
  };
  assert.equal(evaluatePolicy({ ...facts, action: 'task.create' }).allowed, true);
  assert.equal(evaluatePolicy({ ...facts, action: 'task.manage' }).allowed, false);
  assert.equal(
    evaluatePolicy({
      ...facts,
      action: 'task.transition',
      assigneeMembershipId: 'member',
      taskStatus: 'TODO',
    }).allowed,
    true,
  );
  assert.equal(
    evaluatePolicy({
      ...facts,
      action: 'task.transition',
      assigneeMembershipId: 'member',
      taskStatus: 'DONE',
    }).allowed,
    false,
  );
  assert.equal(
    evaluatePolicy({ ...facts, action: 'task.update', creatorMembershipId: 'member' }).allowed,
    true,
  );
  assert.equal(
    evaluatePolicy({ ...facts, action: 'task.read', meetingId: 'private' }).allowed,
    false,
  );
  assert.equal(
    evaluatePolicy({
      ...facts,
      action: 'task.read',
      membership: { ...facts.membership, active: false },
    }).allowed,
    false,
  );
});

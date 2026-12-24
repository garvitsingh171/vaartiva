import assert from 'node:assert/strict';
import test from 'node:test';
import {
  operationIdentity,
  failureState,
  executionConfiguration,
} from '../src/modules/integration/execution-policy.js';
import { ConnectorRegistry } from '../src/modules/integration/registry.js';
import { actionDefinitions } from '../src/modules/integration/action-definitions.js';
test('execution identities are stable; dispatched ambiguity never becomes an automatic retry', () => {
  const deadline = new Date(Date.now() + 60000);
  assert.equal(operationIdentity('p', 'digest'), operationIdentity('p', 'digest'));
  assert.notEqual(operationIdentity('p', 'digest'), operationIdentity('q', 'digest'));
  for (const kind of [
    'TRANSIENT',
    'RATE_LIMITED',
    'VALIDATION',
    'AUTHORIZATION',
    'OUTCOME_UNKNOWN',
    'PERMANENT',
  ] as const)
    assert.equal(failureState(kind, true, 1, deadline), 'RECONCILIATION_REQUIRED');
  assert.equal(failureState('TRANSIENT', false, 1, deadline), 'RETRY_SCHEDULED');
  assert.equal(failureState('TRANSIENT', false, 3, deadline), 'FAILED');
  assert.equal(failureState('AUTHORIZATION', false, 1, deadline), 'FAILED');
  assert.equal(failureState('TRANSIENT', false, 1, new Date(0)), 'FAILED');
  const saved = process.env.ACTION_EXECUTION_ENABLED;
  delete process.env.ACTION_EXECUTION_ENABLED;
  assert.throws(executionConfiguration);
  if (saved !== undefined) process.env.ACTION_EXECUTION_ENABLED = saved;
});
test('task and provider write declarations require explicit approval and exact schemas', () => {
  const previous = process.env.CONNECTORS_ENABLED;
  process.env.CONNECTORS_ENABLED = 'true';
  try {
    const registry = new ConnectorRegistry();
    for (const d of actionDefinitions()) registry.register(d);
    registry.validate('vaartiva-tasks', 'tasks.create', 'input', {
      title: 'Synthetic',
      description: null,
      priority: 'MEDIUM',
      dueAt: null,
      assigneeMembershipId: null,
      meetingId: null,
      occurrenceId: null,
    });
    assert.throws(() =>
      registry.validate('vaartiva-tasks', 'tasks.create', 'input', {
        title: 'Injected',
        approval: 'approved',
      }),
    );
    for (const d of registry.list())
      for (const c of d.capabilities)
        if (c.sideEffect !== 'read') {
          assert.equal(c.approval, 'owner');
          assert.equal(c.execution, 'approval-gated');
        }
  } finally {
    if (previous === undefined) delete process.env.CONNECTORS_ENABLED;
    else process.env.CONNECTORS_ENABLED = previous;
  }
});

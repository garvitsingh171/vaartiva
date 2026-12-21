import assert from 'node:assert/strict';
import test from 'node:test';
import {
  validCheckpoint,
  meetingAgentDefinition,
  responseDestinations,
  validMeetingAgentRoster,
} from '@vaartiva/contracts/meeting-agents';
import { parseEnvironment } from '../src/config/env.js';
import { multiAgentEnabled } from '../src/modules/meeting/meeting-agents.service.js';
test('checkpoint contract rejects arbitrary memory, code, corrupt stages and unsupported generations', () => {
  assert.equal(validCheckpoint({ schemaVersion: 1, stage: 'INVOKING', generation: 2 }), true);
  for (const v of [
    null,
    [],
    { schemaVersion: 2, stage: 'INVOKING', generation: 1 },
    { schemaVersion: 1, stage: 'APPROVED', generation: 1 },
    { schemaVersion: 1, stage: 'INVOKING', generation: -1 },
    { schemaVersion: 1, stage: 'INVOKING', generation: 1, prompt: 'secret' },
  ])
    assert.equal(validCheckpoint(v), false);
  assert.equal(meetingAgentDefinition('human-owner'), null);
  assert.ok(meetingAgentDefinition('knowledge-specialist'));
  assert.ok(meetingAgentDefinition('agenda-facilitator'));
  assert.equal(responseDestinations.includes('PRIVATE_MEETING_AUDIO' as never), false);
  assert.equal(validMeetingAgentRoster({ agents: [{ visibility: 'PRIVATE' }] }), false);
});
test('multi-agent runtime rejects invalid flags and production activation', () => {
  assert.throws(() => parseEnvironment({ MULTI_AGENT_ENABLED: 'yes' }));
  assert.throws(() => parseEnvironment({ NODE_ENV: 'production', MULTI_AGENT_ENABLED: 'true' }));
  const saved = process.env.MULTI_AGENT_ENABLED;
  try {
    process.env.MULTI_AGENT_ENABLED = 'false';
    assert.equal(multiAgentEnabled(), false);
  } finally {
    if (saved === undefined) delete process.env.MULTI_AGENT_ENABLED;
    else process.env.MULTI_AGENT_ENABLED = saved;
  }
});

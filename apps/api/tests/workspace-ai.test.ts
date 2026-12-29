import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { evaluatePolicy } from '../src/authorization/policy.js';
import { localSyntheticAiConfigured, parseEnvironment } from '../src/config/env.js';
import { workspaceAiPatch } from '../src/modules/workspace/workspace-ai.service.js';

test('routine Compose migration startup cannot configure deployment approvals or workspace preferences', () => {
  const compose = parse(
    readFileSync(new URL('../../../infra/compose.yaml', import.meta.url), 'utf8'),
  );
  const migration = compose.services['db-init'];
  const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.deepEqual(migration.command.slice(0, 2), ['bun', 'run']);
  assert.equal(migration.command.length, 3);
  assert.equal(manifest.scripts[migration.command[2]], 'prisma migrate deploy');
});

test('AI preferences require explicit owner capability and active matching membership', () => {
  const principal = { kind: 'registered' as const, userId: 'owner' };
  for (const type of ['PERSONAL', 'ORGANIZATION'] as const) {
    for (const role of ['OWNER', 'ADMIN', 'MEMBER'] as const) {
      const facts = {
        principal,
        workspaceId: 'workspace',
        type,
        membership: { userId: principal.userId, role, active: true },
      };
      assert.equal(
        evaluatePolicy({ action: 'workspace.ai.manage', ...facts }).allowed,
        role === 'OWNER',
      );
      assert.equal(
        evaluatePolicy({ action: 'workspace.ai.read', ...facts }).allowed,
        type === 'ORGANIZATION' || role === 'OWNER',
      );
      assert.equal(
        evaluatePolicy({
          action: 'workspace.ai.manage',
          ...facts,
          membership: { ...facts.membership, active: false },
        }).allowed,
        false,
      );
      assert.equal(
        evaluatePolicy({
          action: 'workspace.ai.manage',
          ...facts,
          membership: { ...facts.membership, userId: 'someone-else' },
        }).allowed,
        false,
      );
    }
  }
  assert.equal(
    evaluatePolicy({
      action: 'workspace.ai.manage',
      workspaceId: 'workspace',
      type: 'ORGANIZATION',
      principal: {
        kind: 'guest',
        guestId: 'guest',
        sessionId: 'session',
        workspaceId: 'workspace',
        meetingId: 'meeting',
        status: 'ADMITTED',
      },
      membership: { userId: 'owner', role: 'OWNER', active: true },
    }).allowed,
    false,
  );
});

test('settings requests reject manufactured provider approval, unsupported values and missing confirmation', () => {
  const valid = {
    expectedRevision: 0,
    confirmed: true,
    changes: { publicAiAllowed: true, publicAiMaxAgeSeconds: 3600 },
  };
  assert.deepEqual(workspaceAiPatch(valid), valid);
  for (const invalid of [
    null,
    [],
    { ...valid, operator: true },
    { ...valid, version: 'APPROVED-browser' },
    { ...valid, approvalReference: 'fake' },
    { ...valid, confirmed: false },
    { ...valid, expectedRevision: -1 },
    { ...valid, expectedRevision: '0' },
    { ...valid, expectedRevision: 0.5 },
    { ...valid, changes: {} },
    { ...valid, changes: { publicAiProviderId: 'google' } },
    { ...valid, changes: { publicAiAllowed: 'true' } },
    { ...valid, changes: { publicAiMaxAgeSeconds: 0 } },
    { ...valid, changes: { publicAiMaxAgeSeconds: 1.5 } },
    { ...valid, changes: { publicAiMaxAgeSeconds: 2147483648 } },
  ])
    assert.throws(() => workspaceAiPatch(invalid));
});

test('synthetic self-service cannot be enabled with a generic environment or in production/test', () => {
  assert.equal(
    localSyntheticAiConfigured({ NODE_ENV: 'development', ASSISTANT_PROVIDER: 'mock' }),
    false,
  );
  assert.equal(
    localSyntheticAiConfigured({
      NODE_ENV: 'development',
      ASSISTANT_PROVIDER: 'mock',
      AI_LOCAL_SYNTHETIC_AUTHORIZATION: 'local-synthetic-only',
    }),
    true,
  );
  for (const NODE_ENV of ['production', 'test'])
    assert.throws(() =>
      localSyntheticAiConfigured({
        NODE_ENV,
        ASSISTANT_PROVIDER: 'mock',
        AI_LOCAL_SYNTHETIC_AUTHORIZATION: 'local-synthetic-only',
      }),
    );
  for (const ASSISTANT_PROVIDER of ['google', 'disabled', undefined])
    assert.throws(() =>
      localSyntheticAiConfigured({
        NODE_ENV: 'development',
        ASSISTANT_PROVIDER,
        AI_LOCAL_SYNTHETIC_AUTHORIZATION: 'local-synthetic-only',
      }),
    );
  assert.throws(() => parseEnvironment({ AI_LOCAL_SYNTHETIC_AUTHORIZATION: 'true' }));
  assert.doesNotThrow(() => parseEnvironment({ ASSISTANT_PROVIDER: 'disabled' }));
});

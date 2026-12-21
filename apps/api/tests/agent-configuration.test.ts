import assert from 'node:assert/strict';
import test from 'node:test';
import {
  agentConfigurations,
  defaultAgentConfiguration,
  pinnedAgentConfiguration,
} from '@vaartiva/contracts/agent-configurations';
test('released local execution references are immutable and cannot resolve latest, real or unsupported profiles', () => {
  const config = defaultAgentConfiguration('knowledge-specialist', '1.0.0');
  assert.equal(config.providerId, 'mock-local');
  assert.equal(config.region, 'local');
  assert.equal(config.promptVersion, '1');
  assert.equal(agentConfigurations.promotion, 'BLOCKED');
  assert.ok(Object.isFrozen(config));
  assert.equal(Reflect.set(config, 'promptVersion', '2'), false);
  assert.equal(config.promptVersion, '1');
  assert.throws(() => defaultAgentConfiguration('__proto__', '1.0.0'));
  assert.throws(() => defaultAgentConfiguration('knowledge-specialist', 'latest'));
  assert.equal(
    pinnedAgentConfiguration(null, 'knowledge-specialist', '1.0.0'),
    config,
    'legacy receipts resolve only the released pin',
  );
  for (const update of [
    { promptVersion: '2' },
    { region: 'global' },
    { modelId: 'latest' },
    { promptHash: 'forged' },
  ])
    assert.throws(() =>
      pinnedAgentConfiguration(
        { configuration: { ...config, ...update } },
        'knowledge-specialist',
        '1.0.0',
      ),
    );
  assert.equal(
    pinnedAgentConfiguration({ configuration: { ...config } }, 'knowledge-specialist', '1.0.0'),
    config,
  );
});

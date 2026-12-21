import assert from 'node:assert/strict';
import test from 'node:test';
import {
  matchActivationPhrase,
  facilitationRuntimeEnabled,
  requireLocalFacilitation,
} from '../src/modules/meeting/facilitation-controls.js';
import { privateQuestion } from '../src/modules/meeting/private-assistant.service.js';
import { parseEnvironment, facilitatorPolicy } from '../src/config/env.js';
test('keyword fixtures require a bounded explicit phrase, not incidental Vaartiva mentions', () => {
  for (const [input, result] of [
    ['Hey Vaartiva, explain the budget', 'explain the budget'],
    ['HEY VAARTIVA! budget समझाओ', 'budget समझाओ'],
    ['हे वार्तिवा बजट समझाओ', 'बजट समझाओ'],
    ['हे वार्टीवा: budget क्या है', 'budget क्या है'],
  ])
    assert.equal(matchActivationPhrase(input!), result);
  assert.equal(matchActivationPhrase('Hey Vaartiva, budget', ['हे वार्तिवा']), null);
  assert.equal(matchActivationPhrase('हे वार्तिवा: budget', ['हे वार्तिवा']), 'budget');
  assert.equal(matchActivationPhrase('Hey Vaartiva, budget', ['unknown']), null);
  for (const input of [
    'Vaartiva budget',
    'We said hey Vaartiva yesterday',
    'hey vaartiva',
    'hey vaartivax budget',
    'hey vaartiva\n',
    'hey vaartiva ' + 'x'.repeat(2000),
  ])
    assert.equal(matchActivationPhrase(input), null);
});
test('bounded private history contains user questions only and preserves the current question', () => {
  const input = privateQuestion('Current question', ['Oldest', 'Middle', 'Recent']);
  assert.ok(input.endsWith('Current question'));
  assert.ok(input.indexOf('Oldest') < input.indexOf('Recent'));
  assert.equal(privateQuestion('x'.repeat(2000), ['prior']), 'x'.repeat(2000));
  assert.ok(Array.from(privateQuestion('Now', Array(10).fill('x'.repeat(600)))).length <= 1800);
});
test('runtime gates fail closed for production, invalid booleans and real providers', () => {
  const old = {
    NODE_ENV: process.env.NODE_ENV,
    FACILITATION_ENABLED: process.env.FACILITATION_ENABLED,
    ASSISTANT_PROVIDER: process.env.ASSISTANT_PROVIDER,
  };
  try {
    for (const env of [
      { NODE_ENV: 'production', FACILITATION_ENABLED: 'true', ASSISTANT_PROVIDER: 'mock' },
      { NODE_ENV: 'test', FACILITATION_ENABLED: 'false', ASSISTANT_PROVIDER: 'mock' },
      { NODE_ENV: 'test', FACILITATION_ENABLED: 'true', ASSISTANT_PROVIDER: 'google' },
    ]) {
      Object.assign(process.env, env);
      assert.equal(facilitationRuntimeEnabled(), false);
      assert.throws(requireLocalFacilitation);
    }
    assert.throws(() => parseEnvironment({ NODE_ENV: 'production', FACILITATION_ENABLED: 'true' }));
    assert.throws(() => parseEnvironment({ FACILITATION_ENABLED: 'yes' }));
  } finally {
    for (const [k, v] of Object.entries(old))
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
  }
});

test('operator reminder budgets reject weak, malformed and unbounded thresholds', () => {
  assert.equal(facilitatorPolicy({}).hourlyLimit, 40);
  assert.equal(facilitatorPolicy({ FACILITATOR_HOURLY_LIMIT: '5' }).hourlyLimit, 5);
  for (const value of ['0', '41', '1.5', 'NaN'])
    assert.throws(() => facilitatorPolicy({ FACILITATOR_HOURLY_LIMIT: value }));
  assert.throws(() => parseEnvironment({ FACILITATOR_COOLDOWN_SECONDS: '29' }));
});

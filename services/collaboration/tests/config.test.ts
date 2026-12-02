import assert from 'node:assert/strict';
import test from 'node:test';
import { authorizeDevelopmentSession, parseConfig } from '../src/config.js';

test('production and test environments cannot use the shared development token', () => {
  for (const NODE_ENV of ['production', 'test']) {
    assert.throws(
      () => parseConfig({ NODE_ENV, COLLABORATION_DEV_TOKEN: 'a-long-development-token' }),
      /development-only/,
    );
  }
});

test('development access requires both the configured token and a bounded development document', () => {
  const config = parseConfig({ COLLABORATION_DEV_TOKEN: 'a-long-development-token' });
  assert.doesNotThrow(() =>
    authorizeDevelopmentSession(config, config.developmentToken, 'dev-room_1'),
  );
  assert.throws(() => authorizeDevelopmentSession(config, 'another-long-dev-token', 'dev-room_1'));
  assert.throws(() =>
    authorizeDevelopmentSession(config, config.developmentToken, 'meeting-secret'),
  );
  assert.throws(() =>
    authorizeDevelopmentSession(config, config.developmentToken, 'dev-../secret'),
  );
});

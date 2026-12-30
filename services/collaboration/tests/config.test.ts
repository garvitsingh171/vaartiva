import assert from 'node:assert/strict';
import test from 'node:test';
import { authorizeDevelopmentSession, parseConfig } from '../src/config.js';

test('production and test environments cannot use the shared development token', () => {
  for (const NODE_ENV of ['production', 'test']) {
    assert.throws(
      () => parseConfig({ NODE_ENV, COLLABORATION_DEV_TOKEN: 'a-long-development-token' }),
      NODE_ENV === 'production' ? /COLLABORATION_API_URL/ : /cannot be used in tests/,
    );
  }
});

test('production requires an API origin and uses signed API grants', () => {
  const config = parseConfig({
    NODE_ENV: 'production',
    COLLABORATION_API_URL: 'https://api.example',
    COLLABORATION_GRANT_SECRET: 'production-grant-secret-with-at-least-32-bytes-long',
  });
  assert.equal(config.usesApiGrants, true);
  assert.equal(config.apiUrl, 'https://api.example');
  assert.throws(
    () =>
      parseConfig({
        NODE_ENV: 'production',
        COLLABORATION_API_URL: 'https://user:pw@example',
        COLLABORATION_GRANT_SECRET: 'production-grant-secret-with-at-least-32-bytes-long',
      }),
    /HTTP API origin/,
  );
});

test('development can use API grants for durable notes or a development-only token', () => {
  assert.equal(
    parseConfig({
      COLLABORATION_API_URL: 'http://127.0.0.1:5000',
      COLLABORATION_GRANT_SECRET: 'development-grant-secret-with-at-least-32-bytes-long',
    }).usesApiGrants,
    true,
  );
  assert.equal(
    parseConfig({ COLLABORATION_DEV_TOKEN: 'a-long-development-token' }).usesApiGrants,
    false,
  );
});

test('development access requires both the configured token and a bounded development document', () => {
  const config = parseConfig({ COLLABORATION_DEV_TOKEN: 'a-long-development-token' });
  const developmentToken = config.developmentToken;
  assert.ok(developmentToken);
  assert.doesNotThrow(() => authorizeDevelopmentSession(config, developmentToken, 'dev-room_1'));
  assert.throws(() => authorizeDevelopmentSession(config, 'another-long-dev-token', 'dev-room_1'));
  assert.throws(() => authorizeDevelopmentSession(config, developmentToken, 'meeting-secret'));
  assert.throws(() => authorizeDevelopmentSession(config, developmentToken, 'dev-../secret'));
});

test('a misspelled environment cannot enable development authorization', () => {
  assert.throws(
    () => parseConfig({ NODE_ENV: 'prod', COLLABORATION_DEV_TOKEN: 'synthetic-development-token' }),
    /NODE_ENV/,
  );
});

test('invalid API origins do not expose their input in startup errors', () => {
  assert.throws(
    () => parseConfig({ COLLABORATION_API_URL: 'malformed-private-value' }),
    (error: unknown) =>
      error instanceof Error &&
      error.message.includes('COLLABORATION_API_URL') &&
      !('input' in error) &&
      !error.message.includes('malformed-private-value'),
  );
});

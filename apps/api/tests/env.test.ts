import assert from 'node:assert/strict';
import test from 'node:test';
import { parseEnvironment } from '../src/config/env.js';

test('environment defaults are suitable for local development', () => {
  assert.deepEqual(parseEnvironment({}), {
    port: 5000,
    host: '127.0.0.1',
    nodeEnv: 'development',
  });
});

test('valid environment values allow an explicit public bind address', () => {
  assert.deepEqual(
    parseEnvironment({
      PORT: '8080',
      HOST: '0.0.0.0',
      NODE_ENV: 'production',
      COLLABORATION_GRANT_SECRET: 'a-production-grant-secret-with-at-least-32-bytes',
    }),
    {
      port: 8080,
      host: '0.0.0.0',
      nodeEnv: 'production',
      collaborationGrantSecret: 'a-production-grant-secret-with-at-least-32-bytes',
    },
  );
  assert.throws(() => parseEnvironment({ NODE_ENV: 'production' }), /COLLABORATION_GRANT_SECRET/);
});

test('invalid ports are rejected', () => {
  for (const PORT of ['0', '65536', '1.5', 'four']) {
    assert.throws(() => parseEnvironment({ PORT }), /PORT must be an integer/);
  }
});

test('empty hosts and unsupported environments are rejected', () => {
  assert.throws(() => parseEnvironment({ HOST: '   ' }), /HOST must not be empty/);
  assert.throws(() => parseEnvironment({ NODE_ENV: 'staging' }), /NODE_ENV must be/);
});

test('LiveKit signing configuration is complete, bounded and secure in production', () => {
  const valid = {
    COLLABORATION_GRANT_SECRET: 'a-production-grant-secret-with-at-least-32-bytes',
    LIVEKIT_URL: 'wss://media.example.test',
    LIVEKIT_API_KEY: 'key',
    LIVEKIT_API_SECRET: 'secret',
    LIVEKIT_DEPLOYMENT_MODE: 'cloud',
    LIVEKIT_TOKEN_TTL_SECONDS: '300',
  };
  assert.equal(parseEnvironment(valid).livekit?.tokenTtlSeconds, 300);
  assert.throws(
    () => parseEnvironment({ ...valid, LIVEKIT_DEPLOYMENT_MODE: undefined }),
    /DEPLOYMENT_MODE/,
  );
  assert.throws(() => parseEnvironment({ LIVEKIT_URL: valid.LIVEKIT_URL }), /configured together/);
  assert.throws(
    () => parseEnvironment({ ...valid, LIVEKIT_TOKEN_TTL_SECONDS: '3600' }),
    /60 to 600/,
  );
  assert.throws(
    () =>
      parseEnvironment({ ...valid, LIVEKIT_URL: 'ws:\/\/localhost:7880', NODE_ENV: 'production' }),
    /must use WSS/,
  );
});

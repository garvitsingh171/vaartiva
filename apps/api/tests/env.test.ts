import assert from 'node:assert/strict';
import test from 'node:test';
import { parseEnvironment } from '../src/config/env.js';

test('environment defaults are suitable for local development', () => {
  assert.deepEqual(parseEnvironment({}), {
    assistantContextTimeoutMs: 1000,
    assistantBargeInEnabled: false,
    assistantContextBudget: { total: 24576, output: 8192, instructions: 1024, overhead: 512 },
    embeddingEnabled: false,
    port: 5000,
    host: '127.0.0.1',
    nodeEnv: 'development',
    notesCheckpointIntervalSeconds: 60,
    knowledge: {
      maxBytes: 10485760,
      uploadTtlSeconds: 300,
      downloadTtlSeconds: 60,
      targetChars: 2048,
      maxChars: 3072,
      overlapChars: 256,
    },
    workspaceFiles: { maxBytes: 10485760, quotaBytes: 104857600, uploadTtlSeconds: 1800 },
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
      assistantContextTimeoutMs: 1000,
      assistantBargeInEnabled: false,
      assistantContextBudget: { total: 24576, output: 8192, instructions: 1024, overhead: 512 },
      embeddingEnabled: false,
      port: 8080,
      host: '0.0.0.0',
      nodeEnv: 'production',
      notesCheckpointIntervalSeconds: 60,
      knowledge: {
        maxBytes: 10485760,
        uploadTtlSeconds: 300,
        downloadTtlSeconds: 60,
        targetChars: 2048,
        maxChars: 3072,
        overlapChars: 256,
      },
      workspaceFiles: { maxBytes: 10485760, quotaBytes: 104857600, uploadTtlSeconds: 1800 },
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

test('automatic barge-in is an explicit independently validated API switch', () => {
  assert.equal(
    parseEnvironment({ ASSISTANT_BARGE_IN_ENABLED: 'true' }).assistantBargeInEnabled,
    true,
  );
  for (const value of ['TRUE', '1', ''])
    assert.throws(
      () => parseEnvironment({ ASSISTANT_BARGE_IN_ENABLED: value }),
      /ASSISTANT_BARGE_IN_ENABLED/,
    );
});

test('empty hosts and unsupported environments are rejected', () => {
  assert.throws(() => parseEnvironment({ HOST: '   ' }), /HOST must not be empty/);
  assert.throws(() => parseEnvironment({ NODE_ENV: 'staging' }), /NODE_ENV must be/);
});

test('transcript ingress requires paired independent secrets and stays off by default', () => {
  const key = 'producer-key-at-least-32-bytes-long',
    secret = 'api-only-secret-at-least-32-bytes-long';
  for (const input of [
    { TRANSCRIPT_PRODUCER_KEY: key },
    { TRANSCRIPT_GRANT_SECRET: secret },
    { TRANSCRIPT_PRODUCER_KEY: key, TRANSCRIPT_GRANT_SECRET: key },
    { TRANSCRIPT_PRODUCER_KEY: 'weak', TRANSCRIPT_GRANT_SECRET: secret },
  ])
    assert.throws(() => parseEnvironment(input), /Transcript ingress/);
  assert.doesNotThrow(() =>
    parseEnvironment({ TRANSCRIPT_PRODUCER_KEY: key, TRANSCRIPT_GRANT_SECRET: secret }),
  );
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

test('notes checkpoint intervals and private control origins are bounded', () => {
  assert.equal(
    parseEnvironment({ NOTES_CHECKPOINT_INTERVAL_SECONDS: '120' }).notesCheckpointIntervalSeconds,
    120,
  );
  for (const value of ['0', '29', '3601', 'NaN', '30.5'])
    assert.throws(
      () => parseEnvironment({ NOTES_CHECKPOINT_INTERVAL_SECONDS: value }),
      /NOTES_CHECKPOINT_INTERVAL_SECONDS/,
    );
  assert.equal(
    parseEnvironment({ COLLABORATION_CONTROL_URL: 'http://127.0.0.1:1234' })
      .collaborationControlUrl,
    'http://127.0.0.1:1234',
  );
  for (const url of [
    'ws://localhost:1234',
    'http://user:password@localhost:1234',
    'http://localhost:1234/path',
  ])
    assert.throws(
      () => parseEnvironment({ COLLABORATION_CONTROL_URL: url }),
      /COLLABORATION_CONTROL_URL/,
    );
});

test('assistant tariffs require a complete provider-bound version and bounded integer rates', () => {
  assert.throws(() => parseEnvironment({ ASSISTANT_INPUT_MICRO_USD_PER_MILLION: '1' }));
  const values = {
    ASSISTANT_PRICE_PROVIDER_ID: 'synthetic-test',
    ASSISTANT_PRICE_VERSION: 'TEST-1',
    ASSISTANT_INPUT_MICRO_USD_PER_MILLION: '1000000',
    ASSISTANT_OUTPUT_MICRO_USD_PER_MILLION: '2000000',
  };
  assert.deepEqual(parseEnvironment(values).assistantPricing, {
    providerId: 'synthetic-test',
    version: 'TEST-1',
    input: 1000000,
    output: 2000000,
  });
  assert.throws(() =>
    parseEnvironment({ ...values, ASSISTANT_OUTPUT_MICRO_USD_PER_MILLION: '-1' }),
  );
});

test('LiveKit keeps browser and internal URLs separate and validates both', () => {
  const values = {
    LIVEKIT_URL: 'ws://localhost:7880',
    LIVEKIT_INTERNAL_URL: 'ws://livekit:7880',
    LIVEKIT_API_KEY: 'key',
    LIVEKIT_API_SECRET: 'secret',
    LIVEKIT_DEPLOYMENT_MODE: 'self_hosted',
  };
  assert.equal(parseEnvironment(values).livekit?.url, 'ws://localhost:7880');
  assert.equal(parseEnvironment(values).livekit?.internalUrl, 'ws://livekit:7880');
  for (const internal of [
    'http://livekit:7880',
    'ws://user:password@livekit:7880',
    'ws://livekit:7880/path',
  ])
    assert.throws(() => parseEnvironment({ ...values, LIVEKIT_INTERNAL_URL: internal }));
  assert.throws(
    () =>
      parseEnvironment({
        ...values,
        NODE_ENV: 'production',
        LIVEKIT_URL: 'wss://media.example.test',
        COLLABORATION_GRANT_SECRET: 'a-production-grant-secret-with-at-least-32-bytes',
      }),
    /WSS in production/,
  );
  assert.throws(
    () => parseEnvironment({ LIVEKIT_INTERNAL_URL: values.LIVEKIT_INTERNAL_URL }),
    /requires/,
  );
});

test('configuration diagnostics reject malformed flags and omit credentials', async () => {
  const { checkApiConfiguration } = await import('../src/config/startup.js');
  const secret = 'synthetic-sensitive-value';
  const { issues } = await checkApiConfiguration({
    DATABASE_URL: secret,
    WEB_APP_URL: secret,
    BETTER_AUTH_SECRET: secret,
    TRANSCRIPTION_MANAGED_ENABLED: 'true',
  });
  assert.ok(issues.includes('AUTH_DATABASE_URL'));
  assert.ok(issues.includes('DATABASE_URL'));
  assert.ok(issues.some((issue) => issue.includes('TRANSCRIPT_PRODUCER_KEY')));
  assert.ok(issues.some((issue) => issue.includes('SERVICE_AUTH_KEY_ID')));
  assert.ok(!JSON.stringify(issues).includes(secret));
  for (const name of [
    'CONNECTOR_REAL_ACTIONS_ENABLED',
    'TRANSCRIPTION_MANAGED_ENABLED',
    'AGENTS_ENABLED',
  ]) {
    assert.throws(() => parseEnvironment({ [name]: 'yes' }), new RegExp(name));
  }
});

test('isolated jobs enforce production provider settings without collaboration signing authority', async () => {
  const { parseMaintenanceEnvironment } = await import('../src/config/env.js');
  const values = { NODE_ENV: 'production' };
  assert.throws(() => parseEnvironment(values), /COLLABORATION_GRANT_SECRET/);
  const settings = parseMaintenanceEnvironment(values);
  assert.equal(settings.nodeEnv, 'production');
  assert.ok(!('collaborationGrantSecret' in settings));
  assert.throws(
    () =>
      parseMaintenanceEnvironment({
        ...values,
        OBJECT_STORAGE_PROVIDER: 'moto',
        OBJECT_STORAGE_ENDPOINT: 'http://localhost:5000',
      }),
    /Production/,
  );
  assert.throws(
    () => parseMaintenanceEnvironment({ ...values, LIVEKIT_URL: 'ws://localhost' }),
    /LIVEKIT/,
  );
});

test('production facilitation configuration requires the India assistant revision', () => {
  const env = {
    NODE_ENV: 'production',
    COLLABORATION_GRANT_SECRET: 'a-production-grant-secret-with-at-least-32-bytes',
    FACILITATION_ENABLED: 'true',
  };
  assert.throws(() => parseEnvironment(env), /FACILITATION_ENABLED/);
  for (const ASSISTANT_PROVIDER of ['disabled', 'mock']) {
    assert.throws(
      () =>
        parseEnvironment({
          ...env,
          ASSISTANT_PROVIDER,
          ASSISTANT_OPENAI_DEPLOYMENT_ID: '00000000-0000-4000-8000-000000000001',
        }),
      /FACILITATION_ENABLED/,
    );
  }
  assert.doesNotThrow(() =>
    parseEnvironment({
      ...env,
      ASSISTANT_PROVIDER: 'openai',
      ASSISTANT_OPENAI_DEPLOYMENT_ID: '00000000-0000-4000-8000-000000000001',
    }),
  );
});

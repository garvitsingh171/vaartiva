import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { jwtVerify } from 'jose';
import {
  signWorkerToken,
  workerConfig,
  checkWorkerConnectivity,
} from '../src/integrations/ai-worker/client.js';

test('API issues a unique short-lived worker credential', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'vaartiva-service-test-'));
  try {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    const path = join(dir, 'private.pem');
    await writeFile(path, privateKey.export({ type: 'pkcs8', format: 'pem' }));
    const config = {
      url: 'http://127.0.0.1:1',
      keyId: 'test',
      privateKeyFile: path,
      production: false,
    };
    const first = await jwtVerify(await signWorkerToken(config), publicKey, {
      algorithms: ['EdDSA'],
      issuer: 'vaartiva-api',
      audience: 'vaartiva-ai-worker',
    });
    const second = await jwtVerify(await signWorkerToken(config), publicKey, {
      algorithms: ['EdDSA'],
    });
    assert.equal(first.protectedHeader.typ, 'vaartiva-service+jwt');
    assert.equal(first.protectedHeader.kid, 'test');
    assert.equal(first.payload.sub, 'vaartiva-api');
    assert.equal(first.payload.purpose, 'service-auth');
    assert.deepEqual(first.payload.scope, ['internal:connectivity']);
    assert.equal(first.payload.exp! - first.payload.iat!, 60);
    assert.notEqual(first.payload.jti, second.payload.jti);
    await assert.rejects(checkWorkerConnectivity(config, 100), /failed or timed out/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('worker configuration rejects unsafe and missing destinations', () => {
  assert.throws(() => workerConfig({}));
  assert.throws(() =>
    workerConfig({
      NODE_ENV: 'production',
      AI_WORKER_INTERNAL_URL: 'http://example.org',
      SERVICE_AUTH_KEY_ID: 'test',
      SERVICE_AUTH_PRIVATE_KEY_FILE: '/tmp/key',
    }),
  );
});

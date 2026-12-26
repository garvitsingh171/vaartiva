import assert from 'node:assert/strict';
import test from 'node:test';
import { GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { parseEnvironment } from '../src/config/env.js';
import { createObjectStorageClient } from '../src/integrations/object-storage/client.js';

const moto = {
  OBJECT_STORAGE_PROVIDER: 'moto',
  OBJECT_STORAGE_ENDPOINT: 'http://127.0.0.1:9000',
  OBJECT_STORAGE_REGION: 'us-east-1',
  OBJECT_STORAGE_BUCKET: 'vaartiva-local',
  OBJECT_STORAGE_ACCESS_KEY_ID: 'test',
  OBJECT_STORAGE_SECRET_ACCESS_KEY: 'test',
};
const r2 = {
  ...moto,
  OBJECT_STORAGE_PROVIDER: 'r2',
  OBJECT_STORAGE_ENDPOINT: `https://${'a'.repeat(32)}.r2.cloudflarestorage.com`,
  OBJECT_STORAGE_REGION: 'auto',
  OBJECT_STORAGE_ACCESS_KEY_ID: 'r2-key-id',
  OBJECT_STORAGE_SECRET_ACCESS_KEY: 'r2-secret',
};

test('storage remains optional for API startup without configuration', () => {
  assert.equal(parseEnvironment({}).objectStorage, undefined);
  assert.throws(
    () => parseEnvironment({ OBJECT_STORAGE_BUCKET: 'partial' }),
    /OBJECT_STORAGE_PROVIDER/,
  );
});

test('Moto and R2 have explicit endpoint, region, credentials and addressing', async () => {
  for (const environment of [
    moto,
    {
      ...r2,
      NODE_ENV: 'production',
      COLLABORATION_GRANT_SECRET: 'a-production-grant-secret-with-at-least-32-bytes',
    },
  ]) {
    const config = parseEnvironment(environment).objectStorage;
    assert.ok(config);
    const client = createObjectStorageClient(config);
    try {
      assert.equal(await client.config.region(), config.region);
      assert.equal(client.config.forcePathStyle, true);
      const credentials = await client.config.credentials();
      assert.equal(credentials.accessKeyId, config.accessKeyId);
      assert.equal(credentials.secretAccessKey, config.secretAccessKey);
      const signedGet = new URL(
        await getSignedUrl(client, new GetObjectCommand({ Bucket: config.bucket, Key: 'test/a' }), {
          expiresIn: config.signedUrlTtlSeconds,
        }),
      );
      assert.equal(signedGet.origin, config.endpoint);
      assert.equal(signedGet.pathname, `/${config.bucket}/test/a`);
      assert.equal(signedGet.searchParams.get('X-Amz-Expires'), '300');
      const signedPut = new URL(
        await getSignedUrl(
          client,
          new PutObjectCommand({ Bucket: config.bucket, Key: 'test/a', ContentType: 'text/plain' }),
          { expiresIn: config.signedUrlTtlSeconds },
        ),
      );
      assert.equal(signedPut.origin, config.endpoint);
    } finally {
      client.destroy();
    }
  }
});

test('R2 jurisdiction endpoints are supported', () => {
  for (const suffix of ['eu', 'us', 'fedramp']) {
    const endpoint = `https://${'a'.repeat(32)}.${suffix}.r2.cloudflarestorage.com`;
    assert.equal(
      parseEnvironment({ ...r2, OBJECT_STORAGE_ENDPOINT: endpoint }).objectStorage?.endpoint,
      endpoint,
    );
  }
});

test('boolean and signed URL expiry settings are parsed as values', () => {
  const config = parseEnvironment({
    ...moto,
    OBJECT_STORAGE_FORCE_PATH_STYLE: 'false',
    OBJECT_STORAGE_SIGNED_URL_TTL_SECONDS: '60',
  }).objectStorage;
  assert.ok(config);
  assert.equal(config.forcePathStyle, false);
  assert.equal(config.signedUrlTtlSeconds, 60);
});

test('unsafe or invalid storage settings fail at startup', () => {
  const cases: Array<[NodeJS.ProcessEnv, RegExp]> = [
    [{ ...moto, OBJECT_STORAGE_PROVIDER: 'aws' }, /OBJECT_STORAGE_PROVIDER/],
    [{ ...moto, OBJECT_STORAGE_SECRET_ACCESS_KEY: '' }, /SECRET_ACCESS_KEY/],
    [{ ...moto, OBJECT_STORAGE_ENDPOINT: 'http://example.com' }, /MotoServer endpoint/],
    [{ ...moto, OBJECT_STORAGE_ENDPOINT: 'http://localhost:9000/path' }, /origin/],
    [{ ...moto, OBJECT_STORAGE_REGION: 'auto' }, /OBJECT_STORAGE_REGION/],
    [{ ...moto, OBJECT_STORAGE_FORCE_PATH_STYLE: 'yes' }, /FORCE_PATH_STYLE/],
    [{ ...moto, OBJECT_STORAGE_SIGNED_URL_TTL_SECONDS: '0' }, /SIGNED_URL_TTL/],
    [{ ...moto, OBJECT_STORAGE_SIGNED_URL_TTL_SECONDS: '901' }, /SIGNED_URL_TTL/],
    [
      {
        ...moto,
        NODE_ENV: 'production',
        COLLABORATION_GRANT_SECRET: 'a-production-grant-secret-with-at-least-32-bytes',
      },
      /cannot use MotoServer/,
    ],
    [{ ...r2, OBJECT_STORAGE_ENDPOINT: 'http://127.0.0.1:9000' }, /HTTPS/],
    [{ ...r2, OBJECT_STORAGE_ENDPOINT: 'https://r2.dev' }, /account S3 API hostname/],
    [{ ...r2, OBJECT_STORAGE_ACCESS_KEY_ID: 'test' }, /real bucket-scoped/],
  ];
  for (const [environment, message] of cases) {
    assert.throws(() => parseEnvironment(environment), message);
  }
});

test('Docker signing uses the public origin without rewriting signed URLs or changing data traffic', async () => {
  const { createObjectStorageSigningClient } = await import(
    '../src/integrations/object-storage/client.js'
  );
  const config = parseEnvironment({
    ...moto,
    OBJECT_STORAGE_ENDPOINT: 'http://moto:5000',
    OBJECT_STORAGE_PUBLIC_ENDPOINT: 'http://localhost:9000',
  }).objectStorage!;
  const client = createObjectStorageSigningClient(config);
  try {
    const signed = new URL(
      await getSignedUrl(
        client,
        new GetObjectCommand({ Bucket: config.bucket, Key: 'private/test' }),
        { expiresIn: 60 },
      ),
    );
    assert.equal(config.endpoint, 'http://moto:5000');
    assert.equal(signed.origin, 'http://localhost:9000');
    assert.equal(signed.searchParams.get('X-Amz-SignedHeaders'), 'host');
  } finally {
    client.destroy();
  }
  for (const publicEndpoint of [
    'http://evil.test:9000',
    'https://localhost:9000',
    'http://localhost:9000/path',
  ])
    assert.throws(() =>
      parseEnvironment({ ...moto, OBJECT_STORAGE_PUBLIC_ENDPOINT: publicEndpoint }),
    );
  assert.throws(
    () => parseEnvironment({ ...r2, OBJECT_STORAGE_PUBLIC_ENDPOINT: 'http://localhost:9000' }),
    /must equal/,
  );
});

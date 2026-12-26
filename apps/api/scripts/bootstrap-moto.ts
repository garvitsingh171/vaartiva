import {
  CreateBucketCommand,
  HeadBucketCommand,
  PutBucketCorsCommand,
  PutPublicAccessBlockCommand,
} from '@aws-sdk/client-s3';
import { parseEnvironment } from '../src/config/env.js';
import { createObjectStorageClient } from '../src/integrations/object-storage/client.js';

const config = parseEnvironment().objectStorage;
if (!config || config.provider !== 'moto') {
  throw new Error('Moto bucket bootstrap requires OBJECT_STORAGE_PROVIDER=moto.');
}

const client = createObjectStorageClient(config);
try {
  try {
    await client.send(new HeadBucketCommand({ Bucket: config.bucket }));
    console.info(`Moto bucket ${config.bucket} already exists.`);
  } catch (error) {
    const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
    if (status !== 404) throw error;
    await client.send(new CreateBucketCommand({ Bucket: config.bucket }));
    console.info(`Created Moto bucket ${config.bucket}.`);
  }
  await client.send(
    new PutPublicAccessBlockCommand({
      Bucket: config.bucket,
      PublicAccessBlockConfiguration: {
        BlockPublicAcls: true,
        IgnorePublicAcls: true,
        BlockPublicPolicy: true,
        RestrictPublicBuckets: true,
      },
    }),
  );
  const origin = new URL(process.env.WEB_APP_URL ?? 'http://localhost:3000');
  if (
    !['http:', 'https:'].includes(origin.protocol) ||
    origin.username ||
    origin.password ||
    origin.pathname !== '/' ||
    origin.search ||
    origin.hash
  )
    throw new Error('Moto bootstrap requires a valid WEB_APP_URL origin.');
  await client.send(
    new PutBucketCorsCommand({
      Bucket: config.bucket,
      CORSConfiguration: {
        CORSRules: [
          {
            AllowedOrigins: [origin.origin],
            AllowedMethods: ['GET', 'PUT', 'HEAD'],
            AllowedHeaders: [
              'content-type',
              'content-length',
              'x-amz-meta-sha256',
              'x-amz-checksum-sha256',
              'x-amz-sdk-checksum-algorithm',
            ],
            ExposeHeaders: ['ETag'],
            MaxAgeSeconds: 300,
          },
        ],
      },
    }),
  );
} finally {
  client.destroy();
}

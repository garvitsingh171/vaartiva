import { CreateBucketCommand, HeadBucketCommand } from '@aws-sdk/client-s3';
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
} finally {
  client.destroy();
}

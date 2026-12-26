import { S3Client } from '@aws-sdk/client-s3';
import { NodeHttpHandler } from '@smithy/node-http-handler';
import { parseEnvironment } from '../../config/env.js';
import type { ObjectStorageConfig } from '../../config/object-storage.js';

export function createObjectStorageClient(config: ObjectStorageConfig): S3Client {
  return new S3Client({
    endpoint: config.endpoint,
    region: config.region,
    forcePathStyle: config.forcePathStyle,
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
    maxAttempts: 3,
    requestHandler: new NodeHttpHandler({ connectionTimeout: 3_000, requestTimeout: 15_000 }),
    // R2 does not accept the SDK's optional full-object CRC32 on PutObject.
    // Required checksums and explicit Content-MD5 remain available.
    requestChecksumCalculation: 'WHEN_REQUIRED',
  });
}

/** Signing never sends a request; preserve the browser-visible host in SigV4. */
export function createObjectStorageSigningClient(config: ObjectStorageConfig): S3Client {
  return createObjectStorageClient({
    ...config,
    endpoint: config.publicEndpoint ?? config.endpoint,
  });
}

let processClient: S3Client | undefined;
let signingClient: S3Client | undefined;

export function getObjectStorageSigningClient(): S3Client {
  if (!signingClient) {
    const config = parseEnvironment().objectStorage;
    if (!config) throw new Error('Object storage is not configured.');
    signingClient = createObjectStorageSigningClient(config);
  }
  return signingClient;
}

export function getObjectStorageClient(): S3Client {
  if (!processClient) {
    const config = parseEnvironment().objectStorage;
    if (!config)
      throw new Error('OBJECT_STORAGE_PROVIDER must be configured before using object storage.');
    processClient = createObjectStorageClient(config);
  }
  return processClient;
}

export function disconnectObjectStorage(): void {
  processClient?.destroy();
  signingClient?.destroy();
  signingClient = undefined;
  processClient = undefined;
}

import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { ObjectStorageConfig } from '../src/config/object-storage.js';
import { createObjectStorageClient } from '../src/integrations/object-storage/client.js';

export async function verifyStorage(config: ObjectStorageConfig): Promise<void> {
  const client = createObjectStorageClient(config);
  const key = `smoke/${randomUUID()}.txt`;
  const signedKey = `smoke/${randomUUID()}-signed.txt`;
  const body = Buffer.from('vaartiva-storage-smoke');
  const contentMD5 = createHash('md5').update(body).digest('base64');
  try {
    await client.send(new HeadBucketCommand({ Bucket: config.bucket }));
    await client.send(
      new PutObjectCommand({
        Bucket: config.bucket,
        Key: key,
        Body: body,
        ContentType: 'text/plain',
        ContentMD5: contentMD5,
      }),
    );
    const head = await client.send(new HeadObjectCommand({ Bucket: config.bucket, Key: key }));
    assert.equal(head.ContentLength, body.length);
    assert.equal(head.ContentType, 'text/plain');
    const downloaded = await client.send(new GetObjectCommand({ Bucket: config.bucket, Key: key }));
    assert.ok(downloaded.Body);
    assert.deepEqual(Buffer.from(await downloaded.Body.transformToByteArray()), body);

    const uploadUrl = await getSignedUrl(
      client,
      new PutObjectCommand({ Bucket: config.bucket, Key: signedKey, ContentType: 'text/plain' }),
      { expiresIn: config.signedUrlTtlSeconds },
    );
    const upload = await fetch(uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Type': 'text/plain' },
      body,
    });
    assert.equal(upload.status, 200, `Presigned PUT returned ${upload.status}`);
    const signedHead = await client.send(
      new HeadObjectCommand({ Bucket: config.bucket, Key: signedKey }),
    );
    assert.equal(signedHead.ContentLength, body.length);

    const downloadUrl = await getSignedUrl(
      client,
      new GetObjectCommand({ Bucket: config.bucket, Key: signedKey }),
      { expiresIn: config.signedUrlTtlSeconds },
    );
    const signedDownload = await fetch(downloadUrl);
    assert.equal(signedDownload.status, 200, `Presigned GET returned ${signedDownload.status}`);
    assert.deepEqual(Buffer.from(await signedDownload.arrayBuffer()), body);

    await client.send(new DeleteObjectCommand({ Bucket: config.bucket, Key: key }));
    await assert.rejects(
      client.send(new HeadObjectCommand({ Bucket: config.bucket, Key: key })),
      (error: unknown) => {
        const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata
          ?.httpStatusCode;
        return status === 404;
      },
    );
  } finally {
    const cleanup = await Promise.allSettled(
      [key, signedKey].map((item) =>
        client.send(new DeleteObjectCommand({ Bucket: config.bucket, Key: item })),
      ),
    );
    client.destroy();
    const cleanupErrors = cleanup.flatMap((result) =>
      result.status === 'rejected' ? [result.reason as unknown] : [],
    );
    if (cleanupErrors.length > 0) {
      throw new AggregateError(cleanupErrors, 'Temporary storage object cleanup failed.');
    }
  }
}

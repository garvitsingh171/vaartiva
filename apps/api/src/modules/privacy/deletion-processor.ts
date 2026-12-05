import { randomUUID } from 'node:crypto';
import { DeleteObjectCommand, HeadObjectCommand } from '@aws-sdk/client-s3';
import type { S3Client } from '@aws-sdk/client-s3';
import pg from 'pg';

interface DeletionJob {
  id: string;
  lease_token: string;
}
interface Cleanup {
  avatar: string | null;
  exports: { id: string; keys: string[] }[];
}

function isMissing(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const value = error as { name?: string; $metadata?: { httpStatusCode?: number } };
  return (
    value.name === 'NotFound' ||
    value.name === 'NoSuchKey' ||
    value.$metadata?.httpStatusCode === 404
  );
}

async function deleteAndVerify(storage: S3Client, bucket: string, key: string): Promise<void> {
  await storage.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
  try {
    await storage.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
  } catch (error) {
    if (isMissing(error)) return;
    throw error;
  }
  throw new Error('Object still exists after deletion.');
}

export async function processOneDeletion(
  database: pg.Pool,
  storage: S3Client,
  bucket: string,
): Promise<'processed' | 'idle'> {
  const claimed = await database.query<DeletionJob>(
    'SELECT * FROM vaartiva_claim_account_deletion()',
  );
  const job = claimed.rows[0];
  if (!job?.id) return 'idle';
  try {
    const result = await database.query<{ snapshot: Cleanup }>(
      'SELECT vaartiva_deletion_cleanup($1::uuid,$2::uuid) AS snapshot',
      [job.id, job.lease_token],
    );
    const snapshot = result.rows[0]?.snapshot;
    if (!snapshot || !Array.isArray(snapshot.exports))
      throw new Error('Cleanup inventory unavailable.');
    const prepared = await database.query<{ done: boolean }>(
      'SELECT vaartiva_prepare_account_deletion($1::uuid,$2::uuid) AS done',
      [job.id, job.lease_token],
    );
    if (!prepared.rows[0]?.done) throw new Error('Deletion lease unavailable.');
    const keys = [snapshot.avatar, ...snapshot.exports.flatMap((item) => item.keys)].filter(
      (key): key is string => typeof key === 'string',
    );
    for (const key of new Set(keys)) await deleteAndVerify(storage, bucket, key);
    const finished = await database.query<{ done: boolean }>(
      'SELECT vaartiva_finish_account_deletion($1::uuid,$2::uuid,$3::uuid) AS done',
      [job.id, job.lease_token, randomUUID()],
    );
    if (!finished.rows[0]?.done) throw new Error('Deletion finalization unavailable.');
  } catch {
    await database.query(
      'SELECT vaartiva_fail_account_deletion($1::uuid,$2::uuid,$3::text,$4::uuid)',
      [job.id, job.lease_token, 'CLEANUP_INCOMPLETE', randomUUID()],
    );
    console.error(
      JSON.stringify({
        event: 'privacy.deletion.partial',
        requestId: job.id,
        code: 'CLEANUP_INCOMPLETE',
      }),
    );
  }
  return 'processed';
}

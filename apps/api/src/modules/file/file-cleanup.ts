import type pg from 'pg';
import type { S3Client } from '@aws-sdk/client-s3';
import { deleteFileObject } from './file.storage.js';
export async function processOneFileCleanup(
  database: pg.Pool,
  client: S3Client,
  bucket: string,
): Promise<'processed' | 'idle'> {
  const claim = await database.query<{ id: string; object_key: string; lease_token: string }>(
    'SELECT * FROM vaartiva_claim_workspace_file_cleanup(NULL::uuid)',
  );
  const job = claim.rows[0];
  if (!job) return 'idle';
  let success = false;
  try {
    await deleteFileObject({ client, bucket }, job.object_key);
    success = true;
  } catch {
    console.warn(JSON.stringify({ event: 'file.cleanup.retry', fileId: job.id }));
  }
  const finished = await database.query<{ done: boolean }>(
    'SELECT vaartiva_finish_workspace_file_cleanup($1::uuid,$2::uuid,$3::boolean) AS done',
    [job.id, job.lease_token, success],
  );
  if (!finished.rows[0]?.done) throw new Error('Workspace file cleanup lease expired.');
  return 'processed';
}

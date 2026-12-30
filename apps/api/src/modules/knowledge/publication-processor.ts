import type pg from 'pg';
import { parseMaintenanceEnvironment } from '../../config/env.js';
import { writeFileObject, verifyObjectIntegrity, type FileStorage } from '../file/file.storage.js';
import type { PipelineConfig } from '@vaartiva/contracts/knowledge';
export interface PublicationSnapshot {
  id: string;
  leaseToken: string;
  text: string;
  versionId: string;
  objectKey: string;
  sha256: string;
  sizeBytes: number;
  config: PipelineConfig;
  configHash: string;
}
export async function processOnePublication(
  database: pg.Pool,
  storage: FileStorage,
): Promise<'idle' | 'processed'> {
  const result = await database.query<{ job: PublicationSnapshot | { blocked: true } | null }>(
    'SELECT vaartiva_claim_publication($1::bigint) AS job',
    [parseMaintenanceEnvironment().workspaceFiles.quotaBytes],
  );
  const job = result.rows[0]?.job;
  if (!job) return 'idle';
  if ('blocked' in job) return 'processed';
  try {
    await writeFileObject(
      storage,
      { ...job, contentType: 'text/plain' },
      Buffer.from(job.text, 'utf8'),
      1000000,
      verifyObjectIntegrity,
    );
    const { config, configHash } = job;
    await database.query(
      'SELECT vaartiva_complete_publication_snapshot($1::uuid,$2::uuid,$3::jsonb,$4::text)',
      [job.id, job.leaseToken, JSON.stringify(config), configHash],
    );
  } catch {
    await database.query('SELECT vaartiva_fail_publication_snapshot($1::uuid,$2::uuid)', [
      job.id,
      job.leaseToken,
    ]);
    console.warn(
      JSON.stringify({ event: 'knowledge.publication.snapshot_failed', publicationId: job.id }),
    );
  }
  return 'processed';
}

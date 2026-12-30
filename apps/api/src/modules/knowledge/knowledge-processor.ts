import type pg from 'pg';
import type { PipelineConfig } from '@vaartiva/contracts/knowledge';
import { signWorkerToken, type WorkerConfig } from '../../integrations/ai-worker/client.js';
import {
  readVerifiedObject,
  deleteFileObject,
  verifyObjectIntegrity,
  type FileStorage,
} from '../file/file.storage.js';
import { digest, validateIngestionResult } from './knowledge-validation.js';

interface IngestionJob {
  id: string;
  version_id: string;
  lease_token: string;
  object_key: string;
  size_bytes: number;
  sha256: string;
  content_type: string;
  config: PipelineConfig;
  config_hash: string;
}
export class KnowledgeProcessingError extends Error {
  constructor(
    readonly code: string,
    readonly terminal = false,
    readonly malicious = false,
  ) {
    super(code);
  }
}
const terminalCodes = new Set([
  'MALWARE',
  'UNSUPPORTED_FORMAT',
  'INVALID_FORMAT',
  'ENCRYPTED_FILE',
  'EXTRACTION_LIMIT',
  'EMPTY_DOCUMENT',
]);
const retryCodes = new Set([
  'SCANNER_UNAVAILABLE',
  'SCANNER_TIMEOUT',
  'SCANNER_INDETERMINATE',
  'EXTRACTION_TIMEOUT',
  'WORKER_FAILURE',
]);
export async function invokeKnowledgeWorker(
  config: WorkerConfig,
  job: IngestionJob,
  bytes: Buffer,
): Promise<unknown> {
  const body = JSON.stringify({
    versionId: job.version_id,
    sha256: job.sha256,
    contentType: job.content_type,
    content: bytes.toString('base64'),
    config: job.config,
  });
  const token = await signWorkerToken(config, digest(body));
  const response = await fetch(`${config.url}/internal/knowledge/process`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body,
    redirect: 'error',
    signal: AbortSignal.timeout(100000),
  });
  if (!response.body) throw new KnowledgeProcessingError('WORKER_FAILURE');
  const pieces: Uint8Array[] = [];
  let size = 0;
  for await (const part of response.body) {
    size += part.byteLength;
    if (size > 16000000) {
      await response.body.cancel().catch(() => undefined);
      throw new KnowledgeProcessingError('INVALID_RESULT');
    }
    pieces.push(part);
  }
  const value: unknown = JSON.parse(Buffer.concat(pieces).toString('utf8'));
  if (!response.ok) {
    const detail =
      typeof value === 'object' &&
      value !== null &&
      'detail' in value &&
      typeof value.detail === 'string'
        ? value.detail
        : 'WORKER_FAILURE';
    const code = terminalCodes.has(detail) || retryCodes.has(detail) ? detail : 'WORKER_FAILURE';
    throw new KnowledgeProcessingError(code, terminalCodes.has(code), code === 'MALWARE');
  }
  return value;
}
/** API-owned durable dispatcher; the Python worker has no database/storage credential. */
export async function processOneKnowledgeIngestion(
  database: pg.Pool,
  storage: FileStorage,
  processBytes: (job: IngestionJob, bytes: Buffer) => Promise<unknown>,
): Promise<'processed' | 'idle'> {
  const claimed = await database.query<IngestionJob>(
    'SELECT * FROM vaartiva_claim_knowledge_ingestion()',
  );
  const job = claimed.rows[0];
  if (!job) return 'idle';
  const started = Date.now();
  try {
    const eligible = async () => {
      const check = await database.query<{ allowed: boolean }>(
        'SELECT vaartiva_transcript_job_permitted($1::uuid,$2::uuid) AND vaartiva_import_job_permitted($1::uuid,$2::uuid) AS allowed',
        [job.id, job.lease_token],
      );
      return check.rows[0]?.allowed === true;
    };
    if (!(await eligible())) return 'processed';
    const bytes = await readVerifiedObject(
      storage,
      {
        objectKey: job.object_key,
        sizeBytes: job.size_bytes,
        sha256: job.sha256,
        contentType: job.content_type,
      },
      20971520,
      verifyObjectIntegrity,
    );
    if (!(await eligible())) return 'processed';
    const result = validateIngestionResult(await processBytes(job, bytes), {
      versionId: job.version_id,
      sha256: job.sha256,
      contentType: job.content_type,
      config: job.config,
    });
    if (!(await eligible())) return 'processed';
    const hash = digest(JSON.stringify(result));
    const finished = await database.query<{ done: boolean }>(
      'SELECT vaartiva_publish_knowledge($1::uuid,$2::uuid,$3::jsonb,$4::jsonb,$5::text) AS done',
      [job.id, job.lease_token, JSON.stringify(result.blocks), JSON.stringify(result.chunks), hash],
    );
    console.info(
      JSON.stringify({
        event: 'knowledge.ingestion.finished',
        jobId: job.id,
        versionId: job.version_id,
        published: finished.rows[0]?.done === true,
        durationMs: Date.now() - started,
        chunkCount: result.chunks.length,
      }),
    );
  } catch (error) {
    const failure =
      error instanceof KnowledgeProcessingError
        ? error
        : new KnowledgeProcessingError(
            error instanceof Error && error.message === 'INVALID_RESULT'
              ? 'INVALID_RESULT'
              : 'WORKER_FAILURE',
          );
    // A failed publication transaction rolls back all chunks; retry uses the same run.
    await database.query(
      'SELECT vaartiva_fail_knowledge_ingestion($1::uuid,$2::uuid,$3::text,$4::boolean,$5::boolean)',
      [job.id, job.lease_token, failure.code, failure.terminal, failure.malicious],
    );
    console.warn(
      JSON.stringify({
        event: failure.terminal ? 'knowledge.ingestion.rejected' : 'knowledge.ingestion.failed',
        jobId: job.id,
        versionId: job.version_id,
        code: failure.code,
        durationMs: Date.now() - started,
      }),
    );
  }
  return 'processed';
}
export async function processOneKnowledgeCleanup(
  database: pg.Pool,
  storage: FileStorage,
): Promise<'processed' | 'idle'> {
  const claim = await database.query<{
    id: string;
    lease_token: string;
    staging_key: string;
    object_key: string;
    remove_original: boolean;
  }>('SELECT * FROM vaartiva_claim_knowledge_cleanup()');
  const job = claim.rows[0];
  if (!job) return 'idle';
  let success = false;
  try {
    await deleteFileObject(storage, job.staging_key);
    if (job.remove_original) await deleteFileObject(storage, job.object_key);
    success = true;
  } catch {
    console.warn(JSON.stringify({ event: 'knowledge.cleanup.retry', versionId: job.id }));
  }
  const result = await database.query<{ done: boolean }>(
    'SELECT vaartiva_finish_knowledge_cleanup($1::uuid,$2::uuid,$3::boolean,$4::boolean) AS done',
    [job.id, job.lease_token, job.remove_original, success],
  );
  if (!result.rows[0]?.done) throw new Error('Knowledge cleanup lease expired.');
  return 'processed';
}

import type pg from 'pg';
import { signWorkerToken, type WorkerConfig } from '../../integrations/ai-worker/client.js';
import { digest } from './knowledge-validation.js';

export const embeddingConfiguration = 'openai-small-1536-v1';
export const embeddingDimensions = 1536;
export interface EmbeddingAuthorization {
  policyVersion: string;
  projectId?: string | null;
  approvalExpiresAt?: string | null;
}

export interface EmbeddingJob extends EmbeddingAuthorization {
  id: string;
  runId: string;
  configuration: string;
  leaseToken: string;
  requestId: string;
  chunks: { index: number; text: string; contentHash: string }[];
}
export interface EmbeddingInput extends EmbeddingAuthorization {
  requestId: string;
  purpose: 'DOCUMENT' | 'QUERY';
  texts: string[];
}
export class EmbeddingFailure extends Error {
  constructor(
    readonly code: string,
    readonly retryable = false,
  ) {
    super(code);
  }
}
export function validateVectors(value: unknown, count: number): number[][] {
  if (!Array.isArray(value) || value.length !== count) throw new EmbeddingFailure('INVALID_RESULT');
  return value.map((vector: unknown) => {
    if (
      !Array.isArray(vector) ||
      vector.length !== embeddingDimensions ||
      !vector.every((v: unknown) => typeof v === 'number' && Number.isFinite(v)) ||
      !vector.some((v: number) => v !== 0)
    )
      throw new EmbeddingFailure('INVALID_RESULT');
    return vector as number[];
  });
}
const retryableCodes = new Set([
  'PROVIDER_TIMEOUT',
  'PROVIDER_UNAVAILABLE',
  'RATE_LIMITED',
  'WORKER_CAPACITY',
]);
const permanentCodes = new Set([
  'INVALID_CREDENTIALS',
  'INVALID_CONFIGURATION',
  'INPUT_LIMIT',
  'INVALID_INPUT',
  'INVALID_RESULT',
  'PROCESSING_DISABLED',
  'PROCESSING_NOT_APPROVED',
  'PROVIDER_REJECTED',
]);
export async function invokeEmbeddingWorker(
  config: WorkerConfig,
  input: EmbeddingInput,
): Promise<{ vectors: number[][]; inputTokens: number }> {
  const body = JSON.stringify({ ...input, configuration: embeddingConfiguration });
  let token: string;
  try {
    token = await signWorkerToken(config, digest(body), 'knowledge:embed');
  } catch {
    throw new EmbeddingFailure('INVALID_CONFIGURATION');
  }
  let response: Response;
  try {
    response = await fetch(`${config.url}/internal/knowledge/embed`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(40000),
    });
  } catch {
    throw new EmbeddingFailure('PROVIDER_TIMEOUT', true);
  }
  if (!response.body) throw new EmbeddingFailure('INVALID_RESULT');
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of response.body) {
    size += part.byteLength;
    if (size > 2000000) throw new EmbeddingFailure('INVALID_RESULT');
    parts.push(part);
  }
  let result: unknown;
  try {
    result = JSON.parse(Buffer.concat(parts).toString('utf8'));
  } catch {
    throw new EmbeddingFailure('INVALID_RESULT');
  }
  if (!result || typeof result !== 'object') throw new EmbeddingFailure('INVALID_RESULT');
  if (!response.ok) {
    const detail =
      'detail' in result && typeof result.detail === 'string' ? result.detail : 'WORKER_FAILURE';
    const safe =
      retryableCodes.has(detail) || permanentCodes.has(detail) ? detail : 'PROVIDER_UNAVAILABLE';
    throw new EmbeddingFailure(safe, retryableCodes.has(safe));
  }
  if (
    !('requestId' in result) ||
    result.requestId !== input.requestId ||
    !('configuration' in result) ||
    result.configuration !== embeddingConfiguration ||
    !('provider' in result) ||
    result.provider !== 'openai' ||
    !('model' in result) ||
    result.model !== 'text-embedding-3-small' ||
    !('dimensions' in result) ||
    result.dimensions !== embeddingDimensions ||
    !('inputTokens' in result) ||
    typeof result.inputTokens !== 'number' ||
    !Number.isInteger(result.inputTokens) ||
    result.inputTokens < 1 ||
    result.inputTokens > input.texts.reduce((sum, text) => sum + Buffer.byteLength(text), 0) ||
    !('vectors' in result)
  )
    throw new EmbeddingFailure('INVALID_RESULT');
  return {
    vectors: validateVectors(result.vectors, input.texts.length),
    inputTokens: result.inputTokens,
  };
}
/** Claims/reserves one bounded batch. The worker never receives database credentials. */
export async function processOneEmbedding(
  database: pg.Pool,
  invoke: (input: EmbeddingInput) => Promise<{ vectors: number[][]; inputTokens: number }>,
): Promise<'idle' | 'processed'> {
  const claimed = await database.query<{ job: EmbeddingJob | { blocked: true } | null }>(
    'SELECT vaartiva_claim_embedding() AS job',
  );
  const job = claimed.rows[0]?.job;
  if (!job) return 'idle';
  if ('blocked' in job) return 'processed';
  try {
    const eligibility = await database.query<{ allowed: boolean }>(
      'SELECT vaartiva_embedding_request_eligible($1::uuid,$2::uuid) AS allowed',
      [job.requestId, job.leaseToken],
    );
    if (!eligibility.rows[0]?.allowed) throw new EmbeddingFailure('PROCESSING_NOT_APPROVED');
    const result = await invoke({
      requestId: job.requestId,
      policyVersion: job.policyVersion,
      projectId: job.projectId ?? undefined,
      approvalExpiresAt: job.approvalExpiresAt ?? undefined,
      purpose: 'DOCUMENT',
      texts: job.chunks.map((c) => c.text),
    });
    const vectors = validateVectors(result.vectors, job.chunks.length);
    const output = job.chunks.map((chunk, index) => ({
      index: chunk.index,
      contentHash: chunk.contentHash,
      vector: vectors[index],
    }));
    await database.query(
      'SELECT vaartiva_finish_embedding($1::uuid,$2::uuid,$3::jsonb,$4::integer,NULL,false)',
      [job.requestId, job.leaseToken, JSON.stringify(output), result.inputTokens],
    );
  } catch (error) {
    const failure =
      error instanceof EmbeddingFailure ? error : new EmbeddingFailure('WORKER_FAILURE', true);
    await database.query(
      'SELECT vaartiva_finish_embedding($1::uuid,$2::uuid,NULL,NULL,$3::text,$4::boolean)',
      [job.requestId, job.leaseToken, failure.code, failure.retryable],
    );
    console.warn(
      JSON.stringify({
        event: 'knowledge.embedding.failed',
        jobId: job.id,
        requestId: job.requestId,
        code: failure.code,
      }),
    );
  }
  return 'processed';
}

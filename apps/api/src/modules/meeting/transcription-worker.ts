import { createHash } from 'node:crypto';
import { AccessToken } from 'livekit-server-sdk';
import type { components, operations } from '@vaartiva/contracts/internal/ai-worker';
import type { PrismaClient } from '../../database/client.js';
import { parseEnvironment } from '../../config/env.js';
import { AppError } from '../../middleware/app-error.js';
import { currentRequestId } from '../../middleware/request-context.js';
import { workerConfig, signWorkerToken } from '../../integrations/ai-worker/client.js';
import { transcriptProducerConfigured } from '../knowledge/transcript-ingestion.js';
import { captureContext, issueCaptureGrant, type CaptureGrant } from './transcription-grant.js';

type WorkerTranscriptionCapabilities = components['schemas']['TranscriptionCapabilities'];
export async function transcriptionCapabilities(capture?: {
  sessionId: string;
  revision: number;
}): Promise<
  Pick<WorkerTranscriptionCapabilities, 'available' | 'providerId'> &
    Partial<WorkerTranscriptionCapabilities>
> {
  if (
    !transcriptProducerConfigured() ||
    !process.env.AI_WORKER_INTERNAL_URL ||
    !process.env.SERVICE_AUTH_KEY_ID ||
    !process.env.SERVICE_AUTH_PRIVATE_KEY_FILE
  )
    return { available: false, providerId: null };
  try {
    const config = workerConfig(),
      token = await signWorkerToken(config, undefined, 'transcription:manage', capture);
    const response = await fetch(`${config.url}/internal/transcription/capabilities`, {
      headers: { authorization: `Bearer ${token}` },
      redirect: 'error',
      signal: AbortSignal.timeout(1500),
    });
    if (!response.ok || Number(response.headers.get('content-length') ?? 0) > 1024)
      return { available: false, providerId: null };
    const raw = await response.text();
    if (raw.length > 1024) return { available: false, providerId: null };
    const result: unknown = JSON.parse(raw);
    if (
      typeof result !== 'object' ||
      !result ||
      !('available' in result) ||
      typeof result.available !== 'boolean' ||
      !('providerId' in result) ||
      (result.providerId !== null &&
        (typeof result.providerId !== 'string' ||
          !/^[a-z][a-z0-9._-]{0,99}$/.test(result.providerId)))
    )
      return { available: false, providerId: null };
    const activities = [
      'CONNECTING',
      'WAITING_FOR_AUDIO',
      'RECONNECTING',
      'PROVIDER_BILLING',
      'PROVIDER_AUTHORIZATION',
      'PROVIDER_RATE_LIMIT',
      'PROVIDER_FAILURE',
      'USAGE_LIMIT',
      'CAPACITY_LIMIT',
      'RETRY_REQUIRED',
      'UNCONFIRMED',
    ] as const satisfies readonly NonNullable<WorkerTranscriptionCapabilities['captureActivity']>[];
    const captureActivity =
      capture && 'captureActivity' in result
        ? activities.find((state) => state === result.captureActivity)
        : undefined;
    const productionBlocked =
      process.env.NODE_ENV === 'production' &&
      result.providerId === 'deepgram' &&
      process.env.TRANSCRIPTION_MANAGED_ENABLED !== 'true';
    return {
      ...(captureActivity ? { captureActivity } : {}),
      available: result.available && !productionBlocked,
      providerId: result.providerId,
      configured: 'configured' in result && result.configured === true,
      runtimeEnabled:
        !productionBlocked && 'runtimeEnabled' in result && result.runtimeEnabled === true,
      managedRuntimeEnabled:
        'managedRuntimeEnabled' in result && result.managedRuntimeEnabled === true,
      regionalValidation: 'regionalValidation' in result && result.regionalValidation === true,
      modelImprovementOptOut:
        'modelImprovementOptOut' in result && result.modelImprovementOptOut === true,
    };
  } catch {
    console.warn(
      JSON.stringify({
        event: 'transcription.worker.capability_failed',
        requestId: currentRequestId(),
      }),
    );
    return { available: false, providerId: null };
  }
}
export async function startTranscriptionWorker(db: PrismaClient, grant: CaptureGrant) {
  const config = workerConfig(),
    livekit = parseEnvironment().livekit;
  if (!livekit) throw new AppError(503, 'MEDIA_UNAVAILABLE', 'Media service unavailable.');
  const context = await captureContext(db, grant),
    capture = await issueCaptureGrant(db, grant);
  const media = new AccessToken(livekit.apiKey, livekit.apiSecret, {
    identity: `transcription_${grant.sessionId}`,
    name: 'Transcription',
    ttl: 90,
  });
  media.addGrant({
    roomJoin: true,
    room: context.roomName,
    canSubscribe: true,
    canPublish: false,
    canPublishData: false,
    canUpdateOwnMetadata: false,
    hidden: false,
    recorder: true,
  });
  const job: operations['start_internal_transcription_start_post']['requestBody']['content']['application/json'] =
    {
      sessionId: grant.sessionId,
      requestRevision: grant.revision,
      captureGrant: capture.token,
      mediaUrl: livekit.internalUrl ?? livekit.url,
      mediaToken: await media.toJwt(),
    };
  const body = JSON.stringify(job);
  const token = await signWorkerToken(
    config,
    createHash('sha256').update(body).digest('hex'),
    'transcription:manage',
  );
  try {
    const response = await fetch(`${config.url}/internal/transcription/start`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) throw Error('Worker refused start');
  } catch {
    throw new AppError(
      503,
      'TRANSCRIPTION_UNAVAILABLE',
      'Transcription could not start. The saved request requires retry.',
    );
  }
}

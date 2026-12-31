import { createHash } from 'node:crypto';
import { AccessToken } from 'livekit-server-sdk';
import { SignJWT, jwtVerify } from 'jose';
import type { components } from '@vaartiva/contracts/internal/ai-worker';
import type { PrismaClient } from '../../database/client.js';
import { parseEnvironment } from '../../config/env.js';
import { AppError } from '../../middleware/app-error.js';
import { workerConfig, signWorkerToken } from '../../integrations/ai-worker/client.js';
import { transcriptGrantKey } from '../knowledge/transcript-ingestion.js';
import { id } from './agenda.routes.js';
import { aiState, withAssistant, type AiAuthority } from './assistant.service.js';

type WorkerAssistantCapabilities = components['schemas']['AssistantCapabilities'];
type OpenAiApproval = {
  projectId: string;
  model: string;
  maxInputBytes: number;
  maxOutputTokens: number;
  speechModel: string | null;
  proactive: boolean | null;
};

export function configuredOpenAiDeployment() {
  const deployment = process.env.ASSISTANT_OPENAI_DEPLOYMENT_ID;
  return deployment &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(deployment)
    ? deployment.toLowerCase()
    : null;
}

export async function openAiApproval(
  db: PrismaClient,
  scope: Pick<AiAuthority, 'principal' | 'meetingId' | 'sessionId'>,
  deployment: string | null = configuredOpenAiDeployment(),
) {
  if (!deployment || deployment !== configuredOpenAiDeployment()) return null;
  const result = await withAssistant(
    db,
    scope.principal,
    scope.meetingId,
    (tx) =>
      tx.$queryRaw<
        { approval: OpenAiApproval | null }[]
      >`SELECT vaartiva_openai_approval(${scope.sessionId}::uuid,${deployment}::uuid) AS approval`,
  );
  return result[0]?.approval ?? null;
}

export async function assistantCapability(): Promise<
  Pick<WorkerAssistantCapabilities, 'available' | 'providerId'> &
    Partial<WorkerAssistantCapabilities>
> {
  try {
    const c = workerConfig(),
      token = await signWorkerToken(c, undefined, 'assistant:manage');
    const r = await fetch(`${c.url}/internal/assistant/capabilities`, {
      headers: { authorization: `Bearer ${token}` },
      redirect: 'error',
      signal: AbortSignal.timeout(1500),
    });
    if (!r.ok || Number(r.headers.get('content-length') ?? 0) > 1024)
      return { available: false, providerId: null };
    const raw = await r.text();
    if (raw.length > 1024) return { available: false, providerId: null };
    const value: unknown = JSON.parse(raw);
    if (
      !value ||
      typeof value !== 'object' ||
      !('available' in value) ||
      typeof value.available !== 'boolean' ||
      !('providerId' in value) ||
      (value.providerId !== null &&
        (typeof value.providerId !== 'string' ||
          !/^[a-z][a-z0-9._-]{0,99}$/.test(value.providerId)))
    )
      return { available: false, providerId: null };
    const localSyntheticAuthorized =
      'localSyntheticAuthorized' in value && value.localSyntheticAuthorized === true;
    const available = value.available;
    return {
      available,
      providerId: value.providerId,
      deploymentId:
        'deploymentId' in value && typeof value.deploymentId === 'string'
          ? value.deploymentId
          : null,
      model:
        'model' in value &&
        typeof value.model === 'string' &&
        /^[a-z0-9][a-z0-9._-]{0,99}$/.test(value.model)
          ? value.model
          : null,
      voiceRegion:
        'voiceRegion' in value && ['in', 'us', 'eu'].includes(String(value.voiceRegion))
          ? String(value.voiceRegion)
          : null,
      voiceModel:
        'voiceModel' in value &&
        typeof value.voiceModel === 'string' &&
        /^flux-[a-z0-9-]+-(en|hi)$/.test(value.voiceModel)
          ? value.voiceModel
          : null,
      voiceAvailable: available && 'voiceAvailable' in value && value.voiceAvailable === true,
      voiceConfigured: 'voiceConfigured' in value && value.voiceConfigured === true,
      configured: 'configured' in value && value.configured === true,
      runtimeEnabled: 'runtimeEnabled' in value && value.runtimeEnabled === true,
      localSyntheticAuthorized,
      facilitationAvailable:
        available && 'facilitationAvailable' in value && value.facilitationAvailable === true,
    };
  } catch {
    return { available: false, providerId: null };
  }
}
export async function issueAssistantGrant(g: AiAuthority) {
  return new SignJWT({
    meetingId: g.meetingId,
    sessionId: g.sessionId,
    userSessionId: g.principal.sessionId,
    generation: g.generation,
    dispatchId: g.dispatchId,
    openAiDeploymentId: g.openAiDeploymentId,
  })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setIssuer('vaartiva-api')
    .setAudience('vaartiva-public-assistant')
    .setSubject(g.principal.userId)
    .setIssuedAt()
    .setExpirationTime('90s')
    .sign(transcriptGrantKey());
}
export async function verifyAssistantGrant(token: string | undefined): Promise<AiAuthority> {
  try {
    if (!token || token.length > 2048) throw Error('Missing grant');
    const { payload: p } = await jwtVerify(token, transcriptGrantKey(), {
      algorithms: ['HS256'],
      issuer: 'vaartiva-api',
      audience: 'vaartiva-public-assistant',
      maxTokenAge: '90s',
    });
    const field = (v: unknown) => id(typeof v === 'string' ? v : undefined, 'capability scope');
    if (typeof p.generation !== 'number' || !Number.isSafeInteger(p.generation) || p.generation < 1)
      throw Error('Invalid generation');
    return {
      principal: { kind: 'registered', userId: field(p.sub), sessionId: field(p.userSessionId) },
      meetingId: field(p.meetingId),
      sessionId: field(p.sessionId),
      generation: p.generation,
      dispatchId: field(p.dispatchId),
      ...(p.openAiDeploymentId === undefined
        ? {}
        : { openAiDeploymentId: field(p.openAiDeploymentId) }),
    };
  } catch {
    throw new AppError(401, 'UNAUTHENTICATED', 'Assistant grant expired or invalid.');
  }
}
export async function dispatchAssistant(db: PrismaClient, g: AiAuthority) {
  const state = await aiState(db, g.principal, g.meetingId, g.sessionId),
    livekit = parseEnvironment().livekit;
  if (!livekit || state.generation !== g.generation || state.dispatchId !== g.dispatchId)
    throw new AppError(503, 'AI_UNAVAILABLE', 'Assistant dispatch unavailable.');
  const deployment = state.providerId === 'openai' ? configuredOpenAiDeployment() : null;
  if (state.providerId === 'openai' && (!deployment || !(await openAiApproval(db, g, deployment))))
    throw new AppError(503, 'AI_UNAVAILABLE', 'OpenAI deployment approval is unavailable.');
  // Joining grants visible presence only. Microphone publication requires a
  // separate owner/request/audience-bound speech permit; AI never subscribes.
  const media = new AccessToken(livekit.apiKey, livekit.apiSecret, {
    identity: state.identity!,
    name: 'Vaartiva AI',
    ttl: 15,
    metadata: JSON.stringify({
      kind: 'PUBLIC_AI',
      sessionId: g.sessionId,
      generation: g.generation,
    }),
  });
  media.addGrant({
    roomJoin: true,
    room: state.roomName,
    canSubscribe: false,
    canPublish: false,
    canPublishData: false,
    canUpdateOwnMetadata: false,
    recorder: false,
    hidden: false,
  });
  const body = JSON.stringify({
    sessionId: g.sessionId,
    dispatchId: g.dispatchId,
    generation: g.generation,
    identity: state.identity,
    roomName: state.roomName,
    providerId: state.providerId,
    ...(deployment ? { deploymentId: deployment } : {}),
    mediaUrl: livekit.internalUrl ?? livekit.url,
    mediaToken: await media.toJwt(),
    grant: await issueAssistantGrant(deployment ? { ...g, openAiDeploymentId: deployment } : g),
  });
  const c = workerConfig(),
    token = await signWorkerToken(
      c,
      createHash('sha256').update(body).digest('hex'),
      'assistant:manage',
    );
  try {
    const r = await fetch(`${c.url}/internal/assistant/start`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(3000),
    });
    if (!r.ok) throw Error('Dispatch rejected');
  } catch {
    throw new AppError(
      503,
      'AI_UNAVAILABLE',
      'Assistant could not join. Retry its saved dispatch request.',
    );
  }
}

export async function stopAssistant(g: AiAuthority) {
  const body = JSON.stringify({
      sessionId: g.sessionId,
      dispatchId: g.dispatchId,
      generation: g.generation,
    }),
    c = workerConfig();
  const token = await signWorkerToken(
    c,
    createHash('sha256').update(body).digest('hex'),
    'assistant:manage',
  );
  const response = await fetch(`${c.url}/internal/assistant/stop`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body,
    redirect: 'error',
    signal: AbortSignal.timeout(4000),
  });
  if (response.status !== 200 || Number(response.headers.get('content-length') ?? 0) > 1024)
    throw new AppError(
      503,
      'AI_UNAVAILABLE',
      'Assistant media cleanup could not be confirmed. Retry removal.',
    );
  const raw = await response.text();
  if (raw.length > 1024)
    throw new AppError(503, 'AI_UNAVAILABLE', 'Assistant cleanup acknowledgement invalid.');
  let result: unknown;
  try {
    result = JSON.parse(raw);
  } catch {
    throw new AppError(503, 'AI_UNAVAILABLE', 'Assistant cleanup acknowledgement invalid.');
  }
  if (
    !result ||
    typeof result !== 'object' ||
    !('status' in result) ||
    result.status !== 'STOPPED' ||
    !('sessionId' in result) ||
    result.sessionId !== g.sessionId
  )
    throw new AppError(503, 'AI_UNAVAILABLE', 'Assistant cleanup acknowledgement invalid.');
}

/** Cancellation is committed by the API first; delivery failure leaves the
 * existing heartbeat/permit expiry as the bounded fallback. */
export async function cancelAssistantTurn(g: AiAuthority, requestId: string): Promise<boolean> {
  try {
    const body = JSON.stringify({
      sessionId: g.sessionId,
      dispatchId: g.dispatchId,
      generation: g.generation,
      requestId,
    });
    const c = workerConfig();
    const token = await signWorkerToken(
      c,
      createHash('sha256').update(body).digest('hex'),
      'assistant:manage',
    );
    const response = await fetch(`${c.url}/internal/assistant/cancel`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(2500),
    });
    if (!response.ok || Number(response.headers.get('content-length') ?? 0) > 1024) return false;
    const raw = await response.text();
    if (raw.length > 1024) return false;
    const result: unknown = JSON.parse(raw);
    return Boolean(
      result &&
        typeof result === 'object' &&
        'status' in result &&
        result.status === 'CANCELLED' &&
        'requestId' in result &&
        result.requestId === requestId,
    );
  } catch {
    console.warn(JSON.stringify({ event: 'assistant.cancel.delivery_unconfirmed' }));
    return false;
  }
}

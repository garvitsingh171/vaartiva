import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { importPKCS8, SignJWT } from 'jose';

export interface WorkerConfig {
  url: string;
  keyId: string;
  privateKeyFile: string;
  production: boolean;
}

export function workerConfig(env: NodeJS.ProcessEnv = process.env): WorkerConfig {
  const {
    AI_WORKER_INTERNAL_URL: url,
    SERVICE_AUTH_KEY_ID: keyId,
    SERVICE_AUTH_PRIVATE_KEY_FILE: privateKeyFile,
  } = env;
  if (!url || !keyId || !privateKeyFile || !/^[a-zA-Z0-9._-]{1,64}$/.test(keyId))
    throw new Error('AI worker authentication configuration is incomplete or invalid.');
  const parsed = new URL(url);
  const production = env.NODE_ENV === 'production';
  if (
    !['http:', 'https:'].includes(parsed.protocol) ||
    (production && parsed.protocol !== 'https:') ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash ||
    parsed.pathname !== '/'
  )
    throw new Error('Invalid AI worker URL.');
  return { url: parsed.origin, keyId, privateKeyFile, production };
}

export async function signWorkerToken(
  config: WorkerConfig,
  bodySha256?: string,
  capability:
    | 'agents:execute'
    | 'knowledge:process'
    | 'knowledge:embed'
    | 'assistant:manage'
    | 'transcription:manage' = 'knowledge:process',
  capture?: { sessionId: string; revision: number },
): Promise<string> {
  const pem = await readFile(config.privateKeyFile, 'utf8');
  const key = await importPKCS8(pem, 'EdDSA');
  if (key.algorithm.name !== 'Ed25519') throw new Error('Service signing key must be Ed25519.');
  const now = Math.floor(Date.now() / 1000);
  if (bodySha256 !== undefined && !/^[a-f0-9]{64}$/.test(bodySha256))
    throw new Error('Invalid job digest.');
  return new SignJWT({
    purpose: 'service-auth',
    ...(capture && capability === 'transcription:manage' && !bodySha256 ? { capture } : {}),
    scope: [
      bodySha256 || capability === 'transcription:manage' || capability === 'assistant:manage'
        ? capability
        : 'internal:connectivity',
    ],
    ...(bodySha256 ? { bodySha256 } : {}),
  })
    .setProtectedHeader({ alg: 'EdDSA', typ: 'vaartiva-service+jwt', kid: config.keyId })
    .setIssuer('vaartiva-api')
    .setSubject('vaartiva-api')
    .setAudience('vaartiva-ai-worker')
    .setIssuedAt(now)
    .setNotBefore(now)
    .setExpirationTime(now + 60)
    .setJti(randomUUID())
    .sign(key);
}

export async function checkWorkerConnectivity(
  config: WorkerConfig,
  timeoutMs = 3000,
): Promise<void> {
  const token = await signWorkerToken(config);
  let response: Response;
  try {
    response = await fetch(`${config.url}/internal/connectivity`, {
      headers: { authorization: `Bearer ${token}` },
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new Error('AI worker request failed or timed out.');
  }
  if (!response.ok) throw new Error(`AI worker request failed with status ${response.status}.`);
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new Error('Invalid AI worker response.');
  }
  if (
    !body ||
    typeof body !== 'object' ||
    !('status' in body) ||
    body.status !== 'ok' ||
    !('service' in body) ||
    body.service !== 'vaartiva-ai-worker'
  )
    throw new Error('Invalid AI worker response.');
}

/** Check the scanner before claiming a version. A PONG never replaces scanning its bytes. */
export async function knowledgeReadiness(config: WorkerConfig, maxBytes: number) {
  try {
    const token = await signWorkerToken(config);
    const response = await fetch(`${config.url}/internal/knowledge/readiness`, {
      headers: { authorization: `Bearer ${token}` },
      redirect: 'error',
      signal: AbortSignal.timeout(2500),
    });
    if (response.status === 401 || response.status === 403) return 'SERVICE_AUTH_FAILED';
    if (!response.ok || !response.body) return 'WORKER_UNAVAILABLE';
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.byteLength;
      if (size > 1024) return 'WORKER_UNAVAILABLE';
      chunks.push(chunk);
    }
    const body: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (
      !body ||
      typeof body !== 'object' ||
      !('enabled' in body) ||
      !('scannerReady' in body) ||
      !('maxBytes' in body) ||
      typeof body.enabled !== 'boolean' ||
      typeof body.scannerReady !== 'boolean' ||
      typeof body.maxBytes !== 'number' ||
      !Number.isSafeInteger(body.maxBytes)
    )
      return 'WORKER_UNAVAILABLE';
    if (!body.enabled) return 'PROCESSING_DISABLED';
    if (!body.scannerReady) return 'SCANNER_UNAVAILABLE';
    if (body.maxBytes < maxBytes) return 'SIZE_LIMIT_MISMATCH';
    return 'READY';
  } catch {
    return 'WORKER_UNAVAILABLE';
  }
}

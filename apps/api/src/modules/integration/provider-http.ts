import { ActionFailure } from './execution-policy.js';
export interface ProviderTransport {
  readonly mode: 'mock' | 'live';
  fetch: (url: string, init: RequestInit) => Promise<Response>;
}
const origins = new Set([
  'https://api.github.com',
  'https://github.com',
  'https://oauth2.googleapis.com',
  'https://www.googleapis.com',
  'https://api.notion.com',
  'https://slack.com',
  'https://auth.atlassian.com',
  'https://api.atlassian.com',
  'https://openidconnect.googleapis.com',
  'https://gmail.googleapis.com',
  'https://meet.googleapis.com',
]);
/** Preserve an independent read switch and reject non-MVP providers in production. */
export const liveTransport: ProviderTransport = {
  mode: 'live',
  fetch: async (url, init) => {
    if (
      process.env.CONNECTORS_ENABLED !== 'true' ||
      process.env.CONNECTOR_PROVIDER_MODE !== 'live' ||
      process.env.CONNECTOR_REAL_READS_ENABLED !== 'true' ||
      (process.env.NODE_ENV === 'production' &&
        ![
          'https://api.github.com',
          'https://github.com',
          'https://api.githubcopilot.com',
          'https://oauth2.googleapis.com',
          'https://www.googleapis.com',
          'https://openidconnect.googleapis.com',
          'https://gmail.googleapis.com',
        ].includes(new URL(url).origin))
    )
      throw new ActionFailure('AUTHORIZATION');
    return fetch(url, init);
  },
};
// Do not keep error bodies or put provider messages in logs. Respect the same
// throttling hints on document downloads, JSON operations and revocations.
async function releaseFailure(response: Response) {
  await response.body?.cancel().catch(() => undefined);
  const hint = response.headers.get('retry-after');
  const retry =
    hint === null
      ? Math.max(0, Number(response.headers.get('x-ratelimit-reset') ?? 0) - Date.now() / 1000)
      : /^\d+$/.test(hint)
        ? Number(hint)
        : Math.max(0, (Date.parse(hint) - Date.now()) / 1000);
  if (
    response.status === 429 ||
    (response.status === 403 && response.headers.get('x-ratelimit-remaining') === '0')
  )
    throw new ActionFailure(
      'RATE_LIMITED',
      Number.isFinite(retry) ? Math.max(0, Math.ceil(retry)) : 0,
    );
}
export async function providerJson(
  transport: ProviderTransport,
  url: string,
  init: RequestInit,
  mutation = false,
): Promise<unknown> {
  const target = new URL(url);
  if (!origins.has(target.origin) || target.username || target.password || target.hash)
    throw new ActionFailure('AUTHORIZATION');
  if (
    transport.mode === 'live' &&
    mutation &&
    process.env.CONNECTOR_REAL_ACTIONS_ENABLED !== 'true'
  )
    throw new ActionFailure('AUTHORIZATION');
  if (
    target.origin === 'https://gmail.googleapis.com' &&
    !(
      (init.method === 'POST' &&
        target.pathname === '/gmail/v1/users/me/drafts' &&
        !target.search) ||
      ((!init.method || init.method === 'GET') &&
        /^\/gmail\/v1\/users\/me\/drafts\/[A-Za-z0-9_-]+$/.test(target.pathname) &&
        target.search === '?format=raw')
    )
  )
    throw new ActionFailure('AUTHORIZATION');
  let response: Response;
  try {
    response = await transport.fetch(url, {
      ...init,
      signal: init.signal ?? AbortSignal.timeout(10000),
      redirect: 'error',
    });
  } catch (error) {
    if (error instanceof ActionFailure) throw error;
    throw new ActionFailure(mutation ? 'OUTCOME_UNKNOWN' : 'TRANSIENT');
  }
  if (!response.ok) {
    await releaseFailure(response);
    if ([401, 403, 404].includes(response.status)) throw new ActionFailure('AUTHORIZATION');
    if (response.status === 409) throw new ActionFailure('OUTCOME_UNKNOWN');
    if (
      response.status === 400 &&
      (target.pathname === '/token' || target.pathname === '/login/oauth/access_token')
    )
      throw new ActionFailure('AUTHORIZATION');
    if (response.status === 422 || response.status === 400) throw new ActionFailure('VALIDATION');
    throw new ActionFailure(mutation ? 'OUTCOME_UNKNOWN' : 'TRANSIENT');
  }
  if (response.status === 204) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = response.body?.getReader();
  if (!reader) throw new ActionFailure(mutation ? 'OUTCOME_UNKNOWN' : 'PERMANENT');
  try {
    for (;;) {
      const r = await reader.read();
      if (r.done) break;
      size += r.value.byteLength;
      if (size > 1048576) {
        await reader.cancel();
        throw new Error('limit');
      }
      chunks.push(r.value);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  } catch {
    throw new ActionFailure(mutation ? 'OUTCOME_UNKNOWN' : 'PERMANENT');
  }
}
export function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new ActionFailure('PERMANENT');
  return value as Record<string, unknown>;
}
export function string(value: unknown, max = 500): string {
  if (typeof value !== 'string' || !value || value.length > max)
    throw new ActionFailure('PERMANENT');
  return value;
}
export function positiveId(value: unknown): number {
  if (!Number.isSafeInteger(value) || (value as number) < 1) throw new ActionFailure('PERMANENT');
  return value as number;
}
export function page(value: unknown): number {
  if (value === undefined) return 1;
  if (!Number.isInteger(value) || (value as number) < 1 || (value as number) > 10)
    throw new ActionFailure('VALIDATION');
  return value as number;
}

export async function providerVoid(transport: ProviderTransport, url: string, init: RequestInit) {
  const target = new URL(url);
  if (!origins.has(target.origin) || target.username || target.password || target.hash)
    throw new ActionFailure('AUTHORIZATION');
  if (transport.mode === 'live' && process.env.CONNECTOR_REAL_ACTIONS_ENABLED !== 'true')
    throw new ActionFailure('AUTHORIZATION');
  const response = await transport.fetch(url, {
    ...init,
    signal: init.signal ?? AbortSignal.timeout(10000),
    redirect: 'error',
  });
  if (!response.ok) {
    await releaseFailure(response);
    throw new ActionFailure('TRANSIENT');
  }
  await response.body?.cancel();
}

/** Bounded selected Drive file acquisition; no redirects or model-selected origins. */
export async function providerBytes(
  transport: ProviderTransport,
  url: string,
  init: RequestInit,
  maxBytes: number,
): Promise<Buffer> {
  const target = new URL(url);
  if (
    target.origin !== 'https://www.googleapis.com' ||
    !/^\/drive\/v3\/files\/[-A-Za-z0-9_]+(?:\/export)?$/.test(target.pathname) ||
    target.username ||
    target.password ||
    target.hash
  )
    throw new ActionFailure('AUTHORIZATION');
  let response: Response;
  try {
    response = await transport.fetch(url, {
      ...init,
      method: 'GET',
      redirect: 'error',
      signal: init.signal ?? AbortSignal.timeout(10000),
    });
  } catch (error) {
    if (error instanceof ActionFailure) throw error;
    throw new ActionFailure('TRANSIENT');
  }
  if (!response.ok) {
    await releaseFailure(response);
    throw new ActionFailure(
      [401, 403, 404].includes(response.status) ? 'AUTHORIZATION' : 'TRANSIENT',
    );
  }
  const reader = response.body?.getReader();
  if (!reader) throw new ActionFailure('PERMANENT');
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.length;
      if (size > maxBytes) throw new ActionFailure('VALIDATION');
      chunks.push(part.value);
    }
    if (!size) throw new ActionFailure('VALIDATION');
    return Buffer.concat(chunks);
  } finally {
    await reader.cancel().catch(() => {});
  }
}

import { timingSafeEqual } from 'node:crypto';

export interface CollaborationConfig {
  host: string;
  port: number;
  developmentToken?: string;
  apiUrl?: string;
  grantSecret?: string;
  production: boolean;
  usesApiGrants: boolean;
}

export function parseConfig(env: NodeJS.ProcessEnv = process.env): CollaborationConfig {
  if (!['development', 'test', 'production'].includes(env.NODE_ENV ?? 'development'))
    throw new Error('Invalid NODE_ENV.');
  const production = env.NODE_ENV === 'production';
  const developmentToken = env.COLLABORATION_DEV_TOKEN;
  let apiUrl: string | undefined;
  let grantSecret: string | undefined;
  if (env.COLLABORATION_API_URL) {
    let parsed: URL;
    try {
      parsed = new URL(env.COLLABORATION_API_URL);
    } catch {
      throw new Error('COLLABORATION_API_URL must be an HTTP API origin.');
    }
    if (
      !['https:', 'http:'].includes(parsed.protocol) ||
      parsed.username ||
      parsed.password ||
      parsed.pathname !== '/' ||
      parsed.search ||
      parsed.hash ||
      (production && parsed.protocol !== 'https:')
    )
      throw new Error('COLLABORATION_API_URL must be an HTTP API origin.');
    apiUrl = parsed.toString().replace(/\/$/, '');
    grantSecret = env.COLLABORATION_GRANT_SECRET;
    if (!grantSecret || Buffer.byteLength(grantSecret) < 32)
      throw new Error('COLLABORATION_GRANT_SECRET must contain at least 32 bytes.');
  }
  if (production && !apiUrl) throw new Error('COLLABORATION_API_URL is required.');
  if (env.NODE_ENV === 'test' && !apiUrl)
    throw new Error('Development token authorization cannot be used in tests.');
  if (!apiUrl && (!developmentToken || developmentToken.trim().length < 16)) {
    throw new Error('COLLABORATION_DEV_TOKEN must contain at least 16 nonblank characters.');
  }
  const port = Number(env.COLLABORATION_PORT ?? '1234');
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('COLLABORATION_PORT must be an integer from 1 through 65535.');
  }
  const host = env.COLLABORATION_HOST ?? '127.0.0.1';
  if (!host.trim()) throw new Error('COLLABORATION_HOST must not be empty.');
  return {
    host,
    port,
    developmentToken,
    apiUrl,
    grantSecret,
    production,
    usesApiGrants: Boolean(apiUrl),
  };
}

export function authorizeDevelopmentSession(
  config: CollaborationConfig,
  providedToken: string,
  documentName: string,
): void {
  if (!config.developmentToken) throw new Error('Development authorization is not configured.');
  const expected = Buffer.from(config.developmentToken);
  const provided = Buffer.from(providedToken);
  if (
    !/^dev-[a-zA-Z0-9_-]{1,128}$/.test(documentName) ||
    expected.length !== provided.length ||
    !timingSafeEqual(expected, provided)
  ) {
    throw new Error('Unauthorized development session');
  }
}

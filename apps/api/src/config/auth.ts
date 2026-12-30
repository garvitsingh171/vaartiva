import { isIP, SocketAddress } from 'node:net';
import type { NodeEnvironment } from './env.js';

export interface AuthConfig {
  publicOrigin: string;
  trustedProxyIp?: string;
  secret: string;
  smtp: {
    host: string;
    port: number;
    secure: boolean;
    user?: string;
    password?: string;
    from: string;
  };
  google?: { clientId: string; clientSecret: string };
  production: boolean;
}

function canonicalIp(address: string | undefined) {
  if (!address || address.includes('%') || !isIP(address)) return undefined;
  const normalized =
    isIP(address) === 6 ? new SocketAddress({ family: 'ipv6', address }).address : address;
  return normalized.startsWith('::ffff:') ? normalized.slice(7) : normalized;
}

/** Only a dedicated, explicitly configured ingress may supply the client address. */
export function authClientAddress(
  trustedProxyIp: string | undefined,
  remoteAddress: string | undefined,
  header: string | string[] | undefined,
): string | undefined {
  const peer = canonicalIp(remoteAddress);
  if (!trustedProxyIp) return peer;
  if (peer !== trustedProxyIp || typeof header !== 'string') return undefined;
  return canonicalIp(header);
}

function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name]?.trim();
  if (!value) throw new Error(`${name} is required for authentication.`);
  return value;
}

export function parseAuthConfig(env: NodeJS.ProcessEnv, nodeEnv: NodeEnvironment): AuthConfig {
  const trustedProxyIp = canonicalIp(env.AUTH_TRUSTED_PROXY_IP);
  if (
    env.AUTH_TRUSTED_PROXY_IP !== undefined &&
    (!trustedProxyIp || trustedProxyIp === '0.0.0.0' || trustedProxyIp === '::')
  )
    throw new Error('AUTH_TRUSTED_PROXY_IP requires one specific ingress IP address.');
  const secret = required(env, 'BETTER_AUTH_SECRET');
  if (
    secret.length < 32 ||
    ['replace-with-', 'change-me', 'test-secret'].some((part) => secret.includes(part))
  ) {
    throw new Error('BETTER_AUTH_SECRET must be a high-entropy value of at least 32 characters.');
  }
  const rawOrigin = required(env, 'WEB_APP_URL');
  let origin: URL;
  try {
    origin = new URL(rawOrigin);
  } catch {
    throw new Error('WEB_APP_URL must be a valid origin.');
  }
  if (
    origin.origin !== rawOrigin ||
    origin.username ||
    origin.password ||
    origin.search ||
    origin.hash
  ) {
    throw new Error('WEB_APP_URL must be an origin without path, credentials, query, or fragment.');
  }
  if (nodeEnv === 'production' && origin.protocol !== 'https:') {
    throw new Error('Production WEB_APP_URL must use HTTPS.');
  }
  if (nodeEnv !== 'production' && origin.protocol !== 'http:' && origin.protocol !== 'https:') {
    throw new Error('WEB_APP_URL must use HTTP or HTTPS.');
  }
  const authUrl = required(env, 'BETTER_AUTH_URL');
  if (authUrl !== rawOrigin) {
    throw new Error('BETTER_AUTH_URL must equal WEB_APP_URL for same-origin authentication.');
  }
  const smtpHost = required(env, 'SMTP_HOST');
  const rawPort = required(env, 'SMTP_PORT');
  const port = Number(rawPort);
  if (!/^\d+$/.test(rawPort) || !Number.isSafeInteger(port) || port < 1 || port > 65535) {
    throw new Error('SMTP_PORT must be an integer from 1 through 65535.');
  }
  const rawSecure = required(env, 'SMTP_SECURE');
  if (rawSecure !== 'true' && rawSecure !== 'false') {
    throw new Error('SMTP_SECURE must be true or false.');
  }
  const smtpUser = env.SMTP_USER?.trim();
  const smtpPassword = env.SMTP_PASSWORD;
  if (Boolean(smtpUser) !== Boolean(smtpPassword)) {
    throw new Error('SMTP_USER and SMTP_PASSWORD must be configured together.');
  }
  if (nodeEnv === 'production' && (!smtpUser || !smtpPassword)) {
    throw new Error('Production SMTP credentials are required.');
  }
  const googleClientId = env.GOOGLE_CLIENT_ID?.trim();
  const googleClientSecret = env.GOOGLE_CLIENT_SECRET?.trim();
  if (Boolean(googleClientId) !== Boolean(googleClientSecret)) {
    throw new Error('GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be configured together.');
  }
  return {
    publicOrigin: rawOrigin,
    ...(trustedProxyIp ? { trustedProxyIp } : {}),
    secret,
    smtp: {
      host: smtpHost,
      port,
      secure: rawSecure === 'true',
      ...(smtpUser && smtpPassword ? { user: smtpUser, password: smtpPassword } : {}),
      from: required(env, 'EMAIL_FROM'),
    },
    ...(googleClientId && googleClientSecret
      ? { google: { clientId: googleClientId, clientSecret: googleClientSecret } }
      : {}),
    production: nodeEnv === 'production',
  };
}

import { timingSafeEqual } from 'node:crypto';

export interface CollaborationConfig {
  host: string;
  port: number;
  developmentToken: string;
}

export function parseConfig(env: NodeJS.ProcessEnv = process.env): CollaborationConfig {
  if ((env.NODE_ENV ?? 'development') !== 'development') {
    throw new Error(
      'Collaboration authorization is development-only; production requires API-issued scoped grants.',
    );
  }
  const developmentToken = env.COLLABORATION_DEV_TOKEN;
  if (!developmentToken || developmentToken.trim().length < 16) {
    throw new Error(
      'COLLABORATION_DEV_TOKEN must contain at least 16 nonblank characters for local development.',
    );
  }
  const port = Number(env.COLLABORATION_PORT ?? '1234');
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('COLLABORATION_PORT must be an integer from 1 through 65535.');
  }
  const host = env.COLLABORATION_HOST ?? '127.0.0.1';
  if (!host.trim()) throw new Error('COLLABORATION_HOST must not be empty.');
  return { host, port, developmentToken };
}

export function authorizeDevelopmentSession(
  config: CollaborationConfig,
  providedToken: string,
  documentName: string,
): void {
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

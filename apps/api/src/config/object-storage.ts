import type { NodeEnvironment } from './env.js';

export interface ObjectStorageConfig {
  provider: 'moto' | 'r2';
  endpoint: string;
  publicEndpoint?: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
  signedUrlTtlSeconds: number;
}

const storageVariables = [
  'OBJECT_STORAGE_PROVIDER',
  'OBJECT_STORAGE_ENDPOINT',
  'OBJECT_STORAGE_PUBLIC_ENDPOINT',
  'OBJECT_STORAGE_REGION',
  'OBJECT_STORAGE_BUCKET',
  'OBJECT_STORAGE_ACCESS_KEY_ID',
  'OBJECT_STORAGE_SECRET_ACCESS_KEY',
  'OBJECT_STORAGE_FORCE_PATH_STYLE',
  'OBJECT_STORAGE_SIGNED_URL_TTL_SECONDS',
] as const;

function required(environment: NodeJS.ProcessEnv, name: (typeof storageVariables)[number]): string {
  const value = environment[name]?.trim();
  if (!value) throw new Error(`${name} is required when object storage is configured.`);
  return value;
}

function parseEndpoint(value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('OBJECT_STORAGE_ENDPOINT must be a valid URL.');
  }
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    throw new Error(
      'OBJECT_STORAGE_ENDPOINT must be an origin without credentials, path, query, or fragment.',
    );
  }
  return url;
}

export function parseObjectStorageConfig(
  environment: NodeJS.ProcessEnv,
  nodeEnv: NodeEnvironment,
): ObjectStorageConfig | undefined {
  if (!storageVariables.some((name) => environment[name] !== undefined)) return undefined;

  const provider = required(environment, 'OBJECT_STORAGE_PROVIDER');
  if (provider !== 'moto' && provider !== 'r2') {
    throw new Error('OBJECT_STORAGE_PROVIDER must be moto or r2.');
  }
  const endpoint = parseEndpoint(required(environment, 'OBJECT_STORAGE_ENDPOINT'));
  if (provider === 'moto') {
    if (nodeEnv === 'production') {
      throw new Error('Production object storage cannot use MotoServer.');
    }
    if (
      endpoint.protocol !== 'http:' ||
      !['localhost', '127.0.0.1', '[::1]', 'moto'].includes(endpoint.hostname)
    ) {
      throw new Error(
        'MotoServer endpoint must use HTTP on localhost or the moto Compose service.',
      );
    }
  } else {
    if (endpoint.protocol !== 'https:' || endpoint.port) {
      throw new Error('Cloudflare R2 endpoint must use HTTPS without a custom port.');
    }
    if (
      !/^[a-f0-9]{32}(?:\.(?:eu|us|fedramp))?\.r2\.cloudflarestorage\.com$/.test(endpoint.hostname)
    ) {
      throw new Error('Cloudflare R2 endpoint must use the account S3 API hostname.');
    }
  }

  let publicEndpoint: string | undefined;
  if (environment.OBJECT_STORAGE_PUBLIC_ENDPOINT) {
    const publicUrl = parseEndpoint(environment.OBJECT_STORAGE_PUBLIC_ENDPOINT);
    if (provider === 'moto') {
      if (
        publicUrl.protocol !== 'http:' ||
        !['localhost', '127.0.0.1', '[::1]'].includes(publicUrl.hostname)
      )
        throw new Error('MotoServer public endpoint must use HTTP on loopback.');
    } else if (publicUrl.origin !== endpoint.origin) {
      throw new Error('R2 public endpoint must equal the S3 API endpoint.');
    }
    publicEndpoint = publicUrl.origin;
  }

  const region = required(environment, 'OBJECT_STORAGE_REGION');
  if (region !== (provider === 'r2' ? 'auto' : 'us-east-1')) {
    throw new Error(
      `OBJECT_STORAGE_REGION must be ${provider === 'r2' ? 'auto' : 'us-east-1'} for ${provider}.`,
    );
  }
  const bucket = required(environment, 'OBJECT_STORAGE_BUCKET');
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket)) {
    throw new Error('OBJECT_STORAGE_BUCKET must be a 3-63 character lowercase bucket name.');
  }
  const accessKeyId = required(environment, 'OBJECT_STORAGE_ACCESS_KEY_ID');
  const secretAccessKey = required(environment, 'OBJECT_STORAGE_SECRET_ACCESS_KEY');
  if (
    provider === 'r2' &&
    [accessKeyId, secretAccessKey].some(
      (value) => value === 'test' || value.startsWith('replace-with-'),
    )
  ) {
    throw new Error('Cloudflare R2 requires real bucket-scoped S3 API credentials.');
  }
  const rawForcePathStyle = environment.OBJECT_STORAGE_FORCE_PATH_STYLE ?? 'true';
  if (rawForcePathStyle !== 'true' && rawForcePathStyle !== 'false') {
    throw new Error('OBJECT_STORAGE_FORCE_PATH_STYLE must be true or false.');
  }
  const rawTtl = environment.OBJECT_STORAGE_SIGNED_URL_TTL_SECONDS ?? '300';
  if (!/^\d+$/.test(rawTtl)) {
    throw new Error('OBJECT_STORAGE_SIGNED_URL_TTL_SECONDS must be an integer from 1 through 900.');
  }
  const signedUrlTtlSeconds = Number(rawTtl);
  if (
    !Number.isSafeInteger(signedUrlTtlSeconds) ||
    signedUrlTtlSeconds < 1 ||
    signedUrlTtlSeconds > 900
  ) {
    throw new Error('OBJECT_STORAGE_SIGNED_URL_TTL_SECONDS must be an integer from 1 through 900.');
  }
  return {
    provider,
    endpoint: endpoint.origin,
    ...(publicEndpoint ? { publicEndpoint } : {}),
    region,
    bucket,
    accessKeyId,
    secretAccessKey,
    forcePathStyle: rawForcePathStyle === 'true',
    signedUrlTtlSeconds,
  };
}

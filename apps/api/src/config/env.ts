import { parseObjectStorageConfig } from './object-storage.js';
import type { ObjectStorageConfig } from './object-storage.js';

const nodeEnvironments = ['development', 'test', 'production'] as const;

export type NodeEnvironment = (typeof nodeEnvironments)[number];

export interface ApiEnvironment {
  port: number;
  host: string;
  nodeEnv: NodeEnvironment;
  objectStorage?: ObjectStorageConfig;
}

function isNodeEnvironment(value: string): value is NodeEnvironment {
  return nodeEnvironments.some((nodeEnvironment) => nodeEnvironment === value);
}

export function parseEnvironment(environment: NodeJS.ProcessEnv = process.env): ApiEnvironment {
  const rawPort = environment.PORT;
  let port = 5000;

  if (rawPort !== undefined) {
    if (!/^\d+$/.test(rawPort)) {
      throw new Error('PORT must be an integer between 1 and 65535.');
    }

    port = Number(rawPort);
    if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
      throw new Error('PORT must be an integer between 1 and 65535.');
    }
  }

  const host = environment.HOST === undefined ? '127.0.0.1' : environment.HOST.trim();
  if (!host) {
    throw new Error('HOST must not be empty.');
  }

  const rawNodeEnv = environment.NODE_ENV ?? 'development';
  if (!isNodeEnvironment(rawNodeEnv)) {
    throw new Error('NODE_ENV must be development, test, or production.');
  }

  const objectStorage = parseObjectStorageConfig(environment, rawNodeEnv);

  return {
    port,
    host,
    nodeEnv: rawNodeEnv,
    ...(objectStorage ? { objectStorage } : {}),
  };
}

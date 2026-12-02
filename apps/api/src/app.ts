import express from 'express';
import { toNodeHandler } from 'better-auth/node';
import type { S3Client } from '@aws-sdk/client-s3';
import { getAuth } from './auth/auth.js';
import type { AuthInstance } from './auth/auth.js';
import { parseAuthConfig } from './config/auth.js';
import type { AuthConfig } from './config/auth.js';
import { parseEnvironment } from './config/env.js';
import { getDatabaseClient } from './database/client.js';
import type { PrismaClient } from './database/client.js';
import { getObjectStorageClient } from './integrations/object-storage/client.js';
import { AppError } from './middleware/app-error.js';
import { errorHandler } from './middleware/error-handler.js';
import { notFoundHandler } from './middleware/not-found.js';
import { createAccountRouter } from './modules/account/account.routes.js';
import { createWorkspaceRouters } from './modules/workspace/workspace.routes.js';
import { healthRouter } from './routes/health.routes.js';

interface AppDependencies {
  auth: AuthInstance;
  database: PrismaClient;
  authConfig: AuthConfig;
  storage?: () => { client: S3Client; bucket: string };
}

function defaultStorage() {
  const config = parseEnvironment().objectStorage;
  if (!config) throw new AppError(503, 'STORAGE_UNAVAILABLE', 'Avatar storage is unavailable.');
  return { client: getObjectStorageClient(), bucket: config.bucket };
}

export function createApp(dependencies?: AppDependencies) {
  const app = express();

  app.disable('x-powered-by');
  const authHandler = dependencies ? toNodeHandler(dependencies.auth) : undefined;
  app.all('/api/auth/*splat', async (request, response, next) => {
    try {
      // Never trust a browser-supplied forwarding header for rate limits.
      request.headers['x-vaartiva-client-ip'] = request.socket.remoteAddress ?? '0.0.0.0';
      await (authHandler ?? toNodeHandler(getAuth()))(request, response);
    } catch (error) {
      next(error);
    }
  });
  app.use(express.json({ limit: '1mb' }));
  app.use(healthRouter);
  let workspaceRouters: ReturnType<typeof createWorkspaceRouters> | undefined;
  function routes() {
    workspaceRouters ??= createWorkspaceRouters({
      auth: dependencies?.auth ?? getAuth(),
      database: dependencies?.database ?? getDatabaseClient(),
      publicOrigin:
        dependencies?.authConfig.publicOrigin ??
        parseAuthConfig(process.env, parseEnvironment().nodeEnv).publicOrigin,
    });
    return workspaceRouters;
  }
  app.use('/me/workspaces', (request, response, next) => {
    try {
      routes().personal(request, response, next);
    } catch (error) {
      next(error);
    }
  });
  app.use('/workspaces', (request, response, next) => {
    try {
      routes().workspace(request, response, next);
    } catch (error) {
      next(error);
    }
  });
  let accountRouter: ReturnType<typeof createAccountRouter> | undefined;
  app.use('/me', (request, response, next) => {
    try {
      accountRouter ??= createAccountRouter({
        auth: dependencies?.auth ?? getAuth(),
        database: dependencies?.database ?? getDatabaseClient(),
        publicOrigin:
          dependencies?.authConfig.publicOrigin ??
          parseAuthConfig(process.env, parseEnvironment().nodeEnv).publicOrigin,
        storage: dependencies?.storage ?? defaultStorage,
      });
      accountRouter(request, response, next);
    } catch (error) {
      next(error);
    }
  });
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

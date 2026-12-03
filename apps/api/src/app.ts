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
import { createMembershipRouters } from './modules/workspace/membership.routes.js';
import { createWorkspaceInvitationSender } from './modules/workspace/invitation.email.js';
import { createGuestRouters } from './modules/guest/guest.routes.js';
import { createWorkspaceRouters } from './modules/workspace/workspace.routes.js';
import { healthRouter } from './routes/health.routes.js';

interface AppDependencies {
  auth: AuthInstance;
  database: PrismaClient;
  authConfig: AuthConfig;
  storage?: () => { client: S3Client; bucket: string };
  sendWorkspaceInvitation?: ReturnType<typeof createWorkspaceInvitationSender>;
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
  let guestRouters: ReturnType<typeof createGuestRouters> | undefined;
  function guestRoutes() {
    const authConfig =
      dependencies?.authConfig ?? parseAuthConfig(process.env, parseEnvironment().nodeEnv);
    guestRouters ??= createGuestRouters({
      auth: dependencies?.auth ?? getAuth(),
      database: dependencies?.database ?? getDatabaseClient(),
      publicOrigin: authConfig.publicOrigin,
      production: authConfig.production,
    });
    return guestRouters;
  }
  app.use('/meetings', (request, response, next) => {
    try {
      guestRoutes().host(request, response, next);
    } catch (error) {
      next(error);
    }
  });
  app.use('/guest', (request, response, next) => {
    try {
      guestRoutes().guest(request, response, next);
    } catch (error) {
      next(error);
    }
  });
  let membershipRouters: ReturnType<typeof createMembershipRouters> | undefined;
  function membershipRoutes() {
    const authConfig =
      dependencies?.authConfig ?? parseAuthConfig(process.env, parseEnvironment().nodeEnv);
    membershipRouters ??= createMembershipRouters({
      auth: dependencies?.auth ?? getAuth(),
      database: dependencies?.database ?? getDatabaseClient(),
      publicOrigin: authConfig.publicOrigin,
      sendMail:
        dependencies?.sendWorkspaceInvitation ?? createWorkspaceInvitationSender(authConfig),
    });
    return membershipRouters;
  }
  app.use('/workspace-invitations', (request, response, next) => {
    try {
      membershipRoutes().invitation(request, response, next);
    } catch (error) {
      next(error);
    }
  });
  app.use('/workspaces', (request, response, next) => {
    try {
      membershipRoutes().workspace(request, response, next);
    } catch (error) {
      next(error);
    }
  });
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

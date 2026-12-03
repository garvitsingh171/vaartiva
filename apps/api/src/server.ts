import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { disconnectDatabase } from './database/client.js';
import { disconnectObjectStorage } from './integrations/object-storage/client.js';
import { createApp } from './app.js';
import { parseEnvironment } from './config/env.js';
import { getAuth } from './auth/auth.js';
import { parseAuthConfig } from './config/auth.js';
import {
  assertRestrictedAuth,
  assertRestrictedRuntime,
  getAuthDatabaseClient,
  getDatabaseClient,
} from './database/client.js';

const shutdownTimeoutMs = 10_000;

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function closeServer(server: Server, signal: string): void {
  console.info(`Received ${signal}; shutting down the Vaartiva API.`);

  const timeout = setTimeout(() => {
    console.error('API shutdown timed out; closing active connections.');
    server.closeAllConnections();
  }, shutdownTimeoutMs);
  timeout.unref();

  server.close(async (error) => {
    clearTimeout(timeout);
    if (error) {
      console.error('API shutdown failed:', error);
      process.exitCode = 1;
    }
    try {
      await disconnectDatabase();
    } catch (databaseError) {
      console.error('Database shutdown failed:', databaseError);
      process.exitCode = 1;
    }
    disconnectObjectStorage();
  });
  server.closeIdleConnections();
}

async function startServer(): Promise<void> {
  await assertRestrictedRuntime(getDatabaseClient());
  await assertRestrictedAuth(getAuthDatabaseClient());
  const environment = parseEnvironment();
  const authConfig = parseAuthConfig(process.env, environment.nodeEnv);
  const server = createServer(
    createApp({ auth: getAuth(), database: getDatabaseClient(), authConfig }),
  );

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(environment.port, environment.host, () => {
      server.off('error', reject);
      resolve();
    });
  });

  console.info(`Vaartiva API listening on ${environment.host}:${environment.port}`);

  let shuttingDown = false;
  const shutdown = (signal: NodeJS.Signals) => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    closeServer(server, signal);
  };

  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);

  server.on('error', (error) => {
    console.error('API server error:', error);
    process.exitCode = 1;
    if (!shuttingDown) {
      shuttingDown = true;
      closeServer(server, 'server error');
    }
  });
}

void startServer().catch((error: unknown) => {
  console.error(`API startup failed: ${formatError(error)}`);
  process.exitCode = 1;
});

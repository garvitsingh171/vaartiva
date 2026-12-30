import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { disconnectDatabase } from './database/client.js';
import { disconnectObjectStorage } from './integrations/object-storage/client.js';
import { createApp } from './app.js';
import { checkApiConfiguration } from './config/startup.js';
import { getAuth } from './auth/auth.js';

import {
  assertRestrictedAuth,
  assertRestrictedRuntime,
  getAuthDatabaseClient,
  getDatabaseClient,
} from './database/client.js';

const shutdownTimeoutMs = 10_000;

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
      console.error('API shutdown failed.');
      process.exitCode = 1;
    }
    try {
      await disconnectDatabase();
    } catch {
      console.error('Database shutdown failed.');
      process.exitCode = 1;
    }
    disconnectObjectStorage();
  });
  server.closeIdleConnections();
}

async function startServer(): Promise<void> {
  const { environment, authConfig, issues } = await checkApiConfiguration(process.env);
  if (!environment || !authConfig || issues.length) {
    console.error(JSON.stringify({ event: 'api.configuration.invalid', issues }));
    process.exitCode = 1;
    return;
  }
  await assertRestrictedRuntime(getDatabaseClient());
  await assertRestrictedAuth(getAuthDatabaseClient());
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

  server.on('error', () => {
    console.error('API server error.');
    process.exitCode = 1;
    if (!shuttingDown) {
      shuttingDown = true;
      closeServer(server, 'server error');
    }
  });
}

void startServer().catch(async () => {
  // Driver errors can contain connection details. Keep raw exceptions out of logs.
  console.error(
    JSON.stringify({ event: 'api.startup.failed', check: 'database_roles_or_listener' }),
  );
  process.exitCode = 1;
  await disconnectDatabase().catch(() => undefined);
});

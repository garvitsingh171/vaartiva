import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client.js';

function requireDatabaseUrl(value: string | undefined): string {
  if (!value) {
    throw new Error('DATABASE_URL is required to initialize the database client.');
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('DATABASE_URL must be a valid PostgreSQL URL.');
  }
  if (
    !['postgresql:', 'postgres:'].includes(url.protocol) ||
    !url.hostname ||
    !url.pathname.slice(1)
  ) {
    throw new Error('DATABASE_URL must identify a PostgreSQL host and database.');
  }
  return value;
}

export function createDatabaseClient(databaseUrl: string): PrismaClient {
  const adapter = new PrismaPg({ connectionString: requireDatabaseUrl(databaseUrl) });
  return new PrismaClient({ adapter });
}

let processClient: PrismaClient | undefined;

export function getDatabaseClient(): PrismaClient {
  processClient ??= createDatabaseClient(requireDatabaseUrl(process.env.DATABASE_URL));
  return processClient;
}

export async function disconnectDatabase(): Promise<void> {
  const client = processClient;
  processClient = undefined;
  if (client) {
    await client.$disconnect();
  }
}

export type { PrismaClient };

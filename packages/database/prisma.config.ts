import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { resolve } from 'node:path';
import { defineConfig } from 'prisma/config';

const localEnv = resolve(import.meta.dirname, '../../infra/.env');
if (existsSync(localEnv)) {
  loadEnvFile(localEnv);
}

const migrationUrl = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;

if (migrationUrl) {
  let parsed: URL;
  try {
    parsed = new URL(migrationUrl);
  } catch {
    throw new Error('Migration database URL must be a valid PostgreSQL URL.');
  }
  if (
    !['postgresql:', 'postgres:'].includes(parsed.protocol) ||
    !parsed.hostname ||
    !parsed.pathname.slice(1)
  ) {
    throw new Error('Migration database URL must identify a PostgreSQL host and database.');
  }
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  ...(migrationUrl ? { datasource: { url: migrationUrl } } : {}),
});

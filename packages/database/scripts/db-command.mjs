import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const packageDirectory = resolve(fileURLToPath(new URL('..', import.meta.url)));
const repositoryDirectory = resolve(packageDirectory, '../..');
const localEnvironmentFile = resolve(repositoryDirectory, 'infra/.env');

if (existsSync(localEnvironmentFile)) {
  process.loadEnvFile(localEnvironmentFile);
}

const [command, ...providedArguments] = process.argv.slice(2);
const allowedCommands = new Set(['create', 'status', 'up']);

if (!allowedCommands.has(command)) {
  throw new Error('Supported database commands are: create, status, up.');
}

if (command === 'create') {
  const migrationName = providedArguments[0];
  if (!migrationName || !/^[a-z][a-z0-9_-]*$/.test(migrationName)) {
    throw new Error(
      'Provide a migration name using lowercase letters, digits, dashes, or underscores.',
    );
  }
} else {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error(
      'DATABASE_URL is required. Copy infra/.env.example to infra/.env or provide DATABASE_URL explicitly.',
    );
  }

  const parsedDatabaseUrl = new URL(databaseUrl);
  if (!['postgres:', 'postgresql:'].includes(parsedDatabaseUrl.protocol)) {
    throw new Error('DATABASE_URL must use the postgres:// or postgresql:// scheme.');
  }
  if (!parsedDatabaseUrl.hostname || !parsedDatabaseUrl.pathname.slice(1)) {
    throw new Error('DATABASE_URL must include an explicit PostgreSQL host and database name.');
  }

  console.log(
    `PostgreSQL target: ${parsedDatabaseUrl.hostname}:${parsedDatabaseUrl.port || '5432'}${parsedDatabaseUrl.pathname}`,
  );
}

const migrationCli = resolve(repositoryDirectory, 'node_modules/.bin/node-pg-migrate');
const migrationArguments = [command, ...providedArguments];

if (command === 'create') {
  migrationArguments.push(
    '--migrations-dir',
    'migrations',
    '--migration-file-language',
    'sql',
    '--migration-filename-format',
    'utc',
  );
} else {
  migrationArguments.push(
    '--migrations-dir',
    'migrations',
    '--schema',
    'public',
    '--migrations-schema',
    'public',
  );
  if (command === 'up') {
    migrationArguments.push(
      '--single-transaction',
      '--advisory-lock-mode',
      'fail',
      '--check-order',
    );
  }
}

const result = spawnSync(process.execPath, [migrationCli, ...migrationArguments], {
  cwd: packageDirectory,
  env: process.env,
  stdio: 'inherit',
});

if (result.error) {
  throw result.error;
}
process.exitCode = result.status ?? 1;

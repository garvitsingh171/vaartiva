import { readFile } from 'node:fs/promises';
import pg from 'pg';

const raw = process.env.TEST_DATABASE_URL;
if (!raw) throw new Error('TEST_DATABASE_URL is required for disposable database tests.');
const url = new URL(raw);
if (
  !['postgresql:', 'postgres:'].includes(url.protocol) ||
  !['127.0.0.1', 'localhost', '::1'].includes(url.hostname) ||
  !decodeURIComponent(url.pathname.slice(1)).endsWith('_test')
) {
  throw new Error('Role test setup requires a local database ending in _test.');
}
const client = new pg.Client({ connectionString: url.toString() });
try {
  await client.connect();
  await client.query(
    await readFile(new URL('../../../infra/postgres/provision-roles.sql', import.meta.url), 'utf8'),
  );
} finally {
  await client.end();
}

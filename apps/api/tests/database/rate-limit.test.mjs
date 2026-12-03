import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';
import { createDatabaseClient } from '../../dist/database/client.js';
import { enforceRateLimit } from '../../dist/modules/access/rate-limit.js';

const base = new URL(process.env.TEST_DATABASE_URL ?? '');
if (
  !['localhost', '127.0.0.1', '::1'].includes(base.hostname) ||
  !base.pathname.endsWith('_test')
) {
  throw new Error('Rate-limit tests require a local _test database.');
}

test('fixed access windows reset despite continuing and rejected attempts', async () => {
  const name = `vrt030_limit_${randomBytes(8).toString('hex')}`;
  const isolated = new URL(base);
  isolated.pathname = `/${name}`;
  const admin = new pg.Client({ connectionString: base.toString() });
  await admin.connect();
  let database;
  try {
    await admin.query(`CREATE DATABASE "${name}"`);
    const migration = spawnSync('bun', ['run', 'db:migrate:deploy'], {
      cwd: new URL('../../../..', import.meta.url),
      env: {
        ...process.env,
        DATABASE_URL: isolated.toString(),
        MIGRATION_DATABASE_URL: isolated.toString(),
      },
      encoding: 'utf8',
      timeout: 60_000,
    });
    assert.equal(
      migration.status,
      0,
      `${migration.stdout}${migration.stderr}`.replaceAll(isolated.toString(), '[redacted]'),
    );
    database = createDatabaseClient(isolated.toString());
    const key = 'fixed-window-regression';
    await enforceRateLimit(database, key, 60_000, 2);
    const first = await database.rateLimit.findUniqueOrThrow({ where: { key: `access:${key}` } });
    await enforceRateLimit(database, key, 60_000, 2);
    await assert.rejects(
      enforceRateLimit(database, key, 60_000, 2),
      (error) => error.status === 429,
    );
    const denied = await database.rateLimit.findUniqueOrThrow({ where: { key: `access:${key}` } });
    assert.equal(denied.count, 3);
    assert.equal(denied.lastRequest, first.lastRequest, 'attempts must not extend the window');
    await database.rateLimit.update({
      where: { key: `access:${key}` },
      data: { lastRequest: first.lastRequest - 60_001n },
    });
    await enforceRateLimit(database, key, 60_000, 2);
    const renewed = await database.rateLimit.findUniqueOrThrow({ where: { key: `access:${key}` } });
    assert.equal(renewed.count, 1);
    assert.ok(renewed.lastRequest > first.lastRequest - 60_001n);

    const parallelKey = 'concurrent-window-regression';
    const results = await Promise.allSettled(
      Array.from({ length: 20 }, () => enforceRateLimit(database, parallelKey, 60_000, 5)),
    );
    assert.equal(results.filter((result) => result.status === 'fulfilled').length, 5);
    assert.equal(
      results.filter((result) => result.status === 'rejected' && result.reason.status === 429)
        .length,
      15,
    );
    const parallel = await database.rateLimit.findUniqueOrThrow({
      where: { key: `access:${parallelKey}` },
    });
    assert.equal(parallel.count, 6, 'rejected attempts remain capped within a window');
  } finally {
    if (database) await database.$disconnect();
    await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.end();
  }
});

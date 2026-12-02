import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import {
  createDatabaseClient,
  disconnectDatabase,
  getDatabaseClient,
} from '../../dist/database/client.js';

const { Client } = pg;
const packageDirectory = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const prismaBinary = resolve(packageDirectory, 'node_modules/.bin/prisma');

function safeTestUrl(value) {
  if (!value) throw new Error('TEST_DATABASE_URL is required; tests never use DATABASE_URL.');
  const url = new URL(value);
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (
    !['postgresql:', 'postgres:'].includes(url.protocol) ||
    !['localhost', '127.0.0.1', '::1'].includes(host) ||
    !decodeURIComponent(url.pathname.slice(1)).endsWith('_test')
  ) {
    throw new Error('TEST_DATABASE_URL must identify a local database ending in _test.');
  }
  return url;
}

function runPrisma(args, databaseUrl) {
  const result = invokePrisma(args, databaseUrl);
  assert.equal(
    result.status,
    0,
    `Prisma ${args.join(' ')} failed: ${`${result.stdout}${result.stderr}`.replaceAll(databaseUrl, '[redacted]')}`,
  );
}

function invokePrisma(args, databaseUrl) {
  return spawnSync(prismaBinary, args, {
    cwd: packageDirectory,
    env: { ...process.env, DATABASE_URL: databaseUrl, MIGRATION_DATABASE_URL: databaseUrl },
    encoding: 'utf8',
    timeout: 60_000,
  });
}

async function rejectsCode(promise, code) {
  await assert.rejects(promise, (error) => error.code === code);
}

test('Prisma migrations and PostgreSQL constraints in an isolated database', async () => {
  const testUrl = safeTestUrl(process.env.TEST_DATABASE_URL);
  const name = `vrt024_test_${randomBytes(8).toString('hex')}`;
  const isolatedUrl = new URL(testUrl);
  isolatedUrl.pathname = `/${name}`;
  const admin = new Client({ connectionString: testUrl.toString() });
  let db;
  let prisma;
  let created = false;
  await admin.connect();
  try {
    await admin.query(`CREATE DATABASE "${name}"`);
    created = true;
    runPrisma(['migrate', 'deploy'], isolatedUrl.toString());
    runPrisma(['migrate', 'deploy'], isolatedUrl.toString());
    runPrisma(['migrate', 'status'], isolatedUrl.toString());
    runPrisma(
      [
        'migrate',
        'diff',
        '--from-config-datasource',
        '--to-schema',
        'prisma/schema.prisma',
        '--exit-code',
      ],
      isolatedUrl.toString(),
    );
    db = new Client({ connectionString: isolatedUrl.toString() });
    await db.connect();
    prisma = createDatabaseClient(isolatedUrl.toString());
    assert.equal(await prisma.user.count(), 0);
    const priorRuntimeUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL = isolatedUrl.toString();
    try {
      assert.strictEqual(getDatabaseClient(), getDatabaseClient());
      assert.equal(await getDatabaseClient().user.count(), 0);
    } finally {
      await disconnectDatabase();
      if (priorRuntimeUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = priorRuntimeUrl;
    }
    const owner = await prisma.user.create({
      data: { email: 'owner@example.test', displayName: 'Owner' },
    });
    const member = await prisma.user.create({
      data: { email: 'member@example.test', displayName: 'Member' },
    });
    await rejectsCode(
      db.query(
        "INSERT INTO users (email, display_name) VALUES (' OWNER@EXAMPLE.TEST ', 'Duplicate')",
      ),
      '23505',
    );
    await rejectsCode(
      db.query("INSERT INTO users (email, display_name) VALUES ('blank@example.test', '  ')"),
      '23514',
    );

    const tables = await db.query(
      "SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename IN ('users','workspaces','workspace_members','meetings','meeting_participants') ORDER BY tablename",
    );
    assert.deepEqual(
      tables.rows.map((r) => r.tablename),
      ['meeting_participants', 'meetings', 'users', 'workspace_members', 'workspaces'],
    );
    const history = await db.query(
      'SELECT count(*)::int AS count FROM _prisma_migrations WHERE finished_at IS NOT NULL',
    );
    assert.equal(history.rows[0].count, 3);
    const appliedMigration = await db.query(
      'SELECT checksum FROM _prisma_migrations WHERE migration_name=$1 AND finished_at IS NOT NULL',
      ['20261201000000_init_core_schema'],
    );
    const migrationSql = readFileSync(
      join(packageDirectory, 'prisma/migrations/20261201000000_init_core_schema/migration.sql'),
    );
    assert.equal(
      appliedMigration.rows[0].checksum,
      createHash('sha256').update(migrationSql).digest('hex'),
    );
    const indexes = await db.query(
      "SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND indexname IN ('users_email_normalized_uq', 'workspace_members_one_active_user_uq')",
    );
    assert.equal(indexes.rowCount, 2);
    assert.equal(
      (await db.query("SELECT 1 FROM pg_extension WHERE extname = 'vector'")).rowCount,
      1,
    );

    await db.query('BEGIN');
    const workspaceId = (await db.query("INSERT INTO workspaces (name) VALUES ('A') RETURNING id"))
      .rows[0].id;
    const ownerMembershipId = (
      await db.query(
        "INSERT INTO workspace_members (workspace_id,user_id,role) VALUES ($1,$2,'OWNER') RETURNING id",
        [workspaceId, owner.id],
      )
    ).rows[0].id;
    await db.query('COMMIT');
    const memberMembershipId = (
      await db.query(
        "INSERT INTO workspace_members (workspace_id,user_id,role) VALUES ($1,$2,'MEMBER') RETURNING id",
        [workspaceId, member.id],
      )
    ).rows[0].id;
    await db.query('BEGIN');
    const secondWorkspaceId = (
      await db.query("INSERT INTO workspaces (name) VALUES ('B') RETURNING id")
    ).rows[0].id;
    const secondWorkspaceMembershipId = (
      await db.query(
        "INSERT INTO workspace_members (workspace_id,user_id,role) VALUES ($1,$2,'OWNER') RETURNING id",
        [secondWorkspaceId, member.id],
      )
    ).rows[0].id;
    await db.query('COMMIT');
    await rejectsCode(
      db.query(
        "INSERT INTO workspace_members (workspace_id,user_id,role) VALUES ($1,$2,'MEMBER')",
        [workspaceId, member.id],
      ),
      '23505',
    );
    await rejectsCode(
      db.query("INSERT INTO workspace_members (workspace_id,user_id,role) VALUES ($1,$2,'GUEST')", [
        workspaceId,
        member.id,
      ]),
      '22P02',
    );
    await rejectsCode(
      db.query(
        "INSERT INTO workspace_members (workspace_id,user_id,role) VALUES ($1,gen_random_uuid(),'MEMBER')",
        [workspaceId],
      ),
      '23503',
    );
    await rejectsCode(
      db.query('UPDATE workspace_members SET removed_at=clock_timestamp() WHERE id=$1', [
        ownerMembershipId,
      ]),
      '23514',
    );

    const meetingId = (
      await db.query(
        "INSERT INTO meetings (workspace_id,created_by_membership_id,title) VALUES ($1,$2,'Meeting') RETURNING id",
        [workspaceId, ownerMembershipId],
      )
    ).rows[0].id;
    await rejectsCode(
      db.query(
        "INSERT INTO meetings (workspace_id,created_by_membership_id,title) VALUES (gen_random_uuid(),$1,'Wrong tenant')",
        [ownerMembershipId],
      ),
      '23503',
    );
    await rejectsCode(
      db.query(
        "INSERT INTO meetings (workspace_id,created_by_membership_id,title) VALUES ($1,$2,'Wrong creator')",
        [workspaceId, secondWorkspaceMembershipId],
      ),
      '23503',
    );
    await rejectsCode(
      db.query(
        "INSERT INTO meetings (workspace_id,created_by_membership_id,title,status) VALUES ($1,$2,'Invalid','PAUSED')",
        [workspaceId, ownerMembershipId],
      ),
      '22P02',
    );
    await rejectsCode(
      db.query("UPDATE meetings SET status='ENDED' WHERE id=$1", [meetingId]),
      '23514',
    );
    await db.query(
      "UPDATE meetings SET status='IN_PROGRESS',started_at=clock_timestamp() WHERE id=$1",
      [meetingId],
    );
    await rejectsCode(
      db.query(
        "UPDATE meetings SET status='ENDED',ended_at=started_at-interval '1 second' WHERE id=$1",
        [meetingId],
      ),
      '23514',
    );

    await db.query(
      "INSERT INTO meeting_participants (workspace_id,meeting_id,workspace_member_id,role) VALUES ($1,$2,$3,'PARTICIPANT')",
      [workspaceId, meetingId, memberMembershipId],
    );
    await rejectsCode(
      db.query(
        "INSERT INTO meeting_participants (workspace_id,meeting_id,workspace_member_id,role) VALUES ($1,$2,$3,'PARTICIPANT')",
        [workspaceId, meetingId, memberMembershipId],
      ),
      '23505',
    );
    await rejectsCode(
      db.query(
        "INSERT INTO meeting_participants (workspace_id,meeting_id,workspace_member_id,role) VALUES ($1,$2,$3,'INVITED_GUEST')",
        [workspaceId, meetingId, ownerMembershipId],
      ),
      '22P02',
    );
    await rejectsCode(
      db.query(
        "INSERT INTO meeting_participants (workspace_id,meeting_id,workspace_member_id,role) VALUES ($1,$2,$3,'PARTICIPANT')",
        [workspaceId, meetingId, secondWorkspaceMembershipId],
      ),
      '23503',
    );
    await rejectsCode(db.query('DELETE FROM meetings WHERE id=$1', [meetingId]), '23503');
    await rejectsCode(
      db.query('DELETE FROM workspace_members WHERE id=$1', [memberMembershipId]),
      '55000',
    );
    await db.query('UPDATE workspace_members SET removed_at=clock_timestamp() WHERE id=$1', [
      memberMembershipId,
    ]);
    const secondMeetingId = (
      await db.query(
        "INSERT INTO meetings (workspace_id,created_by_membership_id,title) VALUES ($1,$2,'Later') RETURNING id",
        [workspaceId, ownerMembershipId],
      )
    ).rows[0].id;
    await rejectsCode(
      db.query(
        "INSERT INTO meeting_participants (workspace_id,meeting_id,workspace_member_id,role) VALUES ($1,$2,$3,'PARTICIPANT')",
        [workspaceId, secondMeetingId, memberMembershipId],
      ),
      '23514',
    );
    assert.equal(
      (await db.query('SELECT 1 FROM meeting_participants WHERE meeting_id=$1', [meetingId]))
        .rowCount,
      1,
      'revocation preserves earlier participation',
    );
    const before = (await db.query('SELECT updated_at FROM users WHERE id=$1', [owner.id])).rows[0]
      .updated_at;
    await db.query('SELECT pg_sleep(0.02)');
    await db.query("UPDATE users SET display_name='Updated' WHERE id=$1", [owner.id]);
    const after = (await db.query('SELECT updated_at FROM users WHERE id=$1', [owner.id])).rows[0]
      .updated_at;
    assert.ok(after > before);
  } finally {
    if (prisma) await prisma.$disconnect();
    if (db) await db.end();
    if (created) await admin.query(`DROP DATABASE "${name}"`);
    await admin.end();
  }
});

test('API-owned migration path recognizes history applied from the former package layout', async () => {
  const testUrl = safeTestUrl(process.env.TEST_DATABASE_URL);
  const name = `vrt024_test_${randomBytes(8).toString('hex')}`;
  const isolatedUrl = new URL(testUrl);
  isolatedUrl.pathname = `/${name}`;
  const fixture = mkdtempSync(join(tmpdir(), 'vaartiva-previous-layout-'));
  const migrationName = '20261201000000_init_core_schema';
  const migrationDirectory = join(fixture, 'migrations', migrationName);
  mkdirSync(migrationDirectory, { recursive: true });
  const migrationSource = join(packageDirectory, 'prisma/migrations');
  writeFileSync(
    join(migrationDirectory, 'migration.sql'),
    readFileSync(join(migrationSource, migrationName, 'migration.sql')),
  );
  writeFileSync(
    join(fixture, 'migrations', 'migration_lock.toml'),
    readFileSync(join(migrationSource, 'migration_lock.toml')),
  );
  writeFileSync(
    join(fixture, 'prisma.config.ts'),
    `export default { schema: ${JSON.stringify(join(packageDirectory, 'prisma/schema.prisma'))}, migrations: { path: ${JSON.stringify(join(fixture, 'migrations'))} }, datasource: { url: process.env.DATABASE_URL } };\n`,
  );
  const admin = new Client({ connectionString: testUrl.toString() });
  let created = false;
  await admin.connect();
  try {
    await admin.query(`CREATE DATABASE "${name}"`);
    created = true;
    runPrisma(
      ['migrate', 'deploy', '--config', join(fixture, 'prisma.config.ts')],
      isolatedUrl.toString(),
    );
    const legacy = new Client({ connectionString: isolatedUrl.toString() });
    await legacy.connect();
    let legacyId;
    let legacyWorkspaceId;
    try {
      await legacy.query('BEGIN');
      legacyId = (
        await legacy.query(
          "INSERT INTO users (email, display_name) VALUES ('legacy@example.test', 'Legacy Member') RETURNING id",
        )
      ).rows[0].id;
      const workspaceId = (
        await legacy.query(
          "INSERT INTO workspaces (name) VALUES ('Existing workspace') RETURNING id",
        )
      ).rows[0].id;
      legacyWorkspaceId = workspaceId;
      await legacy.query(
        "INSERT INTO workspace_members (workspace_id,user_id,role) VALUES ($1,$2,'OWNER')",
        [workspaceId, legacyId],
      );
      await legacy.query('COMMIT');
    } finally {
      await legacy.end();
    }
    runPrisma(['migrate', 'deploy'], isolatedUrl.toString());
    runPrisma(['migrate', 'status'], isolatedUrl.toString());
    const db = new Client({ connectionString: isolatedUrl.toString() });
    await db.connect();
    try {
      const preserved = await db.query(
        'SELECT u.email_verified, u.theme, u.timezone, count(wm.id)::int AS memberships FROM users u JOIN workspace_members wm ON wm.user_id=u.id WHERE u.id=$1 GROUP BY u.id',
        [legacyId],
      );
      assert.deepEqual(preserved.rows[0], {
        email_verified: false,
        theme: 'SYSTEM',
        timezone: 'UTC',
        memberships: 1,
      });
      assert.equal(
        (
          await db.query('SELECT count(*)::int AS count FROM auth_accounts WHERE user_id=$1', [
            legacyId,
          ])
        ).rows[0].count,
        0,
      );
      assert.equal(
        (await db.query('SELECT type FROM workspaces WHERE id=$1', [legacyWorkspaceId])).rows[0]
          .type,
        'ORGANIZATION',
      );
      const history = await db.query(
        'SELECT migration_name, checksum FROM _prisma_migrations ORDER BY migration_name',
      );
      assert.equal(history.rowCount, 3);
      assert.equal(history.rows[0].migration_name, migrationName);
      assert.equal(
        history.rows[0].checksum,
        createHash('sha256')
          .update(readFileSync(join(migrationSource, migrationName, 'migration.sql')))
          .digest('hex'),
      );
    } finally {
      await db.end();
    }
  } finally {
    if (created) await admin.query(`DROP DATABASE "${name}"`);
    await admin.end();
    rmSync(fixture, { recursive: true, force: true });
  }
});

test('an invalid Prisma migration fails and records an unfinished history entry', async () => {
  const testUrl = safeTestUrl(process.env.TEST_DATABASE_URL);
  const name = `vrt024_test_${randomBytes(8).toString('hex')}`;
  const isolatedUrl = new URL(testUrl);
  isolatedUrl.pathname = `/${name}`;
  const fixture = mkdtempSync(join(tmpdir(), 'vaartiva-invalid-migration-'));
  const migrationDirectory = join(fixture, 'migrations', '20261201010000_invalid_fixture');
  mkdirSync(migrationDirectory, { recursive: true });
  writeFileSync(
    join(migrationDirectory, 'migration.sql'),
    'SELECT missing_migration_fixture_function();\n',
  );
  writeFileSync(
    join(fixture, 'prisma.config.ts'),
    `export default { schema: ${JSON.stringify(resolve(packageDirectory, 'prisma/schema.prisma'))}, migrations: { path: ${JSON.stringify(join(fixture, 'migrations'))} }, datasource: { url: process.env.DATABASE_URL } };\n`,
  );
  const admin = new Client({ connectionString: testUrl.toString() });
  let db;
  let created = false;
  await admin.connect();
  try {
    await admin.query(`CREATE DATABASE "${name}"`);
    created = true;
    const result = invokePrisma(
      ['migrate', 'deploy', '--config', join(fixture, 'prisma.config.ts')],
      isolatedUrl.toString(),
    );
    assert.notEqual(result.status, 0);
    assert.match(`${result.stdout}${result.stderr}`, /missing_migration_fixture_function|P3018/);
    db = new Client({ connectionString: isolatedUrl.toString() });
    await db.connect();
    const history = await db.query(
      'SELECT count(*)::int AS count FROM _prisma_migrations WHERE finished_at IS NULL',
    );
    assert.equal(history.rows[0].count, 1);
  } finally {
    if (db) await db.end();
    if (created) await admin.query(`DROP DATABASE "${name}"`);
    await admin.end();
    rmSync(fixture, { recursive: true, force: true });
  }
});

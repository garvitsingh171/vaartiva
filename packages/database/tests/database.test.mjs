import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import pg from 'pg';
import { runner } from 'node-pg-migrate';
import { fileURLToPath } from 'node:url';

const { Client } = pg;
const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const repositoryDirectory = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const migrationDirectory = resolve(repositoryDirectory, 'packages/database/migrations');
const fixtureDirectory = resolve(repositoryDirectory, 'packages/database/tests/fixtures');

function getSafeTestUrl(value) {
  if (!value) {
    throw new Error(
      'TEST_DATABASE_URL is required; database tests never fall back to DATABASE_URL.',
    );
  }

  const url = new URL(value);
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  const databaseName = decodeURIComponent(url.pathname.slice(1));
  if (!['localhost', '127.0.0.1', '::1'].includes(hostname) || !databaseName.endsWith('_test')) {
    throw new Error(
      'TEST_DATABASE_URL must target localhost and a database whose name ends in _test.',
    );
  }
  return value;
}

const safeTestDatabaseUrl = getSafeTestUrl(testDatabaseUrl);

function schemaName() {
  return `vrt024_test_${randomBytes(6).toString('hex')}`;
}

function quoteGeneratedIdentifier(identifier) {
  assert.match(identifier, /^vrt024_test_[a-f0-9]+$/);
  return `"${identifier}"`;
}

async function createSchema(client, schema) {
  await client.query(`CREATE SCHEMA ${quoteGeneratedIdentifier(schema)}`);
}

function runMigrations({ databaseUrl, schema, directory = migrationDirectory }) {
  return runner({
    databaseUrl,
    dir: directory,
    direction: 'up',
    schema,
    migrationsTable: 'pgmigrations',
    checkOrder: true,
    singleTransaction: true,
    advisoryLockMode: 'fail',
  });
}

test('core migrations and PostgreSQL constraints behave as documented', async () => {
  const administrativeClient = new Client({ connectionString: safeTestDatabaseUrl });
  await administrativeClient.connect();
  const temporaryDatabase = schemaName();
  let temporaryDatabaseCreated = false;
  let client;
  let clientConnected = false;
  let isolatedDatabaseUrl;
  const schema = schemaName();
  const failureSchema = schemaName();
  const concurrentSchema = schemaName();

  try {
    await administrativeClient.query(
      `CREATE DATABASE ${quoteGeneratedIdentifier(temporaryDatabase)}`,
    );
    temporaryDatabaseCreated = true;

    const isolatedUrl = new URL(safeTestDatabaseUrl);
    isolatedUrl.pathname = `/${temporaryDatabase}`;
    isolatedDatabaseUrl = isolatedUrl.toString();
    client = new Client({ connectionString: isolatedDatabaseUrl });
    await client.connect();
    clientConnected = true;
    for (const candidate of [schema, failureSchema, concurrentSchema]) {
      await createSchema(client, candidate);
    }

    await runMigrations({ databaseUrl: isolatedDatabaseUrl, schema });
    await runMigrations({ databaseUrl: isolatedDatabaseUrl, schema });

    const migrationCount = await client.query(
      `SELECT count(*)::integer AS count FROM ${quoteGeneratedIdentifier(schema)}.pgmigrations`,
    );
    assert.equal(migrationCount.rows[0].count, 1, 'a second migration run should be a no-op');

    const tableNames = await client.query(
      `SELECT tablename FROM pg_tables WHERE schemaname = $1 ORDER BY tablename`,
      [schema],
    );
    assert.deepEqual(
      tableNames.rows.map(({ tablename }) => tablename).filter((name) => name !== 'pgmigrations'),
      ['meeting_participants', 'meetings', 'users', 'workspace_members', 'workspaces'],
    );

    const extension = await client.query(`SELECT 1 FROM pg_extension WHERE extname = 'vector'`);
    assert.equal(extension.rowCount, 1, 'the pgvector extension should be installed by migration');

    const insertUser = async (email, displayName = 'Test user') => {
      const result = await client.query(
        `INSERT INTO ${quoteGeneratedIdentifier(schema)}.users (email, display_name)
         VALUES ($1, $2) RETURNING id, created_at, updated_at`,
        [email, displayName],
      );
      return result.rows[0];
    };

    const ownerUser = await insertUser('owner@example.test', 'Workspace owner');
    const memberUser = await insertUser('member@example.test', 'Workspace member');
    const secondOwnerUser = await insertUser('second-owner@example.test', 'Second owner');
    assert.ok(ownerUser.id);
    assert.ok(ownerUser.created_at instanceof Date);
    assert.ok(ownerUser.updated_at instanceof Date);
    await client.query('SELECT pg_sleep(0.01)');
    await client.query(
      `UPDATE ${quoteGeneratedIdentifier(schema)}.users
       SET display_name = 'Updated owner' WHERE id = $1`,
      [ownerUser.id],
    );
    const updatedUser = await client.query(
      `SELECT updated_at FROM ${quoteGeneratedIdentifier(schema)}.users WHERE id = $1`,
      [ownerUser.id],
    );
    assert.ok(updatedUser.rows[0].updated_at > ownerUser.updated_at);

    await assert.rejects(
      client.query(
        `INSERT INTO ${quoteGeneratedIdentifier(schema)}.users (email, display_name)
         VALUES ('OWNER@EXAMPLE.TEST', 'Duplicate')`,
      ),
      (error) => error.code === '23505',
    );
    await assert.rejects(
      client.query(
        `INSERT INTO ${quoteGeneratedIdentifier(schema)}.users (email, display_name)
         VALUES ('blank@example.test', '   ')`,
      ),
      (error) => error.code === '23514',
    );

    await client.query('BEGIN');
    const workspaceInsert = await client.query(
      `INSERT INTO ${quoteGeneratedIdentifier(schema)}.workspaces (name)
       VALUES ('Core test workspace') RETURNING id`,
    );
    const workspaceId = workspaceInsert.rows[0].id;
    const ownerMembershipInsert = await client.query(
      `INSERT INTO ${quoteGeneratedIdentifier(schema)}.workspace_members (workspace_id, user_id, role)
       VALUES ($1, $2, 'OWNER') RETURNING id`,
      [workspaceId, ownerUser.id],
    );
    const ownerMembershipId = ownerMembershipInsert.rows[0].id;
    await client.query('COMMIT');
    const memberMembershipInsert = await client.query(
      `INSERT INTO ${quoteGeneratedIdentifier(schema)}.workspace_members (workspace_id, user_id, role)
       VALUES ($1, $2, 'MEMBER') RETURNING id`,
      [workspaceId, memberUser.id],
    );
    const revokedMembershipId = memberMembershipInsert.rows[0].id;

    await assert.rejects(
      client.query(
        `INSERT INTO ${quoteGeneratedIdentifier(schema)}.workspace_members (workspace_id, user_id, role)
         VALUES ($1, $2, 'MEMBER')`,
        [workspaceId, memberUser.id],
      ),
      (error) => error.code === '23505',
    );
    await assert.rejects(
      client.query(
        `INSERT INTO ${quoteGeneratedIdentifier(schema)}.workspace_members (workspace_id, user_id, role)
         VALUES ($1, $2, 'GUEST')`,
        [workspaceId, secondOwnerUser.id],
      ),
      (error) => error.code === '23514',
    );
    await assert.rejects(
      client.query(
        `INSERT INTO ${quoteGeneratedIdentifier(schema)}.workspace_members (workspace_id, user_id, role)
         VALUES ($1, gen_random_uuid(), 'MEMBER')`,
        [workspaceId],
      ),
      (error) => error.code === '23503',
    );
    await client.query(
      `UPDATE ${quoteGeneratedIdentifier(schema)}.workspace_members
       SET removed_at = clock_timestamp() WHERE id = $1`,
      [revokedMembershipId],
    );
    await assert.rejects(
      client.query(
        `INSERT INTO ${quoteGeneratedIdentifier(schema)}.meetings
           (workspace_id, created_by_membership_id, title)
         VALUES ($1, $2, 'Revoked creator')`,
        [workspaceId, revokedMembershipId],
      ),
      (error) => error.code === '23514',
    );
    const rejoinedMembership = await client.query(
      `INSERT INTO ${quoteGeneratedIdentifier(schema)}.workspace_members (workspace_id, user_id, role)
       VALUES ($1, $2, 'MEMBER') RETURNING id`,
      [workspaceId, memberUser.id],
    );
    const memberMembershipId = rejoinedMembership.rows[0].id;
    await assert.rejects(
      client.query(
        `INSERT INTO ${quoteGeneratedIdentifier(schema)}.workspace_members (workspace_id, user_id, role)
         VALUES (gen_random_uuid(), $1, 'MEMBER')`,
        [secondOwnerUser.id],
      ),
      (error) => error.code === '23503',
    );

    await client.query('BEGIN');
    const secondWorkspaceInsert = await client.query(
      `INSERT INTO ${quoteGeneratedIdentifier(schema)}.workspaces (name) VALUES ('Second workspace') RETURNING id`,
    );
    const secondWorkspaceId = secondWorkspaceInsert.rows[0].id;
    const secondWorkspaceOwnerInsert = await client.query(
      `INSERT INTO ${quoteGeneratedIdentifier(schema)}.workspace_members (workspace_id, user_id, role)
       VALUES ($1, $2, 'OWNER') RETURNING id`,
      [secondWorkspaceId, secondOwnerUser.id],
    );
    const secondWorkspaceOwnerId = secondWorkspaceOwnerInsert.rows[0].id;
    await client.query('COMMIT');

    const meetingInsert = await client.query(
      `INSERT INTO ${quoteGeneratedIdentifier(schema)}.meetings
         (workspace_id, created_by_membership_id, title, scheduled_at)
       VALUES ($1, $2, 'Foundational meeting', transaction_timestamp() + interval '1 day')
       RETURNING id, status, created_at`,
      [workspaceId, ownerMembershipId],
    );
    const meetingId = meetingInsert.rows[0].id;
    assert.equal(meetingInsert.rows[0].status, 'SCHEDULED');
    assert.ok(meetingInsert.rows[0].created_at instanceof Date);

    await assert.rejects(
      client.query(
        `INSERT INTO ${quoteGeneratedIdentifier(schema)}.meetings
           (workspace_id, created_by_membership_id, title)
         VALUES ($1, $2, 'Wrong workspace creator')`,
        [workspaceId, secondWorkspaceOwnerId],
      ),
      (error) => error.code === '23503',
    );
    await assert.rejects(
      client.query(
        `INSERT INTO ${quoteGeneratedIdentifier(schema)}.meetings
           (workspace_id, created_by_membership_id, title, status)
         VALUES ($1, $2, 'Unknown status', 'PAUSED')`,
        [workspaceId, ownerMembershipId],
      ),
      (error) => error.code === '23514',
    );

    await client.query(
      `UPDATE ${quoteGeneratedIdentifier(schema)}.meetings
       SET status = 'IN_PROGRESS', started_at = transaction_timestamp()
       WHERE id = $1`,
      [meetingId],
    );
    await assert.rejects(
      client.query(
        `UPDATE ${quoteGeneratedIdentifier(schema)}.meetings
         SET status = 'ENDED', ended_at = started_at - interval '1 second'
         WHERE id = $1`,
        [meetingId],
      ),
      (error) => error.code === '23514',
    );
    await client.query(
      `UPDATE ${quoteGeneratedIdentifier(schema)}.meetings
       SET status = 'ENDED', ended_at = started_at + interval '1 second'
       WHERE id = $1`,
      [meetingId],
    );
    const cancelledMeeting = await client.query(
      `INSERT INTO ${quoteGeneratedIdentifier(schema)}.meetings
         (workspace_id, created_by_membership_id, title, status)
       VALUES ($1, $2, 'Cancelled meeting', 'CANCELLED') RETURNING id`,
      [workspaceId, ownerMembershipId],
    );
    await assert.rejects(
      client.query(
        `UPDATE ${quoteGeneratedIdentifier(schema)}.meetings
         SET status = 'CANCELLED', started_at = transaction_timestamp()
         WHERE id = $1`,
        [cancelledMeeting.rows[0].id],
      ),
      (error) => error.code === '23514',
    );

    const participantInsert = await client.query(
      `INSERT INTO ${quoteGeneratedIdentifier(schema)}.meeting_participants
         (workspace_id, meeting_id, workspace_member_id, role)
       VALUES ($1, $2, $3, 'PARTICIPANT') RETURNING id, created_at, updated_at`,
      [workspaceId, meetingId, memberMembershipId],
    );
    const participantId = participantInsert.rows[0].id;
    assert.ok(participantInsert.rows[0].created_at instanceof Date);
    await assert.rejects(
      client.query(`DELETE FROM ${quoteGeneratedIdentifier(schema)}.meetings WHERE id = $1`, [
        meetingId,
      ]),
      (error) => error.code === '23503',
      'meeting rows with retained participant history cannot be cascaded away',
    );
    await assert.rejects(
      client.query(
        `INSERT INTO ${quoteGeneratedIdentifier(schema)}.meeting_participants
           (workspace_id, meeting_id, workspace_member_id, role)
         VALUES ($1, $2, $3, 'PARTICIPANT')`,
        [workspaceId, meetingId, memberMembershipId],
      ),
      (error) => error.code === '23505',
    );
    await assert.rejects(
      client.query(
        `INSERT INTO ${quoteGeneratedIdentifier(schema)}.meeting_participants
           (workspace_id, meeting_id, workspace_member_id, role)
         VALUES ($1, $2, $3, 'INVITED_GUEST')`,
        [workspaceId, meetingId, ownerMembershipId],
      ),
      (error) => error.code === '23514',
    );
    await assert.rejects(
      client.query(
        `INSERT INTO ${quoteGeneratedIdentifier(schema)}.meeting_participants
           (workspace_id, meeting_id, workspace_member_id, role)
         VALUES ($1, $2, $3, 'PARTICIPANT')`,
        [workspaceId, meetingId, secondWorkspaceOwnerId],
      ),
      (error) => error.code === '23503',
    );
    await assert.rejects(
      client.query(
        `INSERT INTO ${quoteGeneratedIdentifier(schema)}.meeting_participants
           (workspace_id, meeting_id, workspace_member_id, role)
         VALUES ($1, $2, $3, 'PARTICIPANT')`,
        [workspaceId, meetingId, revokedMembershipId],
      ),
      (error) => error.code === '23514',
    );
    await assert.rejects(
      client.query(
        `INSERT INTO ${quoteGeneratedIdentifier(schema)}.meeting_participants
           (workspace_id, meeting_id, workspace_member_id, role)
         VALUES ($1, gen_random_uuid(), $2, 'PARTICIPANT')`,
        [workspaceId, memberMembershipId],
      ),
      (error) => error.code === '23503',
    );

    await client.query('SELECT pg_sleep(0.01)');
    await client.query(
      `UPDATE ${quoteGeneratedIdentifier(schema)}.meeting_participants
       SET role = 'CO_HOST' WHERE id = $1`,
      [participantId],
    );
    const updatedParticipant = await client.query(
      `SELECT updated_at FROM ${quoteGeneratedIdentifier(schema)}.meeting_participants WHERE id = $1`,
      [participantId],
    );
    assert.ok(updatedParticipant.rows[0].updated_at > participantInsert.rows[0].updated_at);

    await assert.rejects(
      client.query(
        `DELETE FROM ${quoteGeneratedIdentifier(schema)}.workspace_members WHERE id = $1`,
        [memberMembershipId],
      ),
      (error) => error.code === '55000',
    );
    await client.query(
      `UPDATE ${quoteGeneratedIdentifier(schema)}.workspace_members
       SET removed_at = clock_timestamp() WHERE id = $1`,
      [memberMembershipId],
    );
    const membershipAfterRevocation = await client.query(
      `INSERT INTO ${quoteGeneratedIdentifier(schema)}.workspace_members (workspace_id, user_id, role)
       VALUES ($1, $2, 'MEMBER') RETURNING id`,
      [workspaceId, memberUser.id],
    );
    assert.notEqual(membershipAfterRevocation.rows[0].id, memberMembershipId);

    await assert.rejects(
      client.query(
        `UPDATE ${quoteGeneratedIdentifier(schema)}.workspace_members
         SET removed_at = clock_timestamp() WHERE id = $1`,
        [ownerMembershipId],
      ),
      (error) => error.code === '23514',
      'a workspace cannot lose its only active owner',
    );
    const secondOwner = await insertUser('backup-owner@example.test', 'Backup owner');
    const secondOwnerMembership = await client.query(
      `INSERT INTO ${quoteGeneratedIdentifier(schema)}.workspace_members (workspace_id, user_id, role)
       VALUES ($1, $2, 'OWNER') RETURNING id`,
      [workspaceId, secondOwner.id],
    );
    await client.query(
      `UPDATE ${quoteGeneratedIdentifier(schema)}.workspace_members
       SET removed_at = clock_timestamp() WHERE id = $1`,
      [ownerMembershipId],
    );
    await assert.rejects(
      client.query(`DELETE FROM ${quoteGeneratedIdentifier(schema)}.workspaces WHERE id = $1`, [
        workspaceId,
      ]),
      (error) => error.code === '23503',
    );
    await assert.rejects(
      client.query(`DELETE FROM ${quoteGeneratedIdentifier(schema)}.users WHERE id = $1`, [
        memberUser.id,
      ]),
      (error) => error.code === '23503',
    );
    await assert.rejects(
      client.query(
        `UPDATE ${quoteGeneratedIdentifier(schema)}.workspace_members
         SET removed_at = clock_timestamp() WHERE id = $1`,
        [secondOwnerMembership.rows[0].id],
      ),
      (error) => error.code === '23514',
    );

    const concurrentOwnerOne = await insertUser(
      'concurrent-one@example.test',
      'Concurrent owner one',
    );
    const concurrentOwnerTwo = await insertUser(
      'concurrent-two@example.test',
      'Concurrent owner two',
    );
    await client.query('BEGIN');
    const concurrentWorkspaceResult = await client.query(
      `INSERT INTO ${quoteGeneratedIdentifier(schema)}.workspaces (name)
       VALUES ('Concurrent owner workspace') RETURNING id`,
    );
    const concurrentWorkspaceId = concurrentWorkspaceResult.rows[0].id;
    const concurrentOwnerMemberships = await client.query(
      `INSERT INTO ${quoteGeneratedIdentifier(schema)}.workspace_members (workspace_id, user_id, role)
       VALUES ($1, $2, 'OWNER'), ($1, $3, 'OWNER') RETURNING id`,
      [concurrentWorkspaceId, concurrentOwnerOne.id, concurrentOwnerTwo.id],
    );
    await client.query('COMMIT');

    const revokeOwner = async (membershipId) => {
      const contender = new Client({ connectionString: isolatedDatabaseUrl });
      await contender.connect();
      try {
        await contender.query('BEGIN');
        await contender.query(
          `UPDATE ${quoteGeneratedIdentifier(schema)}.workspace_members
           SET removed_at = clock_timestamp() WHERE id = $1`,
          [membershipId],
        );
        await contender.query('COMMIT');
      } catch (error) {
        await contender.query('ROLLBACK').catch(() => {});
        throw error;
      } finally {
        await contender.end();
      }
    };
    const concurrentOwnerRemovals = await Promise.allSettled(
      concurrentOwnerMemberships.rows.map(({ id }) => revokeOwner(id)),
    );
    assert.equal(concurrentOwnerRemovals.filter(({ status }) => status === 'fulfilled').length, 1);
    const rejectedOwnerRemoval = concurrentOwnerRemovals.find(
      ({ status }) => status === 'rejected',
    );
    assert.equal(rejectedOwnerRemoval.reason.code, '23514');
    const remainingOwnerCount = await client.query(
      `SELECT count(*)::integer AS count
       FROM ${quoteGeneratedIdentifier(schema)}.workspace_members
       WHERE workspace_id = $1 AND role = 'OWNER' AND removed_at IS NULL`,
      [concurrentWorkspaceId],
    );
    assert.equal(remainingOwnerCount.rows[0].count, 1);

    const failureArguments = [
      resolve(repositoryDirectory, 'node_modules/.bin/node-pg-migrate'),
      'up',
      '--migrations-dir',
      resolve(fixtureDirectory, 'invalid'),
      '--schema',
      failureSchema,
      '--migrations-schema',
      failureSchema,
    ];
    const failedMigration = spawnSync(process.execPath, failureArguments, {
      cwd: repositoryDirectory,
      env: { ...process.env, DATABASE_URL: isolatedDatabaseUrl },
      encoding: 'utf8',
    });
    assert.notEqual(failedMigration.status, 0, 'an invalid migration must make the CLI fail');
    assert.match(
      `${failedMigration.stdout}${failedMigration.stderr}`,
      /missing_migration_fixture_function/,
    );

    const concurrentResults = await Promise.allSettled([
      runMigrations({
        databaseUrl: isolatedDatabaseUrl,
        schema: concurrentSchema,
        directory: resolve(fixtureDirectory, 'concurrent'),
      }),
      runMigrations({
        databaseUrl: isolatedDatabaseUrl,
        schema: concurrentSchema,
        directory: resolve(fixtureDirectory, 'concurrent'),
      }),
    ]);
    assert.ok(concurrentResults.some(({ status }) => status === 'fulfilled'));
    const concurrencyFailures = concurrentResults.filter(({ status }) => status === 'rejected');
    assert.ok(concurrencyFailures.length <= 1);
    if (concurrencyFailures.length === 1) {
      assert.match(String(concurrencyFailures[0].reason), /lock|another migration/i);
    }
    const concurrentCount = await client.query(
      `SELECT count(*)::integer AS count
       FROM ${quoteGeneratedIdentifier(concurrentSchema)}.concurrent_migration_probe`,
    );
    const concurrentMigrationCount = await client.query(
      `SELECT count(*)::integer AS count FROM ${quoteGeneratedIdentifier(concurrentSchema)}.pgmigrations`,
    );
    assert.equal(concurrentCount.rows[0].count, 1);
    assert.equal(concurrentMigrationCount.rows[0].count, 1);
  } finally {
    try {
      if (clientConnected) {
        await client.end();
      } else if (client) {
        await client.end().catch(() => {});
      }
    } finally {
      try {
        if (temporaryDatabaseCreated) {
          await administrativeClient.query(
            `DROP DATABASE ${quoteGeneratedIdentifier(temporaryDatabase)}`,
          );
        }
      } finally {
        await administrativeClient.end();
      }
    }
  }
});

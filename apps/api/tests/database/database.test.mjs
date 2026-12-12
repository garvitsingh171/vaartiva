import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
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
const migrationCount = readdirSync(join(packageDirectory, 'prisma/migrations')).filter((name) =>
  /^\d{14}_/.test(name),
).length;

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

test('meeting migration upgrades historical roster and guest relationships in place', async () => {
  const testUrl = safeTestUrl(process.env.TEST_DATABASE_URL);
  const name = `vrt038_upgrade_${randomBytes(8).toString('hex')}`;
  const isolatedUrl = new URL(testUrl);
  isolatedUrl.pathname = `/${name}`;
  const admin = new Client({ connectionString: testUrl.toString() });
  const db = new Client({ connectionString: isolatedUrl.toString() });
  const migrations = join(packageDirectory, 'prisma/migrations');
  const current = '20261218000000_meeting_management';
  const userId = randomUUID();
  const sessionId = randomUUID();
  const workspaceId = randomUUID();
  const memberId = randomUUID();
  const meetingId = randomUUID();
  const guestInvitationId = randomUUID();
  const guestId = randomUUID();
  let created = false;
  await admin.connect();
  try {
    await admin.query(`CREATE DATABASE "${name}"`);
    created = true;
    await db.connect();
    for (const directory of readdirSync(migrations)
      .filter((item) => /^\d{14}_/.test(item))
      .sort()) {
      if (directory === current) break;
      await db.query(readFileSync(join(migrations, directory, 'migration.sql'), 'utf8'));
    }
    await db.query('BEGIN');
    await db.query('INSERT INTO users(id,email,display_name) VALUES ($1,$2,$3)', [
      userId,
      'historical-meeting@example.test',
      'Historical host',
    ]);
    await db.query(
      "INSERT INTO workspaces(id,name,type) VALUES ($1,'Historical organization','ORGANIZATION')",
      [workspaceId],
    );
    await db.query(
      "INSERT INTO workspace_members(id,workspace_id,user_id,role) VALUES ($1,$2,$3,'OWNER')",
      [memberId, workspaceId, userId],
    );
    await db.query(
      "INSERT INTO meetings(id,workspace_id,created_by_membership_id,title) VALUES ($1,$2,$3,'Historical room')",
      [meetingId, workspaceId, memberId],
    );
    await db.query(
      "INSERT INTO meeting_participants(workspace_id,meeting_id,workspace_member_id,role) VALUES ($1,$2,$3,'HOST')",
      [workspaceId, meetingId, memberId],
    );
    await db.query(
      "INSERT INTO guest_invitations(id,workspace_id,meeting_id,issued_by_membership_id,token_hash,expires_at) VALUES ($1,$2,$3,$4,$5,CURRENT_TIMESTAMP + interval '1 day')",
      [guestInvitationId, workspaceId, meetingId, memberId, 'a'.repeat(64)],
    );
    await db.query(
      "INSERT INTO guest_identities(id,workspace_id,meeting_id,invitation_id,display_name,status,expires_at,admitted_at,admitted_by_membership_id) VALUES ($1,$2,$3,$4,'Historical guest','ADMITTED',CURRENT_TIMESTAMP + interval '1 day',CURRENT_TIMESTAMP,$5)",
      [guestId, workspaceId, meetingId, guestInvitationId, memberId],
    );
    await db.query(
      "INSERT INTO meeting_participants(workspace_id,meeting_id,guest_identity_id,role) VALUES ($1,$2,$3,'PARTICIPANT')",
      [workspaceId, meetingId, guestId],
    );
    await db.query('COMMIT');
    await db.query(readFileSync(join(migrations, current, 'migration.sql'), 'utf8'));
    await db.query(
      readFileSync(join(migrations, '20261219000000_meeting_credentials', 'migration.sql'), 'utf8'),
    );
    await db.query(
      "INSERT INTO auth_sessions(id,user_id,token,expires_at) VALUES ($1,$2,$3,CURRENT_TIMESTAMP + interval '1 day')",
      [sessionId, userId, randomBytes(24).toString('hex')],
    );
    const meeting = (
      await db.query(
        'SELECT id,workspace_id,created_by_membership_id,version FROM meetings WHERE id = $1',
        [meetingId],
      )
    ).rows[0];
    assert.equal(meeting.id, meetingId);
    assert.equal(meeting.workspace_id, workspaceId);
    assert.equal(meeting.created_by_membership_id, memberId);
    assert.equal(meeting.version, 1);
    const legacyCredentials = (
      await db.query(
        'SELECT public_meeting_id,invitation_token_digest,requires_passcode,passcode_hash FROM meetings WHERE id=$1',
        [meetingId],
      )
    ).rows[0];
    assert.deepEqual(legacyCredentials, {
      public_meeting_id: null,
      invitation_token_digest: null,
      requires_passcode: false,
      passcode_hash: null,
    });
    assert.equal(
      (
        await db.query(
          'SELECT count(*)::int AS n FROM meeting_participants WHERE meeting_id = $1',
          [meetingId],
        )
      ).rows[0].n,
      2,
    );
    assert.equal(
      (await db.query('SELECT status FROM guest_identities WHERE id = $1', [guestId])).rows[0]
        .status,
      'ADMITTED',
    );
    await db.query('BEGIN');
    await db.query('SET LOCAL ROLE vaartiva_app');
    assert.equal(
      (await db.query('SELECT count(*)::int AS n FROM meetings WHERE id = $1', [meetingId])).rows[0]
        .n,
      0,
    );
    await db.query(
      "SELECT set_config('vaartiva.principal_kind','registered',true),set_config('vaartiva.user_id',$1,true),set_config('vaartiva.session_id',$2,true),set_config('vaartiva.guest_id','',true)",
      [userId, sessionId],
    );
    assert.equal(
      (await db.query('SELECT version FROM meetings WHERE id = $1', [meetingId])).rows[0].version,
      1,
    );
    assert.equal(
      (await db.query('SELECT vaartiva_meeting_role($1) AS role', [meetingId])).rows[0].role,
      'HOST',
    );
    await db.query('ROLLBACK');
    await db.query("UPDATE meetings SET title = 'Historical room edited' WHERE id = $1", [
      meetingId,
    ]);
    assert.equal(
      (await db.query('SELECT version FROM meetings WHERE id = $1', [meetingId])).rows[0].version,
      2,
    );
    await rejectsCode(
      db.query("UPDATE meetings SET status = 'ENDED' WHERE id = $1", [meetingId]),
      '23514',
    );
  } finally {
    await db.end().catch(() => {});
    if (created) await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.end();
  }
});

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
    const ownerSession = await prisma.session.create({
      data: {
        userId: owner.id,
        token: randomBytes(24).toString('hex'),
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    const exportId = randomUUID();
    const exportKey = `privacy-exports/${owner.id}/${exportId}/${randomUUID()}.zip`;
    await db.query('BEGIN');
    await db.query('SET LOCAL ROLE vaartiva_app');
    await db.query(
      "SELECT set_config('vaartiva.principal_kind','registered',true), set_config('vaartiva.user_id',$1,true), set_config('vaartiva.session_id',$2,true), set_config('vaartiva.guest_id','',true)",
      [owner.id, ownerSession.id],
    );
    assert.equal(
      (
        await db.query("SELECT vaartiva_issue_privacy_challenge('EXPORT',$1) AS issued", [
          'a'.repeat(64),
        ])
      ).rows[0].issued,
      true,
    );
    assert.equal(
      (
        await db.query("SELECT vaartiva_verify_privacy_challenge('EXPORT',$1) AS verified", [
          'a'.repeat(64),
        ])
      ).rows[0].verified,
      true,
    );
    assert.equal(
      (await db.query("SELECT vaartiva_consume_privacy_challenge('EXPORT') AS accepted")).rows[0]
        .accepted,
      true,
    );
    assert.equal(
      (await db.query("SELECT vaartiva_consume_privacy_challenge('EXPORT') AS accepted")).rows[0]
        .accepted,
      false,
    );
    await db.query(
      'INSERT INTO data_export_requests(id,user_id,object_key,object_keys) VALUES ($1,$2,$3,$4)',
      [exportId, owner.id, exportKey, [exportKey]],
    );
    assert.equal(
      (await db.query('SELECT count(*)::int AS count FROM data_export_requests')).rows[0].count,
      1,
    );
    assert.equal(
      (
        await db.query(
          "SELECT has_table_privilege(current_user,'privacy_challenges','SELECT') AS allowed",
        )
      ).rows[0].allowed,
      false,
    );
    await db.query('COMMIT');
    await db.query('BEGIN');
    await db.query('SET LOCAL ROLE vaartiva_privacy');
    assert.equal(
      (await db.query("SELECT has_table_privilege(current_user,'users','SELECT') AS allowed"))
        .rows[0].allowed,
      false,
    );
    const claimed = (await db.query('SELECT * FROM vaartiva_claim_export()')).rows[0];
    assert.equal(claimed.id, exportId);
    assert.equal(
      (
        await db.query('SELECT vaartiva_export_snapshot($1,$2) AS snapshot', [
          exportId,
          claimed.lease_token,
        ])
      ).rows[0].snapshot.account.email,
      owner.email,
    );
    assert.deepEqual(
      (
        await db.query('SELECT vaartiva_export_authored_meeting_chat($1,$2) AS messages', [
          exportId,
          claimed.lease_token,
        ])
      ).rows[0].messages,
      [],
    );
    assert.equal(
      (
        await db.query('SELECT vaartiva_finish_export($1,$2,$3,$4,$5) AS accepted', [
          exportId,
          claimed.lease_token,
          100,
          'b'.repeat(64),
          60,
        ])
      ).rows[0].accepted,
      true,
    );
    await db.query('COMMIT');
    const retryId = randomUUID();
    const retryKey = `privacy-exports/${member.id}/${retryId}/${randomUUID()}.zip`;
    await db.query(
      "INSERT INTO data_export_requests(id,user_id,status,attempt_count,next_attempt_at,object_key,object_keys) VALUES ($1,$2,'FAILED',1,CURRENT_TIMESTAMP - interval '1 second',$3,$4)",
      [retryId, member.id, retryKey, [retryKey]],
    );
    const conflictingId = randomUUID();
    const conflictingKey = `privacy-exports/${member.id}/${conflictingId}/${randomUUID()}.zip`;
    await rejectsCode(
      db.query(
        'INSERT INTO data_export_requests(id,user_id,object_key,object_keys) VALUES ($1,$2,$3,$4)',
        [conflictingId, member.id, conflictingKey, [conflictingKey]],
      ),
      '23505',
    );
    await db.query('BEGIN');
    await db.query('SET LOCAL ROLE vaartiva_privacy');
    const retried = (await db.query('SELECT * FROM vaartiva_claim_export()')).rows[0];
    assert.equal(retried.id, retryId);
    assert.equal(retried.status, 'PROCESSING');
    assert.equal(
      (
        await db.query("SELECT vaartiva_fail_export($1,$2,'EXPORT_PROCESSING_FAILED') AS failed", [
          retryId,
          retried.lease_token,
        ])
      ).rows[0].failed,
      true,
    );
    await db.query('COMMIT');
    const exhaustedUser = await prisma.user.create({
      data: { email: 'exhausted@example.test', displayName: 'Exhausted' },
    });
    const exhaustedId = randomUUID();
    const exhaustedKey = `privacy-exports/${exhaustedUser.id}/${exhaustedId}/${randomUUID()}.zip`;
    await db.query(
      "INSERT INTO data_export_requests(id,user_id,status,attempt_count,lease_token,lease_until,object_key,object_keys) VALUES ($1,$2,'PROCESSING',3,$3,CURRENT_TIMESTAMP - interval '1 second',$4,$5)",
      [exhaustedId, exhaustedUser.id, randomUUID(), exhaustedKey, [exhaustedKey]],
    );
    await db.query('BEGIN');
    await db.query('SET LOCAL ROLE vaartiva_privacy');
    const exhaustedCleanup = (await db.query('SELECT * FROM vaartiva_claim_expired_export()'))
      .rows[0];
    assert.equal(exhaustedCleanup.id, exhaustedId);
    assert.equal(exhaustedCleanup.status, 'EXPIRED');
    assert.equal(exhaustedCleanup.failure_code, 'EXPORT_LEASE_EXHAUSTED');
    assert.deepEqual(exhaustedCleanup.object_keys, [exhaustedKey]);
    assert.equal(
      (
        await db.query('SELECT vaartiva_finish_export_cleanup($1,$2) AS finished', [
          exhaustedId,
          exhaustedCleanup.lease_token,
        ])
      ).rows[0].finished,
      true,
    );
    await db.query('COMMIT');
    const replacementId = randomUUID();
    const replacementKey = `privacy-exports/${exhaustedUser.id}/${replacementId}/${randomUUID()}.zip`;
    await db.query(
      'INSERT INTO data_export_requests(id,user_id,object_key,object_keys) VALUES ($1,$2,$3,$4)',
      [replacementId, exhaustedUser.id, replacementKey, [replacementKey]],
    );
    const closingUser = await prisma.user.create({
      data: {
        email: 'closing@example.test',
        displayName: 'Closing',
        emailVerified: true,
      },
    });
    await prisma.account.create({
      data: {
        userId: closingUser.id,
        accountId: closingUser.id,
        providerId: 'credential',
        password: 'synthetic-test-only',
      },
    });
    const closingSession = await prisma.session.create({
      data: {
        userId: closingUser.id,
        token: randomBytes(24).toString('hex'),
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    await db.query(
      "INSERT INTO auth_verifications(identifier,value,expires_at) VALUES ('reset-password:synthetic',$1,CURRENT_TIMESTAMP + interval '1 hour')",
      [closingUser.id],
    );
    await db.query('BEGIN');
    const personalId = (
      await db.query("INSERT INTO workspaces(name,type) VALUES ('Private','PERSONAL') RETURNING id")
    ).rows[0].id;
    await db.query(
      "INSERT INTO workspace_members(workspace_id,user_id,role) VALUES ($1,$2,'OWNER')",
      [personalId, closingUser.id],
    );
    await db.query('COMMIT');
    const retentionUser = await prisma.user.create({
      data: { email: 'retention@example.test', displayName: 'Retention' },
    });
    const expiredSession = await prisma.session.create({
      data: {
        userId: retentionUser.id,
        token: randomBytes(24).toString('hex'),
        expiresAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000),
      },
    });
    const heldChallengeId = randomUUID();
    await db.query(
      "INSERT INTO privacy_challenges(id,user_id,session_id,purpose,token_hash,expires_at) VALUES ($1,$2,$3,'EXPORT',$4,CURRENT_TIMESTAMP - interval '1 day')",
      [heldChallengeId, retentionUser.id, expiredSession.id, 'f'.repeat(64)],
    );
    await db.query(
      "UPDATE retention_policies SET status='APPROVED',approved_at=CURRENT_TIMESTAMP WHERE category IN ('AUTH_SESSION','PRIVACY_CHALLENGE')",
    );
    const challengeHold = (
      await db.query(
        "INSERT INTO retention_holds(category,resource_id,reason_code,approved_by,review_at,policy_version) VALUES ('PRIVACY_CHALLENGE',$1,'TEST_HOLD','disposable test',CURRENT_TIMESTAMP + interval '1 day','VRT-036-DRAFT-1') RETURNING id",
        [heldChallengeId],
      )
    ).rows[0].id;
    await db.query('BEGIN');
    await db.query('SET LOCAL ROLE vaartiva_privacy');
    assert.equal(
      Number(
        (
          await db.query(
            "SELECT vaartiva_retention_preview('AUTH_SESSION','VRT-036-DRAFT-1') AS eligible",
          )
        ).rows[0].eligible,
      ),
      0,
    );
    assert.equal(
      (
        await db.query(
          "SELECT vaartiva_retention_execute('AUTH_SESSION','VRT-036-DRAFT-1',10) AS deleted",
        )
      ).rows[0].deleted,
      0,
    );
    assert.equal(
      (
        await db.query(
          "SELECT vaartiva_retention_execute('PRIVACY_CHALLENGE','VRT-036-DRAFT-1',10) AS deleted",
        )
      ).rows[0].deleted,
      0,
    );
    await db.query('COMMIT');
    assert.equal(
      (
        await db.query('SELECT count(*)::int AS count FROM privacy_challenges WHERE id=$1', [
          heldChallengeId,
        ])
      ).rows[0].count,
      1,
    );
    assert.equal(
      (
        await db.query('SELECT count(*)::int AS count FROM auth_sessions WHERE id=$1', [
          expiredSession.id,
        ])
      ).rows[0].count,
      1,
    );
    await db.query('UPDATE retention_holds SET released_at=CURRENT_TIMESTAMP WHERE id=$1', [
      challengeHold,
    ]);
    await db.query('BEGIN');
    await db.query('SET LOCAL ROLE vaartiva_privacy');
    assert.equal(
      (
        await db.query(
          "SELECT vaartiva_retention_execute('PRIVACY_CHALLENGE','VRT-036-DRAFT-1',10) AS deleted",
        )
      ).rows[0].deleted,
      1,
    );
    assert.equal(
      (
        await db.query(
          "SELECT vaartiva_retention_execute('AUTH_SESSION','VRT-036-DRAFT-1',10) AS deleted",
        )
      ).rows[0].deleted,
      1,
    );
    await db.query('COMMIT');
    const deletionId = randomUUID();
    await db.query('BEGIN');
    await db.query('SET LOCAL ROLE vaartiva_app');
    await db.query(
      "SELECT set_config('vaartiva.principal_kind','registered',true), set_config('vaartiva.user_id',$1,true), set_config('vaartiva.session_id',$2,true), set_config('vaartiva.guest_id','',true)",
      [closingUser.id, closingSession.id],
    );
    assert.equal(
      (
        await db.query("SELECT vaartiva_issue_privacy_challenge('DELETE',$1) AS issued", [
          'c'.repeat(64),
        ])
      ).rows[0].issued,
      true,
    );
    assert.equal(
      (
        await db.query("SELECT vaartiva_verify_privacy_challenge('DELETE',$1) AS verified", [
          'c'.repeat(64),
        ])
      ).rows[0].verified,
      true,
    );
    assert.equal(
      (await db.query("SELECT vaartiva_consume_privacy_challenge('DELETE') AS accepted")).rows[0]
        .accepted,
      true,
    );
    assert.equal(
      (
        await db.query('SELECT vaartiva_accept_account_deletion($1,$2,$3,$4) AS result', [
          deletionId,
          'd'.repeat(64),
          3600,
          randomUUID(),
        ])
      ).rows[0].result,
      'ACCEPTED',
    );
    await db.query('COMMIT');
    assert.equal(
      (await db.query('SELECT lifecycle_state FROM users WHERE id=$1', [closingUser.id])).rows[0]
        .lifecycle_state,
      'DELETION_PENDING',
    );
    assert.equal(
      (
        await db.query('SELECT closed_at IS NOT NULL AS closed FROM workspaces WHERE id=$1', [
          personalId,
        ])
      ).rows[0].closed,
      true,
    );
    assert.equal(
      (
        await db.query('SELECT count(*)::int AS count FROM auth_sessions WHERE user_id=$1', [
          closingUser.id,
        ])
      ).rows[0].count,
      0,
    );
    await db.query('BEGIN');
    await db.query('SET LOCAL ROLE vaartiva_privacy');
    const deletionClaim = (await db.query('SELECT * FROM vaartiva_claim_account_deletion()'))
      .rows[0];
    assert.equal(deletionClaim.id, deletionId);
    assert.deepEqual(
      (
        await db.query('SELECT vaartiva_deletion_cleanup($1,$2) AS snapshot', [
          deletionId,
          deletionClaim.lease_token,
        ])
      ).rows[0].snapshot.exports,
      [],
    );
    assert.equal(
      (
        await db.query('SELECT vaartiva_prepare_account_deletion($1,$2) AS done', [
          deletionId,
          deletionClaim.lease_token,
        ])
      ).rows[0].done,
      true,
    );
    assert.equal(
      (
        await db.query('SELECT vaartiva_finish_account_deletion($1,$2,$3) AS done', [
          deletionId,
          deletionClaim.lease_token,
          randomUUID(),
        ])
      ).rows[0].done,
      true,
    );
    await db.query('COMMIT');
    assert.equal(
      (await db.query('SELECT lifecycle_state FROM users WHERE id=$1', [closingUser.id])).rows[0]
        .lifecycle_state,
      'DELETED',
    );
    assert.equal(
      (
        await db.query(
          "SELECT count(*)::int AS count FROM auth_verifications WHERE value=$1 AND identifier LIKE 'reset-password:%'",
          [closingUser.id],
        )
      ).rows[0].count,
      0,
    );
    const verificationId = randomUUID();
    await db.query(
      "INSERT INTO auth_verifications(id,identifier,value,expires_at) VALUES ($1,'synthetic-retention','synthetic',CURRENT_TIMESTAMP - interval '2 days')",
      [verificationId],
    );
    await db.query('BEGIN');
    await db.query('SET LOCAL ROLE vaartiva_privacy');
    assert.equal(
      Number(
        (
          await db.query(
            "SELECT vaartiva_retention_preview('AUTH_VERIFICATION','VRT-036-DRAFT-1') AS eligible",
          )
        ).rows[0].eligible,
      ),
      1,
    );
    await rejectsCode(
      db.query("SELECT vaartiva_retention_execute('AUTH_VERIFICATION','VRT-036-DRAFT-1',10)"),
      '42501',
    );
    await db.query('ROLLBACK');
    await db.query(
      "UPDATE retention_policies SET status='APPROVED',approved_at=CURRENT_TIMESTAMP WHERE category='AUTH_VERIFICATION'",
    );
    const holdId = (
      await db.query(
        "INSERT INTO retention_holds(category,resource_id,reason_code,approved_by,review_at,policy_version) VALUES ('AUTH_VERIFICATION',$1,'TEST_HOLD','disposable test',CURRENT_TIMESTAMP + interval '1 day','VRT-036-DRAFT-1') RETURNING id",
        [verificationId],
      )
    ).rows[0].id;
    await db.query('BEGIN');
    await db.query('SET LOCAL ROLE vaartiva_privacy');
    assert.equal(
      (
        await db.query(
          "SELECT vaartiva_retention_execute('AUTH_VERIFICATION','VRT-036-DRAFT-1',10) AS deleted",
        )
      ).rows[0].deleted,
      0,
    );
    await db.query('COMMIT');
    const oldEventId = randomUUID();
    await db.query(
      "INSERT INTO security_events(id,event_type,actor_type,outcome,request_id,occurred_at) VALUES ($1,'privacy.retention.started','SYSTEM','SUCCESS',$2,CURRENT_TIMESTAMP - interval '2 days')",
      [oldEventId, randomUUID()],
    );
    await rejectsCode(db.query('DELETE FROM security_events WHERE id=$1', [oldEventId]), '55000');
    await db.query(
      "UPDATE retention_policies SET status='APPROVED',approved_at=CURRENT_TIMESTAMP WHERE category='SECURITY_EVENT'",
    );
    await db.query('BEGIN');
    await db.query('SET LOCAL ROLE vaartiva_privacy');
    assert.equal(
      (
        await db.query(
          "SELECT vaartiva_retention_execute('SECURITY_EVENT','VRT-036-DRAFT-1',10) AS deleted",
        )
      ).rows[0].deleted,
      1,
    );
    await db.query('COMMIT');
    await db.query('UPDATE retention_holds SET released_at=CURRENT_TIMESTAMP WHERE id=$1', [
      holdId,
    ]);
    await db.query('BEGIN');
    await db.query('SET LOCAL ROLE vaartiva_privacy');
    assert.equal(
      (
        await db.query(
          "SELECT vaartiva_retention_execute('AUTH_VERIFICATION','VRT-036-DRAFT-1',10) AS deleted",
        )
      ).rows[0].deleted,
      1,
    );
    assert.equal(
      (
        await db.query(
          "SELECT vaartiva_retention_execute('AUTH_VERIFICATION','VRT-036-DRAFT-1',10) AS deleted",
        )
      ).rows[0].deleted,
      0,
    );
    await db.query('COMMIT');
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
    assert.equal(history.rows[0].count, migrationCount);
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
    await db.query('SET LOCAL ROLE vaartiva_app');
    await db.query(
      "SELECT set_config('vaartiva.principal_kind','registered',true), set_config('vaartiva.user_id',$1,true), set_config('vaartiva.session_id',$2,true), set_config('vaartiva.guest_id','',true)",
      [owner.id, ownerSession.id],
    );
    assert.equal(
      (
        await db.query("SELECT vaartiva_issue_privacy_challenge('DELETE',$1) AS issued", [
          'e'.repeat(64),
        ])
      ).rows[0].issued,
      true,
    );
    assert.equal(
      (
        await db.query("SELECT vaartiva_verify_privacy_challenge('DELETE',$1) AS verified", [
          'e'.repeat(64),
        ])
      ).rows[0].verified,
      true,
    );
    assert.equal(
      (await db.query("SELECT vaartiva_consume_privacy_challenge('DELETE') AS accepted")).rows[0]
        .accepted,
      true,
    );
    assert.equal(
      (
        await db.query('SELECT vaartiva_accept_account_deletion($1,$2,$3,$4) AS result', [
          randomUUID(),
          'f'.repeat(64),
          3600,
          randomUUID(),
        ])
      ).rows[0].result,
      'BLOCKED',
    );
    await db.query('COMMIT');
    assert.equal(
      (await db.query('SELECT lifecycle_state FROM users WHERE id=$1', [owner.id])).rows[0]
        .lifecycle_state,
      'ACTIVE',
    );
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
    const agendaId = (
      await db.query(
        'INSERT INTO meeting_agendas (workspace_id,meeting_id) VALUES ($1,$2) RETURNING id',
        [workspaceId, meetingId],
      )
    ).rows[0].id;
    await rejectsCode(
      db.query('INSERT INTO meeting_agendas (workspace_id,meeting_id) VALUES ($1,$2)', [
        workspaceId,
        meetingId,
      ]),
      '23505',
    );
    const agendaItemId = randomUUID();
    await db.query(
      "INSERT INTO agenda_items (id,workspace_id,meeting_id,agenda_id,creator_membership_id,title,position) VALUES ($1,$2,$3,$4,$5,'Topic',0)",
      [agendaItemId, workspaceId, meetingId, agendaId, ownerMembershipId],
    );
    await rejectsCode(
      db.query(
        "INSERT INTO agenda_items (workspace_id,meeting_id,agenda_id,creator_membership_id,title,position) VALUES ($1,$2,$3,$4,'Duplicate position',0)",
        [workspaceId, meetingId, agendaId, ownerMembershipId],
      ),
      '23505',
    );
    const documentId = (
      await db.query(
        'INSERT INTO collaborative_documents (workspace_id,meeting_id) VALUES ($1,$2) RETURNING id',
        [workspaceId, meetingId],
      )
    ).rows[0].id;
    await rejectsCode(
      db.query('INSERT INTO collaborative_documents (workspace_id,meeting_id) VALUES ($1,$2)', [
        workspaceId,
        meetingId,
      ]),
      '23505',
    );
    const snapshot = Buffer.from([0, 1, 2, 253, 254, 255]);
    await db.query(
      'INSERT INTO collaborative_document_states (document_id,state_vector,snapshot,revision) VALUES ($1,$2,$2,1)',
      [documentId, snapshot],
    );
    assert.deepEqual(
      (
        await db.query('SELECT snapshot FROM collaborative_document_states WHERE document_id=$1', [
          documentId,
        ])
      ).rows[0].snapshot,
      snapshot,
    );
    const scheduleId = (
      await db.query(
        "INSERT INTO meeting_schedules (workspace_id,meeting_id,local_date,local_time,timezone,duration_minutes,recurrence) VALUES ($1,$2,'2026-12-11','10:00','Asia/Kolkata',30,'{}'::jsonb) RETURNING id",
        [workspaceId, meetingId],
      )
    ).rows[0].id;
    const occurrenceIds = [];
    for (const recurrenceKey of ['2026-12-11', '2026-12-18']) {
      occurrenceIds.push(
        (
          await db.query(
            "INSERT INTO meeting_occurrences (workspace_id,meeting_id,schedule_id,recurrence_key,starts_at,ends_at) VALUES ($1,$2,$3,$4,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP + interval '30 minutes') RETURNING id",
            [workspaceId, meetingId, scheduleId, recurrenceKey],
          )
        ).rows[0].id,
      );
    }
    for (const occurrenceId of occurrenceIds) {
      await db.query(
        'INSERT INTO meeting_agendas (workspace_id,meeting_id,occurrence_id) VALUES ($1,$2,$3)',
        [workspaceId, meetingId, occurrenceId],
      );
      await db.query(
        'INSERT INTO collaborative_documents (workspace_id,meeting_id,occurrence_id) VALUES ($1,$2,$3)',
        [workspaceId, meetingId, occurrenceId],
      );
    }
    await rejectsCode(
      db.query(
        'INSERT INTO collaborative_documents (workspace_id,meeting_id,occurrence_id) VALUES ($1,$2,$3)',
        [workspaceId, meetingId, occurrenceIds[0]],
      ),
      '23505',
    );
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
    // Recreate the predecessor index to exercise the forward migration's
    // reconciliation of failures accepted beside a newer request.
    await db.query('DROP INDEX data_export_requests_one_active_user_uq');
    await db.query(`CREATE UNIQUE INDEX data_export_requests_one_active_user_uq
      ON data_export_requests(user_id) WHERE status IN ('REQUESTED','PROCESSING','READY')`);
    const legacyExportUser = await prisma.user.create({
      data: { email: 'legacy-export@example.test', displayName: 'Legacy Export' },
    });
    const olderId = randomUUID();
    const newerId = randomUUID();
    const olderKey = `privacy-exports/${legacyExportUser.id}/${olderId}/${randomUUID()}.zip`;
    const newerKey = `privacy-exports/${legacyExportUser.id}/${newerId}/${randomUUID()}.zip`;
    await db.query(
      "INSERT INTO data_export_requests(id,user_id,status,attempt_count,next_attempt_at,object_key,object_keys,requested_at) VALUES ($1,$2,'FAILED',1,CURRENT_TIMESTAMP + interval '1 minute',$3,$4,CURRENT_TIMESTAMP - interval '1 minute')",
      [olderId, legacyExportUser.id, olderKey, [olderKey]],
    );
    await db.query(
      'INSERT INTO data_export_requests(id,user_id,object_key,object_keys) VALUES ($1,$2,$3,$4)',
      [newerId, legacyExportUser.id, newerKey, [newerKey]],
    );
    await db.query(
      readFileSync(
        join(
          packageDirectory,
          'prisma/migrations/20261217000000_export_retry_and_retention_dependencies/migration.sql',
        ),
        'utf8',
      ),
    );
    assert.deepEqual(
      (
        await db.query(
          'SELECT id,status,next_attempt_at,cleanup_verified_at FROM data_export_requests WHERE user_id=$1 ORDER BY requested_at,id',
          [legacyExportUser.id],
        )
      ).rows.map((row) => [row.id, row.status, row.next_attempt_at, row.cleanup_verified_at]),
      [
        [olderId, 'CANCELLED', null, null],
        [newerId, 'REQUESTED', null, null],
      ],
    );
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
      assert.equal(history.rowCount, migrationCount);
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

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:net';
import { once } from 'node:events';
import pg from 'pg';
import supertest from 'supertest';
import { jwtVerify } from 'jose';
import {
  CreateBucketCommand,
  DeleteBucketCommand,
  ListObjectsV2Command,
  DeleteObjectCommand,
} from '@aws-sdk/client-s3';
import { createObjectStorageClient } from '../../dist/integrations/object-storage/client.js';
import { parseEnvironment } from '../../dist/config/env.js';
import { createApp } from '../../dist/app.js';
import { createAuth } from '../../dist/auth/auth.js';
import { withAuthorizationContext } from '../../dist/database/authorization-context.js';
import { digestToken } from '../../dist/modules/access/opaque-token.js';
import { verifyPasscode } from '../../dist/modules/meeting/meeting-credentials.js';
import { agendaEventKey, subscribeAgenda } from '../../dist/modules/meeting/agenda.events.js';
import {
  assertRestrictedAuth,
  assertRestrictedRuntime,
  createDatabaseClient,
} from '../../dist/database/client.js';

const base = new URL(process.env.TEST_DATABASE_URL ?? '');
if (
  !['127.0.0.1', 'localhost', '::1'].includes(base.hostname) ||
  !base.pathname.endsWith('_test')
) {
  throw new Error('RLS tests require a local _test database.');
}

test('restricted runtime enforces workspace RLS and preserves account bootstrap', async (t) => {
  const suffix = randomBytes(8).toString('hex');
  const name = `vrt032_rls_${suffix}`;
  const appRole = `vrt032_app_${suffix}`;
  const authRole = `vrt032_auth_${suffix}`;
  const fileWorkerRole = `vrt084_privacy_${suffix}`;
  const workerRole = `vrt050_worker_${suffix}`;
  const appPassword = randomBytes(24).toString('hex');
  const authPassword = randomBytes(24).toString('hex');
  const fileWorkerPassword = randomBytes(24).toString('hex');
  const workerPassword = randomBytes(24).toString('hex');
  const isolated = new URL(base);
  isolated.pathname = `/${name}`;
  const appUrl = new URL(isolated);
  appUrl.username = appRole;
  appUrl.password = appPassword;
  const authUrl = new URL(isolated);
  authUrl.username = authRole;
  authUrl.password = authPassword;
  const workerUrl = new URL(isolated);
  workerUrl.username = workerRole;
  workerUrl.password = workerPassword;
  const fileWorkerUrl = new URL(isolated);
  fileWorkerUrl.username = fileWorkerRole;
  fileWorkerUrl.password = fileWorkerPassword;
  const admin = new pg.Client({ connectionString: base.toString() });
  // Reserve the browser origin until Next is ready to bind it. A fixed port
  // collides with concurrent test listeners and unrelated local processes.
  const webPortReservation = createServer().listen(0, '127.0.0.1');
  await once(webPortReservation, 'listening');
  const webPort = webPortReservation.address().port;
  const releaseWebPort = async () => {
    if (webPortReservation.listening)
      await new Promise((resolve, reject) =>
        webPortReservation.close((error) => (error ? reject(error) : resolve())),
      );
  };
  t.after(releaseWebPort);
  let ownerDb;
  let appDb;
  let authDb;
  let raw;
  let worker;
  let fileStorage;
  let fileWorker;
  const testBucket = `vaartiva-collab-${suffix}`;
  await admin.connect();
  try {
    await admin.query(`CREATE ROLE "${appRole}" LOGIN PASSWORD '${appPassword}'`);
    await admin.query(`CREATE ROLE "${authRole}" LOGIN PASSWORD '${authPassword}'`);
    await admin.query(`CREATE ROLE "${workerRole}" LOGIN PASSWORD '${workerPassword}'`);
    await admin.query(`GRANT vaartiva_app TO "${appRole}"`);
    await admin.query(`GRANT vaartiva_auth TO "${authRole}"`);
    await admin.query(`GRANT vaartiva_meeting_worker TO "${workerRole}"`);
    await admin.query(`CREATE ROLE "${fileWorkerRole}" LOGIN PASSWORD '${fileWorkerPassword}'`);
    await admin.query(`GRANT vaartiva_privacy TO "${fileWorkerRole}"`);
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
    if (migration.status !== 0) {
      const diagnostic = new pg.Client({ connectionString: isolated.toString() });
      await diagnostic.connect();
      const failures = await diagnostic.query(
        'SELECT migration_name,logs FROM _prisma_migrations WHERE finished_at IS NULL',
      );
      await diagnostic.end();
      const sql = spawnSync(
        'psql',
        [
          '-h',
          isolated.hostname,
          '-p',
          isolated.port,
          '-U',
          decodeURIComponent(isolated.username),
          '-d',
          name,
          '-v',
          'ON_ERROR_STOP=1',
          '-f',
          fileURLToPath(
            new URL(
              `../../prisma/migrations/${failures.rows[0]?.migration_name ?? '20270102000005_routines_and_access'}/migration.sql`,
              import.meta.url,
            ),
          ),
        ],
        {
          env: { ...process.env, PGPASSWORD: decodeURIComponent(isolated.password) },
          encoding: 'utf8',
        },
      );
      assert.fail(
        `${migration.stdout}${migration.stderr}\n${failures.rows.map((row) => row.logs).join('\n')}\n${sql.stdout}${sql.stderr}`.replaceAll(
          isolated.toString(),
          '[redacted]',
        ),
      );
    }
    fileWorker = new pg.Pool({ connectionString: fileWorkerUrl.toString() });
    ownerDb = createDatabaseClient(isolated.toString());
    appDb = createDatabaseClient(appUrl.toString());
    authDb = createDatabaseClient(authUrl.toString());
    worker = new pg.Client({ connectionString: workerUrl.toString() });
    await worker.connect();
    assert.equal(
      (
        await worker.query(
          "SELECT has_table_privilege(current_user,'meetings','SELECT') AS allowed",
        )
      ).rows[0].allowed,
      false,
    );
    await assertRestrictedRuntime(appDb);
    await assertRestrictedAuth(authDb);
    // This database and both logins are unique to this fixture.
    await ownerDb.$executeRawUnsafe(
      `GRANT SELECT (body) ON meeting_caption_finals TO "${authRole}"`,
    );
    await assert.rejects(assertRestrictedAuth(authDb), /restricted authentication/);
    await ownerDb.$executeRawUnsafe(
      `REVOKE SELECT (body) ON meeting_caption_finals FROM "${authRole}"`,
    );
    await ownerDb.$executeRawUnsafe(`GRANT TRUNCATE ON transcription_reservations TO "${appRole}"`);
    await assert.rejects(assertRestrictedRuntime(appDb), /restricted business/);
    await ownerDb.$executeRawUnsafe(
      `REVOKE TRUNCATE ON transcription_reservations FROM "${appRole}"`,
    );
    await ownerDb.$executeRawUnsafe(`GRANT SELECT (token) ON auth_sessions TO "${appRole}"`);
    await assert.rejects(assertRestrictedRuntime(appDb), /restricted business/);
    await ownerDb.$executeRawUnsafe(`REVOKE SELECT (token) ON auth_sessions FROM "${appRole}"`);
    await assertRestrictedRuntime(appDb);
    await assertRestrictedAuth(authDb);
    const [helperGrants] = await authDb.$queryRaw`
      SELECT has_function_privilege(current_user,
        'public.vaartiva_prepare_workspace_invitation(uuid,text)', 'EXECUTE') AS auth_can_execute,
        has_function_privilege('vaartiva_app',
          'public.vaartiva_prepare_workspace_invitation(uuid,text)', 'EXECUTE') AS app_can_execute
    `;
    assert.equal(helperGrants.auth_can_execute, false);
    assert.equal(helperGrants.app_can_execute, true);
    await assert.rejects(
      withAuthorizationContext(
        appDb,
        {
          kind: 'registered',
          principal: { kind: 'registered', userId: 'not-a-uuid', sessionId: 'not-a-uuid' },
        },
        (tx) => tx.workspace.findMany(),
      ),
      /Invalid registered database authorization context/,
    );
    await assert.rejects(
      withAuthorizationContext(
        appDb,
        {
          kind: 'registered',
          principal: {
            kind: 'registered',
            userId: '00000000-0000-0000-0000-000000000001',
            sessionId: '00000000-0000-0000-0000-000000000002',
          },
          purpose: 'workspace_create',
        },
        (tx) => tx.workspace.findMany(),
      ),
      /Invalid registered database authorization context/,
    );
    const config = {
      publicOrigin: `http://localhost:${webPort}`,
      secret: 'vrt032-rls-test-secret-at-least-32-characters',
      smtp: { host: 'localhost', port: 1025, secure: false, from: 'test@example.test' },
      production: false,
    };
    const verification = new Map();
    const privacyCodes = new Map();
    const deliveries = new Map();
    let signalRaceDelivery;
    let releaseRaceDelivery;
    const raceDeliveryStarted = new Promise((resolve) => {
      signalRaceDelivery = resolve;
    });
    const auth = createAuth(config, authDb, async (_kind, email, url) =>
      verification.set(email, url),
    );
    const storageConfig = parseEnvironment().objectStorage;
    assert.equal(
      storageConfig?.provider,
      'moto',
      'Database/browser file tests require local Moto; never R2.',
    );
    fileStorage = createObjectStorageClient(storageConfig);
    await fileStorage.send(new CreateBucketCommand({ Bucket: testBucket }));
    const app = createApp({
      auth,
      database: appDb,
      authConfig: config,
      sendWorkspaceInvitation: async (to, input) => {
        deliveries.set(to, input.url);
        if (to === 'race@example.test') {
          signalRaceDelivery();
          await new Promise((resolve) => {
            releaseRaceDelivery = resolve;
          });
        }
      },
      storage: () => ({ client: fileStorage, bucket: testBucket }),
      sendPrivacyConfirmation: async (email, purpose, code) => {
        privacyCodes.set(`${email}:${purpose}`, code);
      },
    });
    async function account(email) {
      const browser = supertest.agent(app);
      const signup = await browser
        .post('/api/auth/sign-up/email')
        .set('Origin', config.publicOrigin)
        .send({ name: email.split('@')[0], email, password: 'correct horse battery staple' });
      assert.equal(signup.status, 200, JSON.stringify(signup.body));
      const link = new URL(verification.get(email));
      assert.ok([200, 302].includes((await browser.get(link.pathname + link.search)).status));
      const signin = await browser
        .post('/api/auth/sign-in/email')
        .set('Origin', config.publicOrigin)
        .send({ email, password: 'correct horse battery staple' });
      assert.equal(signin.status, 200, JSON.stringify(signin.body));
      const user = await authDb.user.findUniqueOrThrow({ where: { email } });
      const session = await authDb.session.findFirstOrThrow({ where: { userId: user.id } });
      return { browser, principal: { kind: 'registered', userId: user.id, sessionId: session.id } };
    }
    const alice = await account('alice@example.test');
    const bob = await account('bob@example.test');
    const failedLogin = await supertest(app)
      .post('/api/auth/sign-in/email')
      .set('Origin', config.publicOrigin)
      .send({ email: 'alice@example.test', password: 'incorrect password' });
    assert.notEqual(failedLogin.status, 200);
    const failureEvidence = await ownerDb.securityEvent.findFirstOrThrow({
      where: { eventType: 'auth.login.failed', requestId: failedLogin.headers['x-request-id'] },
    });
    assert.equal(failureEvidence.actorType, 'ANONYMOUS');
    assert.equal(failureEvidence.actorUserId, null);
    assert.equal((await alice.browser.get('/me')).status, 200);
    assert.equal((await bob.browser.get('/me')).status, 200);
    const exportChallenge = await alice.browser
      .post('/me/privacy/verification')
      .set('Origin', config.publicOrigin)
      .send({ purpose: 'EXPORT' });
    assert.equal(exportChallenge.status, 202, JSON.stringify(exportChallenge.body));
    assert.equal(
      (
        await alice.browser
          .post('/me/privacy/verification/confirm')
          .set('Origin', config.publicOrigin)
          .send({ purpose: 'EXPORT', code: privacyCodes.get('alice@example.test:EXPORT') })
      ).status,
      200,
    );
    const racedExports = await Promise.all([
      alice.browser.post('/me/privacy/exports').set('Origin', config.publicOrigin).send({}),
      alice.browser.post('/me/privacy/exports').set('Origin', config.publicOrigin).send({}),
    ]);
    assert.equal(racedExports.filter((result) => result.status === 202).length, 1);
    assert.equal(racedExports.filter((result) => [403, 409].includes(result.status)).length, 1);
    assert.equal(await ownerDb.dataExportRequest.count(), 1);
    const aliceExport = racedExports.find((result) => result.status === 202);
    assert.equal(aliceExport.status, 202, JSON.stringify(aliceExport.body));
    assert.equal((await bob.browser.get(`/me/privacy/exports/${aliceExport.body.id}`)).status, 404);
    assert.equal((await bob.browser.get('/me/privacy/exports')).body.items.length, 0);
    assert.equal((await appDb.dataExportRequest.findMany()).length, 0);
    const profileUpdate = await alice.browser
      .patch('/me')
      .set('Origin', config.publicOrigin)
      .send({ displayName: 'Alice Updated' });
    assert.equal(profileUpdate.status, 200, JSON.stringify(profileUpdate.body));
    assert.equal((await appDb.securityEvent.findMany()).length, 0);
    const aliceEvents = await withAuthorizationContext(
      appDb,
      { kind: 'registered', principal: alice.principal },
      (tx) => tx.securityEvent.findMany({ where: { eventType: 'account.profile.updated' } }),
    );
    const bobEvents = await withAuthorizationContext(
      appDb,
      { kind: 'registered', principal: bob.principal },
      (tx) => tx.securityEvent.findMany(),
    );
    assert.equal(aliceEvents.length, 1);
    assert.equal(bobEvents.length, 2);
    assert.ok(bobEvents.every((event) => event.actorUserId === bob.principal.userId));
    await assert.rejects(
      withAuthorizationContext(appDb, { kind: 'registered', principal: alice.principal }, (tx) =>
        tx.securityEvent.delete({ where: { id: aliceEvents[0].id } }),
      ),
    );
    await assert.rejects(
      ownerDb.securityEvent.update({
        where: { id: aliceEvents[0].id },
        data: { outcome: 'FAILURE' },
      }),
    );
    await assert.rejects(
      withAuthorizationContext(appDb, { kind: 'registered', principal: bob.principal }, (tx) =>
        tx.securityEvent.create({
          data: {
            eventType: 'account.profile.updated',
            actorType: 'REGISTERED',
            actorUserId: alice.principal.userId,
            targetType: 'ACCOUNT',
            targetId: alice.principal.userId,
            outcome: 'SUCCESS',
            requestId: '00000000-0000-4000-8000-000000000001',
          },
        }),
      ),
    );
    const created = await alice.browser
      .post('/workspaces')
      .set('Origin', config.publicOrigin)
      .send({ name: 'Alice organization' });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const workspaceId = created.body.id;
    const impact = await alice.browser.get('/me/privacy/deletion/impact');
    assert.equal(impact.status, 200, JSON.stringify(impact.body));
    assert.deepEqual(impact.body.blockers, [
      {
        code: 'ORGANIZATION_OWNERSHIP',
        workspaceId,
        workspaceName: 'Alice organization',
      },
    ]);
    assert.equal(
      (
        await alice.browser
          .post('/me/privacy/verification')
          .set('Origin', config.publicOrigin)
          .send({ purpose: 'DELETE' })
      ).status,
      202,
    );
    assert.equal(
      (
        await alice.browser
          .post('/me/privacy/verification/confirm')
          .set('Origin', config.publicOrigin)
          .send({ purpose: 'DELETE', code: privacyCodes.get('alice@example.test:DELETE') })
      ).status,
      200,
    );
    const blockedDeletion = await alice.browser
      .post('/me/privacy/deletion')
      .set('Origin', config.publicOrigin)
      .send({ confirmation: 'DELETE MY ACCOUNT' });
    assert.equal(blockedDeletion.status, 409, JSON.stringify(blockedDeletion.body));
    assert.equal(
      (await ownerDb.user.findUniqueOrThrow({ where: { id: alice.principal.userId } }))
        .lifecycleState,
      'ACTIVE',
    );
    assert.deepEqual((await bob.browser.get('/me/privacy/deletion/impact')).body.blockers, []);
    assert.equal((await bob.browser.get(`/workspaces/${workspaceId}`)).status, 404);
    assert.equal((await alice.browser.get(`/workspaces/${workspaceId}`)).status, 200);
    assert.equal((await appDb.workspace.findMany()).length, 0);
    assert.equal(
      (
        await withAuthorizationContext(
          appDb,
          { kind: 'registered', principal: alice.principal },
          (tx) => tx.workspace.findMany(),
        )
      ).length,
      1,
    );
    assert.equal(
      (
        await withAuthorizationContext(
          appDb,
          { kind: 'registered', principal: bob.principal },
          (tx) => tx.workspace.findMany(),
        )
      ).length,
      0,
    );
    assert.equal((await appDb.workspace.findMany()).length, 0);
    await assert.rejects(
      withAuthorizationContext(
        appDb,
        { kind: 'registered', principal: alice.principal },
        async (tx) => {
          assert.equal((await tx.workspace.findMany()).length, 1);
          throw new Error('rollback');
        },
      ),
      /rollback/,
    );
    assert.equal((await appDb.workspace.findMany()).length, 0);
    const invited = await alice.browser
      .post(`/workspaces/${workspaceId}/invitations`)
      .set('Origin', config.publicOrigin)
      .send({ email: 'bob@example.test', role: 'MEMBER' });
    assert.equal(invited.status, 201, JSON.stringify(invited.body));
    const invitationToken = new URLSearchParams(
      new URL(deliveries.get('bob@example.test')).hash.slice(1),
    ).get('token');
    assert.equal(
      (
        await supertest(app)
          .post('/workspace-invitations/inspect')
          .set('Origin', config.publicOrigin)
          .send({ token: invitationToken })
      ).body.status,
      'PENDING',
    );
    const accepted = await bob.browser
      .post('/workspace-invitations/accept')
      .set('Origin', config.publicOrigin)
      .send({ token: invitationToken });
    assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
    assert.equal((await bob.browser.get(`/workspaces/${workspaceId}`)).status, 200);
    assert.equal((await bob.browser.get(`/workspaces/${workspaceId}/invitations`)).status, 403);
    assert.equal((await bob.browser.get(`/workspaces/${workspaceId}/members`)).status, 200);
    const bobMember = await ownerDb.workspaceMember.findFirstOrThrow({
      where: { workspaceId, userId: bob.principal.userId, removedAt: null },
    });
    assert.equal(
      (
        await bob.browser
          .patch(`/workspaces/${workspaceId}/members/${bobMember.id}`)
          .set('Origin', config.publicOrigin)
          .send({ role: 'ADMIN' })
      ).status,
      403,
    );
    const promoted = await alice.browser
      .patch(`/workspaces/${workspaceId}/members/${bobMember.id}`)
      .set('Origin', config.publicOrigin)
      .send({ role: 'ADMIN' });
    assert.equal(promoted.status, 200, JSON.stringify(promoted.body));
    assert.equal(
      (
        await bob.browser
          .patch(`/workspaces/${workspaceId}`)
          .set('Origin', config.publicOrigin)
          .send({ name: 'Renamed by admin' })
      ).status,
      200,
    );
    const aliceMember = await ownerDb.workspaceMember.findFirstOrThrow({
      where: { workspaceId, userId: alice.principal.userId, removedAt: null },
    });
    const pendingAdmin = await alice.browser
      .post(`/workspaces/${workspaceId}/invitations`)
      .set('Origin', config.publicOrigin)
      .send({ email: 'hidden-pending@example.test', role: 'ADMIN' });
    assert.equal(pendingAdmin.status, 201, JSON.stringify(pendingAdmin.body));
    assert.equal(
      (
        await bob.browser
          .post(`/workspaces/${workspaceId}/invitations`)
          .set('Origin', config.publicOrigin)
          .send({ email: 'hidden-pending@example.test', role: 'MEMBER' })
      ).status,
      409,
    );
    const oldDate = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
    const hiddenExpired = await ownerDb.workspaceInvitation.create({
      data: {
        workspaceId,
        email: 'hidden-expired@example.test',
        role: 'ADMIN',
        tokenHash: randomBytes(32).toString('hex'),
        invitedByMembershipId: aliceMember.id,
        createdAt: oldDate,
        lastIssuedAt: oldDate,
        expiresAt: new Date(oldDate.getTime() + 24 * 60 * 60 * 1000),
      },
    });
    assert.equal(
      (
        await withAuthorizationContext(
          appDb,
          { kind: 'registered', principal: bob.principal, workspaceId },
          (tx) => tx.workspaceInvitation.findMany({ where: { email: hiddenExpired.email } }),
        )
      ).length,
      0,
    );
    const replacement = await bob.browser
      .post(`/workspaces/${workspaceId}/invitations`)
      .set('Origin', config.publicOrigin)
      .send({ email: hiddenExpired.email, role: 'MEMBER' });
    assert.equal(replacement.status, 201, JSON.stringify(replacement.body));
    assert.equal(
      (await ownerDb.workspaceInvitation.findUniqueOrThrow({ where: { id: hiddenExpired.id } }))
        .status,
      'EXPIRED',
    );
    assert.equal(
      (await ownerDb.workspaceInvitation.findUniqueOrThrow({ where: { id: replacement.body.id } }))
        .role,
      'MEMBER',
    );
    const pendingInvite = Promise.resolve(
      bob.browser
        .post(`/workspaces/${workspaceId}/invitations`)
        .set('Origin', config.publicOrigin)
        .send({ email: 'race@example.test', role: 'MEMBER' }),
    );
    await raceDeliveryStarted;
    const demoted = await alice.browser
      .patch(`/workspaces/${workspaceId}/members/${bobMember.id}`)
      .set('Origin', config.publicOrigin)
      .send({ role: 'MEMBER' });
    assert.equal(demoted.status, 200, JSON.stringify(demoted.body));
    await assert.rejects(
      withAuthorizationContext(
        appDb,
        { kind: 'registered', principal: bob.principal, workspaceId },
        (tx) => tx.$queryRaw`
          SELECT public.vaartiva_prepare_workspace_invitation(${workspaceId}::uuid, ${'hidden-pending@example.test'}::text)
        `,
      ),
    );
    assert.equal(
      (await ownerDb.workspaceInvitation.findUniqueOrThrow({ where: { id: pendingAdmin.body.id } }))
        .status,
      'PENDING',
    );
    releaseRaceDelivery();
    const racedInvite = await pendingInvite;
    assert.equal(racedInvite.status, 201, JSON.stringify(racedInvite.body));
    assert.equal(
      (await ownerDb.workspaceInvitation.findUniqueOrThrow({ where: { id: racedInvite.body.id } }))
        .deliveryStatus,
      'PENDING',
    );
    const ownerMember = await ownerDb.workspaceMember.findFirstOrThrow({
      where: { workspaceId, userId: alice.principal.userId, removedAt: null },
    });
    const meeting = await ownerDb.meeting.create({
      data: { workspaceId, createdByMembershipId: ownerMember.id, title: 'RLS meeting' },
    });
    assert.equal(
      (
        await bob.browser
          .post(`/meetings/${meeting.id}/guest-invitations`)
          .set('Origin', config.publicOrigin)
          .send({})
      ).status,
      404,
    );
    const issued = await alice.browser
      .post(`/meetings/${meeting.id}/guest-invitations`)
      .set('Origin', config.publicOrigin)
      .send({});
    assert.equal(issued.status, 201, JSON.stringify(issued.body));
    const guestToken = new URLSearchParams(new URL(issued.body.url).hash.slice(1)).get('token');
    const inspected = await supertest(app)
      .post('/guest/invitations/inspect')
      .set('Origin', config.publicOrigin)
      .send({ token: guestToken });
    assert.equal(inspected.body.status, 'VALID', JSON.stringify(inspected.body));
    const redeemed = await supertest(app)
      .post('/guest/invitations/redeem')
      .set('Origin', config.publicOrigin)
      .send({ token: guestToken, displayName: 'Visitor' });
    assert.equal(redeemed.status, 201, JSON.stringify(redeemed.body));
    const guestCookie = redeemed.headers['set-cookie'][0].split(';')[0];
    assert.equal(
      (await supertest(app).get('/guest/session').set('Cookie', guestCookie)).body.status,
      'PENDING',
    );
    assert.equal((await supertest(app).get('/me').set('Cookie', guestCookie)).status, 401);
    // A stale host view cannot admit a guest who withdrew their request.
    const another = await alice.browser
      .post(`/meetings/${meeting.id}/guest-invitations`)
      .set('Origin', config.publicOrigin)
      .send({});
    const withdrawal = await supertest(app)
      .post('/guest/invitations/redeem')
      .set('Origin', config.publicOrigin)
      .send({
        token: new URLSearchParams(new URL(another.body.url).hash.slice(1)).get('token'),
        displayName: 'Leaving guest',
      });
    const leavingCookie = withdrawal.headers['set-cookie'][0].split(';')[0];
    await supertest(app)
      .post('/guest/sign-out')
      .set('Origin', config.publicOrigin)
      .set('Cookie', leavingCookie)
      .send({})
      .expect(200);
    await supertest(app).get('/guest/admission').set('Cookie', leavingCookie).expect(401);
    assert.equal(
      (await ownerDb.guestIdentity.findUniqueOrThrow({ where: { id: withdrawal.body.id } })).status,
      'REVOKED',
    );
    assert.equal(
      (
        await alice.browser
          .post(`/meetings/${meeting.id}/guests/${withdrawal.body.id}/admit`)
          .set('Origin', config.publicOrigin)
          .send({})
      ).status,
      409,
    );
    assert.equal(
      (await ownerDb.guestIdentity.findUniqueOrThrow({ where: { id: redeemed.body.id } })).status,
      'PENDING',
    );
    const admitted = await alice.browser
      .post(`/meetings/${meeting.id}/guests/${redeemed.body.id}/admit`)
      .set('Origin', config.publicOrigin)
      .send({});
    assert.equal(admitted.status, 200, JSON.stringify(admitted.body));
    assert.equal(
      (await supertest(app).get('/guest/admission').set('Cookie', guestCookie)).body.status,
      'ADMITTED',
    );
    const guestSession = await ownerDb.guestSession.findFirstOrThrow({
      where: { guestId: redeemed.body.id },
    });
    const guestPrincipal = {
      kind: 'guest',
      guestId: redeemed.body.id,
      sessionId: guestSession.id,
      workspaceId,
      meetingId: meeting.id,
      displayName: 'Visitor',
      status: 'ADMITTED',
    };
    const guestMutation = await withAuthorizationContext(
      appDb,
      { kind: 'guest', principal: guestPrincipal },
      (tx) => tx.$executeRaw`UPDATE guest_identities SET status = 'REVOKED'
        WHERE id = ${redeemed.body.id}::uuid`,
    );
    assert.equal(guestMutation, 0);
    assert.equal(
      (await ownerDb.guestIdentity.findUniqueOrThrow({ where: { id: redeemed.body.id } })).status,
      'ADMITTED',
    );
    assert.equal(
      (
        await supertest(app)
          .post('/guest/sign-out')
          .set('Origin', config.publicOrigin)
          .set('Cookie', guestCookie)
          .send({})
      ).status,
      200,
    );
    assert.equal(
      (await supertest(app).get('/guest/session').set('Cookie', guestCookie)).status,
      401,
    );
    assert.equal(
      (await ownerDb.guestIdentity.findUniqueOrThrow({ where: { id: redeemed.body.id } })).status,
      'ADMITTED',
    );
    assert.equal(
      (
        await withAuthorizationContext(appDb, { kind: 'guest', principal: guestPrincipal }, (tx) =>
          tx.guestIdentity.findMany(),
        )
      ).length,
      0,
    );
    const repromoted = await alice.browser
      .patch(`/workspaces/${workspaceId}/members/${bobMember.id}`)
      .set('Origin', config.publicOrigin)
      .send({ role: 'ADMIN' });
    assert.equal(repromoted.status, 200, JSON.stringify(repromoted.body));
    const [racedRename, removed] = await Promise.all([
      bob.browser
        .patch(`/workspaces/${workspaceId}`)
        .set('Origin', config.publicOrigin)
        .send({ name: 'Concurrent rename' }),
      alice.browser
        .delete(`/workspaces/${workspaceId}/members/${bobMember.id}`)
        .set('Origin', config.publicOrigin),
    ]);
    assert.ok([200, 404].includes(racedRename.status), JSON.stringify(racedRename.body));
    assert.equal(removed.status, 200, JSON.stringify(removed.body));
    assert.equal((await bob.browser.get(`/workspaces/${workspaceId}`)).status, 404);
    const bobOrganization = await bob.browser
      .post('/workspaces')
      .set('Origin', config.publicOrigin)
      .send({ name: 'Bob organization' });
    assert.equal(bobOrganization.status, 201, JSON.stringify(bobOrganization.body));
    assert.equal(await ownerDb.workspace.count(), 2);
    assert.equal((await alice.browser.get(`/workspaces/${bobOrganization.body.id}`)).status, 404);
    assert.equal(
      await withAuthorizationContext(
        appDb,
        { kind: 'registered', principal: alice.principal },
        (tx) =>
          tx.$executeRaw`UPDATE workspaces SET name = 'Stolen' WHERE id = ${bobOrganization.body.id}::uuid`,
      ),
      0,
    );
    assert.equal(
      (await ownerDb.workspace.findUniqueOrThrow({ where: { id: bobOrganization.body.id } })).name,
      'Bob organization',
    );
    await assert.rejects(
      withAuthorizationContext(
        appDb,
        { kind: 'registered', principal: alice.principal },
        (tx) => tx.$executeRaw`INSERT INTO workspace_members (workspace_id,user_id,role)
        VALUES (${bobOrganization.body.id}::uuid,${alice.principal.userId}::uuid,'MEMBER')`,
      ),
    );
    const auditCount = await ownerDb.accessAudit.count();
    await assert.rejects(
      withAuthorizationContext(
        appDb,
        { kind: 'registered', principal: alice.principal },
        (tx) => tx.$executeRaw`DELETE FROM access_audits`,
      ),
    );
    assert.equal(await ownerDb.accessAudit.count(), auditCount);
    await assert.rejects(
      withAuthorizationContext(
        appDb,
        { kind: 'registered', principal: alice.principal },
        (tx) => tx.$executeRaw`DELETE FROM workspace_members`,
      ),
    );
    await assert.rejects(
      withAuthorizationContext(
        appDb,
        { kind: 'registered', principal: alice.principal },
        (
          tx,
        ) => tx.$executeRaw`UPDATE workspace_members SET workspace_id = ${bobOrganization.body.id}::uuid
        WHERE id = ${ownerMember.id}::uuid`,
      ),
    );
    raw = new pg.Client({ connectionString: appUrl.toString() });
    await raw.connect();
    const role = (
      await raw.query(`SELECT current_user, session_user,
      (SELECT rolbypassrls OR rolsuper OR rolcreaterole OR rolcreatedb FROM pg_roles WHERE rolname = current_user) AS elevated,
      has_table_privilege(current_user, 'public.workspaces', 'TRUNCATE') AS can_truncate`)
    ).rows[0];
    assert.equal(role.current_user, appRole);
    assert.equal(role.session_user, appRole);
    assert.equal(role.elevated, false);
    assert.equal(role.can_truncate, false);
    assert.equal(
      (
        await raw.query(`SELECT has_function_privilege(current_user,
      'public.lock_workspace_membership_scope()', 'EXECUTE') AS can_call`)
      ).rows[0].can_call,
      false,
    );
    await assert.rejects(
      raw.query('SELECT password FROM auth_accounts'),
      (error) => error.code === '42501',
    );
    await assert.rejects(
      raw.query('CREATE ROLE vrt032_forbidden'),
      (error) => error.code === '42501',
    );
    await assert.rejects(
      raw.query('ALTER TABLE workspaces DISABLE ROW LEVEL SECURITY'),
      (error) => error.code === '42501',
    );
    await assert.rejects(raw.query('TRUNCATE workspaces'), (error) => error.code === '42501');
    await assert.rejects(raw.query(`SET ROLE "${authRole}"`), (error) => error.code === '42501');
    await raw.query('BEGIN');
    await raw.query(
      `SELECT set_config('vaartiva.principal_kind','registered',true),
      set_config('vaartiva.user_id',$1,true), set_config('vaartiva.session_id',$2,true)`,
      [alice.principal.userId, alice.principal.sessionId],
    );
    assert.equal((await raw.query('SELECT count(*)::int AS n FROM workspaces')).rows[0].n, 1);
    await raw.query('COMMIT');
    assert.equal((await raw.query('SELECT count(*)::int AS n FROM workspaces')).rows[0].n, 0);
    await raw.query('BEGIN');
    await raw.query(
      `SELECT set_config('vaartiva.principal_kind','registered',true),
      set_config('vaartiva.user_id',$1,true), set_config('vaartiva.session_id',$2,true)`,
      [bob.principal.userId, bob.principal.sessionId],
    );
    assert.equal((await raw.query('SELECT count(*)::int AS n FROM workspaces')).rows[0].n, 1);
    await raw.query('ROLLBACK');
    assert.equal((await raw.query('SELECT count(*)::int AS n FROM workspaces')).rows[0].n, 0);
    await raw.query('BEGIN');
    await raw.query(
      `SELECT set_config('vaartiva.principal_kind','registered',true),
      set_config('vaartiva.user_id','not-a-uuid',true), set_config('vaartiva.session_id',$1,true)`,
      [alice.principal.sessionId],
    );
    assert.equal((await raw.query('SELECT count(*)::int AS n FROM workspaces')).rows[0].n, 0);
    await raw.query('ROLLBACK');
    await raw.query('BEGIN');
    await raw.query(
      `SELECT set_config('vaartiva.principal_kind','registered',true),
      set_config('vaartiva.user_id',$1,true), set_config('vaartiva.session_id',$2,true),
      set_config('vaartiva.guest_id',$3,true)`,
      [alice.principal.userId, alice.principal.sessionId, guestPrincipal.guestId],
    );
    assert.equal((await raw.query('SELECT count(*)::int AS n FROM workspaces')).rows[0].n, 0);
    await raw.query('COMMIT');
    assert.equal((await raw.query('SELECT count(*)::int AS n FROM workspaces')).rows[0].n, 0);
    const [aliceRows, bobRows] = await Promise.all([
      withAuthorizationContext(appDb, { kind: 'registered', principal: alice.principal }, (tx) =>
        tx.workspace.findMany(),
      ),
      withAuthorizationContext(appDb, { kind: 'registered', principal: bob.principal }, (tx) =>
        tx.workspace.findMany(),
      ),
    ]);
    assert.deepEqual(
      aliceRows.map((row) => row.id),
      [workspaceId],
    );
    assert.deepEqual(
      bobRows.map((row) => row.id),
      [bobOrganization.body.id],
    );
    const personal = await alice.browser
      .post('/me/workspaces/initialize')
      .set('Origin', config.publicOrigin)
      .send({});
    assert.equal(personal.status, 200, JSON.stringify(personal.body));
    assert.equal((await bob.browser.get(`/workspaces/${personal.body.id}`)).status, 404);
    const personalOwner = await ownerDb.workspaceMember.findFirstOrThrow({
      where: { workspaceId: personal.body.id, userId: alice.principal.userId, removedAt: null },
    });
    const personalMeeting = await ownerDb.meeting.create({
      data: {
        workspaceId: personal.body.id,
        createdByMembershipId: personalOwner.id,
        title: 'Private meeting',
      },
    });
    const personalGuestInvite = await alice.browser
      .post(`/meetings/${personalMeeting.id}/guest-invitations`)
      .set('Origin', config.publicOrigin)
      .send({});
    assert.equal(personalGuestInvite.status, 201, JSON.stringify(personalGuestInvite.body));
    const personalToken = new URLSearchParams(
      new URL(personalGuestInvite.body.url).hash.slice(1),
    ).get('token');
    const personalGuest = await supertest(app)
      .post('/guest/invitations/redeem')
      .set('Origin', config.publicOrigin)
      .send({ token: personalToken, displayName: 'Private visitor' });
    assert.equal(personalGuest.status, 201, JSON.stringify(personalGuest.body));
    const personalGuestCookie = personalGuest.headers['set-cookie'][0].split(';')[0];
    await ownerDb.workspace.update({
      where: { id: personal.body.id },
      data: { closedAt: new Date() },
    });
    assert.equal(
      (await supertest(app).get('/guest/session').set('Cookie', personalGuestCookie)).status,
      401,
    );
    assert.equal(
      (
        await supertest(app)
          .post('/guest/invitations/inspect')
          .set('Origin', config.publicOrigin)
          .send({ token: personalToken })
      ).body.status,
      'INVALID',
    );
    const closing = await account('closing@example.test');
    assert.equal(
      (
        await closing.browser
          .post('/me/privacy/verification')
          .set('Origin', config.publicOrigin)
          .send({ purpose: 'DELETE' })
      ).status,
      202,
    );
    assert.equal(
      (
        await closing.browser
          .post('/me/privacy/verification/confirm')
          .set('Origin', config.publicOrigin)
          .send({ purpose: 'DELETE', code: privacyCodes.get('closing@example.test:DELETE') })
      ).status,
      200,
    );
    const acceptedDeletion = await closing.browser
      .post('/me/privacy/deletion')
      .set('Origin', config.publicOrigin)
      .send({ confirmation: 'DELETE MY ACCOUNT' });
    assert.equal(acceptedDeletion.status, 202, JSON.stringify(acceptedDeletion.body));
    assert.equal((await closing.browser.get('/me')).status, 401);
    for (let attempt = 0; attempt < 10; attempt++) {
      const receiptStatus = await supertest(app)
        .post('/privacy/deletion/receipt')
        .set('Origin', config.publicOrigin)
        .send({ receipt: acceptedDeletion.body.receipt });
      assert.equal(receiptStatus.status, 200, JSON.stringify(receiptStatus.body));
      assert.equal(receiptStatus.body.status, 'IN_PROGRESS');
    }
    assert.equal(
      (
        await supertest(app)
          .post('/privacy/deletion/receipt')
          .set('Origin', config.publicOrigin)
          .send({ receipt: acceptedDeletion.body.receipt })
      ).status,
      429,
    );
    assert.equal(
      (await ownerDb.user.findUniqueOrThrow({ where: { id: closing.principal.userId } }))
        .lifecycleState,
      'DELETION_PENDING',
    );
    const retrying = await account('retrying@example.test');
    const retryId = randomUUID();
    const retryKey = `privacy-exports/${retrying.principal.userId}/${retryId}/${randomUUID()}.zip`;
    await ownerDb.dataExportRequest.create({
      data: {
        id: retryId,
        userId: retrying.principal.userId,
        status: 'FAILED',
        attemptCount: 1,
        nextAttemptAt: new Date(Date.now() + 60_000),
        objectKey: retryKey,
        objectKeys: [retryKey],
      },
    });
    assert.equal(
      (
        await retrying.browser
          .post('/me/privacy/verification')
          .set('Origin', config.publicOrigin)
          .send({ purpose: 'EXPORT' })
      ).status,
      202,
    );
    assert.equal(
      (
        await retrying.browser
          .post('/me/privacy/verification/confirm')
          .set('Origin', config.publicOrigin)
          .send({ purpose: 'EXPORT', code: privacyCodes.get('retrying@example.test:EXPORT') })
      ).status,
      200,
    );
    assert.equal(
      (
        await retrying.browser
          .post('/me/privacy/exports')
          .set('Origin', config.publicOrigin)
          .send({})
      ).status,
      409,
    );
    assert.equal(
      (await retrying.browser.get('/me/privacy/deletion/impact')).body.impact.activeExports,
      1,
    );
    const host = await account('meeting-host@example.test');
    const personalRoom = await host.browser
      .post('/me/workspaces/initialize')
      .set('Origin', config.publicOrigin)
      .send({});
    assert.equal(personalRoom.status, 200, JSON.stringify(personalRoom.body));
    const createdMeeting = await host.browser
      .post(`/workspaces/${personalRoom.body.id}/meetings`)
      .set('Origin', config.publicOrigin)
      .send({ title: '  Planning room  ', description: 'Agenda\nReview' });
    assert.equal(createdMeeting.status, 201, JSON.stringify(createdMeeting.body));
    assert.equal(
      await ownerDb.meetingLifecycleEvent.count({
        where: { meetingId: createdMeeting.body.id, eventType: 'meeting.created' },
      }),
      1,
    );
    assert.equal(createdMeeting.body.title, 'Planning room');
    assert.equal(createdMeeting.body.status, 'SCHEDULED');
    assert.equal(createdMeeting.body.version, 1);
    assert.equal(createdMeeting.body.myRole, 'HOST');
    const agendaEvents = [];
    const unsubscribeAgenda = subscribeAgenda(agendaEventKey(createdMeeting.body.id), (event) =>
      agendaEvents.push(event),
    );
    try {
      const agendaCreated = await host.browser
        .post(`/meetings/${createdMeeting.body.id}/agenda/items`)
        .set('Origin', config.publicOrigin)
        .send({ title: 'Review decisions' });
      assert.equal(agendaCreated.status, 201, JSON.stringify(agendaCreated.body));
      assert.equal(agendaEvents.length, 1);
      assert.equal(agendaEvents[0].type, 'agenda.item.created');
      assert.equal(agendaEvents[0].revision, agendaCreated.body.revision);
      assert.equal(agendaEvents[0].itemId, agendaCreated.body.item.id);
      const staleAgendaMutation = await host.browser
        .patch(`/meetings/${createdMeeting.body.id}/agenda/items/${agendaCreated.body.item.id}`)
        .set('Origin', config.publicOrigin)
        .send({ expectedRevision: agendaCreated.body.revision - 1, title: 'Stale update' });
      assert.equal(staleAgendaMutation.status, 409);
      assert.equal(agendaEvents.length, 1, 'failed mutations publish no agenda event');
    } finally {
      unsubscribeAgenda();
    }
    assert.match(createdMeeting.body.meetingId, /^\d{12}$/);
    assert.equal(createdMeeting.body.requiresPasscode, true);
    assert.match(
      createdMeeting.body.invitation.joinUrl,
      new RegExp(`^http://localhost:${webPort}/join#meeting=mi_[A-Za-z0-9_-]{43}$`),
    );
    assert.match(createdMeeting.body.invitation.passcode, /^\d{6}$/);
    assert.equal(createdMeeting.headers['cache-control'], 'private, no-store');
    const issuedToken = new URLSearchParams(
      new URL(createdMeeting.body.invitation.joinUrl).hash.slice(1),
    ).get('meeting');
    const persistedCredentials = await ownerDb.meeting.findUniqueOrThrow({
      where: { id: createdMeeting.body.id },
    });
    assert.equal(persistedCredentials.publicMeetingId, createdMeeting.body.meetingId);
    assert.equal(persistedCredentials.invitationTokenDigest, digestToken('mi', issuedToken));
    assert.equal(
      await verifyPasscode(
        createdMeeting.body.invitation.passcode,
        persistedCredentials.passcodeHash,
      ),
      true,
    );
    assert.equal(JSON.stringify(persistedCredentials).includes(issuedToken), false);
    const invitationInput = {
      token: issuedToken,
      passcode: createdMeeting.body.invitation.passcode,
    };
    assert.equal(
      (
        await bob.browser
          .post('/meeting-invitations/resolve')
          .set('Origin', config.publicOrigin)
          .send({ token: issuedToken, passcode: '000000' })
      ).status,
      403,
    );
    const resolved = await bob.browser
      .post('/meeting-invitations/resolve')
      .set('Origin', config.publicOrigin)
      .send(invitationInput);
    assert.equal(resolved.status, 200, JSON.stringify(resolved.body));
    assert.equal(resolved.body.meetingId, createdMeeting.body.id);
    const [firstAdmission, concurrentAdmission] = await Promise.all([
      bob.browser
        .post('/meeting-invitations/admissions')
        .set('Origin', config.publicOrigin)
        .send(invitationInput),
      bob.browser
        .post('/meeting-invitations/admissions')
        .set('Origin', config.publicOrigin)
        .send(invitationInput),
    ]);
    assert.equal(firstAdmission.status, 202, JSON.stringify(firstAdmission.body));
    assert.equal(firstAdmission.body.status, 'PENDING');
    assert.equal(concurrentAdmission.status, 202, JSON.stringify(concurrentAdmission.body));
    assert.equal(concurrentAdmission.body.id, firstAdmission.body.id);
    const duplicateAdmission = await bob.browser
      .post('/meeting-invitations/admissions')
      .set('Origin', config.publicOrigin)
      .send(invitationInput);
    assert.equal(duplicateAdmission.status, 202, JSON.stringify(duplicateAdmission.body));
    assert.equal(duplicateAdmission.body.id, firstAdmission.body.id);
    const unrelatedMeetingId = randomUUID();
    await assert.rejects(
      withAuthorizationContext(
        appDb,
        { kind: 'registered', principal: bob.principal },
        (tx) =>
          tx.$executeRaw`INSERT INTO access_audits(workspace_id,meeting_id,actor_user_id,action,target_type,target_id,request_id)
          VALUES (${workspaceId}::uuid,${unrelatedMeetingId}::uuid,${bob.principal.userId}::uuid,
            'admission.requested','admission_request',${firstAdmission.body.id}::uuid,${randomUUID()}::uuid)`,
      ),
    );
    const corruptAudit = await ownerDb.accessAudit.create({
      data: {
        workspaceId,
        meetingId: unrelatedMeetingId,
        actorUserId: bob.principal.userId,
        action: 'admission.requested',
        targetType: 'admission_request',
        targetId: firstAdmission.body.id,
        requestId: randomUUID(),
      },
    });
    assert.equal(
      await withAuthorizationContext(
        appDb,
        { kind: 'registered', principal: bob.principal },
        (tx) => tx.accessAudit.count({ where: { id: corruptAudit.id } }),
      ),
      0,
    );
    assert.equal(
      (await host.browser.get(`/meetings/${createdMeeting.body.id}/admissions`)).body.admissions
        .length,
      1,
    );
    assert.equal(
      (await bob.browser.get(`/meetings/${createdMeeting.body.id}/admissions`)).status,
      404,
    );
    assert.equal(
      (await bob.browser.get(`/meetings/${createdMeeting.body.id}/admissions/events`)).status,
      404,
    );
    assert.equal(
      (
        await host.browser.get(
          `/meetings/${createdMeeting.body.id}/admissions/${firstAdmission.body.id}`,
        )
      ).status,
      404,
    );
    assert.equal(
      (
        await host.browser.get(
          `/meetings/${createdMeeting.body.id}/admissions/${firstAdmission.body.id}/events`,
        )
      ).status,
      404,
    );
    const deniedAdmission = await host.browser
      .post(`/meetings/${createdMeeting.body.id}/admissions/${firstAdmission.body.id}/deny`)
      .set('Origin', config.publicOrigin)
      .send({});
    assert.equal(deniedAdmission.status, 200, JSON.stringify(deniedAdmission.body));
    assert.equal(deniedAdmission.body.status, 'DENIED');
    assert.equal(
      (
        await bob.browser.get(
          `/meetings/${createdMeeting.body.id}/admissions/${firstAdmission.body.id}`,
        )
      ).body.status,
      'DENIED',
    );
    assert.equal(
      (
        await host.browser
          .post(`/meetings/${createdMeeting.body.id}/admissions/${firstAdmission.body.id}/admit`)
          .set('Origin', config.publicOrigin)
          .send({})
      ).status,
      409,
    );
    const laterAdmission = await bob.browser
      .post('/meeting-invitations/admissions')
      .set('Origin', config.publicOrigin)
      .send(invitationInput);
    assert.equal(laterAdmission.status, 202, JSON.stringify(laterAdmission.body));
    assert.notEqual(laterAdmission.body.id, firstAdmission.body.id);
    assert.equal(
      (
        await bob.browser
          .post(`/meetings/${createdMeeting.body.id}/admissions/${laterAdmission.body.id}/cancel`)
          .set('Origin', config.publicOrigin)
          .send({})
      ).body.status,
      'CANCELLED',
    );
    const contested = await bob.browser
      .post('/meeting-invitations/admissions')
      .set('Origin', config.publicOrigin)
      .send(invitationInput);
    assert.equal(contested.status, 202, JSON.stringify(contested.body));
    const [approveRace, denyRace] = await Promise.all([
      host.browser
        .post(`/meetings/${createdMeeting.body.id}/admissions/${contested.body.id}/admit`)
        .set('Origin', config.publicOrigin)
        .send({}),
      host.browser
        .post(`/meetings/${createdMeeting.body.id}/admissions/${contested.body.id}/deny`)
        .set('Origin', config.publicOrigin)
        .send({}),
    ]);
    assert.deepEqual([approveRace.status, denyRace.status].sort(), [200, 409]);
    const decided = await bob.browser.get(
      `/meetings/${createdMeeting.body.id}/admissions/${contested.body.id}`,
    );
    assert.equal(
      decided.body.status,
      (approveRace.status === 200 ? approveRace : denyRace).body.status,
    );
    assert.equal(
      JSON.stringify(persistedCredentials).includes(createdMeeting.body.invitation.passcode),
      false,
    );
    await assert.rejects(ownerDb.$executeRaw`
      INSERT INTO meetings(id,workspace_id,created_by_membership_id,title,public_meeting_id,invitation_token_digest)
      VALUES (${randomUUID()}::uuid,${personalRoom.body.id}::uuid,${persistedCredentials.createdByMembershipId}::uuid,
        'Duplicate ID',${createdMeeting.body.meetingId},${'f'.repeat(64)})`);
    await assert.rejects(ownerDb.$executeRaw`
      INSERT INTO meetings(id,workspace_id,created_by_membership_id,title,public_meeting_id,invitation_token_digest)
      VALUES (${randomUUID()}::uuid,${personalRoom.body.id}::uuid,${persistedCredentials.createdByMembershipId}::uuid,
        'Duplicate digest','111111111111',${persistedCredentials.invitationTokenDigest})`);
    const auditPayload = JSON.stringify(
      await ownerDb.accessAudit.findMany({ where: { meetingId: createdMeeting.body.id } }),
    );
    assert.equal(auditPayload.includes(issuedToken), false);
    assert.equal(auditPayload.includes(createdMeeting.body.invitation.passcode), false);
    assert.equal(auditPayload.includes(persistedCredentials.invitationTokenDigest), false);
    assert.equal(
      (await host.browser.get(`/meetings/${createdMeeting.body.id}`)).body.invitation,
      undefined,
    );
    assert.equal(
      (await host.browser.get(`/meetings/${createdMeeting.body.id}`)).body.passcodeHash,
      undefined,
    );
    assert.equal(createdMeeting.headers.location, `/meetings/${createdMeeting.body.id}`);
    assert.equal(
      await ownerDb.meetingParticipant.count({
        where: { meetingId: createdMeeting.body.id, role: 'HOST' },
      }),
      1,
    );
    assert.equal(
      await ownerDb.accessAudit.count({
        where: { meetingId: createdMeeting.body.id, action: 'meeting.created' },
      }),
      1,
    );
    assert.equal(
      (await host.browser.get(`/meetings/${createdMeeting.body.id}`)).body.myRole,
      'HOST',
    );
    assert.equal((await bob.browser.get(`/meetings/${createdMeeting.body.id}`)).status, 404);
    assert.equal((await supertest(app).get(`/meetings/${createdMeeting.body.id}`)).status, 401);
    const firstPage = await host.browser.get(
      `/workspaces/${personalRoom.body.id}/meetings?limit=1`,
    );
    assert.equal(firstPage.status, 200, JSON.stringify(firstPage.body));
    assert.equal(firstPage.body.meetings[0].id, createdMeeting.body.id);
    const editedMeeting = await host.browser
      .patch(`/meetings/${createdMeeting.body.id}`)
      .set('Origin', config.publicOrigin)
      .send({ expectedVersion: 1, title: 'Updated room' });
    assert.equal(editedMeeting.status, 200, JSON.stringify(editedMeeting.body));
    assert.equal(editedMeeting.body.version, 2);
    assert.equal(editedMeeting.body.title, 'Updated room');
    assert.equal(
      (
        await host.browser
          .patch(`/meetings/${createdMeeting.body.id}`)
          .set('Origin', config.publicOrigin)
          .send({ expectedVersion: 1, title: 'Stale edit' })
      ).status,
      409,
    );
    assert.equal(
      (
        await bob.browser
          .patch(`/meetings/${createdMeeting.body.id}`)
          .set('Origin', config.publicOrigin)
          .send({ expectedVersion: 2, title: 'Stolen' })
      ).status,
      404,
    );
    assert.equal(
      (
        await host.browser
          .patch(`/meetings/${createdMeeting.body.id}`)
          .send({ expectedVersion: 2, title: 'No origin' })
      ).status,
      403,
    );
    assert.equal(
      (
        await host.browser
          .patch(`/meetings/${createdMeeting.body.id}`)
          .set('Origin', config.publicOrigin)
          .send({ expectedVersion: 2, status: 'ENDED' })
      ).status,
      400,
    );
    assert.equal(
      (await host.browser.get(`/workspaces/${personalRoom.body.id}/meetings?status=IN_PROGRESS`))
        .body.meetings.length,
      0,
    );
    const invite = await host.browser
      .post(`/meetings/${createdMeeting.body.id}/guest-invitations`)
      .set('Origin', config.publicOrigin)
      .send({});
    assert.equal(invite.status, 201, JSON.stringify(invite.body));
    const token = new URLSearchParams(new URL(invite.body.url).hash.slice(1)).get('token');
    const guest = await supertest(app)
      .post('/guest/invitations/redeem')
      .set('Origin', config.publicOrigin)
      .send({ token, displayName: 'Visitor' });
    assert.equal(guest.status, 201, JSON.stringify(guest.body));
    assert.equal(
      (
        await supertest(app)
          .get(`/meetings/${createdMeeting.body.id}`)
          .set('Cookie', guest.headers['set-cookie'][0].split(';')[0])
      ).status,
      401,
    );
    assert.equal(guest.body.status, 'PENDING');
    const admittedCreatedGuest = await host.browser
      .post(`/meetings/${createdMeeting.body.id}/guests/${guest.body.id}/admit`)
      .set('Origin', config.publicOrigin)
      .send({});
    assert.equal(admittedCreatedGuest.status, 200, JSON.stringify(admittedCreatedGuest.body));
    const admittedGuestCookie = guest.headers['set-cookie'][0].split(';')[0];
    const guestAgenda = await supertest(app)
      .get('/guest/agenda')
      .set('Cookie', admittedGuestCookie);
    assert.equal(guestAgenda.status, 200, JSON.stringify(guestAgenda.body));
    assert.equal(guestAgenda.body.readOnly, true);
    const previousGrantSecret = process.env.COLLABORATION_GRANT_SECRET;
    process.env.COLLABORATION_GRANT_SECRET = 'test-collaboration-service-secret-at-least-32-bytes';
    try {
      const guestNotes = await supertest(app)
        .get('/guest/notes')
        .set('Cookie', admittedGuestCookie);
      assert.equal(guestNotes.status, 200, JSON.stringify(guestNotes.body));
      assert.equal(guestNotes.body.readOnly, true);
      assert.equal(
        (
          await supertest(app)
            .put(`/internal/collaboration/documents/${guestNotes.body.documentId}/snapshot`)
            .set({
              Authorization: `Bearer ${guestNotes.body.grant}`,
              'X-Collaboration-Service-Key': process.env.COLLABORATION_GRANT_SECRET,
              'If-Match': '0',
              'Content-Type': 'application/octet-stream',
            })
            .send(Buffer.from([0, 0]))
        ).status,
        403,
        'admitted guests receive a read-only collaboration grant',
      );
    } finally {
      if (previousGrantSecret === undefined) delete process.env.COLLABORATION_GRANT_SECRET;
      else process.env.COLLABORATION_GRANT_SECRET = previousGrantSecret;
    }
    assert.equal(
      await ownerDb.meetingParticipant.count({
        where: {
          meetingId: createdMeeting.body.id,
          guestIdentityId: guest.body.id,
          role: 'PARTICIPANT',
        },
      }),
      1,
    );
    const secondMeeting = await host.browser
      .post(`/workspaces/${personalRoom.body.id}/meetings`)
      .set('Origin', config.publicOrigin)
      .send({ title: 'Second room', scheduledAt: '2099-01-01T10:00:00+05:30' });
    assert.equal(secondMeeting.status, 201, JSON.stringify(secondMeeting.body));
    assert.equal(secondMeeting.body.scheduledAt, '2099-01-01T04:30:00.000Z');
    const paged = await host.browser.get(`/workspaces/${personalRoom.body.id}/meetings?limit=1`);
    assert.equal(paged.body.meetings.length, 1);
    assert.ok(paged.body.nextCursor);
    const nextPage = await host.browser.get(
      `/workspaces/${personalRoom.body.id}/meetings?limit=1&cursor=${paged.body.nextCursor}`,
    );
    assert.equal(nextPage.status, 200, JSON.stringify(nextPage.body));
    assert.equal(nextPage.body.meetings.length, 1);
    assert.notEqual(nextPage.body.meetings[0].id, paged.body.meetings[0].id);
    assert.equal(nextPage.body.nextCursor, null);
    const oldestPage = await host.browser.get(
      `/workspaces/${personalRoom.body.id}/meetings?sort=oldest&limit=1`,
    );
    assert.equal(oldestPage.status, 200, JSON.stringify(oldestPage.body));
    assert.equal(oldestPage.body.meetings[0].id, createdMeeting.body.id);
    const oldestNext = await host.browser.get(
      `/workspaces/${personalRoom.body.id}/meetings?sort=oldest&limit=1&cursor=${oldestPage.body.nextCursor}`,
    );
    assert.equal(oldestNext.status, 200, JSON.stringify(oldestNext.body));
    assert.equal(oldestNext.body.meetings[0].id, secondMeeting.body.id);
    assert.equal(oldestNext.body.meetings[0].meetingType, 'SCHEDULED');
    const searched = await host.browser.get(
      `/workspaces/${personalRoom.body.id}/meetings?search=%20Updated%20&sort=oldest&limit=1`,
    );
    assert.equal(searched.status, 200, JSON.stringify(searched.body));
    assert.equal(searched.body.meetings.length, 1);
    assert.equal(searched.body.meetings[0].id, createdMeeting.body.id);
    assert.equal(searched.body.meetings[0].meetingType, 'INSTANT');
    assert.equal(typeof searched.body.meetings[0].organizerName, 'string');
    assert.equal(searched.body.meetings[0].passcodeHash, undefined);
    assert.equal(searched.body.meetings[0].invitationTokenDigest, undefined);
    const upcomingFiltered = await host.browser.get(
      `/workspaces/${personalRoom.body.id}/meetings?scope=upcoming`,
    );
    assert.equal(upcomingFiltered.status, 200, JSON.stringify(upcomingFiltered.body));
    assert.equal(
      upcomingFiltered.body.meetings.some((row) => row.id === secondMeeting.body.id),
      true,
    );
    assert.equal(
      upcomingFiltered.body.meetings.some((row) => row.id === createdMeeting.body.id),
      false,
    );
    assert.equal(
      (await bob.browser.get(`/workspaces/${personalRoom.body.id}/meetings?search=Updated`)).status,
      404,
    );
    for (const query of [
      'search=' + 'x'.repeat(121),
      'scope=unknown',
      'scope=all&scope=active',
      'sort=title',
      'sort=newest&sort=oldest',
      'status=SCHEDULED&scope=active',
    ]) {
      assert.equal(
        (await host.browser.get(`/workspaces/${personalRoom.body.id}/meetings?${query}`)).status,
        400,
      );
    }
    assert.equal(
      (await host.browser.get(`/workspaces/${personalRoom.body.id}/meetings?cursor=${meeting.id}`))
        .status,
      400,
    );
    assert.equal(
      (await host.browser.get(`/workspaces/${personalRoom.body.id}/meetings?limit=101`)).status,
      400,
    );
    assert.equal(
      (await host.browser.get(`/workspaces/${personalRoom.body.id}/meetings?status=UNKNOWN`))
        .status,
      400,
    );
    const noOp = await host.browser
      .patch(`/meetings/${createdMeeting.body.id}`)
      .set('Origin', config.publicOrigin)
      .send({ expectedVersion: 2, title: 'Updated room' });
    assert.equal(noOp.status, 200, JSON.stringify(noOp.body));
    assert.equal(noOp.body.version, 2);
    assert.equal(
      await ownerDb.accessAudit.count({
        where: { meetingId: createdMeeting.body.id, action: 'meeting.updated' },
      }),
      1,
    );
    const competing = await Promise.all([
      host.browser
        .patch(`/meetings/${createdMeeting.body.id}`)
        .set('Origin', config.publicOrigin)
        .send({ expectedVersion: 2, title: 'Race A' }),
      host.browser
        .patch(`/meetings/${createdMeeting.body.id}`)
        .set('Origin', config.publicOrigin)
        .send({ expectedVersion: 2, title: 'Race B' }),
    ]);
    assert.deepEqual(competing.map((item) => item.status).sort(), [200, 409]);
    assert.equal(
      (await ownerDb.meeting.findUniqueOrThrow({ where: { id: createdMeeting.body.id } })).version,
      3,
    );
    const manager = alice;
    const memberAccount = bob;
    const observer = host;
    const organization = await manager.browser
      .post('/workspaces')
      .set('Origin', config.publicOrigin)
      .send({ name: 'Meeting group' });
    assert.equal(organization.status, 201, JSON.stringify(organization.body));
    const adminMember = await ownerDb.workspaceMember.create({
      data: {
        workspaceId: organization.body.id,
        userId: memberAccount.principal.userId,
        role: 'ADMIN',
      },
    });
    const participantMember = await ownerDb.workspaceMember.create({
      data: {
        workspaceId: organization.body.id,
        userId: observer.principal.userId,
        role: 'MEMBER',
      },
    });
    const ownerMeeting = await manager.browser
      .post(`/workspaces/${organization.body.id}/meetings`)
      .set('Origin', config.publicOrigin)
      .send({ title: 'Owner room' });
    const adminMeeting = await memberAccount.browser
      .post(`/workspaces/${organization.body.id}/meetings`)
      .set('Origin', config.publicOrigin)
      .send({ title: 'Admin room', requirePasscode: false });
    assert.equal(ownerMeeting.status, 201, JSON.stringify(ownerMeeting.body));
    assert.equal(adminMeeting.status, 201, JSON.stringify(adminMeeting.body));
    assert.equal(adminMeeting.body.requiresPasscode, false);
    assert.equal(adminMeeting.body.invitation.passcode, null);
    assert.equal(
      (await ownerDb.meeting.findUniqueOrThrow({ where: { id: adminMeeting.body.id } }))
        .passcodeHash,
      null,
    );
    assert.equal(
      (
        await observer.browser
          .post(`/workspaces/${organization.body.id}/meetings`)
          .set('Origin', config.publicOrigin)
          .send({ title: 'Member room' })
      ).status,
      403,
    );
    assert.equal((await observer.browser.get(`/meetings/${ownerMeeting.body.id}`)).status, 404);
    assert.equal(
      (await observer.browser.get(`/workspaces/${organization.body.id}/meetings`)).body.meetings
        .length,
      0,
    );
    await ownerDb.meetingParticipant.create({
      data: {
        workspaceId: organization.body.id,
        meetingId: ownerMeeting.body.id,
        workspaceMemberId: participantMember.id,
        role: 'PARTICIPANT',
      },
    });
    await ownerDb.meetingParticipant.create({
      data: {
        workspaceId: organization.body.id,
        meetingId: ownerMeeting.body.id,
        workspaceMemberId: adminMember.id,
        role: 'CO_HOST',
      },
    });
    assert.equal(
      (await observer.browser.get(`/meetings/${ownerMeeting.body.id}`)).body.myRole,
      'PARTICIPANT',
    );
    assert.equal(
      (await memberAccount.browser.get(`/meetings/${ownerMeeting.body.id}`)).body.myRole,
      'CO_HOST',
    );
    assert.equal(
      (
        await observer.browser
          .patch(`/meetings/${ownerMeeting.body.id}`)
          .set('Origin', config.publicOrigin)
          .send({ expectedVersion: 1, title: 'No' })
      ).status,
      404,
    );
    const cohostEdit = await memberAccount.browser
      .patch(`/meetings/${ownerMeeting.body.id}`)
      .set('Origin', config.publicOrigin)
      .send({ expectedVersion: 1, description: 'Agenda' });
    assert.equal(cohostEdit.status, 200, JSON.stringify(cohostEdit.body));
    assert.equal(cohostEdit.body.version, 2);
    assert.equal(
      (await observer.browser.get(`/workspaces/${organization.body.id}/meetings`)).body.meetings
        .length,
      1,
    );
    const removalTx = new pg.Client({ connectionString: isolated.toString() });
    await removalTx.connect();
    try {
      await removalTx.query('BEGIN');
      await removalTx.query(
        'UPDATE workspace_members SET removed_at = CURRENT_TIMESTAMP WHERE id = $1',
        [adminMember.id],
      );
      const pendingCreate = memberAccount.browser
        .post(`/workspaces/${organization.body.id}/meetings`)
        .set('Origin', config.publicOrigin)
        .send({ title: 'Removed during create' })
        .then((result) => result);
      const pendingEdit = memberAccount.browser
        .patch(`/meetings/${ownerMeeting.body.id}`)
        .set('Origin', config.publicOrigin)
        .send({ expectedVersion: 2, title: 'Removed during edit' })
        .then((result) => result);
      await new Promise((resolve) => setTimeout(resolve, 30));
      await removalTx.query('COMMIT');
      const [deniedCreate, deniedEdit] = await Promise.all([pendingCreate, pendingEdit]);
      assert.equal(deniedCreate.status, 404, JSON.stringify(deniedCreate.body));
      assert.equal(deniedEdit.status, 404, JSON.stringify(deniedEdit.body));
    } finally {
      await removalTx.query('ROLLBACK').catch(() => {});
      await removalTx.end();
    }
    assert.equal(
      (await memberAccount.browser.get(`/meetings/${ownerMeeting.body.id}`)).status,
      404,
    );
    assert.equal(
      (
        await memberAccount.browser
          .patch(`/meetings/${ownerMeeting.body.id}`)
          .set('Origin', config.publicOrigin)
          .send({ expectedVersion: 2, title: 'Removed' })
      ).status,
      404,
    );
    assert.equal(
      (
        await memberAccount.browser
          .post(`/workspaces/${organization.body.id}/meetings`)
          .set('Origin', config.publicOrigin)
          .send({ title: 'Removed' })
      ).status,
      404,
    );
    const lifecycleTx = new pg.Client({ connectionString: isolated.toString() });
    await lifecycleTx.connect();
    try {
      await lifecycleTx.query('BEGIN');
      await lifecycleTx.query("UPDATE meetings SET status = 'CANCELLED' WHERE id = $1", [
        ownerMeeting.body.id,
      ]);
      const pendingMetadata = manager.browser
        .patch(`/meetings/${ownerMeeting.body.id}`)
        .set('Origin', config.publicOrigin)
        .send({ expectedVersion: 2, title: 'Competing state edit' })
        .then((result) => result);
      await new Promise((resolve) => setTimeout(resolve, 30));
      await lifecycleTx.query('COMMIT');
      const deniedMetadata = await pendingMetadata;
      assert.equal(deniedMetadata.status, 409, JSON.stringify(deniedMetadata.body));
    } finally {
      await lifecycleTx.query('ROLLBACK').catch(() => {});
      await lifecycleTx.end();
    }
    assert.equal(
      (
        await manager.browser
          .patch(`/meetings/${ownerMeeting.body.id}`)
          .set('Origin', config.publicOrigin)
          .send({ expectedVersion: 3, title: 'Too late' })
      ).status,
      409,
    );
    assert.equal(
      (await ownerDb.meeting.findUniqueOrThrow({ where: { id: ownerMeeting.body.id } })).version,
      3,
    );
    assert.equal((await appDb.meeting.findMany({ select: { id: true } })).length, 0);
    assert.equal(
      (
        await authDb.$queryRaw`SELECT has_table_privilege(current_user,'public.meetings','INSERT') AS allowed`
      )[0].allowed,
      false,
    );
    await assert.rejects(
      withAuthorizationContext(
        appDb,
        { kind: 'registered', principal: manager.principal },
        (tx) =>
          tx.$executeRaw`UPDATE meetings SET status = 'ENDED' WHERE id = ${adminMeeting.body.id}::uuid`,
      ),
    );
    await assert.rejects(
      withAuthorizationContext(
        appDb,
        { kind: 'registered', principal: manager.principal },
        (tx) => tx.$executeRaw`DELETE FROM meetings WHERE id = ${adminMeeting.body.id}::uuid`,
      ),
    );
    await assert.rejects(
      withAuthorizationContext(
        appDb,
        { kind: 'registered', principal: manager.principal },
        (tx) =>
          tx.$executeRaw`UPDATE meetings SET workspace_id = ${personalRoom.body.id}::uuid WHERE id = ${adminMeeting.body.id}::uuid`,
      ),
    );
    await ownerDb.$executeRawUnsafe(
      `ALTER TABLE meeting_participants ADD CONSTRAINT meeting_test_reject_host CHECK (role <> 'HOST') NOT VALID`,
    );
    try {
      const failedHost = await manager.browser
        .post(`/workspaces/${organization.body.id}/meetings`)
        .set('Origin', config.publicOrigin)
        .send({ title: 'Rollback host' });
      assert.equal(failedHost.status, 500);
      assert.equal(await ownerDb.meeting.count({ where: { title: 'Rollback host' } }), 0);
    } finally {
      await ownerDb.$executeRawUnsafe(
        'ALTER TABLE meeting_participants DROP CONSTRAINT meeting_test_reject_host',
      );
    }
    const auditTarget = await manager.browser
      .post(`/workspaces/${organization.body.id}/meetings`)
      .set('Origin', config.publicOrigin)
      .send({ title: 'Audit room' });
    assert.equal(auditTarget.status, 201, JSON.stringify(auditTarget.body));
    await ownerDb.$executeRawUnsafe(
      `ALTER TABLE access_audits ADD CONSTRAINT meeting_test_reject_audit CHECK (action NOT IN ('meeting.created','meeting.updated')) NOT VALID`,
    );
    try {
      const failedCreationAudit = await manager.browser
        .post(`/workspaces/${organization.body.id}/meetings`)
        .set('Origin', config.publicOrigin)
        .send({ title: 'Rollback creation audit' });
      assert.equal(failedCreationAudit.status, 500);
      assert.equal(await ownerDb.meeting.count({ where: { title: 'Rollback creation audit' } }), 0);
      const failedAudit = await manager.browser
        .patch(`/meetings/${auditTarget.body.id}`)
        .set('Origin', config.publicOrigin)
        .send({ expectedVersion: 1, title: 'Rollback audit' });
      assert.equal(failedAudit.status, 500);
      const unchanged = await ownerDb.meeting.findUniqueOrThrow({
        where: { id: auditTarget.body.id },
      });
      assert.equal(unchanged.title, 'Audit room');
      assert.equal(unchanged.version, 1);
    } finally {
      await ownerDb.$executeRawUnsafe(
        'ALTER TABLE access_audits DROP CONSTRAINT meeting_test_reject_audit',
      );
    }
    const creatorMembershipId = (
      await ownerDb.meeting.findUniqueOrThrow({ where: { id: createdMeeting.body.id } })
    ).createdByMembershipId;
    const historicalMeeting = await alice.browser.get(`/meetings/${meeting.id}`);
    assert.equal(historicalMeeting.status, 200, JSON.stringify(historicalMeeting.body));
    assert.equal(historicalMeeting.body.myRole, 'HOST');
    assert.equal(historicalMeeting.body.version, 1);
    const forgedMeetingId = randomUUID();
    await assert.rejects(
      withAuthorizationContext(
        appDb,
        {
          kind: 'registered',
          principal: bob.principal,
          workspaceId: personalRoom.body.id,
          meetingId: forgedMeetingId,
          purpose: 'meeting_create',
        },
        (tx) => tx.$executeRaw`
          INSERT INTO meetings(id,workspace_id,created_by_membership_id,title)
          VALUES (${forgedMeetingId}::uuid,${personalRoom.body.id}::uuid,${creatorMembershipId}::uuid,'Forged creator')`,
      ),
    );
    assert.equal(
      await withAuthorizationContext(
        appDb,
        { kind: 'registered', principal: observer.principal },
        (tx) => tx.$executeRaw`UPDATE meetings SET title = 'Unauthorized'
          WHERE id = ${ownerMeeting.body.id}::uuid`,
      ),
      0,
    );
    await assert.rejects(
      withAuthorizationContext(
        appDb,
        { kind: 'registered', principal: manager.principal },
        (tx) => tx.$executeRaw`UPDATE meeting_participants SET role = 'HOST'
          WHERE workspace_member_id = ${participantMember.id}::uuid`,
      ),
    );
    await assert.rejects(
      withAuthorizationContext(appDb, { kind: 'registered', principal: bob.principal }, (tx) =>
        tx.meeting.create({
          data: {
            workspaceId: personalRoom.body.id,
            createdByMembershipId: creatorMembershipId,
            title: 'Cross tenant',
          },
        }),
      ),
    );
    const mediaMeeting = await host.browser
      .post(`/workspaces/${personalRoom.body.id}/meetings`)
      .set('Origin', config.publicOrigin)
      .send({ title: 'Media authorization fixture', requirePasscode: false });
    assert.equal(mediaMeeting.status, 201, JSON.stringify(mediaMeeting.body));
    const mediaId = mediaMeeting.body.id;
    const mediaConnection = randomUUID();
    await ownerDb.$executeRawUnsafe(
      `ALTER TABLE meeting_lifecycle_events ADD CONSTRAINT reject_start_event CHECK (event_type <> 'meeting.session.started') NOT VALID`,
    );
    try {
      const rolledBackStart = await host.browser
        .post(`/meetings/${mediaId}/media-session/start`)
        .set('Origin', config.publicOrigin)
        .send({});
      assert.equal(rolledBackStart.status, 500);
      assert.equal(
        (await ownerDb.meeting.findUniqueOrThrow({ where: { id: mediaId } })).status,
        'SCHEDULED',
      );
      assert.equal(await ownerDb.meetingMediaSession.count({ where: { meetingId: mediaId } }), 0);
    } finally {
      await ownerDb.$executeRawUnsafe(
        'ALTER TABLE meeting_lifecycle_events DROP CONSTRAINT reject_start_event',
      );
    }
    const mediaToken = new URLSearchParams(
      new URL(mediaMeeting.body.invitation.joinUrl).hash.slice(1),
    ).get('meeting');
    const pending = await bob.browser
      .post('/meeting-invitations/admissions')
      .set('Origin', config.publicOrigin)
      .send({ token: mediaToken });
    assert.equal(pending.status, 202, JSON.stringify(pending.body));
    assert.equal(
      (
        await bob.browser
          .post(`/meetings/${mediaId}/media-token`)
          .set('X-Meeting-Connection', mediaConnection)
          .set('Origin', config.publicOrigin)
          .send({})
      ).status,
      404,
    );
    assert.equal(
      (
        await bob.browser
          .post(`/meetings/${mediaId}/media-session/start`)
          .set('Origin', config.publicOrigin)
          .send({})
      ).status,
      404,
    );
    const startedMedia = await host.browser
      .post(`/meetings/${mediaId}/media-session/start`)
      .set('Origin', config.publicOrigin)
      .send({});
    assert.equal(startedMedia.status, 200, JSON.stringify(startedMedia.body));
    const repeatedStart = await host.browser
      .post(`/meetings/${mediaId}/media-session/start`)
      .set('Origin', config.publicOrigin)
      .send({});
    assert.equal(repeatedStart.status, 200, JSON.stringify(repeatedStart.body));
    assert.equal(repeatedStart.body.sessionId, startedMedia.body.sessionId);
    assert.equal(
      await ownerDb.meetingLifecycleEvent.count({
        where: { sessionId: startedMedia.body.sessionId, eventType: 'meeting.session.started' },
      }),
      1,
    );
    const savedLivekit = [
      process.env.LIVEKIT_URL,
      process.env.LIVEKIT_API_KEY,
      process.env.LIVEKIT_API_SECRET,
      process.env.LIVEKIT_DEPLOYMENT_MODE,
    ];
    const savedCollaborationSecret = process.env.COLLABORATION_GRANT_SECRET;
    const mediaPort = Number(process.env.LIVEKIT_TEST_PORT ?? 57880);
    assert.ok(Number.isInteger(mediaPort) && mediaPort >= 1024 && mediaPort <= 65533);
    process.env.LIVEKIT_URL = `ws://localhost:${mediaPort}`;
    process.env.LIVEKIT_API_KEY = 'test-media-key';
    process.env.LIVEKIT_API_SECRET = 'test-media-secret-at-least-32-characters';
    process.env.LIVEKIT_DEPLOYMENT_MODE = 'self_hosted';
    process.env.COLLABORATION_GRANT_SECRET = 'test-collaboration-service-secret-at-least-32-bytes';
    try {
      assert.equal(
        (
          await bob.browser
            .post(`/meetings/${mediaId}/media-token`)
            .set('X-Meeting-Connection', mediaConnection)
            .set('Origin', config.publicOrigin)
            .send({})
        ).status,
        404,
      );
      assert.equal(
        (
          await host.browser
            .post(`/meetings/${mediaId}/admissions/${pending.body.id}/admit`)
            .set('Origin', config.publicOrigin)
            .send({})
        ).status,
        200,
      );
      const hostNotes = await host.browser.get(`/meetings/${mediaId}/notes`);
      const participantNotes = await bob.browser.get(`/meetings/${mediaId}/notes`);
      assert.equal(hostNotes.status, 200, JSON.stringify(hostNotes.body));
      assert.equal(participantNotes.status, 200, JSON.stringify(participantNotes.body));
      assert.equal(participantNotes.body.readOnly, true);
      assert.equal(hostNotes.body.readOnly, false);
      const participantAgenda = await bob.browser.get(`/meetings/${mediaId}/agenda`);
      assert.equal(participantAgenda.status, 200, JSON.stringify(participantAgenda.body));
      assert.equal(participantAgenda.body.readOnly, true);
      const snapshotPath = `/internal/collaboration/documents/${hostNotes.body.documentId}/snapshot`;
      assert.equal(
        (
          await supertest(app)
            .get(snapshotPath)
            .set('Authorization', `Bearer ${hostNotes.body.grant}`)
        ).status,
        403,
        'a user grant alone cannot access the service-only persistence endpoint',
      );
      const serviceHeaders = {
        Authorization: `Bearer ${hostNotes.body.grant}`,
        'X-Collaboration-Service-Key': process.env.COLLABORATION_GRANT_SECRET,
      };
      const initialSnapshot = await supertest(app).get(snapshotPath).set(serviceHeaders);
      assert.equal(initialSnapshot.status, 200);
      assert.equal(initialSnapshot.headers['x-document-revision'], '0');
      assert.equal(initialSnapshot.body.length, 0);
      const persisted = await supertest(app)
        .put(snapshotPath)
        .set(serviceHeaders)
        .set('If-Match', '0')
        .set('Content-Type', 'application/octet-stream')
        .send(Buffer.from([0, 0]));
      assert.equal(persisted.status, 200, JSON.stringify(persisted.body));
      assert.equal(persisted.body.revision, 1);
      const recoveredSnapshot = await supertest(app).get(snapshotPath).set(serviceHeaders);
      assert.deepEqual(recoveredSnapshot.body, Buffer.from([0, 0]));
      assert.equal(recoveredSnapshot.headers['x-document-revision'], '1');
      assert.equal(
        (
          await supertest(app)
            .put(`/internal/collaboration/documents/${participantNotes.body.documentId}/snapshot`)
            .set({
              Authorization: `Bearer ${participantNotes.body.grant}`,
              'X-Collaboration-Service-Key': process.env.COLLABORATION_GRANT_SECRET,
              'If-Match': '1',
              'Content-Type': 'application/octet-stream',
            })
            .send(Buffer.from([0, 0]))
        ).status,
        403,
        'admitted attendees receive a read-only collaboration grant',
      );
      const { assertPolls } = await import('./poll.assert.mjs');
      const fileFixture = await assertPolls({
        host: host.browser,
        participant: bob.browser,
        stranger: alice.browser,
        hostPrincipal: host.principal,
        participantPrincipal: bob.principal,
        origin: config.publicOrigin,
        ownerDb,
        appDb,
      });
      const { assertFiles } = await import('./file.assert.mjs');
      await assertFiles({
        ...fileFixture,
        host: host.browser,
        participant: bob.browser,
        stranger: alice.browser,
        hostPrincipal: host.principal,
        participantPrincipal: bob.principal,
        strangerPrincipal: alice.principal,
        origin: config.publicOrigin,
        ownerDb,
        appDb,
        fileWorker,
        storage: { client: fileStorage, bucket: testBucket },
      });
      const { assertNotesHistory } = await import('./notes-history.assert.mjs');
      await assertNotesHistory({
        app,
        releaseWebPort,
        host: host.browser,
        viewer: bob.browser,
        meetingId: mediaId,
        origin: config.publicOrigin,
        workspaceId: personalRoom.body.id,
        admissionId: pending.body.id,
        ownerDb,
        appDb,
        otherMeetingId: createdMeeting.body.id,
        worker,
      });
      const { assertDecisions } = await import('./decision.assert.mjs');
      await assertDecisions({
        host: host.browser,
        viewer: bob.browser,
        stranger: alice.browser,
        meetingId: mediaId,
        otherMeetingId: createdMeeting.body.id,
        origin: config.publicOrigin,
        ownerDb,
        appDb,
      });
      const { assertTasks } = await import('./task.assert.mjs');
      await assertTasks({
        host: host.browser,
        viewer: bob.browser,
        stranger: alice.browser,
        workspaceId: personalRoom.body.id,
        meetingId: mediaId,
        origin: config.publicOrigin,
        ownerDb,
      });
      const issuedMedia = await bob.browser
        .post(`/meetings/${mediaId}/media-token`)
        .set('X-Meeting-Connection', mediaConnection)
        .set('Origin', config.publicOrigin)
        .send({});
      assert.equal(issuedMedia.status, 200, JSON.stringify(issuedMedia.body));
      const claims = (
        await jwtVerify(
          issuedMedia.body.media.token,
          new TextEncoder().encode(process.env.LIVEKIT_API_SECRET),
        )
      ).payload;
      assert.equal(
        claims.video.room,
        (
          await ownerDb.meetingMediaSession.findFirstOrThrow({
            where: { meetingId: mediaId, endedAt: null },
          })
        ).roomName,
      );
      assert.equal(claims.video.roomJoin, true);
      assert.equal(claims.video.roomAdmin, undefined);
      assert.deepEqual(claims.video.canPublishSources, [
        'microphone',
        'camera',
        'screen_share',
        'screen_share_audio',
      ]);
      assert.equal(issuedMedia.body.participant.permissions.canShareScreen, true);
      // Simulate an abandoned room without changing business lifecycle history.
      const scope = { kind: 'registered', principal: bob.principal, meetingId: mediaId };
      const clockSession = startedMedia.body.sessionId;
      const currentPath = '/meetings/' + mediaId + '/media-session/current';
      assert.deepEqual((await bob.browser.get(currentPath)).body, { sessionId: clockSession });
      assert.equal((await alice.browser.get(currentPath)).status, 404);
      const observe = (created, connection = mediaConnection) =>
        withAuthorizationContext(appDb, scope, async (tx) => {
          const [row] =
            await tx.$queryRaw`SELECT vaartiva_observe_call(${mediaId}::uuid,${clockSession}::uuid,${connection}::uuid,${created}::timestamptz) AS origin`;
          return row.origin;
        });
      const stale = new Date(Date.now() - 48 * 3600000);
      await ownerDb.meetingMediaSession.update({
        where: { id: clockSession },
        data: { callStartedAt: stale, roomCreatedAt: stale, callSeenAt: stale },
      });
      const actual = new Date(Date.now() - 2500);
      assert.equal(await observe(actual, randomUUID()), null);
      assert.deepEqual(await observe(actual), actual);
      assert.deepEqual(await observe(null), actual);
      assert.deepEqual(await observe(new Date()), actual, 'brief SFU restart keeps the call clock');
      const longCall = new Date(Date.now() - 26 * 3600000);
      await ownerDb.meetingMediaSession.update({
        where: { id: clockSession },
        data: { callStartedAt: longCall, roomCreatedAt: longCall, callSeenAt: stale },
      });
      assert.deepEqual(
        await observe(longCall),
        longCall,
        'same SFU room remains authoritative past 24 hours',
      );
      assert.equal(
        (await host.browser.get('/meetings/' + mediaId)).body.session.callStartedAt,
        longCall.toISOString(),
      );
      const competingConnection = randomUUID();
      const conflict = await bob.browser
        .post(`/meetings/${mediaId}/media-token`)
        .set('X-Meeting-Connection', competingConnection)
        .set('Origin', config.publicOrigin)
        .send({});
      assert.equal(conflict.status, 409, JSON.stringify(conflict.body));
      assert.equal(conflict.body.handoffRequired, true);
      assert.match(conflict.body.revision, /^[1-9]\d*$/);
      assert.equal(
        (
          await bob.browser
            .post(`/meetings/${mediaId}/hands`)
            .set('X-Meeting-Connection', competingConnection)
            .set('Origin', config.publicOrigin)
            .send({ raised: true })
        ).status,
        409,
      );
      const firstHand = await bob.browser
        .post(`/meetings/${mediaId}/hands`)
        .set('X-Meeting-Connection', mediaConnection)
        .set('Origin', config.publicOrigin)
        .send({ raised: true });
      assert.equal(firstHand.status, 200, JSON.stringify(firstHand.body));
      const repeatedHand = await bob.browser
        .post(`/meetings/${mediaId}/hands`)
        .set('X-Meeting-Connection', mediaConnection)
        .set('Origin', config.publicOrigin)
        .send({ raised: true });
      assert.equal(repeatedHand.body.revision, firstHand.body.revision);
      const handList = await host.browser.get(`/meetings/${mediaId}/hands`);
      assert.equal(handList.body.hands.length, 1);
      assert.equal(handList.body.hands[0].identity, issuedMedia.body.participant.identity);
      const messageId = randomUUID();
      const sentChat = await bob.browser
        .post(`/meetings/${mediaId}/chat`)
        .set('X-Meeting-Connection', mediaConnection)
        .set('Origin', config.publicOrigin)
        .send({ requestId: messageId, body: 'Hello from admitted participant' });
      assert.equal(sentChat.status, 201, JSON.stringify(sentChat.body));
      const repeatedChat = await bob.browser
        .post(`/meetings/${mediaId}/chat`)
        .set('X-Meeting-Connection', mediaConnection)
        .set('Origin', config.publicOrigin)
        .send({ requestId: messageId, body: 'Hello from admitted participant' });
      assert.equal(repeatedChat.body.id, sentChat.body.id);
      const chatList = await host.browser.get(`/meetings/${mediaId}/chat`);
      // The optional LiveKit browser exercise sends three durable messages
      // before this API test. History must include them exactly once, newest first.
      assert.deepEqual(
        chatList.body.messages.map((message) => message.body),
        [
          'Hello from admitted participant',
          ...(process.env.LIVEKIT_TEST_IMAGE
            ? [
                'Thank you for inviting me.',
                'Looks good. I can cover the last item. 👋',
                'Here is the updated agenda.\nPlease review the timing.',
              ]
            : []),
        ],
      );
      const participantList = await host.browser.get(
        `/meetings/${mediaId}/engagement-participants`,
      );
      assert.equal(participantList.status, 200, JSON.stringify(participantList.body));
      assert.ok(
        participantList.body.participants.some(
          (participant) => participant.identity === issuedMedia.body.participant.identity,
        ),
      );
      const secondChat = await bob.browser
        .post(`/meetings/${mediaId}/chat`)
        .set('X-Meeting-Connection', mediaConnection)
        .set('Origin', config.publicOrigin)
        .send({ requestId: randomUUID(), body: 'Second message' });
      assert.equal(secondChat.status, 201, JSON.stringify(secondChat.body));
      const chatCatchup = await host.browser.get(
        `/meetings/${mediaId}/chat?after=${sentChat.body.sequence}`,
      );
      assert.deepEqual(
        chatCatchup.body.messages.map((item) => item.id),
        [secondChat.body.id],
      );
      const olderChat = await host.browser.get(
        `/meetings/${mediaId}/chat?before=${secondChat.body.sequence}`,
      );
      assert.deepEqual(
        olderChat.body.messages.map((item) => item.id),
        chatList.body.messages.map((item) => item.id),
      );
      assert.equal(
        (
          await bob.browser
            .post(`/meetings/${mediaId}/media-connection/release`)
            .set('X-Meeting-Connection', competingConnection)
            .set('Origin', config.publicOrigin)
            .send({})
        ).status,
        200,
      );
      assert.equal(
        (
          await bob.browser
            .post(`/meetings/${mediaId}/media-connection/heartbeat`)
            .set('X-Meeting-Connection', mediaConnection)
            .set('Origin', config.publicOrigin)
            .send({})
        ).status,
        200,
      );
      await bob.browser
        .post(`/meetings/${mediaId}/media-connection/release`)
        .set('X-Meeting-Connection', mediaConnection)
        .set('Origin', config.publicOrigin)
        .send({});
      const racingIds = [randomUUID(), randomUUID()];
      const racingClaims = await Promise.all(
        racingIds.map((connection) =>
          bob.browser
            .post(`/meetings/${mediaId}/media-token`)
            .set('X-Meeting-Connection', connection)
            .set('Origin', config.publicOrigin)
            .send({}),
        ),
      );
      assert.deepEqual(racingClaims.map((result) => result.status).sort(), [200, 409]);
      assert.equal(
        (
          await bob.browser
            .post(`/meetings/${mediaId}/chat`)
            .set('X-Meeting-Connection', mediaConnection)
            .set('Origin', config.publicOrigin)
            .send({ requestId: randomUUID(), body: 'Stale connection' })
        ).status,
        409,
      );
      const handoffRevision = BigInt(
        racingClaims.find((result) => result.status === 409).body.revision,
      );
      const handoffTargets = [randomUUID(), randomUUID()];
      const handoffAttempts = await Promise.allSettled(
        handoffTargets.map((target) =>
          withAuthorizationContext(
            appDb,
            { kind: 'registered', principal: bob.principal, meetingId: mediaId },
            (tx) =>
              tx.$queryRaw`SELECT * FROM vaartiva_begin_meeting_handoff(${mediaId}::uuid,${target}::uuid,${handoffRevision})`,
          ),
        ),
      );
      assert.deepEqual(handoffAttempts.map((result) => result.status).sort(), [
        'fulfilled',
        'rejected',
      ]);
      const handoffWinner =
        handoffTargets[handoffAttempts.findIndex((result) => result.status === 'fulfilled')];
      await withAuthorizationContext(
        appDb,
        { kind: 'registered', principal: bob.principal, meetingId: mediaId },
        (tx) =>
          tx.$queryRaw`SELECT vaartiva_finish_meeting_handoff(${mediaId}::uuid,${handoffWinner}::uuid)`,
      );
      assert.equal((await host.browser.get(`/meetings/${mediaId}/hands`)).body.hands.length, 1);
      assert.equal(
        (
          await bob.browser
            .post(`/meetings/${mediaId}/media-connection/heartbeat`)
            .set('X-Meeting-Connection', handoffWinner)
            .set('Origin', config.publicOrigin)
            .send({})
        ).status,
        200,
      );
      const hostConnection = randomUUID();
      assert.equal(
        (
          await host.browser
            .post(`/meetings/${mediaId}/media-token`)
            .set('X-Meeting-Connection', hostConnection)
            .set('Origin', config.publicOrigin)
            .send({})
        ).status,
        200,
      );
      assert.equal(
        (
          await bob.browser
            .post(
              `/meetings/${mediaId}/participants/${issuedMedia.body.participant.identity}/remove`,
            )
            .set('X-Meeting-Connection', racingIds[0])
            .set('Origin', config.publicOrigin)
            .send({})
        ).status,
        404,
      );
      const removal = await host.browser
        .post(`/meetings/${mediaId}/participants/${issuedMedia.body.participant.identity}/remove`)
        .set('X-Meeting-Connection', hostConnection)
        .set('Origin', config.publicOrigin)
        .send({});
      assert.equal(removal.status, 503, JSON.stringify(removal.body));
      assert.equal(
        (await ownerDb.admissionRequest.findUniqueOrThrow({ where: { id: pending.body.id } }))
          .status,
        'REVOKED',
      );
      assert.equal((await host.browser.get(`/meetings/${mediaId}/hands`)).body.hands.length, 0);
      assert.equal(
        (
          await bob.browser
            .post(`/meetings/${mediaId}/media-token`)
            .set('X-Meeting-Connection', racingIds[0])
            .set('Origin', config.publicOrigin)
            .send({})
        ).status,
        404,
      );
      assert.equal((await bob.browser.get(`/meetings/${randomUUID()}/chat`)).status, 404);
      assert.equal((await bob.browser.get(`/meetings/${mediaId}/decisions`)).status, 404);
      assert.equal((await bob.browser.get(`/meetings/${mediaId}/notes/versions`)).status, 404);
      assert.equal((await bob.browser.get(`/meetings/${mediaId}/notes`)).status, 404);

      const firstLocal = new Date(Date.now() + 20 * 60_000).toISOString();
      const scheduleInput = {
        localDate: firstLocal.slice(0, 10),
        localTime: firstLocal.slice(11, 16),
        timezone: 'UTC',
        durationMinutes: 30,
        recurrence: { frequency: 'DAILY', interval: 1, end: { type: 'COUNT', count: 3 } },
      };
      const preview = await host.browser
        .post('/meetings/schedule-preview')
        .set('Origin', config.publicOrigin)
        .send(scheduleInput);
      assert.equal(preview.status, 200, JSON.stringify(preview.body));
      assert.equal(preview.body.occurrences.length, 3);
      const scheduled = await host.browser
        .post(`/workspaces/${personalRoom.body.id}/meetings`)
        .set('Origin', config.publicOrigin)
        .send({
          title: 'Recurring isolation fixture',
          requirePasscode: false,
          schedule: scheduleInput,
        });
      assert.equal(scheduled.status, 201, JSON.stringify(scheduled.body));
      assert.equal(scheduled.body.occurrences.length, 3);
      const noOpSeries = await host.browser
        .patch(`/meetings/${scheduled.body.id}`)
        .set('Origin', config.publicOrigin)
        .send({ expectedVersion: scheduled.body.version, title: scheduled.body.title });
      assert.equal(noOpSeries.status, 200, JSON.stringify(noOpSeries.body));
      assert.equal(noOpSeries.body.meetingType, 'RECURRING');
      const renamedSeries = await host.browser
        .patch(`/meetings/${scheduled.body.id}`)
        .set('Origin', config.publicOrigin)
        .send({ expectedVersion: scheduled.body.version, title: 'Recurring isolation renamed' });
      assert.equal(renamedSeries.status, 200, JSON.stringify(renamedSeries.body));
      assert.equal(renamedSeries.body.meetingType, 'RECURRING');
      assert.ok(
        await ownerDb.accessAudit.findFirst({
          where: {
            meetingId: scheduled.body.id,
            action: 'meeting.series.created',
          },
        }),
      );
      const upcoming = await host.browser.get(
        `/workspaces/${personalRoom.body.id}/meetings/upcoming`,
      );
      assert.equal(upcoming.status, 200, JSON.stringify(upcoming.body));
      assert.equal(
        upcoming.body.occurrences.some((item) => item.meetingId === scheduled.body.id),
        true,
      );
      const staleSeries = await host.browser
        .post(`/workspaces/${personalRoom.body.id}/meetings`)
        .set('Origin', config.publicOrigin)
        .send({
          title: 'Missed recurrence fixture',
          requirePasscode: false,
          schedule: scheduleInput,
        });
      assert.equal(staleSeries.status, 201, JSON.stringify(staleSeries.body));
      await ownerDb.meeting.update({
        where: { id: staleSeries.body.id },
        data: { scheduledAt: new Date(Date.now() - 60_000) },
      });
      const listedUpcoming = await host.browser.get(
        `/workspaces/${personalRoom.body.id}/meetings?scope=upcoming`,
      );
      assert.equal(listedUpcoming.status, 200, JSON.stringify(listedUpcoming.body));
      assert.equal(
        listedUpcoming.body.meetings.some((item) => item.id === staleSeries.body.id),
        true,
      );
      const listedPrevious = await host.browser.get(
        `/workspaces/${personalRoom.body.id}/meetings?scope=previous`,
      );
      assert.equal(listedPrevious.status, 200, JSON.stringify(listedPrevious.body));
      assert.equal(
        listedPrevious.body.meetings.some((item) => item.id === staleSeries.body.id),
        false,
      );
      assert.equal(
        (await bob.browser.get(`/workspaces/${personalRoom.body.id}/meetings/upcoming`)).status,
        404,
      );
      const scheduledId = scheduled.body.id;
      const legacyReschedule = await host.browser
        .patch(`/meetings/${scheduledId}`)
        .set('Origin', config.publicOrigin)
        .send({
          expectedVersion: scheduled.body.version,
          scheduledAt: new Date(Date.now() + 3_600_000).toISOString(),
        });
      assert.equal(legacyReschedule.status, 409, JSON.stringify(legacyReschedule.body));
      const oneTime = await host.browser
        .post(`/workspaces/${personalRoom.body.id}/meetings`)
        .set('Origin', config.publicOrigin)
        .send({
          title: 'One-time cancellation fixture',
          requirePasscode: false,
          schedule: { ...scheduleInput, recurrence: undefined },
        });
      assert.equal(oneTime.status, 201, JSON.stringify(oneTime.body));
      const oneTimeDetails = await host.browser.get(`/meetings/${oneTime.body.id}`);
      assert.equal(oneTimeDetails.status, 200, JSON.stringify(oneTimeDetails.body));
      const oneTimeOccurrence = oneTimeDetails.body.occurrences[0];
      const pastLocal = new Date(Date.now() - 5 * 60_000).toISOString();
      const pastReschedule = await host.browser
        .patch(`/meetings/${oneTime.body.id}/schedule`)
        .set('Origin', config.publicOrigin)
        .send({
          expectedVersion: oneTimeDetails.body.schedule.version,
          schedule: {
            localDate: pastLocal.slice(0, 10),
            localTime: pastLocal.slice(11, 16),
            timezone: 'UTC',
            durationMinutes: 30,
          },
        });
      assert.equal(pastReschedule.status, 400, JSON.stringify(pastReschedule.body));
      assert.equal(
        (await host.browser.get(`/meetings/${oneTime.body.id}`)).body.occurrences[0].status,
        'SCHEDULED',
      );
      assert.equal(
        (await host.browser.get(`/meetings/${oneTime.body.id}/occurrences/${oneTimeOccurrence.id}`))
          .status,
        200,
      );
      const oneTimeCancel = await host.browser
        .delete(`/meetings/${oneTime.body.id}/occurrences/${oneTimeOccurrence.id}`)
        .set('Origin', config.publicOrigin)
        .send({ expectedVersion: oneTimeOccurrence.version });
      assert.equal(oneTimeCancel.status, 200, JSON.stringify(oneTimeCancel.body));
      assert.equal(
        (await host.browser.get(`/meetings/${oneTime.body.id}`)).body.status,
        'CANCELLED',
      );
      const longSeries = await host.browser
        .post(`/workspaces/${personalRoom.body.id}/meetings`)
        .set('Origin', config.publicOrigin)
        .send({
          title: 'Retained occurrence fixture',
          requirePasscode: false,
          schedule: {
            ...scheduleInput,
            recurrence: { frequency: 'DAILY', interval: 1, end: { type: 'COUNT', count: 100 } },
          },
        });
      assert.equal(longSeries.status, 201, JSON.stringify(longSeries.body));
      const shiftedLocal = new Date(Date.now() + 80 * 60_000).toISOString();
      const shifted = await host.browser
        .patch(`/meetings/${longSeries.body.id}/schedule`)
        .set('Origin', config.publicOrigin)
        .send({
          expectedVersion: 1,
          schedule: {
            localDate: shiftedLocal.slice(0, 10),
            localTime: shiftedLocal.slice(11, 16),
            timezone: 'UTC',
            durationMinutes: 30,
            recurrence: { frequency: 'DAILY', interval: 1, end: { type: 'COUNT', count: 100 } },
          },
        });
      assert.equal(shifted.status, 200, JSON.stringify(shifted.body));
      const lastFuture = await ownerDb.meetingOccurrence.findFirstOrThrow({
        where: { meetingId: longSeries.body.id, status: 'SCHEDULED' },
        orderBy: { startsAt: 'desc' },
      });
      const truncatedDetails = await host.browser.get(`/meetings/${longSeries.body.id}`);
      assert.equal(truncatedDetails.status, 200, JSON.stringify(truncatedDetails.body));
      assert.equal(
        truncatedDetails.body.occurrences.some((row) => row.id === lastFuture.id),
        false,
      );
      const selectedFuture = await host.browser.get(
        `/meetings/${longSeries.body.id}/occurrences/${lastFuture.id}`,
      );
      assert.equal(selectedFuture.status, 200, JSON.stringify(selectedFuture.body));
      assert.equal(selectedFuture.body.id, lastFuture.id);
      assert.equal(
        (await host.browser.get(`/meetings/${scheduledId}/occurrences/${lastFuture.id}`)).status,
        404,
      );
      const scheduledToken = new URLSearchParams(
        new URL(scheduled.body.invitation.joinUrl).hash.slice(1),
      ).get('meeting');
      const resolvedSchedule = await host.browser
        .post('/meeting-invitations/resolve')
        .set('Origin', config.publicOrigin)
        .send({ token: scheduledToken });
      assert.equal(resolvedSchedule.status, 200, JSON.stringify(resolvedSchedule.body));
      assert.equal(resolvedSchedule.body.nextOccurrence.timezone, 'UTC');
      const guestLink = await host.browser
        .post(`/meetings/${scheduledId}/guest-invitations`)
        .set('Origin', config.publicOrigin)
        .send({});
      assert.equal(guestLink.status, 201, JSON.stringify(guestLink.body));
      const guestToken = new URLSearchParams(new URL(guestLink.body.url).hash.slice(1)).get(
        'token',
      );
      const guestInspection = await supertest(app)
        .post('/guest/invitations/inspect')
        .set('Origin', config.publicOrigin)
        .send({ token: guestToken });
      assert.equal(guestInspection.status, 200, JSON.stringify(guestInspection.body));
      assert.equal(guestInspection.body.nextOccurrence.timezone, 'UTC');
      const scheduledGuest = await supertest(app)
        .post('/guest/invitations/redeem')
        .set('Origin', config.publicOrigin)
        .send({ token: guestToken, displayName: 'Scheduled guest' });
      assert.equal(scheduledGuest.status, 201, JSON.stringify(scheduledGuest.body));
      const scheduledGuestCookie = scheduledGuest.headers['set-cookie'][0].split(';')[0];
      assert.equal(
        (
          await host.browser
            .post(`/meetings/${scheduledId}/guests/${scheduledGuest.body.id}/admit`)
            .set('Origin', config.publicOrigin)
            .send({})
        ).status,
        200,
      );
      const firstAdmission = await bob.browser
        .post('/meeting-invitations/admissions')
        .set('Origin', config.publicOrigin)
        .send({ token: scheduledToken });
      assert.equal(firstAdmission.status, 202, JSON.stringify(firstAdmission.body));
      assert.equal(
        (
          await host.browser
            .post(`/meetings/${scheduledId}/admissions/${firstAdmission.body.id}/admit`)
            .set('Origin', config.publicOrigin)
            .send({})
        ).status,
        200,
      );
      assert.equal(
        (
          await host.browser
            .post(`/meetings/${scheduledId}/media-session/start`)
            .set('Origin', config.publicOrigin)
            .send({})
        ).status,
        200,
      );
      assert.equal(
        (
          await bob.browser
            .post(`/meetings/${scheduledId}/media-token`)
            .set('X-Meeting-Connection', mediaConnection)
            .set('Origin', config.publicOrigin)
            .send({})
        ).status,
        200,
      );
      assert.equal(
        (
          await supertest(app)
            .post(`/guest/meetings/${scheduledId}/media-token`)
            .set('X-Meeting-Connection', mediaConnection)
            .set('Origin', config.publicOrigin)
            .set('Cookie', scheduledGuestCookie)
            .send({})
        ).status,
        200,
      );
      const reaction = (
        principal,
        input = { id: randomUUID(), emoji: '👏' },
        meeting = scheduledId,
      ) =>
        principal
          .post(`/meetings/${meeting}/reactions`)
          .set('Origin', config.publicOrigin)
          .set('X-Meeting-Connection', randomUUID())
          .send(input);
      assert.equal(
        (await reaction(bob.browser, { id: randomUUID(), emoji: '👏', sender: randomUUID() }))
          .status,
        400,
      );
      assert.equal((await reaction(bob.browser, undefined, randomUUID())).status, 404);
      for (let i = 0; i < 5; i++) assert.equal((await reaction(bob.browser)).status, 409);
      assert.equal((await reaction(bob.browser)).status, 429);
      const currentSession = await ownerDb.meetingMediaSession.findFirstOrThrow({
        where: { meetingId: scheduledId, endedAt: null },
      });
      const sessionInfo = (await host.browser.get(`/meetings/${scheduledId}`)).body.session;
      assert.equal(sessionInfo.id, currentSession.id);
      assert.equal(sessionInfo.startedAt, currentSession.startedAt.toISOString());
      assert.equal(sessionInfo.endedAt, null);
      const terminate = (browser) =>
        browser
          .post(`/meetings/${scheduledId}/media-session/end`)
          .set('Origin', config.publicOrigin)
          .send({ expectedSessionId: currentSession.id });
      assert.ok([403, 404].includes((await terminate(bob.browser)).status));
      const endings = await Promise.all([terminate(host.browser), terminate(host.browser)]);
      assert.deepEqual(
        endings.map((result) => result.status),
        [200, 200],
      );
      assert.equal(endings.filter((result) => result.body.alreadyEnded).length, 1);
      assert.equal((await terminate(host.browser)).body.alreadyEnded, true);
      assert.equal(
        (await host.browser.get('/meetings/' + scheduledId + '/media-session/current')).status,
        404,
      );
      assert.equal((await reaction(host.browser)).status, 404);
      const endedSession = await ownerDb.meetingMediaSession.findFirstOrThrow({
        where: { meetingId: scheduledId, endedAt: { not: null } },
        orderBy: { endedAt: 'desc' },
      });
      assert.equal(
        await ownerDb.meetingLifecycleEvent.count({
          where: { sessionId: endedSession.id, eventType: 'meeting.session.ended' },
        }),
        1,
      );
      assert.equal(
        await ownerDb.meetingMediaCleanup.count({ where: { sessionId: endedSession.id } }),
        1,
      );
      await assert.rejects(
        ownerDb.$executeRaw`INSERT INTO meeting_lifecycle_events
          (workspace_id,meeting_id,session_id,source_id,source_version,event_type,actor_type)
          VALUES (${endedSession.workspaceId}::uuid,${mediaId}::uuid,${endedSession.id}::uuid,
            ${randomUUID()}::uuid,1,'meeting.session.started','SYSTEM')`,
      );
      await assert.rejects(appDb.$queryRaw`SELECT * FROM vaartiva_claim_media_cleanup()`);
      const claimedCleanup = await worker.query('SELECT * FROM vaartiva_claim_media_cleanup()');
      assert.equal(claimedCleanup.rows[0].session_id, endedSession.id);
      const lease = claimedCleanup.rows[0].lease_token;
      assert.equal(
        (
          await worker.query(
            'SELECT vaartiva_verify_media_cleanup($1::uuid,$2::uuid) AS eligible',
            [endedSession.id, lease],
          )
        ).rows[0].eligible,
        true,
      );
      assert.equal(
        (
          await worker.query(
            'SELECT vaartiva_finish_media_cleanup($1::uuid,$2::uuid) AS accepted',
            [endedSession.id, lease],
          )
        ).rows[0].accepted,
        true,
      );
      assert.equal(
        (await worker.query('SELECT * FROM vaartiva_claim_media_cleanup()')).rowCount,
        0,
      );
      const expiredLease = randomUUID();
      await ownerDb.meetingMediaCleanup.update({
        where: { sessionId: endedSession.id },
        data: {
          status: 'PROCESSING',
          attemptCount: 5,
          leaseToken: expiredLease,
          leaseUntil: new Date(Date.now() - 60_000),
          completedAt: null,
        },
      });
      assert.equal(
        (await worker.query('SELECT * FROM vaartiva_claim_media_cleanup()')).rowCount,
        0,
      );
      const exhausted = await ownerDb.meetingMediaCleanup.findUniqueOrThrow({
        where: { sessionId: endedSession.id },
      });
      assert.equal(exhausted.status, 'FAILED');
      assert.equal(exhausted.failureCode, 'LEASE_EXHAUSTED');
      assert.equal(exhausted.leaseToken, null);
      assert.equal(
        (
          await worker.query('SELECT vaartiva_retry_failed_media_cleanup($1::uuid) AS accepted', [
            endedSession.id,
          ])
        ).rows[0].accepted,
        true,
      );
      const recovered = await worker.query('SELECT * FROM vaartiva_claim_media_cleanup()');
      assert.equal(recovered.rows[0].session_id, endedSession.id);
      assert.equal(recovered.rows[0].attempt_count, 1);
      assert.equal(
        (
          await bob.browser
            .post(`/meetings/${scheduledId}/media-token`)
            .set('X-Meeting-Connection', mediaConnection)
            .set('Origin', config.publicOrigin)
            .send({})
        ).status,
        404,
      );
      assert.equal(
        (await supertest(app).get('/guest/admission').set('Cookie', scheduledGuestCookie)).body
          .status,
        'EXPIRED',
      );
      const nextOccurrence = await ownerDb.meetingOccurrence.findFirstOrThrow({
        where: {
          meetingId: scheduledId,
          status: 'SCHEDULED',
        },
      });
      await ownerDb.meetingOccurrence.update({
        where: { id: nextOccurrence.id },
        data: {
          startsAt: new Date(Date.now() + 15 * 60_000),
          endsAt: new Date(Date.now() + 45 * 60_000),
        },
      });
      assert.equal(
        (
          await host.browser
            .post(`/meetings/${scheduledId}/media-session/start`)
            .set('Origin', config.publicOrigin)
            .send({})
        ).status,
        200,
      );
      assert.equal(
        (
          await bob.browser
            .post(`/meetings/${scheduledId}/media-token`)
            .set('X-Meeting-Connection', mediaConnection)
            .set('Origin', config.publicOrigin)
            .send({})
        ).status,
        404,
      );
      const secondAdmission = await bob.browser
        .post('/meeting-invitations/admissions')
        .set('Origin', config.publicOrigin)
        .send({ token: scheduledToken });
      assert.equal(secondAdmission.status, 202, JSON.stringify(secondAdmission.body));
      assert.notEqual(secondAdmission.body.id, firstAdmission.body.id);
      assert.equal(
        (
          await host.browser
            .post(`/meetings/${scheduledId}/admissions/${secondAdmission.body.id}/admit`)
            .set('Origin', config.publicOrigin)
            .send({})
        ).status,
        200,
      );
      const details = await host.browser.get(`/meetings/${scheduledId}`);
      assert.equal(details.status, 200, JSON.stringify(details.body));
      const third = details.body.occurrences.find(
        (item) => item.status === 'SCHEDULED' && item.id !== nextOccurrence.id,
      );
      assert.ok(third);
      const cancelled = await host.browser
        .delete(`/meetings/${scheduledId}/occurrences/${third.id}`)
        .set('Origin', config.publicOrigin)
        .send({ expectedVersion: third.version });
      assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
      const updatedSeries = await host.browser
        .patch(`/meetings/${scheduledId}/schedule`)
        .set('Origin', config.publicOrigin)
        .send({
          expectedVersion: details.body.schedule.version,
          schedule: {
            localDate: firstLocal.slice(0, 10),
            localTime: firstLocal.slice(11, 16),
            timezone: 'UTC',
            durationMinutes: 30,
            recurrence: { frequency: 'DAILY', interval: 1, end: { type: 'COUNT', count: 4 } },
          },
        });
      assert.equal(updatedSeries.status, 200, JSON.stringify(updatedSeries.body));
      const afterEdit = await host.browser.get(`/meetings/${scheduledId}`);
      assert.equal(
        afterEdit.body.occurrences.find((item) => item.id === third.id).status,
        'CANCELLED',
      );
      assert.equal(afterEdit.body.occurrences.length, 4);
      const cancelledSeries = await host.browser
        .delete(`/meetings/${scheduledId}/schedule`)
        .set('Origin', config.publicOrigin)
        .send({ expectedVersion: updatedSeries.body.version });
      assert.equal(cancelledSeries.status, 200, JSON.stringify(cancelledSeries.body));
      assert.equal(
        (
          await bob.browser
            .post(`/meetings/${scheduledId}/media-token`)
            .set('X-Meeting-Connection', mediaConnection)
            .set('Origin', config.publicOrigin)
            .send({})
        ).status,
        200,
      );
    } finally {
      [
        process.env.LIVEKIT_URL,
        process.env.LIVEKIT_API_KEY,
        process.env.LIVEKIT_API_SECRET,
        process.env.LIVEKIT_DEPLOYMENT_MODE,
      ] = savedLivekit;
      if (savedCollaborationSecret === undefined) delete process.env.COLLABORATION_GRANT_SECRET;
      else process.env.COLLABORATION_GRANT_SECRET = savedCollaborationSecret;
    }
  } finally {
    if (fileStorage) {
      try {
        let cursor;
        do {
          const objects = await fileStorage.send(
            new ListObjectsV2Command({ Bucket: testBucket, ContinuationToken: cursor }),
          );
          for (const item of objects.Contents ?? [])
            if (item.Key)
              await fileStorage.send(
                new DeleteObjectCommand({ Bucket: testBucket, Key: item.Key }),
              );
          cursor = objects.NextContinuationToken;
        } while (cursor);
        await fileStorage.send(new DeleteBucketCommand({ Bucket: testBucket }));
      } finally {
        fileStorage.destroy();
      }
    }
    if (fileWorker) await fileWorker.end();
    if (worker) await worker.end();
    if (raw) await raw.end();
    if (appDb) await appDb.$disconnect();
    if (authDb) await authDb.$disconnect();
    if (ownerDb) await ownerDb.$disconnect();
    await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.query(`DROP ROLE IF EXISTS "${appRole}"`);
    await admin.query(`DROP ROLE IF EXISTS "${authRole}"`);
    await admin.query(`DROP ROLE IF EXISTS "${workerRole}"`);
    await admin.query(`DROP ROLE IF EXISTS "${fileWorkerRole}"`);
    await admin.end();
  }
});

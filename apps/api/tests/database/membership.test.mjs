import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';
import supertest from 'supertest';
import { createApp } from '../../dist/app.js';
import { createAuth } from '../../dist/auth/auth.js';
import { createDatabaseClient } from '../../dist/database/client.js';
import { assertAccessContract } from './access-contract.assert.mjs';

const base = new URL(process.env.TEST_DATABASE_URL ?? '');
if (
  !['localhost', '127.0.0.1', '::1'].includes(base.hostname) ||
  !base.pathname.endsWith('_test')
) {
  throw new Error('Membership tests require a local _test database.');
}
const origin = 'http://localhost:3000';
const password = 'correct horse battery staple';

test('organization invitations, roles, revocation, and audit are enforced', async () => {
  const name = `vrt030_members_${randomBytes(8).toString('hex')}`;
  const isolated = new URL(base);
  isolated.pathname = `/${name}`;
  const admin = new pg.Client({ connectionString: base.toString() });
  await admin.connect();
  let database;
  try {
    await admin.query(`CREATE DATABASE "${name}"`);
    const migrated = spawnSync('bun', ['run', 'db:migrate:deploy'], {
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
      migrated.status,
      0,
      `${migrated.stdout}${migrated.stderr}`.replaceAll(isolated.toString(), '[redacted]'),
    );
    database = createDatabaseClient(isolated.toString());
    const verification = new Map();
    const mail = [];
    let mailFails = false;
    const config = {
      publicOrigin: origin,
      secret: 'vrt030-membership-integration-secret-32-characters',
      smtp: { host: 'localhost', port: 1025, secure: false, from: 'test@example.test' },
      production: false,
    };
    const auth = createAuth(config, database, async (_kind, email, url) =>
      verification.set(email, url),
    );
    const app = createApp({
      auth,
      database,
      authConfig: config,
      sendWorkspaceInvitation: async (to, input) => {
        mail.push({ to, ...input });
        if (mailFails) throw new Error('Synthetic SMTP failure');
      },
      storage: () => {
        throw new Error('Storage not needed.');
      },
    });
    async function account(email) {
      const browser = supertest.agent(app);
      const signed = await browser
        .post('/api/auth/sign-up/email')
        .set('Origin', origin)
        .send({ name: email.split('@')[0], email, password });
      assert.equal(signed.status, 200, JSON.stringify(signed.body));
      const link = new URL(verification.get(email));
      assert.ok([200, 302].includes((await browser.get(link.pathname + link.search)).status));
      assert.equal(
        (
          await browser
            .post('/api/auth/sign-in/email')
            .set('Origin', origin)
            .send({ email, password })
        ).status,
        200,
      );
      return { browser, user: await database.user.findUnique({ where: { email } }) };
    }
    const alice = await account('alice@example.test');
    const bob = await account('bob@example.test');
    const carol = await account('carol@example.test');
    const personal = await alice.browser
      .post('/me/workspaces/initialize')
      .set('Origin', origin)
      .send({});
    assert.equal(personal.status, 200);
    const organization = await alice.browser
      .post('/workspaces')
      .set('Origin', origin)
      .send({ name: 'Team' });
    assert.equal(organization.status, 201);
    const workspaceId = organization.body.id;
    assert.equal(
      (
        await alice.browser
          .post(`/workspaces/${personal.body.id}/invitations`)
          .set('Origin', origin)
          .send({ email: bob.user.email, role: 'MEMBER' })
      ).status,
      403,
    );
    assert.equal(
      (
        await alice.browser
          .post(`/workspaces/${workspaceId}/invitations`)
          .set('Origin', origin)
          .send({ email: bob.user.email, role: 'OWNER' })
      ).status,
      400,
    );
    const invited = await alice.browser
      .post(`/workspaces/${workspaceId}/invitations`)
      .set('Origin', origin)
      .send({ email: ' BOB@example.test ', role: 'MEMBER' });
    assert.equal(invited.status, 201, JSON.stringify(invited.body));
    assertAccessContract('/workspaces/{workspaceId}/invitations', 'post', invited);
    assert.equal(invited.body.deliveryStatus, 'SENT');
    assert.equal(mail.length, 1);
    const token = new URL(mail[0].url).hash.slice('#token='.length);
    assert.ok(token.startsWith('wi_'));
    assert.equal(JSON.stringify(invited.body).includes(token), false);
    assert.equal(
      (
        await database.workspaceInvitation.findUnique({ where: { id: invited.body.id } })
      ).tokenHash.includes(token),
      false,
    );
    assert.equal(
      (
        await supertest(app)
          .post('/workspace-invitations/inspect')
          .set('Origin', origin)
          .send({ token })
      ).body.status,
      'PENDING',
    );
    const adminInvite = await alice.browser
      .post(`/workspaces/${workspaceId}/invitations`)
      .set('Origin', origin)
      .send({ email: carol.user.email, role: 'ADMIN' });
    assert.equal(adminInvite.status, 201);
    const adminToken = new URL(mail.at(-1).url).hash.slice('#token='.length);
    assert.equal(
      (
        await alice.browser
          .delete(`/workspaces/${workspaceId}/invitations/${adminInvite.body.id}`)
          .set('Origin', origin)
      ).status,
      200,
    );
    assert.equal(
      (
        await carol.browser
          .post('/workspace-invitations/accept')
          .set('Origin', origin)
          .send({ token: adminToken })
      ).status,
      409,
    );
    assert.equal(
      (
        await carol.browser
          .post('/workspace-invitations/accept')
          .set('Origin', origin)
          .send({ token })
      ).status,
      403,
    );
    const claims = await Promise.all([
      bob.browser.post('/workspace-invitations/accept').set('Origin', origin).send({ token }),
      bob.browser.post('/workspace-invitations/accept').set('Origin', origin).send({ token }),
    ]);
    assert.deepEqual(claims.map((item) => item.status).sort(), [200, 409]);
    assertAccessContract(
      '/workspace-invitations/accept',
      'post',
      claims.find((item) => item.status === 200),
    );
    const bobMember = await database.workspaceMember.findFirst({
      where: { workspaceId, userId: bob.user.id, removedAt: null },
    });
    assert.equal(bobMember.role, 'MEMBER');
    await assert.rejects(
      database.$executeRaw`UPDATE workspace_invitations SET status = 'PENDING', accepted_at = NULL, accepted_by_user_id = NULL WHERE id = ${invited.body.id}::uuid`,
    );
    assert.equal((await bob.browser.get(`/workspaces/${workspaceId}/members`)).status, 200);
    assert.equal((await bob.browser.get(`/workspaces/${workspaceId}/invitations`)).status, 403);
    assert.equal(
      (
        await bob.browser
          .post(`/workspaces/${workspaceId}/invitations`)
          .set('Origin', origin)
          .send({ email: carol.user.email, role: 'MEMBER' })
      ).status,
      403,
    );
    assert.equal(
      (
        await bob.browser
          .patch(`/workspaces/${workspaceId}/members/${bobMember.id}`)
          .set('Origin', origin)
          .send({ role: 'ADMIN' })
      ).status,
      403,
    );
    assert.equal(
      (
        await alice.browser
          .patch(`/workspaces/${workspaceId}/members/${bobMember.id}`)
          .set('Origin', origin)
          .send({ role: 'ADMIN' })
      ).status,
      200,
    );
    assert.equal(
      (
        await bob.browser
          .post(`/workspaces/${workspaceId}/invitations`)
          .set('Origin', origin)
          .send({ email: carol.user.email, role: 'ADMIN' })
      ).status,
      403,
    );
    mailFails = true;
    const failed = await bob.browser
      .post(`/workspaces/${workspaceId}/invitations`)
      .set('Origin', origin)
      .send({ email: carol.user.email, role: 'MEMBER' });
    assert.equal(failed.status, 201);
    assert.equal(failed.body.deliveryStatus, 'FAILED');
    const failedToken = new URL(mail.at(-1).url).hash.slice('#token='.length);
    mailFails = false;
    const resent = await bob.browser
      .post(`/workspaces/${workspaceId}/invitations/${failed.body.id}/resend`)
      .set('Origin', origin)
      .send({});
    assert.equal(resent.status, 200);
    assert.equal(resent.body.deliveryStatus, 'SENT');
    const carolToken = new URL(mail.at(-1).url).hash.slice('#token='.length);
    assert.notEqual(failedToken, carolToken);
    assert.equal(
      (
        await supertest(app)
          .post('/workspace-invitations/inspect')
          .set('Origin', origin)
          .send({ token: failedToken })
      ).body.status,
      'INVALID',
    );
    assert.equal(
      (
        await carol.browser
          .post('/workspace-invitations/accept')
          .set('Origin', origin)
          .send({ token: carolToken })
      ).status,
      200,
    );
    const carolMember = await database.workspaceMember.findFirst({
      where: { workspaceId, userId: carol.user.id, removedAt: null },
    });
    assert.equal(
      (
        await bob.browser
          .delete(`/workspaces/${workspaceId}/members/${carolMember.id}`)
          .set('Origin', origin)
      ).status,
      200,
    );
    assert.equal((await carol.browser.get(`/workspaces/${workspaceId}`)).status, 404);
    assert.equal(
      (
        await alice.browser
          .patch(`/workspaces/${workspaceId}/members/${bobMember.id}`)
          .set('Origin', origin)
          .send({ role: 'MEMBER' })
      ).status,
      200,
    );
    assert.equal(
      (
        await alice.browser
          .delete(`/workspaces/${workspaceId}/members/${bobMember.id}`)
          .set('Origin', origin)
      ).status,
      200,
    );
    assert.equal((await bob.browser.get(`/workspaces/${workspaceId}`)).status, 404);
    assert.equal((await bob.browser.get(`/workspaces/${personal.body.id}`)).status, 404);
    const reinvited = await alice.browser
      .post(`/workspaces/${workspaceId}/invitations`)
      .set('Origin', origin)
      .send({ email: bob.user.email, role: 'MEMBER' });
    assert.equal(reinvited.status, 201);
    const rejoinToken = new URL(mail.at(-1).url).hash.slice('#token='.length);
    assert.equal(
      (
        await bob.browser
          .post('/workspace-invitations/accept')
          .set('Origin', origin)
          .send({ token: rejoinToken })
      ).status,
      200,
    );
    assert.equal((await bob.browser.get(`/workspaces/${workspaceId}`)).status, 200);
    assert.ok((await database.accessAudit.count({ where: { workspaceId } })) >= 7);
    assert.equal(
      await database.workspaceMember.count({ where: { workspaceId, userId: bob.user.id } }),
      2,
    );
  } finally {
    if (database) await database.$disconnect();
    await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.end();
  }
});

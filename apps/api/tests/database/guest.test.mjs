import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';
import supertest from 'supertest';
import { createApp } from '../../dist/app.js';
import { createAuth } from '../../dist/auth/auth.js';
import { createDatabaseClient } from '../../dist/database/client.js';
import { issueToken } from '../../dist/modules/access/opaque-token.js';
import { assertAccessContract } from './access-contract.assert.mjs';

const base = new URL(process.env.TEST_DATABASE_URL ?? '');
if (
  !['localhost', '127.0.0.1', '::1'].includes(base.hostname) ||
  !base.pathname.endsWith('_test')
) {
  throw new Error('Guest tests require a local _test database.');
}
const origin = 'http://localhost:3000';
const password = 'correct horse battery staple';

test('restricted guest redemption, admission, revocation, and relational constraints', async () => {
  const name = `vrt030_guests_${randomBytes(8).toString('hex')}`;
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
    const verification = new Map();
    const config = {
      publicOrigin: origin,
      secret: 'vrt030-guest-integration-secret-32-characters',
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
      storage: () => {
        throw new Error('Storage not needed.');
      },
    });
    async function account(email) {
      const browser = supertest.agent(app);
      assert.equal(
        (
          await browser
            .post('/api/auth/sign-up/email')
            .set('Origin', origin)
            .send({ name: email.split('@')[0], email, password })
        ).status,
        200,
      );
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
    const owner = await account('owner@example.test');
    const outsider = await account('outsider@example.test');
    const organization = await owner.browser
      .post('/workspaces')
      .set('Origin', origin)
      .send({ name: 'Guest team' });
    assert.equal(organization.status, 201);
    const workspaceId = organization.body.id;
    const ownerMember = await database.workspaceMember.findFirst({
      where: { workspaceId, userId: owner.user.id },
    });
    const meeting = await database.meeting.create({
      data: {
        workspaceId,
        createdByMembershipId: ownerMember.id,
        title: 'Guest fixture',
        status: 'SCHEDULED',
      },
    });
    const otherMeeting = await database.meeting.create({
      data: {
        workspaceId,
        createdByMembershipId: ownerMember.id,
        title: 'Other fixture',
        status: 'SCHEDULED',
      },
    });
    const path = `/meetings/${meeting.id}`;
    assert.equal(
      (await outsider.browser.post(`${path}/guest-invitations`).set('Origin', origin).send({}))
        .status,
      404,
    );
    const issued = await owner.browser
      .post(`${path}/guest-invitations`)
      .set('Origin', origin)
      .send({});
    assert.equal(issued.status, 201, JSON.stringify(issued.body));
    assertAccessContract('/meetings/{meetingId}/guest-invitations', 'post', issued);
    const token = new URL(issued.body.url).hash.slice('#token='.length);
    assert.equal(JSON.stringify(issued.body).includes(token), true);
    assert.equal(
      (
        await database.guestInvitation.findUnique({ where: { id: issued.body.id } })
      ).tokenHash.includes(token),
      false,
    );
    assert.equal(
      (
        await supertest(app)
          .post('/guest/invitations/inspect')
          .set('Origin', origin)
          .send({ token })
      ).body.status,
      'VALID',
    );
    assert.equal(
      (
        await supertest(app)
          .post('/guest/invitations/redeem')
          .set('Origin', origin)
          .send({ token, displayName: '' })
      ).status,
      400,
    );
    const revokedLink = await owner.browser
      .post(`${path}/guest-invitations`)
      .set('Origin', origin)
      .send({});
    const revokedToken = new URL(revokedLink.body.url).hash.slice('#token='.length);
    assert.equal(
      (
        await owner.browser
          .delete(`${path}/guest-invitations/${revokedLink.body.id}`)
          .set('Origin', origin)
      ).status,
      200,
    );
    assert.equal(
      (
        await supertest(app)
          .post('/guest/invitations/inspect')
          .set('Origin', origin)
          .send({ token: revokedToken })
      ).body.status,
      'REVOKED',
    );
    assert.equal(
      (
        await supertest(app)
          .post('/guest/invitations/redeem')
          .set('Origin', origin)
          .send({ token: revokedToken, displayName: 'Visitor' })
      ).status,
      409,
    );
    const expiredProof = issueToken('gi');
    await database.guestInvitation.create({
      data: {
        workspaceId,
        meetingId: meeting.id,
        issuedByMembershipId: ownerMember.id,
        tokenHash: expiredProof.digest,
        createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000),
        expiresAt: new Date(Date.now() - 60 * 60 * 1000),
      },
    });
    assert.equal(
      (
        await supertest(app)
          .post('/guest/invitations/inspect')
          .set('Origin', origin)
          .send({ token: expiredProof.token })
      ).body.status,
      'EXPIRED',
    );
    assert.equal(
      (
        await supertest(app)
          .post('/guest/invitations/redeem')
          .set('Origin', origin)
          .send({ token: expiredProof.token, displayName: 'Visitor' })
      ).status,
      409,
    );
    const claims = await Promise.all([
      supertest(app)
        .post('/guest/invitations/redeem')
        .set('Origin', origin)
        .send({ token, displayName: 'Visitor' }),
      supertest(app)
        .post('/guest/invitations/redeem')
        .set('Origin', origin)
        .send({ token, displayName: 'Visitor' }),
    ]);
    assert.deepEqual(claims.map((result) => result.status).sort(), [201, 409]);
    const redeemed = claims.find((result) => result.status === 201);
    const guestId = redeemed.body.id;
    assert.equal(redeemed.body.status, 'PENDING');
    await assert.rejects(
      database.$executeRaw`UPDATE guest_invitations SET redeemed_at = NULL WHERE id = ${issued.body.id}::uuid`,
    );
    assertAccessContract('/guest/invitations/redeem', 'post', redeemed);
    assert.equal(await database.user.count(), 2);
    assert.equal(await database.workspaceMember.count({ where: { workspaceId } }), 1);
    const cookie = redeemed.headers['set-cookie'][0].split(';')[0];
    assert.ok(redeemed.headers['set-cookie'][0].includes('HttpOnly'));
    assert.ok(redeemed.headers['set-cookie'][0].includes('SameSite=Strict'));
    assert.equal(
      (await supertest(app).get('/guest/session').set('Cookie', cookie)).body.status,
      'PENDING',
    );
    assert.equal((await supertest(app).get('/guest/session')).status, 401);
    assert.equal((await supertest(app).get('/me').set('Cookie', cookie)).status, 401);
    assert.equal(
      (await supertest(app).get(`/workspaces/${workspaceId}/members`).set('Cookie', cookie)).status,
      401,
    );
    assert.equal(
      (
        await outsider.browser
          .post(`${path}/guests/${guestId}/admit`)
          .set('Origin', origin)
          .send({})
      ).status,
      404,
    );
    assert.equal(
      (
        await owner.browser
          .post(`/meetings/${otherMeeting.id}/guests/${guestId}/admit`)
          .set('Origin', origin)
          .send({})
      ).status,
      404,
    );
    const admitted = await owner.browser
      .post(`${path}/guests/${guestId}/admit`)
      .set('Origin', origin)
      .send({});
    assert.equal(admitted.status, 200, JSON.stringify(admitted.body));
    assertAccessContract('/meetings/{meetingId}/guests/{guestId}/admit', 'post', admitted);
    assert.equal(admitted.body.status, 'ADMITTED');
    const participant = await database.meetingParticipant.findFirst({
      where: { guestIdentityId: guestId },
    });
    assert.equal(participant.role, 'PARTICIPANT');
    assert.equal(participant.workspaceMemberId, null);
    assert.equal(
      (await supertest(app).get('/guest/admission').set('Cookie', cookie)).body.status,
      'ADMITTED',
    );
    const direct = new pg.Client({ connectionString: isolated.toString() });
    await direct.connect();
    try {
      await assert.rejects(
        direct.query('UPDATE meeting_participants SET role = $1 WHERE id = $2', [
          'HOST',
          participant.id,
        ]),
        /meeting_participants_guest_role|check constraint/,
      );
      await assert.rejects(
        direct.query('UPDATE meeting_participants SET workspace_member_id = $1 WHERE id = $2', [
          ownerMember.id,
          participant.id,
        ]),
        /meeting_participants_one_identity|check constraint|participant identity and scope are immutable/,
      );
      await assert.rejects(
        direct.query('UPDATE meeting_participants SET meeting_id = $1 WHERE id = $2', [
          otherMeeting.id,
          participant.id,
        ]),
        /participant identity and scope are immutable/,
      );
    } finally {
      await direct.end();
    }
    assert.equal(
      (await owner.browser.post(`${path}/guests/${guestId}/revoke`).set('Origin', origin).send({}))
        .body.status,
      'REVOKED',
    );
    assert.equal(
      (await supertest(app).get('/guest/admission').set('Cookie', cookie)).body.status,
      'REVOKED',
    );
    assert.equal(
      (
        await supertest(app)
          .post('/guest/sign-out')
          .set('Origin', origin)
          .set('Cookie', cookie)
          .send({})
      ).status,
      200,
    );
    assert.equal((await supertest(app).get('/guest/session').set('Cookie', cookie)).status, 401);
    const secondLink = await owner.browser
      .post(`${path}/guest-invitations`)
      .set('Origin', origin)
      .send({});
    const secondToken = new URL(secondLink.body.url).hash.slice('#token='.length);
    const secondClaim = await supertest(app)
      .post('/guest/invitations/redeem')
      .set('Origin', origin)
      .send({ token: secondToken, displayName: 'Second visitor' });
    assert.equal(secondClaim.status, 201);
    const secondGuestId = secondClaim.body.id;
    const decisions = await Promise.all([
      owner.browser.post(`${path}/guests/${secondGuestId}/admit`).set('Origin', origin).send({}),
      owner.browser.post(`${path}/guests/${secondGuestId}/deny`).set('Origin', origin).send({}),
    ]);
    assert.deepEqual(decisions.map((item) => item.status).sort(), [200, 409]);
    const finalGuest = await database.guestIdentity.findUnique({ where: { id: secondGuestId } });
    assert.ok(['ADMITTED', 'DENIED'].includes(finalGuest.status));
    assert.equal(
      await database.meetingParticipant.count({ where: { guestIdentityId: secondGuestId } }),
      finalGuest.status === 'ADMITTED' ? 1 : 0,
    );
    const secondCookie = secondClaim.headers['set-cookie'][0].split(';')[0];
    assert.equal(
      (await supertest(app).get('/guest/admission').set('Cookie', secondCookie)).body.status,
      finalGuest.status,
    );
    await database.meeting.update({
      where: { id: meeting.id },
      data: {
        status: 'ENDED',
        startedAt: new Date(meeting.createdAt.getTime() + 1),
        endedAt: new Date(),
      },
    });
    assert.equal(
      (await supertest(app).get('/guest/admission').set('Cookie', secondCookie)).body.status,
      'EXPIRED',
    );
    assert.ok((await database.accessAudit.count({ where: { meetingId: meeting.id } })) >= 4);
    await database.meeting.update({
      where: { id: otherMeeting.id },
      data: {
        status: 'ENDED',
        startedAt: new Date(otherMeeting.createdAt.getTime() + 1),
        endedAt: new Date(),
      },
    });
    assert.equal(
      (
        await owner.browser
          .post(`/meetings/${otherMeeting.id}/guest-invitations`)
          .set('Origin', origin)
          .send({})
      ).status,
      409,
    );
  } finally {
    if (database) await database.$disconnect();
    await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.end();
  }
});

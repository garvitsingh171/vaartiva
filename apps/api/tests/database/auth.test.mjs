import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';
import test from 'node:test';
import pg from 'pg';
import sharp from 'sharp';
import supertest from 'supertest';
import { createApp } from '../../dist/app.js';
import { createAuth } from '../../dist/auth/auth.js';
import { createDatabaseClient } from '../../dist/database/client.js';

const base = process.env.TEST_DATABASE_URL;
if (!base) throw new Error('TEST_DATABASE_URL is required.');
const url = new URL(base);
if (!['localhost', '127.0.0.1', '::1'].includes(url.hostname) || !url.pathname.endsWith('_test')) {
  throw new Error('Authentication tests require a local _test database.');
}

test('verified registration, session, account settings and password recovery', async () => {
  const name = `vrt027_test_${randomBytes(8).toString('hex')}`;
  const isolated = new URL(url);
  isolated.pathname = `/${name}`;
  const admin = new pg.Client({ connectionString: base });
  await admin.connect();
  let db;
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
      timeout: 60000,
    });
    assert.equal(
      migration.status,
      0,
      `${migration.stdout}${migration.stderr}`.replaceAll(isolated.toString(), '[redacted]'),
    );
    db = createDatabaseClient(isolated.toString());
    const sent = [];
    const objects = new Map();
    const config = {
      publicOrigin: 'http://localhost:3000',
      secret: 'vrt027-auth-integration-secret-32-characters',
      smtp: { host: 'localhost', port: 1025, secure: false, from: 'test@example.test' },
      production: false,
    };
    const auth = createAuth(config, db, async (kind, email, link) =>
      sent.push({ kind, email, link }),
    );
    const storage = {
      send: async (command) => {
        const kind = command.constructor.name;
        const { Key: key, Body: body } = command.input;
        if (kind === 'PutObjectCommand') {
          objects.set(key, body);
          return {};
        }
        if (kind === 'GetObjectCommand') {
          if (!objects.has(key))
            throw Object.assign(new Error('Not found'), { $metadata: { httpStatusCode: 404 } });
          return { Body: Readable.from(objects.get(key)), ContentLength: objects.get(key).length };
        }
        if (kind === 'DeleteObjectCommand') {
          objects.delete(key);
          return {};
        }
        throw new Error(`Unexpected storage command: ${kind}`);
      },
    };
    const app = createApp({
      auth,
      database: db,
      authConfig: config,
      storage: () => ({ client: storage, bucket: 'test' }),
    });
    const browser = supertest.agent(app);
    const forged = await browser
      .post('/api/auth/sign-up/email')
      .set('Origin', config.publicOrigin)
      .send({
        name: 'Forged',
        email: 'forged@example.test',
        password: 'correct horse battery staple',
        emailVerified: true,
      });
    assert.equal(forged.status, 400);
    assert.equal(await db.user.count({ where: { email: 'forged@example.test' } }), 0);
    const signup = await browser
      .post('/api/auth/sign-up/email')
      .set('Origin', config.publicOrigin)
      .send({
        name: 'First User',
        email: 'first@example.test',
        password: 'correct horse battery staple',
      });
    assert.equal(signup.status, 200, JSON.stringify(signup.body));
    assert.equal(
      (await db.user.findUnique({ where: { email: 'first@example.test' } })).emailVerified,
      false,
    );
    assert.equal(sent.length, 1);
    assert.equal(sent[0].kind, 'verification');
    const before = await browser
      .post('/api/auth/sign-in/email')
      .set('Origin', config.publicOrigin)
      .send({ email: 'first@example.test', password: 'correct horse battery staple' });
    assert.notEqual(before.status, 200);
    const verification = new URL(sent[0].link);
    const verified = await browser.get(verification.pathname + verification.search);
    assert.ok([200, 302].includes(verified.status), JSON.stringify(verified.body));
    assert.equal(
      (await db.user.findUnique({ where: { email: 'first@example.test' } })).emailVerified,
      true,
    );
    const signin = await browser
      .post('/api/auth/sign-in/email')
      .set('Origin', config.publicOrigin)
      .send({ email: 'first@example.test', password: 'correct horse battery staple' });
    assert.equal(signin.status, 200, JSON.stringify(signin.body));
    const signedInUser = await db.user.findUnique({ where: { email: 'first@example.test' } });
    const activeSession = await db.session.findFirst({ where: { userId: signedInUser.id } });
    const expiringAt = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000);
    await db.session.update({ where: { id: activeSession.id }, data: { expiresAt: expiringAt } });
    const refreshed = await browser.get('/me');
    assert.equal(refreshed.status, 200);
    assert.ok(
      refreshed.headers['set-cookie']?.some((cookie) =>
        cookie.startsWith('vaartiva.session_token='),
      ),
    );
    assert.ok(
      (await db.session.findUnique({ where: { id: activeSession.id } })).expiresAt > expiringAt,
    );
    const profile = await browser.get('/me');
    assert.equal(profile.status, 200, JSON.stringify(profile.body));
    assert.equal(profile.body.displayName, 'First User');
    const forbidden = await browser
      .patch('/me')
      .set('Origin', config.publicOrigin)
      .send({ email: 'other@example.test' });
    assert.equal(forbidden.status, 400);
    assert.equal(
      (
        await browser
          .patch('/me')
          .set('Origin', 'https://evil.example')
          .send({ displayName: 'Changed' })
      ).status,
      403,
    );
    assert.equal(
      (
        await browser
          .patch('/me/settings')
          .set('Origin', config.publicOrigin)
          .send({ theme: 'UNKNOWN' })
      ).status,
      400,
    );
    const saved = await browser
      .patch('/me/settings')
      .set('Origin', config.publicOrigin)
      .send({ theme: 'DARK', timezone: 'Asia/Kolkata' });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.deepEqual(saved.body, { theme: 'DARK', timezone: 'Asia/Kolkata' });
    const image = await sharp({
      create: { width: 20, height: 20, channels: 3, background: '#9c3d20' },
    })
      .png()
      .toBuffer();
    assert.equal(
      (
        await browser
          .put('/me/avatar')
          .set('Origin', config.publicOrigin)
          .attach('avatar', image, { filename: 'fake.jpg', contentType: 'image/jpeg' })
      ).status,
      400,
    );
    const avatar = await browser
      .put('/me/avatar')
      .set('Origin', config.publicOrigin)
      .attach('avatar', image, { filename: 'avatar.png', contentType: 'image/png' });
    assert.equal(avatar.status, 200, JSON.stringify(avatar.body));
    assert.equal(avatar.body.avatarUrl, '/me/avatar');
    assert.equal(objects.size, 1);
    const replacement = await sharp({
      create: { width: 24, height: 24, channels: 3, background: '#315b73' },
    })
      .jpeg()
      .toBuffer();
    const replaced = await browser
      .put('/me/avatar')
      .set('Origin', config.publicOrigin)
      .attach('avatar', replacement, { filename: 'replacement.jpg', contentType: 'image/jpeg' });
    assert.equal(replaced.status, 200, JSON.stringify(replaced.body));
    assert.equal(objects.size, 1);
    assert.equal(
      (
        await browser
          .put('/me/avatar')
          .set('Origin', config.publicOrigin)
          .attach('avatar', Buffer.alloc(5 * 1024 * 1024 + 1), {
            filename: 'too-large.png',
            contentType: 'image/png',
          })
      ).status,
      413,
    );
    const picture = await browser.get('/me/avatar');
    assert.equal(picture.status, 200);
    assert.equal(picture.headers['content-type'], 'image/webp');
    const other = supertest.agent(app);
    assert.equal(
      (
        await other.post('/api/auth/sign-up/email').set('Origin', config.publicOrigin).send({
          name: 'Second User',
          email: 'second@example.test',
          password: 'second correct horse battery',
        })
      ).status,
      200,
    );
    const secondLink = new URL(sent.at(-1).link);
    await other.get(secondLink.pathname + secondLink.search);
    assert.equal(
      (
        await other
          .post('/api/auth/sign-in/email')
          .set('Origin', config.publicOrigin)
          .send({ email: 'second@example.test', password: 'second correct horse battery' })
      ).status,
      200,
    );
    assert.equal((await other.get('/me/avatar')).status, 404);
    assert.equal((await other.get('/me')).body.email, 'second@example.test');
    const removed = await browser.delete('/me/avatar').set('Origin', config.publicOrigin);
    assert.equal(removed.status, 200);
    assert.equal(removed.body.avatarUrl, null);
    assert.equal(objects.size, 0);
    const signout = await browser
      .post('/api/auth/sign-out')
      .set('Origin', config.publicOrigin)
      .send({});
    assert.equal(signout.status, 200, JSON.stringify(signout.body));
    assert.equal((await browser.get('/me')).status, 401);
    const recovery = await browser
      .post('/api/auth/request-password-reset')
      .set('Origin', config.publicOrigin)
      .send({ email: 'first@example.test', redirectTo: '/reset-password' });
    assert.equal(recovery.status, 200, JSON.stringify(recovery.body));
    assert.equal(sent.at(-1).kind, 'reset');
    const resetLink = new URL(sent.at(-1).link);
    const resetRedirect = await browser.get(resetLink.pathname + resetLink.search);
    assert.equal(resetRedirect.status, 302);
    const resetToken = new URL(
      resetRedirect.headers.location,
      config.publicOrigin,
    ).searchParams.get('token');
    assert.ok(resetToken);
    const reset = await browser
      .post('/api/auth/reset-password')
      .set('Origin', config.publicOrigin)
      .send({ newPassword: 'another correct horse battery', token: resetToken });
    assert.equal(reset.status, 200, JSON.stringify(reset.body));
    assert.notEqual(
      (
        await browser
          .post('/api/auth/sign-in/email')
          .set('Origin', config.publicOrigin)
          .send({ email: 'first@example.test', password: 'correct horse battery staple' })
      ).status,
      200,
    );
    assert.equal(
      (
        await browser
          .post('/api/auth/sign-in/email')
          .set('Origin', config.publicOrigin)
          .send({ email: 'first@example.test', password: 'another correct horse battery' })
      ).status,
      200,
    );
  } finally {
    if (db) await db.$disconnect();
    await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.end();
  }
});

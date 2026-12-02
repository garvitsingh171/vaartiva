import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { Ajv2020 } from 'ajv/dist/2020.js';
import pg from 'pg';
import supertest from 'supertest';
import { parse } from 'yaml';
import { createApp } from '../../dist/app.js';
import { createAuth } from '../../dist/auth/auth.js';
import { createDatabaseClient } from '../../dist/database/client.js';

const require = createRequire(import.meta.url);
const contract = parse(
  readFileSync(
    new URL('../../../../packages/contracts/openapi/business-api.yaml', import.meta.url),
    'utf8',
  ),
);
const ajv = new Ajv2020({ strict: false, allErrors: true });
require('ajv-formats')(ajv);
function resolveSchema(schema) {
  if (schema.$ref) return resolveSchema(contract.components.schemas[schema.$ref.split('/').at(-1)]);
  return Object.fromEntries(
    Object.entries(schema).map(([key, value]) => [
      key,
      Array.isArray(value)
        ? value.map((item) => (item && typeof item === 'object' ? resolveSchema(item) : item))
        : value && typeof value === 'object'
          ? resolveSchema(value)
          : value,
    ]),
  );
}
function assertContract(path, method, status, response) {
  const declared = contract.paths[path][method].responses[String(status)];
  const definition = declared.$ref
    ? contract.components.responses[declared.$ref.split('/').at(-1)]
    : declared;
  const validator = ajv.compile(resolveSchema(definition.content['application/json'].schema));
  assert.equal(response.status, status);
  assert.equal(validator(response.body), true, JSON.stringify(validator.errors));
}

function testDatabaseUrl(value) {
  if (!value) throw new Error('TEST_DATABASE_URL is required.');
  const url = new URL(value);
  if (
    !['postgres:', 'postgresql:'].includes(url.protocol) ||
    !['localhost', '127.0.0.1', '::1'].includes(url.hostname) ||
    !url.pathname.endsWith('_test')
  )
    throw new Error('Workspace tests require a local _test database.');
  return url;
}

const base = testDatabaseUrl(process.env.TEST_DATABASE_URL);
const origin = 'http://localhost:3000';
const password = 'correct horse battery staple';

test('workspace authorization, provisioning, and PostgreSQL invariants', async () => {
  const name = `vrt028_test_${randomBytes(8).toString('hex')}`;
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
    const messages = new Map();
    const config = {
      publicOrigin: origin,
      secret: 'vrt028-workspace-integration-secret-32-characters',
      smtp: { host: 'localhost', port: 1025, secure: false, from: 'test@example.test' },
      production: false,
    };
    const auth = createAuth(config, database, async (_kind, email, link) =>
      messages.set(email, link),
    );
    const app = createApp({
      auth,
      database,
      authConfig: config,
      storage: () => {
        throw new Error('Storage not needed.');
      },
    });

    async function registeredBrowser(email) {
      const browser = supertest.agent(app);
      const signup = await browser
        .post('/api/auth/sign-up/email')
        .set('Origin', origin)
        .send({ name: email.split('@')[0], email, password });
      assert.equal(signup.status, 200, JSON.stringify(signup.body));
      const verification = new URL(messages.get(email));
      const verified = await browser.get(verification.pathname + verification.search);
      assert.ok([200, 302].includes(verified.status));
      const signin = await browser
        .post('/api/auth/sign-in/email')
        .set('Origin', origin)
        .send({ email, password });
      assert.equal(signin.status, 200, JSON.stringify(signin.body));
      return { browser, id: (await database.user.findUnique({ where: { email } })).id };
    }

    const anonymous = supertest(app);
    assertContract(
      '/me/workspaces/initialize',
      'post',
      401,
      await anonymous.post('/me/workspaces/initialize').set('Origin', origin),
    );
    assert.equal((await anonymous.get('/workspaces')).status, 401);
    assert.equal(
      (await anonymous.post('/workspaces').set('Origin', origin).send({ name: 'No' })).status,
      401,
    );

    const alice = await registeredBrowser('alice@example.test');
    const bob = await registeredBrowser('bob@example.test');
    const initialized = await Promise.all(
      Array.from({ length: 8 }, () =>
        alice.browser.post('/me/workspaces/initialize').set('Origin', origin).send({}),
      ),
    );
    assert.ok(
      initialized.every((response) => response.status === 200),
      initialized.map((response) => response.body),
    );
    assertContract('/me/workspaces/initialize', 'post', 200, initialized[0]);
    const personalId = initialized[0].body.id;
    assert.ok(initialized.every((response) => response.body.id === personalId));
    assert.equal(initialized[0].body.type, 'PERSONAL');
    assert.equal(initialized[0].body.role, 'OWNER');
    assert.equal(await database.workspace.count({ where: { type: 'PERSONAL' } }), 1);
    assert.equal(
      await database.workspaceMember.count({
        where: { workspaceId: personalId, userId: alice.id, role: 'OWNER', removedAt: null },
      }),
      1,
    );
    assertContract(
      '/workspaces/{workspaceId}',
      'get',
      404,
      await bob.browser.get(`/workspaces/${personalId}`),
    );
    assert.equal(
      (
        await bob.browser
          .patch(`/workspaces/${personalId}`)
          .set('Origin', origin)
          .send({ name: 'Stolen' })
      ).status,
      404,
    );
    assert.equal((await bob.browser.get('/workspaces')).body.workspaces.length, 0);
    assertContract(
      '/workspaces/{workspaceId}',
      'get',
      400,
      await alice.browser.get('/workspaces/not-a-uuid'),
    );
    assert.equal(
      (
        await alice.browser
          .post('/workspaces')
          .set('Origin', origin)
          .send({ name: 'Invalid', role: 'OWNER' })
      ).status,
      400,
    );
    assert.equal(
      (await alice.browser.post('/workspaces').set('Origin', origin).send({ name: ' ' })).status,
      400,
    );
    assert.equal(
      (
        await alice.browser
          .post('/workspaces')
          .set('Origin', 'https://evil.example')
          .send({ name: 'Forged' })
      ).status,
      403,
    );

    const renamedPersonal = await alice.browser
      .patch(`/workspaces/${personalId}`)
      .set('Origin', origin)
      .send({ name: 'My Space' });
    assert.equal(renamedPersonal.status, 200, JSON.stringify(renamedPersonal.body));
    assertContract('/workspaces/{workspaceId}', 'patch', 200, renamedPersonal);
    assert.equal(
      (await alice.browser.post('/me/workspaces/initialize').set('Origin', origin).send({})).body
        .name,
      'My Space',
    );

    const firstOrganization = await alice.browser
      .post('/workspaces')
      .set('Origin', origin)
      .send({ name: 'Engineering' });
    assert.equal(firstOrganization.status, 201, JSON.stringify(firstOrganization.body));
    assertContract('/workspaces', 'post', 201, firstOrganization);
    assert.equal(firstOrganization.body.type, 'ORGANIZATION');
    assert.equal(firstOrganization.body.role, 'OWNER');
    assert.equal(
      await database.workspaceMember.count({
        where: {
          workspaceId: firstOrganization.body.id,
          userId: alice.id,
          role: 'OWNER',
          removedAt: null,
        },
      }),
      1,
    );
    const secondOrganization = await alice.browser
      .post('/workspaces')
      .set('Origin', origin)
      .send({ name: 'Engineering' });
    assert.equal(secondOrganization.status, 201, JSON.stringify(secondOrganization.body));
    assert.notEqual(firstOrganization.body.id, secondOrganization.body.id);
    const firstPage = await alice.browser.get('/workspaces?limit=1');
    assert.equal(firstPage.status, 200);
    assertContract('/workspaces', 'get', 200, firstPage);
    assert.equal(firstPage.body.workspaces.length, 1);
    assert.ok(firstPage.body.nextCursor);
    const secondPage = await alice.browser.get(
      `/workspaces?limit=1&cursor=${firstPage.body.nextCursor}`,
    );
    assert.equal(secondPage.status, 200);
    assert.notEqual(secondPage.body.workspaces[0].id, firstPage.body.workspaces[0].id);
    assert.equal(
      (await bob.browser.get(`/workspaces?cursor=${firstPage.body.nextCursor}`)).status,
      400,
    );

    const member = await database.workspaceMember.create({
      data: {
        workspaceId: firstOrganization.body.id,
        userId: bob.id,
        role: 'MEMBER',
      },
    });
    const memberRead = await bob.browser.get(`/workspaces/${firstOrganization.body.id}`);
    assertContract('/workspaces/{workspaceId}', 'get', 200, memberRead);
    assert.equal(memberRead.body.role, 'MEMBER');
    assertContract(
      '/workspaces/{workspaceId}',
      'patch',
      403,
      await bob.browser
        .patch(`/workspaces/${firstOrganization.body.id}`)
        .set('Origin', origin)
        .send({ name: 'No' }),
    );
    await database.workspaceMember.update({ where: { id: member.id }, data: { role: 'ADMIN' } });
    assert.equal(
      (
        await bob.browser
          .patch(`/workspaces/${firstOrganization.body.id}`)
          .set('Origin', origin)
          .send({ name: 'Shared Engineering' })
      ).status,
      200,
    );
    await database.workspaceMember.update({
      where: { id: member.id },
      data: { removedAt: new Date() },
    });
    assert.equal((await bob.browser.get(`/workspaces/${firstOrganization.body.id}`)).status, 404);
    assert.equal((await bob.browser.get('/workspaces')).body.workspaces.length, 0);

    const bobPersonal = await bob.browser
      .post('/me/workspaces/initialize')
      .set('Origin', origin)
      .send({});
    assert.equal(bobPersonal.status, 200, JSON.stringify(bobPersonal.body));
    assert.notEqual(bobPersonal.body.id, personalId);
    assert.equal((await alice.browser.get(`/workspaces/${bobPersonal.body.id}`)).status, 404);

    const direct = new pg.Client({ connectionString: isolated.toString() });
    await direct.connect();
    try {
      async function rejected(statement, values, code) {
        await assert.rejects(direct.query(statement, values), (error) => error.code === code);
      }
      await rejected(
        'UPDATE workspaces SET type=$1 WHERE id=$2',
        ['ORGANIZATION', personalId],
        '23514',
      );
      await rejected(
        "INSERT INTO workspace_members (workspace_id,user_id,role) VALUES ($1,$2,'MEMBER')",
        [personalId, bob.id],
        '23514',
      );
      await rejected(
        "INSERT INTO workspace_members (workspace_id,user_id,role) VALUES ($1,$2,'OWNER')",
        [personalId, bob.id],
        '23514',
      );
      await rejected(
        'UPDATE workspace_members SET user_id=$1 WHERE workspace_id=$2',
        [bob.id, personalId],
        '23514',
      );
      await rejected(
        'UPDATE workspace_members SET removed_at=now() WHERE workspace_id=$1',
        [personalId],
        '23514',
      );
      await direct.query('BEGIN');
      const extra = (
        await direct.query(
          "INSERT INTO workspaces (name,type) VALUES ('Duplicate','PERSONAL') RETURNING id",
        )
      ).rows[0].id;
      await rejected(
        "INSERT INTO workspace_members (workspace_id,user_id,role) VALUES ($1,$2,'OWNER')",
        [extra, alice.id],
        '23505',
      );
      await direct.query('ROLLBACK');
      assert.equal(await database.workspace.count({ where: { id: extra } }), 0);
      const unregistered = await database.user.create({
        data: { email: 'service@example.test', displayName: 'Service identity' },
      });
      await direct.query('BEGIN');
      const privateId = (
        await direct.query(
          "INSERT INTO workspaces (name,type) VALUES ('Invalid personal','PERSONAL') RETURNING id",
        )
      ).rows[0].id;
      await rejected(
        "INSERT INTO workspace_members (workspace_id,user_id,role) VALUES ($1,$2,'OWNER')",
        [privateId, unregistered.id],
        '23514',
      );
      await direct.query('ROLLBACK');
      await direct.query('BEGIN');
      await direct.query("INSERT INTO workspaces (name,type) VALUES ('Orphan','ORGANIZATION')");
      await rejected('COMMIT', [], '23514');
      await direct.query('ROLLBACK');
    } finally {
      await direct.end();
    }

    // Independent PostgreSQL sessions must serialize attempts to claim a third user's personal space.
    const carol = await registeredBrowser('carol@example.test');
    async function directProvision() {
      const client = new pg.Client({ connectionString: isolated.toString() });
      await client.connect();
      try {
        await client.query('BEGIN');
        const workspaceId = (
          await client.query(
            "INSERT INTO workspaces (name,type) VALUES ('Concurrent','PERSONAL') RETURNING id",
          )
        ).rows[0].id;
        await client.query(
          "INSERT INTO workspace_members (workspace_id,user_id,role) VALUES ($1,$2,'OWNER')",
          [workspaceId, carol.id],
        );
        await client.query('COMMIT');
        return { committed: true, workspaceId };
      } catch (error) {
        await client.query('ROLLBACK');
        if (error.code !== '23505') throw error;
        return { committed: false };
      } finally {
        await client.end();
      }
    }
    const claims = await Promise.all([directProvision(), directProvision()]);
    assert.equal(claims.filter((claim) => claim.committed).length, 1);
    assert.equal(
      await database.workspaceMember.count({
        where: { userId: carol.id, removedAt: null, workspace: { type: 'PERSONAL' } },
      }),
      1,
    );
  } finally {
    if (database) await database.$disconnect();
    await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.end();
  }
});

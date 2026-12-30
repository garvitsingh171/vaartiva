import assert from 'node:assert/strict';
import { assertKnowledgeDiscovery } from './knowledge-discovery.assert.mjs';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import net from 'node:net';
import test from 'node:test';
import pg from 'pg';
import supertest from 'supertest';
import {
  CreateBucketCommand,
  DeleteBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import { createApp } from '../../dist/app.js';
import { createDatabaseClient, assertRestrictedRuntime } from '../../dist/database/client.js';
import { withAuthorizationContext } from '../../dist/database/authorization-context.js';
import { knowledgeReadiness } from '../../dist/integrations/ai-worker/client.js';
import { createObjectStorageClient } from '../../dist/integrations/object-storage/client.js';
import { parseEnvironment } from '../../dist/config/env.js';
import {
  invokeKnowledgeWorker,
  processOneKnowledgeIngestion,
  processOneKnowledgeCleanup,
  KnowledgeProcessingError,
} from '../../dist/modules/knowledge/knowledge-processor.js';

const base = new URL(process.env.TEST_DATABASE_URL ?? '');
if (
  !['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname) ||
  !base.pathname.endsWith('_test')
)
  throw new Error('Knowledge tests require a disposable local _test database.');
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const origin = 'http://localhost:3000';
const eicar = Buffer.from('X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*');

async function port() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const number = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return number;
}

test(
  'VRT-086–090: restricted roles, immutable private upload, authenticated worker, exact citations and deletion',
  { timeout: 120000 },
  async (t) => {
    const suffix = randomBytes(6).toString('hex');
    const name = `knowledge_${suffix}`;
    const appRole = `knowledge_app_${suffix}`;
    const workerRole = `knowledge_worker_${suffix}`;
    const password = randomBytes(20).toString('hex');
    const isolated = new URL(base);
    isolated.pathname = `/${name}`;
    const appUrl = new URL(isolated);
    appUrl.username = appRole;
    appUrl.password = password;
    const workerUrl = new URL(isolated);
    workerUrl.username = workerRole;
    workerUrl.password = password;
    const admin = new pg.Client({ connectionString: base.toString() });
    const owner = new pg.Pool({ connectionString: isolated.toString() });
    let appDb, worker, child, scanner, storage;
    const temp = await mkdtemp(join(tmpdir(), 'vaartiva-knowledge-'));
    const bucket = `knowledge-${suffix}`;
    await admin.connect();
    try {
      await admin.query(`CREATE ROLE "${appRole}" LOGIN PASSWORD '${password}'`);
      await admin.query(`CREATE ROLE "${workerRole}" LOGIN PASSWORD '${password}'`);
      await admin.query(`GRANT vaartiva_app TO "${appRole}"`);
      await admin.query(`GRANT vaartiva_privacy TO "${workerRole}"`);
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
        (migration.stdout + migration.stderr).replaceAll(isolated.toString(), '[redacted]'),
      );
      appDb = createDatabaseClient(appUrl.toString());
      worker = new pg.Pool({ connectionString: workerUrl.toString() });
      await assertRestrictedRuntime(appDb);
      const workspace = randomUUID(),
        otherWorkspace = randomUUID(),
        alice = randomUUID(),
        bob = randomUUID(),
        outsider = randomUUID();
      const members = [randomUUID(), randomUUID(), randomUUID()];
      const sessions = [randomUUID(), randomUUID(), randomUUID()];
      const principals = [alice, bob, outsider].map((userId, i) => ({
        kind: 'registered',
        userId,
        sessionId: sessions[i],
      }));
      const connection = await owner.connect();
      try {
        await connection.query('BEGIN');
        for (const [i, id] of [alice, bob, outsider].entries()) {
          await connection.query(
            'INSERT INTO users(id,email,display_name,email_verified) VALUES($1,$2,$3,true)',
            [id, `knowledge-${i}-${suffix}@example.test`, `User ${i}`],
          );
          await connection.query(
            "INSERT INTO auth_accounts(user_id,account_id,provider_id) VALUES($1,$2,'credential')",
            [id, id],
          );
          await connection.query(
            "INSERT INTO auth_sessions(id,user_id,token,expires_at) VALUES($1,$2,$3,CURRENT_TIMESTAMP+interval '1 day')",
            [sessions[i], id, randomUUID()],
          );
        }
        await connection.query(
          "INSERT INTO workspaces(id,name,type) VALUES($1,'Knowledge org','ORGANIZATION'),($2,'Other org','ORGANIZATION')",
          [workspace, otherWorkspace],
        );
        await connection.query(
          "INSERT INTO workspace_members(id,workspace_id,user_id,role) VALUES($1,$2,$3,'OWNER'),($4,$2,$5,'MEMBER'),($6,$7,$8,'OWNER')",
          [members[0], workspace, alice, members[1], bob, members[2], otherWorkspace, outsider],
        );
        await connection.query('COMMIT');
      } catch (error) {
        await connection.query('ROLLBACK');
        throw error;
      } finally {
        connection.release();
      }
      const config = parseEnvironment().objectStorage;
      assert.equal(config?.provider, 'moto');
      const client = createObjectStorageClient(config);
      storage = { client, bucket };
      await client.send(new CreateBucketCommand({ Bucket: bucket }));
      const auth = {
        api: {
          getSession: async ({ headers }) => {
            const index = [alice, bob, outsider].indexOf(headers.get('x-knowledge-test-user'));
            return {
              headers: new Headers(),
              response:
                index < 0
                  ? null
                  : {
                      user: { id: [alice, bob, outsider][index], emailVerified: true },
                      session: { id: sessions[index] },
                    },
            };
          },
        },
        handler: (_req, res) => res.end(),
      };
      const app = createApp({
        auth,
        database: appDb,
        authConfig: {
          publicOrigin: origin,
          secret: 'knowledge-test-only-secret-at-least-32-characters',
          production: false,
          smtp: { host: '127.0.0.1', port: 1025, secure: false, from: 'test@example.test' },
        },
        storage: () => storage,
      });
      const request = (user, method, path, body) => {
        const req = supertest(app)
          [method](path)
          .set('x-knowledge-test-user', user)
          .set('Origin', origin);
        return body === undefined ? req : req.send(body);
      };
      const path = `/workspaces/${workspace}/knowledge`;
      const ctx = (who, op) =>
        withAuthorizationContext(
          appDb,
          { kind: 'registered', principal: principals[who], workspaceId: workspace },
          op,
        );
      let scope, document, version, run, citation, version2;
      await t.test(
        'VRT-086 private owner, explicit grant, tenant isolation and default denial',
        async () => {
          assert.equal((await supertest(app).get(`${path}/scopes`)).status, 401);
          const created = await request(alice, 'post', `${path}/scopes`, { visibility: 'PRIVATE' });
          assert.equal(created.status, 201, JSON.stringify(created.body));
          scope = created.body.id;
          assert.equal((await request(bob, 'get', `${path}/scopes`)).body.scopes.length, 0);
          assert.equal((await request(outsider, 'get', `${path}/scopes`)).status, 404);
          assert.equal(
            (
              await request(bob, 'put', `${path}/scopes/${scope}/grants/${members[1]}`, {
                permission: 'WRITE',
              })
            ).status,
            404,
          );
          assert.equal(
            (
              await request(alice, 'put', `${path}/scopes/${scope}/grants/${members[2]}`, {
                permission: 'READ',
              })
            ).status,
            404,
          );
          assert.equal(
            (await request(alice, 'post', `${path}/scopes`, { visibility: 'PUBLIC' })).status,
            400,
          );
          assert.equal((await ctx(1, (tx) => tx.knowledgeScope.findMany())).length, 0);
          assert.equal(
            (await appDb.knowledgeScope.findMany()).length,
            0,
            'RLS denies missing transaction context',
          );
          const doc = await request(alice, 'post', `${path}/scopes/${scope}/documents`, {
            title: 'Private source',
          });
          assert.equal(doc.status, 201, JSON.stringify(doc.body));
          document = doc.body.id;
          assert.equal((await request(bob, 'get', `${path}/documents/${document}`)).status, 404);
          assert.equal(
            (
              await request(alice, 'put', `${path}/scopes/${scope}/grants/${members[1]}`, {
                permission: 'READ',
              })
            ).status,
            200,
          );
          assert.equal((await request(bob, 'get', `${path}/documents/${document}`)).status, 200);
          assert.equal(
            (
              await request(bob, 'post', `${path}/documents/${document}/versions/uploads`, {
                displayName: 'x.txt',
                contentType: 'text/plain',
                sizeBytes: 1,
                sha256: '0'.repeat(64),
                requestId: randomUUID(),
              })
            ).status,
            404,
          );
          const privileges = await worker.query(
            "SELECT has_table_privilege(current_user,'knowledge_access_grants','INSERT') AS acl,has_table_privilege(current_user,'knowledge_documents','SELECT') AS read",
          );
          assert.deepEqual(privileges.rows[0], { acl: false, read: false });
        },
      );
      await t.test(
        'VRT-086 organization, personal and meeting inheritance and composite ownership constraints',
        async () => {
          const meeting = randomUUID();
          const connection = await owner.connect();
          try {
            await connection.query('BEGIN');
            await connection.query(
              "INSERT INTO meetings(id,workspace_id,created_by_membership_id,title) VALUES($1,$2,$3,'Knowledge meeting')",
              [meeting, workspace, members[0]],
            );
            await connection.query(
              "INSERT INTO meeting_participants(workspace_id,meeting_id,workspace_member_id,role) VALUES($1,$2,$3,'HOST'),($1,$2,$4,'PARTICIPANT')",
              [workspace, meeting, members[0], members[1]],
            );
            await connection.query('COMMIT');
          } catch (error) {
            await connection.query('ROLLBACK');
            throw error;
          } finally {
            connection.release();
          }
          const org = await request(alice, 'post', `${path}/scopes`, {
            visibility: 'ORGANIZATION',
          });
          const meetingScope = await request(alice, 'post', `${path}/scopes`, {
            visibility: 'MEETING',
            meetingId: meeting,
          });
          assert.equal(org.status, 201, JSON.stringify(org.body));
          assert.equal(meetingScope.status, 201, JSON.stringify(meetingScope.body));
          const accessible = await request(bob, 'get', `${path}/scopes`);
          assert.ok(accessible.body.scopes.some((s) => s.id === org.body.id));
          assert.ok(accessible.body.scopes.some((s) => s.id === meetingScope.body.id));
          assert.equal(
            (await request(bob, 'post', `${path}/scopes`, { visibility: 'ORGANIZATION' })).status,
            404,
          );
          assert.equal(
            (
              await request(bob, 'post', `${path}/scopes`, {
                visibility: 'MEETING',
                meetingId: meeting,
              })
            ).status,
            404,
          );
          await owner.query(
            'DELETE FROM meeting_participants WHERE meeting_id=$1 AND workspace_member_id=$2',
            [meeting, members[1]],
          );
          assert.equal(
            (await request(bob, 'get', `${path}/scopes`)).body.scopes.some(
              (s) => s.id === meetingScope.body.id,
            ),
            false,
          );
          assert.equal(
            (await request(bob, 'get', `${path}/scopes`)).body.scopes.some((s) => s.id === scope),
            true,
            'explicit grant stays independent of meeting membership',
          );
          await assert.rejects(
            ctx(1, (tx) =>
              tx.knowledgeAccessGrant.create({
                data: {
                  scopeId: scope,
                  workspaceId: workspace,
                  membershipId: members[2],
                  permission: 'WRITE',
                },
              }),
            ),
          );
          await assert.rejects(
            ctx(0, (tx) =>
              tx.knowledgeAccessGrant.create({
                data: {
                  scopeId: scope,
                  workspaceId: workspace,
                  membershipId: members[2],
                  permission: 'READ',
                },
              }),
            ),
          );
          const personal = randomUUID(),
            personalOwner = randomUUID();
          const conn = await owner.connect();
          try {
            await conn.query('BEGIN');
            await conn.query(
              "INSERT INTO workspaces(id,name,type) VALUES($1,'Personal','PERSONAL')",
              [personal],
            );
            await conn.query(
              "INSERT INTO workspace_members(id,workspace_id,user_id,role) VALUES($1,$2,$3,'OWNER')",
              [personalOwner, personal, alice],
            );
            await conn.query('COMMIT');
          } catch (error) {
            await conn.query('ROLLBACK');
            throw error;
          } finally {
            conn.release();
          }
          const own = await request(alice, 'post', `/workspaces/${personal}/knowledge/scopes`, {
            visibility: 'PRIVATE',
          });
          assert.equal(own.status, 201, JSON.stringify(own.body));
          assert.equal(
            (await request(bob, 'get', `/workspaces/${personal}/knowledge/scopes`)).status,
            404,
          );
          assert.equal(
            (
              await request(alice, 'post', `/workspaces/${personal}/knowledge/scopes`, {
                visibility: 'ORGANIZATION',
              })
            ).status,
            404,
          );
          assert.equal(
            (await supertest(app).get(`${path}/scopes`).set('Cookie', 'vaartiva.guest=test-only'))
              .status,
            401,
          );
        },
      );
      const bytes = Buffer.from('# Evidence\r\n\r\nHello हिन्दी 😀. Exact source version.');
      const docPath = `${path}/documents/${document}`;
      const upload = async (data, extra = {}) =>
        request(alice, 'post', `${docPath}/versions/uploads`, {
          displayName: 'evidence.md',
          contentType: 'text/markdown',
          sizeBytes: data.length,
          sha256: sha(data),
          requestId: randomUUID(),
          ...extra,
        });
      await t.test(
        'VRT-087 restricted capability, mandatory post-upload integrity and immutable snapshot',
        async () => {
          for (const extra of [
            { sizeBytes: 0 },
            { sizeBytes: 20971521 },
            { contentType: 'application/javascript' },
            { sha256: 'bad' },
            { objectKey: 'arbitrary' },
            { ownerUserId: bob },
          ])
            assert.equal((await upload(bytes, extra)).status, 400);
          const result = await upload(bytes);
          assert.equal(result.status, 201, JSON.stringify(result.body));
          version = result.body.version.id;
          const capability = result.body.upload;
          assert.equal(
            (await request(alice, 'get', `${docPath}/versions/${version}/download`)).status,
            404,
          );
          assert.equal(
            (await request(alice, 'post', `${docPath}/versions/${version}/complete`, {})).status,
            409,
          );
          assert.equal(
            (
              await fetch(capability.url, {
                method: 'PUT',
                headers: capability.headers,
                body: bytes,
              })
            ).ok,
            true,
          );
          const changed = new URL(capability.url);
          changed.pathname = changed.pathname.replace('staging', 'verified');
          // Moto does not enforce SigV4. Do not mistake emulator acceptance for production proof.
          const completed = await request(
            alice,
            'post',
            `${docPath}/versions/${version}/complete`,
            {},
          );
          assert.equal(completed.status, 202, JSON.stringify(completed.body));
          run = completed.body.runId;
          assert.equal(completed.body.version.status, 'QUARANTINED');
          assert.equal(
            (await request(alice, 'post', `${docPath}/versions/${version}/complete`, {})).body
              .runId,
            run,
          );
          assert.equal(
            (await request(alice, 'get', `${docPath}/versions/${version}/download`)).status,
            404,
          );
          assert.equal(
            (await request(alice, 'get', `${docPath}/versions/${version}/content`)).status,
            404,
          );
          await client.send(
            new PutObjectCommand({
              Bucket: bucket,
              Key: `knowledge/staging/${version}`,
              Body: Buffer.from('tampered'),
              ContentType: 'text/markdown',
            }),
          );
          const snapshot = await client.send(
            new GetObjectCommand({ Bucket: bucket, Key: `knowledge/verified/${version}` }),
          );
          assert.equal(sha(await snapshot.Body.transformToByteArray()), sha(bytes));
          assert.equal((await ctx(1, (tx) => tx.knowledgeChunk.findMany())).length, 0);
          await assert.rejects(
            ctx(0, (tx) =>
              tx.knowledgeDocumentVersion.update({
                where: { id: version },
                data: { objectKey: 'forged' },
              }),
            ),
          );
        },
      );
      // Network-scanner double is isolated to this test when no real clamd test port is supplied.
      let scannerPort = Number(process.env.KNOWLEDGE_TEST_SCANNER_PORT ?? 0);
      if (!scannerPort) {
        scanner = net.createServer((socket) => {
          const chunks = [];
          socket.on('data', (part) => {
            chunks.push(part);
            const data = Buffer.concat(chunks);
            if (data.equals(Buffer.from('zPING\0'))) return socket.end('PONG\0');
            if (data.length >= 14 && data.subarray(-4).equals(Buffer.alloc(4)))
              socket.end(
                data.includes(eicar) ? 'stream: Eicar-Test-Signature FOUND\0' : 'stream: OK\0',
              );
          });
        });
        await new Promise((resolve) => scanner.listen(0, '127.0.0.1', resolve));
        scannerPort = scanner.address().port;
      }
      const { privateKey, publicKey } = generateKeyPairSync('ed25519');
      const privateFile = join(temp, 'private.pem'),
        publicFile = join(temp, 'public.pem');
      await writeFile(privateFile, privateKey.export({ type: 'pkcs8', format: 'pem' }), {
        mode: 0o600,
      });
      await writeFile(publicFile, publicKey.export({ type: 'spki', format: 'pem' }));
      const workerPort = await port();
      child = spawn(
        'uv',
        [
          'run',
          '--directory',
          temp,
          '--project',
          fileURLToPath(new URL('../../../../services/ai-worker', import.meta.url)),
          '--locked',
          'uvicorn',
          'app.main:create_app',
          '--app-dir',
          fileURLToPath(new URL('../../../../services/ai-worker', import.meta.url)),
          '--factory',
          '--host',
          '127.0.0.1',
          '--port',
          String(workerPort),
        ],
        {
          cwd: new URL('../../../..', import.meta.url),
          env: {
            PATH: process.env.PATH,
            PYTHONPATH: fileURLToPath(new URL('../../../../services/ai-worker', import.meta.url)),
            UV_CACHE_DIR: process.env.UV_CACHE_DIR,
            UV_OFFLINE: '1',
            AI_WORKER_ENV: 'test',
            SERVICE_AUTH_PUBLIC_KEYS: JSON.stringify({ test: publicFile }),
            KNOWLEDGE_PROCESSING_ENABLED: 'true',
            KNOWLEDGE_SCANNER_HOST: '127.0.0.1',
            KNOWLEDGE_SCANNER_PORT: String(scannerPort),
          },
          stdio: ['ignore', 'ignore', 'pipe'],
        },
      );
      const workerErrors = [];
      child.stderr.on('data', (part) => workerErrors.push(part));
      const workerConfig = {
        url: `http://127.0.0.1:${workerPort}`,
        keyId: 'test',
        privateKeyFile: privateFile,
        production: false,
      };
      for (let n = 0; n < 100; n++) {
        try {
          if ((await fetch(`${workerConfig.url}/health`)).ok) break;
        } catch {}
        if (n === 99) assert.fail(Buffer.concat(workerErrors).toString());
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      await t.test(
        'signed readiness verifies scanner health and limits without claiming the upload',
        async () => {
          assert.equal(await knowledgeReadiness(workerConfig, 10485760), 'READY');
          assert.equal(await knowledgeReadiness(workerConfig, 20971520), 'SIZE_LIMIT_MISMATCH');
          assert.equal(
            await knowledgeReadiness({ ...workerConfig, keyId: 'unknown' }, 10485760),
            'SERVICE_AUTH_FAILED',
          );
          assert.equal(
            (await request(alice, 'get', `${docPath}/versions/${version}/content`)).status,
            404,
          );
          assert.equal((await ctx(0, (tx) => tx.knowledgeChunk.findMany())).length, 0);
        },
      );
      const processOne = () =>
        processOneKnowledgeIngestion(worker, storage, (job, data) =>
          invokeKnowledgeWorker(workerConfig, job, data),
        );
      await t.test(
        'VRT-088/090 actual authenticated Python worker scans snapshot and atomically publishes',
        async () => {
          assert.equal(
            (
              await fetch(`${workerConfig.url}/internal/knowledge/process`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: '{}',
              })
            ).status,
            401,
          );
          assert.deepEqual((await Promise.all([processOne(), processOne()])).sort(), [
            'idle',
            'processed',
          ]);
          const status = await request(alice, 'get', `${docPath}/versions/${version}`);
          assert.equal(status.body.version.status, 'READY', JSON.stringify(status.body));
          const download = await request(alice, 'get', `${docPath}/versions/${version}/download`);
          assert.equal(download.status, 200, JSON.stringify(download.body));
          assert.equal(
            sha(new Uint8Array(await (await fetch(download.body.url)).arrayBuffer())),
            sha(bytes),
          );
          const content = await request(alice, 'get', `${docPath}/versions/${version}/content`);
          assert.equal(content.status, 200, JSON.stringify(content.body));
          const block = content.body.blocks.find((b) => b.text.includes('हिन्दी'));
          citation = {
            versionId: version,
            runId: run,
            block: block.index,
            start: 0,
            end: Array.from(block.text).length,
          };
          const resolved = await request(bob, 'post', `${docPath}/citations/resolve`, citation);
          assert.equal(resolved.status, 200, JSON.stringify(resolved.body));
          assert.equal(resolved.body.text, block.text);
          const chunks = await ctx(1, (tx) =>
            tx.knowledgeChunk.findMany({ where: { runId: run } }),
          );
          assert.ok(chunks.length > 0);
          assert.ok(chunks.every((c) => c.spans.every((s) => s.end > s.start)));
          assert.equal(
            (await request(outsider, 'post', `${docPath}/citations/resolve`, citation)).status,
            404,
          );
          assert.equal(
            (
              await request(alice, 'post', `${docPath}/citations/resolve`, {
                ...citation,
                end: 999999,
              })
            ).status,
            404,
          );
          assert.equal(
            (
              await request(alice, 'post', `${docPath}/citations/resolve`, {
                ...citation,
                runId: randomUUID(),
              })
            ).status,
            404,
          );
        },
      );
      await t.test(
        'VRT-087 existing workspace attachment promotion reuses file authorization and quarantine',
        async () => {
          const data = Buffer.from('Existing workspace attachment.');
          const files = `/workspaces/${workspace}/files`;
          const file = await request(alice, 'post', `${files}/uploads`, {
            displayName: 'shared.txt',
            contentType: 'text/plain',
            sizeBytes: data.length,
            sha256: sha(data),
            requestId: randomUUID(),
          });
          assert.equal(file.status, 201, JSON.stringify(file.body));
          const uploaded = await supertest(app)
            .put(`${files}/${file.body.id}/content`)
            .set('x-knowledge-test-user', alice)
            .set('Origin', origin)
            .attach('file', data, 'shared.txt');
          assert.equal(uploaded.status, 200, JSON.stringify(uploaded.body));
          assert.equal(
            (await request(alice, 'post', `${files}/${file.body.id}/finalize`, {})).status,
            200,
          );
          const target = await request(alice, 'post', `${path}/scopes/${scope}/documents`, {
            title: 'Promoted attachment',
          });
          assert.equal(target.status, 201, JSON.stringify(target.body));
          const promoted = await request(
            alice,
            'post',
            `${path}/documents/${target.body.id}/versions/from-file`,
            { fileId: file.body.id, requestId: randomUUID() },
          );
          assert.equal(promoted.status, 202, JSON.stringify(promoted.body));
          assert.equal(promoted.body.version.status, 'QUARANTINED');
          await processOne();
          assert.equal(
            (
              await request(
                alice,
                'get',
                `${path}/documents/${target.body.id}/versions/${promoted.body.version.id}/download`,
              )
            ).status,
            200,
          );
        },
      );
      await t.test(
        'VRT-089 simultaneous replacements, failed replacement, immutable history and out-of-order activation',
        async () => {
          const newBytes = Buffer.from('Replacement evidence.');
          const [second, third] = await Promise.all([upload(newBytes), upload(newBytes)]);
          assert.equal(second.status, 201, JSON.stringify(second.body));
          assert.equal(third.status, 201, JSON.stringify(third.body));
          assert.deepEqual([second.body.version.number, third.body.version.number].sort(), [2, 3]);
          const newer = second.body.version.number === 3 ? second : third,
            older = newer === second ? third : second;
          for (const result of [newer, older]) {
            assert.equal(
              (
                await fetch(result.body.upload.url, {
                  method: 'PUT',
                  headers: result.body.upload.headers,
                  body: newBytes,
                })
              ).ok,
              true,
            );
            assert.equal(
              (
                await request(
                  alice,
                  'post',
                  `${docPath}/versions/${result.body.version.id}/complete`,
                  {},
                )
              ).status,
              202,
            );
          }
          // Force higher sequence first, then process lower sequence to prove activation cannot roll back.
          await owner.query(
            "UPDATE knowledge_ingestion_runs SET next_attempt_at=clock_timestamp()+interval '1 hour' WHERE version_id=$1",
            [older.body.version.id],
          );
          await processOne();
          version2 = newer.body.version.id;
          await owner.query(
            'UPDATE knowledge_ingestion_runs SET next_attempt_at=clock_timestamp() WHERE version_id=$1',
            [older.body.version.id],
          );
          await processOne();
          assert.equal((await request(alice, 'get', docPath)).body.activeVersionId, version2);
          assert.equal(
            (await request(alice, 'post', `${docPath}/citations/resolve`, citation)).status,
            200,
          );
          const bad = await upload(eicar);
          assert.equal(bad.status, 201);
          await fetch(bad.body.upload.url, {
            method: 'PUT',
            headers: bad.body.upload.headers,
            body: eicar,
          });
          await request(alice, 'post', `${docPath}/versions/${bad.body.version.id}/complete`, {});
          await processOne();
          const rejected = await request(
            alice,
            'get',
            `${docPath}/versions/${bad.body.version.id}`,
          );
          assert.equal(rejected.body.version.status, 'REJECTED', JSON.stringify(rejected.body));
          assert.equal(rejected.body.version.scanStatus, 'INFECTED');
          assert.equal(
            (await request(alice, 'post', `${docPath}/versions/${bad.body.version.id}/retry`, {}))
              .status,
            409,
          );
          assert.equal(
            (await request(alice, 'get', `${docPath}/versions/${bad.body.version.id}/download`))
              .status,
            404,
          );
          assert.equal((await request(alice, 'get', docPath)).body.activeVersionId, version2);
        },
      );
      await assertKnowledgeDiscovery({
        t,
        owner,
        worker,
        storage,
        appDb,
        request,
        alice,
        bob,
        workspace,
        principals,
        processOne,
        path,
        sha,
      });
      await t.test(
        'VRT-090 configuration reprocessing, rollback and historical citation stability',
        async () => {
          const priorMax = process.env.KNOWLEDGE_MAX_CHARS;
          process.env.KNOWLEDGE_MAX_CHARS = '4096';
          try {
            const retried = await request(
              alice,
              'post',
              `${docPath}/versions/${version}/retry`,
              {},
            );
            assert.equal(retried.status, 202, JSON.stringify(retried.body));
            assert.notEqual(retried.body.runId, run);
            const job = (await worker.query('SELECT * FROM vaartiva_claim_knowledge_ingestion()'))
              .rows[0];
            assert.equal(job.id, retried.body.runId);
            const content = await client.send(
              new GetObjectCommand({ Bucket: bucket, Key: job.object_key }),
            );
            const result = await invokeKnowledgeWorker(
              workerConfig,
              job,
              Buffer.from(await content.Body.transformToByteArray()),
            );
            const duplicate = [result.chunks[0], result.chunks[0]];
            await assert.rejects(
              worker.query('SELECT vaartiva_publish_knowledge($1,$2,$3::jsonb,$4::jsonb,$5)', [
                job.id,
                job.lease_token,
                JSON.stringify(result.blocks),
                JSON.stringify(duplicate),
                sha(Buffer.from('invalid publication')),
              ]),
            );
            assert.equal(
              (
                await owner.query(
                  'SELECT count(*)::int AS n FROM knowledge_chunks WHERE run_id=$1',
                  [job.id],
                )
              ).rows[0].n,
              0,
            );
            assert.equal(
              (
                await owner.query('SELECT status FROM knowledge_ingestion_runs WHERE id=$1', [
                  job.id,
                ])
              ).rows[0].status,
              'PROCESSING',
            );
            await owner.query(
              "UPDATE knowledge_ingestion_runs SET lease_until=clock_timestamp()-interval '1 second' WHERE id=$1",
              [job.id],
            );
            await processOne();
            assert.equal(
              (await request(alice, 'post', `${docPath}/citations/resolve`, citation)).status,
              200,
            );
            assert.equal(
              (await request(alice, 'get', docPath)).body.versions.length,
              4,
              'reprocessing creates no content version',
            );
            assert.equal((await request(alice, 'get', docPath)).body.activeVersionId, version2);
          } finally {
            if (priorMax === undefined) delete process.env.KNOWLEDGE_MAX_CHARS;
            else process.env.KNOWLEDGE_MAX_CHARS = priorMax;
          }
        },
      );
      await t.test(
        'VRT-086 RLS revocation immediately removes historical versions, chunks and citation access',
        async () => {
          assert.equal(
            (await request(alice, 'delete', `${path}/scopes/${scope}/grants/${members[1]}`)).status,
            200,
          );
          assert.equal(
            (await request(bob, 'get', `${docPath}/versions/${version}/download`)).status,
            404,
          );
          assert.equal(
            (await request(bob, 'post', `${docPath}/citations/resolve`, citation)).status,
            404,
          );
          assert.equal((await ctx(1, (tx) => tx.knowledgeDocumentVersion.findMany())).length, 0);
          assert.equal((await ctx(1, (tx) => tx.knowledgeChunk.findMany())).length, 0);
          assert.equal((await ctx(1, (tx) => tx.knowledgeIngestionRun.findMany())).length, 0);
          await owner.query(
            'UPDATE workspace_members SET removed_at=clock_timestamp() WHERE id=$1',
            [members[1]],
          );
          assert.equal((await request(bob, 'get', `${path}/scopes`)).status, 404);
        },
      );
      await t.test(
        'VRT-088 durable retry, duplicate claims, abandoned leases, terminal failure and deletion fence',
        async () => {
          const pending = await upload(Buffer.from('retry me'));
          await fetch(pending.body.upload.url, {
            method: 'PUT',
            headers: pending.body.upload.headers,
            body: Buffer.from('retry me'),
          });
          const finished = await request(
            alice,
            'post',
            `${docPath}/versions/${pending.body.version.id}/complete`,
            {},
          );
          const newRun = finished.body.runId;
          await processOneKnowledgeIngestion(worker, storage, async () => {
            throw new KnowledgeProcessingError('SCANNER_UNAVAILABLE');
          });
          assert.equal(
            (await owner.query('SELECT status FROM knowledge_ingestion_runs WHERE id=$1', [newRun]))
              .rows[0].status,
            'QUEUED',
          );
          await owner.query(
            'UPDATE knowledge_ingestion_runs SET next_attempt_at=clock_timestamp() WHERE id=$1',
            [newRun],
          );
          const claimed = (await worker.query('SELECT * FROM vaartiva_claim_knowledge_ingestion()'))
            .rows[0];
          assert.equal(claimed.id, newRun);
          assert.equal(
            (await worker.query('SELECT * FROM vaartiva_claim_knowledge_ingestion()')).rows.length,
            0,
          );
          await owner.query(
            "UPDATE knowledge_ingestion_runs SET lease_until=clock_timestamp()-interval '1 second' WHERE id=$1",
            [newRun],
          );
          const replacement = (
            await worker.query('SELECT * FROM vaartiva_claim_knowledge_ingestion()')
          ).rows[0];
          assert.equal(replacement.id, newRun);
          assert.notEqual(replacement.lease_token, claimed.lease_token);
          assert.equal(
            (
              await worker.query(
                "SELECT vaartiva_fail_knowledge_ingestion($1,$2,'SCANNER_TIMEOUT',false,false) AS done",
                [newRun, claimed.lease_token],
              )
            ).rows[0].done,
            false,
          );
          await owner.query(
            "UPDATE knowledge_ingestion_runs SET lease_until=clock_timestamp()-interval '1 second' WHERE id=$1",
            [newRun],
          );
          await worker.query('SELECT * FROM vaartiva_claim_knowledge_ingestion()');
          assert.equal(
            (await owner.query('SELECT status FROM knowledge_ingestion_runs WHERE id=$1', [newRun]))
              .rows[0].status,
            'FAILED',
          );
          assert.equal(
            (
              await request(
                alice,
                'post',
                `${docPath}/versions/${pending.body.version.id}/retry`,
                {},
              )
            ).status,
            202,
          );
          const late = (await worker.query('SELECT * FROM vaartiva_claim_knowledge_ingestion()'))
            .rows[0];
          assert.equal((await request(alice, 'delete', docPath)).status, 202);
          assert.equal(
            (await request(alice, 'post', `${docPath}/citations/resolve`, citation)).status,
            404,
          );
          assert.equal(
            (
              await owner.query(
                'SELECT count(*)::int AS n FROM knowledge_chunks c JOIN knowledge_ingestion_runs r ON r.id=c.run_id JOIN knowledge_document_versions v ON v.id=r.version_id WHERE v.document_id=$1',
                [document],
              )
            ).rows[0].n,
            0,
          );
          assert.equal(
            (
              await worker.query("SELECT vaartiva_publish_knowledge($1,$2,'[]','[]',$3) AS done", [
                late.id,
                late.lease_token,
                '0'.repeat(64),
              ])
            ).rows[0].done,
            false,
          );
          // Live staging capabilities can recreate objects until expiration: cleanup waits.
          assert.equal(await processOneKnowledgeCleanup(worker, storage), 'idle');
          const expiredDocument = randomUUID(),
            expiredVersion = randomUUID();
          await owner.query(
            "INSERT INTO knowledge_documents(id,scope_id,title) VALUES($1,$2,'Expired upload fixture')",
            [expiredDocument, scope],
          );
          await owner.query(
            `INSERT INTO knowledge_document_versions(id,document_id,number,uploader_user_id,display_name,content_type,size_bytes,sha256,staging_key,object_key,request_id,request_digest,created_at,expires_at)
    VALUES($1,$2,1,$3,'expired.txt','text/plain',1,$4,$5,$6,$7,$4,clock_timestamp()-interval '15 minutes',clock_timestamp()-interval '10 minutes')`,
            [
              expiredVersion,
              expiredDocument,
              alice,
              sha(Buffer.from('x')),
              `knowledge/staging/${expiredVersion}`,
              `knowledge/verified/${expiredVersion}`,
              randomUUID(),
            ],
          );
          await client.send(
            new PutObjectCommand({
              Bucket: bucket,
              Key: `knowledge/staging/${expiredVersion}`,
              Body: 'x',
            }),
          );
          assert.equal(
            (
              await request(
                alice,
                'post',
                `${path}/documents/${expiredDocument}/versions/${expiredVersion}/complete`,
                {},
              )
            ).status,
            409,
          );
          assert.equal(await processOneKnowledgeCleanup(worker, storage), 'processed');
          assert.ok(
            (
              await owner.query('SELECT cleaned_at FROM knowledge_document_versions WHERE id=$1', [
                expiredVersion,
              ])
            ).rows[0].cleaned_at,
          );
          await assert.rejects(
            client.send(
              new GetObjectCommand({ Bucket: bucket, Key: `knowledge/staging/${expiredVersion}` }),
            ),
          );
        },
      );
      await t.test(
        'retention holds, physical cleanup, export isolation and account deletion fence',
        async () => {
          const d = randomUUID(),
            v = randomUUID(),
            r = randomUUID();
          const bytes = Buffer.from('Private retention evidence.');
          await owner.query(
            "INSERT INTO knowledge_documents(id,scope_id,title) VALUES($1,$2,'Retention source')",
            [d, scope],
          );
          await owner.query(
            `INSERT INTO knowledge_document_versions(id,document_id,number,uploader_user_id,display_name,content_type,size_bytes,sha256,staging_key,object_key,request_id,request_digest,created_at,expires_at,status)
          VALUES($1,$2,1,$3,'retention.txt','text/plain',$4,$5,$6,$7,$8,$5,clock_timestamp()-interval '15 minutes',clock_timestamp()-interval '10 minutes','QUARANTINED')`,
            [
              v,
              d,
              alice,
              bytes.length,
              sha(bytes),
              `knowledge/staging/${v}`,
              `knowledge/verified/${v}`,
              randomUUID(),
            ],
          );
          const config = {
            algorithm: 'vaartiva-text-v1',
            maxChars: 3072,
            overlapChars: 256,
            targetChars: 2048,
          };
          await owner.query(
            'INSERT INTO knowledge_ingestion_runs(id,version_id,config,config_hash) VALUES($1,$2,$3::jsonb,$4)',
            [r, v, JSON.stringify(config), sha(Buffer.from(JSON.stringify(config)))],
          );
          for (const key of [`knowledge/staging/${v}`, `knowledge/verified/${v}`])
            await client.send(
              new PutObjectCommand({
                Bucket: bucket,
                Key: key,
                Body: bytes,
                ContentType: 'text/plain',
              }),
            );
          await processOne();
          const hold = randomUUID();
          await owner.query(
            "INSERT INTO retention_holds(id,category,resource_id,reason_code,approved_by,review_at,policy_version) VALUES($1,'KNOWLEDGE_DOCUMENT',$2,'LEGAL_REVIEW','test-owner',clock_timestamp()+interval '1 day','TEST-1')",
            [hold, d],
          );
          assert.equal((await request(alice, 'delete', `${path}/documents/${d}`)).status, 409);
          assert.equal(
            (
              await ctx(0, (tx) => tx.$queryRaw`SELECT vaartiva_account_knowledge_held() AS held`)
            )[0].held,
            true,
          );
          assert.equal(
            await processOneKnowledgeCleanup(worker, storage),
            'idle',
            'hold preserves original and staging',
          );
          const exportId = randomUUID(),
            lease = randomUUID(),
            key = `privacy-exports/${alice}/${exportId}/${randomUUID()}.zip`;
          await owner.query(
            "INSERT INTO data_export_requests(id,user_id,status,object_key,object_keys,lease_token,lease_until) VALUES($1,$2,'PROCESSING',$3,ARRAY[$3]::text[],$4,clock_timestamp()+interval '5 minutes')",
            [exportId, alice, key, lease],
          );
          const exported = (
            await worker.query('SELECT vaartiva_export_collaboration_activity($1,$2) AS activity', [
              exportId,
              lease,
            ])
          ).rows[0].activity;
          assert.ok(
            exported.privateKnowledge.some(
              (x) =>
                x.id === d &&
                x.versions.some((y) =>
                  y.blocks?.some((b) => b.text === 'Private retention evidence.'),
                ),
            ),
          );
          assert.equal(JSON.stringify(exported).includes('knowledge/verified'), false);
          await owner.query('DELETE FROM data_export_requests WHERE id=$1', [exportId]);
          await owner.query(
            'UPDATE retention_holds SET released_at=clock_timestamp() WHERE id=$1',
            [hold],
          );
          assert.equal((await request(alice, 'delete', `${path}/documents/${d}`)).status, 202);
          await processOneKnowledgeCleanup(worker, storage);
          const scrubbed = (
            await owner.query(
              'SELECT display_name,cleaned_at FROM knowledge_document_versions WHERE id=$1',
              [v],
            )
          ).rows[0];
          assert.equal(scrubbed.display_name, 'Deleted source');
          assert.ok(scrubbed.cleaned_at);
          assert.equal(
            (await owner.query('SELECT title FROM knowledge_documents WHERE id=$1', [d])).rows[0]
              .title,
            'Deleted source',
          );
          for (const key of [`knowledge/staging/${v}`, `knowledge/verified/${v}`])
            await assert.rejects(client.send(new GetObjectCommand({ Bucket: bucket, Key: key })));
          // Source deletion remains separate from account ownership; account closure erases
          // the remaining owner-private derived content and waits for physical cleanup.
          await owner.query(
            "UPDATE users SET lifecycle_state='DELETION_PENDING',deletion_requested_at=clock_timestamp() WHERE id=$1",
            [alice],
          );
          assert.equal((await request(alice, 'get', `${path}/scopes`)).status, 401);
          assert.equal(
            (
              await owner.query(
                'SELECT count(*)::int AS n FROM knowledge_chunks c JOIN knowledge_ingestion_runs r ON r.id=c.run_id JOIN knowledge_document_versions v ON v.id=r.version_id JOIN knowledge_documents d ON d.id=v.document_id WHERE d.deleted_at IS NULL AND d.scope_id=$1',
                [scope],
              )
            ).rows[0].n,
            0,
          );
          await assert.rejects(
            owner.query("UPDATE users SET lifecycle_state='DELETED' WHERE id=$1", [alice]),
            (error) => error.code === '55000',
          );
        },
      );
    } finally {
      if (child && child.exitCode === null && child.signalCode === null) {
        const exited = new Promise((resolve) => child.once('exit', resolve));
        child.kill('SIGTERM');
        await exited;
      }
      if (scanner) await new Promise((resolve) => scanner.close(resolve));
      if (storage) {
        const rows = await storage.client.send(new ListObjectsV2Command({ Bucket: bucket }));
        for (const object of rows.Contents ?? [])
          await storage.client.send(new DeleteObjectCommand({ Bucket: bucket, Key: object.Key }));
        await storage.client.send(new DeleteBucketCommand({ Bucket: bucket }));
        storage.client.destroy();
      }
      if (appDb) await appDb.$disconnect();
      if (worker) await worker.end();
      await owner.end();
      await admin.query(`DROP DATABASE IF EXISTS "${name}"`);
      await admin.query(`DROP ROLE IF EXISTS "${appRole}"`);
      await admin.query(`DROP ROLE IF EXISTS "${workerRole}"`);
      await admin.end();
      await rm(temp, { recursive: true, force: true });
    }
  },
);

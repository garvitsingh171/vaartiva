import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import pg from 'pg';
import { createDatabaseClient } from '../../dist/database/client.js';
import { withAuthorizationContext } from '../../dist/database/authorization-context.js';

export async function discoveryFixture(t) {
  const base = new URL(process.env.TEST_DATABASE_URL ?? '');
  if (
    !['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname) ||
    !base.pathname.endsWith('_test')
  )
    throw new Error('Discovery tests require a disposable local _test database.');
  const suffix = randomBytes(6).toString('hex'),
    name = `discovery_${suffix}`,
    appRole = `discovery_app_${suffix}`,
    workerRole = `discovery_worker_${suffix}`,
    password = randomBytes(20).toString('hex');
  const admin = new pg.Client({ connectionString: base.toString() });
  await admin.connect();
  const isolated = new URL(base);
  isolated.pathname = `/${name}`;
  const owner = new pg.Pool({ connectionString: isolated.toString() });
  let db, worker;
  t.after(async () => {
    await db?.$disconnect();
    await worker?.end();
    await owner.end();
    await admin.query(`DROP DATABASE IF EXISTS "${name}"`);
    await admin.query(`DROP ROLE IF EXISTS "${appRole}"`);
    await admin.query(`DROP ROLE IF EXISTS "${workerRole}"`);
    await admin.end();
  });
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
  const appUrl = new URL(isolated);
  appUrl.username = appRole;
  appUrl.password = password;
  db = createDatabaseClient(appUrl.toString());
  const workerUrl = new URL(isolated);
  workerUrl.username = workerRole;
  workerUrl.password = password;
  worker = new pg.Pool({ connectionString: workerUrl.toString() });
  const users = [0, 1, 2].map(() => ({
    userId: randomUUID(),
    sessionId: randomUUID(),
    memberId: randomUUID(),
    kind: 'registered',
  }));
  const workspaceId = randomUUID(),
    otherWorkspaceId = randomUUID();
  const client = await owner.connect();
  try {
    await client.query('BEGIN');
    for (const [i, u] of users.entries()) {
      await client.query(
        'INSERT INTO users(id,email,display_name,email_verified) VALUES($1,$2,$3,true)',
        [u.userId, `discovery-${suffix}-${i}@example.test`, `User ${i}`],
      );
      await client.query(
        "INSERT INTO auth_accounts(user_id,account_id,provider_id) VALUES($1::uuid,$1::text,'credential')",
        [u.userId],
      );
      await client.query(
        "INSERT INTO auth_sessions(id,user_id,token,expires_at) VALUES($1,$2,$3,CURRENT_TIMESTAMP+interval '1 day')",
        [u.sessionId, u.userId, randomUUID()],
      );
    }
    await client.query(
      "INSERT INTO workspaces(id,name,type) VALUES($1,'Discovery org','ORGANIZATION'),($2,'Other org','ORGANIZATION')",
      [workspaceId, otherWorkspaceId],
    );
    await client.query(
      "INSERT INTO workspace_members(id,workspace_id,user_id,role) VALUES($1,$2,$3,'OWNER'),($4,$2,$5,'MEMBER'),($6,$7,$8,'OWNER')",
      [
        users[0].memberId,
        workspaceId,
        users[0].userId,
        users[1].memberId,
        users[1].userId,
        users[2].memberId,
        otherWorkspaceId,
        users[2].userId,
      ],
    );
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
  return {
    db,
    owner,
    worker,
    users,
    workspaceId,
    otherWorkspaceId,
    as: (index, operation, w = workspaceId) =>
      withAuthorizationContext(
        db,
        { kind: 'registered', principal: users[index], workspaceId: w },
        operation,
      ),
  };
}

export async function seedKnowledge(
  f,
  {
    ownerIndex = 0,
    createdMinutesAgo = 0,
    title = 'VRT-090 Plan',
    text = 'AI spending budget policy',
    visibility = 'PRIVATE',
    scopeId = crypto.randomUUID(),
    documentId = crypto.randomUUID(),
    versionId = crypto.randomUUID(),
    runId = crypto.randomUUID(),
  } = {},
) {
  const { createHash } = await import('node:crypto');
  const hash = createHash('sha256').update(text).digest('hex');
  const u = f.users[ownerIndex],
    w = ownerIndex === 2 ? f.otherWorkspaceId : f.workspaceId;
  await f.owner.query(
    'INSERT INTO knowledge_scopes(id,workspace_id,owner_membership_id,visibility) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',
    [scopeId, w, u.memberId, visibility],
  );
  await f.owner.query('INSERT INTO knowledge_documents(id,scope_id,title) VALUES($1,$2,$3)', [
    documentId,
    scopeId,
    title,
  ]);
  await f.owner.query(
    "INSERT INTO knowledge_document_versions(id,document_id,number,uploader_user_id,display_name,content_type,size_bytes,sha256,staging_key,object_key,request_id,request_digest,expires_at,created_at) VALUES($1,$2,1,$3,'source.txt','text/plain',$4,$5,$6,$7,$8,$5,CURRENT_TIMESTAMP+interval '10 minutes'-make_interval(mins=>$9),CURRENT_TIMESTAMP-make_interval(mins=>$9))",
    [
      versionId,
      documentId,
      u.userId,
      Buffer.byteLength(text),
      hash,
      `knowledge/staging/${versionId}`,
      `knowledge/verified/${versionId}`,
      crypto.randomUUID(),
      createdMinutesAgo,
    ],
  );
  await f.owner.query(
    'INSERT INTO knowledge_ingestion_runs(id,version_id,config_hash,config) VALUES($1,$2,$3,$4::jsonb)',
    [
      runId,
      versionId,
      hash,
      JSON.stringify({
        algorithm: 'vaartiva-text-v1',
        targetChars: 2048,
        maxChars: 3072,
        overlapChars: 256,
      }),
    ],
  );
  await f.owner.query(
    'INSERT INTO knowledge_chunks(run_id,index,content_hash,text,spans) VALUES($1,0,$2,$3,$4::jsonb)',
    [runId, hash, text, JSON.stringify([{ block: 0, start: 0, end: Array.from(text).length }])],
  );
  await f.owner.query(
    "UPDATE knowledge_ingestion_runs SET status='READY',blocks=$2::jsonb,result_hash=$3,completed_at=clock_timestamp() WHERE id=$1",
    [runId, JSON.stringify([{ index: 0, text, page: null, section: null }]), hash],
  );
  await f.owner.query(
    "UPDATE knowledge_document_versions SET status='READY',scan_status='CLEAN',published_run_id=$2 WHERE id=$1",
    [versionId, runId],
  );
  await f.owner.query('UPDATE knowledge_documents SET active_version_id=$2 WHERE id=$1', [
    documentId,
    versionId,
  ]);
  return { scopeId, documentId, versionId, runId, text, hash };
}
export async function seedEmbeddingConfiguration(f) {
  await f.owner.query(
    "INSERT INTO embedding_configurations(id,enabled,approved_policy_version,approval_reference,processing_notice,pricing_version,pricing_effective_at,pricing_reference,micro_usd_per_million_tokens,daily_micro_usd,monthly_micro_usd) VALUES('openai-small-1536-v1',true,'APPROVED-TEST','synthetic-test-approval','TEST ONLY: controlled embedding responses; no external processing.','TEST-PRICE-1',CURRENT_TIMESTAMP,'synthetic-test-price',1000000,100000,1000000)",
  );
  await f.owner.query(
    "INSERT INTO embedding_workspace_policies(workspace_id,configuration_id,approval_reference,queries_allowed,daily_micro_usd,monthly_micro_usd) VALUES($1,'openai-small-1536-v1','synthetic-tenant-approval',true,100000,1000000)",
    [f.workspaceId],
  );
}

export async function seedKnowledgeVersion(f, source, text) {
  const { createHash } = await import('node:crypto'),
    versionId = crypto.randomUUID(),
    runId = crypto.randomUUID(),
    hash = createHash('sha256').update(text).digest('hex');
  const [row] = (
    await f.owner.query('SELECT next_number FROM knowledge_documents WHERE id=$1', [
      source.documentId,
    ])
  ).rows;
  await f.owner.query(
    "INSERT INTO knowledge_document_versions(id,document_id,number,uploader_user_id,display_name,content_type,size_bytes,sha256,staging_key,object_key,request_id,request_digest,expires_at) VALUES($1,$2,$3,$4,'new.txt','text/plain',$5,$6,$7,$8,$9,$6,CURRENT_TIMESTAMP+interval '10 minutes')",
    [
      versionId,
      source.documentId,
      row.next_number,
      f.users[0].userId,
      Buffer.byteLength(text),
      hash,
      `knowledge/staging/${versionId}`,
      `knowledge/verified/${versionId}`,
      crypto.randomUUID(),
    ],
  );
  await f.owner.query(
    "INSERT INTO knowledge_ingestion_runs(id,version_id,config_hash,config,status,blocks,result_hash,completed_at) VALUES($1,$2,$3,'{}'::jsonb,'READY',$4::jsonb,$3,clock_timestamp())",
    [runId, versionId, hash, JSON.stringify([{ index: 0, text, page: null, section: null }])],
  );
  await f.owner.query(
    'INSERT INTO knowledge_chunks(run_id,index,content_hash,text,spans) VALUES($1,0,$2,$3,$4::jsonb)',
    [runId, hash, text, JSON.stringify([{ block: 0, start: 0, end: Array.from(text).length }])],
  );
  await f.owner.query(
    "UPDATE knowledge_document_versions SET status='READY',scan_status='CLEAN',published_run_id=$2 WHERE id=$1",
    [versionId, runId],
  );
  await f.owner.query('UPDATE knowledge_documents SET active_version_id=$2 WHERE id=$1', [
    source.documentId,
    versionId,
  ]);
  return { ...source, versionId, runId, text, hash };
}

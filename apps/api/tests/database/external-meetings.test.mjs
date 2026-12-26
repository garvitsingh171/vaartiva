import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import net from 'node:net';
import { discoveryFixture } from './discovery-fixture.mjs';
import { providerRuntime } from '../../dist/modules/integration/provider-runtime.js';
import {
  initiateProvider,
  grantProviderCode,
  completeProvider,
  revokeProvider,
} from '../../dist/modules/integration/provider-connections.js';
import {
  externalMeetingDiscovery,
  proposeExternalImport,
} from '../../dist/modules/integration/external-meeting.service.js';
import { decideProposal } from '../../dist/modules/integration/proposal.service.js';
import {
  processExecution,
  listExecutions,
} from '../../dist/modules/integration/execution.service.js';
import { actionHandlers } from '../../dist/modules/integration/action-handlers.js';
import {
  createKnowledgeScope,
  getKnowledgeDocument,
  resolveKnowledgeCitation,
  deleteKnowledge,
} from '../../dist/modules/knowledge/knowledge.service.js';
import {
  processOneKnowledgeIngestion,
  KnowledgeProcessingError,
} from '../../dist/modules/knowledge/knowledge-processor.js';
async function fixture(t) {
  const values = {
    NODE_ENV: 'test',
    CONNECTORS_ENABLED: 'true',
    EXTERNAL_MEETINGS_ENABLED: 'true',
    EXTERNAL_MEET_SYNTHETIC_IMPORTS_ENABLED: 'true',
    ACTION_EXECUTION_ENABLED: 'true',
    CONNECTOR_PROVIDER_MODE: 'mock',
    CONNECTOR_CREDENTIAL_KEY: randomBytes(32).toString('hex'),
  };
  const before = Object.fromEntries(Object.keys(values).map((k) => [k, process.env[k]]));
  Object.assign(process.env, values);
  t.after(() => {
    for (const [k, v] of Object.entries(before))
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
  });
  const f = await discoveryFixture(t),
    p = f.users[0],
    w = f.workspaceId,
    runtime = await providerRuntime('http://app.test', w);
  const a = await initiateProvider(f.db, p, w, 'google-meet', runtime),
    { code } = await grantProviderCode(f.db, p, w, a.attemptId, a.state, runtime),
    c = (await completeProvider(f.db, p, w, 'google-meet', a.state, code, runtime)).connection;
  const scope = await createKnowledgeScope(f.db, p, w, 'PRIVATE', null),
    selection = {
      connectionId: c.id,
      requestId: randomUUID(),
      spaceId: 'spaces/synthetic-space',
      occurrenceId: 'conferenceRecords/synthetic-occurrence',
      artifactId: 'conferenceRecords/synthetic-occurrence/transcripts/synthetic-transcript',
      scopeId: scope.id,
    };
  return { ...f, p, w, c, runtime, scope, selection };
}
async function storageFixture(t) {
  const { createObjectStorageClient } = await import(
    '../../dist/integrations/object-storage/client.js'
  );
  const { CreateBucketCommand, ListObjectsV2Command, DeleteObjectCommand, DeleteBucketCommand } =
    await import('@aws-sdk/client-s3');
  const bucket = `vaartiva-external-${randomUUID()}`,
    client = createObjectStorageClient({
      provider: 'moto',
      endpoint: process.env.OBJECT_STORAGE_ENDPOINT ?? 'http://127.0.0.1:9000',
      region: 'us-east-1',
      accessKeyId: 'test',
      secretAccessKey: 'test',
      forcePathStyle: true,
      bucket,
      signedUrlTtlSeconds: 300,
    });
  await client.send(new CreateBucketCommand({ Bucket: bucket }));
  t.after(async () => {
    const objects = await client.send(new ListObjectsV2Command({ Bucket: bucket }));
    for (const obj of objects.Contents ?? [])
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: obj.Key }));
    await client.send(new DeleteBucketCommand({ Bucket: bucket }));
    client.destroy();
  });
  return { client, bucket };
}
async function workerFixture(t) {
  const scanner = net.createServer((socket) => {
    const chunks = [];
    socket.on('data', (part) => {
      chunks.push(part);
      const data = Buffer.concat(chunks);
      if (data.length >= 14 && data.subarray(-4).equals(Buffer.alloc(4)))
        socket.end('stream: OK\0');
    });
  });
  await new Promise((r) => scanner.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => scanner.close(r)));
  return async (job, bytes) => {
    const child = spawn(
      'uv',
      [
        'run',
        '--directory',
        'services/ai-worker',
        '--locked',
        'python',
        '-m',
        'app.knowledge_process',
      ],
      {
        cwd: new URL('../../../..', import.meta.url),
        env: { ...process.env, UV_CACHE_DIR: '/tmp/vaartiva-uv-cache' },
        stdio: ['pipe', 'pipe', 'pipe'],
      },
    );
    let output = '';
    child.stdout.on('data', (v) => (output += v));
    child.stderr.on('data', () => {});
    child.stdin.end(
      JSON.stringify({
        content: bytes.toString('base64'),
        maxBytes: 20971520,
        scannerHost: '127.0.0.1',
        scannerPort: scanner.address().port,
        scanTimeout: 5,
        versionId: job.version_id,
        sha256: job.sha256,
        contentType: job.content_type,
        config: job.config,
      }),
    );
    assert.equal(await new Promise((r) => child.on('exit', r)), 0);
    const parsed = JSON.parse(output);
    if (parsed.error)
      throw new KnowledgeProcessingError(parsed.error, true, parsed.error === 'MALWARE');
    return parsed.result;
  };
}
test(
  'external Meet: explicit synthetic import uses exact approval, private quarantine, scanner/extractor and evidence with durable provenance',
  { timeout: 120000 },
  async (t) => {
    const f = await fixture(t),
      storage = await storageFixture(t);
    const meetings = await externalMeetingDiscovery(
      f.db,
      f.p,
      f.w,
      f.c.id,
      f.selection.spaceId,
      undefined,
      undefined,
      f.runtime,
    );
    assert.equal(meetings.simulation, true);
    assert.equal(meetings.items[0].occurrenceId, f.selection.occurrenceId);
    await assert.rejects(
      externalMeetingDiscovery(
        f.db,
        f.users[1],
        f.w,
        f.c.id,
        f.selection.spaceId,
        undefined,
        undefined,
        f.runtime,
      ),
    );
    await assert.rejects(
      proposeExternalImport(
        f.db,
        f.p,
        f.w,
        { ...f.selection, occurrenceId: 'conferenceRecords/unrelated' },
        f.runtime,
      ),
    );
    await assert.rejects(
      proposeExternalImport(
        f.db,
        f.p,
        f.w,
        {
          ...f.selection,
          artifactId: f.selection.occurrenceId + '/recordings/synthetic-recording',
        },
        f.runtime,
      ),
    );
    const proposed = await proposeExternalImport(f.db, f.p, f.w, f.selection, f.runtime);
    assert.equal(proposed.envelope.source.kind, 'external-artifact');
    assert.equal(proposed.envelope.source.policyReference, 'synthetic-external-import-v1');
    assert.equal(
      (await proposeExternalImport(f.db, f.p, f.w, f.selection, f.runtime)).id,
      proposed.id,
    );
    await assert.rejects(
      decideProposal(f.db, f.users[1], f.w, proposed.id, proposed.digest, 'APPROVED'),
    );
    await decideProposal(f.db, f.p, f.w, proposed.id, proposed.digest, 'APPROVED');
    const getJob = async (proposalId) =>
      (await listExecutions(f.db, f.p, f.w)).executions.find((e) => e.proposalId === proposalId);
    const job = await getJob(proposed.id),
      handler = actionHandlers(f.db, f.p, f.w, f.runtime, storage);
    const outcomes = await Promise.all([
      processExecution(f.db, f.p, f.w, job.id, handler),
      processExecution(f.db, f.p, f.w, job.id, handler),
    ]);
    assert.equal(outcomes.filter((v) => v === 'succeeded').length, 1);
    const result = (await getJob(proposed.id)).result;
    assert.equal(result.simulation, true);
    const doc = await getKnowledgeDocument(f.db, f.p, f.w, result.resourceId, 0);
    assert.equal(doc.visibility, 'PRIVATE');
    assert.equal(doc.versions[0].status, 'QUARANTINED');
    assert.equal(doc.versions[0].scanStatus, 'PENDING');
    await assert.rejects(getKnowledgeDocument(f.db, f.users[1], f.w, result.resourceId, 0));
    const duplicate = await proposeExternalImport(
      f.db,
      f.p,
      f.w,
      { ...f.selection, requestId: randomUUID() },
      f.runtime,
    );
    await decideProposal(f.db, f.p, f.w, duplicate.id, duplicate.digest, 'APPROVED');
    await processExecution(f.db, f.p, f.w, (await getJob(duplicate.id)).id, handler);
    assert.equal(
      (await f.owner.query('SELECT count(*)::int n FROM connector_document_imports')).rows[0].n,
      1,
    );
    const provenance = (await f.owner.query('SELECT * FROM connector_document_imports')).rows[0];
    assert.equal(provenance.external_occurrence_id, f.selection.occurrenceId);
    assert.equal(provenance.provider_id, 'google-meet');
    assert.equal(provenance.policy_reference, 'synthetic-external-import-v1');
    await processOneKnowledgeIngestion(f.worker, storage, await workerFixture(t));
    const ready = await getKnowledgeDocument(f.db, f.p, f.w, result.resourceId, 0);
    assert.equal(ready.versions[0].status, 'READY');
    assert.equal(ready.versions[0].scanStatus, 'CLEAN');
    const run = (
      await f.owner.query(
        "SELECT id,blocks FROM knowledge_ingestion_runs WHERE version_id=$1 AND status='READY'",
        [ready.versions[0].id],
      )
    ).rows[0];
    const block = run.blocks.find((v) => v.text.includes('Synthetic authorized')),
      start = Array.from(block.text).join('').indexOf('Synthetic authorized');
    const citation = {
      versionId: ready.versions[0].id,
      runId: run.id,
      block: block.index,
      start,
      end: start + 'Synthetic authorized'.length,
    };
    assert.equal(
      (await resolveKnowledgeCitation(f.db, f.p, f.w, result.resourceId, citation)).text,
      'Synthetic authorized',
    );
    await revokeProvider(f.db, f.p, f.w, f.c.id, f.runtime);
    const { actionHistoryDetail } = await import(
      '../../dist/modules/integration/activity.service.js'
    );
    assert.equal((await actionHistoryDetail(f.db, f.p, f.w, proposed.id)).envelope, null);
    assert.equal((await getJob(proposed.id)).result, null);
    await assert.rejects(resolveKnowledgeCitation(f.db, f.p, f.w, result.resourceId, citation));
    await assert.rejects(
      proposeExternalImport(f.db, f.p, f.w, { ...f.selection, requestId: randomUUID() }, f.runtime),
    );
  },
);
test(
  'external Meet: changed source, disabled purpose, real transport, revoked access and local deletion cannot resurrect an import',
  { timeout: 120000 },
  async (t) => {
    const f = await fixture(t),
      storage = await storageFixture(t),
      proposal = await proposeExternalImport(f.db, f.p, f.w, f.selection, f.runtime);
    await decideProposal(f.db, f.p, f.w, proposal.id, proposal.digest, 'APPROVED');
    const job = (await listExecutions(f.db, f.p, f.w)).executions.find(
        (e) => e.proposalId === proposal.id,
      ),
      handler = actionHandlers(f.db, f.p, f.w, f.runtime, storage),
      original = f.runtime.transport.fetch;
    f.runtime.transport.fetch = async (url, init) =>
      url.endsWith('/entries?pageSize=100')
        ? Response.json({
            transcriptEntries: [
              {
                participant: f.selection.occurrenceId + '/participants/external-participant',
                text: 'Changed after approval',
                startTime: '2026-12-23T10:00:00Z',
                endTime: '2026-12-23T10:30:00Z',
              },
            ],
          })
        : original(url, init);
    assert.equal(await processExecution(f.db, f.p, f.w, job.id, handler), 'failed');
    assert.equal(
      (await f.owner.query('SELECT count(*)::int n FROM connector_document_imports')).rows[0].n,
      0,
    );
    f.runtime.transport.fetch = original;
    process.env.EXTERNAL_MEET_SYNTHETIC_IMPORTS_ENABLED = 'false';
    await assert.rejects(
      proposeExternalImport(f.db, f.p, f.w, { ...f.selection, requestId: randomUUID() }, f.runtime),
    );
    process.env.EXTERNAL_MEET_SYNTHETIC_IMPORTS_ENABLED = 'true';
    const next = await proposeExternalImport(
      f.db,
      f.p,
      f.w,
      { ...f.selection, requestId: randomUUID() },
      f.runtime,
    );
    await decideProposal(f.db, f.p, f.w, next.id, next.digest, 'APPROVED');
    const nextJob = (await listExecutions(f.db, f.p, f.w)).executions.find(
      (e) => e.proposalId === next.id,
    );
    assert.equal(await processExecution(f.db, f.p, f.w, nextJob.id, handler), 'succeeded');
    const doc = (await listExecutions(f.db, f.p, f.w)).executions.find((e) => e.id === nextJob.id)
      .result.resourceId;
    await deleteKnowledge(f.db, f.p, f.w, doc);
    assert.equal(
      (await listExecutions(f.db, f.p, f.w)).executions.find((e) => e.id === nextJob.id).result,
      null,
    );
    const repeated = await proposeExternalImport(
      f.db,
      f.p,
      f.w,
      { ...f.selection, requestId: randomUUID() },
      f.runtime,
    );
    await decideProposal(f.db, f.p, f.w, repeated.id, repeated.digest, 'APPROVED');
    const repeatJob = (await listExecutions(f.db, f.p, f.w)).executions.find(
      (e) => e.proposalId === repeated.id,
    );
    assert.notEqual(await processExecution(f.db, f.p, f.w, repeatJob.id, handler), 'succeeded');
    assert.equal(
      (await f.owner.query('SELECT count(*)::int n FROM knowledge_documents')).rows[0].n,
      1,
    );
  },
);

test(
  'external Meet HTTP: separate OAuth/resources, generated response contracts, reviewed proposal and real-purpose refusal',
  { timeout: 120000 },
  async (t) => {
    const f = await fixture(t),
      { default: express } = await import('express'),
      { default: request } = await import('supertest');
    const { createIntegrationActivityRouter } = await import(
        '../../dist/modules/integration/activity.routes.js'
      ),
      { errorHandler } = await import('../../dist/middleware/error-handler.js'),
      { assertAccessContract } = await import('./access-contract.assert.mjs');
    const auth = {
      api: {
        getSession: async ({ headers }) => {
          const p = f.users[Number(headers.get('x-fixture-user') ?? 0)];
          return {
            headers: new Headers(),
            response: { user: { id: p.userId, emailVerified: true }, session: { id: p.sessionId } },
          };
        },
      },
    };
    const app = express();
    app.use(express.json());
    app.use(
      '/workspaces',
      createIntegrationActivityRouter({
        database: f.db,
        auth,
        publicOrigin: 'http://app.test',
        runtime: async () => f.runtime,
      }),
    );
    app.use(errorHandler);
    const path = `/workspaces/${f.w}/integration-activity`,
      api = (url, body, actor = 0) =>
        (body === undefined
          ? request(app).get(path + url)
          : request(app)
              .post(path + url)
              .send(body)
        )
          .set('Origin', 'http://app.test')
          .set('x-fixture-user', String(actor));
    const meetings = await api(
      `/external-meetings/${f.c.id}?spaceId=spaces/synthetic-space`,
    ).expect(200);
    assertAccessContract(
      '/workspaces/{workspaceId}/integration-activity/external-meetings/{connectionId}',
      'get',
      meetings,
    );
    await api(`/external-meetings/${f.c.id}?spaceId=spaces/synthetic-space`, undefined, 1).expect(
      404,
    );
    const artifacts = await api(
      `/external-meetings/${f.c.id}?spaceId=spaces/synthetic-space&occurrenceId=conferenceRecords/synthetic-occurrence`,
    ).expect(200);
    assertAccessContract(
      '/workspaces/{workspaceId}/integration-activity/external-meetings/{connectionId}',
      'get',
      artifacts,
    );
    const proposed = await api('/external-imports', f.selection).expect(201);
    assertAccessContract(
      '/workspaces/{workspaceId}/integration-activity/external-imports',
      'post',
      proposed,
    );
    await api('/external-imports', { ...f.selection, approved: true }).expect(400);
    await api('/external-imports', f.selection, 1).expect(404);
    process.env.EXTERNAL_MEET_SYNTHETIC_IMPORTS_ENABLED = 'false';
    await api('/external-imports', { ...f.selection, requestId: randomUUID() }).expect(409);
  },
);

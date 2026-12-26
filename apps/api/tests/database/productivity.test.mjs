import assert from 'node:assert/strict';
import test from 'node:test';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import * as Y from 'yjs';
import { transcriptionFixture } from './transcription-fixture.mjs';
import { seedKnowledge } from './discovery-fixture.mjs';
import { providerRuntime } from '../../dist/modules/integration/provider-runtime.js';
import {
  initiateProvider,
  grantProviderCode,
  completeProvider,
  revokeProvider,
} from '../../dist/modules/integration/provider-connections.js';
import {
  proposeProductivity,
  sourceOptions,
} from '../../dist/modules/integration/productivity.service.js';
import { sourceContent } from '../../dist/modules/integration/productivity-sources.js';
import { withIntegration } from '../../dist/modules/integration/integration-context.js';
import { decideProposal, listProposals } from '../../dist/modules/integration/proposal.service.js';
import {
  listExecutions,
  processExecution,
  queueExecution,
} from '../../dist/modules/integration/execution.service.js';
import { actionHandlers } from '../../dist/modules/integration/action-handlers.js';
import { createTask } from '../../dist/modules/task/task.service.js';
import { queueAgent, processAgent } from '../../dist/modules/meeting/agent-execution.service.js';
import {
  createKnowledgeScope,
  getKnowledgeDocument,
  resolveKnowledgeCitation,
} from '../../dist/modules/knowledge/knowledge.service.js';
import { ActionFailure } from '../../dist/modules/integration/execution-policy.js';
async function fixture(t) {
  const settings = {
    CONNECTORS_ENABLED: 'true',
    PRODUCTIVITY_CONNECTORS_ENABLED: 'true',
    ACTION_EXECUTION_ENABLED: 'true',
    CONNECTOR_PROVIDER_MODE: 'mock',
    CONNECTOR_CREDENTIAL_KEY: randomBytes(32).toString('hex'),
    AGENTS_ENABLED: 'true',
    ASSISTANT_PROVIDER: 'mock',
    FACILITATION_ENABLED: 'true',
  };
  const saved = Object.fromEntries(Object.keys(settings).map((k) => [k, process.env[k]]));
  Object.assign(process.env, settings);
  t.after(() => {
    for (const [k, v] of Object.entries(saved))
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
  });
  const f = await transcriptionFixture(t),
    p = f.users[0],
    w = f.workspaceId,
    runtime = await providerRuntime('http://app.test', w);
  const noteId = randomUUID(),
    versionId = randomUUID(),
    doc = new Y.Doc();
  doc.getText('notes').insert(0, '# Synthetic notes\nA reviewed paragraph\n- A confirmed action');
  const bytes = Buffer.from(Y.encodeStateAsUpdate(doc));
  doc.destroy();
  const hash = createHash('sha256').update(bytes).digest('hex');
  await f.owner.query(
    'INSERT INTO collaborative_documents(id,workspace_id,meeting_id) VALUES($1,$2,$3)',
    [noteId, w, f.meetingId],
  );
  await f.owner.query(
    "INSERT INTO document_versions(id,document_id,number,generation,revision,reason,creator_id,snapshot,digest) VALUES($1,$2,1,1,1,'MANUAL',$3,$4,$5)",
    [versionId, noteId, p.userId, bytes, hash],
  );
  const note = { kind: 'notes', id: versionId, revision: hash };
  const task = await createTask(
    f.db,
    p,
    { workspaceId: w },
    {
      title: 'Synthetic action',
      description: 'An approved task description',
      priority: 'MEDIUM',
      dueAt: null,
      assigneeMembershipId: null,
      decisionId: null,
      agendaItemId: null,
    },
    randomUUID(),
  );
  const taskSource = { kind: 'task', id: task.id, revision: String(task.revision) };
  const connect = async (id) => {
    const a = await initiateProvider(f.db, p, w, id, runtime),
      { code } = await grantProviderCode(f.db, p, w, a.attemptId, a.state, runtime);
    return (await completeProvider(f.db, p, w, id, a.state, code, runtime)).connection;
  };
  const params = (id) =>
    id === 'notion'
      ? { destinationId: '11111111-1111-4111-8111-111111111111' }
      : id === 'slack'
        ? { destinationId: 'C01' }
        : id === 'jira'
          ? {
              destinationId: '22222222-2222-4222-8222-222222222222:100',
              issueTypeId: '10',
              priority: null,
              labels: [],
            }
          : id === 'gmail'
            ? {
                destinationId: 'synthetic-mail-account',
                to: ['recipient@example.test'],
                cc: [],
                bcc: ['blind@example.test'],
              }
            : {};
  const propose = (
    c,
    source,
    capabilityId,
    parameters = params(c.connectorId),
    requestId = randomUUID(),
  ) =>
    proposeProductivity(
      f.db,
      p,
      w,
      { connectionId: c.id, source, capabilityId, requestId, parameters },
      runtime,
    );
  const approve = async (proposal) => {
    await decideProposal(f.db, p, w, proposal.id, proposal.digest, 'APPROVED');
    return (await listExecutions(f.db, p, w)).executions.find((e) => e.proposalId === proposal.id);
  };
  const run = (id, resolver = actionHandlers(f.db, p, w, runtime), reconcile = false) =>
    processExecution(f.db, p, w, id, resolver, reconcile);
  return { ...f, p, w, runtime, note, taskSource, connect, params, propose, approve, run };
}

test(
  'productivity: exact human sources reuse approval, queue, private receipts and four real adapters over mock HTTP',
  { timeout: 120000 },
  async (t) => {
    const f = await fixture(t);
    assert.ok(
      (await sourceOptions(f.db, f.p, f.w, 'notes')).items.some((v) => v.source.id === f.note.id),
    );
    for (const id of ['notion', 'slack', 'jira', 'gmail']) {
      const c = await f.connect(id),
        source = ['slack', 'jira'].includes(id) ? f.taskSource : f.note,
        cap =
          id === 'notion'
            ? 'notes.publish'
            : id === 'slack'
              ? 'actions.notify'
              : id === 'jira'
                ? 'issues.create'
                : 'drafts.create';
      const requestId = randomUUID(),
        proposal = await f.propose(c, source, cap, f.params(id), requestId);
      assert.equal(proposal.envelope.executionId, null);
      assert.equal(proposal.envelope.agentId, 'human');
      assert.equal(proposal.envelope.source.id, source.id);
      assert.equal((await f.propose(c, source, cap, f.params(id), requestId)).id, proposal.id);
      await assert.rejects(queueExecution(f.db, f.p, f.w, proposal.id, proposal.digest));
      await assert.rejects(
        decideProposal(f.db, f.users[1], f.w, proposal.id, proposal.digest, 'APPROVED'),
      );
      const job = await f.approve(proposal),
        outcomes = await Promise.all([f.run(job.id), f.run(job.id)]);
      assert.equal(outcomes.filter((v) => v === 'succeeded').length, 1);
      assert.equal(await f.run(job.id), 'idle');
      const result = (await listExecutions(f.db, f.p, f.w)).executions.find((e) => e.id === job.id);
      assert.equal(result.result.simulation, true);
      if (id === 'gmail') assert.match(result.result.summary, /No email was sent/);
      assert.equal((await listProposals(f.db, f.users[1], f.w)).proposals.length, 0);
      await assert.rejects(
        f.propose(c, source, cap, { ...f.params(id), destinationId: 'unauthorized-resource' }),
      );
    }
    const views = await listExecutions(f.db, f.p, f.w);
    assert.equal(JSON.stringify(views).includes('accessToken'), false);
  },
);

test(
  'productivity: summary agent source, stale notes/tasks, deleted source and revoked connection fail closed',
  { timeout: 120000 },
  async (t) => {
    const f = await fixture(t),
      slack = await f.connect('slack');
    const k = await seedKnowledge(f, { text: 'Synthetic summary evidence', title: 'summary' });
    await f.owner.query(
      "UPDATE knowledge_scopes SET meeting_id=$1,visibility='MEETING' WHERE id=$2",
      [f.meetingId, k.scopeId],
    );
    const agent = await queueAgent(
      f.db,
      f.p,
      { workspaceId: f.w, meetingId: f.meetingId },
      'meeting-summary',
      'summary',
    );
    const output = {
      title: 'Synthetic meeting summary',
      overview: { text: 'Reviewed overview', evidence: ['source-0'] },
      discussion: [],
      proposed_decisions: [],
      suggested_actions: [],
      unresolved_questions: [{ text: 'Which scope is approved?', evidence: ['source-0'] }],
      limitations: ['Synthetic draft only'],
    };
    await processAgent(f.db, f.p, f.w, agent.id, async () => ({ output, usage: null }));
    const summary = await withIntegration(f.db, f.p, f.w, 'connector.propose', (tx) =>
      sourceContent(tx, f.p, f.w, { kind: 'summary', id: agent.id, revision: '' }),
    );
    const proposal = await f.propose(
      slack,
      { kind: 'summary', id: agent.id, revision: summary.revision },
      'summary.publish',
    );
    const job = await f.approve(proposal);
    assert.match(proposal.envelope.payload.body, /Draft summary: Synthetic meeting summary/);
    assert.match(
      proposal.envelope.payload.body,
      /Unresolved questions\n- Which scope is approved\?/,
    );
    assert.match(proposal.envelope.payload.body, /Limitations\n- Synthetic draft only/);
    assert.equal(await f.run(job.id), 'succeeded');
    const notion = await f.connect('notion'),
      pending = await f.propose(notion, f.note, 'notes.publish');
    await f.as(0, async (tx) => {
      const version = await tx.documentVersion.findUniqueOrThrow({ where: { id: f.note.id } });
      await tx.collaborativeDocument.update({
        where: { id: version.documentId },
        data: { generation: { increment: 1 } },
      });
    });
    await assert.rejects(f.approve(pending));
    assert.equal(
      (await listProposals(f.db, f.p, f.w)).proposals.some((v) => v.id === pending.id),
      false,
    );
    const taskProposal = await f.propose(slack, f.taskSource, 'actions.notify'),
      taskJob = await f.approve(taskProposal);
    await f.as(0, (tx) =>
      tx.workspaceTask.update({
        where: { id: f.taskSource.id },
        data: { title: 'Changed', revision: { increment: 1 } },
      }),
    );
    assert.equal(await f.run(taskJob.id), 'failed');
    const current = { ...f.taskSource, revision: String(Number(f.taskSource.revision) + 1) },
      next = await f.approve(await f.propose(slack, current, 'actions.notify'));
    await revokeProvider(f.db, f.p, f.w, slack.id, f.runtime);
    assert.equal(
      (await listExecutions(f.db, f.p, f.w)).executions.find((e) => e.id === next.id).status,
      'CANCELLED',
    );
    await f.owner.query('DELETE FROM agent_executions WHERE id=$1', [agent.id]);
    assert.equal(
      (await listExecutions(f.db, f.p, f.w)).executions.find((e) => e.id === job.id).result,
      null,
    );
  },
);

test(
  'productivity: ambiguous writes never recreate or acquire broader read privileges',
  { timeout: 120000 },
  async (t) => {
    const f = await fixture(t);
    for (const id of ['notion', 'slack', 'jira', 'gmail']) {
      const c = await f.connect(id),
        source = ['slack', 'jira'].includes(id) ? f.taskSource : f.note,
        cap =
          id === 'notion'
            ? 'notes.publish'
            : id === 'slack'
              ? 'actions.notify'
              : id === 'jira'
                ? 'issues.create'
                : 'drafts.create';
      const job = await f.approve(await f.propose(c, source, cap));
      let creates = 0;
      const resolver = actionHandlers(f.db, f.p, f.w, f.runtime),
        lost = (e) => {
          const h = resolver(e);
          return {
            ...h,
            execute: async (...args) => {
              creates++;
              await h.execute(...args);
              throw new ActionFailure('OUTCOME_UNKNOWN');
            },
          };
        };
      assert.equal(await f.run(job.id, lost), 'reconciliation_required');
      assert.equal(await f.run(job.id, lost), 'idle');
      assert.equal(await f.run(job.id, lost, true), 'reconciliation_required');
      assert.equal(creates, 1);
    }
  },
);

test(
  'productivity: Drive imports deduplicate revisions and remain quarantined until the existing scanner/extractor publishes',
  { timeout: 120000 },
  async (t) => {
    const f = await fixture(t),
      c = await f.connect('google-drive');
    const { createObjectStorageClient } = await import(
      '../../dist/integrations/object-storage/client.js'
    );
    const { CreateBucketCommand, ListObjectsV2Command, DeleteObjectCommand, DeleteBucketCommand } =
      await import('@aws-sdk/client-s3');
    const bucket = `vaartiva-drive-${randomUUID()}`,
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
    const storage = { client, bucket };
    await client.send(new CreateBucketCommand({ Bucket: bucket }));
    t.after(async () => {
      const objects = await client.send(new ListObjectsV2Command({ Bucket: bucket }));
      for (const obj of objects.Contents ?? [])
        await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: obj.Key }));
      await client.send(new DeleteBucketCommand({ Bucket: bucket }));
      client.destroy();
    });
    const scope = await createKnowledgeScope(f.db, f.p, f.w, 'PRIVATE', null),
      source = { kind: 'drive', id: 'synthetic-file', revision: '1', scopeId: scope.id };
    const run = (id) => f.run(id, actionHandlers(f.db, f.p, f.w, f.runtime, storage));
    const proposal = await f.propose(c, source, 'files.import', {}),
      job = await f.approve(proposal);
    assert.equal(await run(job.id), 'succeeded');
    const result = (await listExecutions(f.db, f.p, f.w)).executions.find(
      (e) => e.id === job.id,
    ).result;
    assert.match(result.summary, /Scanning/);
    const doc = await getKnowledgeDocument(f.db, f.p, f.w, result.resourceId, 0);
    assert.equal(doc.visibility, 'PRIVATE');
    assert.equal(doc.versions[0].status, 'QUARANTINED');
    assert.equal(doc.versions[0].scanStatus, 'PENDING');
    const again = await f.approve(await f.propose(c, source, 'files.import', {}));
    assert.equal(await run(again.id), 'succeeded');
    assert.equal(
      (await f.owner.query('SELECT count(*)::int n FROM connector_document_imports')).rows[0].n,
      1,
    );
    assert.equal(
      (
        await f.owner.query(
          'SELECT count(*)::int n FROM knowledge_document_versions WHERE document_id=$1',
          [result.resourceId],
        )
      ).rows[0].n,
      1,
    );
    await assert.rejects(getKnowledgeDocument(f.db, f.users[1], f.w, result.resourceId, 0));
    const { processOneKnowledgeIngestion, KnowledgeProcessingError } = await import(
      '../../dist/modules/knowledge/knowledge-processor.js'
    );
    const net = await import('node:net'),
      { spawn } = await import('node:child_process');
    const scanner = net.createServer((socket) => {
      let chunks = [];
      socket.on('data', (part) => {
        chunks.push(part);
        const data = Buffer.concat(chunks);
        if (data.length >= 14 && data.subarray(-4).equals(Buffer.alloc(4)))
          socket.end(
            data.includes(Buffer.from('SYNTHETIC-MALWARE'))
              ? 'stream: Synthetic-Test FOUND\0'
              : 'stream: OK\0',
          );
      });
    });
    await new Promise((r) => scanner.listen(0, '127.0.0.1', r));
    t.after(() => new Promise((r) => scanner.close(r)));
    let calls = 0;
    const processBytes = async (ingestion, bytes) => {
      calls++;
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
      child.stdout.on('data', (data) => (output += data));
      child.stderr.on('data', () => {});
      child.stdin.end(
        JSON.stringify({
          content: bytes.toString('base64'),
          maxBytes: 20971520,
          scannerHost: '127.0.0.1',
          scannerPort: scanner.address().port,
          scanTimeout: 5,
          versionId: ingestion.version_id,
          sha256: ingestion.sha256,
          contentType: ingestion.content_type,
          config: ingestion.config,
        }),
      );
      const code = await new Promise((r) => child.on('exit', r));
      assert.equal(code, 0);
      const parsed = JSON.parse(output);
      if (parsed.error)
        throw new KnowledgeProcessingError(parsed.error, true, parsed.error === 'MALWARE');
      return parsed.result;
    };
    await processOneKnowledgeIngestion(f.worker, storage, processBytes);
    assert.equal(calls, 1);
    const ready = await getKnowledgeDocument(f.db, f.p, f.w, result.resourceId, 0);
    assert.equal(ready.versions[0].status, 'READY');
    assert.equal(ready.versions[0].scanStatus, 'CLEAN');
    const ingestionRun = (
      await f.owner.query(
        "SELECT id FROM knowledge_ingestion_runs WHERE version_id=$1 AND status='READY'",
        [ready.versions[0].id],
      )
    ).rows[0];
    const citation = {
      versionId: ready.versions[0].id,
      runId: ingestionRun.id,
      block: 0,
      start: 0,
      end: 9,
    };
    assert.equal(
      (await resolveKnowledgeCitation(f.db, f.p, f.w, result.resourceId, citation)).text,
      'Synthetic',
    );

    assert.equal(
      (
        await f.owner.query('SELECT count(*)::int n FROM knowledge_chunks WHERE run_id=$1', [
          ingestionRun.id,
        ])
      ).rows[0].n > 0,
      true,
    );
    const originalFetch = f.runtime.transport.fetch;
    f.runtime.transport.fetch = async (url, init) => {
      if (url.includes('/drive/v3/files/synthetic-file') && url.includes('alt=media'))
        return new Response('SYNTHETIC-MALWARE');
      const response = await originalFetch(url, init);
      if (url.includes('/drive/v3/files/synthetic-file')) {
        const metadata = await response.json();
        return Response.json({
          ...metadata,
          version: '2',
          name: 'malware.txt',
          size: String(Buffer.byteLength('SYNTHETIC-MALWARE')),
        });
      }
      return response;
    };
    const second = await f.approve(
      await f.propose(c, { ...source, revision: '2' }, 'files.import', {}),
    );
    assert.equal(await run(second.id), 'succeeded');
    const infected = (await listExecutions(f.db, f.p, f.w)).executions.find(
      (row) => row.id === second.id,
    ).result.resourceId;
    await processOneKnowledgeIngestion(f.worker, storage, processBytes);
    const blocked = await getKnowledgeDocument(f.db, f.p, f.w, infected, 0);
    assert.equal(blocked.versions[0].status, 'REJECTED');
    assert.equal(blocked.versions[0].scanStatus, 'INFECTED');
    assert.equal(
      (
        await f.owner.query(
          'SELECT count(*)::int n FROM knowledge_chunks WHERE run_id IN(SELECT id FROM knowledge_ingestion_runs WHERE version_id=$1)',
          [blocked.versions[0].id],
        )
      ).rows[0].n,
      0,
    );
    // Revocation while bytes are being processed must fence the later publication.
    f.runtime.transport.fetch = async (url, init) => {
      const response = await originalFetch(url, init);
      if (url.includes('/drive/v3/files/synthetic-file') && !url.includes('alt=media'))
        return Response.json({ ...(await response.json()), version: '3' });
      return response;
    };
    const third = await f.approve(
      await f.propose(c, { ...source, revision: '3' }, 'files.import', {}),
    );
    assert.equal(await run(third.id), 'succeeded');
    const pending = (await listExecutions(f.db, f.p, f.w)).executions.find(
      (row) => row.id === third.id,
    ).result.resourceId;
    await processOneKnowledgeIngestion(f.worker, storage, async (...args) => {
      const processed = await processBytes(...args);
      await revokeProvider(f.db, f.p, f.w, c.id, f.runtime);
      return processed;
    });
    const cancelled = await f.owner.query(
      `SELECT r.status FROM knowledge_ingestion_runs r JOIN knowledge_document_versions v
       ON v.id=r.version_id WHERE v.document_id=$1`,
      [pending],
    );
    assert.equal(cancelled.rows[0].status, 'CANCELLED');
    assert.equal(
      (
        await f.owner.query(
          'SELECT count(*)::int n FROM knowledge_chunks WHERE run_id IN (SELECT r.id FROM knowledge_ingestion_runs r JOIN knowledge_document_versions v ON v.id=r.version_id WHERE v.document_id=$1)',
          [pending],
        )
      ).rows[0].n,
      0,
    );
    await assert.rejects(getKnowledgeDocument(f.db, f.p, f.w, result.resourceId, 0));
    await assert.rejects(resolveKnowledgeCitation(f.db, f.p, f.w, result.resourceId, citation));
  },
);

test(
  'productivity HTTP: connection lifecycle, immutable previews, owner isolation and generated response contracts',
  { timeout: 120000 },
  async (t) => {
    const f = await fixture(t),
      { default: express } = await import('express'),
      { default: request } = await import('supertest');
    const { createExecutionRouter } = await import(
        '../../dist/modules/integration/execution.routes.js'
      ),
      { createIntegrationRouter } = await import(
        '../../dist/modules/integration/integration.routes.js'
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
    const deps = {
      auth,
      database: f.db,
      publicOrigin: 'http://app.test',
      runtime: async () => f.runtime,
    };
    app.use('/workspaces', createExecutionRouter(deps));
    app.use('/workspaces', createIntegrationRouter(deps));
    app.use(errorHandler);
    const api = (path, body, actor = 0) =>
      (body === undefined
        ? request(app).get(`/workspaces/${f.w}/${path}`)
        : request(app).post(`/workspaces/${f.w}/${path}`).send(body)
      )
        .set('Origin', 'http://app.test')
        .set('x-fixture-user', String(actor));
    const options = await api('integrations/source-options?kind=notes').expect(200);
    assertAccessContract('/workspaces/{workspaceId}/integrations/source-options', 'get', options);
    assert.ok(options.body.items.length);
    const knowledge = await seedKnowledge(f, {
      text: 'Synthetic resource reference',
      title: 'reference',
    });
    await f.owner.query(
      "UPDATE knowledge_scopes SET meeting_id=$1,visibility='MEETING' WHERE id=$2",
      [f.meetingId, knowledge.scopeId],
    );
    const reader = await queueAgent(
      f.db,
      f.p,
      { workspaceId: f.w, meetingId: f.meetingId },
      'knowledge-specialist',
      'reference',
    );
    await processAgent(f.db, f.p, f.w, reader.id, async () => ({
      output: {
        status: 'answered',
        claims: [{ text: 'Synthetic resource reference', evidence: ['source-0'] }],
        limitations: [],
      },
      usage: null,
    }));
    for (const connector of ['notion', 'google-drive', 'slack', 'jira', 'gmail']) {
      const a = await api(`integrations/providers/${connector}/authorize`, {}).expect(201);
      assertAccessContract(
        '/workspaces/{workspaceId}/integrations/providers/{connectorId}/authorize',
        'post',
        a,
      );
      const code = (
        await api(`integrations/providers/${connector}/grant`, {
          attemptId: a.body.attemptId,
          state: a.body.state,
        }).expect(200)
      ).body.code;
      const callback = await api(`integrations/providers/${connector}/callback`, {
        state: a.body.state,
        code,
      }).expect(200);
      assertAccessContract(
        '/workspaces/{workspaceId}/integrations/providers/{connectorId}/callback',
        'post',
        callback,
      );
      const c = callback.body.connection;
      await api(`integrations/providers/${connector}/callback`, {
        state: a.body.state,
        code,
      }).expect(409);
      const resources = await api(`integrations/${c.id}/resources`).expect(200);
      assertAccessContract(
        '/workspaces/{workspaceId}/integrations/{connectionId}/resources',
        'get',
        resources,
      );
      await api(`integrations/${c.id}/resources`, undefined, 1).expect(404);
      if (connector !== 'gmail') {
        const capabilityId = {
          notion: 'pages.list',
          'google-drive': 'files.get',
          slack: 'channels.list',
          jira: 'sites.list',
        }[connector];
        const read = {
          executionId: reader.id,
          capabilityId,
          input: connector === 'google-drive' ? { fileId: 'synthetic-file' } : {},
        };
        const observed = await api(`integrations/${c.id}/read`, read).expect(200);
        assertAccessContract(
          '/workspaces/{workspaceId}/integrations/{connectionId}/read',
          'post',
          observed,
        );
        assert.equal(observed.body.untrusted, true);
        assert.equal(observed.body.audience, 'private');
        await api(`integrations/${c.id}/read`, read, 1).expect(404);
        await api(`integrations/${c.id}/read`, { ...read, capabilityId: 'drafts.send' }).expect(
          400,
        );
      }
      const scope =
        connector === 'google-drive'
          ? await createKnowledgeScope(f.db, f.p, f.w, 'PRIVATE', null)
          : null;
      const source =
        connector === 'google-drive'
          ? { kind: 'drive', id: 'synthetic-file', revision: '1', scopeId: scope.id }
          : ['slack', 'jira'].includes(connector)
            ? f.taskSource
            : f.note;
      const capabilityId =
        connector === 'notion'
          ? 'notes.publish'
          : connector === 'slack'
            ? 'actions.notify'
            : connector === 'jira'
              ? 'issues.create'
              : connector === 'gmail'
                ? 'drafts.create'
                : 'files.import';
      const input = {
        requestId: randomUUID(),
        source,
        capabilityId,
        parameters: f.params(connector),
      };
      await api(`integrations/${c.id}/source-proposal`, {
        ...input,
        payload: { body: 'Client override' },
      }).expect(400);
      await api(`integrations/${c.id}/source-proposal`, input, 1).expect(404);
      const proposed = await api(`integrations/${c.id}/source-proposal`, input).expect(201);
      assertAccessContract(
        '/workspaces/{workspaceId}/integrations/{connectionId}/source-proposal',
        'post',
        proposed,
      );
      await api('action-executions', {
        proposalId: proposed.body.id,
        digest: proposed.body.digest,
      }).expect(409);
      await api(`action-proposals/${proposed.body.id}/decision`, {
        decision: 'APPROVED',
        digest: 'sha256:v1:' + '0'.repeat(64),
      }).expect(409);
      await api(`action-proposals/${proposed.body.id}/decision`, {
        decision: 'APPROVED',
        digest: proposed.body.digest,
      }).expect(200);
      const job = (await api('action-executions').expect(200)).body.executions.find(
        (row) => row.proposalId === proposed.body.id,
      );
      if (connector !== 'google-drive') {
        const done = await api(`action-executions/${job.id}/process`, {}).expect(200);
        assertAccessContract(
          '/workspaces/{workspaceId}/action-executions/{executionId}/process',
          'post',
          done,
        );
        assert.equal(done.body.outcome, 'succeeded');
      }
      const refreshed = await api(`integrations/${c.id}/provider-refresh`, {}).expect(200);
      assertAccessContract(
        '/workspaces/{workspaceId}/integrations/{connectionId}/provider-refresh',
        'post',
        refreshed,
      );
      const revoked = await api(`integrations/${c.id}/provider-revoke`, {}).expect(200);
      assertAccessContract(
        '/workspaces/{workspaceId}/integrations/{connectionId}/provider-revoke',
        'post',
        revoked,
      );
      await api(`integrations/${c.id}/resources`).expect(409);
    }
  },
);

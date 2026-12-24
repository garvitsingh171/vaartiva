import assert from 'node:assert/strict';
import test from 'node:test';
import { randomBytes, randomUUID } from 'node:crypto';
import { transcriptionFixture } from './transcription-fixture.mjs';
import { seedKnowledge } from './discovery-fixture.mjs';
import { queueAgent, processAgent } from '../../dist/modules/meeting/agent-execution.service.js';
import { createActionProposal } from '../../dist/modules/integration/action-proposals.js';
import { createProposal, decideProposal } from '../../dist/modules/integration/proposal.service.js';
import {
  connectInternalTasks,
  initiateProvider,
  grantProviderCode,
  completeProvider,
  discoverProvider,
  refreshProvider,
  revokeProvider,
  readProviderCapability,
} from '../../dist/modules/integration/provider-connections.js';
import {
  queueExecution,
  processExecution,
  listExecutions,
  cancelExecution,
} from '../../dist/modules/integration/execution.service.js';
import { providerRuntime } from '../../dist/modules/integration/provider-runtime.js';
import { actionHandlers } from '../../dist/modules/integration/action-handlers.js';
import { ActionFailure } from '../../dist/modules/integration/execution-policy.js';
import { assertAccessContract } from './access-contract.assert.mjs';
const flags = [
  'CONNECTORS_ENABLED',
  'CONNECTOR_CREDENTIAL_KEY',
  'AGENTS_ENABLED',
  'ASSISTANT_PROVIDER',
  'FACILITATION_ENABLED',
  'ACTION_EXECUTION_ENABLED',
  'CONNECTOR_PROVIDER_MODE',
];
async function fixture(t) {
  const saved = Object.fromEntries(flags.map((k) => [k, process.env[k]]));
  Object.assign(process.env, {
    CONNECTORS_ENABLED: 'true',
    CONNECTOR_CREDENTIAL_KEY: randomBytes(32).toString('hex'),
    AGENTS_ENABLED: 'true',
    ASSISTANT_PROVIDER: 'mock',
    FACILITATION_ENABLED: 'true',
    ACTION_EXECUTION_ENABLED: 'true',
    CONNECTOR_PROVIDER_MODE: 'mock',
  });
  t.after(() => {
    for (const [k, v] of Object.entries(saved))
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
  });
  const f = await transcriptionFixture(t),
    p = f.users[0],
    w = f.workspaceId;
  const source = await seedKnowledge(f, { text: 'Synthetic action policy', title: 'action' });
  await f.owner.query(
    "UPDATE knowledge_scopes SET meeting_id=$1,visibility='MEETING' WHERE id=$2",
    [f.meetingId, source.scopeId],
  );
  const agent = await queueAgent(
    f.db,
    p,
    { workspaceId: w, meetingId: f.meetingId },
    'decision-analyst',
    'action',
  );
  const candidate = {
    title: 'Synthetic action',
    classification: 'proposal',
    owner: null,
    approval: 'unconfirmed',
    problem: 'Synthetic work',
    proposed_decision: 'Review this exact synthetic action.',
    alternatives: [],
    rationale: 'Synthetic evidence',
    risks: [],
    assumptions: [],
    open_questions: [],
    evidence: ['source-0'],
  };
  await processAgent(f.db, p, w, agent.id, async () => ({
    output: { candidates: [candidate], limitations: ['Synthetic advisory fixture'] },
    usage: null,
  }));
  const runtime = await providerRuntime('http://app.test', w);
  const connect = async (connector) => {
    if (connector === 'vaartiva-tasks') return connectInternalTasks(f.db, p, w);
    const a = await initiateProvider(
      f.db,
      p,
      w,
      connector,
      runtime,
      connector === 'github' ? { installationId: 11, repositoryIds: [101] } : undefined,
    );
    const { code } = await grantProviderCode(f.db, p, w, a.attemptId, a.state, runtime);
    return (await completeProvider(f.db, p, w, connector, a.state, code, runtime)).connection;
  };
  const parameters = (connector) =>
    connector === 'vaartiva-tasks'
      ? {
          priority: 'MEDIUM',
          dueAt: null,
          assigneeMembershipId: null,
          meetingId: null,
          occurrenceId: null,
        }
      : connector === 'github'
        ? { repositoryId: 101 }
        : {
            calendarId: 'synthetic-calendar',
            start: new Date(Date.now() + 86400000).toISOString().replace(/\.\d{3}Z$/, 'Z'),
            end: new Date(Date.now() + 90000000).toISOString().replace(/\.\d{3}Z$/, 'Z'),
            timezone: 'UTC',
            attendees: ['synthetic@example.test'],
            location: 'Synthetic room',
            sendUpdates: 'all',
          };
  const propose = (c, params = parameters(c.connectorId ?? 'vaartiva-tasks')) =>
    createActionProposal(
      f.db,
      p,
      w,
      {
        connectionId: c.id,
        executionId: agent.id,
        requestId: randomUUID(),
        candidateIndex: 0,
        capabilityId:
          c.connectorId === 'github'
            ? 'issues.create'
            : c.connectorId === 'google-calendar'
              ? 'events.create'
              : 'tasks.create',
        parameters: params,
      },
      runtime,
    );
  const approve = async (proposal) => {
    await decideProposal(f.db, p, w, proposal.id, proposal.digest, 'APPROVED');
    return (await listExecutions(f.db, p, w)).executions.find((e) => e.proposalId === proposal.id);
  };
  const row = async (id) =>
    (await f.owner.query('SELECT * FROM connector_action_executions WHERE id=$1', [id])).rows[0];
  const run = (id, resolver = actionHandlers(f.db, p, w, runtime), reconcile = false) =>
    processExecution(f.db, p, w, id, resolver, reconcile);
  return {
    ...f,
    p,
    w,
    source,
    agent,
    candidate,
    runtime,
    connect,
    propose,
    approve,
    parameters,
    row,
    run,
  };
}

test(
  'actions: approval/queue atomicity, owner isolation, internal task transaction and concurrent duplicate delivery',
  { timeout: 120000 },
  async (t) => {
    const f = await fixture(t),
      c = await f.connect('vaartiva-tasks'),
      proposal = await f.propose(c);
    await assert.rejects(queueExecution(f.db, f.p, f.w, proposal.id, proposal.digest));
    await assert.rejects(
      queueExecution(f.db, f.p, f.w, proposal.id, 'sha256:v1:' + '0'.repeat(64)),
    );
    const job = await f.approve(proposal);
    assert.equal(job.status, 'QUEUED');
    assert.equal(job.simulation, false);
    const repeated = await queueExecution(f.db, f.p, f.w, proposal.id, proposal.digest);
    assert.equal(repeated.id, job.id);
    assert.deepEqual((await listExecutions(f.db, f.users[1], f.w)).executions, []);
    await assert.rejects(cancelExecution(f.db, f.users[1], f.w, job.id));
    await assert.rejects(listExecutions(f.db, f.users[2], f.w));
    const outcomes = await Promise.all([f.run(job.id), f.run(job.id), f.run(job.id)]);
    assert.equal(outcomes.filter((x) => x === 'succeeded').length, 1);
    assert.equal(await f.run(job.id), 'idle');
    const row = await f.row(job.id);
    assert.equal(row.status, 'SUCCEEDED');
    assert.equal(row.attempts, 1);
    const exportId = randomUUID(),
      exportLease = randomUUID(),
      objectKey = `privacy-exports/${f.p.userId}/${exportId}/${randomUUID()}.zip`;
    await f.owner.query(
      "INSERT INTO data_export_requests(id,user_id,status,object_key,object_keys,lease_token,lease_until) VALUES($1,$2,'PROCESSING',$3,ARRAY[$3],$4,clock_timestamp()+interval '1 minute')",
      [exportId, f.p.userId, objectKey, exportLease],
    );
    const exported = (
      await f.worker.query('SELECT vaartiva_action_export($1,$2) executions', [
        exportId,
        exportLease,
      ])
    ).rows[0].executions;
    assert.equal(exported[0].id, job.id);
    assert.equal(exported[0].status, 'SUCCEEDED');
    assert.equal(JSON.stringify(exported).includes('resourceId'), false);
    await assert.rejects(
      f.worker.query('SELECT vaartiva_action_export($1,$2)', [exportId, randomUUID()]),
    );
    await assert.rejects(f.worker.query('SELECT * FROM connector_action_executions'));

    const tasks = (
      await f.owner.query('SELECT * FROM workspace_tasks WHERE workspace_id=$1', [f.w])
    ).rows;
    assert.equal(tasks.length, 1);
    assert.equal(tasks[0].title, f.candidate.title);
    assert.equal(tasks[0].assignee_membership_id, null);
    assert.equal(tasks[0].due_at, null);
    assert.equal(row.result.resourceId, tasks[0].id);
    // SQL protects the terminal receipt as well as the operation identity.
    await assert.rejects(
      f.owner.query("UPDATE connector_action_executions SET result='{}' WHERE id=$1", [job.id]),
    );
    const other = await f.propose(c),
      otherJob = await f.approve(other);
    const resolver = actionHandlers(f.db, f.p, f.w, f.runtime);
    const rollback = (e) => ({
      ...resolver(e),
      atomicExecute: async (...args) => {
        await resolver(e).atomicExecute(...args);
        throw new ActionFailure('VALIDATION');
      },
    });
    assert.equal(await f.run(otherJob.id, rollback), 'failed');
    assert.equal(
      (
        await f.owner.query('SELECT count(*)::int n FROM workspace_tasks WHERE workspace_id=$1', [
          f.w,
        ])
      ).rows[0].n,
      1,
    );
    await assert.rejects(
      f.propose(c, {
        ...f.parameters('vaartiva-tasks'),
        assigneeMembershipId: f.users[2].memberId,
      }),
    );
    await assert.rejects(
      f.propose(c, { ...f.parameters('vaartiva-tasks'), meetingId: randomUUID() }),
    );
  },
);

test(
  'actions: GitHub and Calendar mock authorization, narrowed destinations, exact creates, private receipts and refresh',
  { timeout: 120000 },
  async (t) => {
    const f = await fixture(t);
    for (const connector of ['github', 'google-calendar']) {
      const c = await f.connect(connector);
      assert.equal(c.simulation, true);
      await assert.rejects(discoverProvider(f.db, f.users[1], f.w, c.id, f.runtime));
      const resources = await discoverProvider(f.db, f.p, f.w, c.id, f.runtime);
      assert.equal(resources.items.length, 1);
      assert.equal(resources.untrusted, true);
      const params = f.parameters(connector),
        proposal = await f.propose(c, params),
        job = await f.approve(proposal);
      assert.equal(proposal.envelope.payload.title, f.candidate.title);
      if (connector === 'github')
        assert.ok(proposal.envelope.payload.body.includes('Vaartiva operation:'));
      else {
        assert.equal(proposal.envelope.payload.availability, 'NOT_CHECKED');
        assert.deepEqual(proposal.envelope.payload.attendees, params.attendees);
      }
      assert.equal(await f.run(job.id), 'succeeded');
      assert.equal((await f.row(job.id)).result.simulation, true);
      assert.equal(await f.run(job.id), 'idle');
      await refreshProvider(f.db, f.p, f.w, c.id, f.runtime);
      const stored = (
        await f.owner.query(
          'SELECT credential,credential_version FROM integration_connections WHERE id=$1',
          [c.id],
        )
      ).rows[0];
      assert.equal(stored.credential_version, 2);
      assert.equal(JSON.stringify(stored.credential).includes('synthetic-calendar-token'), false);
      await assert.rejects(
        f.propose(c, {
          ...params,
          ...(connector === 'github'
            ? { repositoryId: 999 }
            : { calendarId: 'unauthorized-calendar' }),
        }),
      );
    }
    assert.equal(
      JSON.stringify(await listExecutions(f.db, f.p, f.w)).includes('accessToken'),
      false,
    );
    await f.owner.query('DELETE FROM agent_executions WHERE id=$1', [f.agent.id]);
    const views = (await listExecutions(f.db, f.p, f.w)).executions;
    assert.equal(views.length, 2);
    assert.ok(
      (
        await f.owner.query(
          'SELECT result FROM connector_action_executions WHERE workspace_id=$1',
          [f.w],
        )
      ).rows.every((e) => e.result === null),
    );
    assert.ok(views.every((e) => e.proposalId === null && e.result === null));
    assert.equal((await cancelExecution(f.db, f.p, f.w, views[0].id)).result, null);
  },
);

test(
  'actions: ambiguous external writes reconcile without a second create, including Calendar conflict and GitHub correlation',
  { timeout: 120000 },
  async (t) => {
    const f = await fixture(t);
    for (const connector of ['github', 'google-calendar']) {
      const c = await f.connect(connector),
        proposal = await f.propose(c),
        job = await f.approve(proposal);
      let calls = 0;
      const normal = actionHandlers(f.db, f.p, f.w, f.runtime);
      const lostResponse = (e) => {
        const h = normal(e);
        return {
          ...h,
          execute: async (...args) => {
            calls++;
            await h.execute(...args);
            throw new ActionFailure('OUTCOME_UNKNOWN');
          },
        };
      };
      assert.equal(await f.run(job.id, lostResponse), 'reconciliation_required');
      assert.equal((await f.row(job.id)).status, 'RECONCILIATION_REQUIRED');
      assert.equal(await f.run(job.id, lostResponse), 'idle');
      assert.equal(calls, 1);
      assert.equal(await f.run(job.id, normal, true), 'succeeded');
      assert.equal(calls, 1);
      assert.equal((await f.row(job.id)).attempts, 2);
    }
  },
);

test(
  'actions: stale workers cannot dispatch after cancellation/revocation or overwrite an uncertain result',
  { timeout: 120000 },
  async (t) => {
    const f = await fixture(t),
      c = await f.connect('github');
    for (const point of ['prepare', 'execute']) {
      const job = await f.approve(await f.propose(c)),
        normal = actionHandlers(f.db, f.p, f.w, f.runtime);
      let started,
        release,
        calls = 0;
      const began = new Promise((r) => (started = r)),
        hold = new Promise((r) => (release = r));
      const slow = (e) => {
        const h = normal(e);
        return {
          ...h,
          prepare: async (...args) => {
            await h.prepare(...args);
            if (point === 'prepare') {
              started();
              await hold;
            }
          },
          execute: async (...args) => {
            calls++;
            const result = await h.execute(...args);
            if (point === 'execute') {
              started();
              await hold;
            }
            return result;
          },
        };
      };
      const running = f.run(job.id, slow);
      await began;
      await cancelExecution(f.db, f.p, f.w, job.id);
      release();
      await running;
      assert.equal(
        (await f.row(job.id)).status,
        point === 'prepare' ? 'CANCELLED' : 'RECONCILIATION_REQUIRED',
      );
      assert.equal(calls, point === 'prepare' ? 0 : 1);
      if (point === 'execute') assert.equal(await f.run(job.id, normal, true), 'succeeded');
    }
    const queued = await f.approve(await f.propose(c));
    await revokeProvider(f.db, f.p, f.w, c.id, f.runtime);
    assert.equal((await f.row(queued.id)).status, 'CANCELLED');
    assert.equal(await f.run(queued.id), 'idle');
  },
);

test(
  'actions: durable lease recovery, bounded pre-dispatch retries, deadline/session sweep and source deletion',
  { timeout: 120000 },
  async (t) => {
    const f = await fixture(t),
      c = await f.connect('github');
    const job = await f.approve(await f.propose(c));
    // Simulate a crashed worker whose local dispatch marker committed but response did not.
    await f.owner.query(
      "UPDATE connector_action_executions SET status='RUNNING',attempts=1,generation=1,lease_token=$2,lease_until=clock_timestamp()-interval '1 second',dispatched_at=clock_timestamp() WHERE id=$1",
      [job.id, randomUUID()],
    );
    assert.equal((await f.worker.query('SELECT vaartiva_action_sweep() n')).rows[0].n, 1);
    assert.equal((await f.row(job.id)).status, 'RECONCILIATION_REQUIRED');
    let creates = 0;
    const normal = actionHandlers(f.db, f.p, f.w, f.runtime);
    const watched = (e) => ({
      ...normal(e),
      execute: async () => {
        creates++;
        throw Error('must not run');
      },
    });
    assert.equal(await f.run(job.id, watched, true), 'reconciliation_required');
    assert.equal(creates, 0);
    const retry = await f.approve(await f.propose(c));
    const unavailable = () => ({
      simulation: true,
      prepare: async () => {
        throw new ActionFailure('RATE_LIMITED', 1);
      },
      execute: async () => {
        creates++;
      },
      reconcile: async () => null,
    });
    for (let attempt = 1; attempt <= 3; attempt++) {
      assert.equal(
        await f.run(retry.id, unavailable),
        attempt === 3 ? 'failed' : 'retry_scheduled',
      );
      assert.equal((await f.row(retry.id)).attempts, attempt);
      if (attempt < 3)
        await f.owner.query(
          "UPDATE connector_action_executions SET next_attempt_at=clock_timestamp()-interval '1 second' WHERE id=$1",
          [retry.id],
        );
    }
    assert.equal(creates, 0);
    const unclaimed = await f.approve(await f.propose(c));
    await f.owner.query('DELETE FROM agent_executions WHERE id=$1', [f.agent.id]);
    assert.equal((await f.row(unclaimed.id)).status, 'CANCELLED');
    assert.equal((await f.row(unclaimed.id)).proposal_id, null);
  },
);

test(
  'actions HTTP: closed queue/proposal contracts, owner-only results and decision-to-task workflow',
  { timeout: 120000 },
  async (t) => {
    const f = await fixture(t);
    const { default: express } = await import('express'),
      { default: request } = await import('supertest');
    const { createExecutionRouter } = await import(
      '../../dist/modules/integration/execution.routes.js'
    );
    const { createIntegrationRouter } = await import(
      '../../dist/modules/integration/integration.routes.js'
    );
    const { errorHandler } = await import('../../dist/middleware/error-handler.js');
    const auth = {
      api: {
        getSession: async ({ headers }) => {
          const u = f.users[Number(headers.get('x-fixture-user') ?? 0)];
          return {
            headers: new Headers(),
            response: { user: { id: u.userId, emailVerified: true }, session: { id: u.sessionId } },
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
    const c = (await api('integrations/internal-tasks', {}).expect(201)).body;
    const input = {
      connectionId: c.id,
      executionId: f.agent.id,
      requestId: randomUUID(),
      candidateIndex: 0,
      capabilityId: 'tasks.create',
      parameters: f.parameters('vaartiva-tasks'),
    };
    await api('action-proposals/from-candidate', {
      ...input,
      payload: { title: 'Override' },
    }).expect(400);
    const proposal = (await api('action-proposals/from-candidate', input).expect(201)).body;
    await api('action-executions', { proposalId: proposal.id, digest: proposal.digest }).expect(
      409,
    );
    await api(`action-proposals/${proposal.id}/decision`, {
      digest: proposal.digest,
      decision: 'APPROVED',
    }).expect(200);
    const job = (await api('action-executions').expect(200)).body.executions[0];
    await api(`action-executions/${job.id}/process`, { payload: { title: 'Override' } }).expect(
      400,
    );
    assert.deepEqual(
      (await api('action-executions', undefined, 1).expect(200)).body.executions,
      [],
    );
    await api(`action-executions/${job.id}/cancel`, {}, 1).expect(404);
    const done = (await api(`action-executions/${job.id}/process`, {}).expect(200)).body;
    assertAccessContract(
      '/workspaces/{workspaceId}/action-executions/{executionId}/process',
      'post',
      { status: 200, body: done },
    );
    assert.equal(done.outcome, 'succeeded');
    assert.equal(done.executions[0].status, 'SUCCEEDED');
    for (const connector of ['github', 'google-calendar']) {
      const a = await api(
        `integrations/providers/${connector}/authorize`,
        connector === 'github' ? { installationId: 11, repositoryIds: [101] } : {},
      ).expect(201);
      assertAccessContract(
        '/workspaces/{workspaceId}/integrations/providers/{connectorId}/authorize',
        'post',
        a,
      );
      const grant = await api(`integrations/providers/${connector}/grant`, {
        attemptId: a.body.attemptId,
        state: a.body.state,
      }).expect(200);
      const callback = await api(`integrations/providers/${connector}/callback`, {
        state: a.body.state,
        code: grant.body.code,
      }).expect(200);
      assertAccessContract(
        '/workspaces/{workspaceId}/integrations/providers/{connectorId}/callback',
        'post',
        callback,
      );
      const account = callback.body.connection;
      await api(`integrations/providers/${connector}/callback`, {
        state: a.body.state,
        code: grant.body.code,
      }).expect(409);
      const resources = await api(`integrations/${account.id}/resources`).expect(200);
      assertAccessContract(
        '/workspaces/{workspaceId}/integrations/{connectionId}/resources',
        'get',
        resources,
      );
      await api(`integrations/${account.id}/resources`, undefined, 1).expect(404);
      const action = (
        await api('action-proposals/from-candidate', {
          connectionId: account.id,
          executionId: f.agent.id,
          requestId: randomUUID(),
          candidateIndex: 0,
          capabilityId: connector === 'github' ? 'issues.create' : 'events.create',
          parameters: f.parameters(connector),
        }).expect(201)
      ).body;
      await api(`action-proposals/${action.id}/decision`, {
        digest: action.digest,
        decision: 'APPROVED',
      }).expect(200);
      const execution = (await api('action-executions').expect(200)).body.executions.find(
        (row) => row.proposalId === action.id,
      );
      const outcome = await api(`action-executions/${execution.id}/process`, {}).expect(200);
      assertAccessContract(
        '/workspaces/{workspaceId}/action-executions/{executionId}/process',
        'post',
        outcome,
      );
      assert.equal(outcome.body.outcome, 'succeeded');
      const refresh = await api(`integrations/${account.id}/provider-refresh`, {}).expect(200);
      assertAccessContract(
        '/workspaces/{workspaceId}/integrations/{connectionId}/provider-refresh',
        'post',
        refresh,
      );
      const revoke = await api(`integrations/${account.id}/provider-revoke`, {}).expect(200);
      assertAccessContract(
        '/workspaces/{workspaceId}/integrations/{connectionId}/provider-revoke',
        'post',
        revoke,
      );
    }

    assert.equal(
      (await api('action-executions').expect(200)).headers['cache-control'],
      'private, no-store',
    );
  },
);

test(
  'actions: agent read authorization and provider callback replay are isolated',
  { timeout: 120000 },
  async (t) => {
    const f = await fixture(t),
      c = await f.connect('github');
    const reader = await queueAgent(
      f.db,
      f.p,
      { workspaceId: f.w, meetingId: f.meetingId },
      'knowledge-specialist',
      'action',
    );
    await processAgent(f.db, f.p, f.w, reader.id, async () => ({
      output: {
        status: 'answered',
        claims: [{ text: 'Synthetic action policy', evidence: ['source-0'] }],
        limitations: [],
      },
      usage: null,
    }));
    const read = () =>
      readProviderCapability(f.db, f.p, f.w, c.id, reader.id, 'repositories.list', {}, f.runtime);
    assert.equal((await read()).items[0].id, 101);
    await assert.rejects(
      readProviderCapability(
        f.db,
        f.users[1],
        f.w,
        c.id,
        reader.id,
        'repositories.list',
        {},
        f.runtime,
      ),
    );
    await assert.rejects(
      readProviderCapability(f.db, f.p, f.w, c.id, f.agent.id, 'repositories.list', {}, f.runtime),
    );
    await assert.rejects(
      readProviderCapability(f.db, f.p, f.w, c.id, reader.id, 'issues.create', {}, f.runtime),
    );
    const a = await initiateProvider(f.db, f.p, f.w, 'google-calendar', f.runtime);
    const { code } = await grantProviderCode(f.db, f.p, f.w, a.attemptId, a.state, f.runtime);
    await assert.rejects(
      completeProvider(f.db, f.users[1], f.w, 'google-calendar', a.state, code, f.runtime),
    );
    await assert.rejects(completeProvider(f.db, f.p, f.w, 'github', a.state, code, f.runtime));
    await completeProvider(f.db, f.p, f.w, 'google-calendar', a.state, code, f.runtime);
    await assert.rejects(
      completeProvider(f.db, f.p, f.w, 'google-calendar', a.state, code, f.runtime),
    );
    await f.owner.query('DELETE FROM agent_executions WHERE id=$1', [reader.id]);
    await assert.rejects(read());
  },
);
test(
  'actions: short approvals expire, session revocation sweeps queued work, and expired pre-dispatch leases recover',
  { timeout: 120000 },
  async (t) => {
    const f = await fixture(t),
      c = await f.connect('vaartiva-tasks'),
      pending = await f.propose(c);
    const expiring = await createProposal(
      f.db,
      f.p,
      f.w,
      {
        connectionId: c.id,
        executionId: f.agent.id,
        requestId: randomUUID(),
        capabilityId: 'tasks.create',
        payload: pending.envelope.payload,
      },
      3000,
    );
    const expiredJob = await f.approve(expiring);
    await new Promise((r) => setTimeout(r, 3100));
    assert.equal((await f.worker.query('SELECT vaartiva_action_sweep() n')).rows[0].n, 1);
    assert.equal((await f.row(expiredJob.id)).status, 'FAILED');
    const recover = await f.approve(pending);
    await f.owner.query(
      "UPDATE connector_action_executions SET status='RUNNING',attempts=1,generation=1,lease_token=$2,lease_until=clock_timestamp()-interval '1 second' WHERE id=$1",
      [recover.id, randomUUID()],
    );
    assert.equal(
      (await f.worker.query('SELECT * FROM vaartiva_action_next()')).rows[0].id,
      recover.id,
    );
    assert.equal(await f.run(recover.id), 'succeeded');
    assert.equal((await f.row(recover.id)).attempts, 2);
    const queued = await f.approve(await f.propose(c));
    await f.owner.query(
      "UPDATE auth_sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",
      [f.p.sessionId],
    );
    await assert.rejects(f.run(queued.id));
    assert.equal((await f.worker.query('SELECT vaartiva_action_sweep() n')).rows[0].n, 1);
    assert.equal((await f.row(queued.id)).status, 'FAILED');
  },
);

test(
  'actions: source read permission does not authorize publication to a task board or provider',
  { timeout: 120000 },
  async (t) => {
    const f = await fixture(t),
      c = await f.connect('vaartiva-tasks');
    await f.owner.query(
      "UPDATE knowledge_scopes SET visibility='PRIVATE',meeting_id=NULL,owner_membership_id=$1 WHERE id=$2",
      [f.users[1].memberId, f.source.scopeId],
    );
    await f.owner.query(
      "INSERT INTO knowledge_access_grants(scope_id,workspace_id,membership_id,permission) VALUES($1,$2,$3,'READ')",
      [f.source.scopeId, f.w, f.p.memberId],
    );
    const { withIntegration } = await import(
      '../../dist/modules/integration/integration-context.js'
    );
    const { knowledgeFacts } = await import('../../dist/modules/knowledge/knowledge.service.js');
    await withIntegration(f.db, f.p, f.w, 'connector.propose', (tx) =>
      knowledgeFacts(tx, f.p, f.w, f.source.scopeId, 'knowledge.read'),
    );
    await assert.rejects(
      withIntegration(f.db, f.p, f.w, 'connector.propose', (tx) =>
        knowledgeFacts(tx, f.p, f.w, f.source.scopeId, 'knowledge.publish'),
      ),
    );
    await assert.rejects(f.propose(c));
    assert.equal((await listExecutions(f.db, f.p, f.w)).executions.length, 0);
  },
);

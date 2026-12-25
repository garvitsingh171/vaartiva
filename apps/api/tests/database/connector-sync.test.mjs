import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID, createHmac } from 'node:crypto';
import express from 'express';
import request from 'supertest';
import { discoveryFixture } from './discovery-fixture.mjs';
import { providerRuntime } from '../../dist/modules/integration/provider-runtime.js';
import {
  initiateProvider,
  grantProviderCode,
  completeProvider,
  revokeProvider,
} from '../../dist/modules/integration/provider-connections.js';
import {
  createSyncScope,
  syncScopes,
  requestSync,
  processSync,
  processInbox,
} from '../../dist/modules/integration/sync.service.js';
import { createConnectorWebhookRouter } from '../../dist/modules/integration/webhooks.js';
import { errorHandler } from '../../dist/middleware/error-handler.js';
async function fixture(t) {
  const values = {
    NODE_ENV: 'test',
    CONNECTORS_ENABLED: 'true',
    ACTION_EXECUTION_ENABLED: 'true',
    PRODUCTIVITY_CONNECTORS_ENABLED: 'true',
    CONNECTOR_PROVIDER_MODE: 'mock',
    CONNECTOR_SYNC_ENABLED: 'true',
    CONNECTOR_WEBHOOKS_ENABLED: 'true',
    CONNECTOR_WEBHOOK_MOCK_SECRET: randomBytes(32).toString('hex'),
    CONNECTOR_CREDENTIAL_KEY: randomBytes(32).toString('hex'),
  };
  const previous = Object.fromEntries(Object.keys(values).map((k) => [k, process.env[k]]));
  Object.assign(process.env, values);
  t.after(() => {
    for (const [k, v] of Object.entries(previous))
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
  });
  const f = await discoveryFixture(t),
    p = f.users[0],
    w = f.workspaceId,
    runtime = await providerRuntime('http://app.test', w);
  const connect = async (id) => {
    const a = await initiateProvider(
        f.db,
        p,
        w,
        id,
        runtime,
        id === 'github' ? { installationId: 11, repositoryIds: [101] } : undefined,
      ),
      { code } = await grantProviderCode(f.db, p, w, a.attemptId, a.state, runtime);
    return (await completeProvider(f.db, p, w, id, a.state, code, runtime)).connection;
  };
  return { ...f, p, w, runtime, connect };
}
test(
  'sync: verified durable inbox, concurrent deduplication, scoped worker, encrypted page recovery and tenant isolation',
  { timeout: 120000 },
  async (t) => {
    const f = await fixture(t),
      c = await f.connect('github'),
      scopeId = await createSyncScope(f.db, f.p, f.w, c.id, '101', f.runtime);
    const app = express();
    app.use('/hooks', createConnectorWebhookRouter({ database: f.db }));
    app.use(errorHandler);
    const body = JSON.stringify({
      action: 'opened',
      installation: { id: 11 },
      repository: { id: 101 },
      issue: { id: 1, title: 'SYNTHETIC-PRIVATE-MARKER' },
    });
    const deliver = (delivery = randomUUID(), payload = body) =>
      request(app)
        .post(`/hooks/github/${scopeId}`)
        .set('Content-Type', 'application/json')
        .set('x-github-event', 'issues')
        .set('x-github-delivery', delivery)
        .set(
          'x-hub-signature-256',
          'sha256=' +
            createHmac('sha256', process.env.CONNECTOR_WEBHOOK_MOCK_SECRET)
              .update(payload)
              .digest('hex'),
        )
        .send(payload);
    await request(app)
      .post(`/hooks/github/${scopeId}`)
      .set('Content-Type', 'application/json')
      .set('x-hub-signature-256', 'sha256=' + '0'.repeat(64))
      .send(body)
      .expect(401);
    await request(app)
      .post(`/hooks/github/${scopeId}`)
      .set('Content-Type', 'text/plain')
      .send('unsupported')
      .expect(415);
    await request(app)
      .post(`/hooks/github/${scopeId}`)
      .set('Content-Type', 'application/json')
      .set('Content-Encoding', 'gzip')
      .send('{}')
      .expect(415);
    await request(app)
      .post(`/hooks/github/${scopeId}`)
      .set('Content-Type', 'application/json')
      .send('x'.repeat(65537))
      .expect(413);
    const delivery = randomUUID(),
      results = await Promise.all([deliver(delivery), deliver(delivery), deliver(delivery)]);
    assert.ok(results.every((r) => r.status === 202));
    assert.equal(results.filter((r) => !r.body.duplicate).length, 1);
    assert.equal(
      (await f.owner.query('SELECT count(*)::int n FROM connector_webhook_inbox')).rows[0].n,
      1,
    );
    const event = (await f.owner.query('SELECT * FROM connector_webhook_inbox')).rows[0];
    assert.equal(JSON.stringify(event).includes('SYNTHETIC-PRIVATE-MARKER'), false);
    await assert.rejects(processInbox(f.db, f.users[1], f.w, event.id));
    assert.deepEqual(await syncScopes(f.db, f.users[1], f.w), []);
    assert.equal(await processInbox(f.db, f.p, f.w, event.id), 'processed');
    assert.equal(await processInbox(f.db, f.p, f.w, event.id), 'idle');
    const original = f.runtime.transport.fetch;
    let fail = true;
    f.runtime.transport.fetch = async (url, init) => {
      if (url.includes('/issues?')) {
        const page = Number(new URL(url).searchParams.get('page'));
        if (page === 2 && fail) {
          fail = false;
          throw new Error('synthetic outage');
        }
        return Response.json(
          page === 1
            ? Array.from({ length: 100 }, (_, i) => ({
                id: i + 1,
                updated_at: '2026-12-24T00:00:00Z',
              }))
            : [],
        );
      }
      return original(url, init);
    };
    assert.equal(await processSync(f.db, f.p, f.w, scopeId, f.runtime), 'queued');
    assert.equal(
      (await f.owner.query('SELECT count(*)::int n FROM connector_sync_records')).rows[0].n,
      100,
    );
    const cursor = (await f.owner.query('SELECT cursor FROM connector_sync_scopes')).rows[0].cursor;
    assert.equal(JSON.stringify(cursor).includes('page'), false);
    assert.equal(await processSync(f.db, f.p, f.w, scopeId, f.runtime), 'retry_scheduled');
    assert.deepEqual(
      (await f.owner.query('SELECT cursor FROM connector_sync_scopes')).rows[0].cursor,
      cursor,
    );
    await f.owner.query(
      "UPDATE connector_sync_scopes SET retry_at=clock_timestamp()-interval '1 second'",
    );
    assert.equal(await processSync(f.db, f.p, f.w, scopeId, f.runtime), 'processed');
    assert.equal((await syncScopes(f.db, f.p, f.w))[0].status, 'IDLE');
    await deliver(
      randomUUID(),
      JSON.stringify({
        action: 'opened',
        installation: { id: 11 },
        repository: { id: 999 },
        issue: { id: 2 },
      }),
    ).expect(401);
    await revokeProvider(f.db, f.p, f.w, c.id, f.runtime);
    await deliver().expect(404);
    assert.equal((await syncScopes(f.db, f.p, f.w))[0].status, 'CANCELLED');
  },
);
test(
  'sync: Calendar opaque incremental tokens, deleted records, invalidation and explicit bounded resync',
  { timeout: 120000 },
  async (t) => {
    const f = await fixture(t),
      c = await f.connect('google-calendar'),
      id = await createSyncScope(f.db, f.p, f.w, c.id, 'synthetic-calendar', f.runtime);
    const original = f.runtime.transport.fetch;
    let mode = 'initial';
    f.runtime.transport.fetch = async (url, init) => {
      if (url.includes('/events?')) {
        if (mode === 'invalid') return new Response('{}', { status: 410 });
        if (mode === 'limited')
          return new Response('{}', { status: 429, headers: { 'Retry-After': '90' } });
        return Response.json(
          mode === 'initial'
            ? {
                items: [{ id: 'one', etag: '1', updated: '2026-12-24T00:00:00Z' }],
                nextSyncToken: 'opaque+/=token',
              }
            : { items: [{ id: 'one', status: 'cancelled' }], nextSyncToken: 'next+/=token' },
        );
      }
      return original(url, init);
    };
    await assert.rejects(requestSync(f.db, f.users[1], f.w, id));
    await requestSync(f.db, f.p, f.w, id);
    assert.equal(await processSync(f.db, f.p, f.w, id, f.runtime), 'processed');
    mode = 'changed';
    await requestSync(f.db, f.p, f.w, id);
    await processSync(f.db, f.p, f.w, id, f.runtime);
    assert.equal(
      (await f.owner.query('SELECT deleted FROM connector_sync_records')).rows[0].deleted,
      true,
    );
    mode = 'limited';
    await requestSync(f.db, f.p, f.w, id);
    assert.equal(await processSync(f.db, f.p, f.w, id, f.runtime), 'retry_scheduled');
    const deferred = (
      await f.owner.query('SELECT retry_at FROM connector_sync_scopes WHERE id=$1', [id])
    ).rows[0];
    assert.ok(deferred.retry_at.getTime() - Date.now() > 85000);
    mode = 'invalid';
    await requestSync(f.db, f.p, f.w, id, true);
    assert.equal(await processSync(f.db, f.p, f.w, id, f.runtime), 'invalidated');
    await assert.rejects(requestSync(f.db, f.p, f.w, id));
    mode = 'initial';
    await requestSync(f.db, f.p, f.w, id, true);
    assert.equal(await processSync(f.db, f.p, f.w, id, f.runtime), 'processed');
    assert.equal(JSON.stringify(await syncScopes(f.db, f.p, f.w)).includes('opaque'), false);
    f.runtime.transport.fetch = async (url, init) => {
      if (url.includes('/events?')) {
        await revokeProvider(f.db, f.p, f.w, c.id, f.runtime);
        return Response.json({ items: [], nextSyncToken: 'must-not-commit' });
      }
      return original(url, init);
    };
    await requestSync(f.db, f.p, f.w, id);
    assert.equal(await processSync(f.db, f.p, f.w, id, f.runtime), 'stale');
    assert.equal((await syncScopes(f.db, f.p, f.w))[0].status, 'CANCELLED');
  },
);
test(
  'sync: signed Slack challenge, event logical identity and provider revocation never dispatch mutations',
  { timeout: 120000 },
  async (t) => {
    const f = await fixture(t),
      c = await f.connect('slack'),
      id = await createSyncScope(f.db, f.p, f.w, c.id, 'T01', f.runtime),
      app = express();
    app.use('/hooks', createConnectorWebhookRouter({ database: f.db }));
    app.use(errorHandler);
    const send = (body) => {
      const raw = JSON.stringify(body),
        stamp = String(Math.floor(Date.now() / 1000));
      return request(app)
        .post(`/hooks/slack/${id}`)
        .set('Content-Type', 'application/json')
        .set('x-slack-request-timestamp', stamp)
        .set(
          'x-slack-signature',
          'v0=' +
            createHmac('sha256', process.env.CONNECTOR_WEBHOOK_MOCK_SECRET)
              .update(`v0:${stamp}:${raw}`)
              .digest('hex'),
        )
        .send(raw);
    };
    assert.equal(
      (await send({ type: 'url_verification', challenge: 'synthetic-challenge' }).expect(200)).body
        .challenge,
      'synthetic-challenge',
    );
    const body = {
      type: 'event_callback',
      team_id: 'T01',
      event_id: 'Ev-synthetic',
      event: { type: 'app_uninstalled' },
    };
    await send(body).expect(202);
    assert.equal((await send(body).expect(202)).body.duplicate, true);
    const event = (await f.owner.query('SELECT id FROM connector_webhook_inbox')).rows[0];
    assert.equal(await processInbox(f.db, f.p, f.w, event.id), 'processed');
    assert.equal(
      (await f.owner.query('SELECT status FROM integration_connections')).rows[0].status,
      'REVOKED',
    );
    assert.equal(
      (await f.owner.query('SELECT credential FROM integration_connections')).rows[0].credential,
      null,
    );
  },
);

test(
  'activity: owner-private filtered keyset history, current-source redaction, role-based audit and authoritative health',
  { timeout: 120000 },
  async (t) => {
    const f = await fixture(t),
      c = await f.connect('slack');
    const { createTask } = await import('../../dist/modules/task/task.service.js');
    const { proposeProductivity } = await import(
      '../../dist/modules/integration/productivity.service.js'
    );
    const { decideProposal } = await import('../../dist/modules/integration/proposal.service.js');
    const {
      actionHistory,
      actionHistoryDetail,
      activityFilter,
      integrationAudit,
      integrationHealth,
    } = await import('../../dist/modules/integration/activity.service.js');
    const make = async (title) => {
      const task = await createTask(
        f.db,
        f.p,
        { workspaceId: f.w },
        {
          title,
          description: 'Synthetic private task',
          priority: 'MEDIUM',
          dueAt: null,
          assigneeMembershipId: null,
          decisionId: null,
          agendaItemId: null,
        },
        randomUUID(),
      );
      const proposal = await proposeProductivity(
        f.db,
        f.p,
        f.w,
        {
          connectionId: c.id,
          requestId: randomUUID(),
          capabilityId: 'actions.notify',
          source: { kind: 'task', id: task.id, revision: String(task.revision) },
          parameters: { destinationId: 'C01' },
        },
        f.runtime,
      );
      return { task, proposal };
    };
    const first = await make('Private first action'),
      second = await make('Private second action');
    const page = await actionHistory(
      f.db,
      f.p,
      f.w,
      activityFilter({ limit: '1', connectorId: 'slack' }),
    );
    assert.equal(page.items.length, 1);
    assert.ok(page.nextCursor);
    const next = await actionHistory(
      f.db,
      f.p,
      f.w,
      activityFilter({ limit: '1', connectorId: 'slack', cursor: page.nextCursor }),
    );
    assert.equal(next.items.length, 1);
    assert.notEqual(page.items[0].proposalId, next.items[0].proposalId);
    assert.deepEqual((await actionHistory(f.db, f.users[1], f.w, activityFilter({}))).items, []);
    await assert.rejects(actionHistoryDetail(f.db, f.users[1], f.w, first.proposal.id));
    await assert.rejects(
      actionHistory(
        f.db,
        f.p,
        f.w,
        activityFilter({ limit: '1', connectorId: 'jira', cursor: page.nextCursor }),
      ),
    );
    assert.throws(() => activityFilter({ limit: '100000' }));
    assert.throws(() => activityFilter({ from: 'not-a-date' }));
    await decideProposal(f.db, f.p, f.w, first.proposal.id, first.proposal.digest, 'APPROVED');
    assert.equal(
      (await actionHistory(f.db, f.p, f.w, activityFilter({ executionStatus: 'QUEUED' }))).items
        .length,
      1,
    );
    await f.owner.query('UPDATE workspace_tasks SET revision=revision+1 WHERE id=$1', [
      first.task.id,
    ]);
    const redacted = await actionHistoryDetail(f.db, f.p, f.w, first.proposal.id);
    assert.equal(redacted.envelope, null);
    assert.equal(redacted.item.title, 'Source unavailable');
    assert.equal(redacted.item.result, null);
    await assert.rejects(integrationAudit(f.db, f.users[1], f.w, true));
    const own = await integrationAudit(f.db, f.p, f.w, false);
    assert.ok(own.items.length);
    assert.ok(own.items.every((r) => r.targetId === null));
    const auditFirst = await integrationAudit(f.db, f.p, f.w, false, 1);
    const auditSecond = await integrationAudit(f.db, f.p, f.w, false, 1, auditFirst.nextCursor);
    assert.equal(auditSecond.items.length, 1);
    assert.notEqual(auditFirst.items[0].id, auditSecond.items[0].id);
    const privileged = await integrationAudit(f.db, f.p, f.w, true);
    assert.ok(privileged.items.some((r) => r.targetId));
    const health = await integrationHealth(f.db, f.p, f.w);
    assert.equal(health.connections[0].availability, 'ACTIVE');
    assert.equal(health.connections[0].realExecution, 'DISABLED');
    assert.equal(JSON.stringify(health).includes('accessToken'), false);
    await revokeProvider(f.db, f.p, f.w, c.id, f.runtime);
    assert.equal((await integrationHealth(f.db, f.p, f.w)).connections[0].availability, 'REVOKED');
    assert.equal(second.proposal.envelope.agentId, 'human');
  },
);

test(
  'sync HTTP: closed settings/filter contracts, tenant isolation, role boundaries and disabled Zoom activation',
  { timeout: 120000 },
  async (t) => {
    const f = await fixture(t),
      { createIntegrationActivityRouter } = await import(
        '../../dist/modules/integration/activity.routes.js'
      ),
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
    const api = (path, body, actor = 0) =>
      (body === undefined
        ? request(app).get(`/workspaces/${f.w}/integration-activity/${path}`)
        : request(app).post(`/workspaces/${f.w}/integration-activity/${path}`).send(body)
      )
        .set('Origin', 'http://app.test')
        .set('x-fixture-user', String(actor));
    const check = (path, method, response) =>
      assertAccessContract(
        '/workspaces/{workspaceId}/integration-activity/' + path,
        method,
        response,
      );
    const c = await f.connect('google-calendar');
    check('health', 'get', await api('health').expect(200));
    check('history', 'get', await api('history?limit=1').expect(200));
    check('audit', 'get', await api('audit').expect(200));
    await api('audit?security=true', undefined, 1).expect(403);
    await api('history?limit=50000').expect(400);
    await api('history?body=private').expect(400);
    const scope = await api('sync-scopes', {
      connectionId: c.id,
      resourceId: 'synthetic-calendar',
    }).expect(201);
    check('sync-scopes', 'post', scope);
    check('sync-scopes', 'get', await api('sync-scopes').expect(200));
    await api(`sync-scopes/${scope.body.id}/request`, {}, 1).expect(404);
    check(
      'sync-scopes/{scopeId}/request',
      'post',
      await api(`sync-scopes/${scope.body.id}/request`, {}).expect(202),
    );
    check(
      'sync-scopes/{scopeId}/process',
      'post',
      await api(`sync-scopes/${scope.body.id}/process`, {}).expect(200),
    );
    check('external-capabilities', 'get', await api('external-capabilities').expect(200));
    await api('zoom-rtms/activate', { approved: true }).expect(400);
    await api('zoom-rtms/activate', {}).expect(409);
    await api('external-imports', {
      connectionId: c.id,
      requestId: randomUUID(),
      scopeId: randomUUID(),
      spaceId: 'spaces/other',
      occurrenceId: 'conferenceRecords/other',
      artifactId: 'conferenceRecords/other/transcripts/other',
    }).expect(503);
  },
);

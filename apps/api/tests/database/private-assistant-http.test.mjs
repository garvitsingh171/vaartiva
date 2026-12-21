import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import express from 'express';
import { transcriptionFixture, attributedFixture } from './transcription-fixture.mjs';
import { seedKnowledge } from './discovery-fixture.mjs';
import { createPrivateAssistantRouter } from '../../dist/modules/meeting/private-assistant.routes.js';
import { createAssistantRouters } from '../../dist/modules/meeting/assistant.routes.js';
import { errorHandler } from '../../dist/middleware/error-handler.js';
import { processAgent } from '../../dist/modules/meeting/agent-execution.service.js';
import {
  setFacilitation,
  decideFacilitation,
} from '../../dist/modules/meeting/facilitation-controls.js';

async function serve(f) {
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
  const deps = { auth, database: f.db, publicOrigin: 'http://app.test' };
  app.use('/workspaces', createPrivateAssistantRouter(deps));
  app.use('/meetings', createAssistantRouters(deps).meeting);
  app.use(errorHandler);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const sockets = new Set();
  server.on('connection', (s) => {
    sockets.add(s);
    s.on('close', () => sockets.delete(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    base,
    request: (path, method = 'GET', body, actor = 0) =>
      fetch(base + path, {
        method,
        headers: {
          Origin: 'http://app.test',
          'Content-Type': 'application/json',
          'x-fixture-user': String(actor),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }),
    close: async () => {
      for (const s of sockets) s.destroy();
      await new Promise((r) => server.close(r));
    },
  };
}
async function nextSnapshot(reader, state) {
  for (;;) {
    const end = state.buffer.indexOf('\n\n');
    if (end >= 0) {
      const frame = state.buffer.slice(0, end);
      state.buffer = state.buffer.slice(end + 2);
      const event = /^event: (.+)$/m.exec(frame)?.[1],
        data = /^data: (.+)$/m.exec(frame)?.[1];
      if (event) return { event, data: data ? JSON.parse(data) : null };
      continue;
    }
    const chunk = await reader.read();
    if (chunk.done) return null;
    state.buffer += new TextDecoder().decode(chunk.value);
  }
}
test(
  'private HTTP: authenticated SSE owner isolation, real execution completion and revocation',
  { timeout: 120000 },
  async (t) => {
    const f = await transcriptionFixture(t),
      vars = { AGENTS_ENABLED: 'true', ASSISTANT_PROVIDER: 'mock' },
      saved = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
    Object.assign(process.env, vars);
    t.after(() => {
      for (const [k, v] of Object.entries(saved))
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
    });
    await seedKnowledge(f, { title: 'budget', text: 'Synthetic budget policy' });
    const http = await serve(f),
      path = `/workspaces/${f.workspaceId}/private-assistant`,
      cid = randomUUID(),
      rid = randomUUID();
    try {
      assert.equal(
        (
          await http.request(path, 'POST', {
            requestId: cid,
            meetingId: f.meetingId,
            ownerId: f.users[1].userId,
          })
        ).status,
        400,
      );
      assert.equal(
        (await http.request(path, 'POST', { requestId: cid, meetingId: f.meetingId })).status,
        201,
      );
      assert.equal((await http.request(`${path}/${cid}/events`, 'GET', undefined, 1)).status, 404);
      assert.equal(
        (
          await http.request(`${path}/${cid}/messages`, 'POST', {
            requestId: rid,
            question: 'budget',
          })
        ).status,
        202,
      );
      const abort = new AbortController(),
        response = await fetch(`${http.base}${path}/${cid}/events`, {
          headers: { 'x-fixture-user': '0' },
          signal: abort.signal,
        });
      assert.equal(response.status, 200);
      assert.match(response.headers.get('content-type'), /text\/event-stream/);
      const reader = response.body.getReader(),
        state = { buffer: '' };
      const first = await nextSnapshot(reader, state);
      assert.equal(first.data.ownerId, f.users[0].userId);
      assert.equal(first.data.messages[0].status, 'QUEUED');
      const execution = (
        await f.owner.query(
          'SELECT execution_id FROM private_assistant_messages WHERE conversation_id=$1',
          [cid],
        )
      ).rows[0].execution_id;
      await processAgent(f.db, f.users[0], f.workspaceId, execution, async () => ({
        output: {
          status: 'answered',
          claims: [{ text: 'Synthetic budget policy', evidence: ['source-0'] }],
          limitations: [],
        },
        usage: null,
      }));
      let completed;
      for (let i = 0; i < 4; i++) {
        const frame = await nextSnapshot(reader, state);
        if (frame?.data?.messages[0]?.status === 'COMPLETED') {
          completed = frame.data;
          break;
        }
      }
      assert.equal(completed.messages[0].response.claims[0].text, 'Synthetic budget policy');
      await f.owner.query('DELETE FROM auth_sessions WHERE id=$1', [f.users[0].sessionId]);
      const revoked = await nextSnapshot(reader, state);
      assert.equal(revoked.event, 'unavailable');
      assert.deepEqual(revoked.data, {});
      abort.abort();
    } finally {
      await http.close();
    }
  },
);

test(
  'keyword HTTP: synthetic phrase to explicit public/private destination and consent revocation',
  { timeout: 120000 },
  async (t) => {
    const f = await attributedFixture(t),
      p = f.users[0],
      sid = f.sessionId,
      mid = f.meetingId;
    const vars = {
        AGENTS_ENABLED: 'true',
        ASSISTANT_PROVIDER: 'mock',
        FACILITATION_ENABLED: 'true',
      },
      saved = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
    Object.assign(process.env, vars);
    t.after(() => {
      for (const [k, v] of Object.entries(saved))
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
    });
    await seedKnowledge(f, { title: 'budget', text: 'Synthetic private budget policy' });
    await f.owner.query(
      "UPDATE knowledge_governance_policies SET version='APPROVED-LOCAL-KEYWORD',keyword_activation_allowed=true,public_ai_allowed=true,public_ai_provider_id='mock-local',public_ai_max_age_seconds=3600 WHERE workspace_id=$1",
      [f.workspaceId],
    );
    const ai = await f.as(
        0,
        async (tx) =>
          (
            await tx.$queryRaw`SELECT vaartiva_request_ai(${sid}::uuid,${randomUUID()}::uuid,true) s`
          )[0].s,
      ),
      owner = randomUUID();
    const beat = (connected = true) =>
      f.as(
        0,
        (tx) =>
          tx.$queryRaw`SELECT vaartiva_ai_heartbeat(${sid}::uuid,${ai.dispatchId}::uuid,${ai.generation}::integer,${owner}::uuid,${connected})`,
      );
    await beat(false);
    await beat();
    await setFacilitation(f.db, p, mid, sid, 1, false, true);
    const status = await decideFacilitation(
      f.db,
      p,
      mid,
      sid,
      'KEYWORD_ACTIVATION',
      'GRANTED',
      'APPROVED-LOCAL-KEYWORD',
      randomUUID(),
      '0',
    );
    const revision = status.consents.KEYWORD_ACTIVATION.revision,
      track = (await f.snapshot())[0].id,
      http = await serve(f),
      path = `/meetings/${mid}/assistant/facilitation/synthetic-keyword`,
      privatePath = `/workspaces/${f.workspaceId}/private-assistant`,
      cid = randomUUID(),
      rid = randomUUID();
    const body = () => ({
      sessionId: sid,
      requestId: rid,
      trackId: track,
      consentRevision: revision,
      text: 'Hey Vaartiva, budget',
      finalized: true,
      origin: 'human',
      capturedAt: Date.now(),
      destination: 'public',
      synthetic: true,
    });
    try {
      await http.request(privatePath, 'POST', { requestId: cid, meetingId: mid });
      await beat();
      const a = await http.request(path, 'POST', body());
      assert.equal(a.status, 202, await a.text());
      const retry = await http.request(path, 'POST', body());
      assert.equal(retry.status, 202);
      assert.equal(
        (
          await f.owner.query('SELECT count(*)::int n FROM meeting_ai_interactions WHERE id=$1', [
            rid,
          ])
        ).rows[0].n,
        1,
      );
      const privateId = randomUUID();
      const cooling = await http.request(path, 'POST', {
        ...body(),
        requestId: privateId,
        destination: 'private',
        conversationId: cid,
      });
      assert.equal(cooling.status, 429, await cooling.text());
      await f.owner.query(
        "UPDATE meeting_ai_interactions SET created_at=clock_timestamp()-interval '11 seconds' WHERE id=$1",
        [rid],
      );
      await f.snapshot();
      await beat();
      const privateReply = await http.request(path, 'POST', {
        ...body(),
        requestId: privateId,
        destination: 'private',
        conversationId: cid,
      });
      assert.equal(privateReply.status, 202, await privateReply.text());
      assert.equal(
        (
          await f.owner.query('SELECT count(*)::int n FROM meeting_ai_interactions WHERE id=$1', [
            privateId,
          ])
        ).rows[0].n,
        0,
        'private activation never creates public interaction',
      );
      assert.equal(
        (await http.request(path, 'POST', { ...body(), requestId: randomUUID(), origin: 'agent' }))
          .status,
        400,
      );
      assert.equal(
        (await http.request(path, 'POST', { ...body(), requestId: randomUUID() }, 1)).status,
        409,
      );
      await decideFacilitation(
        f.db,
        p,
        mid,
        sid,
        'KEYWORD_ACTIVATION',
        'WITHDRAWN',
        'APPROVED-LOCAL-KEYWORD',
        randomUUID(),
        revision,
      );
      const read = await http.request(`${privatePath}/${cid}`);
      const snapshot = await read.json();
      assert.equal(snapshot.messages[0].status, 'INVALIDATED');
      assert.equal(snapshot.messages[0].response, null);
      assert.equal(
        (await http.request(path, 'POST', { ...body(), requestId: randomUUID() })).status,
        409,
      );
    } finally {
      await http.close();
    }
  },
);

import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import express from 'express';
import { transcriptionFixture } from './transcription-fixture.mjs';
import { seedKnowledge } from './discovery-fixture.mjs';
import { createMeetingAgentsRouter } from '../../dist/modules/meeting/meeting-agents.routes.js';
import { createPrivateAssistantRouter } from '../../dist/modules/meeting/private-assistant.routes.js';
import { errorHandler } from '../../dist/middleware/error-handler.js';
import { processAgent } from '../../dist/modules/meeting/agent-execution.service.js';
test(
  'agent HTTP and private SSE: public roster excludes private representatives, whisper binds self and has no public fallback',
  { timeout: 120000 },
  async (t) => {
    const f = await transcriptionFixture(t),
      vars = { MULTI_AGENT_ENABLED: 'true', AGENTS_ENABLED: 'true', ASSISTANT_PROVIDER: 'mock' },
      saved = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
    Object.assign(process.env, vars);
    t.after(() => {
      for (const [k, v] of Object.entries(saved))
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
    });
    await seedKnowledge(f, { title: 'budget', text: 'Synthetic private budget policy' });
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
    app.use('/meetings', createMeetingAgentsRouter(deps));
    app.use('/workspaces', createPrivateAssistantRouter(deps));
    app.use(errorHandler);
    const server = app.listen(0, '127.0.0.1'),
      sockets = new Set();
    server.on('connection', (s) => {
      sockets.add(s);
      s.on('close', () => sockets.delete(s));
    });
    await new Promise((r) => server.once('listening', r));
    const base = `http://127.0.0.1:${server.address().port}`,
      path = `/meetings/${f.meetingId}/agents`,
      privatePath = `/workspaces/${f.workspaceId}/private-assistant`,
      cid = randomUUID();
    const request = (url, method = 'GET', body, user = 0) =>
      fetch(base + url, {
        method,
        headers: {
          Origin: 'http://app.test',
          'Content-Type': 'application/json',
          'x-fixture-user': String(user),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    try {
      const register = {
        definitionId: 'agenda-facilitator',
        version: '1.0.0',
        visibility: 'PUBLIC',
      };
      assert.equal(
        (await request(path, 'POST', { ...register, ownerId: f.users[1].userId })).status,
        400,
      );
      assert.equal((await request(path, 'POST', register, 1)).status, 404);
      assert.equal((await request(path, 'POST', register)).status, 201);
      const privateAgent = await request(path, 'POST', {
        definitionId: 'knowledge-specialist',
        version: '1.0.0',
        visibility: 'PRIVATE',
      });
      assert.equal(privateAgent.status, 201);
      const a = await privateAgent.json();
      const roster = await (await request(path, 'GET', undefined, 1)).json();
      assert.equal(roster.agents.length, 1);
      assert.ok(!JSON.stringify(roster).includes(a.id));
      const grant = randomUUID();
      assert.equal(
        (
          await request(path + '/delegations', 'POST', {
            requestId: grant,
            agentInstanceId: a.id,
            capability: 'knowledge_retrieval',
            expiresAt: new Date(Date.now() + 60000).toISOString(),
          })
        ).status,
        201,
      );
      assert.deepEqual(
        (await (await request(path + '/delegations', 'GET', undefined, 1)).json()).grants,
        [],
      );
      assert.equal(
        (await request(privatePath, 'POST', { requestId: cid, meetingId: f.meetingId })).status,
        201,
      );
      const mid = randomUUID(),
        body = {
          requestId: mid,
          question: 'budget',
          destination: 'PRIVATE_WHISPER_TEXT',
          delegationId: grant,
        };
      assert.equal(
        (
          await request(`${privatePath}/${cid}/messages`, 'POST', {
            ...body,
            recipientId: f.users[1].userId,
          })
        ).status,
        400,
      );
      assert.equal(
        (
          await request(`${privatePath}/${cid}/messages`, 'POST', {
            ...body,
            destination: 'PUBLIC_MEETING_SPEECH',
          })
        ).status,
        400,
      );
      assert.equal((await request(`${privatePath}/${cid}/messages`, 'POST', body)).status, 202);
      assert.equal(
        (await request(`${privatePath}/${cid}/events`, 'GET', undefined, 1)).status,
        404,
      );
      const abort = new AbortController(),
        stream = await fetch(base + `${privatePath}/${cid}/events`, { signal: abort.signal }),
        reader = stream.body.getReader();
      let buffer = '';
      const next = async () => {
        for (;;) {
          const end = buffer.indexOf('\n\n');
          if (end >= 0) {
            const frame = buffer.slice(0, end);
            buffer = buffer.slice(end + 2);
            const raw = /^data: (.+)$/m.exec(frame)?.[1];
            if (raw) return JSON.parse(raw);
          } else {
            const value = await reader.read();
            if (value.done) throw Error('Private stream closed');
            buffer += new TextDecoder().decode(value.value);
          }
        }
      };
      assert.equal((await next()).messages[0].destination, 'PRIVATE_WHISPER_TEXT');
      const execution = (
        await f.owner.query(
          'SELECT execution_id FROM private_assistant_messages WHERE conversation_id=$1',
          [cid],
        )
      ).rows[0].execution_id;
      await processAgent(f.db, f.users[0], f.workspaceId, execution, async () => ({
        output: {
          status: 'answered',
          claims: [{ text: 'Synthetic private budget policy', evidence: ['source-0'] }],
          limitations: [],
        },
        usage: null,
      }));
      let completed;
      for (let i = 0; i < 3; i++) {
        const snapshot = await next();
        if (snapshot.messages[0].status === 'COMPLETED') {
          completed = snapshot;
          break;
        }
      }
      assert.ok(completed);
      assert.equal(completed.ownerId, f.users[0].userId);
      assert.equal(
        completed.messages[0].response.claims[0].text,
        'Synthetic private budget policy',
      );
      assert.equal((await request(path + `/delegations/${grant}`, 'DELETE', {})).status, 200);
      const revoked = await next();
      assert.equal(revoked.messages[0].response, null);
      abort.abort();
      assert.equal(
        (await f.owner.query('SELECT count(*)::int n FROM meeting_ai_interactions')).rows[0].n,
        0,
      );
    } finally {
      for (const s of sockets) s.destroy();
      await new Promise((r) => server.close(r));
    }
  },
);

import { withAuthorizationContext } from '../../dist/database/authorization-context.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import express from 'express';
import { once } from 'node:events';
import { transcriptionFixture, addTranscriptionGuest } from './transcription-fixture.mjs';
import { seedKnowledge } from './discovery-fixture.mjs';
import {
  createPublication,
  transitionPublication,
} from '../../dist/modules/knowledge/knowledge-publication.js';
import { publicAiContext } from '../../dist/modules/meeting/assistant.service.js';
import { issueAssistantGrant } from '../../dist/modules/meeting/assistant-worker.js';
import { createAssistantRouters } from '../../dist/modules/meeting/assistant.routes.js';
import { errorHandler } from '../../dist/middleware/error-handler.js';
import { RoomServiceClient, TrackSource } from 'livekit-server-sdk';

async function publishedContext(f) {
  const source = await seedKnowledge(f, {
      text: 'Budget public approved amount',
      title: 'Source budget',
    }),
    scope = randomUUID();
  await f.owner.query(
    "INSERT INTO knowledge_scopes(id,workspace_id,owner_membership_id,visibility,meeting_id) VALUES($1,$2,$3,'MEETING',$4)",
    [scope, f.workspaceId, f.users[0].memberId, f.meetingId],
  );
  const pub = await createPublication(f.db, f.users[0], f.workspaceId, source.documentId, {
    versionId: source.versionId,
    runId: source.runId,
    destinationScopeId: scope,
    title: 'Public budget',
    requestId: randomUUID(),
    redactions: [],
  });
  await transitionPublication(
    f.db,
    f.users[0],
    f.workspaceId,
    pub.id,
    pub.fingerprint,
    'IN_REVIEW',
  );
  await transitionPublication(f.db, f.users[0], f.workspaceId, pub.id, pub.fingerprint, 'APPROVED');
  const job = (await f.worker.query('SELECT vaartiva_claim_publication() AS job')).rows[0].job;
  const config = {
    algorithm: 'vaartiva-text-v1',
    maxChars: 3072,
    targetChars: 2048,
    overlapChars: 256,
  };
  await f.worker.query('SELECT vaartiva_complete_publication_snapshot($1,$2,$3::jsonb,$4)', [
    job.id,
    job.leaseToken,
    JSON.stringify(config),
    job.configHash,
  ]);
  const ingestion = (await f.worker.query('SELECT * FROM vaartiva_claim_knowledge_ingestion()'))
      .rows[0],
    hash = createHash('sha256').update(job.text).digest('hex');
  await f.worker.query('SELECT vaartiva_publish_knowledge($1,$2,$3::jsonb,$4::jsonb,$5)', [
    ingestion.id,
    ingestion.lease_token,
    JSON.stringify([{ index: 0, text: job.text, page: null, section: null }]),
    JSON.stringify([
      {
        index: 0,
        text: job.text,
        contentHash: hash,
        spans: [{ block: 0, start: 0, end: job.text.length }],
      },
    ]),
    hash,
  ]);
  return { source, job };
}

test(
  'VRT-109–111: real API/PostgreSQL/Python deterministic public context, completion, cancellation, provider failure and termination',
  { timeout: 120000 },
  async (t) => {
    const f = await transcriptionFixture(t);
    const prior = {
      TRANSCRIPT_PRODUCER_KEY: process.env.TRANSCRIPT_PRODUCER_KEY,
      TRANSCRIPT_GRANT_SECRET: process.env.TRANSCRIPT_GRANT_SECRET,
      LIVEKIT_URL: process.env.LIVEKIT_URL,
      LIVEKIT_API_KEY: process.env.LIVEKIT_API_KEY,
      LIVEKIT_API_SECRET: process.env.LIVEKIT_API_SECRET,
      LIVEKIT_DEPLOYMENT_MODE: process.env.LIVEKIT_DEPLOYMENT_MODE,
    };
    process.env.TRANSCRIPT_PRODUCER_KEY = 'synthetic-public-ai-producer-key-at-least-32';
    process.env.TRANSCRIPT_GRANT_SECRET = 'synthetic-public-ai-signing-secret-at-least-32';
    Object.assign(process.env, {
      LIVEKIT_URL: 'ws://media.test',
      LIVEKIT_API_KEY: 'synthetic-key',
      LIVEKIT_API_SECRET: 'synthetic-secret-at-least-32-characters',
      LIVEKIT_DEPLOYMENT_MODE: 'self_hosted',
    });
    t.after(() => {
      for (const [k, v] of Object.entries(prior))
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
    });
    await f.owner.query(
      "UPDATE knowledge_governance_policies SET version='APPROVED-AI-TEST',public_ai_allowed=true,public_ai_provider_id='synthetic-test',public_ai_max_age_seconds=3600,public_ai_voice_allowed=true WHERE workspace_id=$1",
      [f.workspaceId],
    );
    await publishedContext(f);
    await seedKnowledge(f, { text: 'Budget SECRET-PRIVATE-CONTENT', title: 'Private budget' });
    const state = await f.as(
      0,
      async (tx) =>
        (
          await tx.$queryRaw`SELECT vaartiva_request_ai(${f.sessionId}::uuid,${randomUUID()}::uuid,true) AS s`
        )[0].s,
    );
    const g = {
      principal: f.users[0],
      meetingId: f.meetingId,
      sessionId: f.sessionId,
      generation: state.generation,
      dispatchId: state.dispatchId,
    };
    const context = await publicAiContext(f.db, g, 'Budget');
    assert.equal(context.length, 1);
    assert.ok(!JSON.stringify(context).includes('SECRET-PRIVATE'));
    const question = 'What is the\napproved budget for launch?';
    assert.deepEqual(await publicAiContext(f.db, g, question), context);
    const guest = await addTranscriptionGuest(f);
    assert.deepEqual(await publicAiContext(f.db, g, question), []);
    assert.equal((await publicAiContext(f.db, g, 'Budget')).length, 0);
    const guestContext = { kind: 'guest', principal: guest.principal };
    const presence = await withAuthorizationContext(
      f.db,
      guestContext,
      async (tx) =>
        (await tx.$queryRaw`SELECT vaartiva_ai_presence(${f.meetingId}::uuid) AS p`)[0].p,
    );
    assert.equal(presence.identity, state.identity);
    assert.equal(presence.connected, false);
    await assert.rejects(
      withAuthorizationContext(
        f.db,
        guestContext,
        (tx) => tx.$queryRaw`SELECT vaartiva_ai_history(${f.sessionId}::uuid,NULL,NULL)`,
      ),
    );
    const app = express();
    app.use(express.json());
    app.use(
      '/internal/assistant',
      createAssistantRouters({ database: f.db, auth: {}, publicOrigin: 'http://localhost:3000' })
        .internal,
    );
    app.use(
      '/guest',
      createAssistantRouters({ database: f.db, auth: {}, publicOrigin: 'http://localhost:3000' })
        .guest,
    );
    app.use(errorHandler);
    const server = createServer(app);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => new Promise((r) => server.close(r)));
    const deniedPresence = await fetch(
      `http://127.0.0.1:${server.address().port}/guest/meetings/${randomUUID()}/assistant/presence`,
      { headers: { cookie: `vaartiva_guest_session=${guest.token}` } },
    );
    assert.equal(deniedPresence.status, 404);
    await f.owner.query(
      "UPDATE guest_identities SET status='REVOKED',revoked_at=clock_timestamp() WHERE id=$1",
      [guest.guestId],
    );
    const child = spawn(
      'uv',
      [
        'run',
        '--directory',
        '../../services/ai-worker',
        '--locked',
        '--no-sync',
        'python',
        'tests/assistant_scenario.py',
      ],
      {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: {
          ...process.env,
          UV_CACHE_DIR: '/tmp/vaartiva-ai-scenario',
          PYTHONPATH: '.',
          ASSISTANT_API_URL: `http://127.0.0.1:${server.address().port}`,
        },
      },
    );
    t.after(() => child.kill('SIGTERM'));
    let output = '',
      errors = '';
    const waiting = [];
    const waitFor = (label) =>
      new Promise((resolve, reject) => {
        if (output.includes(label)) return resolve();
        waiting.push({ label, resolve, reject });
      });
    child.stdout.on('data', (chunk) => {
      output += chunk.toString();
      for (const w of waiting) if (output.includes(w.label)) w.resolve();
    });
    child.stderr.on('data', (c) => {
      errors += c.toString();
    });
    child.on('exit', (code) => {
      if (code !== 0)
        for (const w of waiting) w.reject(new Error(`Scenario exited ${code}: ${errors}`));
    });
    child.stdin.end(
      JSON.stringify({
        sessionId: f.sessionId,
        dispatchId: state.dispatchId,
        generation: state.generation,
        identity: state.identity,
        roomName: state.roomName,
        providerId: state.providerId,
        mediaUrl: 'ws://media.test',
        mediaToken: 'synthetic-token',
        grant: await issueAssistantGrant(g),
      }),
    );
    await waitFor('READY');
    t.mock.method(RoomServiceClient.prototype, 'listParticipants', async () => [
      { identity: state.identity, tracks: [{ source: TrackSource.MICROPHONE, muted: false }] },
      ...f.participants.map((id) => ({ identity: `r_${id}`, tracks: [] })),
    ]);
    t.mock.method(RoomServiceClient.prototype, 'updateParticipant', async () => ({}));
    await f.as(0, (tx) => tx.$queryRaw`SELECT vaartiva_ai_set_speech(${f.sessionId}::uuid,true)`);
    for (const i of [0, 1])
      await f.as(
        i,
        (tx) =>
          tx.$queryRaw`SELECT vaartiva_ai_speech_decide(${f.sessionId}::uuid,'GRANTED','APPROVED-AI-TEST',${randomUUID()}::uuid,0)`,
      );
    const enqueue = async (question, voice = false) => {
      const rid = randomUUID();
      await f.as(
        1,
        (tx) =>
          tx.$queryRaw`SELECT vaartiva_ai_enqueue_voice(${f.sessionId}::uuid,${rid}::uuid,${question},${voice})`,
      );
      return rid;
    };
    const done = await enqueue('Budget');
    await waitFor(`COMPLETED:${done}`);
    const row = (await f.owner.query('SELECT * FROM meeting_ai_interactions WHERE id=$1', [done]))
      .rows[0];
    assert.equal(row.status, 'COMPLETED');
    assert.ok(row.response.includes('Budget public approved'));
    assert.ok(!JSON.stringify(row).includes('SECRET-PRIVATE'));
    const voiced = await enqueue('VOICE', true);
    await waitFor(`COMPLETED:${voiced}`);
    const spoken = (
      await f.owner.query(
        'SELECT status,audio_state,response,published_characters,stream_segments FROM meeting_ai_interactions WHERE id=$1',
        [voiced],
      )
    ).rows[0];
    assert.equal(spoken.status, 'COMPLETED');
    assert.equal(spoken.audio_state, 'COMPLETED');
    assert.equal(spoken.published_characters, Array.from(spoken.response).length);
    assert.equal(spoken.stream_segments.length, 2);
    assert.ok(spoken.stream_segments.every((s) => s.audioState === 'PUBLISHED'));
    const audioFail = await enqueue('AUDIO_FAIL', true);
    await waitFor(`COMPLETED:${audioFail}`);
    const degraded = (
      await f.owner.query(
        'SELECT status,audio_state,response FROM meeting_ai_interactions WHERE id=$1',
        [audioFail],
      )
    ).rows[0];
    assert.equal(degraded.status, 'COMPLETED');
    assert.equal(degraded.audio_state, 'FAILED');
    assert.equal(degraded.response, spoken.response);
    const audioCancel = await enqueue('PAUSE_AUDIO', true);
    await waitFor(`AUDIO_ENTER:${audioCancel}`);
    await f.as(
      1,
      (tx) => tx.$queryRaw`SELECT vaartiva_ai_cancel(${f.sessionId}::uuid,${audioCancel}::uuid)`,
    );
    await waitFor(`VOICE_CLOSED:${audioCancel}`);
    await waitFor(`AUDIO_CLEARED:${audioCancel}`);
    const interrupted = (
      await f.owner.query('SELECT status,response FROM meeting_ai_interactions WHERE id=$1', [
        audioCancel,
      ])
    ).rows[0];
    assert.equal(interrupted.status, 'CANCELLED');
    assert.equal(interrupted.response, null);
    const cancel = await enqueue('PAUSE');
    await waitFor(`ENTER:${cancel}`);
    await f.as(
      1,
      (tx) => tx.$queryRaw`SELECT vaartiva_ai_cancel(${f.sessionId}::uuid,${cancel}::uuid)`,
    );
    await waitFor(`CLOSED:${cancel}`);
    assert.equal(
      (await f.owner.query('SELECT status FROM meeting_ai_interactions WHERE id=$1', [cancel]))
        .rows[0].status,
      'CANCELLED',
    );
    const failed = await enqueue('TIMEOUT');
    await waitFor(`FAILED:${failed}`);
    assert.equal(
      (await f.owner.query('SELECT status FROM meeting_ai_interactions WHERE id=$1', [failed]))
        .rows[0].status,
      'TIMED_OUT',
    );
    // Revoke while another sourced generation is blocked in its provider.
    const revoked = await enqueue('BUDGET');
    await waitFor(`ENTER:${revoked}`);
    assert.equal(row.sources.length, 1);
    // Source removal invalidates derived public text and denies subsequent reads.
    await f.owner.query('UPDATE knowledge_documents SET deleted_at=clock_timestamp() WHERE id=$1', [
      row.sources[0].documentId,
    ]);
    await waitFor(`CLOSED:${revoked}`);
    assert.equal(
      (await f.owner.query('SELECT status FROM meeting_ai_interactions WHERE id=$1', [revoked]))
        .rows[0].status,
      'FAILED',
    );
    const history = await f.as(
      0,
      async (tx) =>
        (await tx.$queryRaw`SELECT vaartiva_ai_history(${f.sessionId}::uuid,NULL,NULL) AS h`)[0].h,
    );
    assert.equal(history.find((r) => r.id === done).response, null);
    assert.deepEqual(history.find((r) => r.id === done).context, {});
    assert.deepEqual(history.find((r) => r.id === done).segments, []);
    await f.owner.query(
      'UPDATE meeting_media_sessions SET ended_at=clock_timestamp() WHERE id=$1',
      [f.sessionId],
    );
    await waitFor('MEDIA_CLOSED');
    const [code] = await once(child, 'exit');
    assert.equal(code, 0, errors);
  },
);

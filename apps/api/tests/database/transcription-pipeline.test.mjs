import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import supertest from 'supertest';
import {
  RoomServiceClient,
  ParticipantInfo,
  TrackInfo,
  TrackType,
  TrackSource,
} from 'livekit-server-sdk';
import {
  attributedFixture,
  addTranscriptionGuest,
  addTranscriptionAdmission,
} from './transcription-fixture.mjs';
import { createApp } from '../../dist/app.js';
import { issueCaptureGrant } from '../../dist/modules/meeting/transcription-grant.js';
import { recordTranscriptConsent } from '../../dist/modules/knowledge/transcript-indexing.js';
import { withAuthorizationContext } from '../../dist/database/authorization-context.js';
import { assertRestrictedRuntime } from '../../dist/database/client.js';

test(
  'VRT-101–105: three participants → trusted tracks → real API/Python streams → revoke/handoff/provider failure → finalized persistence',
  { timeout: 120000 },
  async (t) => {
    const f = await attributedFixture(t),
      guest = await addTranscriptionGuest(f),
      admission = await addTranscriptionAdmission(f);
    await assertRestrictedRuntime(f.db);
    await f.owner.query(
      "UPDATE knowledge_governance_policies SET version='APPROVED-TRANSCRIPTION-TEST-3',selective_transcription_allowed=true,transcription_provider_id='deepgram' WHERE workspace_id=$1",
      [f.workspaceId],
    );
    const decide = async (i, decision) =>
      recordTranscriptConsent(f.db, f.users[i], f.workspaceId, f.meetingId, {
        sessionId: f.sessionId,
        purpose: 'LIVE_TRANSCRIPTION',
        decision,
        policyVersion: 'APPROVED-TRANSCRIPTION-TEST-3',
        requestId: randomUUID(),
        expectedRevision: (await f.current(i)).revision,
      });
    await decide(0, 'GRANTED');
    await decide(1, 'DENIED');
    const values = {
      TRANSCRIPT_PRODUCER_KEY: 'synthetic-pipeline-service-key-at-least-32',
      TRANSCRIPT_GRANT_SECRET: 'synthetic-api-grant-secret-different-32-characters',
      LIVEKIT_URL: 'ws://127.0.0.1:7880',
      LIVEKIT_API_KEY: 'test',
      LIVEKIT_API_SECRET: 'synthetic-livekit-server-secret',
      LIVEKIT_DEPLOYMENT_MODE: 'self_hosted',
      AI_WORKER_INTERNAL_URL: '',
    };
    const saved = Object.fromEntries(Object.keys(values).map((k) => [k, process.env[k]]));
    Object.assign(process.env, values);
    t.after(() => {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    });
    let publications = [f.publication, admission.publication, guest.publication];
    t.mock.method(RoomServiceClient.prototype, 'listParticipants', async () =>
      publications.map(
        (p) =>
          new ParticipantInfo({
            identity: p.identity,
            sid: p.participantSid,
            metadata: JSON.stringify({
              vaartivaConnectionId: p.connectionId,
              vaartivaConnectionRevision: p.connectionRevision,
            }),
            tracks: [
              new TrackInfo({
                sid: p.trackSid,
                type: TrackType.AUDIO,
                source: TrackSource.MICROPHONE,
                muted: false,
              }),
            ],
          }),
      ),
    );
    const auth = {
      api: {
        getSession: async ({ headers }) => ({
          headers: new Headers(),
          response: headers.get('cookie')?.includes('vaartiva_guest_session')
            ? null
            : {
                user: {
                  id: f.users[Number(headers.get('x-test-user') ?? 0)].userId,
                  emailVerified: true,
                },
                session: { id: f.users[Number(headers.get('x-test-user') ?? 0)].sessionId },
              },
        }),
      },
      handler: (_req, res) => res.end(),
    };
    const app = createApp({
      auth,
      database: f.db,
      authConfig: {
        publicOrigin: 'http://localhost:3000',
        secret: 'synthetic-session-secret-at-least-32-characters',
        production: false,
      },
    });
    const request = supertest(app),
      base = `/meetings/${f.meetingId}/transcription`;
    const denied = await request
      .post(`/guest${base}/consent`)
      .set('Cookie', `vaartiva_guest_session=${guest.token}`)
      .set('Origin', 'http://localhost:3000')
      .send({
        sessionId: f.sessionId,
        decision: 'DENIED',
        policyVersion: 'APPROVED-TRANSCRIPTION-TEST-3',
        requestId: randomUUID(),
        expectedRevision: '0',
      });
    assert.equal(denied.status, 200, JSON.stringify(denied.body));
    assert.equal(denied.body.myDecision, 'DENIED');
    assert.equal(
      (
        await request
          .get(`${base}/events?sessionId=${f.sessionId}`)
          .set('Cookie', `vaartiva_guest_session=${guest.token}`)
      ).status,
      401,
    );
    const guestRows = await withAuthorizationContext(
      f.db,
      { kind: 'guest', principal: guest.principal },
      (tx) => tx.meetingProcessingConsent.findMany({ where: { sessionId: f.sessionId } }),
    );
    assert.equal(guestRows.length, 1);
    assert.equal(guestRows[0].guestId, guest.guestId);
    assert.equal(guestRows[0].userId, null);
    const current = await request.get(base);
    assert.equal(current.status, 200);
    assert.equal(current.body.providerAvailable, false);
    const grant = await issueCaptureGrant(f.db, {
      principal: f.users[0],
      workspaceId: f.workspaceId,
      meetingId: f.meetingId,
      sessionId: f.sessionId,
      revision: current.body.revision,
    });
    assert.equal((await request.post('/internal/transcripts/capture/tracks').send({})).status, 403);
    assert.equal(
      (
        await request
          .post('/internal/transcripts/capture/tracks')
          .set('x-transcript-service-key', values.TRANSCRIPT_PRODUCER_KEY)
          .send({})
      ).status,
      401,
    );
    assert.equal(
      (
        await request
          .post('/internal/transcripts/capture/tracks')
          .set('x-transcript-service-key', values.TRANSCRIPT_PRODUCER_KEY)
          .set('Authorization', `Bearer ${grant.token}`)
          .send({ tracks: [] })
      ).status,
      400,
    );
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => {
      server.closeAllConnections();
      return new Promise((r) => server.close(r));
    });
    const child = spawn(
      'uv',
      ['run', '--locked', '--no-sync', 'python', 'tests/transcription_scenario.py'],
      {
        cwd: new URL('../../../../services/ai-worker', import.meta.url),
        env: { ...process.env, UV_CACHE_DIR: '/tmp/vaartiva-uv-cache', PYTHONPATH: '.:tests' },
        stdio: ['pipe', 'pipe', 'pipe'],
      },
    );
    t.after(() => child.kill());
    let stderr = '';
    child.stderr.on('data', (d) => {
      stderr += d.toString();
    });
    const exited = once(child, 'exit');
    child.stdin.write(
      JSON.stringify({
        url: `http://127.0.0.1:${server.address().port}`,
        serviceKey: values.TRANSCRIPT_PRODUCER_KEY,
        grant: grant.token,
        sessionId: f.sessionId,
        hostIdentity: f.identity,
        participantIdentity: admission.publication.identity,
      }) + '\n',
    );
    const phases = [];
    for await (const line of createInterface({ input: child.stdout })) {
      const message = JSON.parse(line);
      phases.push(message.phase);
      if (message.phase === 'grant_ready') {
        const initial = (
          await f.owner.query(
            "SELECT e.id,e.confidence,t.identity FROM meeting_transcript_events e JOIN meeting_audio_tracks t ON t.id=e.track_id WHERE e.kind='FINAL'",
          )
        ).rows;
        assert.equal(initial.length, 1, 'duplicate provider final has one durable event');
        assert.equal(
          initial[0].confidence,
          0.93,
          'provider confidence survives authorized persistence',
        );
        assert.equal(initial[0].identity, f.identity, 'only the consenting host was processed');
        const result = await request
          .post(`${base}/consent`)
          .set('x-test-user', '1')
          .set('Origin', 'http://localhost:3000')
          .send({
            sessionId: f.sessionId,
            decision: 'GRANTED',
            policyVersion: 'APPROVED-TRANSCRIPTION-TEST-3',
            requestId: randomUUID(),
            expectedRevision: (await f.current(1)).revision,
          });
        assert.equal(result.status, 200, JSON.stringify(result.body));
        assert.equal(result.body.myDecision, 'GRANTED');
        child.stdin.write('{}\n');
      } else if (message.phase === 'revoke_ready') {
        const c = await f.current(0);
        const result = await request
          .post(`${base}/consent`)
          .set('Origin', 'http://localhost:3000')
          .send({
            sessionId: f.sessionId,
            decision: 'WITHDRAWN',
            policyVersion: 'APPROVED-TRANSCRIPTION-TEST-3',
            requestId: randomUUID(),
            expectedRevision: c.revision,
          });
        assert.equal(result.status, 200, JSON.stringify(result.body));
        assert.equal(result.body.myDecision, 'WITHDRAWN');
        child.stdin.write('{}\n');
      } else if (message.phase === 'replace_ready') {
        const nextConnection = randomUUID(),
          nextParticipantConnection = randomUUID();
        await f.owner.query(
          'UPDATE meeting_connections SET active_connection_id=$3,revision=2 WHERE session_id=$1 AND identity=$2',
          [f.sessionId, f.identity, nextConnection],
        );
        await f.owner.query(
          'UPDATE meeting_connections SET active_connection_id=$3,revision=2 WHERE session_id=$1 AND identity=$2',
          [f.sessionId, admission.publication.identity, nextParticipantConnection],
        );
        publications = [
          {
            ...f.publication,
            participantSid: 'PA_host_reconnected',
            trackSid: 'TR_host_republished',
            connectionId: nextConnection,
            connectionRevision: '2',
          },
          {
            ...admission.publication,
            participantSid: 'PA_participant_reconnected',
            trackSid: 'TR_participant_republished',
            connectionId: nextParticipantConnection,
            connectionRevision: '2',
          },
          guest.publication,
        ];
        await decide(0, 'GRANTED');
        child.stdin.write('{}\n');
      } else if (message.phase === 'end_ready') {
        await f.owner.query(
          'UPDATE meeting_media_sessions SET ended_at=clock_timestamp() WHERE id=$1',
          [f.sessionId],
        );
        child.stdin.write('{}\n');
      }
    }
    const [exit] = await exited;
    assert.equal(exit, 0, stderr);
    assert.deepEqual(phases, ['grant_ready', 'revoke_ready', 'replace_ready', 'end_ready', 'done']);
    const results = await f.owner.query(
      'SELECT e.*,t.identity FROM meeting_transcript_events e JOIN meeting_audio_tracks t ON t.id=e.track_id ORDER BY e.created_at',
    );
    const finals = results.rows.filter((r) => r.kind === 'FINAL'),
      gaps = results.rows.filter((r) => r.kind === 'GAP');
    assert.equal(finals.length, 5);
    assert.equal(
      (
        await f.owner.query(
          "SELECT count(*) FROM meeting_transcript_events e JOIN meeting_transcription_streams s ON s.id=e.stream_id JOIN meeting_processing_consents c ON c.sequence=s.consent_sequence WHERE e.kind='FINAL' AND (c.decision<>'GRANTED' OR e.started_at<c.decided_at)",
        )
      ).rows[0].count,
      '0',
      'no pre-grant audio is persisted under a later grant',
    );
    assert.equal(
      finals.some((r) => r.identity === guest.publication.identity),
      false,
    );
    for (const reason of [
      'CONSENT_REVOKED',
      'CONSENT_NOT_GRANTED',
      'STT_PROVIDER_FAILURE',
      'MEETING_ENDED',
    ])
      assert.ok(
        gaps.some((g) => g.reason === reason),
        reason,
      );
    assert.equal(
      (await f.owner.query('SELECT count(*) FROM knowledge_documents')).rows[0].count,
      '0',
    );
    assert.equal(
      (
        await f.owner.query(
          'SELECT count(*) FROM meeting_transcription_streams WHERE stopped_at IS NULL',
        )
      ).rows[0].count,
      '0',
    );
    const read = await request.get(`${base}/events?sessionId=${f.sessionId}`);
    assert.equal(read.status, 200);
    assert.equal(read.body.events.filter((e) => e.kind === 'FINAL').length, 5);
    assert.ok(
      read.body.events
        .filter((e) => e.kind === 'FINAL')
        .every(
          (e) => e.timingBasis === 'WORKER_DELIVERY_PLUS_SAMPLES' && e.timingUncertaintyMs === null,
        ),
    );
    await f.owner.query(
      "WITH clock AS MATERIALIZED (SELECT date_trunc('milliseconds',clock_timestamp()) AS base) INSERT INTO meeting_transcript_events(id,track_id,kind,reason,request_digest,retain_until,created_at) SELECT gen_random_uuid(),$1,'GAP','TRACK_UNAVAILABLE',repeat('a',64),clock_timestamp()+interval '1 hour',clock.base+i*interval '1 microsecond' FROM clock,generate_series(1,60) i",
      [results.rows[0].track_id],
    );
    const pageIds = new Set();
    let cursor = '';
    for (let page = 0; page < 3; page++) {
      const response = await request.get(`${base}/events?sessionId=${f.sessionId}${cursor}`);
      assert.equal(response.status, 200, JSON.stringify(response.body));
      for (const row of response.body.events) {
        assert.equal(pageIds.has(row.id), false);
        pageIds.add(row.id);
      }
      if (response.body.events.length < 50) break;
      const tail = response.body.events.at(-1);
      cursor = `&beforeTime=${encodeURIComponent(tail.createdAt)}&beforeId=${tail.id}`;
    }
    assert.equal(pageIds.size, results.rows.length + 60);
    assert.equal(
      (await request.get(`${base}/events?sessionId=${f.sessionId}`).set('x-test-user', '2')).status,
      404,
    );
    assert.equal(
      (
        await request
          .delete(`${base}/events`)
          .set('Origin', 'http://localhost:3000')
          .send({ sessionId: f.sessionId })
      ).status,
      202,
    );
    await f.worker.query('SELECT vaartiva_transcription_retention(100)');
    assert.equal(
      (await f.owner.query('SELECT count(*) FROM meeting_transcript_events')).rows[0].count,
      '0',
    );
  },
);

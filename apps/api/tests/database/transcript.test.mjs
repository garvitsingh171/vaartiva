import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import supertest from 'supertest';
import {
  CreateBucketCommand,
  DeleteBucketCommand,
  ListObjectsV2Command,
  DeleteObjectCommand,
} from '@aws-sdk/client-s3';
import { discoveryFixture, seedKnowledge } from './discovery-fixture.mjs';
import { createApp } from '../../dist/app.js';
import { createObjectStorageClient } from '../../dist/integrations/object-storage/client.js';
import { parseEnvironment } from '../../dist/config/env.js';
import {
  setTranscriptIndexing,
  recordTranscriptConsent,
  transcriptIndexingStatus,
} from '../../dist/modules/knowledge/transcript-indexing.js';
import {
  issueTranscriptGrant,
  verifyTranscriptGrant,
  finalizedTranscriptBatch,
  ingestFinalTranscripts,
} from '../../dist/modules/knowledge/transcript-ingestion.js';
import {
  processOneKnowledgeCleanup,
  processOneKnowledgeIngestion,
} from '../../dist/modules/knowledge/knowledge-processor.js';
import { listTranscriptSegments } from '../../dist/modules/knowledge/transcript-view.js';
import {
  searchMeetingKnowledge,
  meetingSearchInput,
} from '../../dist/modules/knowledge/meeting-search.js';
import { resolveEvidence } from '../../dist/modules/knowledge/evidence.js';
import { deleteKnowledge } from '../../dist/modules/knowledge/knowledge.service.js';
import { deletionStatus } from '../../dist/modules/knowledge/knowledge-deletion.js';
import { assertRestrictedRuntime } from '../../dist/database/client.js';

async function fixture(t) {
  const f = await discoveryFixture(t),
    meetingId = randomUUID(),
    sessionId = randomUUID();
  await f.owner.query(
    "INSERT INTO knowledge_governance_policies(workspace_id,version,approval_reference,notice,transcript_indexing_allowed,transcript_max_age_seconds) VALUES($1,'APPROVED-TRANSCRIPT-TEST','Synthetic local approval','Synthetic local capture and indexing; no external AI; one hour.',true,3600)",
    [f.workspaceId],
  );
  const conn = await f.owner.connect();
  try {
    await conn.query('BEGIN');
    await conn.query(
      "INSERT INTO meetings(id,workspace_id,created_by_membership_id,title,status,started_at) VALUES($1,$2,$3,'Transcript budget meeting','IN_PROGRESS',clock_timestamp())",
      [meetingId, f.workspaceId, f.users[0].memberId],
    );
    for (const [index, u] of f.users.slice(0, 2).entries())
      await conn.query(
        'INSERT INTO meeting_participants(workspace_id,meeting_id,workspace_member_id,role) VALUES($1,$2,$3,$4)',
        [f.workspaceId, meetingId, u.memberId, index === 0 ? 'HOST' : 'PARTICIPANT'],
      );
    await conn.query(
      'INSERT INTO meeting_media_sessions(id,workspace_id,meeting_id,room_name) VALUES($1,$2,$3,$4)',
      [sessionId, f.workspaceId, meetingId, `transcript-${sessionId}`],
    );
    await conn.query('COMMIT');
  } catch (e) {
    await conn.query('ROLLBACK');
    throw e;
  } finally {
    conn.release();
  }
  await setTranscriptIndexing(f.db, f.users[0], f.workspaceId, meetingId, sessionId, 0, true);
  const decision = (i, purpose, decision = 'GRANTED') =>
    recordTranscriptConsent(f.db, f.users[i], f.workspaceId, meetingId, {
      sessionId,
      purpose,
      decision,
      policyVersion: 'APPROVED-TRANSCRIPT-TEST',
      requestId: randomUUID(),
    });
  for (const i of [0, 1])
    for (const purpose of ['LIVE_TRANSCRIPTION', 'TRANSCRIPT_INDEXING']) await decision(i, purpose);
  const saved = {
    key: process.env.TRANSCRIPT_PRODUCER_KEY,
    secret: process.env.TRANSCRIPT_GRANT_SECRET,
  };
  process.env.TRANSCRIPT_PRODUCER_KEY = 'synthetic-producer-key-32-characters-test';
  process.env.TRANSCRIPT_GRANT_SECRET = 'synthetic-api-only-grant-secret-32-characters';
  t.after(() => {
    for (const [key, value] of [
      ['TRANSCRIPT_PRODUCER_KEY', saved.key],
      ['TRANSCRIPT_GRANT_SECRET', saved.secret],
    ]) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  const client = createObjectStorageClient(parseEnvironment().objectStorage),
    bucket = `transcript-${randomUUID()}`;
  await client.send(new CreateBucketCommand({ Bucket: bucket }));
  t.after(async () => {
    const list = await client.send(new ListObjectsV2Command({ Bucket: bucket }));
    for (const o of list.Contents ?? [])
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: o.Key }));
    await client.send(new DeleteBucketCommand({ Bucket: bucket }));
    client.destroy();
  });
  const storage = { client, bucket };
  const grant = await verifyTranscriptGrant(
    (await issueTranscriptGrant(f.db, f.users[0], f.workspaceId, meetingId, sessionId)).token,
  );
  const clock = await f.owner.query('SELECT clock_timestamp() AS now');
  const end = new Date(clock.rows[0].now),
    start = new Date(end.getTime() - 1);
  // Ensure contribution starts after the explicit server-side consent decisions.
  const segment = {
    segmentKey: randomUUID(),
    revision: 1,
    speakerMembershipId: f.users[1].memberId,
    startedAt: start.toISOString(),
    endedAt: end.toISOString(),
    text: 'Budget नीति 🙂 approved costs',
    final: true,
  };
  const processSegment = (job, bytes) => {
    const r = spawnSync(
      'uv',
      [
        'run',
        '--directory',
        'services/ai-worker',
        '--locked',
        '--no-sync',
        'python',
        '-m',
        'app.knowledge_process',
      ],
      {
        cwd: new URL('../../../..', import.meta.url),
        env: { ...processEnv(), UV_CACHE_DIR: '/tmp/vaartiva-uv-cache' },
        input: JSON.stringify({
          versionId: job.version_id,
          sha256: job.sha256,
          contentType: job.content_type,
          content: bytes.toString('base64'),
          config: job.config,
          maxBytes: 8000,
          scannerHost: '127.0.0.1',
          scannerPort: Number(process.env.KNOWLEDGE_TEST_SCANNER_PORT),
          scanTimeout: 10,
        }),
        encoding: 'utf8',
        timeout: 30000,
      },
    );
    assert.equal(r.status, 0, r.stderr);
    const result = JSON.parse(r.stdout);
    assert.equal(result.error, undefined);
    return result.result;
  };
  return { ...f, meetingId, sessionId, storage, grant, segment, decision, process: processSegment };
}
function processEnv() {
  return globalThis.process.env;
}

test(
  'VRT-096–100: real finalized ingress → scanned knowledge → search → exact revised evidence → consent removal and verified cleanup',
  { timeout: 120000 },
  async (t) => {
    const f = await fixture(t);
    await assertRestrictedRuntime(f.db);
    const auth = {
      api: {
        getSession: async () => ({
          headers: new Headers(),
          response: {
            user: { id: f.users[0].userId, emailVerified: true },
            session: { id: f.users[0].sessionId },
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
        secret: 'synthetic-session-secret-32-characters',
        production: false,
        smtp: { host: '127.0.0.1', port: 1025, secure: false, from: 'test@example.test' },
      },
      storage: () => f.storage,
    });
    const token = (
      await issueTranscriptGrant(f.db, f.users[0], f.workspaceId, f.meetingId, f.sessionId)
    ).token;
    const post = () =>
      supertest(app)
        .post('/internal/transcripts/segments')
        .set('x-transcript-service-key', process.env.TRANSCRIPT_PRODUCER_KEY)
        .set('Authorization', `Bearer ${token}`)
        .send({ segments: [f.segment] });
    assert.equal(
      (
        await supertest(app)
          .post('/internal/transcripts/segments')
          .send({ segments: [f.segment] })
      ).status,
      403,
    );
    const accepted = await post();
    assert.equal(accepted.status, 202, JSON.stringify(accepted.body));
    const source = accepted.body.segments[0];
    const repeated = await post();
    assert.equal(repeated.status, 202, JSON.stringify(repeated.body));
    assert.equal(repeated.body.segments[0].versionId, source.versionId);
    await processOneKnowledgeIngestion(f.worker, f.storage, f.process);
    let results = await searchMeetingKnowledge(
      f.db,
      f.users[0],
      f.workspaceId,
      meetingSearchInput({ query: 'budget', semantic: false, resourceTypes: ['TRANSCRIPT'] }),
    );
    assert.equal(results.results.length, 1);
    let evidence = results.results[0].evidence;
    assert.equal(evidence.type, 'TRANSCRIPT_SEGMENT');
    assert.deepEqual(
      await resolveEvidence(f.db, f.users[0], f.workspaceId, {
        ...evidence,
        occurrenceId: randomUUID(),
      }),
      { available: false },
    );
    assert.equal(
      (await resolveEvidence(f.db, f.users[0], f.workspaceId, evidence)).text,
      f.segment.text,
    );
    assert.deepEqual(await resolveEvidence(f.db, f.users[2], f.workspaceId, evidence), {
      available: false,
    });
    assert.equal(
      (await listTranscriptSegments(f.db, f.users[1], f.workspaceId, f.meetingId, f.sessionId, 0))
        .segments.length,
      1,
    );
    const correction = { ...f.segment, revision: 2, text: 'Budget corrected 🙂 new revision' };
    await ingestFinalTranscripts(
      f.db,
      f.grant,
      finalizedTranscriptBatch({ segments: [correction] }),
      f.storage,
    );
    await processOneKnowledgeIngestion(f.worker, f.storage, f.process);
    assert.equal(
      (await resolveEvidence(f.db, f.users[0], f.workspaceId, evidence)).text,
      f.segment.text,
    );
    results = await searchMeetingKnowledge(
      f.db,
      f.users[1],
      f.workspaceId,
      meetingSearchInput({ query: 'corrected', semantic: false, resourceTypes: ['TRANSCRIPT'] }),
    );
    assert.equal(results.results[0].evidence.revision, 2);
    await f.decision(1, 'TRANSCRIPT_INDEXING', 'WITHDRAWN');
    assert.equal(
      (
        await searchMeetingKnowledge(
          f.db,
          f.users[0],
          f.workspaceId,
          meetingSearchInput({ query: 'budget', semantic: false, resourceTypes: ['TRANSCRIPT'] }),
        )
      ).results.length,
      0,
    );
    assert.deepEqual(await resolveEvidence(f.db, f.users[0], f.workspaceId, evidence), {
      available: false,
    });
    await assert.rejects(ingestFinalTranscripts(f.db, f.grant, [correction], f.storage), {
      status: 409,
    });
    await f.worker.query('SELECT vaartiva_transcript_reconcile(20)');
    const op = await deleteKnowledge(f.db, f.users[0], f.workspaceId, source.documentId);
    assert.equal(
      (await deletionStatus(f.db, f.users[0], f.workspaceId, op.operationId)).status,
      'PENDING',
    );
    // Capability grace is checked in a forward fixture (never rewrite version expiry).
    assert.equal(
      (await f.owner.query('SELECT count(*)::integer AS n FROM knowledge_chunks')).rows[0].n,
      0,
    );
    await f.decision(1, 'TRANSCRIPT_INDEXING');
    assert.deepEqual(await resolveEvidence(f.db, f.users[0], f.workspaceId, evidence), {
      available: false,
    });
  },
);

test(
  'race A: withdrawal during actual transcript processing cannot publish results; interim, retroactive and stale revisions fail closed',
  { timeout: 120000 },
  async (t) => {
    const f = await fixture(t);
    const source = (await ingestFinalTranscripts(f.db, f.grant, [f.segment], f.storage))
      .segments[0];
    await processOneKnowledgeIngestion(f.worker, f.storage, async (job, bytes) => {
      const result = f.process(job, bytes);
      await f.decision(1, 'LIVE_TRANSCRIPTION', 'WITHDRAWN');
      return result;
    });
    assert.equal(
      (
        await f.owner.query('SELECT active_version_id FROM knowledge_documents WHERE id=$1', [
          source.documentId,
        ])
      ).rows[0].active_version_id,
      null,
    );
    assert.equal(
      (await f.owner.query('SELECT count(*)::int AS n FROM knowledge_chunks')).rows[0].n,
      0,
    );
    assert.throws(() => finalizedTranscriptBatch({ segments: [{ ...f.segment, final: false }] }));
    const old = {
      ...f.segment,
      startedAt: new Date(Date.now() - 60000).toISOString(),
      endedAt: new Date(Date.now() - 50000).toISOString(),
    };
    await assert.rejects(ingestFinalTranscripts(f.db, f.grant, [old], f.storage), { status: 409 });
    const state = await transcriptIndexingStatus(f.db, f.users[0], f.workspaceId, f.meetingId);
    assert.equal(state.state, 'AWAITING_CONSENT');
  },
);

test(
  'transcript retention cleanup verifies real storage absence and completes the existing deletion operation',
  { timeout: 120000 },
  async (t) => {
    const f = await fixture(t);
    // A synthetic checkpoint from an earlier producer invocation represents an
    // immutable upload whose capability/grace period has already elapsed.
    const source = await seedKnowledge(f, {
      text: 'Expired transcript fixture',
      createdMinutesAgo: 30,
    });
    await f.owner.query(
      "UPDATE knowledge_scopes SET visibility='MEETING',meeting_id=$2 WHERE id=$1",
      [source.scopeId, f.meetingId],
    );
    await f.owner.query(
      "UPDATE meeting_media_sessions SET started_at=started_at-interval '1 hour' WHERE id=$1",
      [f.sessionId],
    );
    await f.owner
      .query(
        'INSERT INTO transcript_segments(workspace_id,meeting_id,session_id,segment_key,speaker_membership_id,document_id,latest_revision) VALUES($1,$2,$3,$4,$5,$6,1) RETURNING id',
        [
          f.workspaceId,
          f.meetingId,
          f.sessionId,
          randomUUID(),
          f.users[1].memberId,
          source.documentId,
        ],
      )
      .then(async (r) => {
        await f.owner.query(
          "INSERT INTO transcript_segment_revisions(segment_id,document_id,revision,version_id,policy_version,indexing_revision,started_at,ended_at,retain_until,request_digest,invalidated_at) VALUES($1,$2,1,$3,'APPROVED-TRANSCRIPT-TEST',$4,clock_timestamp()-interval '25 minutes',clock_timestamp()-interval '24 minutes',clock_timestamp()-interval '1 minute',$5,clock_timestamp())",
          [r.rows[0].id, source.documentId, source.versionId, f.grant.revision, source.hash],
        );
      });
    const { PutObjectCommand, HeadObjectCommand } = await import('@aws-sdk/client-s3');
    await f.storage.client.send(
      new PutObjectCommand({
        Bucket: f.storage.bucket,
        Key: `knowledge/verified/${source.versionId}`,
        Body: source.text,
      }),
    );
    assert.equal(
      (await f.worker.query('SELECT vaartiva_transcript_reconcile(20) AS n')).rows[0].n,
      1,
    );
    const op = await deleteKnowledge(f.db, f.users[0], f.workspaceId, source.documentId);
    await processOneKnowledgeCleanup(f.worker, f.storage);
    await f.worker.query('SELECT vaartiva_reconcile_knowledge_deletions(20)');
    assert.equal(
      (await deletionStatus(f.db, f.users[0], f.workspaceId, op.operationId)).status,
      'COMPLETED',
    );
    await assert.rejects(
      f.storage.client.send(
        new HeadObjectCommand({
          Bucket: f.storage.bucket,
          Key: `knowledge/verified/${source.versionId}`,
        }),
      ),
    );
  },
);

test(
  'disable before claim skips processing; source deletion during processing fences finalization',
  { timeout: 120000 },
  async (t) => {
    const f = await fixture(t);
    await ingestFinalTranscripts(f.db, f.grant, [f.segment], f.storage);
    const status = await transcriptIndexingStatus(f.db, f.users[0], f.workspaceId, f.meetingId);
    await setTranscriptIndexing(
      f.db,
      f.users[0],
      f.workspaceId,
      f.meetingId,
      f.sessionId,
      status.revision,
      false,
    );
    let called = false;
    await processOneKnowledgeIngestion(f.worker, f.storage, async () => {
      called = true;
      throw Error('Must not process revoked source');
    });
    assert.equal(called, false);
    const disabled = await transcriptIndexingStatus(f.db, f.users[0], f.workspaceId, f.meetingId);
    await setTranscriptIndexing(
      f.db,
      f.users[0],
      f.workspaceId,
      f.meetingId,
      f.sessionId,
      disabled.revision,
      true,
    );
    const grant = await verifyTranscriptGrant(
      (await issueTranscriptGrant(f.db, f.users[0], f.workspaceId, f.meetingId, f.sessionId)).token,
    );
    const clock = (await f.owner.query('SELECT clock_timestamp() AS now')).rows[0].now;
    const segment = {
      ...f.segment,
      segmentKey: randomUUID(),
      startedAt: new Date(clock.getTime() - 1).toISOString(),
      endedAt: clock.toISOString(),
    };
    const source = (await ingestFinalTranscripts(f.db, grant, [segment], f.storage)).segments[0];
    await processOneKnowledgeIngestion(f.worker, f.storage, async (job, bytes) => {
      const result = f.process(job, bytes);
      await deleteKnowledge(f.db, f.users[0], f.workspaceId, source.documentId);
      return result;
    });
    assert.equal(
      (
        await f.owner.query('SELECT active_version_id FROM knowledge_documents WHERE id=$1', [
          source.documentId,
        ])
      ).rows[0].active_version_id,
      null,
    );
    assert.equal(
      (await f.owner.query('SELECT count(*)::int AS n FROM knowledge_chunks')).rows[0].n,
      0,
    );
  },
);

test(
  'new contributor, wrong occurrence/session, revoked principal and policy disablement cannot widen transcript ingress',
  { timeout: 120000 },
  async (t) => {
    const f = await fixture(t);
    await assert.rejects(
      issueTranscriptGrant(f.db, f.users[1], f.workspaceId, f.meetingId, f.sessionId),
      { status: 404 },
    );
    await assert.rejects(
      ingestFinalTranscripts(f.db, { ...f.grant, sessionId: randomUUID() }, [f.segment], f.storage),
      { status: 404 },
    );
    await f.owner.query(
      "INSERT INTO workspace_members(workspace_id,user_id,role) VALUES($1,$2,'MEMBER')",
      [f.workspaceId, f.users[2].userId],
    );
    const member = (
      await f.owner.query('SELECT id FROM workspace_members WHERE workspace_id=$1 AND user_id=$2', [
        f.workspaceId,
        f.users[2].userId,
      ])
    ).rows[0].id;
    await f.owner.query(
      "INSERT INTO meeting_participants(workspace_id,meeting_id,workspace_member_id,role) VALUES($1,$2,$3,'PARTICIPANT')",
      [f.workspaceId, f.meetingId, member],
    );
    await assert.rejects(ingestFinalTranscripts(f.db, f.grant, [f.segment], f.storage), {
      status: 409,
    });
    assert.equal(
      (await transcriptIndexingStatus(f.db, f.users[0], f.workspaceId, f.meetingId)).state,
      'AWAITING_CONSENT',
    );
    for (const purpose of ['LIVE_TRANSCRIPTION', 'TRANSCRIPT_INDEXING'])
      await f.decision(2, purpose);
    const grant = await verifyTranscriptGrant(
      (await issueTranscriptGrant(f.db, f.users[0], f.workspaceId, f.meetingId, f.sessionId)).token,
    );
    await assert.rejects(ingestFinalTranscripts(f.db, grant, [f.segment], f.storage), {
      status: 409,
    });
    await f.owner.query(
      'UPDATE knowledge_governance_policies SET transcript_indexing_allowed=false WHERE workspace_id=$1',
      [f.workspaceId],
    );
    await assert.rejects(
      issueTranscriptGrant(f.db, f.users[0], f.workspaceId, f.meetingId, f.sessionId),
      { status: 409 },
    );
  },
);

test(
  'historical Yjs search projections are decoded once, hash checked and immutable',
  { timeout: 120000 },
  async (t) => {
    const f = await fixture(t),
      Y = await import('yjs');
    const { createHash } = await import('node:crypto');
    const { processOneHistoricalNotesProjection } = await import(
      '../../dist/modules/knowledge/meeting-search.js'
    );
    const ydoc = new Y.Doc();
    ydoc.getText('notes').insert(0, 'Historical budget notes 🙂');
    const snapshot = Y.encodeStateAsUpdate(ydoc);
    ydoc.destroy();
    const hash = createHash('sha256').update(snapshot).digest('hex');
    const doc = (
      await f.owner.query(
        "INSERT INTO collaborative_documents(workspace_id,meeting_id,document_type) VALUES($1,$2,'MEETING_NOTES') RETURNING id",
        [f.workspaceId, f.meetingId],
      )
    ).rows[0].id;
    const v = (
      await f.owner.query(
        "INSERT INTO document_versions(document_id,number,generation,revision,reason,snapshot,digest) VALUES($1,1,1,1,'MANUAL',$2,$3) RETURNING id",
        [doc, snapshot, hash],
      )
    ).rows[0].id;
    assert.equal(await processOneHistoricalNotesProjection(f.worker), 'processed');
    assert.equal(await processOneHistoricalNotesProjection(f.worker), 'idle');
    const result = await searchMeetingKnowledge(
      f.db,
      f.users[0],
      f.workspaceId,
      meetingSearchInput({
        query: 'historical',
        semantic: false,
        resourceTypes: ['NOTE_REVISION'],
      }),
    );
    assert.equal(result.results.length, 1);
    assert.equal(
      (await resolveEvidence(f.db, f.users[0], f.workspaceId, result.results[0].evidence)).text,
      'Historical budget notes 🙂',
    );
    assert.equal(
      (
        await f.worker.query('SELECT vaartiva_finish_note_projection($1,$2,$3) AS done', [
          v,
          hash,
          'tampered',
        ])
      ).rows[0].done,
      false,
    );
    // An unreadable historical checkpoint must not prevent transcript retention.
    const malformed = Buffer.from([255]);
    await f.owner.query(
      "INSERT INTO document_versions(document_id,number,generation,revision,reason,snapshot,digest) VALUES($1,2,1,2,'MANUAL',$2,$3)",
      [doc, malformed, createHash('sha256').update(malformed).digest('hex')],
    );
    const source = (await ingestFinalTranscripts(f.db, f.grant, [f.segment], f.storage))
      .segments[0];
    await f.decision(1, 'TRANSCRIPT_INDEXING', 'WITHDRAWN');
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([key]) => !key.startsWith('OBJECT_STORAGE_')),
    );
    const command = spawnSync(
      'node',
      ['--import', 'tsx', 'scripts/process-knowledge.ts', '--batch=1'],
      {
        cwd: new URL('../..', import.meta.url),
        env: {
          ...env,
          PRIVACY_DATABASE_URL: f.worker.options.connectionString,
          EMBEDDING_ENABLED: 'false',
        },
        encoding: 'utf8',
        timeout: 30000,
      },
    );
    assert.equal(command.status, 0, command.stderr);
    assert.match(command.stderr, /notes.projection.failed/);
    assert.notEqual(
      (
        await f.owner.query('SELECT deleted_at FROM knowledge_documents WHERE id=$1', [
          source.documentId,
        ])
      ).rows[0].deleted_at,
      null,
    );
  },
);

test(
  'admitted guests block finalized ingestion and queued work',
  { timeout: 120000 },
  async (t) => {
    const f = await fixture(t);
    await ingestFinalTranscripts(f.db, f.grant, [f.segment], f.storage);
    const c = await f.owner.connect(),
      invitation = randomUUID(),
      guest = randomUUID();
    try {
      await c.query('BEGIN');
      await c.query(
        "INSERT INTO guest_invitations(id,workspace_id,meeting_id,issued_by_membership_id,token_hash,expires_at) VALUES($1,$2,$3,$4,$5,clock_timestamp()+interval '1 hour')",
        [invitation, f.workspaceId, f.meetingId, f.users[0].memberId, 'a'.repeat(64)],
      );
      await c.query(
        "INSERT INTO guest_identities(id,workspace_id,meeting_id,invitation_id,display_name,status,expires_at,admitted_at,admitted_by_membership_id) VALUES($1,$2,$3,$4,'Synthetic guest','ADMITTED',clock_timestamp()+interval '1 hour',clock_timestamp(),$5)",
        [guest, f.workspaceId, f.meetingId, invitation, f.users[0].memberId],
      );
      await c.query(
        "INSERT INTO meeting_participants(workspace_id,meeting_id,guest_identity_id,role) VALUES($1,$2,$3,'PARTICIPANT')",
        [f.workspaceId, f.meetingId, guest],
      );
      await c.query('COMMIT');
    } catch (e) {
      await c.query('ROLLBACK');
      throw e;
    } finally {
      c.release();
    }
    await assert.rejects(ingestFinalTranscripts(f.db, f.grant, [f.segment], f.storage), {
      status: 409,
    });
    let called = false;
    await processOneKnowledgeIngestion(f.worker, f.storage, async () => {
      called = true;
      throw Error('Guest consent cannot be inferred');
    });
    assert.equal(called, false);
    assert.equal(
      (await listTranscriptSegments(f.db, f.users[0], f.workspaceId, f.meetingId, f.sessionId, 0))
        .segments.length,
      0,
    );
  },
);

test(
  'changed policy immediately hides transcript history and later reconsent never resurrects it',
  { timeout: 120000 },
  async (t) => {
    const f = await fixture(t);
    await ingestFinalTranscripts(f.db, f.grant, [f.segment], f.storage);
    await processOneKnowledgeIngestion(f.worker, f.storage, f.process);
    const result = await searchMeetingKnowledge(
      f.db,
      f.users[0],
      f.workspaceId,
      meetingSearchInput({ query: 'budget', semantic: false, resourceTypes: ['TRANSCRIPT'] }),
    );
    const evidence = result.results[0].evidence;
    await f.owner.query(
      "UPDATE knowledge_governance_policies SET version='APPROVED-TRANSCRIPT-TEST-2' WHERE workspace_id=$1",
      [f.workspaceId],
    );
    for (const i of [0, 1])
      for (const purpose of ['LIVE_TRANSCRIPTION', 'TRANSCRIPT_INDEXING'])
        await recordTranscriptConsent(f.db, f.users[i], f.workspaceId, f.meetingId, {
          sessionId: f.sessionId,
          purpose,
          decision: 'GRANTED',
          policyVersion: 'APPROVED-TRANSCRIPT-TEST-2',
          requestId: randomUUID(),
        });
    assert.deepEqual(await resolveEvidence(f.db, f.users[0], f.workspaceId, evidence), {
      available: false,
    });
    assert.equal(
      (
        await f.owner.query(
          'SELECT count(*)::int AS n FROM transcript_segment_revisions WHERE invalidated_at IS NOT NULL',
        )
      ).rows[0].n,
      1,
    );
  },
);

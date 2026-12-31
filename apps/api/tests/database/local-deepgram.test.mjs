import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  configureLocalDeepgram,
  localDeepgramCommand,
  localDeepgramTarget,
} from '../../scripts/configure-local-deepgram.mjs';
import { withAuthorizationContext } from '../../dist/database/authorization-context.js';
import {
  saveWorkspaceAiSettings,
  workspaceAiSettings,
} from '../../dist/modules/workspace/workspace-ai.service.js';
import { discoveryFixture } from './discovery-fixture.mjs';

const workspaceId = randomUUID();
const meetingId = randomUUID();
const approval = [
  'approve',
  '--workspace',
  workspaceId,
  '--meeting',
  meetingId,
  '--approval-reference',
  'LOCAL-REVIEW-123',
  '--notice',
  'Reviewed notice for two registered synthetic test participants.',
];

test('Deepgram operator command is local-only and uses the deployment identity', () => {
  const env = {
    NODE_ENV: 'development',
    MIGRATION_DATABASE_URL: 'postgresql://vaartiva_local:synthetic@127.0.0.1:5433/vaartiva',
  };
  assert.equal(localDeepgramTarget(env).pathname, '/vaartiva');
  for (const NODE_ENV of ['production', 'test', undefined])
    assert.throws(() => localDeepgramTarget({ ...env, NODE_ENV }), /local Compose/);
  for (const MIGRATION_DATABASE_URL of [
    env.MIGRATION_DATABASE_URL.replace('vaartiva_local', 'vaartiva_app_local'),
    env.MIGRATION_DATABASE_URL.replace('127.0.0.1', 'example.test'),
    env.MIGRATION_DATABASE_URL.replace(':5433', ':5432'),
    env.MIGRATION_DATABASE_URL + '_test',
    env.MIGRATION_DATABASE_URL + '?options=-c%20role%3Dadmin',
  ])
    assert.throws(() => localDeepgramTarget({ ...env, MIGRATION_DATABASE_URL }), /local Compose/);
});

test('Deepgram options require exact scope, reviewed notice and bounded retention', () => {
  const preview = localDeepgramCommand(approval);
  assert.equal(preview.apply, false);
  assert.equal(preview.retentionSeconds, 900);
  assert.equal(localDeepgramCommand([...approval, '--apply']).apply, true);
  const replace = (option, value) =>
    approval.map((argument, i) => (approval[i - 1] === option ? value : argument));
  assert.throws(() => localDeepgramCommand(replace('--workspace', 'all')), /workspace UUID/i);
  assert.throws(() => localDeepgramCommand(replace('--meeting', 'all')), /meeting UUID/i);
  assert.throws(() => localDeepgramCommand(replace('--approval-reference', '  ')), /reference/);
  assert.throws(() => localDeepgramCommand(replace('--notice', '  ')), /notice/);
  assert.throws(() => localDeepgramCommand(replace('--notice', 'illegal\0'.repeat(10))), /notice/);
  assert.throws(() => localDeepgramCommand(approval.slice(0, -2)), /notice/);
  for (const seconds of ['0', '901', '1.5', '090'])
    assert.throws(
      () => localDeepgramCommand([...approval, '--retention-seconds', seconds]),
      /1–900/,
    );
  assert.throws(() => localDeepgramCommand([...approval, '--provider', 'other']), /documented/);
  assert.throws(() => localDeepgramCommand([...approval, '--workspace', randomUUID()]), /once/);
  assert.throws(() => localDeepgramCommand(['revoke', ...approval.slice(1)]), /Revocation/);
});

async function syntheticMeeting(f, roster = f.users.slice(0, 2)) {
  const mid = randomUUID(),
    sid = randomUUID(),
    participants = [];
  await f.owner.query(
    `INSERT INTO meetings(id,workspace_id,created_by_membership_id,title,status,started_at)
     VALUES($1,$2,$3,'Synthetic local speech','IN_PROGRESS',clock_timestamp())`,
    [mid, f.workspaceId, roster[0].memberId],
  );
  for (const [i, user] of roster.entries()) {
    const id = randomUUID();
    await f.owner.query(
      'INSERT INTO meeting_participants(id,workspace_id,meeting_id,workspace_member_id,role) VALUES($1,$2,$3,$4,$5)',
      [id, f.workspaceId, mid, user.memberId, i === 0 ? 'HOST' : 'PARTICIPANT'],
    );
    participants.push(id);
  }
  await f.owner.query(
    'INSERT INTO meeting_media_sessions(id,workspace_id,meeting_id,room_name) VALUES($1,$2,$3,$4)',
    [sid, f.workspaceId, mid, `synthetic-${sid}`],
  );
  return { mid, sid, participants };
}

async function withOperator(f, command) {
  const client = await f.owner.connect();
  try {
    return await configureLocalDeepgram(client, command);
  } finally {
    client.release();
  }
}

function grantCommand(f, meeting, apply = true) {
  return localDeepgramCommand([
    'approve',
    '--workspace',
    f.workspaceId,
    '--meeting',
    meeting.mid,
    ...approval.slice(5),
    ...(apply ? ['--apply'] : []),
  ]);
}

async function workerCapability(t) {
  const dir = await mkdtemp(join(tmpdir(), 'vaartiva-local-deepgram-'));
  const keyFile = join(dir, 'private.pem');
  const { privateKey } = generateKeyPairSync('ed25519');
  await writeFile(keyFile, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  const settings = {
    NODE_ENV: 'development',
    AI_WORKER_INTERNAL_URL: 'http://worker.test',
    SERVICE_AUTH_KEY_ID: 'local-deepgram-test',
    SERVICE_AUTH_PRIVATE_KEY_FILE: keyFile,
    TRANSCRIPT_PRODUCER_KEY: 'synthetic-producer-credential-at-least-32-bytes',
    TRANSCRIPT_GRANT_SECRET: 'synthetic-grant-credential-at-least-32-bytes',
  };
  const previous = Object.fromEntries(Object.keys(settings).map((key) => [key, process.env[key]]));
  Object.assign(process.env, settings);
  t.after(async () => {
    for (const [key, value] of Object.entries(previous))
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    await rm(dir, { recursive: true, force: true });
  });
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (url === 'http://worker.test/internal/assistant/capabilities')
      return new Response(null, { status: 503 });
    assert.equal(url, 'http://worker.test/internal/transcription/capabilities');
    return Response.json({
      available: true,
      providerId: 'deepgram',
      configured: true,
      runtimeEnabled: true,
      regionalValidation: true,
      modelImprovementOptOut: true,
    });
  });
}

test(
  'deployment preview and approval are scoped, atomic and audited',
  { timeout: 120000 },
  async (t) => {
    const f = await discoveryFixture(t);
    const meeting = await syntheticMeeting(f);
    const command = grantCommand(f, meeting);
    const readPolicy = async () =>
      (
        await f.owner.query('SELECT * FROM knowledge_governance_policies WHERE workspace_id=$1', [
          f.workspaceId,
        ])
      ).rows[0];
    await assert.rejects(withOperator(f, { ...command, workspaceId: randomUUID() }), /workspace/);
    await assert.rejects(withOperator(f, { ...command, meetingId: randomUUID() }), /meeting/);
    const incomplete = await syntheticMeeting(f, [f.users[0]]);
    await assert.rejects(withOperator(f, { ...command, meetingId: incomplete.mid }), /exactly two/);
    assert.equal((await withOperator(f, { ...command, apply: false })).result, 'would-approve');
    assert.equal(await readPolicy(), undefined);
    await f.owner.query(`ALTER TABLE security_events ADD CONSTRAINT test_rollback
    CHECK (event_type<>'workspace.transcription.approved')`);
    await assert.rejects(withOperator(f, command), { code: '23514' });
    assert.equal(await readPolicy(), undefined);
    await f.owner.query('ALTER TABLE security_events DROP CONSTRAINT test_rollback');
    const approved = await withOperator(f, command);
    assert.equal(approved.result, 'approved');
    assert.match(approved.version, /^APPROVED-local-deepgram-/);
    assert.equal((await withOperator(f, command)).version, approved.version);
    const policy = await readPolicy();
    assert.equal(policy.transcription_provider_id, 'deepgram');
    assert.equal(policy.transcription_max_age_seconds, 900);
    assert.equal(policy.approval_scope.liveTranscriptionAllowed, true);
    for (const field of [
      'live_transcription_allowed',
      'selective_transcription_allowed',
      'transcript_indexing_allowed',
      'transcript_ai_context_allowed',
      'public_ai_voice_allowed',
    ])
      assert.equal(policy[field], false);
    assert.equal(
      (await f.owner.query('SELECT count(*) FROM meeting_processing_consents')).rows[0].count,
      '0',
    );
    assert.equal(
      (
        await f.owner.query(
          'SELECT count(*) FROM meeting_media_sessions WHERE transcription_requested',
        )
      ).rows[0].count,
      '0',
    );
    assert.deepEqual(
      (
        await f.owner.query(
          'SELECT actor_type,target_type,target_id,request_id FROM security_events WHERE event_type=$1',
          ['workspace.transcription.approved'],
        )
      ).rows,
      [
        {
          actor_type: 'SYSTEM',
          target_type: 'WORKSPACE',
          target_id: f.workspaceId,
          request_id: approved.requestId,
        },
      ],
    );
    await assert.rejects(
      withOperator(f, { ...command, approvalReference: 'LOCAL-CONFLICT-1' }),
      /different Deepgram approval/,
    );
    assert.equal((await readPolicy()).version, approved.version);
  },
);

test(
  'owner activation preserves separate consent and the reviewed roster through closeout',
  { timeout: 120000 },
  async (t) => {
    const f = await discoveryFixture(t);
    await workerCapability(t);
    const meeting = await syntheticMeeting(f),
      other = await syntheticMeeting(f);
    const command = grantCommand(f, meeting);
    await f.owner.query(
      `INSERT INTO knowledge_governance_policies(workspace_id,version,approval_reference,notice,
      personal_memory_allowed,memory_max_age_seconds,transcript_indexing_allowed,transcript_max_age_seconds)
     VALUES($1,'APPROVED-existing','EXISTING-7','Existing, independent disclosure.',true,1800,true,1800)`,
      [f.workspaceId],
    );
    await assert.rejects(withOperator(f, command), /conflicts/);
    const old = (await f.owner.query('SELECT version FROM knowledge_governance_policies')).rows[0]
      .version;
    assert.equal(old, 'APPROVED-existing');
    await f.owner.query(
      `UPDATE knowledge_governance_policies SET version='APPROVED-existing-2',
     transcript_indexing_allowed=false,approval_scope=approval_scope-'transcriptIndexingAllowed'
     WHERE workspace_id=$1`,
      [f.workspaceId],
    );
    const provisioned = await withOperator(f, command);
    const pre = await workspaceAiSettings(f.db, f.users[0], f.workspaceId);
    assert.equal(pre.preferences.personalMemoryAllowed, true);
    assert.equal(pre.approvedScope.memoryMaxAgeSeconds, 1800);
    assert.ok(pre.notice.includes('Existing, independent disclosure.'));
    assert.ok(pre.notice.includes(command.notice));
    const policyBefore = (
      await f.owner.query('SELECT approval_reference, notice FROM knowledge_governance_policies')
    ).rows[0];
    assert.deepEqual(policyBefore, {
      approval_reference: 'EXISTING-7',
      notice: 'Existing, independent disclosure.',
    });
    const patch = {
      expectedRevision: pre.revision,
      confirmed: true,
      changes: { liveTranscriptionAllowed: true },
    };
    await assert.rejects(saveWorkspaceAiSettings(f.db, f.users[1], f.workspaceId, patch), {
      status: 403,
    });
    process.env.NODE_ENV = 'production';
    await assert.rejects(saveWorkspaceAiSettings(f.db, f.users[0], f.workspaceId, patch), {
      status: 409,
      code: 'AI_CAPABILITY_UNAVAILABLE',
    });
    process.env.NODE_ENV = 'development';
    await assert.rejects(
      saveWorkspaceAiSettings(f.db, f.users[0], f.workspaceId, {
        ...patch,
        changes: { liveTranscriptionAllowed: true, transcriptionMaxAgeSeconds: 901 },
      }),
      /exceed the approved scope or retention limits/,
    );
    const enabled = await saveWorkspaceAiSettings(f.db, f.users[0], f.workspaceId, patch);
    assert.equal(enabled.preferences.liveTranscriptionAllowed, true);
    assert.notEqual(enabled.version, provisioned.version);
    assert.equal((await withOperator(f, command)).result, 'already-approved');

    const as = (i, fn, mid = meeting.mid) =>
      withAuthorizationContext(
        f.db,
        { principal: f.users[i], kind: 'registered', workspaceId: f.workspaceId, meetingId: mid },
        fn,
      );
    const status = (mid) =>
      as(
        0,
        async (tx) =>
          (await tx.$queryRaw`SELECT vaartiva_transcription_status(${mid}::uuid) AS status`)[0]
            .status,
        mid,
      );
    assert.equal((await status(meeting.mid)).policy.notice, command.notice);
    assert.equal((await status(other.mid)).policy.allowed, false);
    await assert.rejects(
      as(
        0,
        (tx) => tx.$queryRaw`SELECT vaartiva_set_transcription(${other.sid}::uuid,0,true)`,
        other.mid,
      ),
      /outside the local Deepgram approval/,
    );
    await assert.rejects(
      as(0, (tx) => tx.$queryRaw`SELECT vaartiva_audio_track_base_gate(${randomUUID()}::uuid)`),
      /permission denied/,
    );
    const decide = (i, decision, version = enabled.version, expected = 0n) =>
      as(
        i,
        (tx) =>
          tx.$queryRaw`SELECT vaartiva_decide_processing_consent(${meeting.sid}::uuid,'LIVE_TRANSCRIPTION',${decision},${version},${randomUUID()}::uuid,${expected}::bigint)`,
      );
    await assert.rejects(decide(0, 'GRANTED', provisioned.version));
    await as(
      0,
      (tx) => tx.$queryRaw`SELECT vaartiva_set_transcription(${meeting.sid}::uuid,0,true)`,
    );
    await decide(0, 'GRANTED');
    const connectionId = randomUUID(),
      identity = `r_${meeting.participants[0]}`;
    await f.owner.query(
      `INSERT INTO meeting_connections(session_id,identity,workspace_id,meeting_id,active_connection_id,lease_until)
     VALUES($1,$2,$3,$4,$5,clock_timestamp()+interval '60 seconds')`,
      [meeting.sid, identity, f.workspaceId, meeting.mid, connectionId],
    );
    const publication = JSON.stringify([
      {
        identity,
        participantSid: 'PA_synthetic',
        trackSid: 'TR_synthetic',
        kind: 'AUDIO',
        source: 'MICROPHONE',
        muted: false,
        connectionId,
        connectionRevision: '1',
      },
    ]);
    const gate = () =>
      as(0, async (tx) => {
        const [{ s }] =
          await tx.$queryRaw`SELECT vaartiva_begin_audio_snapshot(${meeting.sid}::uuid) AS s`;
        const [{ tracks }] =
          await tx.$queryRaw`SELECT vaartiva_commit_audio_snapshot(${meeting.sid}::uuid,${BigInt(s.observation)},${publication}::jsonb) AS tracks`;
        return (
          await tx.$queryRaw`SELECT vaartiva_audio_track_gate(${tracks[0].id}::uuid) AS gate`
        )[0].gate;
      });
    assert.equal((await gate()).eligible, false);
    await decide(1, 'GRANTED');
    const track = await gate();
    assert.equal(track.eligible, true);
    const [{ lease }] = await as(
      0,
      (tx) =>
        tx.$queryRaw`SELECT vaartiva_claim_transcription(${track.trackId}::uuid,${randomUUID()}::uuid,${randomUUID()}::uuid,1) AS lease`,
    );
    const [{ sequence }] = (
      await f.owner.query(
        "SELECT sequence FROM meeting_processing_consents WHERE session_id=$1 AND user_id=$2 AND purpose='LIVE_TRANSCRIPTION'",
        [meeting.sid, f.users[1].userId],
      )
    ).rows;
    await decide(1, 'WITHDRAWN', enabled.version, BigInt(sequence));
    assert.equal((await gate()).eligible, false);
    await assert.rejects(
      as(
        0,
        (tx) =>
          tx.$queryRaw`SELECT vaartiva_renew_transcription(${lease.streamId}::uuid,${lease.leaseToken}::uuid,NULL,NULL,true,1)`,
      ),
    );
    const revocation = {
      action: 'revoke',
      workspaceId: f.workspaceId,
      approvalReference: command.approvalReference,
      apply: true,
    };
    assert.equal((await withOperator(f, { ...revocation, apply: false })).result, 'would-revoke');
    const revoked = await withOperator(f, revocation);
    assert.equal(revoked.result, 'revoked');
    assert.equal((await withOperator(f, revocation)).version, revoked.version);
    assert.equal((await status(meeting.mid)).requested, false);
    await assert.rejects(withOperator(f, command), /closed approval reference/);
    const closed = await workspaceAiSettings(f.db, f.users[0], f.workspaceId);
    assert.equal(closed.approvedScope.liveTranscriptionAllowed, false);
    assert.equal(closed.preferences.personalMemoryAllowed, true);
    await assert.rejects(
      saveWorkspaceAiSettings(f.db, f.users[0], f.workspaceId, {
        ...patch,
        expectedRevision: closed.revision,
      }),
      { status: 409, code: 'AI_CAPABILITY_UNAVAILABLE' },
    );
    assert.equal(
      (
        await f.owner.query(
          "SELECT count(*) FROM security_events WHERE event_type='workspace.transcription.revoked'",
        )
      ).rows[0].count,
      '1',
    );
    assert.equal(
      (await f.owner.query('SELECT count(*) FROM meeting_processing_consents')).rows[0].count,
      '3',
    );
    const newReference = 'LOCAL-REVIEW-124';
    assert.equal(
      (await withOperator(f, { ...command, approvalReference: newReference })).result,
      'approved',
    );
    await withOperator(f, { ...revocation, approvalReference: newReference });
    await assert.rejects(withOperator(f, command), /approval reference was already used/);
  },
);

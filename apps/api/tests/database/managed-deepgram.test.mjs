import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { configureManagedDeepgram } from '../../scripts/configure-managed-deepgram.mjs';
import { withAuthorizationContext } from '../../dist/database/authorization-context.js';
import { addTranscriptionAdmission, attributedFixture } from './transcription-fixture.mjs';

async function operator(f, action, options) {
  const client = await f.owner.connect();
  try {
    return await configureManagedDeepgram(client, {
      action,
      mode: 'synthetic',
      reference: `TEST-${randomUUID()}`,
      apply: true,
      ...options,
    });
  } finally {
    client.release();
  }
}

async function scheduledRoom(f, repeating, version) {
  const workspaceId = f.otherWorkspaceId;
  const principal = f.users[2];
  const meetingId = randomUUID();
  const schedule = randomUUID();
  const occurrence = randomUUID();
  const session = randomUUID();
  const identity = `r_${randomUUID()}`;
  const connectionId = randomUUID();
  await f.owner.query(
    `INSERT INTO meetings(id,workspace_id,created_by_membership_id,title,status,started_at,scheduled_at)
      VALUES($1,$2,$3,'Synthetic scheduled scope','IN_PROGRESS',clock_timestamp(),clock_timestamp())`,
    [meetingId, workspaceId, principal.memberId],
  );
  await f.owner.query(
    `INSERT INTO meeting_schedules(id,workspace_id,meeting_id,local_date,local_time,timezone,duration_minutes,recurrence)
      VALUES($1,$2,$3,'2026-12-29','10:00','UTC',30,$4)`,
    [schedule, workspaceId, meetingId, repeating ? { frequency: 'DAILY', interval: 1 } : null],
  );
  await f.owner.query(
    `INSERT INTO meeting_occurrences(id,workspace_id,meeting_id,schedule_id,recurrence_key,starts_at,ends_at)
      VALUES($1,$2,$3,$4,'2026-12-29T10:00',clock_timestamp(),clock_timestamp()+interval '30 minutes')`,
    [occurrence, workspaceId, meetingId, schedule],
  );
  await f.owner.query(
    "INSERT INTO meeting_participants(id,workspace_id,meeting_id,workspace_member_id,role) VALUES($1,$2,$3,$4,'HOST')",
    [identity.slice(2), workspaceId, meetingId, principal.memberId],
  );
  await f.owner.query(
    'INSERT INTO meeting_media_sessions(id,workspace_id,meeting_id,occurrence_id,room_name) VALUES($1,$2,$3,$4,$5)',
    [session, workspaceId, meetingId, occurrence, `synthetic-${session}`],
  );
  const asHost = (fn) =>
    withAuthorizationContext(f.db, { kind: 'registered', principal, workspaceId, meetingId }, fn);
  const publish = [
    {
      identity,
      connectionId,
      connectionRevision: '1',
      source: 'MICROPHONE',
      kind: 'AUDIO',
      muted: false,
      participantSid: 'PA_scheduled',
      trackSid: 'TR_scheduled',
    },
  ];
  const claim = () =>
    asHost(async (tx) => {
      const [snapshot] =
        await tx.$queryRaw`SELECT vaartiva_begin_audio_snapshot(${session}::uuid) AS s`;
      const [observed] = await tx.$queryRaw`SELECT vaartiva_commit_audio_snapshot(
      ${session}::uuid,${BigInt(snapshot.s.observation)},${JSON.stringify(publish)}::jsonb) AS tracks`;
      const track = observed.tracks[0].id;
      const [lease] = await tx.$queryRaw`SELECT vaartiva_claim_transcription(
      ${track}::uuid,${randomUUID()}::uuid,${randomUUID()}::uuid,1) AS result`;
      return lease.result;
    });
  await asHost(async (tx) => {
    await tx.$queryRaw`SELECT result FROM vaartiva_claim_meeting_connection(${meetingId}::uuid,${connectionId}::uuid)`;
    await tx.$queryRaw`SELECT vaartiva_set_transcription(${session}::uuid,0,true)`;
    await tx.$queryRaw`SELECT vaartiva_decide_processing_consent(
      ${session}::uuid,'LIVE_TRANSCRIPTION','GRANTED',${version},${randomUUID()}::uuid,0::bigint)`;
  });
  return { occurrence, claim };
}

test(
  'managed approval, room consent, quota and caption persistence remain independently scoped',
  { timeout: 120000 },
  async (t) => {
    const f = await attributedFixture(t);
    const config = {
      expiresAt: new Date(Date.now() + 3600000).toISOString().replace(/\.\d{3}Z$/, 'Z'),
      retentionSeconds: 3600,
      reservationSeconds: 60,
      rateMicroUsd: 125,
      dailyMicroUsd: 500,
      workspaceDailyMicroUsd: 500,
      maxMeetings: 4,
      maxStreams: 8,
      maxWorkspaceStreams: 6,
      maxMeetingStreams: 4,
      maxMeetingAudioSeconds: 120,
      syntheticAudioSeconds: 180,
    };
    const grantConfig = {
      notice: 'Reviewed synthetic dialogue for the database and media test.',
      retentionSeconds: 600,
      allowSavedTranscripts: true,
    };
    const query = (i, fn) => f.as(i, fn);
    const column = async (sql, args) => Object.values((await f.owner.query(sql, args)).rows[0])[0];
    assert.equal((await operator(f, 'deploy', { config, apply: false })).deploymentId, null);
    await assert.rejects(
      operator(f, 'deploy', {
        apply: false,
        config: {
          ...config,
          rateMicroUsd: 350_000,
          dailyMicroUsd: 1_000_000,
          workspaceDailyMicroUsd: 1_000_000,
        },
      }),
      /whole deployment/,
    );
    assert.equal(await column('SELECT count(*) FROM transcription_deployments'), '0');
    const { deploymentId } = await operator(f, 'deploy', { config });
    await assert.rejects(
      operator(f, 'grant', { deploymentId, workspaceId: f.workspaceId, config: grantConfig }),
      /conflicts/,
    );
    await f.owner.query(
      `UPDATE knowledge_governance_policies SET live_transcription_allowed=false, transcript_indexing_allowed=false,
      approval_scope='{"transcriptIndexingAllowed":false}'::jsonb WHERE workspace_id=$1`,
      [f.workspaceId],
    );
    await f.owner.query('DELETE FROM meeting_participants WHERE id=$1', [f.participants[1]]);
    const grant = (workspaceId, apply = true) =>
      operator(f, 'grant', { deploymentId, workspaceId, config: grantConfig, apply });
    assert.equal((await grant(f.workspaceId, false)).policyVersion, null);
    assert.equal(
      await column(
        "SELECT approval_scope ? 'managedDeepgram' FROM knowledge_governance_policies WHERE workspace_id=$1",
        [f.workspaceId],
      ),
      false,
    );
    await assert.rejects(grant(randomUUID()), /workspace is unavailable/);
    await grant(f.workspaceId);
    assert.equal(
      await column('SELECT count(*) FROM knowledge_governance_policies WHERE workspace_id=$1', [
        f.otherWorkspaceId,
      ]),
      '0',
    );
    await grant(f.otherWorkspaceId);
    assert.equal(
      await column(
        "SELECT count(*) FROM security_events WHERE event_type='workspace.transcription.approved'",
      ),
      '2',
    );

    const enable = async (i, changes) => {
      const revision = await column(
        'SELECT revision FROM knowledge_governance_policies WHERE workspace_id=$1',
        [f.workspaceId],
      );
      return query(
        i,
        async (tx) => tx.$queryRaw`SELECT vaartiva_save_workspace_ai(
      ${f.workspaceId}::uuid,${revision}::integer,${JSON.stringify(changes)}::jsonb,true,false)`,
      );
    };
    await assert.rejects(enable(1, { liveTranscriptionAllowed: true }), /42501/);
    await assert.rejects(enable(0, { savedTranscriptionAllowed: true }), /55000/);
    await enable(0, { liveTranscriptionAllowed: true });
    let version = await column(
      'SELECT version FROM knowledge_governance_policies WHERE workspace_id=$1',
      [f.workspaceId],
    );
    const sid = f.sessionId;
    const mid = f.meetingId;
    const request = async () => {
      const rev = await column(
        'SELECT transcription_revision FROM meeting_media_sessions WHERE id=$1',
        [sid],
      );
      return (
        await query(
          0,
          (tx) =>
            tx.$queryRaw`SELECT vaartiva_set_transcription(${sid}::uuid,${rev}::integer,true) AS rev`,
        )
      )[0].rev;
    };
    let revision = await request();
    const decide = async (i, decision) => {
      const previous = await column(
        `SELECT COALESCE(MAX(sequence),0) FROM meeting_processing_consents
      WHERE session_id=$1 AND user_id=$2 AND purpose='LIVE_TRANSCRIPTION'`,
        [sid, f.users[i].userId],
      );
      return query(
        i,
        (tx) => tx.$queryRaw`SELECT vaartiva_decide_processing_consent(
      ${sid}::uuid,'LIVE_TRANSCRIPTION',${decision},${version},${randomUUID()}::uuid,${BigInt(previous)})`,
      );
    };
    await decide(0, 'GRANTED');
    const [hostBefore] = await f.snapshot();
    assert.equal((await f.gate(hostBefore.id)).eligible, true);
    const member = await addTranscriptionAdmission(f);
    const publications = [f.publication, member.publication];
    let host;
    let admitted;
    async function snapshot() {
      const tracks = await f.snapshot(publications);
      host = tracks.find((track) => track.identity === f.publication.identity).id;
      admitted = tracks.find((track) => track.identity === member.publication.identity).id;
    }
    await snapshot();
    assert.equal((await f.gate(host)).eligible, false);
    await decide(1, 'DENIED');
    assert.equal((await f.gate(host)).eligible, false);
    await decide(1, 'GRANTED');
    assert.equal((await f.gate(host)).eligible, true);
    assert.equal((await f.gate(admitted)).eligible, true);

    const worker = randomUUID();
    const claim = (track, stream = randomUUID()) =>
      query(
        0,
        async (tx) =>
          (
            await tx.$queryRaw`SELECT vaartiva_claim_transcription(
      ${track}::uuid,${stream}::uuid,${worker}::uuid,${revision}::integer) AS lease`
          )[0].lease,
      );
    const sessionLease = await claim(host);
    assert.equal(sessionLease.audioBudgetMs, 60000);
    assert.equal((await claim(host, sessionLease.streamId)).leaseToken, sessionLease.leaseToken);
    assert.equal(await column('SELECT count(*) FROM transcription_reservations'), '1');
    await assert.rejects(claim(host), /55000/);

    async function store(lease) {
      await snapshot();
      const start = new Date(Date.parse(lease.startedAt) + 5);
      const end = new Date(start.valueOf() + 20);
      await query(
        0,
        (tx) => tx.$queryRaw`SELECT vaartiva_renew_transcription(${lease.streamId}::uuid,
      ${lease.leaseToken}::uuid,${start}::timestamptz,${end}::timestamptz,true,${revision}::integer)`,
      );
      const event = randomUUID();
      const finalize = () =>
        query(
          0,
          (tx) => tx.$queryRaw`SELECT vaartiva_store_transcript_event(${lease.trackId}::uuid,
      ${lease.streamId}::uuid,${lease.leaseToken}::uuid,${event}::uuid,'FINAL',${start}::timestamptz,${end}::timestamptz,
      'Synthetic spoken sentence','en',NULL,${'a'.repeat(64)},${revision}::integer)`,
        );
      await finalize();
      await finalize();
      return event;
    }
    const liveCaptions = (i) =>
      query(
        i,
        async (tx) =>
          (
            await tx.$queryRaw`SELECT vaartiva_read_live_captions(${sid}::uuid,${mid}::uuid) AS result`
          )[0].result,
      );
    const liveId = await store(sessionLease);
    assert.equal(
      await column('SELECT count(*) FROM meeting_caption_finals WHERE id=$1', [liveId]),
      '1',
    );
    assert.equal(
      await column('SELECT count(*) FROM meeting_transcript_events WHERE id=$1', [liveId]),
      '0',
    );
    const captions = await liveCaptions(1);
    assert.equal(captions.historyAvailable, false);
    assert.equal(captions.finals[0].identity, f.publication.identity);
    await assert.rejects(
      query(
        1,
        (tx) => tx.$queryRaw`SELECT vaartiva_read_transcript_events(${sid}::uuid,NULL,NULL)`,
      ),
      /42501/,
    );
    await assert.rejects(
      withAuthorizationContext(
        f.db,
        {
          kind: 'registered',
          principal: f.users[2],
          workspaceId: f.otherWorkspaceId,
          meetingId: mid,
        },
        (tx) => tx.$queryRaw`SELECT vaartiva_read_live_captions(${sid}::uuid,${mid}::uuid)`,
      ),
      /42501/,
    );

    await decide(1, 'WITHDRAWN');
    assert.equal((await f.gate(host)).eligible, false);
    assert.deepEqual((await liveCaptions(1)).finals, []);
    await enable(0, { savedTranscriptionAllowed: true });
    const previous = version;
    version = await column(
      'SELECT version FROM knowledge_governance_policies WHERE workspace_id=$1',
      [f.workspaceId],
    );
    assert.notEqual(version, previous);
    await assert.rejects(
      query(0, (tx) => tx.$queryRaw`SELECT * FROM transcription_reservations`),
      /42501/,
    );
    await decide(0, 'GRANTED');
    await decide(1, 'GRANTED');
    revision = await request();
    await snapshot();
    const durable = await store(await claim(admitted));
    assert.equal(
      await column('SELECT count(*) FROM meeting_transcript_events WHERE id=$1', [durable]),
      '1',
    );
    assert.equal(
      await column('SELECT count(*) FROM meeting_caption_finals WHERE id=$1', [durable]),
      '0',
    );
    await f.owner.query(
      'UPDATE meeting_transcription_streams SET stopped_at=clock_timestamp(),provider_active=false WHERE id=$1',
      [sessionLease.streamId],
    );
    await assert.rejects(claim(host), /VTD01/);
    const otherVersion = await withAuthorizationContext(
      f.db,
      { kind: 'registered', principal: f.users[2], workspaceId: f.otherWorkspaceId },
      async (tx) => {
        await tx.$queryRaw`SELECT vaartiva_save_workspace_ai(
        ${f.otherWorkspaceId}::uuid,1,'{"liveTranscriptionAllowed":true}'::jsonb,true,false)`;
        return (
          await tx.knowledgeGovernancePolicy.findUniqueOrThrow({
            where: { workspaceId: f.otherWorkspaceId },
          })
        ).version;
      },
    );
    const rooms = await Promise.all([
      scheduledRoom(f, false, otherVersion),
      scheduledRoom(f, true, otherVersion),
    ]);
    const concurrent = await Promise.allSettled(rooms.map(({ claim }) => claim()));
    const accepted = concurrent.filter((result) => result.status === 'fulfilled');
    const rejected = concurrent.filter((result) => result.status === 'rejected');
    assert.equal(accepted.length, 1, rejected.map(({ reason }) => reason.message).join('\n'));
    assert.equal(rejected.length, 1);
    assert.match(rejected[0].reason.message, /VTD01/);
    assert.equal(accepted[0].value.workspaceId, f.otherWorkspaceId);
    assert.ok(rooms.some(({ occurrence }) => occurrence === accepted[0].value.occurrenceId));
    const status = await operator(f, 'status', { deploymentId, apply: false });
    assert.equal(
      status.usage.reduce((sum, row) => sum + Number(row.reservedAudioMs), 0),
      180000,
    );
    await operator(f, 'revoke-deployment', { deploymentId });
    assert.equal((await f.gate(admitted)).eligible, false);
    await operator(f, 'revoke-workspace', { deploymentId, workspaceId: f.workspaceId });
    assert.equal(
      await column(
        'SELECT live_transcription_allowed FROM knowledge_governance_policies WHERE workspace_id=$1',
        [f.workspaceId],
      ),
      false,
    );
  },
);

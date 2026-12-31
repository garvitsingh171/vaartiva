import { randomUUID } from 'node:crypto';
import { discoveryFixture } from './discovery-fixture.mjs';
import { withAuthorizationContext } from '../../dist/database/authorization-context.js';

export async function transcriptionFixture(t, workspace) {
  const f = workspace ?? (await discoveryFixture(t));
  const meetingId = randomUUID(),
    sessionId = randomUUID();
  const participants = [];
  await f.owner.query(
    `INSERT INTO knowledge_governance_policies(workspace_id,version,approval_reference,notice,transcript_indexing_allowed,transcript_max_age_seconds)
     VALUES($1,'APPROVED-TRANSCRIPTION-TEST','Synthetic local approval','Synthetic speech and separate indexing notice.',true,3600)`,
    [f.workspaceId],
  );
  await f.owner.query(
    `INSERT INTO meetings(id,workspace_id,created_by_membership_id,title,status,started_at)
     VALUES($1,$2,$3,'Synthetic transcription meeting','IN_PROGRESS',clock_timestamp())`,
    [meetingId, f.workspaceId, f.users[0].memberId],
  );
  for (const [i, u] of f.users.slice(0, 2).entries()) {
    const id = randomUUID();
    await f.owner.query(
      'INSERT INTO meeting_participants(id,workspace_id,meeting_id,workspace_member_id,role) VALUES($1,$2,$3,$4,$5)',
      [id, f.workspaceId, meetingId, u.memberId, i === 0 ? 'HOST' : 'PARTICIPANT'],
    );
    participants.push(id);
  }
  await f.owner.query(
    'INSERT INTO meeting_media_sessions(id,workspace_id,meeting_id,room_name) VALUES($1,$2,$3,$4)',
    [sessionId, f.workspaceId, meetingId, `transcription-${sessionId}`],
  );
  const as = (i, fn) =>
    withAuthorizationContext(
      f.db,
      { kind: 'registered', principal: f.users[i], workspaceId: f.workspaceId, meetingId },
      fn,
    );
  const current = (i, purpose = 'LIVE_TRANSCRIPTION') =>
    as(i, async (tx) => {
      const c = await tx.meetingProcessingConsent.findFirst({
        where: { sessionId, userId: f.users[i].userId, purpose },
        orderBy: { sequence: 'desc' },
      });
      return c ? { ...c, revision: c.sequence.toString() } : { decision: 'UNKNOWN', revision: '0' };
    });
  const decide = (
    i,
    decision,
    expected = '0',
    requestId = randomUUID(),
    purpose = 'LIVE_TRANSCRIPTION',
  ) =>
    as(i, async (tx) => {
      const [row] =
        await tx.$queryRaw`SELECT vaartiva_decide_processing_consent(${sessionId}::uuid,${purpose},${decision},'APPROVED-TRANSCRIPTION-TEST',${requestId}::uuid,${BigInt(expected)}) AS id`;
      return row.id;
    });
  return { ...f, meetingId, sessionId, participants, as, current, decide };
}

export async function attributedFixture(t) {
  const f = await transcriptionFixture(t);
  await f.owner.query(
    `UPDATE knowledge_governance_policies SET version='APPROVED-TRANSCRIPTION-TEST-2',live_transcription_allowed=true,transcription_provider_id='synthetic-test',transcription_max_age_seconds=3600 WHERE workspace_id=$1`,
    [f.workspaceId],
  );
  const connectionId = randomUUID(),
    identity = `r_${f.participants[0]}`;
  await f.owner.query(
    `INSERT INTO meeting_connections(session_id,identity,workspace_id,meeting_id,active_connection_id,lease_until) VALUES($1,$2,$3,$4,$5,clock_timestamp()+interval '30 seconds')`,
    [f.sessionId, identity, f.workspaceId, f.meetingId, connectionId],
  );
  const publication = {
    identity,
    participantSid: 'PA_test',
    trackSid: 'TR_test',
    kind: 'AUDIO',
    source: 'MICROPHONE',
    muted: false,
    connectionId,
    connectionRevision: '1',
  };
  const snapshot = async (publications = [publication]) =>
    f.as(0, async (tx) => {
      const [r] =
        await tx.$queryRaw`SELECT vaartiva_begin_audio_snapshot(${f.sessionId}::uuid) AS s`;
      const [out] =
        await tx.$queryRaw`SELECT vaartiva_commit_audio_snapshot(${f.sessionId}::uuid,${BigInt(r.s.observation)},${JSON.stringify(publications)}::jsonb) AS tracks`;
      return out.tracks;
    });
  const gate = async (tid) =>
    f.as(
      0,
      async (tx) =>
        (await tx.$queryRaw`SELECT vaartiva_audio_track_gate(${tid}::uuid) AS gate`)[0].gate,
    );
  const consent = async (i, decision = 'GRANTED', expected = '0') =>
    f.as(
      i,
      (tx) =>
        tx.$queryRaw`SELECT vaartiva_decide_processing_consent(${f.sessionId}::uuid,'LIVE_TRANSCRIPTION',${decision},'APPROVED-TRANSCRIPTION-TEST-2',${randomUUID()}::uuid,${BigInt(expected)})`,
    );
  await f.as(
    0,
    (tx) => tx.$queryRaw`SELECT vaartiva_set_transcription(${f.sessionId}::uuid,0,true)`,
  );
  return { ...f, identity, connectionId, publication, snapshot, gate, consent };
}

export async function addTranscriptionGuest(f) {
  const invitationId = randomUUID(),
    guestId = randomUUID(),
    sessionId = randomUUID(),
    connectionId = randomUUID();
  const { issueToken } = await import('../../dist/modules/access/opaque-token.js');
  const issued = issueToken('gs');
  const c = await f.owner.connect();
  try {
    await c.query('BEGIN');
    await c.query(
      "INSERT INTO guest_invitations(id,workspace_id,meeting_id,issued_by_membership_id,token_hash,expires_at) VALUES($1,$2,$3,$4,$5,clock_timestamp()+interval '1 hour')",
      [invitationId, f.workspaceId, f.meetingId, f.users[0].memberId, 'b'.repeat(64)],
    );
    await c.query(
      "INSERT INTO guest_identities(id,workspace_id,meeting_id,invitation_id,display_name,status,expires_at,admitted_at,admitted_by_membership_id) VALUES($1,$2,$3,$4,'Synthetic guest','ADMITTED',clock_timestamp()+interval '1 hour',clock_timestamp(),$5)",
      [guestId, f.workspaceId, f.meetingId, invitationId, f.users[0].memberId],
    );
    await c.query(
      "INSERT INTO meeting_participants(workspace_id,meeting_id,guest_identity_id,role) VALUES($1,$2,$3,'PARTICIPANT')",
      [f.workspaceId, f.meetingId, guestId],
    );
    await c.query(
      "INSERT INTO guest_sessions(id,guest_id,token_hash,expires_at) VALUES($1,$2,$3,clock_timestamp()+interval '30 minutes')",
      [sessionId, guestId, issued.digest],
    );
    await c.query(
      "INSERT INTO meeting_connections(session_id,identity,workspace_id,meeting_id,active_connection_id,lease_until) VALUES($1,$2,$3,$4,$5,clock_timestamp()+interval '30 seconds')",
      [f.sessionId, `g_${guestId}`, f.workspaceId, f.meetingId, connectionId],
    );
    await c.query('COMMIT');
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  } finally {
    c.release();
  }
  return {
    guestId,
    connectionId,
    token: issued.token,
    principal: {
      kind: 'guest',
      guestId,
      sessionId,
      workspaceId: f.workspaceId,
      meetingId: f.meetingId,
      occurrenceId: null,
      displayName: 'Synthetic guest',
      status: 'ADMITTED',
    },
    publication: {
      identity: `g_${guestId}`,
      participantSid: 'PA_guest',
      trackSid: 'TR_guest',
      kind: 'AUDIO',
      source: 'MICROPHONE',
      muted: false,
      connectionId,
      connectionRevision: '1',
    },
  };
}

export async function addTranscriptionAdmission(f) {
  const admissionId = randomUUID(),
    connectionId = randomUUID();
  await f.owner.query(
    "INSERT INTO admission_requests(id,workspace_id,meeting_id,user_id,expires_at) VALUES($1,$2,$3,$4,clock_timestamp()+interval '20 minutes')",
    [admissionId, f.workspaceId, f.meetingId, f.users[1].userId],
  );
  await f.as(
    0,
    (tx) =>
      tx.$executeRaw`UPDATE admission_requests SET status='ADMITTED',decided_at=clock_timestamp(),decided_by_membership_id=${f.users[0].memberId}::uuid WHERE id=${admissionId}::uuid`,
  );
  await f.owner.query(
    "INSERT INTO meeting_connections(session_id,identity,workspace_id,meeting_id,active_connection_id,lease_until) VALUES($1,$2,$3,$4,$5,clock_timestamp()+interval '30 seconds')",
    [f.sessionId, `a_${admissionId}`, f.workspaceId, f.meetingId, connectionId],
  );
  return {
    admissionId,
    publication: {
      identity: `a_${admissionId}`,
      participantSid: 'PA_admitted',
      trackSid: 'TR_admitted',
      kind: 'AUDIO',
      source: 'MICROPHONE',
      muted: false,
      connectionId,
      connectionRevision: '1',
    },
  };
}

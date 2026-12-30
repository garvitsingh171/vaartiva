import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import pg from 'pg';

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const maxRetentionSeconds = 900;
const excluded = [
  ['selective_transcription_allowed', 'selectiveTranscriptionAllowed'],
  ['transcript_indexing_allowed', 'transcriptIndexingAllowed'],
  ['transcript_ai_context_allowed', 'transcriptAiContextAllowed'],
  ['keyword_activation_allowed', 'keywordActivationAllowed'],
  ['proactive_facilitation_allowed', 'proactiveFacilitationAllowed'],
];

class ApprovalError extends Error {}

function approvalFingerprint(reference) {
  return 'REF_' + createHash('sha256').update(reference).digest('hex').slice(0, 60).toUpperCase();
}

export function localDeepgramTarget(env) {
  let url;
  try {
    url = new URL(env.MIGRATION_DATABASE_URL ?? '');
  } catch {
    throw new ApprovalError('A canonical local migration connection is required.');
  }
  if (
    env.NODE_ENV !== 'development' ||
    !['postgresql:', 'postgres:'].includes(url.protocol) ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
    url.port !== '5433' ||
    url.pathname !== '/vaartiva' ||
    url.username !== 'vaartiva_local' ||
    url.search ||
    url.hash
  )
    throw new ApprovalError(
      'Use NODE_ENV=development and the local Compose migration owner on port 5433.',
    );
  return url;
}

export function localDeepgramCommand(args) {
  const [action, ...rest] = args;
  if (action !== 'approve' && action !== 'revoke')
    throw new ApprovalError('Specify approve or revoke.');
  let options;
  try {
    const { values, tokens } = parseArgs({
      args: rest,
      tokens: true,
      options: {
        workspace: { type: 'string' },
        meeting: { type: 'string' },
        'approval-reference': { type: 'string' },
        notice: { type: 'string' },
        'retention-seconds': { type: 'string' },
        apply: { type: 'boolean', default: false },
      },
    });
    if (new Set(tokens.map((token) => token.name)).size !== tokens.length) throw new Error();
    options = values;
  } catch {
    throw new ApprovalError('Use only the documented options, once each.');
  }
  const workspaceId = options.workspace?.toLowerCase();
  const approvalReference = options['approval-reference'];
  if (!workspaceId || !uuid.test(workspaceId)) throw new ApprovalError('Provide a workspace UUID.');
  if (!approvalReference || !/^[A-Za-z0-9][A-Za-z0-9._:/-]{2,119}$/.test(approvalReference))
    throw new ApprovalError(
      'Provide a 3–120 character approval reference (letters, digits, . _ : / -).',
    );
  const command = { action, workspaceId, approvalReference, apply: options.apply };
  if (action === 'revoke') {
    if (
      options.meeting !== undefined ||
      options.notice !== undefined ||
      options['retention-seconds'] !== undefined
    )
      throw new ApprovalError('Revocation accepts only workspace, approval reference and --apply.');
    return command;
  }
  const meetingId = options.meeting?.toLowerCase();
  if (!meetingId || !uuid.test(meetingId))
    throw new ApprovalError('Provide the synthetic meeting UUID.');
  const notice = options.notice?.trim();
  if (
    !notice ||
    [...notice].length < 40 ||
    [...notice].length > 4000 ||
    /[\p{Cc}\p{Cf}]/u.test(notice.replaceAll('\n', '').replaceAll('\t', ''))
  )
    throw new ApprovalError(
      'Provide a reviewed participant-facing notice of 40–4000 characters without control characters.',
    );
  const rawRetention = options['retention-seconds'] ?? String(maxRetentionSeconds);
  const retentionSeconds = Number(rawRetention);
  if (!/^[1-9][0-9]{0,2}$/.test(rawRetention) || retentionSeconds > maxRetentionSeconds)
    throw new ApprovalError('Capture retention must be 1–900 seconds.');
  return { ...command, meetingId, notice, retentionSeconds };
}

async function reviewedRoster(db, workspaceId, meetingId) {
  const { rowCount } = await db.query(
    `SELECT 1 FROM meetings WHERE workspace_id=$1 AND id=$2 AND status IN ('SCHEDULED','IN_PROGRESS')
     AND NOT EXISTS(SELECT 1 FROM meeting_schedules WHERE meeting_id=$2 AND recurrence IS NOT NULL)`,
    [workspaceId, meetingId],
  );
  if (!rowCount)
    throw new ApprovalError('Select a nonrecurring synthetic meeting in this workspace.');
  const { rows } = await db.query(
    `SELECT p.workspace_member_id AS id, u.id AS user_id, p.role
     FROM meeting_participants p
     LEFT JOIN workspace_members m ON m.workspace_id=p.workspace_id AND m.id=p.workspace_member_id AND m.removed_at IS NULL
     LEFT JOIN users u ON u.id=m.user_id AND u.lifecycle_state='ACTIVE' AND u.email_verified
     WHERE p.workspace_id=$1 AND p.meeting_id=$2 ORDER BY p.workspace_member_id::text`,
    [workspaceId, meetingId],
  );
  if (
    rows.length !== 2 ||
    rows.some((row) => !row.user_id) ||
    !rows.some((row) => row.role === 'HOST' || row.role === 'CO_HOST')
  )
    throw new ApprovalError(
      'The synthetic meeting must have exactly two active, verified registered participants, including a host.',
    );
  return rows.map((row) => row.id);
}

async function approve(db, command, policy, pilot) {
  const { workspaceId, meetingId, notice, retentionSeconds, approvalReference, apply } = command;
  const scope = policy?.approval_scope ?? {};
  if (
    scope.managedDeepgram ||
    excluded.some(
      ([column, key]) => policy?.[column] || (scope[key] != null && scope[key] !== false),
    ) ||
    policy?.public_ai_voice_allowed
  )
    throw new ApprovalError('Existing governance conflicts with the capture-only synthetic scope.');
  const membershipIds = await reviewedRoster(db, workspaceId, meetingId);
  if (pilot?.revoked === false) {
    if (
      pilot.approvalReference !== approvalReference ||
      pilot.meetingId !== meetingId ||
      pilot.notice !== notice ||
      scope.transcriptionMaxAgeSeconds !== retentionSeconds ||
      scope.liveTranscriptionAllowed !== true ||
      policy.transcription_provider_id !== 'deepgram' ||
      JSON.stringify(pilot.membershipIds) !== JSON.stringify(membershipIds)
    )
      throw new ApprovalError(
        'A different Deepgram approval already exists. Close it out before a new review.',
      );
    return { result: 'already-approved', version: policy.version };
  }
  if (
    (pilot && (pilot.revoked !== true || pilot.approvalReference === approvalReference)) ||
    policy?.live_transcription_allowed ||
    policy?.transcription_provider_id != null ||
    policy?.transcription_max_age_seconds != null ||
    (scope.liveTranscriptionAllowed != null && scope.liveTranscriptionAllowed !== false) ||
    scope.transcriptionMaxAgeSeconds != null
  )
    throw new ApprovalError(
      'Existing capture governance or a closed approval reference cannot be overwritten.',
    );
  const other = await db.query(
    `SELECT 1 FROM knowledge_governance_policies
     WHERE workspace_id<>$1 AND approval_scope @> '{"localDeepgram":{"revoked":false}}' LIMIT 1`,
    [workspaceId],
  );
  if (other.rowCount)
    throw new ApprovalError(
      'Close the existing local Deepgram approval before approving another workspace.',
    );
  const used = await db.query(
    "SELECT 1 FROM security_events WHERE event_type='workspace.transcription.approved' AND reason_code=$1 LIMIT 1",
    [approvalFingerprint(approvalReference)],
  );
  if (used.rowCount)
    throw new ApprovalError(
      'This approval reference was already used. Obtain a new operator review.',
    );
  if (!apply) return { result: 'would-approve', meetingId, retentionSeconds };

  const requestId = randomUUID();
  const version = `APPROVED-local-deepgram-${requestId}`;
  const captureScope = {
    liveTranscriptionAllowed: true,
    selectiveTranscriptionAllowed: false,
    transcriptionMaxAgeSeconds: retentionSeconds,
    localDeepgram: {
      approvalReference,
      meetingId,
      membershipIds,
      notice,
      revoked: false,
      requestId,
    },
  };
  if (policy)
    await db.query(
      `UPDATE knowledge_governance_policies SET version=$2,transcription_provider_id='deepgram',
       transcription_max_age_seconds=$3,approval_scope=approval_scope || $4::jsonb
       WHERE workspace_id=$1`,
      [workspaceId, version, retentionSeconds, JSON.stringify(captureScope)],
    );
  else
    await db.query(
      `INSERT INTO knowledge_governance_policies(workspace_id,version,approval_reference,notice,
         transcription_provider_id,transcription_max_age_seconds,approval_scope)
       VALUES($1,$2,$3,$4,'deepgram',$5,$6::jsonb)`,
      [
        workspaceId,
        version,
        `local-deepgram:${approvalReference}`,
        notice,
        retentionSeconds,
        JSON.stringify(captureScope),
      ],
    );
  return { result: 'approved', version, requestId };
}

async function revoke(db, command, policy, pilot) {
  if (!pilot || pilot.approvalReference !== command.approvalReference)
    throw new ApprovalError('No matching local Deepgram approval exists for this workspace.');
  if (pilot.revoked === true) return { result: 'already-revoked', version: policy.version };
  if (!command.apply) return { result: 'would-revoke', version: policy.version };
  const requestId = randomUUID();
  const version = `APPROVED-local-deepgram-${requestId}`;
  await db.query(
    `UPDATE knowledge_governance_policies SET version=$2,live_transcription_allowed=false,
     selective_transcription_allowed=false,transcription_provider_id=NULL,transcription_max_age_seconds=NULL,
     approval_scope=approval_scope || $3::jsonb WHERE workspace_id=$1`,
    [
      command.workspaceId,
      version,
      JSON.stringify({
        liveTranscriptionAllowed: false,
        selectiveTranscriptionAllowed: false,
        transcriptionMaxAgeSeconds: null,
        localDeepgram: { ...pilot, revoked: true, revocationRequestId: requestId },
      }),
    ],
  );
  return { result: 'revoked', version, requestId };
}

/** Uses the deployment connection only. Caller supplies one leased client. */
export async function configureLocalDeepgram(db, command) {
  await db.query(command.apply ? 'BEGIN' : 'BEGIN READ ONLY');
  try {
    const {
      rows: [schema],
    } = await db.query(
      "SELECT to_regprocedure('public.vaartiva_local_deepgram_meeting(jsonb,uuid)') IS NOT NULL AS ready",
    );
    if (!schema.ready)
      throw new ApprovalError(
        'Apply the reviewed local Deepgram approval migration before provisioning.',
      );
    if (command.apply)
      await db.query("SELECT pg_advisory_xact_lock(hashtext('vaartiva.local-deepgram.approval'))");
    // Mirror owner saves: workspace, active media sessions, policy. The operator
    // does not read or write the mock deployment authorization table.
    const target = await db.query(
      'SELECT 1 FROM workspaces WHERE id=$1 AND (closed_at IS NULL OR $2)' +
        (command.apply ? ' FOR UPDATE' : ''),
      [command.workspaceId, command.action === 'revoke'],
    );
    if (!target.rowCount) throw new ApprovalError('The workspace does not exist or is closed.');
    if (command.apply)
      await db.query(
        'SELECT id FROM meeting_media_sessions WHERE workspace_id=$1 AND ended_at IS NULL ORDER BY id FOR UPDATE',
        [command.workspaceId],
      );
    const {
      rows: [policy],
    } = await db.query(
      'SELECT * FROM knowledge_governance_policies WHERE workspace_id=$1' +
        (command.apply ? ' FOR UPDATE' : ''),
      [command.workspaceId],
    );
    const operation = command.action === 'approve' ? approve : revoke;
    const result = await operation(db, command, policy, policy?.approval_scope?.localDeepgram);
    if (result.requestId)
      await db.query(
        `INSERT INTO security_events(event_type,actor_type,target_type,target_id,outcome,request_id,reason_code)
         VALUES($1,'SYSTEM','WORKSPACE',$2,'SUCCESS',$3,$4)`,
        [
          `workspace.transcription.${result.result}`,
          command.workspaceId,
          result.requestId,
          approvalFingerprint(command.approvalReference),
        ],
      );
    await db.query('COMMIT');
    return result;
  } catch (error) {
    await db.query('ROLLBACK').catch(() => undefined);
    throw error;
  }
}

async function main() {
  const command = localDeepgramCommand(process.argv.slice(2));
  const url = localDeepgramTarget(process.env);
  const db = new pg.Client({
    connectionString: url.toString(),
    connectionTimeoutMillis: 5000,
    statement_timeout: 10000,
  });
  try {
    await db.connect();
    const {
      rows: [target],
    } = await db.query(
      'SELECT current_database() AS database, session_user AS login, current_user AS role',
    );
    if (
      target.database !== 'vaartiva' ||
      target.login !== 'vaartiva_local' ||
      target.role !== target.login
    )
      throw new ApprovalError(
        'The connected database identity is not the canonical local migration owner.',
      );
    console.info(JSON.stringify(await configureLocalDeepgram(db, command)));
  } finally {
    await db.end();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  main().catch((error) => {
    console.error(
      error instanceof ApprovalError
        ? error.message
        : 'Local Deepgram approval failed. Check the local schema and deployment connection.',
    );
    process.exitCode = 1;
  });

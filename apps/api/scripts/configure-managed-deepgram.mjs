import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import pg from 'pg';
import { localDeepgramTarget } from './configure-local-deepgram.mjs';

class ApprovalError extends Error {}
const referencePattern = /^[A-Za-z0-9][A-Za-z0-9._-]{2,119}$/;
const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const limits = {
  retentionSeconds: [1, 31536000],
  reservationSeconds: [1, 600],
  rateMicroUsd: [1, 100000000],
  dailyMicroUsd: [1, 2147483647],
  workspaceDailyMicroUsd: [1, 2147483647],
  maxMeetings: [1, 10000],
  maxStreams: [1, 10000],
  maxWorkspaceStreams: [1, 10000],
  maxMeetingStreams: [1, 6],
  maxMeetingAudioSeconds: [1, 86400],
};

function requireApproval(condition, message) {
  if (!condition) throw new ApprovalError(message);
}
function integer(value, min, max) {
  return Number.isSafeInteger(value) && value >= min && value <= max;
}
function validateDeployment(config, mode) {
  requireApproval(
    config && typeof config === 'object' && !Array.isArray(config),
    'Use a review JSON object.',
  );
  const keys = [
    ...Object.keys(limits),
    'expiresAt',
    ...(mode === 'synthetic' ? ['syntheticAudioSeconds'] : []),
  ];
  requireApproval(
    Object.keys(config).length === keys.length && keys.every((key) => Object.hasOwn(config, key)),
    'Deployment review JSON has missing or unexpected keys.',
  );
  for (const [key, [min, max]] of Object.entries(limits))
    requireApproval(integer(config[key], min, max), `Invalid deployment value for ${key}.`);
  requireApproval(
    config.maxMeetingStreams <= config.maxWorkspaceStreams &&
      config.maxWorkspaceStreams <= config.maxStreams &&
      config.maxMeetingAudioSeconds >= config.reservationSeconds &&
      Math.ceil((config.reservationSeconds * config.rateMicroUsd) / 60) <=
        config.workspaceDailyMicroUsd &&
      config.workspaceDailyMicroUsd <= config.dailyMicroUsd,
    'Limits must accommodate at least one reservation and respect workspace and deployment ceilings.',
  );
  const expiry = Date.parse(config.expiresAt);
  requireApproval(
    typeof config.expiresAt === 'string' &&
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(config.expiresAt) &&
      expiry > Date.now() &&
      expiry <= Date.now() + (mode === 'synthetic' ? 1 : 366) * 86400000,
    'Use a future UTC expiry within 24 hours for synthetic or 366 days for production.',
  );
  if (mode === 'synthetic') {
    requireApproval(
      integer(config.syntheticAudioSeconds, config.reservationSeconds, 300),
      'Synthetic approval allows at most 300 cumulative seconds of reserved audio.',
    );
    const reservedStreams = Math.floor(config.syntheticAudioSeconds / config.reservationSeconds);
    const unitCost = Math.ceil((config.reservationSeconds * config.rateMicroUsd) / 60);
    requireApproval(
      config.dailyMicroUsd <= 1_000_000 && reservedStreams * unitCost <= 1_000_000,
      'Synthetic approval allows at most 1000000 micro-USD across the whole deployment.',
    );
  }
}

export async function configureManagedDeepgram(db, command) {
  const { action, mode, reference, workspaceId, deploymentId, apply, config } = command;
  await db.query(apply ? 'BEGIN' : 'BEGIN READ ONLY');
  try {
    if (action === 'deploy') validateDeployment(config, mode);
    const workspaceAction = action === 'grant' || action === 'revoke-workspace';
    if (apply)
      await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [auditReference(reference)]);
    if (apply && !workspaceAction)
      await db.query("SELECT pg_advisory_xact_lock(hashtext('vaartiva.transcription.reserve'))");
    const {
      rows: [deployment],
    } = await db.query(
      `SELECT *, expires_at>clock_timestamp() AND revoked_at IS NULL AS active
       FROM transcription_deployments WHERE mode=$1 AND ${deploymentId ? 'id=$2' : 'revoked_at IS NULL'}`,
      deploymentId ? [mode, deploymentId] : [mode],
    );
    const {
      rows: [used],
    } = reference
      ? await db.query('SELECT 1 FROM security_events WHERE reason_code=$1 LIMIT 1', [
          auditReference(reference),
        ])
      : { rows: [] };
    requireApproval(!used, 'This managed operator reference has already been used.');
    let outcome;
    let event;
    let target = deployment?.id;
    if (action === 'deploy') {
      requireApproval(
        !deployment,
        'Revoke the existing deployment revision before approving a replacement.',
      );
      target = apply ? randomUUID() : null;
      if (apply)
        await db.query(
          `INSERT INTO transcription_deployments(id,mode,approval_reference,expires_at,retention_seconds,
             reservation_seconds,rate_micro_usd,daily_micro_usd,workspace_daily_micro_usd,
             max_meetings,max_streams,max_workspace_streams,max_meeting_streams,max_meeting_audio_seconds,synthetic_audio_seconds)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
          [
            target,
            mode,
            reference,
            config.expiresAt,
            ...Object.keys(limits).map((key) => config[key]),
            config.syntheticAudioSeconds ?? null,
          ],
        );
      event = 'transcription.deployment.approved';
      outcome = { deploymentId: target, limits: config };
    } else if (action === 'revoke-deployment') {
      requireApproval(
        deployment && !deployment.revoked_at,
        'There is no matching deployment to revoke.',
      );
      if (apply)
        await db.query(
          'UPDATE transcription_deployments SET revoked_at=clock_timestamp() WHERE id=$1',
          [target],
        );
      event = 'transcription.deployment.revoked';
      outcome = { deploymentId: target };
    } else if (action === 'status') {
      requireApproval(deployment, 'There is no matching deployment.');
      const { rows: usage } = await db.query(
        `SELECT r.workspace_id AS "workspaceId", count(*)::integer AS "reservedStreams",
           sum(r.audio_ms)::text AS "reservedAudioMs", sum(r.cost_micro_usd)::text AS "reservedMicroUsd",
           sum(COALESCE(floor(extract(epoch FROM st.audio_through-st.audio_started_at)*1000),0))::text AS "acknowledgedAudioMs",
           count(*) FILTER (WHERE st.stopped_at IS NULL AND st.lease_until>clock_timestamp())::integer AS "currentLeases"
         FROM transcription_reservations r JOIN meeting_transcription_streams st ON st.id=r.stream_id
         WHERE r.deployment_id=$1 AND ($2::uuid IS NULL OR r.workspace_id=$2)
           AND r.reserved_on=(clock_timestamp() AT TIME ZONE 'UTC')::date
         GROUP BY r.workspace_id ORDER BY r.workspace_id`,
        [target, workspaceId ?? null],
      );
      outcome = {
        deploymentId: target,
        active: deployment.active,
        expiry: deployment.expires_at,
        usage,
      };
    } else {
      requireApproval(
        deployment,
        'The reviewed deployment UUID was not found in this environment.',
      );
      const { rowCount } = await db.query(
        `SELECT id FROM workspaces WHERE id=$1 AND (closed_at IS NULL OR $2) ${apply ? 'FOR UPDATE' : ''}`,
        [workspaceId, action === 'revoke-workspace'],
      );
      requireApproval(rowCount === 1, 'The workspace is unavailable.');
      const {
        rows: [policy],
      } = await db.query(
        `SELECT * FROM knowledge_governance_policies WHERE workspace_id=$1 ${apply ? 'FOR UPDATE' : ''}`,
        [workspaceId],
      );
      const scope = policy?.approval_scope ?? {};
      const existing = scope.managedDeepgram;
      const version = apply ? `APPROVED-managed-${randomUUID()}` : null;
      const granting = action === 'grant';
      let approval;
      if (granting) {
        requireApproval(
          deployment.active && existing?.revoked !== false && !scope.localDeepgram,
          'An active deployment and a workspace without conflicting capture approval are required.',
        );
        requireApproval(
          !policy?.live_transcription_allowed &&
            !policy?.selective_transcription_allowed &&
            !scope.liveTranscriptionAllowed &&
            !scope.selectiveTranscriptionAllowed &&
            !scope.transcriptIndexingAllowed &&
            !scope.transcriptAiContextAllowed,
          'Existing transcription, selective consent, or derived-use approval conflicts with this grant.',
        );
        requireApproval(
          integer(config?.retentionSeconds, 1, deployment.retention_seconds) &&
            typeof config?.allowSavedTranscripts === 'boolean' &&
            typeof config?.notice === 'string' &&
            config.notice.trim().length >= 30 &&
            config.notice.length <= 3200 &&
            !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(config.notice) &&
            Object.keys(config).length === 3,
          'Use a reviewed notice, saved transcript permission and retention within the deployment ceiling.',
        );
        const notice = [
          mode === 'synthetic' ? 'Synthetic test audio only.' : null,
          'With current whole-room consent, verified microphone audio is sent to Deepgram Nova-3 multilingual in India with model improvement opt-out.',
          config.notice.trim(),
        ]
          .filter(Boolean)
          .join(' ');
        approval = {
          liveTranscriptionAllowed: true,
          selectiveTranscriptionAllowed: false,
          transcriptionMaxAgeSeconds: config.retentionSeconds,
          managedDeepgram: {
            deploymentId,
            revoked: false,
            allowSavedTranscripts: config.allowSavedTranscripts,
            notice,
            reference,
          },
        };
      } else {
        requireApproval(
          existing?.deploymentId === deploymentId && existing.revoked === false,
          'There is no matching workspace approval to revoke.',
        );
        approval = {
          liveTranscriptionAllowed: false,
          managedDeepgram: { ...existing, revoked: true, revokeReference: reference },
        };
      }
      if (apply && policy)
        await db.query(
          `UPDATE knowledge_governance_policies SET version=$2, transcription_provider_id='deepgram',
             live_transcription_allowed=false, saved_transcription_allowed=false,
             transcription_max_age_seconds=COALESCE($3,transcription_max_age_seconds),
             approval_scope=approval_scope || $4::jsonb WHERE workspace_id=$1`,
          [
            workspaceId,
            version,
            granting ? config.retentionSeconds : null,
            JSON.stringify(approval),
          ],
        );
      if (apply && !policy)
        await db.query(
          `INSERT INTO knowledge_governance_policies(workspace_id,version,approval_reference,notice,transcription_provider_id,
             transcription_max_age_seconds,approval_scope) VALUES($1,$2,$3,$4,'deepgram',$5,$6)`,
          [
            workspaceId,
            version,
            `managed-deepgram:${reference}`,
            approval.managedDeepgram.notice,
            config.retentionSeconds,
            approval,
          ],
        );
      event = granting ? 'workspace.transcription.approved' : 'workspace.transcription.revoked';
      target = workspaceId;
      outcome = {
        workspaceId,
        deploymentId,
        policyVersion: version,
        ...(granting
          ? {
              retentionSeconds: config.retentionSeconds,
              allowSavedTranscripts: config.allowSavedTranscripts,
            }
          : {}),
      };
    }
    if (apply && event)
      await db.query(
        `INSERT INTO security_events(event_type,actor_type,target_type,target_id,outcome,request_id,reason_code)
         VALUES($1,'SYSTEM',$2,$3,'SUCCESS',$4,$5)`,
        [
          event,
          workspaceAction ? 'WORKSPACE' : 'TRANSCRIPTION_DEPLOYMENT',
          target,
          randomUUID(),
          auditReference(reference),
        ],
      );
    await db.query('COMMIT');
    return { action, mode, applied: apply, ...outcome };
  } catch (error) {
    await db.query('ROLLBACK').catch(() => undefined);
    throw error;
  }
}

function auditReference(reference) {
  return (
    'DG_' +
    createHash('sha256').update(reference.toUpperCase()).digest('hex').slice(0, 60).toUpperCase()
  );
}

async function main() {
  const [action, ...args] = process.argv.slice(2);
  if (action === '--help') {
    console.info(`Managed Deepgram operator commands
  deploy --mode MODE --reference REF --config FILE
  grant --mode MODE --deployment UUID --workspace UUID --reference REF --config FILE
  revoke-workspace --mode MODE --deployment UUID --workspace UUID --reference REF
  revoke-deployment --mode MODE --deployment UUID --reference REF
  status --mode MODE --deployment UUID [--workspace UUID]
MODE is synthetic or production. Mutations preview by default and accept --apply.`);
    return;
  }
  requireApproval(
    ['deploy', 'grant', 'revoke-workspace', 'revoke-deployment', 'status'].includes(action),
    'Choose deploy, grant, revoke-workspace, revoke-deployment or status.',
  );
  const { values: flags } = parseArgs({
    args,
    options: {
      mode: { type: 'string' },
      reference: { type: 'string' },
      workspace: { type: 'string' },
      deployment: { type: 'string' },
      config: { type: 'string' },
      apply: { type: 'boolean' },
    },
  });
  const {
    mode,
    reference,
    workspace: workspaceId,
    deployment: deploymentId,
    apply = false,
  } = flags;
  requireApproval(
    mode === 'synthetic' || mode === 'production',
    'Set --mode synthetic or --mode production.',
  );
  requireApproval(
    action === 'status' ? !apply && !reference : referencePattern.test(reference ?? ''),
    'Provide an approved reference for mutations. Status is read-only.',
  );
  requireApproval(
    action === 'grant' || action === 'revoke-workspace'
      ? uuidPattern.test(workspaceId ?? '')
      : !workspaceId || (action === 'status' && uuidPattern.test(workspaceId)),
    'Invalid or missing workspace UUID.',
  );
  requireApproval(
    action === 'deploy' ? !deploymentId : uuidPattern.test(deploymentId ?? ''),
    'Invalid or missing deployment UUID.',
  );
  requireApproval(
    Boolean(flags.config) === ['deploy', 'grant'].includes(action),
    'Supply --config for deploy or grant.',
  );
  const config = flags.config ? JSON.parse(readFileSync(flags.config, 'utf8')) : undefined;
  const url =
    mode === 'synthetic'
      ? localDeepgramTarget(process.env)
      : new URL(process.env.DEEPGRAM_OPERATOR_DATABASE_URL ?? '');
  if (mode === 'production')
    requireApproval(
      process.env.NODE_ENV === 'production' &&
        ['postgresql:', 'postgres:'].includes(url.protocol) &&
        !['127.0.0.1', 'localhost', '[::1]', 'postgres'].includes(url.hostname) &&
        url.searchParams.get('sslmode') === 'verify-full' &&
        !url.hash,
      'Production requires an explicit operator database connection with verified TLS.',
    );
  const db = new pg.Client({
    connectionString: url.toString(),
    connectionTimeoutMillis: 5000,
    statement_timeout: 10000,
  });
  try {
    await db.connect();
    const {
      rows: [target],
    } = await db.query(`SELECT current_database() AS database,
      session_user AS login, current_user AS role,
      (SELECT pg_has_role(current_user, relowner, 'USAGE') FROM pg_class
       WHERE oid=to_regclass('public.transcription_deployments')) AS operator`);
    requireApproval(
      target.login === target.role &&
        target.operator &&
        (mode !== 'synthetic' ||
          (target.database === 'vaartiva' && target.login === 'vaartiva_local')),
      'The managed migration must be applied and the authorized database operator identity verified.',
    );
    console.info(
      JSON.stringify(
        await configureManagedDeepgram(db, {
          action,
          mode,
          reference,
          workspaceId,
          deploymentId,
          apply,
          config,
        }),
      ),
    );
  } finally {
    await db.end();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  main().catch((error) => {
    console.error(
      error instanceof ApprovalError
        ? error.message
        : 'Managed Deepgram command failed. Check operator configuration, database identity and schema.',
    );
    process.exitCode = 1;
  });

import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import pg from 'pg';

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const reference = /^[A-Za-z0-9][A-Za-z0-9._-]{2,119}$/;
const fingerprint = (value) => createHash('sha256').update(value).digest('hex');
class OperatorError extends Error {}

function requireReview(condition, message) {
  if (!condition) throw new OperatorError(message);
}

function checkFields(config, fields) {
  requireReview(
    config &&
      typeof config === 'object' &&
      Object.keys(config).length === fields.length &&
      fields.every((field) => Object.hasOwn(config, field)),
    'Review JSON has missing or unexpected fields.',
  );
}

function integer(config, field, min, max) {
  const value = config[field];
  requireReview(Number.isSafeInteger(value) && value >= min && value <= max, `Invalid ${field}.`);
}

export async function configureAssistantProvider(
  db,
  { action, deployment, approval, config, apply },
) {
  await db.query(apply ? 'BEGIN' : 'BEGIN READ ONLY');
  try {
    const audit = approval ? fingerprint(approval) : null;
    if (action === 'deploy') {
      checkFields(config, [
        'projectId',
        'model',
        'entitlementReference',
        'pricingVersion',
        'inputRate',
        'outputRate',
        'maxInputBytes',
        'maxOutputTokens',
        'maxRequests',
        'budgetMicroUsd',
        'expiresAt',
        'speechModel',
        'speechRate',
      ]);
      requireReview(
        typeof config.projectId === 'string' &&
          /^proj_[A-Za-z0-9_-]{1,95}$/.test(config.projectId) &&
          typeof config.model === 'string' &&
          /^[a-z0-9][a-z0-9._-]{0,99}$/.test(config.model) &&
          typeof config.entitlementReference === 'string' &&
          reference.test(config.entitlementReference) &&
          typeof config.pricingVersion === 'string' &&
          reference.test(config.pricingVersion) &&
          config.pricingVersion.length <= 100,
        'Confirm the exact scoped project, model, entitlement reference and tariff.',
      );
      const expires = Date.parse(config.expiresAt);
      requireReview(
        typeof config.expiresAt === 'string' &&
          /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(config.expiresAt) &&
          expires > Date.now() &&
          expires <= Date.now() + 366 * 86400000,
        'Supply a future UTC expiry within 366 days.',
      );
      integer(config, 'inputRate', 1, 1000000000);
      integer(config, 'outputRate', 1, 1000000000);
      integer(config, 'maxInputBytes', 1024, 32000);
      integer(config, 'maxOutputTokens', 16, 8192);
      integer(config, 'maxRequests', 1, 100000);
      integer(config, 'budgetMicroUsd', 1, 2147483647);
      requireReview(
        (config.speechModel === null && config.speechRate === null) ||
          (typeof config.speechModel === 'string' &&
            /^flux-[a-z0-9-]+-(en|hi)$/.test(config.speechModel) &&
            config.speechModel.length <= 100 &&
            Number.isSafeInteger(config.speechRate) &&
            config.speechRate >= 1 &&
            config.speechRate <= 1000000000),
        'Supply the reviewed India Flux voice and character tariff together, or use null for both.',
      );
      const reservation = Math.ceil(
        ((config.maxInputBytes + 1024) * config.inputRate +
          config.maxOutputTokens * config.outputRate) /
          1000000,
      );
      requireReview(
        config.budgetMicroUsd >= reservation,
        'The budget cannot cover one reservation.',
      );
      const id = apply ? randomUUID() : null;
      if (apply)
        await db.query(
          `INSERT INTO assistant_provider_deployments
            (id,project_id,model,approval_reference,entitlement_reference,pricing_version,
             input_rate,output_rate,max_input_bytes,max_output_tokens,max_requests,budget_micro_usd,expires_at,speech_model,speech_rate)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
          [
            id,
            config.projectId,
            config.model,
            audit,
            fingerprint(config.entitlementReference),
            config.pricingVersion,
            config.inputRate,
            config.outputRate,
            config.maxInputBytes,
            config.maxOutputTokens,
            config.maxRequests,
            config.budgetMicroUsd,
            config.expiresAt,
            config.speechModel,
            config.speechRate,
          ],
        );
      await db.query('COMMIT');
      return {
        action,
        applied: apply,
        deploymentId: id,
        region: 'global',
        projectId: config.projectId,
        model: config.model,
        speechModel: config.speechModel,
        expiresAt: config.expiresAt,
        maxRequests: config.maxRequests,
        budgetMicroUsd: config.budgetMicroUsd,
        worstCaseMicroUsd: reservation,
      };
    }

    const {
      rows: [current],
    } = await db.query(
      `SELECT *, revoked_at IS NULL AND expires_at>clock_timestamp() AS active
        FROM assistant_provider_deployments WHERE id=$1 ${apply ? 'FOR UPDATE' : ''}`,
      [deployment],
    );
    requireReview(current, 'Deployment revision unavailable.');
    let summary;
    if (action === 'prepare-policy') {
      requireReview(current.active, 'Deployment revision is inactive.');
      checkFields(config, [
        'workspaceId',
        'meetingId',
        'policyVersion',
        'notice',
        'retentionSeconds',
        'speechAllowed',
        'proactiveAllowed',
      ]);
      requireReview(
        uuid.test(config.workspaceId ?? '') &&
          uuid.test(config.meetingId ?? '') &&
          typeof config.policyVersion === 'string' &&
          /^APPROVED-GLOBAL-[A-Za-z0-9_-]{1,87}$/.test(config.policyVersion) &&
          typeof config.notice === 'string' &&
          config.notice.trim().length >= 20 &&
          config.notice.length <= 4000 &&
          typeof config.speechAllowed === 'boolean' &&
          typeof config.proactiveAllowed === 'boolean' &&
          (!config.speechAllowed || current.speech_model) &&
          (!config.proactiveAllowed || config.speechAllowed),
        'Supply the global processing notice, notice and separately approved purposes.',
      );
      integer(config, 'retentionSeconds', 60, 86400);
      const {
        rows: [workspace],
      } = await db.query(
        `SELECT w.id FROM workspaces w JOIN meetings m ON m.workspace_id=w.id
         WHERE w.id=$1 AND m.id=$2 AND w.closed_at IS NULL
         AND NOT EXISTS(SELECT 1 FROM knowledge_governance_policies p WHERE p.workspace_id=w.id)`,
        [config.workspaceId, config.meetingId],
      );
      requireReview(workspace, 'Use a dedicated workspace without an existing governance policy.');
      if (apply)
        await db.query(
          `INSERT INTO knowledge_governance_policies
            (workspace_id,version,approval_reference,notice,public_ai_provider_id,public_ai_max_age_seconds,approval_scope)
           VALUES($1,$2,$3,$4,'openai',$5,$6::jsonb)`,
          [
            config.workspaceId,
            config.policyVersion,
            `openai-global:${audit}`,
            config.notice,
            config.retentionSeconds,
            JSON.stringify({
              publicAiAllowed: true,
              publicAiVoiceAllowed: config.speechAllowed,
              publicAiMaxAgeSeconds: config.retentionSeconds,
              proactiveFacilitationAllowed: config.proactiveAllowed,
            }),
          ],
        );
      summary = {
        workspaceId: config.workspaceId,
        meetingId: config.meetingId,
        policyVersion: config.policyVersion,
      };
    } else if (action === 'grant') {
      requireReview(current.active, 'Deployment revision is inactive.');
      checkFields(config, [
        'workspaceId',
        'meetingId',
        'policyVersion',
        'maxRequests',
        'budgetMicroUsd',
        'meetingMicroUsd',
        'userMicroUsd',
        'speechAllowed',
      ]);
      requireReview(
        uuid.test(config.workspaceId ?? '') &&
          uuid.test(config.meetingId ?? '') &&
          typeof config.policyVersion === 'string' &&
          /^APPROVED-[A-Za-z0-9_-]{1,91}$/.test(config.policyVersion),
        'Provide the exact reviewed workspace, meeting and policy version.',
      );
      integer(config, 'maxRequests', 1, current.max_requests);
      integer(config, 'budgetMicroUsd', 1, current.budget_micro_usd);
      integer(config, 'meetingMicroUsd', 1, config.budgetMicroUsd);
      integer(config, 'userMicroUsd', 1, config.meetingMicroUsd);
      requireReview(
        typeof config.speechAllowed === 'boolean' &&
          (!config.speechAllowed || current.speech_model),
        'Voice requires a separate grant and reviewed India Flux configuration.',
      );
      const reservation = Math.ceil(
        ((current.max_input_bytes + 1024) * current.input_rate +
          current.max_output_tokens * current.output_rate) /
          1000000,
      );
      requireReview(config.userMicroUsd >= reservation, 'All grants must cover one reservation.');
      const {
        rows: [policy],
      } = await db.query(
        `SELECT p.approval_reference
         FROM knowledge_governance_policies p JOIN meetings m ON m.workspace_id=p.workspace_id
         JOIN workspaces w ON w.id=p.workspace_id AND w.closed_at IS NULL
         WHERE p.workspace_id=$1 AND m.id=$2 AND p.version=$3 AND p.public_ai_provider_id='openai'
         AND p.approval_scope->'publicAiAllowed'='true'::jsonb
         AND (NOT $5::boolean OR p.approval_scope->'publicAiVoiceAllowed'='true'::jsonb)
         AND NOT EXISTS(SELECT 1 FROM assistant_provider_grants g WHERE g.deployment_id=$4 AND g.workspace_id=p.workspace_id)`,
        [
          config.workspaceId,
          config.meetingId,
          config.policyVersion,
          deployment,
          config.speechAllowed,
        ],
      );
      requireReview(
        policy,
        'Install the reviewed OpenAI workspace policy for this meeting before granting access.',
      );
      if (apply)
        await db.query(
          `INSERT INTO assistant_provider_grants
            (deployment_id,workspace_id,meeting_id,policy_reference,approval_reference,
             max_requests,budget_micro_usd,meeting_micro_usd,user_micro_usd,speech_allowed)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
          [
            deployment,
            config.workspaceId,
            config.meetingId,
            policy.approval_reference,
            audit,
            config.maxRequests,
            config.budgetMicroUsd,
            config.meetingMicroUsd,
            config.userMicroUsd,
            config.speechAllowed,
          ],
        );
      summary = {
        workspaceId: config.workspaceId,
        meetingId: config.meetingId,
        policyVersion: config.policyVersion,
        maxRequests: config.maxRequests,
        budgetMicroUsd: config.budgetMicroUsd,
        meetingMicroUsd: config.meetingMicroUsd,
        userMicroUsd: config.userMicroUsd,
        speechAllowed: config.speechAllowed,
      };
    } else if (action === 'revoke-grant') {
      checkFields(config, ['workspaceId']);
      requireReview(uuid.test(config.workspaceId ?? ''), 'Provide the workspace UUID to revoke.');
      const {
        rows: [grant],
      } = await db.query(
        'SELECT revoked_at FROM assistant_provider_grants WHERE deployment_id=$1 AND workspace_id=$2',
        [deployment, config.workspaceId],
      );
      requireReview(grant, 'Workspace grant is unavailable.');
      if (apply)
        await db.query(
          `UPDATE assistant_provider_grants SET revoked_at=COALESCE(revoked_at,clock_timestamp()),
           revocation_reference=COALESCE(revocation_reference,$3)
           WHERE deployment_id=$1 AND workspace_id=$2`,
          [deployment, config.workspaceId, audit],
        );
      summary = { workspaceId: config.workspaceId, active: !apply && !grant.revoked_at };
    } else if (action === 'revoke') {
      if (apply)
        await db.query(
          `UPDATE assistant_provider_deployments SET revoked_at=COALESCE(revoked_at,clock_timestamp()),
           revocation_reference=COALESCE(revocation_reference,$2) WHERE id=$1`,
          [deployment, audit],
        );
      summary = { active: apply ? false : current.active };
    } else {
      if (apply)
        await db.query(
          `UPDATE assistant_provider_reservations SET status='EXPIRED',settled_at=clock_timestamp()
           WHERE deployment_id=$1 AND status='RESERVED' AND expires_at<=clock_timestamp()`,
          [deployment],
        );
      const { rows: usage } = await db.query(
        `SELECT status,count(*)::integer AS requests,sum(charged_micro_usd)::text AS "chargedMicroUsd"
         FROM assistant_provider_reservations WHERE deployment_id=$1 GROUP BY status ORDER BY status`,
        [deployment],
      );
      summary = { active: current.active, expiresAt: current.expires_at, usage };
    }
    await db.query('COMMIT');
    return { action, applied: apply, deploymentId: deployment, approval: audit, ...summary };
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
}

async function main() {
  const [action, ...args] = process.argv.slice(2);
  if (action === '--help') {
    console.info(
      'Commands: deploy --approval REF --config FILE, prepare-policy, grant or revoke-grant --deployment ID --approval REF --config FILE, revoke or recover --deployment ID --approval REF, status --deployment ID. Mutations preview unless --apply is supplied.',
    );
    return;
  }
  requireReview(
    ['deploy', 'prepare-policy', 'grant', 'revoke', 'revoke-grant', 'status', 'recover'].includes(
      action,
    ),
    'Choose a supported command.',
  );
  const { values } = parseArgs({
    args,
    options: {
      deployment: { type: 'string' },
      approval: { type: 'string' },
      config: { type: 'string' },
      apply: { type: 'boolean', default: false },
    },
  });
  requireReview(
    (action === 'deploy' ? !values.deployment : uuid.test(values.deployment ?? '')) &&
      ['deploy', 'prepare-policy', 'grant', 'revoke-grant'].includes(action) ===
        Boolean(values.config) &&
      (action === 'status'
        ? !values.apply && !values.approval
        : reference.test(values.approval ?? '')),
    'Invalid deployment, review reference or configuration arguments.',
  );
  const url = new URL(process.env.ASSISTANT_OPERATOR_DATABASE_URL ?? '');
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  requireReview(
    ['postgresql:', 'postgres:'].includes(url.protocol) &&
      !url.hash &&
      (loopback
        ? decodeURIComponent(url.pathname).endsWith('_test')
        : process.env.NODE_ENV === 'production' &&
          url.searchParams.get('sslmode') === 'verify-full'),
    'Use a disposable loopback test database or a reviewed production operator connection with verified TLS.',
  );
  const db = new pg.Client({
    connectionString: url.toString(),
    connectionTimeoutMillis: 5000,
    statement_timeout: 10000,
  });
  try {
    await db.connect();
    const {
      rows: [identity],
    } = await db.query(
      `SELECT current_user=session_user AND pg_has_role(current_user,relowner,'USAGE') AS can_operate
       FROM pg_class WHERE oid='public.assistant_provider_deployments'::regclass`,
    );
    requireReview(identity?.can_operate, 'Use the authorized database operator identity.');
    const config = values.config ? JSON.parse(await readFile(values.config, 'utf8')) : undefined;
    const result = await configureAssistantProvider(db, { action, ...values, config });
    console.info(JSON.stringify(result));
  } finally {
    await db.end();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  main().catch((error) => {
    console.error(
      error instanceof OperatorError ? error.message : 'Assistant operator command failed.',
    );
    process.exitCode = 1;
  });

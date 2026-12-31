import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import pg from 'pg';

const configuration = 'openai-small-1536-v1';
const model = 'text-embedding-3-small';
const ref = /^[A-Za-z0-9][A-Za-z0-9._-]{2,99}$/;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const digest = (value) => createHash('sha256').update(value).digest('hex');
class ReviewError extends Error {}

function requireReview(test, message) {
  if (!test) throw new ReviewError(message);
}

function exactFields(input, keys) {
  requireReview(
    input &&
      Object.keys(input).length === keys.length &&
      keys.every((key) => Object.hasOwn(input, key)),
    'Use exactly the documented review fields.',
  );
  return Object.fromEntries(keys.map((key) => [key, input[key]]));
}

function budget(input, limit) {
  return Number.isSafeInteger(input) && input >= 1 && input <= limit;
}

function utc(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(value)
    ? Date.parse(value)
    : NaN;
}

function deploymentPlan(input) {
  const plan = exactFields(input, [
    'region',
    'projectId',
    'transferReview',
    'retentionReview',
    'notice',
    'expiresAt',
    'pricingVersion',
    'pricingReference',
    'pricingEffectiveAt',
    'microUsdPerMillionTokens',
    'dailyMicroUsd',
    'monthlyMicroUsd',
  ]);
  const now = Date.now();
  requireReview(
    ['us', 'eu', 'global'].includes(plan.region) &&
      typeof plan.projectId === 'string' &&
      /^proj_[A-Za-z0-9_-]{1,95}$/.test(plan.projectId) &&
      [plan.transferReview, plan.retentionReview, plan.pricingVersion, plan.pricingReference].every(
        (value) => typeof value === 'string' && ref.test(value),
      ),
    'Supply a confirmed project, regional transfer review, retention review and tariff references.',
  );
  requireReview(
    typeof plan.notice === 'string' &&
      plan.notice.trim().length >= 40 &&
      plan.notice.length <= 4000 &&
      utc(plan.expiresAt) > now &&
      utc(plan.expiresAt) <= now + 366 * 86_400_000 &&
      utc(plan.pricingEffectiveAt) <= now,
    'Supply an approved notice, an effective UTC tariff and a future UTC expiry within 366 days.',
  );
  requireReview(
    budget(plan.microUsdPerMillionTokens, 1_000_000_000) &&
      budget(plan.monthlyMicroUsd, 2_147_483_647) &&
      budget(plan.dailyMicroUsd, plan.monthlyMicroUsd) &&
      plan.dailyMicroUsd >= Math.ceil((32_000 * plan.microUsdPerMillionTokens) / 1_000_000),
    'Budgets must cover a full bounded batch and the day ceiling must fit the month.',
  );
  return plan;
}

function workspacePlan(input, current) {
  const plan = exactFields(input, ['queriesAllowed', 'dailyMicroUsd', 'monthlyMicroUsd']);
  requireReview(
    typeof plan.queriesAllowed === 'boolean' &&
      budget(plan.monthlyMicroUsd, Number(current.monthly_micro_usd)) &&
      budget(plan.dailyMicroUsd, Math.min(plan.monthlyMicroUsd, Number(current.daily_micro_usd))) &&
      plan.dailyMicroUsd >=
        Math.ceil((32_000 * Number(current.micro_usd_per_million_tokens)) / 1_000_000),
    'Use an explicit query scope and bounded workspace budgets covering one batch.',
  );
  return plan;
}

export async function configureEmbeddingProvider(db, command) {
  const { action, approval, config, apply, workspaceId, policyVersion, confirm } = command;
  await db.query(apply ? 'BEGIN' : 'BEGIN READ ONLY');
  try {
    if (apply)
      await db.query("SELECT pg_advisory_xact_lock(hashtextextended('embedding-budget:'||$1,0))", [
        configuration,
      ]);
    const {
      rows: [current],
    } = await db.query(
      `SELECT *, enabled AND (expires_at IS NULL OR expires_at > statement_timestamp()) AS active
       FROM embedding_configurations WHERE id=$1`,
      [configuration],
    );
    const result = {
      action,
      configuration,
      provider: 'openai',
      model,
      dimensions: 1536,
      applied: false,
    };
    if (action === 'status') {
      const {
        rows: [grants],
      } = await db.query(
        `SELECT count(*)::int AS "currentWorkspaceGrants" FROM embedding_workspace_policies p
         JOIN workspaces w ON w.id=p.workspace_id AND w.closed_at IS NULL
         WHERE p.configuration_id=$1 AND p.revoked_at IS NULL AND p.policy_version IS NOT DISTINCT FROM $2
           AND ($3::uuid IS NULL OR p.workspace_id=$3)`,
        [
          configuration,
          current?.processing_region ? current.approved_policy_version : null,
          workspaceId ?? null,
        ],
      );
      const { rows: audit } = await db.query(
        `SELECT event_type AS action, target_id AS "targetId", occurred_at AS "occurredAt", reason_code AS "reviewFingerprint"
         FROM security_events WHERE event_type IN
          ('embedding.operator.deploy','embedding.operator.grant','embedding.operator.revoke-deployment','embedding.operator.revoke-workspace')
         AND ($1::uuid IS NULL OR target_id=$1) ORDER BY occurred_at DESC LIMIT 15`,
        [workspaceId ?? null],
      );
      Object.assign(result, grants, {
        audit,
        status: !current
          ? 'AWAITING_DEPLOYMENT_AUTHORIZATION'
          : !current.active
            ? 'INACTIVE'
            : !grants.currentWorkspaceGrants
              ? 'AWAITING_WORKSPACE_AUTHORIZATION'
              : 'APPROVED',
        policyVersion: current?.approved_policy_version ?? null,
        inactiveReason:
          current && !current.active ? (current.enabled ? 'EXPIRED' : 'REVOKED_OR_DISABLED') : null,
        region: current?.processing_region ?? null,
        projectId: current?.provider_project_id ?? null,
        expiresAt: current?.expires_at ?? null,
        dailyMicroUsd: current?.daily_micro_usd ?? null,
        monthlyMicroUsd: current?.monthly_micro_usd ?? null,
        providerAccess: 'UNVERIFIED',
      });
      await db.query('COMMIT');
      return result;
    }

    requireReview(
      typeof approval === 'string' && ref.test(approval),
      'Supply the recorded review reference.',
    );
    const approvalHash = digest(approval.toUpperCase());
    const reason = 'EMB_' + approvalHash.slice(0, 60).toUpperCase();
    const target = workspaceId ?? null;
    let plan = null;
    let existingGrant;
    if (action === 'deploy') {
      plan = deploymentPlan(config);
      Object.assign(result, plan);
      requireReview(
        !current?.active || current.review_hash,
        'The existing approval is still active. Inspect its status before making a material change.',
      );
    } else {
      requireReview(
        current && policyVersion === current.approved_policy_version,
        'Specify the exact recorded deployment policy version.',
      );
      Object.assign(result, { policyVersion, workspaceId });
      if (action === 'grant' || action === 'revoke-workspace') {
        requireReview(uuid.test(workspaceId ?? ''), 'Supply the exact reviewed workspace UUID.');
        const {
          rows: [workspace],
        } = await db.query('SELECT id FROM workspaces WHERE id=$1 AND closed_at IS NULL', [
          workspaceId,
        ]);
        const {
          rows: [grant],
        } = await db.query(
          'SELECT * FROM embedding_workspace_policies WHERE configuration_id=$1 AND workspace_id=$2',
          [configuration, workspaceId],
        );
        existingGrant = grant;
        if (action === 'grant') {
          requireReview(
            workspace && current.active && current.processing_region,
            'The workspace and reviewed regional deployment must be active.',
          );
          plan = workspacePlan(config, current);
          Object.assign(result, plan);
        }
      }
    }
    const planHash = digest(JSON.stringify({ action, plan, target, policyVersion, approvalHash }));
    result.planHash = planHash;
    if (action === 'deploy' && current?.active) {
      requireReview(
        current.review_hash === planHash,
        'Revoke the active deployment before changing its reviewed scope.',
      );
      result.policyVersion = current.approved_policy_version;
      result.alreadyApplied = true;
    } else if (
      action === 'grant' &&
      existingGrant?.policy_version === policyVersion &&
      !existingGrant.revoked_at
    ) {
      requireReview(
        existingGrant.approval_reference === approvalHash &&
          existingGrant.queries_allowed === plan.queriesAllowed &&
          Number(existingGrant.daily_micro_usd) === plan.dailyMicroUsd &&
          Number(existingGrant.monthly_micro_usd) === plan.monthlyMicroUsd,
        'Revoke the active workspace grant before changing its reviewed scope.',
      );
      result.alreadyApplied = true;
    } else if (
      (action === 'revoke-deployment' && !current.enabled) ||
      (action === 'revoke-workspace' && existingGrant?.revoked_at)
    ) {
      result.alreadyApplied = true;
    }

    if (apply && !result.alreadyApplied) {
      requireReview(confirm === planHash, 'Apply requires the exact preview planHash.');
      const used = await db.query('SELECT 1 FROM security_events WHERE reason_code=$1 LIMIT 1', [
        reason,
      ]);
      requireReview(!used.rowCount, 'This review reference has already been used.');
      if (action === 'deploy') {
        requireReview(
          command.transferAuthorized === true,
          'Apply requires explicit authorization of the reviewed cross-border transfer.',
        );
        const generated = `APPROVED-${plan.region.toUpperCase()}-${randomUUID()}`;
        await db.query(
          `INSERT INTO embedding_configurations
           (id,enabled,approved_policy_version,approval_reference,processing_notice,pricing_version,
            pricing_effective_at,pricing_reference,micro_usd_per_million_tokens,daily_micro_usd,monthly_micro_usd,
            processing_region,provider_project_id,expires_at,review_hash,retention_reference)
           VALUES($1,true,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
           ON CONFLICT(id) DO UPDATE SET enabled=true,approved_policy_version=EXCLUDED.approved_policy_version,
            approval_reference=EXCLUDED.approval_reference,processing_notice=EXCLUDED.processing_notice,
            pricing_version=EXCLUDED.pricing_version,pricing_effective_at=EXCLUDED.pricing_effective_at,
            pricing_reference=EXCLUDED.pricing_reference,micro_usd_per_million_tokens=EXCLUDED.micro_usd_per_million_tokens,
            daily_micro_usd=EXCLUDED.daily_micro_usd,monthly_micro_usd=EXCLUDED.monthly_micro_usd,
            processing_region=EXCLUDED.processing_region,provider_project_id=EXCLUDED.provider_project_id,
            expires_at=EXCLUDED.expires_at,review_hash=EXCLUDED.review_hash,retention_reference=EXCLUDED.retention_reference`,
          [
            configuration,
            generated,
            approvalHash,
            plan.notice,
            plan.pricingVersion,
            plan.pricingEffectiveAt,
            plan.pricingReference,
            plan.microUsdPerMillionTokens,
            plan.dailyMicroUsd,
            plan.monthlyMicroUsd,
            plan.region,
            plan.projectId,
            plan.expiresAt,
            planHash,
            digest(plan.retentionReview),
          ],
        );
        result.policyVersion = generated;
        result.worker = {
          EMBEDDING_OPENAI_REGION: plan.region,
          EMBEDDING_OPENAI_PROJECT_ID: plan.projectId,
          EMBEDDING_APPROVED_POLICY_VERSION: generated,
        };
      } else if (action === 'grant') {
        requireReview(
          command.transferAuthorized === true,
          'Apply requires authorization of this workspace transfer scope.',
        );
        await db.query(
          `INSERT INTO embedding_workspace_policies
           (workspace_id,configuration_id,approval_reference,queries_allowed,daily_micro_usd,monthly_micro_usd,policy_version)
           VALUES($1,$2,$3,$4,$5,$6,$7)
           ON CONFLICT(workspace_id,configuration_id) DO UPDATE SET approval_reference=EXCLUDED.approval_reference,
            queries_allowed=EXCLUDED.queries_allowed,daily_micro_usd=EXCLUDED.daily_micro_usd,
            monthly_micro_usd=EXCLUDED.monthly_micro_usd,policy_version=EXCLUDED.policy_version,revoked_at=NULL`,
          [
            workspaceId,
            configuration,
            approvalHash,
            plan.queriesAllowed,
            plan.dailyMicroUsd,
            plan.monthlyMicroUsd,
            policyVersion,
          ],
        );
      } else if (action === 'revoke-deployment') {
        await db.query('UPDATE embedding_configurations SET enabled=false WHERE id=$1', [
          configuration,
        ]);
      } else {
        requireReview(existingGrant, 'The workspace grant does not exist.');
        await db.query(
          'UPDATE embedding_workspace_policies SET revoked_at=clock_timestamp() WHERE configuration_id=$1 AND workspace_id=$2',
          [configuration, workspaceId],
        );
      }
      const revision = result.policyVersion?.slice(-36);
      const auditTarget = target ?? (uuid.test(revision ?? '') ? revision : randomUUID());
      await db.query(
        `INSERT INTO security_events(event_type,actor_type,target_type,target_id,outcome,request_id,reason_code)
         VALUES($1,'SYSTEM',$2,$3,'SUCCESS',$4,$5)`,
        [
          'embedding.operator.' + action,
          target ? 'WORKSPACE' : 'EMBEDDING_CONFIGURATION',
          auditTarget,
          randomUUID(),
          reason,
        ],
      );
      result.applied = true;
    }
    await db.query('COMMIT');
    return result;
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
}

async function main() {
  const [action, ...args] = process.argv.slice(2);
  const allowed = {
    status: ['workspace'],
    deploy: ['config', 'approval', 'confirm', 'authorize-transfer', 'apply'],
    grant: ['config', 'approval', 'policy', 'workspace', 'confirm', 'authorize-transfer', 'apply'],
    'revoke-deployment': ['approval', 'policy', 'confirm', 'apply'],
    'revoke-workspace': ['approval', 'policy', 'workspace', 'confirm', 'apply'],
  };
  if (action === '--help') {
    console.info(
      'Use status, deploy, grant, revoke-workspace or revoke-deployment. See docs/setup/embedding-activation.md.',
    );
    return;
  }
  const { values: flags } = parseArgs({
    args,
    options: {
      mode: { type: 'string' },
      workspace: { type: 'string' },
      policy: { type: 'string' },
      config: { type: 'string' },
      approval: { type: 'string' },
      confirm: { type: 'string' },
      apply: { type: 'boolean' },
      'authorize-transfer': { type: 'boolean' },
    },
  });
  requireReview(
    Object.hasOwn(allowed, action) &&
      (flags.mode === 'local' || flags.mode === 'production') &&
      Object.keys(flags).every((key) => key === 'mode' || allowed[action].includes(key)),
    'Choose a supported action and --mode local or production.',
  );
  requireReview(!flags.workspace || uuid.test(flags.workspace), 'Invalid workspace UUID.');
  const local = flags.mode === 'local';
  const url = new URL(
    (local ? process.env.MIGRATION_DATABASE_URL : process.env.EMBEDDING_OPERATOR_DATABASE_URL) ??
      '',
  );
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  requireReview(
    ['postgresql:', 'postgres:'].includes(url.protocol) &&
      !url.hash &&
      (local
        ? process.env.NODE_ENV === 'development' &&
          loopback &&
          url.port === '5433' &&
          url.pathname === '/vaartiva' &&
          url.username === 'vaartiva_local' &&
          !url.search
        : process.env.NODE_ENV === 'production' &&
          !loopback &&
          url.searchParams.get('sslmode') === 'verify-full'),
    'Use the canonical local database or a separate production operator connection with verified TLS.',
  );
  const db = new pg.Client({
    connectionString: url.toString(),
    connectionTimeoutMillis: 4000,
    statement_timeout: 8000,
  });
  try {
    await db.connect();
    const {
      rows: [identity],
    } = await db.query(
      `SELECT current_user=session_user AND count(*)=2 AND bool_and(pg_has_role(current_user,relowner,'USAGE')) AS operator
       FROM pg_class WHERE oid IN(to_regclass('public.embedding_configurations'),to_regclass('public.embedding_workspace_policies'))`,
    );
    requireReview(identity?.operator, 'Connect as the authorized embedding configuration owner.');
    const result = await configureEmbeddingProvider(db, {
      action,
      apply: flags.apply,
      approval: flags.approval,
      workspaceId: flags.workspace,
      policyVersion: flags.policy,
      confirm: flags.confirm,
      transferAuthorized: flags['authorize-transfer'],
      config: flags.config && JSON.parse(await readFile(flags.config, 'utf8')),
    });
    console.info(JSON.stringify(result, null, 2));
  } finally {
    await db.end();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  main().catch((error) => {
    console.error(
      error instanceof ReviewError
        ? error.message
        : 'Embedding operator command failed. Check database identity, migration and review JSON.',
    );
    process.exitCode = 1;
  });

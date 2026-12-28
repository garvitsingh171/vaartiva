import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

// Deployment tooling only. The HTTP runtime never receives this connection.
// No external provider, operator user role, or participant consent is provisioned.
export function localAiDeploymentConfig(environment) {
  const authorization = environment.AI_LOCAL_SYNTHETIC_AUTHORIZATION ?? 'disabled';
  let url;
  try {
    url = new URL(environment.MIGRATION_DATABASE_URL ?? '');
  } catch {
    throw new Error('A canonical local migration target is required.');
  }
  if (
    !['postgres:', 'postgresql:'].includes(url.protocol) ||
    !['localhost', '127.0.0.1', '[::1]', 'postgres'].includes(url.hostname) ||
    decodeURIComponent(url.pathname) !== '/vaartiva' ||
    url.username !== 'vaartiva_local' ||
    (url.hostname === 'postgres' && url.port !== '5432') ||
    (environment.NODE_ENV ?? 'development') !== 'development' ||
    !['disabled', 'local-synthetic-only'].includes(authorization)
  )
    throw new Error('Local AI deployment tooling requires the canonical local migration target.');
  const enabled = authorization === 'local-synthetic-only';
  const rawAge = environment.AI_LOCAL_SYNTHETIC_MAX_AGE_SECONDS ?? '';
  const age = Number(rawAge);
  if (
    enabled &&
    (environment.ASSISTANT_PROVIDER !== 'mock' ||
      !/^[0-9]+$/.test(rawAge) ||
      !Number.isSafeInteger(age) ||
      age < 60 ||
      age > 86400)
  )
    throw new Error(
      'Local authorization requires mock and an explicit 60–86400 second retention limit.',
    );
  return { url, enabled, age };
}

// Takes a deployment-owned connection; tested on disposable databases. Request
// handlers never import this script or receive a migration connection.
export async function configureLocalAi(db, { enabled, age }) {
  try {
    await db.query('BEGIN');
    if (enabled) {
      await db.query(
        `INSERT INTO ai_deployment_authorizations(id,max_age_seconds) VALUES('local-synthetic',$1)
         ON CONFLICT(id) DO UPDATE SET max_age_seconds=EXCLUDED.max_age_seconds,
         authorized_at=clock_timestamp(),revoked_at=NULL`,
        [age],
      );
      await lockSyntheticPolicies(db);
      // A tighter deployment limit also restricts existing synthetic policies.
      // Increasing it never silently broadens an existing approved scope.
      await db.query(
        `UPDATE knowledge_governance_policies SET
         public_ai_max_age_seconds=LEAST(public_ai_max_age_seconds,$1),
         approval_scope=jsonb_set(approval_scope,'{publicAiMaxAgeSeconds}',to_jsonb($1::integer)),
         version='APPROVED-local-limit-'||gen_random_uuid()::text
         WHERE approval_reference LIKE 'local-synthetic:%'
         AND (approval_scope->>'publicAiMaxAgeSeconds')::integer>$1`,
        [age],
      );
    } else {
      await db.query(
        "UPDATE ai_deployment_authorizations SET revoked_at=clock_timestamp() WHERE id='local-synthetic' AND revoked_at IS NULL",
      );
      await lockSyntheticPolicies(db);
      await db.query(
        `UPDATE knowledge_governance_policies SET public_ai_allowed=false,public_ai_voice_allowed=false
         WHERE approval_reference LIKE 'local-synthetic:%' AND (public_ai_allowed OR public_ai_voice_allowed)`,
      );
    }
    await db.query('COMMIT');
  } catch {
    await db.query('ROLLBACK').catch(() => undefined);
    throw new Error('Local AI deployment configuration failed; inspect the local migration state.');
  }
}

async function lockSyntheticPolicies(db) {
  // The authorization row is locked first. In-flight owner saves finish before
  // revocation, and new saves cannot insert a policy after this snapshot.
  await db.query(`SELECT w.id FROM workspaces w JOIN knowledge_governance_policies p ON p.workspace_id=w.id
    WHERE p.approval_reference LIKE 'local-synthetic:%' ORDER BY w.id FOR UPDATE OF w`);
  await db.query(`SELECT s.id FROM meeting_media_sessions s JOIN knowledge_governance_policies p ON p.workspace_id=s.workspace_id
    WHERE p.approval_reference LIKE 'local-synthetic:%' AND s.ended_at IS NULL ORDER BY s.id FOR UPDATE OF s`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const config = localAiDeploymentConfig(process.env);
  if (process.argv.includes('--migrate')) {
    const migration = spawnSync('bun', ['run', 'migrate:deploy'], { stdio: 'inherit' });
    if (migration.status !== 0) process.exit(migration.status ?? 1);
  }
  const db = new pg.Client({ connectionString: config.url.toString() });
  try {
    await db.connect();
    await configureLocalAi(db, config);
    console.info(
      config.enabled
        ? 'Local synthetic eligibility configured within the explicit retention limit.'
        : 'Local synthetic eligibility disabled.',
    );
  } catch {
    throw new Error('Local AI deployment configuration failed; inspect the local migration state.');
  } finally {
    await db.end();
  }
}

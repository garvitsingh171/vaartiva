import pg from 'pg';
import { parseMaintenanceEnvironment } from '../src/config/env.js';
import { createObjectStorageClient } from '../src/integrations/object-storage/client.js';
import {
  cleanOneExpiredExport,
  processOneExport,
} from '../src/modules/privacy/export-processor.js';

function batchLimit(args: string[]): number {
  const raw = args.find((arg) => arg.startsWith('--batch='))?.slice('--batch='.length) ?? '10';
  if (!/^[1-9]\d*$/.test(raw) || Number(raw) > 50) throw new Error('Batch must be 1 through 50.');
  return Number(raw);
}

function availabilitySeconds(environment: NodeJS.ProcessEnv): number {
  const raw =
    environment.EXPORT_ARTIFACT_TTL_SECONDS ??
    (environment.NODE_ENV === 'production' ? '' : '86400');
  if (!/^[1-9]\d*$/.test(raw) || Number(raw) < 60 || Number(raw) > 86400) {
    throw new Error('EXPORT_ARTIFACT_TTL_SECONDS must be 60 through 86400.');
  }
  if (
    environment.NODE_ENV === 'production' &&
    !/^APPROVED-[A-Za-z0-9.-]{1,60}$/.test(environment.EXPORT_RETENTION_POLICY_VERSION ?? '')
  ) {
    throw new Error('Production export processing requires an approved policy version.');
  }
  return Number(raw);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.some((arg) => !arg.startsWith('--batch=') && arg !== '--cleanup-only')) {
    throw new Error('Supported options: --batch=1..50 and --cleanup-only.');
  }
  const url = process.env.PRIVACY_DATABASE_URL;
  if (!url) throw new Error('PRIVACY_DATABASE_URL is required.');
  const parsed = new URL(url);
  if (
    !['postgresql:', 'postgres:'].includes(parsed.protocol) ||
    !parsed.hostname ||
    !parsed.pathname.slice(1)
  )
    throw new Error('PRIVACY_DATABASE_URL must identify PostgreSQL.');
  const config = parseMaintenanceEnvironment().objectStorage;
  if (!config) throw new Error('Private object storage is required for export processing.');
  const ttl = availabilitySeconds(process.env);
  const pool = new pg.Pool({
    connectionString: url,
    max: 2,
    connectionTimeoutMillis: 5_000,
    statement_timeout: 10_000,
  });
  const storage = createObjectStorageClient(config);
  try {
    const role = await pool.query<{
      privacy: boolean;
      app: boolean;
      auth: boolean;
      elevated: boolean;
      direct_read: boolean;
    }>(`
      SELECT pg_has_role(current_user,'vaartiva_privacy','member') AS privacy,
        pg_has_role(current_user,'vaartiva_app','member') AS app,
        pg_has_role(current_user,'vaartiva_auth','member') AS auth,
        (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb) AS elevated,
        has_table_privilege(current_user,'public.users','SELECT') AS direct_read
      FROM pg_roles WHERE rolname=current_user`);
    const identity = role.rows[0];
    if (
      !identity?.privacy ||
      identity.app ||
      identity.auth ||
      identity.elevated ||
      identity.direct_read
    ) {
      throw new Error('PRIVACY_DATABASE_URL must use the restricted privacy processor role.');
    }
    const limit = batchLimit(args);
    let processed = 0;
    for (let index = 0; index < limit; index++) {
      if (args.includes('--cleanup-only')) break;
      if ((await processOneExport(pool, storage, config.bucket, ttl)) === 'idle') break;
      processed++;
    }
    let cleaned = 0;
    for (let index = 0; index < limit; index++) {
      if ((await cleanOneExpiredExport(pool, storage, config.bucket)) === 'idle') break;
      cleaned++;
    }
    console.info(JSON.stringify({ event: 'privacy.export.batch', processed, cleaned }));
  } finally {
    storage.destroy();
    await pool.end();
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Export processor failed.');
  process.exitCode = 1;
});

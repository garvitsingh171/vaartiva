import pg from 'pg';
import { parseMaintenanceEnvironment } from '../src/config/env.js';
import { createObjectStorageClient } from '../src/integrations/object-storage/client.js';
import { processOneDeletion } from '../src/modules/privacy/deletion-processor.js';

async function main(): Promise<void> {
  const rawBatch = process.argv[2] ?? '--batch=10';
  if (process.argv.length > 3 || !/^--batch=([1-9]|[1-4]\d|50)$/.test(rawBatch)) {
    throw new Error('Use --batch=1..50.');
  }
  const url = process.env.PRIVACY_DATABASE_URL;
  if (!url) throw new Error('PRIVACY_DATABASE_URL is required.');
  const config = parseMaintenanceEnvironment().objectStorage;
  if (!config) throw new Error('Private object storage is required.');
  const pool = new pg.Pool({
    connectionString: url,
    max: 2,
    connectionTimeoutMillis: 5_000,
    statement_timeout: 10_000,
  });
  const storage = createObjectStorageClient(config);
  try {
    const role = await pool.query<{ privacy: boolean; elevated: boolean; direct_read: boolean }>(`
      SELECT pg_has_role(current_user,'vaartiva_privacy','member') AS privacy,
        (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb) AS elevated,
        has_table_privilege(current_user,'public.users','SELECT') AS direct_read
      FROM pg_roles WHERE rolname=current_user`);
    if (!role.rows[0]?.privacy || role.rows[0].elevated || role.rows[0].direct_read) {
      throw new Error('PRIVACY_DATABASE_URL must use the restricted privacy processor role.');
    }
    let processed = 0;
    for (let index = 0; index < Number(rawBatch.slice(8)); index++) {
      if ((await processOneDeletion(pool, storage, config.bucket)) === 'idle') break;
      processed++;
    }
    console.info(JSON.stringify({ event: 'privacy.deletion.batch', processed }));
  } finally {
    storage.destroy();
    await pool.end();
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Deletion processor failed.');
  process.exitCode = 1;
});

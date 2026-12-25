import pg from 'pg';
import { getDatabaseClient, assertRestrictedRuntime } from '../src/database/client.js';
import {
  syncConfiguration,
  processInbox,
  processSync,
} from '../src/modules/integration/sync.service.js';
import { providerRuntime } from '../src/modules/integration/provider-runtime.js';
async function main() {
  syncConfiguration();
  const option = process.argv[2] ?? '--batch=10';
  if (
    process.argv.length > 3 ||
    !/^--batch=([1-9]|[1-4]\d|50)$/.test(option) ||
    !process.env.PRIVACY_DATABASE_URL ||
    !process.env.WEB_APP_URL
  )
    throw new Error('Use a bounded batch and configured restricted URLs.');
  const maintenance = new pg.Pool({
      connectionString: process.env.PRIVACY_DATABASE_URL,
      max: 1,
      connectionTimeoutMillis: 5000,
    }),
    db = getDatabaseClient();
  try {
    await assertRestrictedRuntime(db);
    const role = await maintenance.query(
      "SELECT pg_has_role(current_user,'vaartiva_privacy','member') AND NOT(rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb) AND NOT has_table_privilege(current_user,'connector_sync_scopes','SELECT') AS ok FROM pg_roles WHERE rolname=current_user",
    );
    if (!role.rows[0]?.ok) throw new Error('Use restricted maintenance identity.');
    for (let i = 0; i < Number(option.slice(8)); i++) {
      const { rows } = await maintenance.query<{
          id: string;
          workspace_id: string;
          owner_id: string;
          session_id: string;
          kind: string;
        }>('SELECT * FROM vaartiva_connector_sync_next()'),
        row = rows[0];
      if (!row) break;
      const p = { kind: 'registered' as const, userId: row.owner_id, sessionId: row.session_id };
      const outcome =
        row.kind === 'inbox'
          ? await processInbox(db, p, row.workspace_id, row.id)
          : await processSync(
              db,
              p,
              row.workspace_id,
              row.id,
              await providerRuntime(process.env.WEB_APP_URL, row.workspace_id),
            );
      console.info(JSON.stringify({ event: 'connector.sync.processed', id: row.id, outcome }));
    }
  } finally {
    await maintenance.end();
    await db.$disconnect();
  }
}
main().catch(() => {
  console.error(JSON.stringify({ event: 'connector.sync.processor.failed' }));
  process.exitCode = 1;
});

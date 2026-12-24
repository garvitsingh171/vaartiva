import pg from 'pg';
import { getDatabaseClient, assertRestrictedRuntime } from '../src/database/client.js';
import { executionConfiguration } from '../src/modules/integration/execution-policy.js';
import { processExecution } from '../src/modules/integration/execution.service.js';
import { actionHandlers } from '../src/modules/integration/action-handlers.js';
import { providerRuntime } from '../src/modules/integration/provider-runtime.js';
async function main() {
  executionConfiguration();
  const option = process.argv[2] ?? '--batch=10';
  if (
    process.argv.length > 3 ||
    !/^--batch=([1-9]|[1-4]\d|50)$/.test(option) ||
    !process.env.PRIVACY_DATABASE_URL ||
    !process.env.WEB_APP_URL
  )
    throw new Error('Use --batch=1..50 and configured restricted maintenance/runtime URLs.');
  const maintenance = new pg.Pool({
      connectionString: process.env.PRIVACY_DATABASE_URL,
      max: 1,
      connectionTimeoutMillis: 5000,
    }),
    db = getDatabaseClient();
  try {
    await assertRestrictedRuntime(db);
    const role = await maintenance.query(
      "SELECT pg_has_role(current_user,'vaartiva_privacy','member') AND NOT(rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb) AND NOT has_table_privilege(current_user,'connector_action_executions','SELECT') AS ok FROM pg_roles WHERE rolname=current_user",
    );
    if (!role.rows[0]?.ok) throw new Error('Use the restricted privacy identity.');
    await maintenance.query('SELECT vaartiva_action_sweep()');
    for (let i = 0; i < Number(option.slice(8)); i++) {
      const { rows } = await maintenance.query<{
        id: string;
        workspace_id: string;
        owner_id: string;
        session_id: string;
      }>('SELECT * FROM vaartiva_action_next()');
      const row = rows[0];
      if (!row) break;
      const p = { kind: 'registered' as const, userId: row.owner_id, sessionId: row.session_id };
      const runtime = await providerRuntime(process.env.WEB_APP_URL, row.workspace_id);
      const outcome = await processExecution(
        db,
        p,
        row.workspace_id,
        row.id,
        actionHandlers(db, p, row.workspace_id, runtime),
      );
      console.info(JSON.stringify({ event: 'action.processed', executionId: row.id, outcome }));
    }
  } finally {
    await maintenance.end();
    await db.$disconnect();
  }
}
main().catch(() => {
  console.error(JSON.stringify({ event: 'action.processor.failed' }));
  process.exitCode = 1;
});

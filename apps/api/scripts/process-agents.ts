import pg from 'pg';
import { getDatabaseClient, assertRestrictedRuntime } from '../src/database/client.js';
import {
  agentConfiguration,
  processAgent,
} from '../src/modules/meeting/agent-execution.service.js';

async function main() {
  agentConfiguration();
  const batch = process.argv[2] ?? '--batch=10';
  if (process.argv.length > 3 || !/^--batch=([1-9]|[1-4]\d|50)$/.test(batch))
    throw new Error('Use --batch=1..50.');
  if (!process.env.PRIVACY_DATABASE_URL)
    throw new Error('Restricted maintenance database required.');
  const maintenance = new pg.Pool({ connectionString: process.env.PRIVACY_DATABASE_URL, max: 1 });
  const db = getDatabaseClient();
  try {
    await assertRestrictedRuntime(db);
    const check = await maintenance.query(
      "SELECT pg_has_role(current_user,'vaartiva_privacy','member') AS allowed,rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb AS elevated,has_table_privilege(current_user,'public.agent_executions','SELECT') AS direct_read FROM pg_roles WHERE rolname=current_user",
    );
    if (!check.rows[0]?.allowed || check.rows[0]?.elevated || check.rows[0]?.direct_read)
      throw new Error('Restricted maintenance identity required.');
    for (let i = 0; i < Number(batch.slice(8)); i++) {
      const { rows } = await maintenance.query<{
        id: string;
        requester_id: string;
        session_id: string;
        workspace_id: string;
      }>('SELECT * FROM vaartiva_agent_next()');
      const row = rows[0];
      if (!row) break;
      const outcome = await processAgent(
        db,
        { kind: 'registered', userId: row.requester_id, sessionId: row.session_id },
        row.workspace_id,
        row.id,
      );
      console.info(JSON.stringify({ event: 'agent.job', executionId: row.id, outcome }));
    }
  } finally {
    await maintenance.end();
    await db.$disconnect();
  }
}
main().catch(() => {
  console.error(JSON.stringify({ event: 'agent.worker.failed' }));
  process.exitCode = 1;
});

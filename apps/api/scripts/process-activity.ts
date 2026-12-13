import pg from 'pg';
const batch = process.argv[2] ?? '--batch=10';
if (process.argv.length > 3 || !/^--batch=([1-9]|[1-4]\d|50)$/.test(batch))
  throw new Error('Use --batch=1..50.');
if (!process.env.PRIVACY_DATABASE_URL)
  throw new Error('Restricted maintenance database is required.');
const pool = new pg.Pool({
  connectionString: process.env.PRIVACY_DATABASE_URL,
  max: 1,
  connectionTimeoutMillis: 5000,
  statement_timeout: 30000,
});
try {
  const check = await pool.query<{ allowed: boolean }>(
    `SELECT pg_has_role(current_user,'vaartiva_privacy','member') AND NOT (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb) AND NOT has_table_privilege(current_user,'public.user_notifications','SELECT') AS allowed FROM pg_roles WHERE rolname=current_user`,
  );
  if (!check.rows[0]?.allowed) throw new Error('Restricted maintenance identity is required.');
  for (let i = 0; i < Number(batch.slice(8)); i++) {
    const result = await pool.query<{ count: number }>(
      'SELECT vaartiva_deliver_activity() AS count',
    );
    if (!result.rows[0]?.count) break;
  }
} finally {
  await pool.end();
}

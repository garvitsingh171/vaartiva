import pg from 'pg';
const url = process.env.PRIVACY_DATABASE_URL;
if (!url) throw new Error('PRIVACY_DATABASE_URL is required.');
const pool = new pg.Pool({
  connectionString: url,
  max: 1,
  connectionTimeoutMillis: 5000,
  statement_timeout: 10000,
});
try {
  const role = await pool.query<{ ok: boolean }>(
    "SELECT pg_has_role(current_user,'vaartiva_privacy','member') AND NOT(rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb) AS ok FROM pg_roles WHERE rolname=current_user",
  );
  if (!role.rows[0]?.ok) throw new Error('Use the restricted privacy processor identity.');
  const result = await pool.query<{ removed: number }>(
    'SELECT vaartiva_connector_cleanup_attempts() AS removed',
  );
  console.info(
    JSON.stringify({
      operation: 'connector_attempt_cleanup',
      removed: result.rows[0]?.removed ?? 0,
    }),
  );
} finally {
  await pool.end();
}

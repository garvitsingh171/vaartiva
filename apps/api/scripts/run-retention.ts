import pg from 'pg';

const categories = [
  'AUTH_SESSION',
  'AUTH_VERIFICATION',
  'PRIVACY_CHALLENGE',
  'SECURITY_EVENT',
  'DOCUMENT_VERSION',
] as const;

function option(name: string): string | undefined {
  return process.argv
    .slice(2)
    .find((arg) => arg.startsWith(`${name}=`))
    ?.slice(name.length + 1);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (
    args.some(
      (arg) =>
        !['--dry-run', '--execute'].includes(arg) &&
        !arg.startsWith('--category=') &&
        !arg.startsWith('--version=') &&
        !arg.startsWith('--batch='),
    ) ||
    args.includes('--dry-run') === args.includes('--execute')
  ) {
    throw new Error('Use --dry-run or --execute with --category, --version and --batch.');
  }
  const category = option('--category');
  const version = option('--version');
  const batch = Number(option('--batch') ?? '100');
  if (
    !categories.includes(category as (typeof categories)[number]) ||
    !version ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(version) ||
    !Number.isInteger(batch) ||
    batch < 1 ||
    batch > 100
  ) {
    throw new Error('Choose a supported category, policy version and batch 1..100.');
  }
  const url = process.env.PRIVACY_DATABASE_URL;
  if (!url) throw new Error('PRIVACY_DATABASE_URL is required.');
  const pool = new pg.Pool({
    connectionString: url,
    max: 1,
    connectionTimeoutMillis: 5_000,
    statement_timeout: 10_000,
  });
  try {
    const role = await pool.query<{ privacy: boolean; elevated: boolean; direct_read: boolean }>(`
      SELECT pg_has_role(current_user,'vaartiva_privacy','member') AS privacy,
        (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb) AS elevated,
        has_table_privilege(current_user,'public.users','SELECT') AS direct_read
      FROM pg_roles WHERE rolname=current_user`);
    if (!role.rows[0]?.privacy || role.rows[0].elevated || role.rows[0].direct_read) {
      throw new Error('PRIVACY_DATABASE_URL must use the restricted privacy processor role.');
    }
    if (args.includes('--dry-run')) {
      const result = await pool.query<{ eligible: string }>(
        'SELECT vaartiva_retention_preview($1,$2)::text AS eligible',
        [category, version],
      );
      console.info(
        JSON.stringify({
          mode: 'dry-run',
          category,
          version,
          eligible: Number(result.rows[0]?.eligible ?? 0),
        }),
      );
    } else {
      if (process.env.PRIVACY_RETENTION_EXECUTION_VERSION !== version) {
        throw new Error('Set PRIVACY_RETENTION_EXECUTION_VERSION to the approved policy version.');
      }
      const result = await pool.query<{ deleted: number }>(
        'SELECT vaartiva_retention_execute($1,$2,$3) AS deleted',
        [category, version, batch],
      );
      console.info(
        JSON.stringify({
          mode: 'execute',
          category,
          version,
          deleted: result.rows[0]?.deleted ?? 0,
        }),
      );
    }
  } finally {
    await pool.end();
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Retention run failed.');
  process.exitCode = 1;
});

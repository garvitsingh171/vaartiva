import pg from 'pg';

const { Client } = pg;
const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  throw new Error('DATABASE_URL is required for the read-only schema check.');
}

const client = new Client({ connectionString: databaseUrl });

try {
  await client.connect();
  const target = await client.query(
    "SELECT current_database() AS database_name, current_user AS database_user, current_setting('server_version') AS server_version",
  );

  const requiredRelations = [
    'users',
    'workspaces',
    'workspace_members',
    'meetings',
    'meeting_participants',
    'pgmigrations',
  ];
  const relationResult = await client.query(
    `SELECT relation_name
     FROM unnest($1::text[]) AS relations(relation_name)
     WHERE to_regclass(format('%I.%I', 'public', relation_name)) IS NULL`,
    [requiredRelations],
  );

  const requiredIndexes = [
    'users_email_normalized_uq',
    'workspace_members_one_active_user_uq',
    'workspace_members_active_by_user_idx',
    'meetings_workspace_status_created_idx',
    'meetings_scheduled_workspace_idx',
    'meeting_participants_meeting_member_uq',
    'meeting_participants_membership_fk_idx',
  ];
  const indexResult = await client.query(
    `SELECT index_name
     FROM unnest($1::text[]) AS indexes(index_name)
     WHERE NOT EXISTS (
       SELECT 1 FROM pg_indexes
       WHERE schemaname = 'public' AND indexname = index_name
     )`,
    [requiredIndexes],
  );

  const extensionResult = await client.query("SELECT 1 FROM pg_extension WHERE extname = 'vector'");
  const ownerTriggerResult = await client.query(
    `SELECT count(*)::integer AS count
     FROM pg_trigger AS trigger_row
     JOIN pg_class AS relation_table ON relation_table.oid = trigger_row.tgrelid
     JOIN pg_namespace AS relation_schema ON relation_schema.oid = relation_table.relnamespace
     WHERE trigger_row.tgname IN ('workspaces_require_active_owner', 'workspace_members_require_active_owner')
       AND NOT trigger_row.tgisinternal
       AND relation_schema.nspname = 'public'`,
  );

  const missingRelations = relationResult.rows.map(({ relation_name }) => relation_name);
  const missingIndexes = indexResult.rows.map(({ index_name }) => index_name);
  if (
    missingRelations.length ||
    missingIndexes.length ||
    extensionResult.rowCount !== 1 ||
    ownerTriggerResult.rows[0].count !== 2
  ) {
    throw new Error(
      `Schema validation failed. Missing relations: ${missingRelations.join(', ') || 'none'}; ` +
        `missing indexes: ${missingIndexes.join(', ') || 'none'}; pgvector: ${extensionResult.rowCount === 1 ? 'ready' : 'missing'}; ` +
        `owner invariants: ${ownerTriggerResult.rows[0].count}/2 triggers.`,
    );
  }

  console.log(
    `Schema is valid in ${target.rows[0].database_name} as ${target.rows[0].database_user} ` +
      `(PostgreSQL ${target.rows[0].server_version}).`,
  );
} finally {
  await client.end();
}

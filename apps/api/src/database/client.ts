import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client.js';

export function requireDatabaseUrl(value: string | undefined): string {
  if (!value) {
    throw new Error('DATABASE_URL is required to initialize the database client.');
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('DATABASE_URL must be a valid PostgreSQL URL.');
  }
  if (
    !['postgresql:', 'postgres:'].includes(url.protocol) ||
    !url.hostname ||
    !url.pathname.slice(1)
  ) {
    throw new Error('DATABASE_URL must identify a PostgreSQL host and database.');
  }
  return value;
}

export function createDatabaseClient(databaseUrl: string): PrismaClient {
  const adapter = new PrismaPg({
    connectionString: requireDatabaseUrl(databaseUrl),
    connectionTimeoutMillis: 5000,
  });
  return new PrismaClient({ adapter });
}

let processClient: PrismaClient | undefined;
let authClient: PrismaClient | undefined;

export function getDatabaseClient(): PrismaClient {
  processClient ??= createDatabaseClient(requireDatabaseUrl(process.env.DATABASE_URL));
  return processClient;
}

export function getAuthDatabaseClient(): PrismaClient {
  authClient ??= createDatabaseClient(requireDatabaseUrl(process.env.AUTH_DATABASE_URL));
  return authClient;
}

// One inventory for both login checks. Compare names as well as counts so a new
// RLS table cannot mask a missing policy on an existing relation.
const protectedTables = [
  'access_audits',
  'account_deletion_requests',
  'admission_requests',
  'agenda_items',
  'agent_delegations',
  'agent_executions',
  'agent_memories',
  'agent_memory_preferences',
  'agent_memory_sources',
  'ai_deployment_authorizations',
  'collaboration_activities',
  'collaborative_document_states',
  'collaborative_documents',
  'comment_mentions',
  'connector_action_executions',
  'connector_action_proposals',
  'connector_document_imports',
  'connector_sync_records',
  'connector_sync_scopes',
  'connector_webhook_inbox',
  'data_export_requests',
  'document_recoveries',
  'document_versions',
  'embedding_configurations',
  'embedding_processing_approvals',
  'embedding_query_approvals',
  'embedding_usage',
  'embedding_workspace_policies',
  'facilitator_suggestions',
  'file_comments',
  'guest_identities',
  'guest_invitations',
  'guest_sessions',
  'integration_authorization_attempts',
  'integration_connections',
  'knowledge_access_grants',
  'knowledge_chunks',
  'knowledge_deletion_operations',
  'knowledge_document_versions',
  'knowledge_documents',
  'knowledge_embedding_jobs',
  'knowledge_embeddings',
  'knowledge_governance_policies',
  'knowledge_ingestion_runs',
  'knowledge_publications',
  'knowledge_scopes',
  'meeting_access_links',
  'meeting_agendas',
  'meeting_agent_instances',
  'meeting_ai_interactions',
  'meeting_ai_sessions',
  'meeting_audio_tracks',
  'meeting_caption_finals',
  'meeting_caption_partials',
  'meeting_chat_messages',
  'meeting_connections',
  'meeting_decisions',
  'meeting_hands',
  'meeting_knowledge_indexing',
  'meeting_lifecycle_events',
  'meeting_media_cleanup',
  'meeting_media_sessions',
  'meeting_occurrences',
  'meeting_participants',
  'meeting_polls',
  'meeting_processing_consents',
  'meeting_schedules',
  'meeting_transcript_events',
  'meeting_transcription_streams',
  'meetings',
  'poll_ballots',
  'poll_options',
  'poll_selections',
  'privacy_challenges',
  'private_assistant_conversations',
  'private_assistant_messages',
  'retention_holds',
  'retention_policies',
  'retention_runs',
  'security_events',
  'transcript_segment_revisions',
  'transcript_segments',
  'transcription_deployments',
  'transcription_reservations',
  'user_notifications',
  'workspace_files',
  'workspace_invitations',
  'workspace_members',
  'workspace_tasks',
  'workspaces',
] as const;

async function runtimePrivileges(database: PrismaClient) {
  const [role] = await database.$queryRaw<
    {
      app_role: boolean;
      auth_role: boolean;
      unsafe: boolean;
      workspace_read: boolean;
      business_access: boolean;
      auth_event_insert: boolean;
      credential_access: boolean;
      protected_count: bigint;
    }[]
  >`
    WITH relations AS (
      SELECT c.oid, c.relname, c.relowner, c.relrowsecurity,
        c.relname = ANY(string_to_array(${protectedTables.join(',')}::text, ',')) AS reviewed
      FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relkind IN ('r','p')
    ), protected AS (
      SELECT * FROM relations WHERE reviewed OR relrowsecurity
    ), memberships AS (
      SELECT * FROM pg_roles WHERE pg_has_role(current_user, oid, 'MEMBER')
    )
    SELECT pg_has_role(current_user, 'vaartiva_app', 'USAGE') AS app_role,
      pg_has_role(current_user, 'vaartiva_auth', 'USAGE') AS auth_role,
      (EXISTS (SELECT FROM memberships m
         WHERE m.rolsuper OR m.rolbypassrls OR m.rolcreaterole OR m.rolcreatedb OR m.rolreplication
           OR m.rolname IN ('vaartiva_privacy','vaartiva_meeting_worker','pg_read_all_data','pg_write_all_data',
                'pg_read_server_files','pg_write_server_files','pg_execute_server_program','pg_maintain')
           OR has_schema_privilege(m.oid, 'public', 'CREATE')
           OR EXISTS (SELECT FROM relations r WHERE r.relowner=m.oid
               OR has_table_privilege(m.oid,r.oid,'TRUNCATE,TRIGGER')))
        OR (pg_has_role(current_user,'vaartiva_app','MEMBER')
          AND pg_has_role(current_user,'vaartiva_auth','MEMBER'))) AS unsafe,
      has_table_privilege(current_user, 'public.workspaces', 'SELECT') AS workspace_read,
      EXISTS (SELECT FROM protected p CROSS JOIN memberships m
        WHERE has_any_column_privilege(m.oid,p.oid,'SELECT,UPDATE,REFERENCES')
          OR has_table_privilege(m.oid,p.oid,'DELETE')
          OR (p.relname <> 'security_events' AND has_any_column_privilege(m.oid,p.oid,'INSERT'))
      ) AS business_access,
      has_table_privilege(current_user, 'public.security_events', 'INSERT') AS auth_event_insert,
      -- The business role may list linked account user IDs and edit profile fields.
      -- Session tokens, credentials and account verification belong to Better Auth.
      EXISTS (
        SELECT FROM relations r JOIN pg_attribute a ON a.attrelid=r.oid CROSS JOIN memberships m
        WHERE r.relname IN ('users','auth_sessions','auth_accounts','auth_verifications')
          AND a.attnum > 0 AND NOT a.attisdropped AND (
            has_table_privilege(m.oid,r.oid,'DELETE')
            OR has_column_privilege(m.oid,r.oid,a.attnum,'INSERT,REFERENCES')
            OR (r.relname <> 'users' AND NOT (r.relname='auth_accounts' AND a.attname='user_id')
                AND has_column_privilege(m.oid,r.oid,a.attnum,'SELECT'))
            OR (NOT (r.relname='users' AND a.attname IN ('display_name','avatar_object_key','theme','timezone'))
                AND has_column_privilege(m.oid,r.oid,a.attnum,'UPDATE'))
          )
      ) AS credential_access,
      (SELECT count(*) FROM protected WHERE reviewed AND relrowsecurity) AS protected_count
  `;
  if (!role || role.unsafe || role.protected_count !== BigInt(protectedTables.length)) return null;
  return role;
}

export async function assertRestrictedRuntime(database: PrismaClient): Promise<void> {
  const role = await runtimePrivileges(database);
  if (!role?.app_role || role.auth_role || role.credential_access || !role.workspace_read) {
    throw new Error(
      'DATABASE_URL must use the restricted business runtime role with reviewed RLS policies.',
    );
  }
}

export async function assertRestrictedAuth(database: PrismaClient): Promise<void> {
  const role = await runtimePrivileges(database);
  if (!role?.auth_role || role.app_role || role.business_access || !role.auth_event_insert) {
    throw new Error('AUTH_DATABASE_URL must use the restricted authentication role.');
  }
}

export async function disconnectDatabase(): Promise<void> {
  const client = processClient;
  const authentication = authClient;
  processClient = undefined;
  authClient = undefined;
  if (client) {
    await client.$disconnect();
  }
  if (authentication) await authentication.$disconnect();
}

export type { PrismaClient };

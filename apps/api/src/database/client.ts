import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client.js';

function requireDatabaseUrl(value: string | undefined): string {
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
  const adapter = new PrismaPg({ connectionString: requireDatabaseUrl(databaseUrl) });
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

export async function assertRestrictedRuntime(database: PrismaClient): Promise<void> {
  const rows = await database.$queryRaw<
    {
      app_role: boolean;
      auth_role: boolean;
      elevated: boolean;
      schema_create: boolean;
      owner_access: boolean;
      truncate: boolean;
      business_read: boolean;
      protected_count: bigint;
    }[]
  >`
    SELECT pg_has_role(current_user, 'vaartiva_app', 'member') AS app_role,
      pg_has_role(current_user, 'vaartiva_auth', 'member') AS auth_role,
      (r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb) AS elevated,
      has_schema_privilege(current_user, 'public', 'CREATE') AS schema_create,
      EXISTS (SELECT 1 FROM pg_roles privileged
        WHERE pg_has_role(current_user, privileged.oid, 'MEMBER')
          AND (privileged.rolsuper OR privileged.rolbypassrls
            OR privileged.rolcreaterole OR privileged.rolcreatedb
            OR EXISTS (SELECT 1 FROM pg_class owned JOIN pg_namespace ns ON ns.oid = owned.relnamespace
              WHERE ns.nspname = 'public' AND owned.relname IN (
                'connector_sync_scopes','connector_webhook_inbox','connector_sync_records','connector_document_imports','connector_action_executions','integration_connections','integration_authorization_attempts','connector_action_proposals','meeting_agent_instances','agent_delegations','private_assistant_conversations','private_assistant_messages','facilitator_suggestions','agent_executions','meeting_transcript_events','meeting_transcription_streams','meeting_audio_tracks','transcript_segments','transcript_segment_revisions','knowledge_deletion_operations','agent_memory_preferences','agent_memories','agent_memory_sources','ai_deployment_authorizations','knowledge_governance_policies','meeting_knowledge_indexing','meeting_processing_consents','knowledge_publications','embedding_configurations','embedding_workspace_policies','embedding_processing_approvals','embedding_query_approvals','knowledge_embedding_jobs','embedding_usage','knowledge_embeddings','collaboration_activities','user_notifications','knowledge_scopes','knowledge_access_grants','knowledge_documents','knowledge_document_versions','knowledge_ingestion_runs','knowledge_chunks','document_versions','document_recoveries','meeting_decisions','workspace_files','file_comments','comment_mentions','meeting_polls','poll_options','poll_ballots','poll_selections','workspace_tasks','workspaces','workspace_members','workspace_invitations','meetings','meeting_agendas','agenda_items','collaborative_documents','collaborative_document_states',
                'meeting_participants','admission_requests','meeting_media_sessions','meeting_lifecycle_events','meeting_media_cleanup','guest_invitations','guest_identities','guest_sessions','access_audits','security_events','data_export_requests','privacy_challenges','account_deletion_requests','retention_policies','retention_holds','retention_runs')
                AND owned.relowner = privileged.oid))) AS owner_access,
      EXISTS (SELECT 1 FROM unnest(ARRAY[
        'public.connector_action_executions'::regclass,'public.integration_connections'::regclass,'public.integration_authorization_attempts'::regclass,'public.connector_action_proposals'::regclass,'public.meeting_agent_instances'::regclass,'public.agent_delegations'::regclass,'public.private_assistant_conversations'::regclass,'public.private_assistant_messages'::regclass,'public.facilitator_suggestions'::regclass,'public.agent_executions'::regclass,'public.transcript_segments'::regclass,'public.transcript_segment_revisions'::regclass,'public.knowledge_deletion_operations'::regclass,'public.agent_memory_preferences'::regclass,'public.agent_memories'::regclass,'public.agent_memory_sources'::regclass,'public.ai_deployment_authorizations'::regclass,'public.knowledge_governance_policies'::regclass,'public.meeting_knowledge_indexing'::regclass,'public.meeting_processing_consents'::regclass,'public.knowledge_publications'::regclass,'public.embedding_configurations'::regclass,'public.embedding_workspace_policies'::regclass,'public.embedding_processing_approvals'::regclass,'public.embedding_query_approvals'::regclass,'public.knowledge_embedding_jobs'::regclass,'public.embedding_usage'::regclass,'public.knowledge_embeddings'::regclass,'public.collaboration_activities'::regclass,'public.user_notifications'::regclass,'public.knowledge_scopes'::regclass,'public.knowledge_access_grants'::regclass,'public.knowledge_documents'::regclass,'public.knowledge_document_versions'::regclass,'public.knowledge_ingestion_runs'::regclass,'public.knowledge_chunks'::regclass,'public.document_versions'::regclass,'public.document_recoveries'::regclass,'public.meeting_decisions'::regclass,'public.workspace_files'::regclass,'public.file_comments'::regclass,'public.comment_mentions'::regclass,'public.meeting_polls'::regclass,'public.poll_options'::regclass,'public.poll_ballots'::regclass,'public.poll_selections'::regclass,'public.workspace_tasks'::regclass,'public.workspaces'::regclass,'public.workspace_members'::regclass,
        'public.workspace_invitations'::regclass,'public.meetings'::regclass,
        'public.meeting_agendas'::regclass,'public.agenda_items'::regclass,
        'public.collaborative_documents'::regclass,'public.collaborative_document_states'::regclass,
        'public.meeting_participants'::regclass,'public.admission_requests'::regclass,'public.meeting_media_sessions'::regclass,'public.meeting_lifecycle_events'::regclass,'public.meeting_media_cleanup'::regclass,'public.guest_invitations'::regclass,
        'public.guest_identities'::regclass,'public.guest_sessions'::regclass,
        'public.access_audits'::regclass,'public.security_events'::regclass,
        'public.data_export_requests'::regclass,'public.privacy_challenges'::regclass,
        'public.account_deletion_requests'::regclass,'public.retention_policies'::regclass,
        'public.retention_holds'::regclass,'public.retention_runs'::regclass]) AS protected(table_id)
        WHERE has_table_privilege(current_user, protected.table_id, 'TRUNCATE')) AS truncate,
      has_table_privilege(current_user, 'public.workspaces', 'SELECT') AS business_read,
      (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relname IN (
          'connector_sync_scopes','connector_webhook_inbox','connector_sync_records','connector_document_imports','connector_action_executions','integration_connections','integration_authorization_attempts','connector_action_proposals','meeting_agent_instances','agent_delegations','private_assistant_conversations','private_assistant_messages','facilitator_suggestions','agent_executions','meeting_transcript_events','meeting_transcription_streams','meeting_audio_tracks','transcript_segments','transcript_segment_revisions','knowledge_deletion_operations','agent_memory_preferences','agent_memories','agent_memory_sources','ai_deployment_authorizations','knowledge_governance_policies','meeting_knowledge_indexing','meeting_processing_consents','knowledge_publications','embedding_configurations','embedding_workspace_policies','embedding_processing_approvals','embedding_query_approvals','knowledge_embedding_jobs','embedding_usage','knowledge_embeddings','collaboration_activities','user_notifications','knowledge_scopes','knowledge_access_grants','knowledge_documents','knowledge_document_versions','knowledge_ingestion_runs','knowledge_chunks','document_versions','document_recoveries','meeting_decisions','workspace_files','file_comments','comment_mentions','meeting_polls','poll_options','poll_ballots','poll_selections','workspace_tasks','workspaces','workspace_members','workspace_invitations','meetings','meeting_agendas','agenda_items','collaborative_documents','collaborative_document_states',
          'meeting_participants','admission_requests','meeting_media_sessions','meeting_lifecycle_events','meeting_media_cleanup','guest_invitations','guest_identities','guest_sessions','access_audits','security_events','data_export_requests','privacy_challenges','account_deletion_requests','retention_policies','retention_holds','retention_runs'
        ) AND c.relrowsecurity) AS protected_count
    FROM pg_roles r WHERE r.rolname = current_user
  `;
  const role = rows[0];
  if (
    !role ||
    !role.app_role ||
    role.auth_role ||
    role.elevated ||
    role.schema_create ||
    role.owner_access ||
    role.truncate ||
    !role.business_read ||
    role.protected_count !== 78n
  ) {
    throw new Error(
      'DATABASE_URL must use the restricted business runtime role with reviewed RLS policies.',
    );
  }
}

export async function assertRestrictedAuth(database: PrismaClient): Promise<void> {
  const rows = await database.$queryRaw<
    {
      auth_role: boolean;
      app_role: boolean;
      elevated: boolean;
      schema_create: boolean;
      business_read: boolean;
      owner_access: boolean;
      auth_event_insert: boolean;
      auth_event_read: boolean;
    }[]
  >`
    SELECT pg_has_role(current_user, 'vaartiva_auth', 'member') AS auth_role,
      pg_has_role(current_user, 'vaartiva_app', 'member') AS app_role,
      (r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb) AS elevated,
      has_schema_privilege(current_user, 'public', 'CREATE') AS schema_create,
      EXISTS (SELECT 1 FROM pg_roles privileged
        WHERE pg_has_role(current_user, privileged.oid, 'MEMBER')
          AND (privileged.rolsuper OR privileged.rolbypassrls
            OR privileged.rolcreaterole OR privileged.rolcreatedb
            OR EXISTS (SELECT 1 FROM pg_class owned JOIN pg_namespace ns ON ns.oid = owned.relnamespace
              WHERE ns.nspname = 'public' AND owned.relname IN (
                'connector_sync_scopes','connector_webhook_inbox','connector_sync_records','connector_document_imports','connector_action_executions','integration_connections','integration_authorization_attempts','connector_action_proposals','meeting_agent_instances','agent_delegations','private_assistant_conversations','private_assistant_messages','facilitator_suggestions','agent_executions','meeting_transcript_events','meeting_transcription_streams','meeting_audio_tracks','transcript_segments','transcript_segment_revisions','knowledge_deletion_operations','agent_memory_preferences','agent_memories','agent_memory_sources','ai_deployment_authorizations','knowledge_governance_policies','meeting_knowledge_indexing','meeting_processing_consents','knowledge_publications','embedding_configurations','embedding_workspace_policies','embedding_processing_approvals','embedding_query_approvals','knowledge_embedding_jobs','embedding_usage','knowledge_embeddings','collaboration_activities','user_notifications','knowledge_scopes','knowledge_access_grants','knowledge_documents','knowledge_document_versions','knowledge_ingestion_runs','knowledge_chunks','document_versions','document_recoveries','meeting_decisions','workspace_files','file_comments','comment_mentions','meeting_polls','poll_options','poll_ballots','poll_selections','workspace_tasks','workspaces','workspace_members','workspace_invitations','meetings','meeting_agendas','agenda_items','collaborative_documents','collaborative_document_states',
                'meeting_participants','admission_requests','meeting_media_sessions','meeting_lifecycle_events','meeting_media_cleanup','guest_invitations','guest_identities','guest_sessions','access_audits','security_events','data_export_requests','privacy_challenges','account_deletion_requests','retention_policies','retention_holds','retention_runs')
                AND owned.relowner = privileged.oid))) AS owner_access,
      EXISTS (SELECT 1 FROM unnest(ARRAY[
        'public.connector_action_executions'::regclass,'public.integration_connections'::regclass,'public.integration_authorization_attempts'::regclass,'public.connector_action_proposals'::regclass,'public.meeting_agent_instances'::regclass,'public.agent_delegations'::regclass,'public.private_assistant_conversations'::regclass,'public.private_assistant_messages'::regclass,'public.facilitator_suggestions'::regclass,'public.agent_executions'::regclass,'public.transcript_segments'::regclass,'public.transcript_segment_revisions'::regclass,'public.knowledge_deletion_operations'::regclass,'public.agent_memory_preferences'::regclass,'public.agent_memories'::regclass,'public.agent_memory_sources'::regclass,'public.ai_deployment_authorizations'::regclass,'public.knowledge_governance_policies'::regclass,'public.meeting_knowledge_indexing'::regclass,'public.meeting_processing_consents'::regclass,'public.knowledge_publications'::regclass,'public.embedding_configurations'::regclass,'public.embedding_workspace_policies'::regclass,'public.embedding_processing_approvals'::regclass,'public.embedding_query_approvals'::regclass,'public.knowledge_embedding_jobs'::regclass,'public.embedding_usage'::regclass,'public.knowledge_embeddings'::regclass,'public.collaboration_activities'::regclass,'public.user_notifications'::regclass,'public.knowledge_scopes'::regclass,'public.knowledge_access_grants'::regclass,'public.knowledge_documents'::regclass,'public.knowledge_document_versions'::regclass,'public.knowledge_ingestion_runs'::regclass,'public.knowledge_chunks'::regclass,'public.document_versions'::regclass,'public.document_recoveries'::regclass,'public.meeting_decisions'::regclass,'public.workspace_files'::regclass,'public.file_comments'::regclass,'public.comment_mentions'::regclass,'public.meeting_polls'::regclass,'public.poll_options'::regclass,'public.poll_ballots'::regclass,'public.poll_selections'::regclass,'public.workspace_tasks'::regclass,'public.workspaces'::regclass,'public.workspace_members'::regclass,
        'public.workspace_invitations'::regclass,'public.meetings'::regclass,
        'public.meeting_participants'::regclass,'public.admission_requests'::regclass,'public.meeting_media_sessions'::regclass,'public.meeting_lifecycle_events'::regclass,'public.meeting_media_cleanup'::regclass,'public.guest_invitations'::regclass,
        'public.guest_identities'::regclass,'public.guest_sessions'::regclass,
        'public.access_audits'::regclass,'public.data_export_requests'::regclass,
        'public.privacy_challenges'::regclass,'public.account_deletion_requests'::regclass,
        'public.retention_policies'::regclass,'public.retention_holds'::regclass,
        'public.retention_runs'::regclass]) AS protected(table_id)
        WHERE has_table_privilege(current_user, protected.table_id, 'SELECT')
          OR has_table_privilege(current_user, protected.table_id, 'INSERT')
          OR has_table_privilege(current_user, protected.table_id, 'UPDATE')
          OR has_table_privilege(current_user, protected.table_id, 'DELETE')) AS business_read,
      has_table_privilege(current_user, 'public.security_events', 'INSERT') AS auth_event_insert,
      has_table_privilege(current_user, 'public.security_events', 'SELECT') AS auth_event_read
    FROM pg_roles r WHERE r.rolname = current_user
  `;
  const role = rows[0];
  if (
    !role ||
    !role.auth_role ||
    role.app_role ||
    role.elevated ||
    role.schema_create ||
    role.business_read ||
    !role.auth_event_insert ||
    role.auth_event_read ||
    role.owner_access
  ) {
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

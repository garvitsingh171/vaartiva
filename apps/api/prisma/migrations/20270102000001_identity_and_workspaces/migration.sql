BEGIN;

-- Only for a new project database. Provision the four non-login groups first.
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations')
     OR EXISTS (SELECT FROM public._prisma_migrations WHERE finished_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Vaartiva foundation requires an empty database';
  END IF;
  IF (SELECT count(*) FROM pg_roles WHERE rolname IN
      ('vaartiva_app','vaartiva_auth','vaartiva_privacy','vaartiva_meeting_worker')
      AND NOT (rolcanlogin OR rolsuper OR rolbypassrls)) <> 4 THEN
    RAISE EXCEPTION 'Run infra/postgres/provision-roles.sql as a role administrator first';
  END IF;
END $$;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;

CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA public;

CREATE TYPE public.agenda_item_status AS ENUM (
    'PENDING',
    'IN_PROGRESS',
    'COMPLETED',
    'SKIPPED'
);

CREATE TYPE public.guest_admission_status AS ENUM (
    'PENDING',
    'ADMITTED',
    'DENIED',
    'REVOKED',
    'CANCELLED',
    'EXPIRED'
);

CREATE TYPE public.invitation_delivery_status AS ENUM (
    'PENDING',
    'SENT',
    'FAILED'
);

CREATE TYPE public.meeting_participant_role AS ENUM (
    'HOST',
    'CO_HOST',
    'PARTICIPANT'
);

CREATE TYPE public.meeting_status AS ENUM (
    'SCHEDULED',
    'IN_PROGRESS',
    'ENDED',
    'CANCELLED'
);

CREATE TYPE public.theme_preference AS ENUM (
    'LIGHT',
    'DARK',
    'SYSTEM'
);

CREATE TYPE public.workspace_invitation_status AS ENUM (
    'PENDING',
    'ACCEPTED',
    'REVOKED',
    'EXPIRED'
);

CREATE TYPE public.workspace_role AS ENUM (
    'OWNER',
    'ADMIN',
    'MEMBER'
);

CREATE TYPE public.workspace_type AS ENUM (
    'PERSONAL',
    'ORGANIZATION'
);

CREATE TABLE public.account_deletion_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    status text DEFAULT 'IN_PROGRESS'::text NOT NULL,
    requested_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    access_revoked_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    completed_at timestamp(6) with time zone,
    avatar_object_key text,
    attempt_count integer DEFAULT 0 NOT NULL,
    next_attempt_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    lease_token uuid,
    lease_until timestamp(6) with time zone,
    failure_code text,
    receipt_hash text NOT NULL,
    receipt_expires_at timestamp(6) with time zone NOT NULL,
    updated_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT account_deletion_requests_attempt_count_check CHECK ((attempt_count >= 0)),
    CONSTRAINT account_deletion_requests_failure_code_check CHECK (((failure_code IS NULL) OR (failure_code ~ '^[A-Z][A-Z0-9_]{0,63}$'::text))),
    CONSTRAINT account_deletion_requests_receipt_hash_check CHECK ((receipt_hash ~ '^[a-f0-9]{64}$'::text)),
    CONSTRAINT account_deletion_requests_status_check CHECK ((status = ANY (ARRAY['IN_PROGRESS'::text, 'PARTIAL'::text, 'COMPLETED'::text])))
);

CREATE TABLE public.data_export_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    status text DEFAULT 'REQUESTED'::text NOT NULL,
    requested_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    started_at timestamp(6) with time zone,
    completed_at timestamp(6) with time zone,
    expires_at timestamp(6) with time zone,
    object_key text NOT NULL,
    object_keys text[] NOT NULL,
    artifact_size integer,
    checksum text,
    attempt_count integer DEFAULT 0 NOT NULL,
    lease_token uuid,
    lease_until timestamp(6) with time zone,
    next_attempt_at timestamp(6) with time zone,
    cleanup_verified_at timestamp(6) with time zone,
    failure_code text,
    updated_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT data_export_requests_attempt_check CHECK (((attempt_count >= 0) AND (attempt_count <= 3))),
    CONSTRAINT data_export_requests_checksum_check CHECK (((checksum IS NULL) OR (checksum ~ '^[a-f0-9]{64}$'::text))),
    CONSTRAINT data_export_requests_failure_check CHECK (((failure_code IS NULL) OR (failure_code ~ '^[A-Z][A-Z0-9_]{0,63}$'::text))),
    CONSTRAINT data_export_requests_key_check CHECK (((object_key ~ '^privacy-exports/[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}\.zip$'::text) AND (object_key ~~ (((('privacy-exports/'::text || (user_id)::text) || '/'::text) || (id)::text) || '/%'::text)))),
    CONSTRAINT data_export_requests_keys_count_check CHECK ((((cardinality(object_keys) >= 1) AND (cardinality(object_keys) <= 3)) AND (object_key = ANY (object_keys)))),
    CONSTRAINT data_export_requests_size_check CHECK (((artifact_size IS NULL) OR ((artifact_size >= 1) AND (artifact_size <= 20971520)))),
    CONSTRAINT data_export_requests_status_check CHECK ((status = ANY (ARRAY['REQUESTED'::text, 'PROCESSING'::text, 'READY'::text, 'FAILED'::text, 'EXPIRED'::text, 'CANCELLED'::text])))
);

CREATE TABLE public.access_audits (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    meeting_id uuid,
    actor_user_id uuid,
    actor_guest_id uuid,
    actor_membership_id uuid,
    action text NOT NULL,
    target_type text NOT NULL,
    target_id uuid NOT NULL,
    previous_value text,
    resulting_value text,
    request_id uuid NOT NULL,
    occurred_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT access_audits_action_not_blank CHECK (((length(btrim(action)) > 0) AND (length(btrim(target_type)) > 0))),
    CONSTRAINT access_audits_one_actor CHECK ((num_nonnulls(actor_user_id, actor_guest_id) = 1))
);

CREATE TABLE public.auth_accounts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    account_id text NOT NULL,
    provider_id text NOT NULL,
    access_token text,
    refresh_token text,
    access_token_expires_at timestamp with time zone,
    refresh_token_expires_at timestamp with time zone,
    scope text,
    id_token text,
    password text,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE public.auth_rate_limits (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    key text NOT NULL,
    count integer NOT NULL,
    last_request bigint NOT NULL
);

CREATE TABLE public.auth_sessions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    token text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    ip_address text,
    user_agent text,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE public.auth_verifications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    identifier text NOT NULL,
    value text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE public.privacy_challenges (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    session_id uuid NOT NULL,
    purpose text NOT NULL,
    token_hash text NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    expires_at timestamp(6) with time zone DEFAULT (CURRENT_TIMESTAMP + '00:10:00'::interval) NOT NULL,
    verified_at timestamp(6) with time zone,
    consumed_at timestamp(6) with time zone,
    CONSTRAINT privacy_challenges_purpose_check CHECK ((purpose = ANY (ARRAY['EXPORT'::text, 'DELETE'::text]))),
    CONSTRAINT privacy_challenges_token_hash_check CHECK ((token_hash ~ '^[a-f0-9]{64}$'::text))
);

CREATE TABLE public.retention_holds (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    category text NOT NULL,
    resource_id uuid NOT NULL,
    reason_code text NOT NULL,
    approved_by text NOT NULL,
    review_at timestamp(6) with time zone NOT NULL,
    released_at timestamp(6) with time zone,
    policy_version text NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT retention_hold_category_check CHECK ((category = ANY (ARRAY['AUTH_SESSION'::text, 'AUTH_VERIFICATION'::text, 'PRIVACY_CHALLENGE'::text, 'SECURITY_EVENT'::text, 'DOCUMENT_VERSION'::text, 'WORKSPACE_FILE'::text, 'KNOWLEDGE_DOCUMENT'::text, 'AGENT_MEMORY'::text, 'TRANSCRIPT_CAPTURE'::text, 'AI_INTERACTION'::text]))),
    CONSTRAINT retention_holds_approved_by_check CHECK (((length(approved_by) >= 1) AND (length(approved_by) <= 100))),
    CONSTRAINT retention_holds_reason_code_check CHECK ((reason_code ~ '^[A-Z][A-Z0-9_]{0,63}$'::text))
);

CREATE TABLE public.retention_policies (
    category text NOT NULL,
    policy_version text NOT NULL,
    status text NOT NULL,
    retention_days integer NOT NULL,
    trigger_name text NOT NULL,
    approved_at timestamp(6) with time zone,
    CONSTRAINT retention_audit_positive_days CHECK (((category <> 'SECURITY_EVENT'::text) OR (retention_days > 0))),
    CONSTRAINT retention_policies_category_check CHECK ((category = ANY (ARRAY['AUTH_SESSION'::text, 'AUTH_VERIFICATION'::text, 'PRIVACY_CHALLENGE'::text, 'SECURITY_EVENT'::text, 'DOCUMENT_VERSION'::text]))),
    CONSTRAINT retention_policies_policy_version_check CHECK ((policy_version ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$'::text)),
    CONSTRAINT retention_policies_retention_days_check CHECK (((retention_days >= 0) AND (retention_days <= 3650))),
    CONSTRAINT retention_policies_status_check CHECK ((status = ANY (ARRAY['DRAFT'::text, 'APPROVED'::text]))),
    CONSTRAINT retention_policies_trigger_name_check CHECK ((trigger_name = ANY (ARRAY['EXPIRES_AT'::text, 'OCCURRED_AT'::text, 'CREATED_AT'::text]))),
    CONSTRAINT retention_policy_approval_check CHECK ((((status = 'DRAFT'::text) AND (approved_at IS NULL)) OR ((status = 'APPROVED'::text) AND (approved_at IS NOT NULL)))),
    CONSTRAINT retention_policy_trigger_check CHECK ((((category = 'SECURITY_EVENT'::text) AND (trigger_name = 'OCCURRED_AT'::text)) OR ((category = 'DOCUMENT_VERSION'::text) AND (trigger_name = 'CREATED_AT'::text)) OR ((category <> ALL (ARRAY['SECURITY_EVENT'::text, 'DOCUMENT_VERSION'::text])) AND (trigger_name = 'EXPIRES_AT'::text))))
);

CREATE TABLE public.retention_runs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    category text NOT NULL,
    policy_version text NOT NULL,
    deleted_count integer NOT NULL,
    ran_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE public.security_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_type text NOT NULL,
    actor_type text NOT NULL,
    actor_user_id uuid,
    target_type text,
    target_id uuid,
    outcome text NOT NULL,
    reason_code text,
    request_id uuid NOT NULL,
    occurred_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT security_events_actor_check CHECK ((((actor_type = 'REGISTERED'::text) AND (actor_user_id IS NOT NULL)) OR ((actor_type = ANY (ARRAY['ANONYMOUS'::text, 'SYSTEM'::text])) AND (actor_user_id IS NULL)))),
    CONSTRAINT security_events_outcome_check CHECK ((outcome = ANY (ARRAY['SUCCESS'::text, 'DENIED'::text, 'FAILURE'::text]))),
    CONSTRAINT security_events_reason_code_check CHECK (((reason_code IS NULL) OR (reason_code ~ '^[A-Z][A-Z0-9_]{0,63}$'::text))),
    CONSTRAINT security_events_target_check CHECK ((((target_type IS NULL) AND (target_id IS NULL)) OR ((target_type = ANY (ARRAY['ACCOUNT'::text, 'DATA_EXPORT_REQUEST'::text, 'ACCOUNT_DELETION_REQUEST'::text, 'WORKSPACE_FILE'::text])) AND (target_id IS NOT NULL)) OR ((target_type = 'WORKSPACE'::text) AND (target_id IS NOT NULL) AND (event_type = ANY (ARRAY['workspace.transcription.approved'::text, 'workspace.transcription.revoked'::text, 'embedding.operator.grant'::text, 'embedding.operator.revoke-workspace'::text]))) OR ((target_type = 'EMBEDDING_CONFIGURATION'::text) AND (target_id IS NOT NULL) AND (event_type = ANY (ARRAY['embedding.operator.deploy'::text, 'embedding.operator.revoke-deployment'::text]))) OR ((target_type = 'TRANSCRIPTION_DEPLOYMENT'::text) AND (target_id IS NOT NULL) AND (event_type = ANY (ARRAY['transcription.deployment.approved'::text, 'transcription.deployment.revoked'::text]))))),
    CONSTRAINT security_events_type_check CHECK (((event_type = ANY (ARRAY['account.profile.updated'::text, 'account.preferences.updated'::text, 'account.avatar.updated'::text, 'account.avatar.removed'::text, 'authorization.denied'::text, 'auth.registration.succeeded'::text, 'auth.login.succeeded'::text, 'auth.login.failed'::text, 'auth.password.reset.completed'::text, 'auth.session.revoked'::text, 'privacy.export.requested'::text, 'privacy.export.completed'::text, 'privacy.export.failed'::text, 'privacy.export.downloaded'::text, 'privacy.deletion.requested'::text, 'privacy.deletion.blocked'::text, 'privacy.deletion.access_revoked'::text, 'privacy.deletion.completed'::text, 'privacy.deletion.partial'::text, 'privacy.retention.started'::text, 'privacy.retention.completed'::text, 'privacy.retention.failed'::text, 'file.cleanup.finished'::text])) OR ((actor_type = 'SYSTEM'::text) AND (outcome = 'SUCCESS'::text) AND (target_id IS NOT NULL) AND (((event_type = ANY (ARRAY['workspace.transcription.approved'::text, 'workspace.transcription.revoked'::text])) AND (NOT (target_type IS DISTINCT FROM 'WORKSPACE'::text))) OR ((event_type = ANY (ARRAY['embedding.operator.grant'::text, 'embedding.operator.revoke-workspace'::text])) AND (NOT (target_type IS DISTINCT FROM 'WORKSPACE'::text))) OR ((event_type = ANY (ARRAY['embedding.operator.deploy'::text, 'embedding.operator.revoke-deployment'::text])) AND (NOT (target_type IS DISTINCT FROM 'EMBEDDING_CONFIGURATION'::text))) OR ((event_type = ANY (ARRAY['transcription.deployment.approved'::text, 'transcription.deployment.revoked'::text])) AND (NOT (target_type IS DISTINCT FROM 'TRANSCRIPTION_DEPLOYMENT'::text)))))))
);

CREATE TABLE public.users (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    email text NOT NULL,
    display_name text NOT NULL,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    email_verified boolean DEFAULT false NOT NULL,
    auth_image text,
    avatar_object_key text,
    theme public.theme_preference DEFAULT 'SYSTEM'::public.theme_preference NOT NULL,
    timezone text DEFAULT 'UTC'::text NOT NULL,
    lifecycle_state text DEFAULT 'ACTIVE'::text NOT NULL,
    deletion_requested_at timestamp(6) with time zone,
    CONSTRAINT users_deletion_time_check CHECK ((((lifecycle_state = 'ACTIVE'::text) AND (deletion_requested_at IS NULL)) OR ((lifecycle_state <> 'ACTIVE'::text) AND (deletion_requested_at IS NOT NULL)))),
    CONSTRAINT users_display_name_not_blank CHECK ((length(btrim(display_name)) > 0)),
    CONSTRAINT users_email_not_blank CHECK ((length(btrim(email)) > 0)),
    CONSTRAINT users_lifecycle_state_check CHECK ((lifecycle_state = ANY (ARRAY['ACTIVE'::text, 'DELETION_PENDING'::text, 'DELETED'::text]))),
    CONSTRAINT users_timezone_not_blank CHECK ((length(btrim(timezone)) > 0))
);

CREATE TABLE public.workspace_invitations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    email text NOT NULL,
    role public.workspace_role NOT NULL,
    token_hash text NOT NULL,
    status public.workspace_invitation_status DEFAULT 'PENDING'::public.workspace_invitation_status NOT NULL,
    delivery_status public.invitation_delivery_status DEFAULT 'PENDING'::public.invitation_delivery_status NOT NULL,
    invited_by_membership_id uuid NOT NULL,
    expires_at timestamp(6) with time zone NOT NULL,
    last_issued_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    accepted_at timestamp(6) with time zone,
    accepted_by_user_id uuid,
    revoked_at timestamp(6) with time zone,
    revoked_by_membership_id uuid,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT workspace_invitations_email_normalized CHECK (((email = lower(btrim(email))) AND (email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'::text))),
    CONSTRAINT workspace_invitations_expiry_valid CHECK (((expires_at > created_at) AND (expires_at > last_issued_at))),
    CONSTRAINT workspace_invitations_role_allowed CHECK ((role = ANY (ARRAY['ADMIN'::public.workspace_role, 'MEMBER'::public.workspace_role]))),
    CONSTRAINT workspace_invitations_state_valid CHECK ((((status = 'ACCEPTED'::public.workspace_invitation_status) AND (accepted_at IS NOT NULL) AND (accepted_by_user_id IS NOT NULL) AND (revoked_at IS NULL) AND (revoked_by_membership_id IS NULL)) OR ((status = 'REVOKED'::public.workspace_invitation_status) AND (revoked_at IS NOT NULL) AND (revoked_by_membership_id IS NOT NULL) AND (accepted_at IS NULL) AND (accepted_by_user_id IS NULL)) OR ((status = ANY (ARRAY['PENDING'::public.workspace_invitation_status, 'EXPIRED'::public.workspace_invitation_status])) AND (accepted_at IS NULL) AND (accepted_by_user_id IS NULL) AND (revoked_at IS NULL) AND (revoked_by_membership_id IS NULL))))
);

CREATE TABLE public.workspace_members (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    user_id uuid NOT NULL,
    role public.workspace_role NOT NULL,
    removed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT workspace_members_removed_at_valid CHECK (((removed_at IS NULL) OR (removed_at >= created_at)))
);

CREATE TABLE public.workspaces (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    type public.workspace_type DEFAULT 'ORGANIZATION'::public.workspace_type NOT NULL,
    closed_at timestamp(6) with time zone,
    CONSTRAINT workspaces_closed_personal_only CHECK (((closed_at IS NULL) OR (type = 'PERSONAL'::public.workspace_type))),
    CONSTRAINT workspaces_name_not_blank CHECK ((length(btrim(name)) > 0))
);

-- Initial retention categories are drafts until the operator sets policy.
INSERT INTO public.retention_policies VALUES ('AUTH_SESSION', 'VRT-036-DRAFT-1', 'DRAFT', 0, 'EXPIRES_AT', NULL);
INSERT INTO public.retention_policies VALUES ('AUTH_VERIFICATION', 'VRT-036-DRAFT-1', 'DRAFT', 0, 'EXPIRES_AT', NULL);
INSERT INTO public.retention_policies VALUES ('PRIVACY_CHALLENGE', 'VRT-036-DRAFT-1', 'DRAFT', 0, 'EXPIRES_AT', NULL);
INSERT INTO public.retention_policies VALUES ('SECURITY_EVENT', 'VRT-036-DRAFT-1', 'DRAFT', 1, 'OCCURRED_AT', NULL);
INSERT INTO public.retention_policies VALUES ('DOCUMENT_VERSION', 'VRT-077-DRAFT-1', 'DRAFT', 0, 'CREATED_AT', NULL);

COMMIT;

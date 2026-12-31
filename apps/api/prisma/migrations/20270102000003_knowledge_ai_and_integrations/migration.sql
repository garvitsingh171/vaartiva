BEGIN;

CREATE TABLE public.collaboration_activities (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    meeting_id uuid,
    occurrence_id uuid,
    actor_user_id uuid,
    event_type character varying(64) NOT NULL,
    resource_type character varying(32) NOT NULL,
    resource_id uuid NOT NULL,
    recipient_membership_id uuid,
    event_key character varying(200) NOT NULL,
    created_at timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    delivery_after uuid,
    delivered_at timestamp(3) with time zone,
    CONSTRAINT collaboration_activity_type_ck CHECK (((resource_type)::text = ANY ((ARRAY['task'::character varying, 'file'::character varying, 'comment'::character varying, 'mention'::character varying, 'agenda'::character varying, 'decision'::character varying, 'poll'::character varying, 'membership'::character varying, 'invitation'::character varying, 'meeting'::character varying, 'knowledge'::character varying, 'publication'::character varying])::text[])))
);

CREATE TABLE public.knowledge_governance_policies (
    workspace_id uuid NOT NULL,
    version character varying(100) NOT NULL,
    approval_reference character varying(250) NOT NULL,
    notice character varying(4000) NOT NULL,
    transcript_indexing_allowed boolean DEFAULT false NOT NULL,
    personal_memory_allowed boolean DEFAULT false NOT NULL,
    organization_memory_allowed boolean DEFAULT false NOT NULL,
    transcript_max_age_seconds integer,
    memory_max_age_seconds integer,
    updated_at timestamp(6) with time zone DEFAULT now() NOT NULL,
    live_transcription_allowed boolean DEFAULT false NOT NULL,
    selective_transcription_allowed boolean DEFAULT false NOT NULL,
    transcription_provider_id character varying(100),
    transcription_max_age_seconds integer,
    public_ai_allowed boolean DEFAULT false NOT NULL,
    public_ai_provider_id character varying(100),
    public_ai_max_age_seconds integer,
    public_ai_voice_allowed boolean DEFAULT false NOT NULL,
    transcript_ai_context_allowed boolean DEFAULT false NOT NULL,
    keyword_activation_allowed boolean DEFAULT false NOT NULL,
    proactive_facilitation_allowed boolean DEFAULT false NOT NULL,
    keyword_phrases jsonb DEFAULT '["hey vaartiva", "हे वार्तिवा", "हे वार्टीवा"]'::jsonb NOT NULL,
    revision integer DEFAULT 1 NOT NULL,
    approval_scope jsonb DEFAULT '{}'::jsonb NOT NULL,
    saved_transcription_allowed boolean DEFAULT false NOT NULL,
    CONSTRAINT keyword_phrases_bound CHECK (((jsonb_typeof(keyword_phrases) = 'array'::text) AND ((jsonb_array_length(keyword_phrases) >= 1) AND (jsonb_array_length(keyword_phrases) <= 3)) AND (keyword_phrases <@ '["hey vaartiva", "हे वार्तिवा", "हे वार्टीवा"]'::jsonb))),
    CONSTRAINT knowledge_governance_approval_ck CHECK ((((version)::text ~ '^APPROVED-[A-Za-z0-9._-]{1,90}$'::text) AND (length(btrim((approval_reference)::text)) > 0) AND (length(btrim((notice)::text)) > 0) AND ((NOT transcript_indexing_allowed) OR COALESCE((transcript_max_age_seconds > 0), false)) AND (((NOT personal_memory_allowed) AND (NOT organization_memory_allowed)) OR COALESCE((memory_max_age_seconds > 0), false)))),
    CONSTRAINT knowledge_governance_policies_approval_scope_check CHECK ((jsonb_typeof(approval_scope) = 'object'::text)),
    CONSTRAINT knowledge_governance_policies_revision_check CHECK ((revision > 0)),
    CONSTRAINT public_ai_policy_ck CHECK (((NOT public_ai_allowed) OR (((public_ai_provider_id)::text ~ '^[a-z][a-z0-9._-]{0,99}$'::text) AND (public_ai_max_age_seconds > 0) AND (public_ai_provider_id IS NOT NULL) AND (public_ai_max_age_seconds IS NOT NULL)))),
    CONSTRAINT transcription_policy_ck CHECK (((NOT live_transcription_allowed) OR ((transcription_provider_id IS NOT NULL) AND ((transcription_provider_id)::text ~ '^[a-z][a-z0-9._-]{0,99}$'::text) AND (transcription_max_age_seconds IS NOT NULL) AND (transcription_max_age_seconds > 0))))
);

CREATE TABLE public.knowledge_publications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    source_document_id uuid NOT NULL,
    source_version_id uuid NOT NULL,
    source_run_id uuid NOT NULL,
    source_head_version_id uuid NOT NULL,
    source_head_run_id uuid NOT NULL,
    destination_scope_id uuid NOT NULL,
    creator_membership_id uuid NOT NULL,
    request_id uuid NOT NULL,
    title character varying(200) NOT NULL,
    sanitized_text text NOT NULL,
    redactions jsonb NOT NULL,
    processing_config jsonb NOT NULL,
    processing_config_hash character varying(64) NOT NULL,
    fingerprint character varying(64) NOT NULL,
    status character varying(16) DEFAULT 'DRAFT'::character varying NOT NULL,
    reviewer_membership_id uuid,
    reviewed_at timestamp(6) with time zone,
    approved_fingerprint character varying(64),
    derivative_document_id uuid,
    derivative_version_id uuid,
    lease_token uuid,
    lease_until timestamp(6) with time zone,
    attempts integer DEFAULT 0 NOT NULL,
    failure_code character varying(40),
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    published_at timestamp(6) with time zone,
    withdrawn_at timestamp(6) with time zone,
    CONSTRAINT knowledge_publication_approval_ck CHECK ((((status)::text <> ALL ((ARRAY['APPROVED'::character varying, 'PROCESSING'::character varying, 'PUBLISHED'::character varying])::text[])) OR (((approved_fingerprint)::text = (fingerprint)::text) AND (reviewer_membership_id IS NOT NULL) AND (reviewed_at IS NOT NULL)))),
    CONSTRAINT knowledge_publication_content_ck CHECK ((((length(btrim((title)::text)) >= 1) AND (length(btrim((title)::text)) <= 200)) AND (octet_length(sanitized_text) <= 1000000) AND (((status)::text = 'WITHDRAWN'::text) OR (length(btrim(sanitized_text)) > 0)) AND (jsonb_typeof(redactions) = 'array'::text))),
    CONSTRAINT knowledge_publications_attempts_check CHECK (((attempts >= 0) AND (attempts <= 3))),
    CONSTRAINT knowledge_publications_fingerprint_check CHECK (((fingerprint)::text ~ '^[a-f0-9]{64}$'::text)),
    CONSTRAINT knowledge_publications_processing_config_hash_check CHECK (((processing_config_hash)::text ~ '^[a-f0-9]{64}$'::text)),
    CONSTRAINT knowledge_publications_status_check CHECK (((status)::text = ANY ((ARRAY['DRAFT'::character varying, 'IN_REVIEW'::character varying, 'APPROVED'::character varying, 'PROCESSING'::character varying, 'PUBLISHED'::character varying, 'REJECTED'::character varying, 'FAILED'::character varying, 'WITHDRAWN'::character varying])::text[])))
);

CREATE TABLE public.meeting_ai_interactions (
    id uuid NOT NULL,
    session_id uuid NOT NULL,
    requester_id uuid NOT NULL,
    prompt text NOT NULL,
    response text,
    status character varying(16) NOT NULL,
    generation integer NOT NULL,
    sources jsonb DEFAULT '[]'::jsonb NOT NULL,
    usage jsonb,
    failure_code character varying(32),
    invalidated_at timestamp(6) with time zone,
    created_at timestamp(6) with time zone DEFAULT clock_timestamp() NOT NULL,
    updated_at timestamp(6) with time zone DEFAULT clock_timestamp() NOT NULL,
    retain_until timestamp(6) with time zone NOT NULL,
    voice_requested boolean DEFAULT false NOT NULL,
    response_revision integer DEFAULT 0 NOT NULL,
    audio_state character varying(16) DEFAULT 'NONE'::character varying NOT NULL,
    state_version bigint DEFAULT 1 NOT NULL,
    execution_stage character varying(16) DEFAULT 'QUEUED'::character varying NOT NULL,
    deadline_at timestamp(6) with time zone DEFAULT (clock_timestamp() + '00:01:30'::interval) NOT NULL,
    context_metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    stream_segments jsonb DEFAULT '[]'::jsonb NOT NULL,
    published_characters integer DEFAULT 0 NOT NULL,
    invocation_kind text DEFAULT 'EXPLICIT'::text NOT NULL,
    invocation_key text,
    source_suggestion_id uuid,
    source_track_id uuid,
    consent_sequence bigint,
    agent_instance_id uuid,
    floor_generation integer,
    CONSTRAINT meeting_ai_interactions_audio_state_check CHECK (((audio_state)::text = ANY ((ARRAY['NONE'::character varying, 'READY'::character varying, 'SPEAKING'::character varying, 'COMPLETED'::character varying, 'FAILED'::character varying, 'UNAVAILABLE'::character varying, 'CANCELLED'::character varying])::text[]))),
    CONSTRAINT meeting_ai_interactions_check CHECK ((((status)::text <> 'COMPLETED'::text) OR (response IS NOT NULL) OR (invalidated_at IS NOT NULL))),
    CONSTRAINT meeting_ai_interactions_invocation_kind_check CHECK ((invocation_kind = ANY (ARRAY['EXPLICIT'::text, 'PROACTIVE'::text, 'KEYWORD'::text]))),
    CONSTRAINT meeting_ai_interactions_prompt_check CHECK ((((octet_length(prompt) >= 1) AND (octet_length(prompt) <= 8000)) AND (length(btrim(prompt)) > 0))),
    CONSTRAINT meeting_ai_interactions_published_characters_check CHECK ((published_characters >= 0)),
    CONSTRAINT meeting_ai_interactions_response_check CHECK ((octet_length(response) <= 32000)),
    CONSTRAINT meeting_ai_interactions_status_check CHECK (((status)::text = ANY ((ARRAY['QUEUED'::character varying, 'GENERATING'::character varying, 'SPEAKING'::character varying, 'COMPLETED'::character varying, 'CANCELLED'::character varying, 'FAILED'::character varying, 'TIMED_OUT'::character varying])::text[]))),
    CONSTRAINT meeting_ai_interactions_stream_segments_check CHECK (((jsonb_typeof(stream_segments) = 'array'::text) AND (jsonb_array_length(stream_segments) <= 64)))
);

CREATE TABLE public.transcription_deployments (
    id uuid NOT NULL,
    mode character varying(12) NOT NULL,
    approval_reference character varying(120) NOT NULL,
    expires_at timestamp(6) with time zone NOT NULL,
    revoked_at timestamp(6) with time zone,
    retention_seconds integer NOT NULL,
    reservation_seconds integer NOT NULL,
    rate_micro_usd integer NOT NULL,
    daily_micro_usd integer NOT NULL,
    workspace_daily_micro_usd integer NOT NULL,
    max_meetings integer NOT NULL,
    max_streams integer NOT NULL,
    max_workspace_streams integer NOT NULL,
    max_meeting_streams integer NOT NULL,
    max_meeting_audio_seconds integer NOT NULL,
    synthetic_audio_seconds integer,
    CONSTRAINT transcription_deployments_approval_reference_check CHECK ((length(btrim((approval_reference)::text)) >= 3)),
    CONSTRAINT transcription_deployments_check CHECK (((workspace_daily_micro_usd >= 1) AND (workspace_daily_micro_usd <= daily_micro_usd))),
    CONSTRAINT transcription_deployments_check1 CHECK (((max_workspace_streams >= 1) AND (max_workspace_streams <= max_streams))),
    CONSTRAINT transcription_deployments_check2 CHECK (((max_meeting_streams >= 1) AND (max_meeting_streams <= LEAST(6, max_workspace_streams)))),
    CONSTRAINT transcription_deployments_check3 CHECK (((max_meeting_audio_seconds >= reservation_seconds) AND (max_meeting_audio_seconds <= 86400))),
    CONSTRAINT transcription_deployments_check4 CHECK (((((mode)::text = 'synthetic'::text) AND (synthetic_audio_seconds IS NOT NULL) AND ((synthetic_audio_seconds >= 1) AND (synthetic_audio_seconds <= 300))) OR (((mode)::text = 'production'::text) AND (synthetic_audio_seconds IS NULL)))),
    CONSTRAINT transcription_deployments_daily_micro_usd_check CHECK ((daily_micro_usd > 0)),
    CONSTRAINT transcription_deployments_max_meetings_check CHECK (((max_meetings >= 1) AND (max_meetings <= 10000))),
    CONSTRAINT transcription_deployments_max_streams_check CHECK (((max_streams >= 1) AND (max_streams <= 10000))),
    CONSTRAINT transcription_deployments_mode_check CHECK (((mode)::text = ANY ((ARRAY['synthetic'::character varying, 'production'::character varying])::text[]))),
    CONSTRAINT transcription_deployments_rate_micro_usd_check CHECK (((rate_micro_usd >= 1) AND (rate_micro_usd <= 100000000))),
    CONSTRAINT transcription_deployments_reservation_seconds_check CHECK (((reservation_seconds >= 1) AND (reservation_seconds <= 600))),
    CONSTRAINT transcription_deployments_retention_seconds_check CHECK (((retention_seconds >= 1) AND (retention_seconds <= 31536000)))
);

CREATE TABLE public.agent_delegations (
    id uuid NOT NULL,
    workspace_id uuid NOT NULL,
    meeting_id uuid NOT NULL,
    occurrence_id uuid,
    owner_id uuid NOT NULL,
    agent_instance_id uuid NOT NULL,
    capability text NOT NULL,
    audience text DEFAULT 'private'::text NOT NULL,
    effective_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    expires_at timestamp(6) with time zone NOT NULL,
    revoked_at timestamp(6) with time zone,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT delegation_bounds CHECK (((audience = 'private'::text) AND (capability = ANY (ARRAY['knowledge_retrieval'::text, 'structured_analysis'::text, 'draft_summary'::text])) AND (expires_at > effective_at) AND (expires_at <= (created_at + '01:00:00'::interval))))
);

ALTER TABLE ONLY public.agent_delegations FORCE ROW LEVEL SECURITY;

CREATE TABLE public.agent_executions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    requester_id uuid NOT NULL,
    session_id uuid NOT NULL,
    meeting_id uuid,
    occurrence_id uuid,
    agent_id text NOT NULL,
    version text NOT NULL,
    purpose text NOT NULL,
    audience text DEFAULT 'private'::text NOT NULL,
    question text NOT NULL,
    identity text NOT NULL,
    status text DEFAULT 'QUEUED'::text NOT NULL,
    sources jsonb NOT NULL,
    output jsonb,
    usage jsonb,
    attempts integer DEFAULT 0 NOT NULL,
    lease_token uuid,
    lease_until timestamp with time zone,
    deadline timestamp with time zone NOT NULL,
    error_code text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    agent_instance_id uuid,
    checkpoint jsonb DEFAULT '{"stage": "ACCEPTED", "generation": 0, "schemaVersion": 1}'::jsonb NOT NULL,
    delegation_id uuid,
    destination text DEFAULT 'PRIVATE_ASSISTANT_TEXT'::text NOT NULL,
    ownership_generation integer DEFAULT 0 NOT NULL,
    CONSTRAINT agent_checkpoint_bound CHECK (((jsonb_typeof(checkpoint) = 'object'::text) AND (checkpoint ?& ARRAY['schemaVersion'::text, 'stage'::text, 'generation'::text]) AND ((checkpoint ->> 'schemaVersion'::text) = '1'::text) AND ((checkpoint ->> 'stage'::text) = ANY (ARRAY['ACCEPTED'::text, 'CONTEXT_READY'::text, 'INVOKING'::text, 'RESULT_VALIDATED'::text, 'COMPLETED'::text, 'TERMINAL'::text])) AND ((((checkpoint - 'schemaVersion'::text) - 'stage'::text) - 'generation'::text) = '{}'::jsonb) AND (((checkpoint ->> 'generation'::text))::integer = ownership_generation) AND (ownership_generation >= 0) AND (octet_length((checkpoint)::text) <= 150))),
    CONSTRAINT agent_checkpoint_types CHECK (((jsonb_typeof((checkpoint -> 'schemaVersion'::text)) = 'number'::text) AND (jsonb_typeof((checkpoint -> 'generation'::text)) = 'number'::text) AND (jsonb_typeof((checkpoint -> 'stage'::text)) = 'string'::text))),
    CONSTRAINT agent_destination_bound CHECK ((destination = ANY (ARRAY['PRIVATE_ASSISTANT_TEXT'::text, 'PRIVATE_WHISPER_TEXT'::text]))),
    CONSTRAINT agent_executions_bounds CHECK (((audience = 'private'::text) AND (version = '1.0.0'::text) AND (purpose = ANY (ARRAY['knowledge'::text, 'decision_analysis'::text, 'summary'::text])) AND (status = ANY (ARRAY['QUEUED'::text, 'PROCESSING'::text, 'COMPLETED'::text, 'FAILED'::text, 'CANCELLED'::text, 'TIMED_OUT'::text])) AND ((attempts >= 0) AND (attempts <= 2)) AND ((length(question) >= 1) AND (length(question) <= 2000)) AND (jsonb_typeof(sources) = 'array'::text) AND ((jsonb_array_length(sources) >= 1) AND (jsonb_array_length(sources) <= 4)) AND ((purpose = 'knowledge'::text) OR (meeting_id IS NOT NULL)) AND ((occurrence_id IS NULL) OR (meeting_id IS NOT NULL)) AND ((output IS NULL) OR (status = 'COMPLETED'::text))))
);

ALTER TABLE ONLY public.agent_executions FORCE ROW LEVEL SECURITY;

CREATE TABLE public.agent_memories (
    id uuid NOT NULL,
    workspace_id uuid NOT NULL,
    scope_id uuid NOT NULL,
    owner_membership_id uuid NOT NULL,
    category character varying(32) NOT NULL,
    purpose character varying(32) NOT NULL,
    content character varying(2000),
    origin character varying(20) NOT NULL,
    policy_version character varying(100) NOT NULL,
    request_digest character varying(64) NOT NULL,
    revision integer DEFAULT 1 NOT NULL,
    expires_at timestamp(6) with time zone NOT NULL,
    revoked_at timestamp(6) with time zone,
    deleted_at timestamp(6) with time zone,
    cleaned_at timestamp(6) with time zone,
    created_at timestamp(6) with time zone DEFAULT now() NOT NULL,
    updated_at timestamp(6) with time zone DEFAULT now() NOT NULL,
    CONSTRAINT agent_memories_category_check CHECK (((category)::text = ANY ((ARRAY['PREFERENCE'::character varying, 'APPROVED_CONTEXT'::character varying])::text[]))),
    CONSTRAINT agent_memories_check CHECK (((expires_at > created_at) AND ((content IS NULL) OR (length(btrim((content)::text)) > 0)) AND ((cleaned_at IS NULL) OR (content IS NULL)))),
    CONSTRAINT agent_memories_origin_check CHECK (((origin)::text = ANY ((ARRAY['USER_SUPPLIED'::character varying, 'SOURCE_APPROVED'::character varying])::text[]))),
    CONSTRAINT agent_memories_purpose_check CHECK (((purpose)::text = ANY ((ARRAY['PERSONAL_ASSISTANCE'::character varying, 'ORGANIZATION_ASSISTANCE'::character varying])::text[]))),
    CONSTRAINT agent_memories_request_digest_check CHECK (((request_digest)::text ~ '^[a-f0-9]{64}$'::text)),
    CONSTRAINT agent_memories_revision_check CHECK ((revision > 0))
);

CREATE TABLE public.agent_memory_preferences (
    membership_id uuid NOT NULL,
    workspace_id uuid NOT NULL,
    enabled boolean DEFAULT false NOT NULL,
    policy_version character varying(100) NOT NULL,
    revision integer DEFAULT 1 NOT NULL,
    updated_at timestamp(6) with time zone DEFAULT now() NOT NULL,
    CONSTRAINT agent_memory_preferences_revision_check CHECK ((revision > 0))
);

CREATE TABLE public.agent_memory_sources (
    memory_id uuid NOT NULL,
    document_id uuid NOT NULL,
    version_id uuid NOT NULL,
    run_id uuid NOT NULL,
    block integer NOT NULL,
    start_offset integer NOT NULL,
    end_offset integer NOT NULL,
    CONSTRAINT agent_memory_sources_block_check CHECK ((block >= 0)),
    CONSTRAINT agent_memory_sources_check CHECK (((end_offset > start_offset) AND ((end_offset - start_offset) <= 10000))),
    CONSTRAINT agent_memory_sources_start_offset_check CHECK ((start_offset >= 0))
);

CREATE TABLE public.ai_deployment_authorizations (
    id character varying(32) NOT NULL,
    max_age_seconds integer NOT NULL,
    authorized_at timestamp(6) with time zone DEFAULT now() NOT NULL,
    revoked_at timestamp(6) with time zone,
    CONSTRAINT ai_deployment_authorizations_id_check CHECK (((id)::text = 'local-synthetic'::text)),
    CONSTRAINT ai_deployment_authorizations_max_age_seconds_check CHECK (((max_age_seconds >= 60) AND (max_age_seconds <= 86400)))
);

CREATE TABLE public.assistant_provider_deployments (
    id uuid NOT NULL,
    project_id character varying(100) NOT NULL,
    model character varying(100) NOT NULL,
    region character varying(6) DEFAULT 'global'::character varying NOT NULL,
    approval_reference character varying(120) NOT NULL,
    entitlement_reference character varying(120) NOT NULL,
    pricing_version character varying(100) NOT NULL,
    input_rate integer NOT NULL,
    output_rate integer NOT NULL,
    max_input_bytes integer NOT NULL,
    max_output_tokens integer NOT NULL,
    max_requests integer NOT NULL,
    budget_micro_usd integer NOT NULL,
    approved_at timestamp(6) with time zone DEFAULT clock_timestamp() NOT NULL,
    expires_at timestamp(6) with time zone NOT NULL,
    revoked_at timestamp(6) with time zone,
    speech_model character varying(100),
    speech_rate integer,
    revocation_reference character varying(64),
    CONSTRAINT assistant_india_speech_configuration_ck CHECK ((((speech_model IS NULL) AND (speech_rate IS NULL)) OR ((speech_model IS NOT NULL) AND ((speech_model)::text ~ '^flux-[a-z0-9-]+-(en|hi)$'::text) AND (speech_rate IS NOT NULL) AND ((speech_rate >= 1) AND (speech_rate <= 1000000000))))),
    CONSTRAINT assistant_provider_deployments_approval_reference_check CHECK ((length(btrim((approval_reference)::text)) >= 3)),
    CONSTRAINT assistant_provider_deployments_budget_micro_usd_check CHECK ((budget_micro_usd > 0)),
    CONSTRAINT assistant_provider_deployments_check CHECK (((expires_at > approved_at) AND (expires_at <= (approved_at + '366 days'::interval)))),
    CONSTRAINT assistant_provider_deployments_entitlement_reference_check CHECK ((length(btrim((entitlement_reference)::text)) >= 3)),
    CONSTRAINT assistant_provider_deployments_input_rate_check CHECK (((input_rate >= 1) AND (input_rate <= 1000000000))),
    CONSTRAINT assistant_provider_deployments_max_input_bytes_check CHECK (((max_input_bytes >= 1024) AND (max_input_bytes <= 32000))),
    CONSTRAINT assistant_provider_deployments_max_output_tokens_check CHECK (((max_output_tokens >= 16) AND (max_output_tokens <= 8192))),
    CONSTRAINT assistant_provider_deployments_max_requests_check CHECK (((max_requests >= 1) AND (max_requests <= 100000))),
    CONSTRAINT assistant_provider_deployments_model_check CHECK (((model)::text ~ '^[a-z0-9][a-z0-9._-]*$'::text)),
    CONSTRAINT assistant_provider_deployments_output_rate_check CHECK (((output_rate >= 1) AND (output_rate <= 1000000000))),
    CONSTRAINT assistant_provider_deployments_pricing_version_check CHECK ((length(btrim((pricing_version)::text)) >= 3)),
    CONSTRAINT assistant_provider_deployments_project_id_check CHECK (((project_id)::text ~ '^proj_[A-Za-z0-9_-]+$'::text)),
    CONSTRAINT assistant_provider_deployments_region_check CHECK (((region)::text = 'global'::text))
);

CREATE TABLE public.assistant_provider_grants (
    deployment_id uuid NOT NULL,
    workspace_id uuid NOT NULL,
    -- A null meeting applies the workspace budget to all its meetings.
    meeting_id uuid,
    policy_reference character varying(250) NOT NULL,
    approval_reference character varying(120) NOT NULL,
    max_requests integer NOT NULL,
    budget_micro_usd integer NOT NULL,
    meeting_micro_usd integer NOT NULL,
    user_micro_usd integer NOT NULL,
    revoked_at timestamp(6) with time zone,
    speech_allowed boolean DEFAULT false NOT NULL,
    revocation_reference character varying(64),
    CONSTRAINT assistant_provider_grants_approval_reference_check CHECK ((length(btrim((approval_reference)::text)) >= 3)),
    CONSTRAINT assistant_provider_grants_budget_micro_usd_check CHECK ((budget_micro_usd > 0)),
    CONSTRAINT assistant_provider_grants_check CHECK (((meeting_micro_usd >= 1) AND (meeting_micro_usd <= budget_micro_usd))),
    CONSTRAINT assistant_provider_grants_check1 CHECK (((user_micro_usd >= 1) AND (user_micro_usd <= meeting_micro_usd))),
    CONSTRAINT assistant_provider_grants_max_requests_check CHECK (((max_requests >= 1) AND (max_requests <= 100000)))
);

CREATE TABLE public.assistant_provider_reservations (
    request_id uuid NOT NULL,
    deployment_id uuid NOT NULL,
    workspace_id uuid NOT NULL,
    meeting_id uuid NOT NULL,
    requester_key character varying(64) NOT NULL,
    reserved_micro_usd integer NOT NULL,
    charged_micro_usd integer NOT NULL,
    input_tokens integer,
    output_tokens integer,
    status character varying(12) NOT NULL,
    expires_at timestamp(6) with time zone NOT NULL,
    created_at timestamp(6) with time zone DEFAULT clock_timestamp() NOT NULL,
    settled_at timestamp(6) with time zone,
    segment integer DEFAULT '-1'::integer NOT NULL,
    speech_characters integer,
    CONSTRAINT assistant_provider_reservations_check CHECK (((charged_micro_usd >= 0) AND (charged_micro_usd <= reserved_micro_usd))),
    CONSTRAINT assistant_provider_reservations_reserved_micro_usd_check CHECK ((reserved_micro_usd > 0)),
    CONSTRAINT assistant_provider_reservations_segment_check CHECK (((segment >= '-1'::integer) AND (segment <= 63))),
    CONSTRAINT assistant_provider_reservations_speech_characters_check CHECK (((speech_characters >= 1) AND (speech_characters <= 4000))),
    CONSTRAINT assistant_provider_reservations_status_check CHECK (((status)::text = ANY ((ARRAY['RESERVED'::character varying, 'MEASURED'::character varying, 'UNCERTAIN'::character varying, 'EXPIRED'::character varying])::text[])))
);

CREATE TABLE public.connector_action_executions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    proposal_id uuid,
    operation_key text NOT NULL,
    digest text NOT NULL,
    workspace_id uuid NOT NULL,
    owner_id uuid NOT NULL,
    session_id uuid NOT NULL,
    status text DEFAULT 'QUEUED'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    generation integer DEFAULT 0 NOT NULL,
    lease_token uuid,
    lease_until timestamp(6) with time zone,
    deadline timestamp(6) with time zone NOT NULL,
    next_attempt_at timestamp(6) with time zone,
    dispatched_at timestamp(6) with time zone,
    completed_at timestamp(6) with time zone,
    error_code text,
    result jsonb,
    simulation boolean DEFAULT true NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT connector_action_executions_attempts_check CHECK (((attempts >= 0) AND (attempts <= 3))),
    CONSTRAINT connector_action_executions_generation_check CHECK ((generation >= 0)),
    CONSTRAINT connector_action_executions_status_check CHECK ((status = ANY (ARRAY['QUEUED'::text, 'RUNNING'::text, 'SUCCEEDED'::text, 'FAILED'::text, 'CANCELLED'::text, 'RETRY_SCHEDULED'::text, 'RECONCILIATION_REQUIRED'::text])))
);

CREATE TABLE public.connector_action_proposals (
    id uuid NOT NULL,
    workspace_id uuid NOT NULL,
    owner_id uuid NOT NULL,
    connection_id uuid NOT NULL,
    request_id uuid NOT NULL,
    envelope jsonb NOT NULL,
    digest text NOT NULL,
    status text DEFAULT 'PENDING'::text NOT NULL,
    expires_at timestamp(6) with time zone NOT NULL,
    decided_at timestamp(6) with time zone,
    execution_id uuid,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT connector_action_proposals_digest_check CHECK ((digest ~ '^sha256:v1:[a-f0-9]{64}$'::text)),
    CONSTRAINT connector_action_proposals_status_check CHECK ((status = ANY (ARRAY['PENDING'::text, 'APPROVED'::text, 'REJECTED'::text, 'EXPIRED'::text, 'INVALIDATED'::text]))),
    CONSTRAINT connector_proposal_envelope_scope_ck CHECK ((((envelope ->> 'id'::text) = (id)::text) AND ((envelope ->> 'workspaceId'::text) = (workspace_id)::text) AND ((envelope ->> 'requesterId'::text) = (owner_id)::text) AND ((envelope ->> 'connectionId'::text) = (connection_id)::text) AND ((envelope ->> 'audience'::text) = 'private'::text) AND ((envelope ->> 'approval'::text) = 'owner'::text) AND ((envelope ->> 'schemaVersion'::text) = '1'::text) AND (((execution_id IS NOT NULL) AND ((envelope ->> 'executionId'::text) = (execution_id)::text) AND (NOT (envelope ? 'source'::text))) OR ((execution_id IS NULL) AND ((envelope -> 'executionId'::text) = 'null'::jsonb) AND ((envelope ->> 'agentId'::text) = 'human'::text) AND (((envelope -> 'source'::text) ->> 'kind'::text) = ANY (ARRAY['notes'::text, 'task'::text, 'summary'::text, 'drive'::text, 'external-artifact'::text])) AND ((length(((envelope -> 'source'::text) ->> 'revision'::text)) >= 1) AND (length(((envelope -> 'source'::text) ->> 'revision'::text)) <= 100))))))
);

CREATE TABLE public.connector_document_imports (
    id uuid NOT NULL,
    workspace_id uuid NOT NULL,
    owner_id uuid NOT NULL,
    connection_id uuid NOT NULL,
    scope_id uuid NOT NULL,
    external_id text NOT NULL,
    source_revision text NOT NULL,
    authorization_revision integer NOT NULL,
    document_id uuid NOT NULL,
    display_name text NOT NULL,
    mime_type text NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    provider_id text,
    external_meeting_id text,
    external_occurrence_id text,
    artifact_kind text,
    policy_reference text,
    CONSTRAINT external_import_provenance_ck CHECK ((((provider_id IS NULL) AND (external_meeting_id IS NULL) AND (external_occurrence_id IS NULL) AND (artifact_kind IS NULL) AND (policy_reference IS NULL)) OR ((provider_id = 'google-meet'::text) AND (external_meeting_id IS NOT NULL) AND (external_occurrence_id IS NOT NULL) AND (artifact_kind = 'transcript'::text) AND (policy_reference IS NOT NULL))))
);

CREATE TABLE public.connector_sync_records (
    id uuid NOT NULL,
    workspace_id uuid NOT NULL,
    owner_id uuid NOT NULL,
    scope_id uuid NOT NULL,
    external_id text NOT NULL,
    revision text NOT NULL,
    modified_at timestamp(6) with time zone NOT NULL,
    deleted boolean NOT NULL,
    locally_erased boolean DEFAULT false NOT NULL,
    seen_cycle uuid NOT NULL,
    CONSTRAINT connector_sync_records_check CHECK ((((length(external_id) >= 1) AND (length(external_id) <= 256)) AND ((length(revision) >= 1) AND (length(revision) <= 500))))
);

CREATE TABLE public.connector_sync_scopes (
    id uuid NOT NULL,
    workspace_id uuid NOT NULL,
    owner_id uuid NOT NULL,
    connection_id uuid NOT NULL,
    connector_id text NOT NULL,
    connector_version text DEFAULT '1.0.0'::text NOT NULL,
    resource_type text NOT NULL,
    resource_id text NOT NULL,
    authorization_revision integer NOT NULL,
    configuration jsonb DEFAULT '{}'::jsonb NOT NULL,
    cursor jsonb,
    status text DEFAULT 'IDLE'::text NOT NULL,
    generation integer DEFAULT 0 NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    pages integer DEFAULT 0 NOT NULL,
    requested_revision integer DEFAULT 0 NOT NULL,
    claimed_revision integer DEFAULT 0 NOT NULL,
    cycle_id uuid NOT NULL,
    lease_token uuid,
    lease_until timestamp(6) with time zone,
    retry_at timestamp(6) with time zone,
    last_success_at timestamp(6) with time zone,
    error_code text,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT connector_sync_scopes_check CHECK (((connector_id = ANY (ARRAY['github'::text, 'google-calendar'::text, 'slack'::text])) AND (connector_version = '1.0.0'::text))),
    CONSTRAINT connector_sync_scopes_check1 CHECK (((resource_type = ANY (ARRAY['issues'::text, 'events'::text, 'lifecycle'::text])) AND ((length(resource_id) >= 1) AND (length(resource_id) <= 256)))),
    CONSTRAINT connector_sync_scopes_check2 CHECK (((generation >= 0) AND ((attempts >= 0) AND (attempts <= 30)) AND ((pages >= 0) AND (pages <= 10)))),
    CONSTRAINT connector_sync_scopes_status_check CHECK ((status = ANY (ARRAY['IDLE'::text, 'QUEUED'::text, 'RUNNING'::text, 'RETRY_SCHEDULED'::text, 'FAILED'::text, 'INVALIDATED'::text, 'CANCELLED'::text])))
);

CREATE TABLE public.connector_webhook_inbox (
    id uuid NOT NULL,
    workspace_id uuid NOT NULL,
    owner_id uuid NOT NULL,
    scope_id uuid NOT NULL,
    delivery_id text NOT NULL,
    logical_id text,
    event_type text NOT NULL,
    payload_hash text NOT NULL,
    metadata jsonb NOT NULL,
    verified boolean DEFAULT true NOT NULL,
    status text DEFAULT 'QUEUED'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    generation integer DEFAULT 0 NOT NULL,
    lease_token uuid,
    lease_until timestamp(6) with time zone,
    retry_at timestamp(6) with time zone,
    error_code text,
    received_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    processed_at timestamp(6) with time zone,
    expires_at timestamp(6) with time zone DEFAULT (CURRENT_TIMESTAMP + '24:00:00'::interval) NOT NULL,
    CONSTRAINT connector_webhook_inbox_check CHECK ((verified AND ((length(delivery_id) >= 1) AND (length(delivery_id) <= 200)) AND (payload_hash ~ '^[a-f0-9]{64}$'::text))),
    CONSTRAINT connector_webhook_inbox_check1 CHECK (((status = ANY (ARRAY['QUEUED'::text, 'RUNNING'::text, 'PROCESSED'::text, 'RETRY_SCHEDULED'::text, 'FAILED'::text, 'IGNORED'::text])) AND ((attempts >= 0) AND (attempts <= 3)))),
    CONSTRAINT connector_webhook_inbox_event_type_check CHECK ((event_type = ANY (ARRAY['github.issues'::text, 'github.installation.revoked'::text, 'slack.app_uninstalled'::text])))
);

CREATE TABLE public.embedding_configurations (
    id character varying(64) NOT NULL,
    provider character varying(20) DEFAULT 'openai'::character varying NOT NULL,
    model character varying(64) DEFAULT 'text-embedding-3-small'::character varying NOT NULL,
    dimensions integer DEFAULT 1536 NOT NULL,
    processing_notice character varying(4000),
    enabled boolean DEFAULT false NOT NULL,
    approved_policy_version character varying(100),
    approval_reference character varying(250),
    pricing_version character varying(100) NOT NULL,
    pricing_effective_at timestamp(6) with time zone NOT NULL,
    pricing_reference character varying(250) NOT NULL,
    micro_usd_per_million_tokens bigint NOT NULL,
    daily_micro_usd bigint DEFAULT 0 NOT NULL,
    monthly_micro_usd bigint DEFAULT 0 NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    processing_region character varying(6),
    provider_project_id character varying(100),
    expires_at timestamp(6) with time zone,
    review_hash character varying(64),
    retention_reference character varying(64),
    CONSTRAINT embedding_configuration_shape_ck CHECK ((((provider)::text = 'openai'::text) AND ((model)::text = 'text-embedding-3-small'::text) AND (dimensions = 1536) AND ((id)::text = 'openai-small-1536-v1'::text) AND ((NOT enabled) OR ((approved_policy_version IS NOT NULL) AND ((approved_policy_version)::text ~~ 'APPROVED-%'::text) AND (approval_reference IS NOT NULL) AND (length(btrim((approval_reference)::text)) > 0) AND (processing_notice IS NOT NULL) AND (length(btrim((processing_notice)::text)) > 0) AND (daily_micro_usd > 0) AND (monthly_micro_usd > 0) AND (micro_usd_per_million_tokens > 0))))),
    CONSTRAINT embedding_configurations_daily_micro_usd_check CHECK ((daily_micro_usd >= 0)),
    CONSTRAINT embedding_configurations_micro_usd_per_million_tokens_check CHECK ((micro_usd_per_million_tokens >= 0)),
    CONSTRAINT embedding_configurations_monthly_micro_usd_check CHECK ((monthly_micro_usd >= 0)),
    CONSTRAINT embedding_regional_review_ck CHECK ((((processing_region IS NULL) AND (provider_project_id IS NULL) AND (expires_at IS NULL) AND (review_hash IS NULL) AND (retention_reference IS NULL)) OR ((processing_region IS NOT NULL) AND ((processing_region)::text = ANY ((ARRAY['us'::character varying, 'eu'::character varying, 'global'::character varying])::text[])) AND (provider_project_id IS NOT NULL) AND ((provider_project_id)::text ~ '^proj_[A-Za-z0-9_-]+$'::text) AND (expires_at IS NOT NULL) AND (review_hash IS NOT NULL) AND ((review_hash)::text ~ '^[0-9a-f]{64}$'::text) AND (retention_reference IS NOT NULL) AND ((retention_reference)::text ~ '^[0-9a-f]{64}$'::text) AND (approved_policy_version IS NOT NULL) AND ("left"((approved_policy_version)::text, (length((processing_region)::text) + 10)) = (('APPROVED-'::text || upper((processing_region)::text)) || '-'::text)))))
);

CREATE TABLE public.embedding_processing_approvals (
    version_id uuid NOT NULL,
    configuration_id character varying(64) NOT NULL,
    approved_by_membership_id uuid NOT NULL,
    policy_version character varying(100) NOT NULL,
    revoked_at timestamp(6) with time zone,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE public.embedding_query_approvals (
    user_id uuid NOT NULL,
    workspace_id uuid NOT NULL,
    configuration_id character varying(64) NOT NULL,
    policy_version character varying(100) NOT NULL,
    revoked_at timestamp(6) with time zone,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE public.embedding_usage (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    configuration_id character varying(64) NOT NULL,
    job_id uuid,
    operation character varying(8) NOT NULL,
    user_id uuid,
    item_count integer NOT NULL,
    reserved_tokens integer NOT NULL,
    reported_tokens integer,
    pricing_version character varying(100) NOT NULL,
    pricing_effective_at timestamp(6) with time zone NOT NULL,
    pricing_reference character varying(250) NOT NULL,
    micro_usd_per_million_tokens bigint NOT NULL,
    reserved_micro_usd bigint NOT NULL,
    estimated_micro_usd bigint,
    currency character varying(3) DEFAULT 'USD'::character varying NOT NULL,
    status character varying(16) DEFAULT 'RESERVED'::character varying NOT NULL,
    failure_code character varying(40),
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    finished_at timestamp(6) with time zone,
    policy_version character varying(100),
    CONSTRAINT embedding_usage_currency_check CHECK (((currency)::text = 'USD'::text)),
    CONSTRAINT embedding_usage_item_count_check CHECK (((item_count >= 1) AND (item_count <= 16))),
    CONSTRAINT embedding_usage_operation_check CHECK (((operation)::text = ANY ((ARRAY['DOCUMENT'::character varying, 'QUERY'::character varying])::text[]))),
    CONSTRAINT embedding_usage_reported_tokens_check CHECK ((reported_tokens > 0)),
    CONSTRAINT embedding_usage_reserved_micro_usd_check CHECK ((reserved_micro_usd > 0)),
    CONSTRAINT embedding_usage_reserved_tokens_check CHECK (((reserved_tokens >= 1) AND (reserved_tokens <= 32000))),
    CONSTRAINT embedding_usage_status_check CHECK (((status)::text = ANY ((ARRAY['RESERVED'::character varying, 'SUCCEEDED'::character varying, 'FAILED'::character varying, 'UNKNOWN'::character varying, 'CANCELLED'::character varying])::text[]))),
    CONSTRAINT embedding_usage_tokens_ck CHECK (((reported_tokens IS NULL) OR (reported_tokens <= reserved_tokens)))
);

CREATE TABLE public.embedding_workspace_policies (
    workspace_id uuid NOT NULL,
    configuration_id character varying(64) NOT NULL,
    approval_reference character varying(250) NOT NULL,
    queries_allowed boolean DEFAULT false NOT NULL,
    daily_micro_usd bigint NOT NULL,
    monthly_micro_usd bigint NOT NULL,
    policy_version character varying(100),
    revoked_at timestamp(6) with time zone,
    CONSTRAINT embedding_workspace_policies_daily_micro_usd_check CHECK ((daily_micro_usd > 0)),
    CONSTRAINT embedding_workspace_policies_monthly_micro_usd_check CHECK ((monthly_micro_usd > 0))
);

CREATE TABLE public.facilitator_suggestions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    recipient_id uuid NOT NULL,
    session_id uuid,
    meeting_id uuid NOT NULL,
    occurrence_id uuid,
    source_id uuid NOT NULL,
    source_kind text NOT NULL,
    source_revision integer NOT NULL,
    source_updated_at timestamp with time zone NOT NULL,
    category text NOT NULL,
    priority integer NOT NULL,
    title character varying(200) NOT NULL,
    recommendation character varying(500) NOT NULL,
    identity text NOT NULL,
    status text DEFAULT 'AVAILABLE'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT facilitator_suggestions_category_check CHECK ((category = ANY (ARRAY['agenda_attention'::text, 'unresolved_decision'::text]))),
    CONSTRAINT facilitator_suggestions_check CHECK ((expires_at > created_at)),
    CONSTRAINT facilitator_suggestions_priority_check CHECK ((priority = ANY (ARRAY[1, 2]))),
    CONSTRAINT facilitator_suggestions_source_kind_check CHECK ((source_kind = ANY (ARRAY['agenda'::text, 'decision'::text]))),
    CONSTRAINT facilitator_suggestions_source_revision_check CHECK ((source_revision > 0)),
    CONSTRAINT facilitator_suggestions_status_check CHECK ((status = ANY (ARRAY['AVAILABLE'::text, 'ACCEPTED'::text, 'DISMISSED'::text, 'EXPIRED'::text, 'INVALIDATED'::text])))
);

ALTER TABLE ONLY public.facilitator_suggestions FORCE ROW LEVEL SECURITY;

CREATE TABLE public.integration_authorization_attempts (
    id uuid NOT NULL,
    workspace_id uuid NOT NULL,
    owner_id uuid NOT NULL,
    session_id uuid NOT NULL,
    state_hash text NOT NULL,
    challenge text NOT NULL,
    sealed jsonb NOT NULL,
    expires_at timestamp(6) with time zone NOT NULL,
    consumed_at timestamp(6) with time zone,
    connector_id text DEFAULT 'synthetic-notes'::text NOT NULL,
    connector_version text DEFAULT '1.0.0'::text NOT NULL,
    redirect_uri text DEFAULT 'https://synthetic.invalid/vaartiva/callback'::text NOT NULL,
    code_hash text
);

CREATE TABLE public.integration_connections (
    id uuid NOT NULL,
    workspace_id uuid NOT NULL,
    owner_id uuid NOT NULL,
    connector_id text NOT NULL,
    connector_version text NOT NULL,
    provider_account text NOT NULL,
    scopes text[] NOT NULL,
    status text NOT NULL,
    authorization_revision integer DEFAULT 1 NOT NULL,
    credential jsonb,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    credential_version integer DEFAULT 1 NOT NULL,
    expires_at timestamp(6) with time zone,
    refresh_lease uuid,
    refresh_until timestamp(6) with time zone,
    provider_revocation text DEFAULT 'NOT_REQUESTED'::text NOT NULL,
    provider_metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    CONSTRAINT integration_connections_authorization_revision_check CHECK ((authorization_revision > 0)),
    CONSTRAINT integration_connections_check CHECK (((status <> 'REVOKED'::text) OR (credential IS NULL))),
    CONSTRAINT integration_connections_credential_version_check CHECK ((credential_version > 0)),
    CONSTRAINT integration_connections_provider_revocation_check CHECK ((provider_revocation = ANY (ARRAY['NOT_REQUESTED'::text, 'CONFIRMED'::text, 'FAILED'::text]))),
    CONSTRAINT integration_connections_status_check CHECK ((status = ANY (ARRAY['CONNECTED'::text, 'REAUTHORIZATION_REQUIRED'::text, 'REVOKED'::text])))
);

CREATE TABLE public.knowledge_access_grants (
    scope_id uuid NOT NULL,
    workspace_id uuid NOT NULL,
    membership_id uuid NOT NULL,
    permission character varying(8) NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT knowledge_grant_permission_ck CHECK (((permission)::text = ANY ((ARRAY['READ'::character varying, 'WRITE'::character varying])::text[])))
);

CREATE TABLE public.knowledge_chunks (
    run_id uuid NOT NULL,
    index integer NOT NULL,
    content_hash character varying(64) NOT NULL,
    text text NOT NULL,
    spans jsonb NOT NULL,
    CONSTRAINT knowledge_chunk_shape_ck CHECK (((index >= 0) AND (length(btrim(text)) > 0) AND (length(text) <= 10000) AND ((content_hash)::text ~ '^[a-f0-9]{64}$'::text) AND (jsonb_typeof(spans) = 'array'::text)))
);

CREATE TABLE public.knowledge_deletion_operations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    document_id uuid,
    memory_id uuid,
    requested_by_membership_id uuid,
    reason character varying(32) NOT NULL,
    requested_at timestamp(6) with time zone DEFAULT clock_timestamp() NOT NULL,
    effective_at timestamp(6) with time zone DEFAULT clock_timestamp() NOT NULL,
    completed_at timestamp(6) with time zone,
    CONSTRAINT knowledge_deletion_operations_check CHECK (((document_id IS NULL) <> (memory_id IS NULL))),
    CONSTRAINT knowledge_deletion_operations_reason_check CHECK (((reason)::text = ANY ((ARRAY['USER_REQUEST'::character varying, 'SOURCE_LIFECYCLE'::character varying])::text[])))
);

CREATE TABLE public.knowledge_document_versions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    document_id uuid NOT NULL,
    number integer NOT NULL,
    uploader_user_id uuid NOT NULL,
    display_name character varying(200) NOT NULL,
    content_type character varying(100) NOT NULL,
    size_bytes integer NOT NULL,
    sha256 character varying(64) NOT NULL,
    staging_key character varying(250) NOT NULL,
    object_key character varying(250) NOT NULL,
    request_id uuid NOT NULL,
    request_digest character varying(64) NOT NULL,
    status character varying(16) DEFAULT 'UPLOAD_PENDING'::character varying NOT NULL,
    scan_status character varying(16) DEFAULT 'PENDING'::character varying NOT NULL,
    published_run_id uuid,
    expires_at timestamp(6) with time zone NOT NULL,
    staging_cleaned_at timestamp(6) with time zone,
    cleaned_at timestamp(6) with time zone,
    cleanup_lease uuid,
    cleanup_until timestamp(6) with time zone,
    cleanup_attempts integer DEFAULT 0 NOT NULL,
    cleanup_after timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT knowledge_version_shape_ck CHECK (((number > 0) AND ((length(btrim((display_name)::text)) >= 1) AND (length(btrim((display_name)::text)) <= 200)) AND (expires_at > created_at) AND (expires_at <= (created_at + '00:15:00'::interval)) AND ((size_bytes >= 1) AND (size_bytes <= 20971520)) AND ((sha256)::text ~ '^[a-f0-9]{64}$'::text) AND ((request_digest)::text ~ '^[a-f0-9]{64}$'::text) AND ((content_type)::text = ANY ((ARRAY['text/plain'::character varying, 'text/markdown'::character varying, 'application/pdf'::character varying, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'::character varying])::text[])) AND ((status)::text = ANY ((ARRAY['UPLOAD_PENDING'::character varying, 'QUARANTINED'::character varying, 'READY'::character varying, 'FAILED'::character varying, 'REJECTED'::character varying, 'EXPIRED'::character varying])::text[])) AND ((scan_status)::text = ANY ((ARRAY['PENDING'::character varying, 'CLEAN'::character varying, 'INFECTED'::character varying])::text[])) AND ((staging_key)::text = ('knowledge/staging/'::text || (id)::text)) AND ((object_key)::text = ('knowledge/verified/'::text || (id)::text)) AND (((status)::text <> 'READY'::text) OR (((scan_status)::text = 'CLEAN'::text) AND (published_run_id IS NOT NULL)))))
);

CREATE TABLE public.knowledge_documents (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    scope_id uuid NOT NULL,
    title character varying(200) NOT NULL,
    next_number integer DEFAULT 1 NOT NULL,
    active_version_id uuid,
    deleted_at timestamp(6) with time zone,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT knowledge_document_shape_ck CHECK ((((length(btrim((title)::text)) >= 1) AND (length(btrim((title)::text)) <= 200)) AND (next_number > 0)))
);

CREATE TABLE public.knowledge_embedding_jobs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    run_id uuid NOT NULL,
    configuration_id character varying(64) NOT NULL,
    status character varying(20) DEFAULT 'QUEUED'::character varying NOT NULL,
    next_index integer DEFAULT 0 NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    lease_token uuid,
    lease_until timestamp(6) with time zone,
    next_attempt_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    failure_code character varying(40),
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT knowledge_embedding_jobs_attempts_check CHECK (((attempts >= 0) AND (attempts <= 3))),
    CONSTRAINT knowledge_embedding_jobs_next_index_check CHECK ((next_index >= 0)),
    CONSTRAINT knowledge_embedding_jobs_status_check CHECK (((status)::text = ANY ((ARRAY['QUEUED'::character varying, 'PROCESSING'::character varying, 'READY'::character varying, 'FAILED'::character varying, 'BLOCKED'::character varying, 'BUDGET_EXHAUSTED'::character varying, 'CANCELLED'::character varying])::text[])))
);

CREATE TABLE public.knowledge_embeddings (
    run_id uuid NOT NULL,
    chunk_index integer NOT NULL,
    configuration_id character varying(64) NOT NULL,
    content_hash character varying(64) NOT NULL,
    embedding public.vector(1536) NOT NULL,
    usage_id uuid NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT knowledge_embeddings_nonzero_ck CHECK ((public.vector_norm(embedding) > (0)::double precision))
);

CREATE TABLE public.knowledge_ingestion_runs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    version_id uuid NOT NULL,
    config_hash character varying(64) NOT NULL,
    config jsonb NOT NULL,
    status character varying(16) DEFAULT 'QUEUED'::character varying NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    lease_token uuid,
    lease_until timestamp(6) with time zone,
    next_attempt_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    failure_code character varying(40),
    blocks jsonb,
    result_hash character varying(64),
    completed_at timestamp(6) with time zone,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT knowledge_run_shape_ck CHECK ((((config_hash)::text ~ '^[a-f0-9]{64}$'::text) AND ((attempts >= 0) AND (attempts <= 3)) AND ((status)::text = ANY ((ARRAY['QUEUED'::character varying, 'PROCESSING'::character varying, 'READY'::character varying, 'FAILED'::character varying, 'REJECTED'::character varying, 'CANCELLED'::character varying])::text[])) AND ((lease_token IS NULL) = (lease_until IS NULL)) AND (((status)::text <> 'READY'::text) OR ((blocks IS NOT NULL) AND ((result_hash)::text ~ '^[a-f0-9]{64}$'::text) AND (completed_at IS NOT NULL)))))
);

CREATE TABLE public.knowledge_scopes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    owner_membership_id uuid NOT NULL,
    meeting_id uuid,
    visibility character varying(16) NOT NULL,
    sensitivity character varying(16) DEFAULT 'CONFIDENTIAL'::character varying NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    name character varying(100),
    CONSTRAINT knowledge_scope_shape_ck CHECK ((((sensitivity)::text = 'CONFIDENTIAL'::text) AND ((((visibility)::text = ANY ((ARRAY['PRIVATE'::character varying, 'ORGANIZATION'::character varying])::text[])) AND (meeting_id IS NULL)) OR (((visibility)::text = 'MEETING'::text) AND (meeting_id IS NOT NULL))))),
    CONSTRAINT knowledge_scopes_name_check CHECK (((name IS NULL) OR ((length(TRIM(BOTH FROM name)) > 0) AND ((name)::text !~ '[[:cntrl:]]'::text))))
);

CREATE TABLE public.meeting_agent_instances (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    meeting_id uuid NOT NULL,
    occurrence_id uuid,
    owner_id uuid NOT NULL,
    definition_id text NOT NULL,
    definition_version text DEFAULT '1.0.0'::text NOT NULL,
    visibility text NOT NULL,
    identity_key text NOT NULL,
    status text DEFAULT 'AVAILABLE'::text NOT NULL,
    revision integer DEFAULT 1 NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT meeting_agent_definition_bound CHECK (((definition_version = '1.0.0'::text) AND (status = ANY (ARRAY['AVAILABLE'::text, 'STOPPED'::text])) AND (revision > 0) AND (((visibility = 'PUBLIC'::text) AND (definition_id = ANY (ARRAY['agenda-facilitator'::text, 'decision-facilitator'::text]))) OR ((visibility = ANY (ARRAY['PRIVATE'::text, 'BACKGROUND'::text])) AND (definition_id = ANY (ARRAY['knowledge-specialist'::text, 'decision-analyst'::text, 'meeting-summary'::text])))))),
    CONSTRAINT meeting_agent_mode_bound CHECK (((visibility = 'PUBLIC'::text) OR ((visibility = 'BACKGROUND'::text) = (definition_id = 'meeting-summary'::text))))
);

ALTER TABLE ONLY public.meeting_agent_instances FORCE ROW LEVEL SECURITY;

CREATE TABLE public.meeting_ai_sessions (
    session_id uuid NOT NULL,
    generation integer NOT NULL,
    dispatch_id uuid NOT NULL,
    request_id uuid NOT NULL,
    status character varying(16) NOT NULL,
    policy_version character varying(100) NOT NULL,
    provider_id character varying(100) NOT NULL,
    owner_token uuid,
    lease_until timestamp(6) with time zone,
    updated_at timestamp(6) with time zone DEFAULT clock_timestamp() NOT NULL,
    speech_enabled boolean DEFAULT false NOT NULL,
    proactive_enabled boolean DEFAULT false NOT NULL,
    keyword_enabled boolean DEFAULT false NOT NULL,
    facilitation_revision integer DEFAULT 1 NOT NULL,
    last_proactive_at timestamp with time zone,
    facilitation_check_at timestamp with time zone,
    turn_clear_until timestamp with time zone,
    human_speaking boolean DEFAULT true NOT NULL,
    turn_leases jsonb DEFAULT '[]'::jsonb NOT NULL,
    floor_generation integer DEFAULT 0 NOT NULL,
    floor_lease_until timestamp(6) with time zone,
    floor_release_after timestamp(6) with time zone,
    floor_request_id uuid,
    CONSTRAINT meeting_ai_sessions_facilitation_revision_check CHECK ((facilitation_revision > 0)),
    CONSTRAINT meeting_ai_sessions_generation_check CHECK ((generation > 0)),
    CONSTRAINT meeting_ai_sessions_status_check CHECK (((status)::text = ANY ((ARRAY['REQUESTED'::character varying, 'DISPATCHING'::character varying, 'CONNECTED'::character varying, 'STOPPING'::character varying, 'STOPPED'::character varying, 'FAILED'::character varying])::text[])))
);

CREATE TABLE public.meeting_audio_tracks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    meeting_id uuid NOT NULL,
    session_id uuid NOT NULL,
    identity character varying(100) NOT NULL,
    user_id uuid,
    guest_id uuid,
    participant_sid character varying(100) NOT NULL,
    track_sid character varying(100) NOT NULL,
    connection_revision bigint NOT NULL,
    muted boolean NOT NULL,
    observed_at timestamp(6) with time zone DEFAULT clock_timestamp() NOT NULL,
    ended_at timestamp(6) with time zone,
    CONSTRAINT meeting_audio_tracks_actor_ck CHECK (((user_id IS NULL) <> (guest_id IS NULL)))
);

CREATE UNLOGGED TABLE public.meeting_caption_finals (
    id uuid NOT NULL,
    stream_id uuid NOT NULL,
    body text NOT NULL,
    started_at timestamp(6) with time zone NOT NULL,
    ended_at timestamp(6) with time zone NOT NULL,
    language character varying(35),
    request_digest character varying(64) NOT NULL,
    expires_at timestamp(6) with time zone NOT NULL,
    CONSTRAINT meeting_caption_finals_body_check CHECK (((octet_length(body) >= 1) AND (octet_length(body) <= 8000))),
    CONSTRAINT meeting_caption_finals_check CHECK ((ended_at > started_at))
);

CREATE UNLOGGED TABLE public.meeting_caption_partials (
    stream_id uuid NOT NULL,
    id uuid NOT NULL,
    revision integer NOT NULL,
    body text NOT NULL,
    started_at timestamp(6) with time zone NOT NULL,
    ended_at timestamp(6) with time zone NOT NULL,
    expires_at timestamp(6) with time zone NOT NULL,
    CONSTRAINT meeting_caption_partials_body_check CHECK (((octet_length(body) >= 1) AND (octet_length(body) <= 8000))),
    CONSTRAINT meeting_caption_partials_check CHECK ((ended_at > started_at)),
    CONSTRAINT meeting_caption_partials_revision_check CHECK ((revision > 0))
);

CREATE TABLE public.meeting_knowledge_indexing (
    session_id uuid NOT NULL,
    workspace_id uuid NOT NULL,
    meeting_id uuid NOT NULL,
    requested boolean DEFAULT false NOT NULL,
    revision integer DEFAULT 1 NOT NULL,
    updated_at timestamp(6) with time zone DEFAULT now() NOT NULL,
    scope_id uuid,
    CONSTRAINT meeting_knowledge_indexing_revision_check CHECK ((revision > 0))
);

CREATE TABLE public.meeting_transcript_events (
    id uuid NOT NULL,
    track_id uuid NOT NULL,
    stream_id uuid,
    kind character varying(8) NOT NULL,
    started_at timestamp(6) with time zone,
    ended_at timestamp(6) with time zone,
    body character varying(8000),
    language character varying(35),
    reason character varying(32),
    request_digest character varying(64) NOT NULL,
    retain_until timestamp(6) with time zone NOT NULL,
    deleted_at timestamp(6) with time zone,
    created_at timestamp(6) with time zone DEFAULT clock_timestamp() NOT NULL,
    confidence double precision,
    CONSTRAINT meeting_transcript_events_kind_check CHECK (((kind)::text = ANY ((ARRAY['FINAL'::character varying, 'GAP'::character varying])::text[]))),
    CONSTRAINT meeting_transcript_events_request_digest_check CHECK (((request_digest)::text ~ '^[a-f0-9]{64}$'::text)),
    CONSTRAINT transcript_confidence_ck CHECK (((confidence IS NULL) OR (((kind)::text = 'FINAL'::text) AND (confidence >= (0)::double precision) AND (confidence <= (1)::double precision)))),
    CONSTRAINT transcript_event_interval_ck CHECK ((((started_at IS NULL) AND (ended_at IS NULL)) OR ((started_at IS NOT NULL) AND (ended_at IS NOT NULL) AND (ended_at > started_at) AND (ended_at <= (started_at + '00:30:00'::interval))))),
    CONSTRAINT transcript_event_kind_ck CHECK (((((kind)::text = 'FINAL'::text) AND (stream_id IS NOT NULL) AND (started_at IS NOT NULL) AND (ended_at IS NOT NULL) AND (reason IS NULL) AND (body IS NOT NULL) AND (length(btrim((body)::text)) > 0) AND (octet_length((body)::text) <= 8000)) OR (((kind)::text = 'GAP'::text) AND (body IS NULL) AND (language IS NULL) AND (reason IS NOT NULL) AND ((reason)::text = ANY ((ARRAY['CONSENT_REVOKED'::character varying, 'CONSENT_NOT_GRANTED'::character varying, 'TRACK_UNAVAILABLE'::character varying, 'STT_PROVIDER_FAILURE'::character varying, 'WORKER_INTERRUPTED'::character varying, 'STREAM_RESTART'::character varying, 'BACKPRESSURE'::character varying, 'AUDIO_BUFFER_DROPPED'::character varying, 'CAPACITY_LIMIT'::character varying, 'MEETING_ENDED'::character varying])::text[])))))
);

CREATE TABLE public.meeting_transcription_streams (
    id uuid NOT NULL,
    track_id uuid NOT NULL,
    owner_id uuid NOT NULL,
    lease_token uuid DEFAULT gen_random_uuid() NOT NULL,
    consent_sequence bigint NOT NULL,
    policy_version character varying(100) NOT NULL,
    provider_id character varying(100) NOT NULL,
    request_revision integer NOT NULL,
    retention_seconds integer NOT NULL,
    started_at timestamp(6) with time zone DEFAULT clock_timestamp() NOT NULL,
    lease_until timestamp(6) with time zone NOT NULL,
    audio_started_at timestamp(6) with time zone,
    audio_through timestamp(6) with time zone,
    provider_active boolean DEFAULT false NOT NULL,
    stopped_at timestamp(6) with time zone,
    CONSTRAINT meeting_transcription_streams_request_revision_check CHECK ((request_revision > 0)),
    CONSTRAINT meeting_transcription_streams_retention_seconds_check CHECK ((retention_seconds > 0)),
    CONSTRAINT transcription_audio_interval_ck CHECK ((((audio_through IS NULL) AND (audio_started_at IS NULL)) OR ((audio_through IS NOT NULL) AND (audio_started_at IS NOT NULL) AND (audio_started_at >= started_at) AND (audio_through > audio_started_at))))
);

CREATE TABLE public.private_assistant_conversations (
    id uuid NOT NULL,
    workspace_id uuid NOT NULL,
    owner_id uuid NOT NULL,
    session_id uuid,
    meeting_id uuid NOT NULL,
    occurrence_id uuid,
    deleted_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.private_assistant_conversations FORCE ROW LEVEL SECURITY;

CREATE TABLE public.private_assistant_messages (
    conversation_id uuid NOT NULL,
    id uuid NOT NULL,
    request_digest character varying(64) NOT NULL,
    question character varying(2000) NOT NULL,
    execution_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    keyword_session_id uuid,
    keyword_track_id uuid,
    keyword_consent_sequence bigint,
    response jsonb,
    source_snapshot jsonb,
    agent_id text,
    completed_at timestamp with time zone,
    agent_instance_id uuid,
    delegation_id uuid,
    destination text DEFAULT 'PRIVATE_ASSISTANT_TEXT'::text NOT NULL,
    CONSTRAINT private_assistant_messages_check CHECK ((((response IS NULL) AND (source_snapshot IS NULL) AND (completed_at IS NULL)) OR ((response IS NOT NULL) AND (source_snapshot IS NOT NULL) AND (completed_at IS NOT NULL) AND (octet_length((response)::text) <= 32000) AND (jsonb_typeof(source_snapshot) = 'array'::text) AND ((jsonb_array_length(source_snapshot) >= 1) AND (jsonb_array_length(source_snapshot) <= 4)) AND (agent_id = ANY (ARRAY['knowledge-specialist'::text, 'decision-analyst'::text]))))),
    CONSTRAINT private_assistant_messages_question_check CHECK ((length((question)::text) > 0)),
    CONSTRAINT private_destination_bound CHECK ((destination = ANY (ARRAY['PRIVATE_ASSISTANT_TEXT'::text, 'PRIVATE_WHISPER_TEXT'::text])))
);

ALTER TABLE ONLY public.private_assistant_messages FORCE ROW LEVEL SECURITY;

CREATE TABLE public.transcript_segment_revisions (
    segment_id uuid NOT NULL,
    document_id uuid NOT NULL,
    revision integer NOT NULL,
    version_id uuid NOT NULL,
    policy_version character varying(100) NOT NULL,
    indexing_revision integer NOT NULL,
    started_at timestamp(6) with time zone NOT NULL,
    ended_at timestamp(6) with time zone NOT NULL,
    retain_until timestamp(6) with time zone NOT NULL,
    invalidated_at timestamp(6) with time zone,
    request_digest character varying(64) NOT NULL,
    CONSTRAINT transcript_segment_revisions_check CHECK (((ended_at > started_at) AND (ended_at <= (started_at + '00:30:00'::interval)) AND (retain_until > ended_at))),
    CONSTRAINT transcript_segment_revisions_request_digest_check CHECK (((request_digest)::text ~ '^[a-f0-9]{64}$'::text)),
    CONSTRAINT transcript_segment_revisions_revision_check CHECK (((revision >= 1) AND (revision <= 100)))
);

CREATE TABLE public.transcript_segments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    meeting_id uuid NOT NULL,
    session_id uuid NOT NULL,
    segment_key uuid NOT NULL,
    speaker_membership_id uuid NOT NULL,
    document_id uuid NOT NULL,
    latest_revision integer NOT NULL,
    created_at timestamp(6) with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT transcript_segments_latest_revision_check CHECK (((latest_revision >= 1) AND (latest_revision <= 100)))
);

CREATE TABLE public.transcription_reservations (
    stream_id uuid NOT NULL,
    deployment_id uuid NOT NULL,
    workspace_id uuid NOT NULL,
    session_id uuid NOT NULL,
    reserved_on date NOT NULL,
    audio_ms integer NOT NULL,
    cost_micro_usd integer NOT NULL,
    CONSTRAINT transcription_reservations_audio_ms_check CHECK (((audio_ms >= 1000) AND (audio_ms <= 600000))),
    CONSTRAINT transcription_reservations_cost_micro_usd_check CHECK ((cost_micro_usd > 0))
);

CREATE TABLE public.user_notifications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    activity_id uuid NOT NULL,
    recipient_user_id uuid NOT NULL,
    created_at timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    read_at timestamp(3) with time zone
);

COMMIT;

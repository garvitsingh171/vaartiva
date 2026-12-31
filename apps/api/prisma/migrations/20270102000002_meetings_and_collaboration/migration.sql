BEGIN;

CREATE TABLE public.meeting_media_sessions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    meeting_id uuid NOT NULL,
    room_name text NOT NULL,
    started_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    ended_at timestamp with time zone,
    occurrence_id uuid,
    engagement_revision bigint DEFAULT 0 NOT NULL,
    transcription_requested boolean DEFAULT false NOT NULL,
    transcription_revision integer DEFAULT 0 NOT NULL,
    transcription_observation bigint DEFAULT 0 NOT NULL,
    call_started_at timestamp with time zone,
    room_created_at timestamp with time zone,
    call_seen_at timestamp with time zone,
    CONSTRAINT meeting_media_sessions_end_valid CHECK (((ended_at IS NULL) OR (ended_at >= started_at)))
);

CREATE TABLE public.admission_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    meeting_id uuid NOT NULL,
    user_id uuid NOT NULL,
    status public.guest_admission_status DEFAULT 'PENDING'::public.guest_admission_status NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    decided_at timestamp with time zone,
    decided_by_membership_id uuid,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    occurrence_id uuid,
    CONSTRAINT admission_requests_decision_consistent CHECK ((((status = 'PENDING'::public.guest_admission_status) AND (decided_at IS NULL) AND (decided_by_membership_id IS NULL)) OR ((status = ANY (ARRAY['ADMITTED'::public.guest_admission_status, 'DENIED'::public.guest_admission_status, 'REVOKED'::public.guest_admission_status])) AND (decided_at IS NOT NULL) AND (decided_by_membership_id IS NOT NULL)) OR ((status = ANY (ARRAY['CANCELLED'::public.guest_admission_status, 'EXPIRED'::public.guest_admission_status])) AND (decided_at IS NOT NULL)))),
    CONSTRAINT admission_requests_expiry_valid CHECK (((expires_at > created_at) AND (expires_at <= (created_at + '00:31:00'::interval)))),
    CONSTRAINT admission_requests_version_valid CHECK ((version > 0))
);

CREATE TABLE public.agenda_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    meeting_id uuid NOT NULL,
    agenda_id uuid NOT NULL,
    creator_membership_id uuid NOT NULL,
    title character varying(200) NOT NULL,
    description character varying(2000),
    "position" integer NOT NULL,
    estimated_minutes integer,
    status public.agenda_item_status DEFAULT 'PENDING'::public.agenda_item_status NOT NULL,
    completed_at timestamp(6) with time zone,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT agenda_items_completion_ck CHECK (((status = 'COMPLETED'::public.agenda_item_status) = (completed_at IS NOT NULL))),
    CONSTRAINT agenda_items_duration_ck CHECK (((estimated_minutes IS NULL) OR ((estimated_minutes >= 1) AND (estimated_minutes <= 1440)))),
    CONSTRAINT agenda_items_position_ck CHECK (("position" >= 0)),
    CONSTRAINT agenda_items_title_ck CHECK (((length(btrim((title)::text)) >= 1) AND (length(btrim((title)::text)) <= 200)))
);

CREATE TABLE public.collaborative_document_states (
    document_id uuid NOT NULL,
    state_vector bytea,
    snapshot bytea,
    format_version integer DEFAULT 1 NOT NULL,
    revision bigint DEFAULT 0 NOT NULL,
    updated_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT collaborative_document_states_revision_ck CHECK ((revision >= 0)),
    CONSTRAINT collaborative_document_states_version_ck CHECK ((format_version = 1))
);

CREATE TABLE public.collaborative_documents (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    meeting_id uuid NOT NULL,
    occurrence_id uuid,
    document_type character varying(32) DEFAULT 'MEETING_NOTES'::character varying NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    generation integer DEFAULT 1 NOT NULL,
    CONSTRAINT collaborative_documents_generation_ck CHECK ((generation > 0)),
    CONSTRAINT collaborative_documents_type_ck CHECK (((document_type)::text = ANY ((ARRAY['MEETING_NOTES'::character varying, 'WHITEBOARD'::character varying])::text[])))
);

CREATE TABLE public.comment_mentions (
    workspace_id uuid NOT NULL,
    comment_id uuid NOT NULL,
    membership_id uuid NOT NULL,
    seen_at timestamp(6) with time zone,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE public.document_recoveries (
    id uuid NOT NULL,
    document_id uuid NOT NULL,
    version_id uuid NOT NULL,
    actor_id uuid NOT NULL,
    expected_generation integer NOT NULL,
    generation integer NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT document_recoveries_check CHECK ((generation = (expected_generation + 1))),
    CONSTRAINT document_recoveries_expected_generation_check CHECK ((expected_generation > 0))
);

CREATE TABLE public.document_versions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    document_id uuid NOT NULL,
    number integer NOT NULL,
    generation integer NOT NULL,
    revision bigint NOT NULL,
    reason character varying(24) NOT NULL,
    label character varying(120),
    creator_id uuid,
    snapshot bytea NOT NULL,
    digest character varying(64) NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    search_text text,
    CONSTRAINT document_versions_digest_check CHECK (((digest)::text ~ '^[a-f0-9]{64}$'::text)),
    CONSTRAINT document_versions_generation_check CHECK ((generation > 0)),
    CONSTRAINT document_versions_number_check CHECK ((number > 0)),
    CONSTRAINT document_versions_reason_check CHECK (((reason)::text = ANY ((ARRAY['AUTOMATIC'::character varying, 'MANUAL'::character varying, 'PRE_RESTORE'::character varying, 'MEETING_END'::character varying])::text[]))),
    CONSTRAINT document_versions_revision_check CHECK ((revision >= 0)),
    CONSTRAINT document_versions_search_text_check CHECK (((search_text IS NULL) OR (char_length(search_text) <= 100000))),
    CONSTRAINT document_versions_snapshot_check CHECK ((octet_length(snapshot) <= 5242880))
);

CREATE TABLE public.file_comments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    file_id uuid NOT NULL,
    author_membership_id uuid NOT NULL,
    body character varying(2000) NOT NULL,
    revision integer DEFAULT 1 NOT NULL,
    request_id uuid NOT NULL,
    request_digest character varying(64) NOT NULL,
    deleted_at timestamp(6) with time zone,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT file_comments_body_check CHECK (((length(btrim((body)::text)) >= 1) AND (length(btrim((body)::text)) <= 2000))),
    CONSTRAINT file_comments_revision_check CHECK ((revision > 0))
);

CREATE TABLE public.guest_identities (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    meeting_id uuid NOT NULL,
    invitation_id uuid NOT NULL,
    display_name text NOT NULL,
    status public.guest_admission_status DEFAULT 'PENDING'::public.guest_admission_status NOT NULL,
    expires_at timestamp(6) with time zone NOT NULL,
    admitted_at timestamp(6) with time zone,
    admitted_by_membership_id uuid,
    denied_at timestamp(6) with time zone,
    revoked_at timestamp(6) with time zone,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    occurrence_id uuid,
    CONSTRAINT guest_identities_expiry_valid CHECK ((expires_at > created_at)),
    CONSTRAINT guest_identities_name_valid CHECK (((length(btrim(display_name)) >= 1) AND (length(btrim(display_name)) <= 100))),
    CONSTRAINT guest_identities_state_valid CHECK ((((status = 'PENDING'::public.guest_admission_status) AND (admitted_at IS NULL) AND (admitted_by_membership_id IS NULL) AND (denied_at IS NULL) AND (revoked_at IS NULL)) OR ((status = 'ADMITTED'::public.guest_admission_status) AND (admitted_at IS NOT NULL) AND (admitted_by_membership_id IS NOT NULL) AND (denied_at IS NULL) AND (revoked_at IS NULL)) OR ((status = 'DENIED'::public.guest_admission_status) AND (denied_at IS NOT NULL) AND (admitted_at IS NULL) AND (admitted_by_membership_id IS NULL) AND (revoked_at IS NULL)) OR ((status = 'REVOKED'::public.guest_admission_status) AND (revoked_at IS NOT NULL) AND (denied_at IS NULL))))
);

CREATE TABLE public.guest_invitations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    meeting_id uuid NOT NULL,
    issued_by_membership_id uuid NOT NULL,
    token_hash text NOT NULL,
    expires_at timestamp(6) with time zone NOT NULL,
    redeemed_at timestamp(6) with time zone,
    revoked_at timestamp(6) with time zone,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT guest_invitations_expiry_valid CHECK ((expires_at > created_at)),
    CONSTRAINT guest_invitations_lifecycle_valid CHECK (((redeemed_at IS NULL) OR (revoked_at IS NULL)))
);

CREATE TABLE public.guest_sessions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    guest_id uuid NOT NULL,
    token_hash text NOT NULL,
    expires_at timestamp(6) with time zone NOT NULL,
    revoked_at timestamp(6) with time zone,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT guest_sessions_expiry_valid CHECK ((expires_at > created_at))
);

CREATE TABLE public.meeting_access_links (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    meeting_id uuid NOT NULL,
    issuer_id uuid NOT NULL,
    recipient character varying(254),
    digest character varying(64) NOT NULL,
    delivery text DEFAULT 'PENDING'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    revoked_at timestamp with time zone,
    CONSTRAINT meeting_access_links_check CHECK ((((digest)::text ~ '^[a-f0-9]{64}$'::text) AND ((recipient IS NULL) OR ((recipient)::text = lower(TRIM(BOTH FROM recipient)))))),
    CONSTRAINT meeting_access_links_check1 CHECK (((expires_at > created_at) AND (expires_at <= (created_at + '24:00:00'::interval)))),
    CONSTRAINT meeting_access_links_delivery_check CHECK ((delivery = ANY (ARRAY['PENDING'::text, 'ACCEPTED'::text, 'FAILED'::text])))
);

CREATE TABLE public.meeting_agendas (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    meeting_id uuid NOT NULL,
    occurrence_id uuid,
    revision integer DEFAULT 1 NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT meeting_agendas_revision_ck CHECK ((revision > 0))
);

CREATE TABLE public.meeting_chat_messages (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    session_id uuid NOT NULL,
    workspace_id uuid NOT NULL,
    meeting_id uuid NOT NULL,
    author_identity text NOT NULL,
    request_id uuid NOT NULL,
    sequence bigint NOT NULL,
    body character varying(2000) NOT NULL,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT meeting_chat_nonblank CHECK (((length(btrim((body)::text)) >= 1) AND (length(btrim((body)::text)) <= 2000)))
);

CREATE TABLE public.meeting_connections (
    session_id uuid NOT NULL,
    identity text NOT NULL,
    workspace_id uuid NOT NULL,
    meeting_id uuid NOT NULL,
    active_connection_id uuid,
    pending_connection_id uuid,
    revision bigint DEFAULT 1 NOT NULL,
    status text DEFAULT 'ACTIVE'::text NOT NULL,
    lease_until timestamp with time zone NOT NULL,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT meeting_connections_status_ck CHECK ((status = ANY (ARRAY['ACTIVE'::text, 'TRANSFERRING'::text, 'IDLE'::text])))
);

CREATE TABLE public.meeting_decisions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    meeting_id uuid NOT NULL,
    occurrence_id uuid,
    creator_membership_id uuid NOT NULL,
    owner_membership_id uuid,
    finalized_by_id uuid,
    agenda_item_id uuid,
    request_id uuid NOT NULL,
    request_digest character varying(64) NOT NULL,
    title character varying(200) NOT NULL,
    description character varying(2000),
    rationale character varying(2000),
    status character varying(12) DEFAULT 'PROPOSED'::character varying NOT NULL,
    revision integer DEFAULT 1 NOT NULL,
    decided_at timestamp(6) with time zone,
    archived_at timestamp(6) with time zone,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT meeting_decisions_finalized_ck CHECK (((decided_at IS NULL) = (finalized_by_id IS NULL))),
    CONSTRAINT meeting_decisions_revision_check CHECK ((revision > 0)),
    CONSTRAINT meeting_decisions_status_check CHECK (((status)::text = ANY ((ARRAY['PROPOSED'::character varying, 'ACCEPTED'::character varying, 'REJECTED'::character varying, 'DEFERRED'::character varying, 'SUPERSEDED'::character varying])::text[]))),
    CONSTRAINT meeting_decisions_title_check CHECK (((length(btrim((title)::text)) >= 1) AND (length(btrim((title)::text)) <= 200)))
);

CREATE TABLE public.meeting_hands (
    session_id uuid NOT NULL,
    identity text NOT NULL,
    workspace_id uuid NOT NULL,
    meeting_id uuid NOT NULL,
    raised_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    hand_order bigint NOT NULL
);

CREATE SEQUENCE public.meeting_hands_hand_order_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.meeting_hands_hand_order_seq OWNED BY public.meeting_hands.hand_order;

CREATE TABLE public.meeting_lifecycle_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    meeting_id uuid NOT NULL,
    session_id uuid,
    occurrence_id uuid,
    source_id uuid NOT NULL,
    source_version integer NOT NULL,
    event_type text NOT NULL,
    previous_status text,
    resulting_status text,
    actor_user_id uuid,
    actor_type text NOT NULL,
    request_id uuid,
    occurred_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    recorded_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT meeting_lifecycle_events_actor_check CHECK ((((actor_type = 'REGISTERED'::text) AND (actor_user_id IS NOT NULL)) OR ((actor_type = 'SYSTEM'::text) AND (actor_user_id IS NULL)))),
    CONSTRAINT meeting_lifecycle_events_actor_type_check CHECK ((actor_type = ANY (ARRAY['REGISTERED'::text, 'SYSTEM'::text]))),
    CONSTRAINT meeting_lifecycle_events_event_type_check CHECK ((event_type = ANY (ARRAY['meeting.created'::text, 'meeting.rescheduled'::text, 'meeting.status.changed'::text, 'meeting.schedule.created'::text, 'meeting.schedule.changed'::text, 'meeting.occurrence.changed'::text, 'meeting.session.started'::text, 'meeting.session.ended'::text]))),
    CONSTRAINT meeting_lifecycle_events_source_check CHECK (((session_id IS NULL) OR (occurrence_id IS NULL))),
    CONSTRAINT meeting_lifecycle_events_source_version_check CHECK ((source_version > 0))
);

CREATE TABLE public.meeting_media_cleanup (
    session_id uuid NOT NULL,
    workspace_id uuid NOT NULL,
    meeting_id uuid NOT NULL,
    room_name text NOT NULL,
    status text DEFAULT 'PENDING'::text NOT NULL,
    attempt_count integer DEFAULT 0 NOT NULL,
    next_attempt_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    lease_token uuid,
    lease_until timestamp(6) with time zone,
    completed_at timestamp(6) with time zone,
    failure_code text,
    CONSTRAINT meeting_media_cleanup_attempt_count_check CHECK (((attempt_count >= 0) AND (attempt_count <= 5))),
    CONSTRAINT meeting_media_cleanup_failure_code_check CHECK (((failure_code IS NULL) OR (failure_code ~ '^[A-Z][A-Z0-9_]{0,63}$'::text))),
    CONSTRAINT meeting_media_cleanup_lease_check CHECK (((status = 'PROCESSING'::text) = ((lease_token IS NOT NULL) AND (lease_until IS NOT NULL)))),
    CONSTRAINT meeting_media_cleanup_status_check CHECK ((status = ANY (ARRAY['PENDING'::text, 'PROCESSING'::text, 'DONE'::text, 'FAILED'::text])))
);

CREATE TABLE public.meeting_occurrences (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    meeting_id uuid NOT NULL,
    schedule_id uuid NOT NULL,
    recurrence_key character varying(16) NOT NULL,
    starts_at timestamp(6) with time zone NOT NULL,
    ends_at timestamp(6) with time zone NOT NULL,
    status character varying(12) DEFAULT 'SCHEDULED'::character varying NOT NULL,
    overridden_at timestamp(6) with time zone,
    cancelled_at timestamp(6) with time zone,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp(6) with time zone DEFAULT now() NOT NULL,
    updated_at timestamp(6) with time zone DEFAULT now() NOT NULL,
    CONSTRAINT meeting_occurrences_cancelled_ck CHECK ((((status)::text = 'CANCELLED'::text) = (cancelled_at IS NOT NULL))),
    CONSTRAINT meeting_occurrences_dates_ck CHECK ((ends_at > starts_at)),
    CONSTRAINT meeting_occurrences_status_check CHECK (((status)::text = ANY ((ARRAY['SCHEDULED'::character varying, 'CANCELLED'::character varying, 'COMPLETED'::character varying])::text[]))),
    CONSTRAINT meeting_occurrences_version_check CHECK ((version > 0))
);

CREATE TABLE public.meeting_participants (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    meeting_id uuid NOT NULL,
    workspace_member_id uuid,
    role public.meeting_participant_role NOT NULL,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    guest_identity_id uuid,
    CONSTRAINT meeting_participants_guest_role CHECK (((guest_identity_id IS NULL) OR (role = 'PARTICIPANT'::public.meeting_participant_role))),
    CONSTRAINT meeting_participants_one_identity CHECK ((num_nonnulls(workspace_member_id, guest_identity_id) = 1))
);

CREATE TABLE public.meeting_polls (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    meeting_id uuid NOT NULL,
    occurrence_id uuid,
    creator_membership_id uuid NOT NULL,
    request_id uuid NOT NULL,
    request_digest character varying(64) NOT NULL,
    question character varying(200) NOT NULL,
    description character varying(2000),
    selection_mode character varying(8) NOT NULL,
    anonymous boolean DEFAULT true NOT NULL,
    result_visibility character varying(16) DEFAULT 'AFTER_CLOSE'::character varying NOT NULL,
    min_selections integer DEFAULT 1 NOT NULL,
    max_selections integer DEFAULT 1 NOT NULL,
    status character varying(12) DEFAULT 'DRAFT'::character varying NOT NULL,
    closes_at timestamp(6) with time zone,
    opened_at timestamp(6) with time zone,
    closed_at timestamp(6) with time zone,
    revision integer DEFAULT 1 NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT meeting_polls_limits_ck CHECK ((((min_selections >= 1) AND (min_selections <= 10)) AND ((max_selections >= min_selections) AND (max_selections <= 10)) AND (((selection_mode)::text <> 'SINGLE'::text) OR ((min_selections = 1) AND (max_selections = 1))))),
    CONSTRAINT meeting_polls_question_check CHECK (((length(btrim((question)::text)) >= 1) AND (length(btrim((question)::text)) <= 200))),
    CONSTRAINT meeting_polls_result_visibility_check CHECK (((result_visibility)::text = ANY ((ARRAY['AFTER_CLOSE'::character varying, 'HOST_ONLY'::character varying])::text[]))),
    CONSTRAINT meeting_polls_revision_check CHECK ((revision > 0)),
    CONSTRAINT meeting_polls_selection_mode_check CHECK (((selection_mode)::text = ANY ((ARRAY['SINGLE'::character varying, 'MULTIPLE'::character varying])::text[]))),
    CONSTRAINT meeting_polls_status_check CHECK (((status)::text = ANY ((ARRAY['DRAFT'::character varying, 'OPEN'::character varying, 'CLOSED'::character varying, 'CANCELED'::character varying])::text[])))
);

CREATE TABLE public.meeting_processing_consents (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    session_id uuid NOT NULL,
    user_id uuid,
    purpose character varying(32) NOT NULL,
    decision character varying(16) NOT NULL,
    policy_version character varying(100) NOT NULL,
    request_id uuid NOT NULL,
    sequence bigint NOT NULL,
    decided_at timestamp(6) with time zone DEFAULT clock_timestamp() NOT NULL,
    guest_id uuid,
    previous_decision character varying(16) DEFAULT 'UNKNOWN'::character varying NOT NULL,
    CONSTRAINT meeting_processing_consents_decision_check CHECK (((decision)::text = ANY ((ARRAY['GRANTED'::character varying, 'DENIED'::character varying, 'WITHDRAWN'::character varying])::text[]))),
    CONSTRAINT meeting_processing_consents_purpose_check CHECK (((purpose)::text = ANY ((ARRAY['LIVE_TRANSCRIPTION'::character varying, 'TRANSCRIPT_INDEXING'::character varying, 'AI_SPEECH'::character varying, 'PUBLIC_AI_CONTEXT'::character varying, 'KEYWORD_ACTIVATION'::character varying, 'PROACTIVE_FACILITATION'::character varying])::text[]))),
    CONSTRAINT processing_consent_actor_ck CHECK (((user_id IS NULL) <> (guest_id IS NULL))),
    CONSTRAINT processing_consent_previous_ck CHECK (((previous_decision)::text = ANY ((ARRAY['UNKNOWN'::character varying, 'GRANTED'::character varying, 'DENIED'::character varying, 'WITHDRAWN'::character varying])::text[])))
);

CREATE SEQUENCE public.meeting_processing_consents_sequence_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.meeting_processing_consents_sequence_seq OWNED BY public.meeting_processing_consents.sequence;

CREATE TABLE public.meeting_schedules (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    meeting_id uuid NOT NULL,
    local_date character varying(10) NOT NULL,
    local_time character varying(5) NOT NULL,
    timezone character varying(100) NOT NULL,
    disambiguation character varying(7),
    duration_minutes integer NOT NULL,
    recurrence jsonb,
    version integer DEFAULT 1 NOT NULL,
    cancelled_at timestamp(6) with time zone,
    created_at timestamp(6) with time zone DEFAULT now() NOT NULL,
    updated_at timestamp(6) with time zone DEFAULT now() NOT NULL,
    CONSTRAINT meeting_schedules_disambiguation_check CHECK (((disambiguation)::text = ANY ((ARRAY['earlier'::character varying, 'later'::character varying])::text[]))),
    CONSTRAINT meeting_schedules_duration_minutes_check CHECK (((duration_minutes >= 5) AND (duration_minutes <= 720))),
    CONSTRAINT meeting_schedules_version_check CHECK ((version > 0))
);

CREATE TABLE public.meetings (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    created_by_membership_id uuid NOT NULL,
    title text NOT NULL,
    description text,
    status public.meeting_status DEFAULT 'SCHEDULED'::public.meeting_status NOT NULL,
    scheduled_at timestamp with time zone,
    started_at timestamp with time zone,
    ended_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    public_meeting_id character varying(12),
    invitation_token_digest character varying(64),
    requires_passcode boolean DEFAULT false NOT NULL,
    passcode_hash text,
    CONSTRAINT meetings_end_not_before_start CHECK (((ended_at IS NULL) OR ((started_at IS NOT NULL) AND (ended_at >= started_at)))),
    CONSTRAINT meetings_invitation_digest_format CHECK (((invitation_token_digest IS NULL) OR ((invitation_token_digest)::text ~ '^[0-9a-f]{64}$'::text))),
    CONSTRAINT meetings_lifecycle_timestamps_valid CHECK ((((status = 'SCHEDULED'::public.meeting_status) AND (started_at IS NULL) AND (ended_at IS NULL)) OR ((status = 'IN_PROGRESS'::public.meeting_status) AND (started_at IS NOT NULL) AND (ended_at IS NULL)) OR ((status = 'ENDED'::public.meeting_status) AND (started_at IS NOT NULL) AND (ended_at IS NOT NULL)) OR ((status = 'CANCELLED'::public.meeting_status) AND (started_at IS NULL) AND (ended_at IS NULL)))),
    CONSTRAINT meetings_passcode_consistent CHECK ((requires_passcode = (passcode_hash IS NOT NULL))),
    CONSTRAINT meetings_public_id_format CHECK (((public_meeting_id IS NULL) OR ((public_meeting_id)::text ~ '^[0-9]{12}$'::text))),
    CONSTRAINT meetings_title_not_blank CHECK ((length(btrim(title)) > 0)),
    CONSTRAINT meetings_version_positive CHECK ((version > 0))
);

CREATE TABLE public.poll_ballots (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    poll_id uuid NOT NULL,
    voter_membership_id uuid NOT NULL,
    voter_user_id uuid NOT NULL,
    request_id uuid NOT NULL,
    submitted_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE public.poll_options (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    poll_id uuid NOT NULL,
    label character varying(200) NOT NULL,
    "position" integer NOT NULL,
    CONSTRAINT poll_options_label_check CHECK (((length(btrim((label)::text)) >= 1) AND (length(btrim((label)::text)) <= 200))),
    CONSTRAINT poll_options_position_check CHECK ((("position" >= 0) AND ("position" <= 9)))
);

CREATE TABLE public.poll_selections (
    poll_id uuid NOT NULL,
    ballot_id uuid NOT NULL,
    option_id uuid NOT NULL
);

CREATE TABLE public.workspace_files (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    meeting_id uuid,
    occurrence_id uuid,
    uploader_membership_id uuid NOT NULL,
    display_name character varying(200) NOT NULL,
    object_key character varying(250) NOT NULL,
    content_type character varying(100) NOT NULL,
    size_bytes integer NOT NULL,
    sha256 character varying(64) NOT NULL,
    request_id uuid NOT NULL,
    request_digest character varying(64) NOT NULL,
    status character varying(12) DEFAULT 'PENDING'::character varying NOT NULL,
    revision integer DEFAULT 1 NOT NULL,
    expires_at timestamp(6) with time zone NOT NULL,
    finalized_at timestamp(6) with time zone,
    deleted_at timestamp(6) with time zone,
    lease_token uuid,
    lease_until timestamp(6) with time zone,
    next_attempt_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    cleanup_attempts integer DEFAULT 0 NOT NULL,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT workspace_files_content_type_check CHECK (((content_type)::text = ANY ((ARRAY['text/plain'::character varying, 'application/pdf'::character varying, 'image/png'::character varying, 'image/jpeg'::character varying])::text[]))),
    CONSTRAINT workspace_files_deleted_ck CHECK ((((status)::text = 'DELETED'::text) = (deleted_at IS NOT NULL))),
    CONSTRAINT workspace_files_display_name_check CHECK (((length(btrim((display_name)::text)) >= 1) AND (length(btrim((display_name)::text)) <= 200))),
    CONSTRAINT workspace_files_key_ck CHECK (((object_key)::text ~ (((('^workspaces/'::text || (workspace_id)::text) || '/files/'::text) || (id)::text) || '/[0-9a-f-]{36}$'::text))),
    CONSTRAINT workspace_files_occurrence_ck CHECK (((occurrence_id IS NULL) OR (meeting_id IS NOT NULL))),
    CONSTRAINT workspace_files_ready_ck CHECK ((((status)::text <> 'READY'::text) OR (finalized_at IS NOT NULL))),
    CONSTRAINT workspace_files_revision_check CHECK ((revision > 0)),
    CONSTRAINT workspace_files_sha256_check CHECK (((sha256)::text ~ '^[a-f0-9]{64}$'::text)),
    CONSTRAINT workspace_files_size_bytes_check CHECK (((size_bytes >= 1) AND (size_bytes <= 20971520))),
    CONSTRAINT workspace_files_status_check CHECK (((status)::text = ANY ((ARRAY['PENDING'::character varying, 'UPLOADING'::character varying, 'READY'::character varying, 'DELETING'::character varying, 'DELETED'::character varying])::text[])))
);

CREATE TABLE public.workspace_tasks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    meeting_id uuid,
    occurrence_id uuid,
    creator_membership_id uuid NOT NULL,
    assignee_membership_id uuid,
    decision_id uuid,
    agenda_item_id uuid,
    request_id uuid NOT NULL,
    request_digest character varying(64) NOT NULL,
    title character varying(200) NOT NULL,
    description character varying(2000),
    status character varying(16) DEFAULT 'TODO'::character varying NOT NULL,
    priority character varying(8) DEFAULT 'MEDIUM'::character varying NOT NULL,
    "position" integer DEFAULT 0 NOT NULL,
    revision integer DEFAULT 1 NOT NULL,
    due_at timestamp(6) with time zone,
    completed_at timestamp(6) with time zone,
    archived_at timestamp(6) with time zone,
    created_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT workspace_tasks_completion_ck CHECK ((((status)::text = 'DONE'::text) = (completed_at IS NOT NULL))),
    CONSTRAINT workspace_tasks_position_check CHECK (("position" >= 0)),
    CONSTRAINT workspace_tasks_priority_check CHECK (((priority)::text = ANY ((ARRAY['LOW'::character varying, 'MEDIUM'::character varying, 'HIGH'::character varying, 'URGENT'::character varying])::text[]))),
    CONSTRAINT workspace_tasks_revision_check CHECK ((revision > 0)),
    CONSTRAINT workspace_tasks_scope_ck CHECK (((occurrence_id IS NULL) OR (meeting_id IS NOT NULL))),
    CONSTRAINT workspace_tasks_status_check CHECK (((status)::text = ANY ((ARRAY['TODO'::character varying, 'IN_PROGRESS'::character varying, 'DONE'::character varying, 'CANCELED'::character varying])::text[]))),
    CONSTRAINT workspace_tasks_title_check CHECK (((length(btrim((title)::text)) >= 1) AND (length(btrim((title)::text)) <= 200)))
);

ALTER TABLE ONLY public.meeting_hands ALTER COLUMN hand_order SET DEFAULT nextval('public.meeting_hands_hand_order_seq'::regclass);

ALTER TABLE ONLY public.meeting_processing_consents ALTER COLUMN sequence SET DEFAULT nextval('public.meeting_processing_consents_sequence_seq'::regclass);

COMMIT;

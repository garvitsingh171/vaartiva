BEGIN;

-- Add foreign keys once both ends exist, including the active document/version cycle.

ALTER TABLE ONLY public.access_audits
    ADD CONSTRAINT access_audits_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.account_deletion_requests
    ADD CONSTRAINT account_deletion_requests_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.account_deletion_requests
    ADD CONSTRAINT account_deletion_requests_receipt_hash_key UNIQUE (receipt_hash);

ALTER TABLE ONLY public.account_deletion_requests
    ADD CONSTRAINT account_deletion_requests_user_id_key UNIQUE (user_id);

ALTER TABLE ONLY public.admission_requests
    ADD CONSTRAINT admission_requests_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.agenda_items
    ADD CONSTRAINT agenda_items_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.agenda_items
    ADD CONSTRAINT agenda_items_position_uq UNIQUE (agenda_id, "position");

ALTER TABLE ONLY public.agent_delegations
    ADD CONSTRAINT agent_delegations_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.agent_executions
    ADD CONSTRAINT agent_executions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.agent_memories
    ADD CONSTRAINT agent_memories_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.agent_memory_preferences
    ADD CONSTRAINT agent_memory_preferences_pkey PRIMARY KEY (membership_id);

ALTER TABLE ONLY public.agent_memory_preferences
    ADD CONSTRAINT agent_memory_preferences_scope_uq UNIQUE (workspace_id, membership_id);

ALTER TABLE ONLY public.agent_memory_sources
    ADD CONSTRAINT agent_memory_sources_pkey PRIMARY KEY (memory_id, document_id, version_id, run_id, block, start_offset, end_offset);

ALTER TABLE ONLY public.ai_deployment_authorizations
    ADD CONSTRAINT ai_deployment_authorizations_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.assistant_provider_deployments
    ADD CONSTRAINT assistant_provider_deployments_approval_reference_key UNIQUE (approval_reference);

ALTER TABLE ONLY public.assistant_provider_deployments
    ADD CONSTRAINT assistant_provider_deployments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.assistant_provider_grants
    ADD CONSTRAINT assistant_provider_grants_approval_reference_key UNIQUE (approval_reference);

ALTER TABLE ONLY public.assistant_provider_grants
    ADD CONSTRAINT assistant_provider_grants_pkey PRIMARY KEY (deployment_id, workspace_id);

ALTER TABLE ONLY public.assistant_provider_reservations
    ADD CONSTRAINT assistant_provider_reservations_pkey PRIMARY KEY (request_id, segment);

ALTER TABLE ONLY public.auth_accounts
    ADD CONSTRAINT auth_accounts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.auth_rate_limits
    ADD CONSTRAINT auth_rate_limits_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.auth_sessions
    ADD CONSTRAINT auth_sessions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.auth_verifications
    ADD CONSTRAINT auth_verifications_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.collaboration_activities
    ADD CONSTRAINT collaboration_activities_event_key_key UNIQUE (event_key);

ALTER TABLE ONLY public.collaboration_activities
    ADD CONSTRAINT collaboration_activities_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.collaborative_document_states
    ADD CONSTRAINT collaborative_document_states_pkey PRIMARY KEY (document_id);

ALTER TABLE ONLY public.collaborative_documents
    ADD CONSTRAINT collaborative_documents_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.collaborative_documents
    ADD CONSTRAINT collaborative_documents_scope_uq UNIQUE (workspace_id, meeting_id, id);

ALTER TABLE ONLY public.comment_mentions
    ADD CONSTRAINT comment_mentions_pkey PRIMARY KEY (comment_id, membership_id);

ALTER TABLE ONLY public.connector_action_executions
    ADD CONSTRAINT connector_action_executions_operation_key_key UNIQUE (operation_key);

ALTER TABLE ONLY public.connector_action_executions
    ADD CONSTRAINT connector_action_executions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.connector_action_executions
    ADD CONSTRAINT connector_action_executions_proposal_id_key UNIQUE (proposal_id);

ALTER TABLE ONLY public.connector_action_proposals
    ADD CONSTRAINT connector_action_proposals_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.connector_action_proposals
    ADD CONSTRAINT connector_action_proposals_workspace_id_owner_id_request_id_key UNIQUE (workspace_id, owner_id, request_id);

ALTER TABLE ONLY public.connector_document_imports
    ADD CONSTRAINT connector_document_imports_document_id_key UNIQUE (document_id);

ALTER TABLE ONLY public.connector_document_imports
    ADD CONSTRAINT connector_document_imports_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.connector_document_imports
    ADD CONSTRAINT connector_import_identity UNIQUE (connection_id, external_id, source_revision, scope_id);

ALTER TABLE ONLY public.connector_sync_records
    ADD CONSTRAINT connector_sync_records_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.connector_sync_records
    ADD CONSTRAINT connector_sync_records_scope_id_external_id_key UNIQUE (scope_id, external_id);

ALTER TABLE ONLY public.connector_sync_scopes
    ADD CONSTRAINT connector_sync_scopes_connection_id_resource_type_resource__key UNIQUE (connection_id, resource_type, resource_id);

ALTER TABLE ONLY public.connector_sync_scopes
    ADD CONSTRAINT connector_sync_scopes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.connector_sync_scopes
    ADD CONSTRAINT connector_sync_scopes_workspace_id_owner_id_id_key UNIQUE (workspace_id, owner_id, id);

ALTER TABLE ONLY public.connector_webhook_inbox
    ADD CONSTRAINT connector_webhook_inbox_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.connector_webhook_inbox
    ADD CONSTRAINT connector_webhook_inbox_scope_id_delivery_id_key UNIQUE (scope_id, delivery_id);

ALTER TABLE ONLY public.connector_webhook_inbox
    ADD CONSTRAINT connector_webhook_inbox_scope_id_logical_id_key UNIQUE (scope_id, logical_id);

ALTER TABLE ONLY public.data_export_requests
    ADD CONSTRAINT data_export_requests_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.document_recoveries
    ADD CONSTRAINT document_recoveries_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.document_versions
    ADD CONSTRAINT document_versions_number_uq UNIQUE (document_id, number);

ALTER TABLE ONLY public.document_versions
    ADD CONSTRAINT document_versions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.embedding_configurations
    ADD CONSTRAINT embedding_configurations_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.embedding_processing_approvals
    ADD CONSTRAINT embedding_processing_approvals_pkey PRIMARY KEY (version_id, configuration_id);

ALTER TABLE ONLY public.embedding_query_approvals
    ADD CONSTRAINT embedding_query_approvals_pkey PRIMARY KEY (user_id, workspace_id, configuration_id);

ALTER TABLE ONLY public.embedding_usage
    ADD CONSTRAINT embedding_usage_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.embedding_workspace_policies
    ADD CONSTRAINT embedding_workspace_policies_pkey PRIMARY KEY (workspace_id, configuration_id);

ALTER TABLE ONLY public.facilitator_suggestions
    ADD CONSTRAINT facilitator_suggestions_identity_key UNIQUE (identity);

ALTER TABLE ONLY public.facilitator_suggestions
    ADD CONSTRAINT facilitator_suggestions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.file_comments
    ADD CONSTRAINT file_comments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.file_comments
    ADD CONSTRAINT file_comments_request_uq UNIQUE (file_id, request_id);

ALTER TABLE ONLY public.file_comments
    ADD CONSTRAINT file_comments_scope_uq UNIQUE (workspace_id, id);

ALTER TABLE ONLY public.guest_identities
    ADD CONSTRAINT guest_identities_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.guest_identities
    ADD CONSTRAINT guest_identities_scope_id_uq UNIQUE (workspace_id, meeting_id, id);

ALTER TABLE ONLY public.guest_identities
    ADD CONSTRAINT guest_identities_scope_invitation_uq UNIQUE (workspace_id, meeting_id, invitation_id);

ALTER TABLE ONLY public.guest_invitations
    ADD CONSTRAINT guest_invitations_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.guest_invitations
    ADD CONSTRAINT guest_invitations_scope_id_uq UNIQUE (workspace_id, meeting_id, id);

ALTER TABLE ONLY public.guest_sessions
    ADD CONSTRAINT guest_sessions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.integration_authorization_attempts
    ADD CONSTRAINT integration_authorization_attempts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.integration_authorization_attempts
    ADD CONSTRAINT integration_authorization_attempts_state_hash_key UNIQUE (state_hash);

ALTER TABLE ONLY public.integration_connections
    ADD CONSTRAINT integration_connections_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.integration_connections
    ADD CONSTRAINT integration_connections_workspace_id_owner_id_id_key UNIQUE (workspace_id, owner_id, id);

ALTER TABLE ONLY public.knowledge_access_grants
    ADD CONSTRAINT knowledge_access_grants_pkey PRIMARY KEY (scope_id, membership_id);

ALTER TABLE ONLY public.knowledge_chunks
    ADD CONSTRAINT knowledge_chunks_pkey PRIMARY KEY (run_id, index);

ALTER TABLE ONLY public.knowledge_deletion_operations
    ADD CONSTRAINT knowledge_deletion_operations_document_id_key UNIQUE (document_id);

ALTER TABLE ONLY public.knowledge_deletion_operations
    ADD CONSTRAINT knowledge_deletion_operations_memory_id_key UNIQUE (memory_id);

ALTER TABLE ONLY public.knowledge_deletion_operations
    ADD CONSTRAINT knowledge_deletion_operations_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.knowledge_document_versions
    ADD CONSTRAINT knowledge_document_versions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.knowledge_documents
    ADD CONSTRAINT knowledge_documents_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.knowledge_embedding_jobs
    ADD CONSTRAINT knowledge_embedding_job_uq UNIQUE (run_id, configuration_id);

ALTER TABLE ONLY public.knowledge_embedding_jobs
    ADD CONSTRAINT knowledge_embedding_jobs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.knowledge_embeddings
    ADD CONSTRAINT knowledge_embeddings_pkey PRIMARY KEY (run_id, chunk_index, configuration_id);

ALTER TABLE ONLY public.knowledge_governance_policies
    ADD CONSTRAINT knowledge_governance_policies_pkey PRIMARY KEY (workspace_id);

ALTER TABLE ONLY public.knowledge_ingestion_runs
    ADD CONSTRAINT knowledge_ingestion_runs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.knowledge_publications
    ADD CONSTRAINT knowledge_publication_request_uq UNIQUE (workspace_id, request_id);

ALTER TABLE ONLY public.knowledge_publications
    ADD CONSTRAINT knowledge_publications_derivative_document_id_key UNIQUE (derivative_document_id);

ALTER TABLE ONLY public.knowledge_publications
    ADD CONSTRAINT knowledge_publications_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.knowledge_scopes
    ADD CONSTRAINT knowledge_scopes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.meeting_access_links
    ADD CONSTRAINT meeting_access_links_digest_key UNIQUE (digest);

ALTER TABLE ONLY public.meeting_access_links
    ADD CONSTRAINT meeting_access_links_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.meeting_agendas
    ADD CONSTRAINT meeting_agendas_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.meeting_agendas
    ADD CONSTRAINT meeting_agendas_scope_uq UNIQUE (workspace_id, meeting_id, id);

ALTER TABLE ONLY public.meeting_agent_instances
    ADD CONSTRAINT meeting_agent_instances_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.meeting_ai_interactions
    ADD CONSTRAINT meeting_ai_interactions_invocation_key_key UNIQUE (invocation_key);

ALTER TABLE ONLY public.meeting_ai_interactions
    ADD CONSTRAINT meeting_ai_interactions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.meeting_ai_sessions
    ADD CONSTRAINT meeting_ai_sessions_dispatch_id_key UNIQUE (dispatch_id);

ALTER TABLE ONLY public.meeting_ai_sessions
    ADD CONSTRAINT meeting_ai_sessions_pkey PRIMARY KEY (session_id);

ALTER TABLE ONLY public.meeting_audio_tracks
    ADD CONSTRAINT meeting_audio_tracks_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.meeting_audio_tracks
    ADD CONSTRAINT meeting_audio_tracks_publication_uq UNIQUE (session_id, participant_sid, track_sid);

ALTER TABLE ONLY public.meeting_caption_finals
    ADD CONSTRAINT meeting_caption_finals_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.meeting_caption_partials
    ADD CONSTRAINT meeting_caption_partials_pkey PRIMARY KEY (stream_id, id);

ALTER TABLE ONLY public.meeting_chat_messages
    ADD CONSTRAINT meeting_chat_idempotency_uq UNIQUE (session_id, author_identity, request_id);

ALTER TABLE ONLY public.meeting_chat_messages
    ADD CONSTRAINT meeting_chat_messages_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.meeting_chat_messages
    ADD CONSTRAINT meeting_chat_sequence_uq UNIQUE (session_id, sequence);

ALTER TABLE ONLY public.meeting_connections
    ADD CONSTRAINT meeting_connections_pkey PRIMARY KEY (session_id, identity);

ALTER TABLE ONLY public.meeting_decisions
    ADD CONSTRAINT meeting_decisions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.meeting_decisions
    ADD CONSTRAINT meeting_decisions_request_uq UNIQUE (meeting_id, request_id);

ALTER TABLE ONLY public.meeting_hands
    ADD CONSTRAINT meeting_hands_order_uq UNIQUE (hand_order);

ALTER TABLE ONLY public.meeting_hands
    ADD CONSTRAINT meeting_hands_pkey PRIMARY KEY (session_id, identity);

ALTER TABLE ONLY public.meeting_knowledge_indexing
    ADD CONSTRAINT meeting_knowledge_indexing_pkey PRIMARY KEY (session_id);

ALTER TABLE ONLY public.meeting_knowledge_indexing
    ADD CONSTRAINT meeting_knowledge_indexing_scope_uq UNIQUE (workspace_id, meeting_id, session_id);

ALTER TABLE ONLY public.meeting_lifecycle_events
    ADD CONSTRAINT meeting_lifecycle_events_idempotency_uq UNIQUE (source_id, source_version, event_type);

ALTER TABLE ONLY public.meeting_lifecycle_events
    ADD CONSTRAINT meeting_lifecycle_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.meeting_media_cleanup
    ADD CONSTRAINT meeting_media_cleanup_pkey PRIMARY KEY (session_id);

ALTER TABLE ONLY public.meeting_media_cleanup
    ADD CONSTRAINT meeting_media_cleanup_scope_uq UNIQUE (workspace_id, meeting_id, session_id);

ALTER TABLE ONLY public.meeting_media_sessions
    ADD CONSTRAINT meeting_media_sessions_occurrence_uq UNIQUE (occurrence_id);

ALTER TABLE ONLY public.meeting_media_sessions
    ADD CONSTRAINT meeting_media_sessions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.meeting_media_sessions
    ADD CONSTRAINT meeting_media_sessions_room_name_uq UNIQUE (room_name);

ALTER TABLE ONLY public.meeting_media_sessions
    ADD CONSTRAINT meeting_media_sessions_scope_uq UNIQUE (workspace_id, meeting_id, id);

ALTER TABLE ONLY public.meeting_occurrences
    ADD CONSTRAINT meeting_occurrences_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.meeting_occurrences
    ADD CONSTRAINT meeting_occurrences_recurrence_uq UNIQUE (schedule_id, recurrence_key);

ALTER TABLE ONLY public.meeting_occurrences
    ADD CONSTRAINT meeting_occurrences_scope_uq UNIQUE (workspace_id, meeting_id, id);

ALTER TABLE ONLY public.meeting_participants
    ADD CONSTRAINT meeting_participants_meeting_member_uq UNIQUE (workspace_id, meeting_id, workspace_member_id);

ALTER TABLE ONLY public.meeting_participants
    ADD CONSTRAINT meeting_participants_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.meeting_polls
    ADD CONSTRAINT meeting_polls_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.meeting_polls
    ADD CONSTRAINT meeting_polls_request_uq UNIQUE (meeting_id, request_id);

ALTER TABLE ONLY public.meeting_polls
    ADD CONSTRAINT meeting_polls_workspace_uq UNIQUE (workspace_id, id);

ALTER TABLE ONLY public.meeting_processing_consents
    ADD CONSTRAINT meeting_processing_consents_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.meeting_processing_consents
    ADD CONSTRAINT meeting_processing_consents_sequence_key UNIQUE (sequence);

ALTER TABLE ONLY public.meeting_processing_consents
    ADD CONSTRAINT meeting_processing_consents_session_id_user_id_request_id_key UNIQUE (session_id, user_id, request_id);

ALTER TABLE ONLY public.meeting_schedules
    ADD CONSTRAINT meeting_schedules_meeting_uq UNIQUE (meeting_id);

ALTER TABLE ONLY public.meeting_schedules
    ADD CONSTRAINT meeting_schedules_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.meeting_schedules
    ADD CONSTRAINT meeting_schedules_scope_uq UNIQUE (workspace_id, meeting_id, id);

ALTER TABLE ONLY public.meeting_schedules
    ADD CONSTRAINT meeting_schedules_workspace_meeting_uq UNIQUE (workspace_id, meeting_id);

ALTER TABLE ONLY public.meeting_transcript_events
    ADD CONSTRAINT meeting_transcript_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.meeting_transcription_streams
    ADD CONSTRAINT meeting_transcription_streams_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.meetings
    ADD CONSTRAINT meetings_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.meetings
    ADD CONSTRAINT meetings_workspace_id_id_uq UNIQUE (workspace_id, id);

ALTER TABLE ONLY public.poll_ballots
    ADD CONSTRAINT poll_ballots_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.poll_ballots
    ADD CONSTRAINT poll_ballots_scope_uq UNIQUE (poll_id, id);

ALTER TABLE ONLY public.poll_ballots
    ADD CONSTRAINT poll_ballots_voter_uq UNIQUE (poll_id, voter_user_id);

ALTER TABLE ONLY public.poll_options
    ADD CONSTRAINT poll_options_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.poll_options
    ADD CONSTRAINT poll_options_position_uq UNIQUE (poll_id, "position");

ALTER TABLE ONLY public.poll_options
    ADD CONSTRAINT poll_options_scope_uq UNIQUE (poll_id, id);

ALTER TABLE ONLY public.poll_selections
    ADD CONSTRAINT poll_selections_pkey PRIMARY KEY (ballot_id, option_id);

ALTER TABLE ONLY public.privacy_challenges
    ADD CONSTRAINT privacy_challenges_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.private_assistant_conversations
    ADD CONSTRAINT private_assistant_conversations_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.private_assistant_messages
    ADD CONSTRAINT private_assistant_messages_execution_id_key UNIQUE (execution_id);

ALTER TABLE ONLY public.private_assistant_messages
    ADD CONSTRAINT private_assistant_messages_pkey PRIMARY KEY (conversation_id, id);

ALTER TABLE ONLY public.meeting_processing_consents
    ADD CONSTRAINT processing_consent_guest_request_uq UNIQUE (session_id, guest_id, request_id);

ALTER TABLE ONLY public.retention_holds
    ADD CONSTRAINT retention_holds_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.retention_policies
    ADD CONSTRAINT retention_policies_pkey PRIMARY KEY (category, policy_version);

ALTER TABLE ONLY public.retention_runs
    ADD CONSTRAINT retention_runs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.security_events
    ADD CONSTRAINT security_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.transcript_segment_revisions
    ADD CONSTRAINT transcript_revision_version_uq UNIQUE (document_id, version_id);

ALTER TABLE ONLY public.transcript_segment_revisions
    ADD CONSTRAINT transcript_segment_revisions_pkey PRIMARY KEY (segment_id, revision);

ALTER TABLE ONLY public.transcript_segment_revisions
    ADD CONSTRAINT transcript_segment_revisions_version_id_key UNIQUE (version_id);

ALTER TABLE ONLY public.transcript_segments
    ADD CONSTRAINT transcript_segments_document_id_key UNIQUE (document_id);

ALTER TABLE ONLY public.transcript_segments
    ADD CONSTRAINT transcript_segments_id_document_id_key UNIQUE (id, document_id);

ALTER TABLE ONLY public.transcript_segments
    ADD CONSTRAINT transcript_segments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.transcript_segments
    ADD CONSTRAINT transcript_segments_session_id_segment_key_key UNIQUE (session_id, segment_key);

ALTER TABLE ONLY public.transcription_deployments
    ADD CONSTRAINT transcription_deployments_approval_reference_key UNIQUE (approval_reference);

ALTER TABLE ONLY public.transcription_deployments
    ADD CONSTRAINT transcription_deployments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.transcription_reservations
    ADD CONSTRAINT transcription_reservations_pkey PRIMARY KEY (stream_id);

ALTER TABLE ONLY public.user_notifications
    ADD CONSTRAINT user_notifications_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.user_notifications
    ADD CONSTRAINT user_notifications_recipient_uq UNIQUE (activity_id, recipient_user_id);

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.workspace_files
    ADD CONSTRAINT workspace_files_key_uq UNIQUE (object_key);

ALTER TABLE ONLY public.workspace_files
    ADD CONSTRAINT workspace_files_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.workspace_files
    ADD CONSTRAINT workspace_files_request_uq UNIQUE (workspace_id, request_id);

ALTER TABLE ONLY public.workspace_files
    ADD CONSTRAINT workspace_files_scope_uq UNIQUE (workspace_id, id);

ALTER TABLE ONLY public.workspace_invitations
    ADD CONSTRAINT workspace_invitations_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.workspace_members
    ADD CONSTRAINT workspace_members_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.workspace_members
    ADD CONSTRAINT workspace_members_workspace_id_id_uq UNIQUE (workspace_id, id);

ALTER TABLE ONLY public.workspace_tasks
    ADD CONSTRAINT workspace_tasks_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.workspace_tasks
    ADD CONSTRAINT workspace_tasks_request_uq UNIQUE (workspace_id, request_id);

ALTER TABLE ONLY public.workspaces
    ADD CONSTRAINT workspaces_pkey PRIMARY KEY (id);

CREATE INDEX access_audits_workspace_time_idx ON public.access_audits USING btree (workspace_id, occurred_at DESC);

CREATE INDEX account_deletion_requests_claim_idx ON public.account_deletion_requests USING btree (status, next_attempt_at, lease_until);

CREATE INDEX action_execution_owner_idx ON public.connector_action_executions USING btree (workspace_id, owner_id, created_at);

CREATE INDEX action_execution_queue_idx ON public.connector_action_executions USING btree (status, next_attempt_at, created_at);

CREATE UNIQUE INDEX admission_requests_one_active_instant_uq ON public.admission_requests USING btree (meeting_id, user_id) WHERE ((occurrence_id IS NULL) AND (status = ANY (ARRAY['PENDING'::public.guest_admission_status, 'ADMITTED'::public.guest_admission_status])));

CREATE UNIQUE INDEX admission_requests_one_active_occurrence_uq ON public.admission_requests USING btree (occurrence_id, user_id) WHERE ((occurrence_id IS NOT NULL) AND (status = ANY (ARRAY['PENDING'::public.guest_admission_status, 'ADMITTED'::public.guest_admission_status])));

CREATE INDEX admission_requests_pending_idx ON public.admission_requests USING btree (meeting_id, status, created_at, id);

CREATE INDEX admission_requests_user_idx ON public.admission_requests USING btree (user_id, meeting_id, created_at DESC);

CREATE INDEX agenda_items_list_idx ON public.agenda_items USING btree (workspace_id, meeting_id, agenda_id, "position");

CREATE INDEX agent_delegations_owner_idx ON public.agent_delegations USING btree (owner_id, meeting_id, expires_at);

CREATE UNIQUE INDEX agent_executions_connector_scope_uq ON public.agent_executions USING btree (workspace_id, requester_id, id);

CREATE UNIQUE INDEX agent_executions_identity_uq ON public.agent_executions USING btree (identity);

CREATE INDEX agent_executions_owner_idx ON public.agent_executions USING btree (workspace_id, requester_id);

CREATE INDEX agent_executions_queue_idx ON public.agent_executions USING btree (status, created_at);

CREATE INDEX agent_memories_cleanup_idx ON public.agent_memories USING btree (expires_at, id) WHERE (cleaned_at IS NULL);

CREATE INDEX agent_memories_list_idx ON public.agent_memories USING btree (workspace_id, scope_id, created_at DESC, id DESC);

CREATE INDEX agent_memory_sources_document_idx ON public.agent_memory_sources USING btree (document_id, memory_id);

CREATE UNIQUE INDEX ai_capture_activity_once_idx ON public.access_audits USING btree (target_id, request_id) WHERE ((action = 'ai.capture.activity'::text) AND (target_type = 'meeting_media_session'::text));

CREATE INDEX assistant_provider_reservations_deployment_idx ON public.assistant_provider_reservations USING btree (deployment_id, workspace_id, meeting_id);

CREATE INDEX assistant_provider_reservations_expiry_idx ON public.assistant_provider_reservations USING btree (deployment_id, status, expires_at);

CREATE UNIQUE INDEX auth_accounts_provider_account_uq ON public.auth_accounts USING btree (provider_id, account_id);

CREATE INDEX auth_accounts_user_id_idx ON public.auth_accounts USING btree (user_id);

CREATE UNIQUE INDEX auth_rate_limits_key_uq ON public.auth_rate_limits USING btree (key);

CREATE UNIQUE INDEX auth_sessions_token_uq ON public.auth_sessions USING btree (token);

CREATE INDEX auth_sessions_user_id_idx ON public.auth_sessions USING btree (user_id);

CREATE INDEX auth_verifications_identifier_idx ON public.auth_verifications USING btree (identifier);

CREATE INDEX collaboration_activity_feed_idx ON public.collaboration_activities USING btree (workspace_id, created_at DESC, id DESC);

CREATE INDEX collaboration_activity_queue_idx ON public.collaboration_activities USING btree (created_at, id) WHERE (delivered_at IS NULL);

CREATE UNIQUE INDEX collaborative_documents_instant_uq ON public.collaborative_documents USING btree (meeting_id, document_type) WHERE (occurrence_id IS NULL);

CREATE UNIQUE INDEX collaborative_documents_occurrence_uq ON public.collaborative_documents USING btree (occurrence_id, document_type) WHERE (occurrence_id IS NOT NULL);

CREATE INDEX comment_mentions_inbox_idx ON public.comment_mentions USING btree (membership_id, seen_at);

CREATE INDEX connector_inbox_ready_idx ON public.connector_webhook_inbox USING btree (status, retry_at, received_at);

CREATE INDEX connector_proposal_history_idx ON public.connector_action_proposals USING btree (workspace_id, owner_id, created_at DESC, id DESC);

CREATE INDEX connector_proposals_pending_idx ON public.connector_action_proposals USING btree (workspace_id, owner_id, status, expires_at);

CREATE INDEX connector_sync_ready_idx ON public.connector_sync_scopes USING btree (status, retry_at);

CREATE INDEX data_export_requests_claim_idx ON public.data_export_requests USING btree (status, lease_until);

CREATE UNIQUE INDEX data_export_requests_one_active_user_uq ON public.data_export_requests USING btree (user_id) WHERE ((status = ANY (ARRAY['REQUESTED'::text, 'PROCESSING'::text, 'READY'::text])) OR ((status = 'FAILED'::text) AND (next_attempt_at IS NOT NULL)));

CREATE INDEX data_export_requests_user_time_idx ON public.data_export_requests USING btree (user_id, requested_at DESC);

CREATE INDEX document_recoveries_document_idx ON public.document_recoveries USING btree (document_id);

CREATE INDEX document_versions_list_idx ON public.document_versions USING btree (document_id, created_at DESC);

CREATE INDEX embedding_usage_budget_idx ON public.embedding_usage USING btree (configuration_id, created_at, workspace_id);

CREATE INDEX facilitator_suggestions_recipient_idx ON public.facilitator_suggestions USING btree (workspace_id, recipient_id, meeting_id, created_at DESC);

CREATE INDEX file_comments_list_idx ON public.file_comments USING btree (file_id, created_at, id);

CREATE UNIQUE INDEX guest_identities_invitation_uq ON public.guest_identities USING btree (invitation_id);

CREATE INDEX guest_identities_meeting_status_idx ON public.guest_identities USING btree (workspace_id, meeting_id, status);

CREATE INDEX guest_invitations_issuer_fk_idx ON public.guest_invitations USING btree (workspace_id, issued_by_membership_id);

CREATE INDEX guest_invitations_meeting_list_idx ON public.guest_invitations USING btree (workspace_id, meeting_id, created_at DESC);

CREATE UNIQUE INDEX guest_invitations_token_hash_uq ON public.guest_invitations USING btree (token_hash);

CREATE INDEX guest_sessions_guest_idx ON public.guest_sessions USING btree (guest_id);

CREATE UNIQUE INDEX guest_sessions_token_hash_uq ON public.guest_sessions USING btree (token_hash);

CREATE INDEX integration_authorization_attempts_expires_at_idx ON public.integration_authorization_attempts USING btree (expires_at);

CREATE INDEX integration_connections_workspace_id_owner_id_status_idx ON public.integration_connections USING btree (workspace_id, owner_id, status);

CREATE INDEX knowledge_chunks_lexical_idx ON public.knowledge_chunks USING gin (to_tsvector('simple'::regconfig, text));

CREATE INDEX knowledge_deletion_pending_idx ON public.knowledge_deletion_operations USING btree (requested_at, id) WHERE (completed_at IS NULL);

CREATE INDEX knowledge_documents_exact_title_idx ON public.knowledge_documents USING btree (lower((title)::text)) WHERE (deleted_at IS NULL);

CREATE INDEX knowledge_documents_list_idx ON public.knowledge_documents USING btree (scope_id, created_at, id);

CREATE INDEX knowledge_documents_title_lexical_idx ON public.knowledge_documents USING gin (to_tsvector('simple'::regconfig, (title)::text));

CREATE INDEX knowledge_embedding_jobs_queue_idx ON public.knowledge_embedding_jobs USING btree (status, next_attempt_at, lease_until);

CREATE INDEX knowledge_grants_member_idx ON public.knowledge_access_grants USING btree (membership_id);

CREATE INDEX knowledge_publications_queue_idx ON public.knowledge_publications USING btree (status, lease_until);

CREATE INDEX knowledge_publications_source_idx ON public.knowledge_publications USING btree (source_document_id, created_at, id);

CREATE UNIQUE INDEX knowledge_runs_config_uq ON public.knowledge_ingestion_runs USING btree (version_id, config_hash);

CREATE INDEX knowledge_runs_queue_idx ON public.knowledge_ingestion_runs USING btree (status, next_attempt_at, lease_until);

CREATE UNIQUE INDEX knowledge_runs_version_uq ON public.knowledge_ingestion_runs USING btree (version_id, id);

CREATE INDEX knowledge_scopes_list_idx ON public.knowledge_scopes USING btree (workspace_id, visibility);

CREATE UNIQUE INDEX knowledge_scopes_tenant_uq ON public.knowledge_scopes USING btree (workspace_id, id);

CREATE INDEX knowledge_upload_recovery_idx ON public.knowledge_document_versions USING btree (uploader_user_id, request_id);

CREATE INDEX knowledge_versions_cleanup_idx ON public.knowledge_document_versions USING btree (status, expires_at);

CREATE UNIQUE INDEX knowledge_versions_document_uq ON public.knowledge_document_versions USING btree (document_id, id);

CREATE UNIQUE INDEX knowledge_versions_number_uq ON public.knowledge_document_versions USING btree (document_id, number);

CREATE UNIQUE INDEX knowledge_versions_object_uq ON public.knowledge_document_versions USING btree (object_key);

CREATE UNIQUE INDEX knowledge_versions_request_uq ON public.knowledge_document_versions USING btree (document_id, request_id);

CREATE UNIQUE INDEX knowledge_versions_staging_uq ON public.knowledge_document_versions USING btree (staging_key);

CREATE INDEX meeting_access_links_list ON public.meeting_access_links USING btree (meeting_id, created_at DESC);

CREATE UNIQUE INDEX meeting_agendas_instant_uq ON public.meeting_agendas USING btree (meeting_id) WHERE (occurrence_id IS NULL);

CREATE UNIQUE INDEX meeting_agendas_occurrence_uq ON public.meeting_agendas USING btree (occurrence_id) WHERE (occurrence_id IS NOT NULL);

CREATE INDEX meeting_agendas_scope_idx ON public.meeting_agendas USING btree (workspace_id, meeting_id, occurrence_id);

CREATE UNIQUE INDEX meeting_agent_instances_identity_key_key ON public.meeting_agent_instances USING btree (identity_key);

CREATE INDEX meeting_agents_roster_idx ON public.meeting_agent_instances USING btree (workspace_id, meeting_id, visibility);

CREATE INDEX meeting_ai_history_idx ON public.meeting_ai_interactions USING btree (session_id, created_at, id);

CREATE INDEX meeting_audio_tracks_active_idx ON public.meeting_audio_tracks USING btree (session_id, identity) WHERE (ended_at IS NULL);

CREATE INDEX meeting_caption_expiry_idx ON public.meeting_caption_partials USING btree (expires_at);

CREATE INDEX meeting_caption_finals_expiry_idx ON public.meeting_caption_finals USING btree (expires_at);

CREATE INDEX meeting_caption_finals_stream_idx ON public.meeting_caption_finals USING btree (stream_id);

CREATE INDEX meeting_chat_author_idx ON public.meeting_chat_messages USING btree (author_identity, created_at, id);

CREATE INDEX meeting_chat_page_idx ON public.meeting_chat_messages USING btree (session_id, sequence DESC);

CREATE INDEX meeting_connections_lease_idx ON public.meeting_connections USING btree (lease_until);

CREATE INDEX meeting_decisions_list_idx ON public.meeting_decisions USING btree (workspace_id, meeting_id, occurrence_id, created_at DESC, id DESC);

CREATE INDEX meeting_hands_queue_idx ON public.meeting_hands USING btree (session_id, hand_order);

CREATE INDEX meeting_lifecycle_events_history_idx ON public.meeting_lifecycle_events USING btree (workspace_id, meeting_id, occurred_at, id);

CREATE INDEX meeting_media_cleanup_claim_idx ON public.meeting_media_cleanup USING btree (status, next_attempt_at, session_id) WHERE (status = ANY (ARRAY['PENDING'::text, 'PROCESSING'::text]));

CREATE UNIQUE INDEX meeting_media_sessions_active_uq ON public.meeting_media_sessions USING btree (meeting_id) WHERE (ended_at IS NULL);

CREATE UNIQUE INDEX meeting_media_sessions_instant_uq ON public.meeting_media_sessions USING btree (meeting_id) WHERE (occurrence_id IS NULL);

CREATE INDEX meeting_occurrences_meeting_time_idx ON public.meeting_occurrences USING btree (meeting_id, starts_at, id);

CREATE INDEX meeting_occurrences_upcoming_idx ON public.meeting_occurrences USING btree (workspace_id, starts_at, id);

CREATE UNIQUE INDEX meeting_participants_meeting_guest_uq ON public.meeting_participants USING btree (workspace_id, meeting_id, guest_identity_id);

CREATE INDEX meeting_participants_membership_fk_idx ON public.meeting_participants USING btree (workspace_id, workspace_member_id);

CREATE INDEX meeting_polls_list_idx ON public.meeting_polls USING btree (workspace_id, meeting_id, occurrence_id, created_at, id);

CREATE INDEX meeting_processing_consents_current_idx ON public.meeting_processing_consents USING btree (session_id, user_id, purpose, sequence DESC);

CREATE INDEX meetings_creator_membership_fk_idx ON public.meetings USING btree (workspace_id, created_by_membership_id);

CREATE UNIQUE INDEX meetings_invitation_token_digest_uq ON public.meetings USING btree (invitation_token_digest);

CREATE UNIQUE INDEX meetings_public_meeting_id_uq ON public.meetings USING btree (public_meeting_id);

CREATE INDEX meetings_scheduled_workspace_idx ON public.meetings USING btree (workspace_id, scheduled_at) WHERE ((status = 'SCHEDULED'::public.meeting_status) AND (scheduled_at IS NOT NULL));

CREATE INDEX meetings_workspace_page_idx ON public.meetings USING btree (workspace_id, created_at DESC, id DESC);

CREATE INDEX meetings_workspace_status_created_idx ON public.meetings USING btree (workspace_id, status, created_at DESC);

CREATE INDEX notes_version_search_idx ON public.document_versions USING gin (to_tsvector('simple'::regconfig, COALESCE(search_text, ''::text)));

CREATE INDEX privacy_challenges_expiry_idx ON public.privacy_challenges USING btree (expires_at);

CREATE INDEX privacy_challenges_session_idx ON public.privacy_challenges USING btree (session_id, purpose, created_at DESC);

CREATE INDEX privacy_challenges_user_rate_idx ON public.privacy_challenges USING btree (user_id, purpose, created_at DESC);

CREATE INDEX private_conversations_owner_idx ON public.private_assistant_conversations USING btree (workspace_id, owner_id, meeting_id, created_at DESC);

CREATE INDEX private_messages_history_idx ON public.private_assistant_messages USING btree (conversation_id, created_at);

CREATE INDEX processing_consent_guest_current_idx ON public.meeting_processing_consents USING btree (session_id, guest_id, purpose, sequence DESC);

CREATE INDEX retention_holds_resource_idx ON public.retention_holds USING btree (category, resource_id) WHERE (released_at IS NULL);

CREATE UNIQUE INDEX retention_one_approved_category_uq ON public.retention_policies USING btree (category) WHERE (status = 'APPROVED'::text);

CREATE INDEX security_events_actor_time_idx ON public.security_events USING btree (actor_user_id, occurred_at DESC);

CREATE INDEX security_events_type_time_idx ON public.security_events USING btree (event_type, occurred_at DESC);

CREATE INDEX transcript_events_retention_idx ON public.meeting_transcript_events USING btree (retain_until, id);

CREATE INDEX transcript_events_track_time_idx ON public.meeting_transcript_events USING btree (track_id, started_at, id);

CREATE UNIQUE INDEX transcript_gap_stream_reason_idx ON public.meeting_transcript_events USING btree (stream_id, reason) WHERE (((kind)::text = 'GAP'::text) AND (stream_id IS NOT NULL));

CREATE INDEX transcript_revision_retention_idx ON public.transcript_segment_revisions USING btree (retain_until, segment_id);

CREATE UNIQUE INDEX transcription_deployment_one_live_idx ON public.transcription_deployments USING btree (mode) WHERE (revoked_at IS NULL);

CREATE INDEX transcription_reservations_budget_idx ON public.transcription_reservations USING btree (reserved_on, workspace_id);

CREATE INDEX transcription_reservations_scope_idx ON public.transcription_reservations USING btree (deployment_id, session_id);

CREATE UNIQUE INDEX transcription_stream_one_owner_idx ON public.meeting_transcription_streams USING btree (track_id) WHERE (stopped_at IS NULL);

CREATE INDEX user_notifications_inbox_idx ON public.user_notifications USING btree (recipient_user_id, created_at DESC, id DESC);

CREATE INDEX user_notifications_unread_idx ON public.user_notifications USING btree (recipient_user_id, created_at DESC, id DESC) WHERE (read_at IS NULL);

CREATE UNIQUE INDEX users_email_normalized_uq ON public.users USING btree (lower(btrim(email)));

CREATE UNIQUE INDEX users_email_uq ON public.users USING btree (email);

CREATE INDEX workspace_files_cleanup_idx ON public.workspace_files USING btree (status, next_attempt_at, lease_until);

CREATE INDEX workspace_files_list_idx ON public.workspace_files USING btree (workspace_id, meeting_id, occurrence_id, created_at, id);

CREATE INDEX workspace_invitations_list_idx ON public.workspace_invitations USING btree (workspace_id, created_at DESC, id);

CREATE UNIQUE INDEX workspace_invitations_one_pending_email_uq ON public.workspace_invitations USING btree (workspace_id, email) WHERE (status = 'PENDING'::public.workspace_invitation_status);

CREATE UNIQUE INDEX workspace_invitations_token_hash_uq ON public.workspace_invitations USING btree (token_hash);

CREATE INDEX workspace_members_active_by_user_idx ON public.workspace_members USING btree (user_id, workspace_id) WHERE (removed_at IS NULL);

CREATE UNIQUE INDEX workspace_members_one_active_user_uq ON public.workspace_members USING btree (workspace_id, user_id) WHERE (removed_at IS NULL);

CREATE INDEX workspace_members_user_fk_idx ON public.workspace_members USING btree (user_id);

CREATE INDEX workspace_tasks_assignee_idx ON public.workspace_tasks USING btree (workspace_id, assignee_membership_id, due_at);

CREATE INDEX workspace_tasks_board_idx ON public.workspace_tasks USING btree (workspace_id, meeting_id, occurrence_id, status, "position", id);

ALTER TABLE ONLY public.access_audits
    ADD CONSTRAINT access_audits_workspace_fk FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.account_deletion_requests
    ADD CONSTRAINT account_deletion_requests_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.admission_requests
    ADD CONSTRAINT admission_requests_decider_fk FOREIGN KEY (workspace_id, decided_by_membership_id) REFERENCES public.workspace_members(workspace_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.admission_requests
    ADD CONSTRAINT admission_requests_meeting_fk FOREIGN KEY (workspace_id, meeting_id) REFERENCES public.meetings(workspace_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.admission_requests
    ADD CONSTRAINT admission_requests_occurrence_fk FOREIGN KEY (workspace_id, meeting_id, occurrence_id) REFERENCES public.meeting_occurrences(workspace_id, meeting_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.admission_requests
    ADD CONSTRAINT admission_requests_user_fk FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.admission_requests
    ADD CONSTRAINT admission_requests_workspace_fk FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.agenda_items
    ADD CONSTRAINT agenda_items_agenda_fk FOREIGN KEY (workspace_id, meeting_id, agenda_id) REFERENCES public.meeting_agendas(workspace_id, meeting_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.agenda_items
    ADD CONSTRAINT agenda_items_creator_fk FOREIGN KEY (workspace_id, creator_membership_id) REFERENCES public.workspace_members(workspace_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.agent_delegations
    ADD CONSTRAINT agent_delegations_agent_instance_id_fkey FOREIGN KEY (agent_instance_id) REFERENCES public.meeting_agent_instances(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.agent_delegations
    ADD CONSTRAINT agent_delegations_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.agent_delegations
    ADD CONSTRAINT agent_delegations_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.agent_delegations
    ADD CONSTRAINT agent_delegations_workspace_id_meeting_id_fkey FOREIGN KEY (workspace_id, meeting_id) REFERENCES public.meetings(workspace_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.agent_delegations
    ADD CONSTRAINT agent_delegations_workspace_id_meeting_id_occurrence_id_fkey FOREIGN KEY (workspace_id, meeting_id, occurrence_id) REFERENCES public.meeting_occurrences(workspace_id, meeting_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.agent_executions
    ADD CONSTRAINT agent_executions_agent_instance_id_fkey FOREIGN KEY (agent_instance_id) REFERENCES public.meeting_agent_instances(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.agent_executions
    ADD CONSTRAINT agent_executions_delegation_id_fkey FOREIGN KEY (delegation_id) REFERENCES public.agent_delegations(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.agent_executions
    ADD CONSTRAINT agent_executions_meeting_fk FOREIGN KEY (workspace_id, meeting_id) REFERENCES public.meetings(workspace_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.agent_executions
    ADD CONSTRAINT agent_executions_occurrence_fk FOREIGN KEY (workspace_id, meeting_id, occurrence_id) REFERENCES public.meeting_occurrences(workspace_id, meeting_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.agent_executions
    ADD CONSTRAINT agent_executions_requester_fk FOREIGN KEY (requester_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.agent_executions
    ADD CONSTRAINT agent_executions_session_fk FOREIGN KEY (session_id) REFERENCES public.auth_sessions(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.agent_executions
    ADD CONSTRAINT agent_executions_workspace_fk FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.agent_memories
    ADD CONSTRAINT agent_memories_workspace_id_owner_membership_id_fkey FOREIGN KEY (workspace_id, owner_membership_id) REFERENCES public.workspace_members(workspace_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.agent_memories
    ADD CONSTRAINT agent_memories_workspace_id_scope_id_fkey FOREIGN KEY (workspace_id, scope_id) REFERENCES public.knowledge_scopes(workspace_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.agent_memory_preferences
    ADD CONSTRAINT agent_memory_preferences_workspace_id_membership_id_fkey FOREIGN KEY (workspace_id, membership_id) REFERENCES public.workspace_members(workspace_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.agent_memory_sources
    ADD CONSTRAINT agent_memory_sources_document_id_version_id_fkey FOREIGN KEY (document_id, version_id) REFERENCES public.knowledge_document_versions(document_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.agent_memory_sources
    ADD CONSTRAINT agent_memory_sources_memory_id_fkey FOREIGN KEY (memory_id) REFERENCES public.agent_memories(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.agent_memory_sources
    ADD CONSTRAINT agent_memory_sources_version_id_run_id_fkey FOREIGN KEY (version_id, run_id) REFERENCES public.knowledge_ingestion_runs(version_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.assistant_provider_grants
    ADD CONSTRAINT assistant_provider_grants_deployment_id_fkey FOREIGN KEY (deployment_id) REFERENCES public.assistant_provider_deployments(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.assistant_provider_reservations
    ADD CONSTRAINT assistant_provider_reservations_deployment_id_fkey FOREIGN KEY (deployment_id) REFERENCES public.assistant_provider_deployments(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.auth_accounts
    ADD CONSTRAINT auth_accounts_user_fk FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.auth_sessions
    ADD CONSTRAINT auth_sessions_user_fk FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.collaboration_activities
    ADD CONSTRAINT collaboration_activities_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.users(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.collaboration_activities
    ADD CONSTRAINT collaboration_activities_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.collaboration_activities
    ADD CONSTRAINT collaboration_activity_meeting_fk FOREIGN KEY (workspace_id, meeting_id) REFERENCES public.meetings(workspace_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.collaboration_activities
    ADD CONSTRAINT collaboration_activity_occurrence_fk FOREIGN KEY (workspace_id, meeting_id, occurrence_id) REFERENCES public.meeting_occurrences(workspace_id, meeting_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.collaboration_activities
    ADD CONSTRAINT collaboration_activity_recipient_fk FOREIGN KEY (workspace_id, recipient_membership_id) REFERENCES public.workspace_members(workspace_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.collaborative_document_states
    ADD CONSTRAINT collaborative_document_state_document_fk FOREIGN KEY (document_id) REFERENCES public.collaborative_documents(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.collaborative_documents
    ADD CONSTRAINT collaborative_documents_meeting_fk FOREIGN KEY (workspace_id, meeting_id) REFERENCES public.meetings(workspace_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.collaborative_documents
    ADD CONSTRAINT collaborative_documents_occurrence_fk FOREIGN KEY (workspace_id, meeting_id, occurrence_id) REFERENCES public.meeting_occurrences(workspace_id, meeting_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.comment_mentions
    ADD CONSTRAINT comment_mentions_comment_fk FOREIGN KEY (workspace_id, comment_id) REFERENCES public.file_comments(workspace_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.comment_mentions
    ADD CONSTRAINT comment_mentions_member_fk FOREIGN KEY (workspace_id, membership_id) REFERENCES public.workspace_members(workspace_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.connector_action_executions
    ADD CONSTRAINT connector_action_executions_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.connector_action_executions
    ADD CONSTRAINT connector_action_executions_proposal_id_fkey FOREIGN KEY (proposal_id) REFERENCES public.connector_action_proposals(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.connector_action_executions
    ADD CONSTRAINT connector_action_executions_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.connector_action_proposals
    ADD CONSTRAINT connector_action_proposals_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.connector_action_proposals
    ADD CONSTRAINT connector_action_proposals_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.connector_document_imports
    ADD CONSTRAINT connector_document_imports_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.knowledge_documents(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.connector_document_imports
    ADD CONSTRAINT connector_document_imports_scope_id_fkey FOREIGN KEY (scope_id) REFERENCES public.knowledge_scopes(id);

ALTER TABLE ONLY public.connector_document_imports
    ADD CONSTRAINT connector_document_imports_workspace_id_owner_id_connectio_fkey FOREIGN KEY (workspace_id, owner_id, connection_id) REFERENCES public.integration_connections(workspace_id, owner_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.connector_action_proposals
    ADD CONSTRAINT connector_proposals_connection_fk FOREIGN KEY (workspace_id, owner_id, connection_id) REFERENCES public.integration_connections(workspace_id, owner_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.connector_action_proposals
    ADD CONSTRAINT connector_proposals_execution_fk FOREIGN KEY (workspace_id, owner_id, execution_id) REFERENCES public.agent_executions(workspace_id, requester_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.connector_sync_records
    ADD CONSTRAINT connector_sync_records_workspace_id_owner_id_scope_id_fkey FOREIGN KEY (workspace_id, owner_id, scope_id) REFERENCES public.connector_sync_scopes(workspace_id, owner_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.connector_sync_scopes
    ADD CONSTRAINT connector_sync_scopes_workspace_id_owner_id_connection_id_fkey FOREIGN KEY (workspace_id, owner_id, connection_id) REFERENCES public.integration_connections(workspace_id, owner_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.connector_webhook_inbox
    ADD CONSTRAINT connector_webhook_inbox_workspace_id_owner_id_scope_id_fkey FOREIGN KEY (workspace_id, owner_id, scope_id) REFERENCES public.connector_sync_scopes(workspace_id, owner_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.data_export_requests
    ADD CONSTRAINT data_export_requests_user_fk FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.document_recoveries
    ADD CONSTRAINT document_recoveries_document_fk FOREIGN KEY (document_id) REFERENCES public.collaborative_documents(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.document_versions
    ADD CONSTRAINT document_versions_document_fk FOREIGN KEY (document_id) REFERENCES public.collaborative_documents(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.embedding_processing_approvals
    ADD CONSTRAINT embedding_processing_approvals_approved_by_membership_id_fkey FOREIGN KEY (approved_by_membership_id) REFERENCES public.workspace_members(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.embedding_processing_approvals
    ADD CONSTRAINT embedding_processing_approvals_configuration_id_fkey FOREIGN KEY (configuration_id) REFERENCES public.embedding_configurations(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.embedding_processing_approvals
    ADD CONSTRAINT embedding_processing_approvals_version_id_fkey FOREIGN KEY (version_id) REFERENCES public.knowledge_document_versions(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.embedding_query_approvals
    ADD CONSTRAINT embedding_query_approvals_configuration_id_fkey FOREIGN KEY (configuration_id) REFERENCES public.embedding_configurations(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.embedding_query_approvals
    ADD CONSTRAINT embedding_query_approvals_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.embedding_query_approvals
    ADD CONSTRAINT embedding_query_approvals_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.embedding_usage
    ADD CONSTRAINT embedding_usage_configuration_id_fkey FOREIGN KEY (configuration_id) REFERENCES public.embedding_configurations(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.embedding_usage
    ADD CONSTRAINT embedding_usage_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.knowledge_embedding_jobs(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.embedding_usage
    ADD CONSTRAINT embedding_usage_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.embedding_usage
    ADD CONSTRAINT embedding_usage_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.embedding_workspace_policies
    ADD CONSTRAINT embedding_workspace_policies_configuration_id_fkey FOREIGN KEY (configuration_id) REFERENCES public.embedding_configurations(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.embedding_workspace_policies
    ADD CONSTRAINT embedding_workspace_policies_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.facilitator_suggestions
    ADD CONSTRAINT facilitator_suggestions_recipient_id_fkey FOREIGN KEY (recipient_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.facilitator_suggestions
    ADD CONSTRAINT facilitator_suggestions_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.auth_sessions(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.facilitator_suggestions
    ADD CONSTRAINT facilitator_suggestions_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.facilitator_suggestions
    ADD CONSTRAINT facilitator_suggestions_workspace_id_meeting_id_fkey FOREIGN KEY (workspace_id, meeting_id) REFERENCES public.meetings(workspace_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.facilitator_suggestions
    ADD CONSTRAINT facilitator_suggestions_workspace_id_meeting_id_occurrence_fkey FOREIGN KEY (workspace_id, meeting_id, occurrence_id) REFERENCES public.meeting_occurrences(workspace_id, meeting_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.file_comments
    ADD CONSTRAINT file_comments_author_fk FOREIGN KEY (workspace_id, author_membership_id) REFERENCES public.workspace_members(workspace_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.file_comments
    ADD CONSTRAINT file_comments_file_fk FOREIGN KEY (workspace_id, file_id) REFERENCES public.workspace_files(workspace_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.guest_identities
    ADD CONSTRAINT guest_identities_admitter_fk FOREIGN KEY (workspace_id, admitted_by_membership_id) REFERENCES public.workspace_members(workspace_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.guest_identities
    ADD CONSTRAINT guest_identities_invitation_fk FOREIGN KEY (workspace_id, meeting_id, invitation_id) REFERENCES public.guest_invitations(workspace_id, meeting_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.guest_identities
    ADD CONSTRAINT guest_identities_meeting_fk FOREIGN KEY (workspace_id, meeting_id) REFERENCES public.meetings(workspace_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.guest_identities
    ADD CONSTRAINT guest_identities_occurrence_fk FOREIGN KEY (workspace_id, meeting_id, occurrence_id) REFERENCES public.meeting_occurrences(workspace_id, meeting_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.guest_identities
    ADD CONSTRAINT guest_identities_workspace_fk FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.guest_invitations
    ADD CONSTRAINT guest_invitations_issuer_fk FOREIGN KEY (workspace_id, issued_by_membership_id) REFERENCES public.workspace_members(workspace_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.guest_invitations
    ADD CONSTRAINT guest_invitations_meeting_fk FOREIGN KEY (workspace_id, meeting_id) REFERENCES public.meetings(workspace_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.guest_invitations
    ADD CONSTRAINT guest_invitations_workspace_fk FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.guest_sessions
    ADD CONSTRAINT guest_sessions_guest_fk FOREIGN KEY (guest_id) REFERENCES public.guest_identities(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.integration_authorization_attempts
    ADD CONSTRAINT integration_authorization_attempts_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.integration_authorization_attempts
    ADD CONSTRAINT integration_authorization_attempts_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.auth_sessions(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.integration_authorization_attempts
    ADD CONSTRAINT integration_authorization_attempts_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.integration_connections
    ADD CONSTRAINT integration_connections_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.integration_connections
    ADD CONSTRAINT integration_connections_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.knowledge_chunks
    ADD CONSTRAINT knowledge_chunks_run_fk FOREIGN KEY (run_id) REFERENCES public.knowledge_ingestion_runs(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.knowledge_deletion_operations
    ADD CONSTRAINT knowledge_deletion_operations_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.knowledge_documents(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.knowledge_deletion_operations
    ADD CONSTRAINT knowledge_deletion_operations_memory_id_fkey FOREIGN KEY (memory_id) REFERENCES public.agent_memories(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.knowledge_deletion_operations
    ADD CONSTRAINT knowledge_deletion_operations_requester_fk FOREIGN KEY (workspace_id, requested_by_membership_id) REFERENCES public.workspace_members(workspace_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.knowledge_deletion_operations
    ADD CONSTRAINT knowledge_deletion_operations_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.knowledge_documents
    ADD CONSTRAINT knowledge_documents_active_fk FOREIGN KEY (id, active_version_id) REFERENCES public.knowledge_document_versions(document_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.knowledge_documents
    ADD CONSTRAINT knowledge_documents_scope_fk FOREIGN KEY (scope_id) REFERENCES public.knowledge_scopes(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.knowledge_embedding_jobs
    ADD CONSTRAINT knowledge_embedding_jobs_configuration_id_fkey FOREIGN KEY (configuration_id) REFERENCES public.embedding_configurations(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.knowledge_embedding_jobs
    ADD CONSTRAINT knowledge_embedding_jobs_run_id_fkey FOREIGN KEY (run_id) REFERENCES public.knowledge_ingestion_runs(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.knowledge_embeddings
    ADD CONSTRAINT knowledge_embeddings_chunk_fk FOREIGN KEY (run_id, chunk_index) REFERENCES public.knowledge_chunks(run_id, index) ON DELETE CASCADE;

ALTER TABLE ONLY public.knowledge_embeddings
    ADD CONSTRAINT knowledge_embeddings_configuration_id_fkey FOREIGN KEY (configuration_id) REFERENCES public.embedding_configurations(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.knowledge_embeddings
    ADD CONSTRAINT knowledge_embeddings_usage_id_fkey FOREIGN KEY (usage_id) REFERENCES public.embedding_usage(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.knowledge_governance_policies
    ADD CONSTRAINT knowledge_governance_policies_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.knowledge_access_grants
    ADD CONSTRAINT knowledge_grants_member_fk FOREIGN KEY (workspace_id, membership_id) REFERENCES public.workspace_members(workspace_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.knowledge_access_grants
    ADD CONSTRAINT knowledge_grants_scope_fk FOREIGN KEY (workspace_id, scope_id) REFERENCES public.knowledge_scopes(workspace_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.knowledge_publications
    ADD CONSTRAINT knowledge_publication_creator_fk FOREIGN KEY (workspace_id, creator_membership_id) REFERENCES public.workspace_members(workspace_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.knowledge_publications
    ADD CONSTRAINT knowledge_publication_derivative_version_fk FOREIGN KEY (derivative_document_id, derivative_version_id) REFERENCES public.knowledge_document_versions(document_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.knowledge_publications
    ADD CONSTRAINT knowledge_publication_destination_fk FOREIGN KEY (workspace_id, destination_scope_id) REFERENCES public.knowledge_scopes(workspace_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.knowledge_publications
    ADD CONSTRAINT knowledge_publication_head_run_fk FOREIGN KEY (source_head_version_id, source_head_run_id) REFERENCES public.knowledge_ingestion_runs(version_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.knowledge_publications
    ADD CONSTRAINT knowledge_publication_head_version_fk FOREIGN KEY (source_document_id, source_head_version_id) REFERENCES public.knowledge_document_versions(document_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.knowledge_publications
    ADD CONSTRAINT knowledge_publication_reviewer_fk FOREIGN KEY (workspace_id, reviewer_membership_id) REFERENCES public.workspace_members(workspace_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.knowledge_publications
    ADD CONSTRAINT knowledge_publication_source_run_fk FOREIGN KEY (source_version_id, source_run_id) REFERENCES public.knowledge_ingestion_runs(version_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.knowledge_publications
    ADD CONSTRAINT knowledge_publication_source_version_fk FOREIGN KEY (source_document_id, source_version_id) REFERENCES public.knowledge_document_versions(document_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.knowledge_publications
    ADD CONSTRAINT knowledge_publications_derivative_document_id_fkey FOREIGN KEY (derivative_document_id) REFERENCES public.knowledge_documents(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.knowledge_publications
    ADD CONSTRAINT knowledge_publications_source_document_id_fkey FOREIGN KEY (source_document_id) REFERENCES public.knowledge_documents(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.knowledge_publications
    ADD CONSTRAINT knowledge_publications_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.knowledge_ingestion_runs
    ADD CONSTRAINT knowledge_runs_version_fk FOREIGN KEY (version_id) REFERENCES public.knowledge_document_versions(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.knowledge_scopes
    ADD CONSTRAINT knowledge_scopes_meeting_fk FOREIGN KEY (workspace_id, meeting_id) REFERENCES public.meetings(workspace_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.knowledge_scopes
    ADD CONSTRAINT knowledge_scopes_owner_fk FOREIGN KEY (workspace_id, owner_membership_id) REFERENCES public.workspace_members(workspace_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.knowledge_scopes
    ADD CONSTRAINT knowledge_scopes_workspace_fk FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.knowledge_document_versions
    ADD CONSTRAINT knowledge_versions_document_fk FOREIGN KEY (document_id) REFERENCES public.knowledge_documents(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.knowledge_document_versions
    ADD CONSTRAINT knowledge_versions_published_fk FOREIGN KEY (id, published_run_id) REFERENCES public.knowledge_ingestion_runs(version_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.knowledge_document_versions
    ADD CONSTRAINT knowledge_versions_uploader_fk FOREIGN KEY (uploader_user_id) REFERENCES public.users(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.meeting_access_links
    ADD CONSTRAINT meeting_access_links_issuer_fk FOREIGN KEY (workspace_id, issuer_id) REFERENCES public.workspace_members(workspace_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.meeting_access_links
    ADD CONSTRAINT meeting_access_links_meeting_fk FOREIGN KEY (workspace_id, meeting_id) REFERENCES public.meetings(workspace_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.meeting_agendas
    ADD CONSTRAINT meeting_agendas_meeting_fk FOREIGN KEY (workspace_id, meeting_id) REFERENCES public.meetings(workspace_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.meeting_agendas
    ADD CONSTRAINT meeting_agendas_occurrence_fk FOREIGN KEY (workspace_id, meeting_id, occurrence_id) REFERENCES public.meeting_occurrences(workspace_id, meeting_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.meeting_agent_instances
    ADD CONSTRAINT meeting_agent_instances_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.meeting_agent_instances
    ADD CONSTRAINT meeting_agent_instances_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.meeting_agent_instances
    ADD CONSTRAINT meeting_agent_instances_workspace_id_meeting_id_fkey FOREIGN KEY (workspace_id, meeting_id) REFERENCES public.meetings(workspace_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.meeting_agent_instances
    ADD CONSTRAINT meeting_agent_instances_workspace_id_meeting_id_occurrence_fkey FOREIGN KEY (workspace_id, meeting_id, occurrence_id) REFERENCES public.meeting_occurrences(workspace_id, meeting_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.meeting_ai_interactions
    ADD CONSTRAINT meeting_ai_interactions_agent_instance_id_fkey FOREIGN KEY (agent_instance_id) REFERENCES public.meeting_agent_instances(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.meeting_ai_interactions
    ADD CONSTRAINT meeting_ai_interactions_requester_id_fkey FOREIGN KEY (requester_id) REFERENCES public.users(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.meeting_ai_interactions
    ADD CONSTRAINT meeting_ai_interactions_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.meeting_media_sessions(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.meeting_ai_sessions
    ADD CONSTRAINT meeting_ai_sessions_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.meeting_media_sessions(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.meeting_audio_tracks
    ADD CONSTRAINT meeting_audio_tracks_guest_id_fkey FOREIGN KEY (guest_id) REFERENCES public.guest_identities(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.meeting_audio_tracks
    ADD CONSTRAINT meeting_audio_tracks_session_fk FOREIGN KEY (workspace_id, meeting_id, session_id) REFERENCES public.meeting_media_sessions(workspace_id, meeting_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.meeting_audio_tracks
    ADD CONSTRAINT meeting_audio_tracks_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.meeting_caption_finals
    ADD CONSTRAINT meeting_caption_finals_stream_id_fkey FOREIGN KEY (stream_id) REFERENCES public.meeting_transcription_streams(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.meeting_caption_partials
    ADD CONSTRAINT meeting_caption_partials_stream_id_fkey FOREIGN KEY (stream_id) REFERENCES public.meeting_transcription_streams(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.meeting_chat_messages
    ADD CONSTRAINT meeting_chat_session_fk FOREIGN KEY (workspace_id, meeting_id, session_id) REFERENCES public.meeting_media_sessions(workspace_id, meeting_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.meeting_connections
    ADD CONSTRAINT meeting_connections_session_fk FOREIGN KEY (workspace_id, meeting_id, session_id) REFERENCES public.meeting_media_sessions(workspace_id, meeting_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.meeting_decisions
    ADD CONSTRAINT meeting_decisions_agenda_fk FOREIGN KEY (agenda_item_id) REFERENCES public.agenda_items(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.meeting_decisions
    ADD CONSTRAINT meeting_decisions_creator_fk FOREIGN KEY (workspace_id, creator_membership_id) REFERENCES public.workspace_members(workspace_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.meeting_decisions
    ADD CONSTRAINT meeting_decisions_finalizer_fk FOREIGN KEY (workspace_id, finalized_by_id) REFERENCES public.workspace_members(workspace_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.meeting_decisions
    ADD CONSTRAINT meeting_decisions_meeting_fk FOREIGN KEY (workspace_id, meeting_id) REFERENCES public.meetings(workspace_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.meeting_decisions
    ADD CONSTRAINT meeting_decisions_occurrence_fk FOREIGN KEY (workspace_id, meeting_id, occurrence_id) REFERENCES public.meeting_occurrences(workspace_id, meeting_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.meeting_decisions
    ADD CONSTRAINT meeting_decisions_owner_fk FOREIGN KEY (workspace_id, owner_membership_id) REFERENCES public.workspace_members(workspace_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.meeting_hands
    ADD CONSTRAINT meeting_hands_session_fk FOREIGN KEY (workspace_id, meeting_id, session_id) REFERENCES public.meeting_media_sessions(workspace_id, meeting_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.meeting_knowledge_indexing
    ADD CONSTRAINT meeting_indexing_scope_fk FOREIGN KEY (workspace_id, scope_id) REFERENCES public.knowledge_scopes(workspace_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.meeting_knowledge_indexing
    ADD CONSTRAINT meeting_knowledge_indexing_session_fk FOREIGN KEY (workspace_id, meeting_id, session_id) REFERENCES public.meeting_media_sessions(workspace_id, meeting_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.meeting_lifecycle_events
    ADD CONSTRAINT meeting_lifecycle_events_meeting_fk FOREIGN KEY (workspace_id, meeting_id) REFERENCES public.meetings(workspace_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.meeting_lifecycle_events
    ADD CONSTRAINT meeting_lifecycle_events_occurrence_fk FOREIGN KEY (workspace_id, meeting_id, occurrence_id) REFERENCES public.meeting_occurrences(workspace_id, meeting_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.meeting_lifecycle_events
    ADD CONSTRAINT meeting_lifecycle_events_session_fk FOREIGN KEY (workspace_id, meeting_id, session_id) REFERENCES public.meeting_media_sessions(workspace_id, meeting_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.meeting_media_cleanup
    ADD CONSTRAINT meeting_media_cleanup_session_fk FOREIGN KEY (workspace_id, meeting_id, session_id) REFERENCES public.meeting_media_sessions(workspace_id, meeting_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.meeting_media_sessions
    ADD CONSTRAINT meeting_media_sessions_meeting_fk FOREIGN KEY (workspace_id, meeting_id) REFERENCES public.meetings(workspace_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.meeting_media_sessions
    ADD CONSTRAINT meeting_media_sessions_occurrence_fk FOREIGN KEY (workspace_id, meeting_id, occurrence_id) REFERENCES public.meeting_occurrences(workspace_id, meeting_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.meeting_occurrences
    ADD CONSTRAINT meeting_occurrences_meeting_fk FOREIGN KEY (workspace_id, meeting_id) REFERENCES public.meetings(workspace_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.meeting_occurrences
    ADD CONSTRAINT meeting_occurrences_schedule_fk FOREIGN KEY (workspace_id, meeting_id, schedule_id) REFERENCES public.meeting_schedules(workspace_id, meeting_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.meeting_participants
    ADD CONSTRAINT meeting_participants_guest_fk FOREIGN KEY (workspace_id, meeting_id, guest_identity_id) REFERENCES public.guest_identities(workspace_id, meeting_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.meeting_participants
    ADD CONSTRAINT meeting_participants_meeting_fk FOREIGN KEY (workspace_id, meeting_id) REFERENCES public.meetings(workspace_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.meeting_participants
    ADD CONSTRAINT meeting_participants_membership_fk FOREIGN KEY (workspace_id, workspace_member_id) REFERENCES public.workspace_members(workspace_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.meeting_polls
    ADD CONSTRAINT meeting_polls_creator_fk FOREIGN KEY (workspace_id, creator_membership_id) REFERENCES public.workspace_members(workspace_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.meeting_polls
    ADD CONSTRAINT meeting_polls_meeting_fk FOREIGN KEY (workspace_id, meeting_id) REFERENCES public.meetings(workspace_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.meeting_polls
    ADD CONSTRAINT meeting_polls_occurrence_fk FOREIGN KEY (workspace_id, meeting_id, occurrence_id) REFERENCES public.meeting_occurrences(workspace_id, meeting_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.meeting_processing_consents
    ADD CONSTRAINT meeting_processing_consents_guest_id_fkey FOREIGN KEY (guest_id) REFERENCES public.guest_identities(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.meeting_processing_consents
    ADD CONSTRAINT meeting_processing_consents_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.meeting_media_sessions(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.meeting_processing_consents
    ADD CONSTRAINT meeting_processing_consents_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.meeting_schedules
    ADD CONSTRAINT meeting_schedules_meeting_fk FOREIGN KEY (workspace_id, meeting_id) REFERENCES public.meetings(workspace_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.meeting_transcript_events
    ADD CONSTRAINT meeting_transcript_events_stream_id_fkey FOREIGN KEY (stream_id) REFERENCES public.meeting_transcription_streams(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.meeting_transcript_events
    ADD CONSTRAINT meeting_transcript_events_track_id_fkey FOREIGN KEY (track_id) REFERENCES public.meeting_audio_tracks(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.meeting_transcription_streams
    ADD CONSTRAINT meeting_transcription_streams_consent_sequence_fkey FOREIGN KEY (consent_sequence) REFERENCES public.meeting_processing_consents(sequence) ON DELETE RESTRICT;

ALTER TABLE ONLY public.meeting_transcription_streams
    ADD CONSTRAINT meeting_transcription_streams_track_id_fkey FOREIGN KEY (track_id) REFERENCES public.meeting_audio_tracks(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.meetings
    ADD CONSTRAINT meetings_creator_membership_fk FOREIGN KEY (workspace_id, created_by_membership_id) REFERENCES public.workspace_members(workspace_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.meetings
    ADD CONSTRAINT meetings_workspace_fk FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.poll_ballots
    ADD CONSTRAINT poll_ballots_poll_fk FOREIGN KEY (workspace_id, poll_id) REFERENCES public.meeting_polls(workspace_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.poll_ballots
    ADD CONSTRAINT poll_ballots_user_fk FOREIGN KEY (voter_user_id) REFERENCES public.users(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.poll_ballots
    ADD CONSTRAINT poll_ballots_voter_fk FOREIGN KEY (workspace_id, voter_membership_id) REFERENCES public.workspace_members(workspace_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.poll_options
    ADD CONSTRAINT poll_options_poll_fk FOREIGN KEY (poll_id) REFERENCES public.meeting_polls(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.poll_selections
    ADD CONSTRAINT poll_selections_ballot_fk FOREIGN KEY (poll_id, ballot_id) REFERENCES public.poll_ballots(poll_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.poll_selections
    ADD CONSTRAINT poll_selections_option_fk FOREIGN KEY (poll_id, option_id) REFERENCES public.poll_options(poll_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.privacy_challenges
    ADD CONSTRAINT privacy_challenges_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.auth_sessions(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.privacy_challenges
    ADD CONSTRAINT privacy_challenges_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.private_assistant_conversations
    ADD CONSTRAINT private_assistant_conversatio_workspace_id_meeting_id_occu_fkey FOREIGN KEY (workspace_id, meeting_id, occurrence_id) REFERENCES public.meeting_occurrences(workspace_id, meeting_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.private_assistant_conversations
    ADD CONSTRAINT private_assistant_conversations_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.private_assistant_conversations
    ADD CONSTRAINT private_assistant_conversations_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.auth_sessions(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.private_assistant_conversations
    ADD CONSTRAINT private_assistant_conversations_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.private_assistant_conversations
    ADD CONSTRAINT private_assistant_conversations_workspace_id_meeting_id_fkey FOREIGN KEY (workspace_id, meeting_id) REFERENCES public.meetings(workspace_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.private_assistant_messages
    ADD CONSTRAINT private_assistant_messages_agent_instance_id_fkey FOREIGN KEY (agent_instance_id) REFERENCES public.meeting_agent_instances(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.private_assistant_messages
    ADD CONSTRAINT private_assistant_messages_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.private_assistant_conversations(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.private_assistant_messages
    ADD CONSTRAINT private_assistant_messages_delegation_id_fkey FOREIGN KEY (delegation_id) REFERENCES public.agent_delegations(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.private_assistant_messages
    ADD CONSTRAINT private_assistant_messages_execution_id_fkey FOREIGN KEY (execution_id) REFERENCES public.agent_executions(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.transcript_segment_revisions
    ADD CONSTRAINT transcript_segment_revisions_document_id_version_id_fkey FOREIGN KEY (document_id, version_id) REFERENCES public.knowledge_document_versions(document_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.transcript_segment_revisions
    ADD CONSTRAINT transcript_segment_revisions_segment_id_document_id_fkey FOREIGN KEY (segment_id, document_id) REFERENCES public.transcript_segments(id, document_id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.transcript_segments
    ADD CONSTRAINT transcript_segments_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.knowledge_documents(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.transcript_segments
    ADD CONSTRAINT transcript_segments_session_fk FOREIGN KEY (workspace_id, meeting_id, session_id) REFERENCES public.meeting_media_sessions(workspace_id, meeting_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.transcript_segments
    ADD CONSTRAINT transcript_segments_speaker_fk FOREIGN KEY (workspace_id, speaker_membership_id) REFERENCES public.workspace_members(workspace_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.transcription_reservations
    ADD CONSTRAINT transcription_reservations_deployment_id_fkey FOREIGN KEY (deployment_id) REFERENCES public.transcription_deployments(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.transcription_reservations
    ADD CONSTRAINT transcription_reservations_stream_id_fkey FOREIGN KEY (stream_id) REFERENCES public.meeting_transcription_streams(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.user_notifications
    ADD CONSTRAINT user_notifications_activity_id_fkey FOREIGN KEY (activity_id) REFERENCES public.collaboration_activities(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.user_notifications
    ADD CONSTRAINT user_notifications_recipient_user_id_fkey FOREIGN KEY (recipient_user_id) REFERENCES public.users(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.workspace_files
    ADD CONSTRAINT workspace_files_meeting_fk FOREIGN KEY (workspace_id, meeting_id) REFERENCES public.meetings(workspace_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.workspace_files
    ADD CONSTRAINT workspace_files_occurrence_fk FOREIGN KEY (workspace_id, meeting_id, occurrence_id) REFERENCES public.meeting_occurrences(workspace_id, meeting_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.workspace_files
    ADD CONSTRAINT workspace_files_uploader_fk FOREIGN KEY (workspace_id, uploader_membership_id) REFERENCES public.workspace_members(workspace_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.workspace_files
    ADD CONSTRAINT workspace_files_workspace_fk FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.workspace_invitations
    ADD CONSTRAINT workspace_invitations_issuer_fk FOREIGN KEY (workspace_id, invited_by_membership_id) REFERENCES public.workspace_members(workspace_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.workspace_invitations
    ADD CONSTRAINT workspace_invitations_recipient_fk FOREIGN KEY (accepted_by_user_id) REFERENCES public.users(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.workspace_invitations
    ADD CONSTRAINT workspace_invitations_revoker_fk FOREIGN KEY (workspace_id, revoked_by_membership_id) REFERENCES public.workspace_members(workspace_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.workspace_invitations
    ADD CONSTRAINT workspace_invitations_workspace_fk FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.workspace_members
    ADD CONSTRAINT workspace_members_user_fk FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.workspace_members
    ADD CONSTRAINT workspace_members_workspace_fk FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.workspace_tasks
    ADD CONSTRAINT workspace_tasks_agenda_fk FOREIGN KEY (agenda_item_id) REFERENCES public.agenda_items(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.workspace_tasks
    ADD CONSTRAINT workspace_tasks_assignee_fk FOREIGN KEY (workspace_id, assignee_membership_id) REFERENCES public.workspace_members(workspace_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.workspace_tasks
    ADD CONSTRAINT workspace_tasks_creator_fk FOREIGN KEY (workspace_id, creator_membership_id) REFERENCES public.workspace_members(workspace_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.workspace_tasks
    ADD CONSTRAINT workspace_tasks_decision_fk FOREIGN KEY (decision_id) REFERENCES public.meeting_decisions(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.workspace_tasks
    ADD CONSTRAINT workspace_tasks_meeting_fk FOREIGN KEY (workspace_id, meeting_id) REFERENCES public.meetings(workspace_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.workspace_tasks
    ADD CONSTRAINT workspace_tasks_occurrence_fk FOREIGN KEY (workspace_id, meeting_id, occurrence_id) REFERENCES public.meeting_occurrences(workspace_id, meeting_id, id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.workspace_tasks
    ADD CONSTRAINT workspace_tasks_workspace_fk FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE RESTRICT;

COMMIT;

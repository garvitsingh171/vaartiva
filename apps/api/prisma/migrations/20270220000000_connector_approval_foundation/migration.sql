BEGIN;
CREATE TABLE integration_connections (
 id uuid PRIMARY KEY, workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
 owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 connector_id text NOT NULL, connector_version text NOT NULL,
 provider_account text NOT NULL, scopes text[] NOT NULL, status text NOT NULL CHECK(status IN ('CONNECTED','REAUTHORIZATION_REQUIRED','REVOKED')),
 authorization_revision integer NOT NULL DEFAULT 1 CHECK(authorization_revision>0), credential jsonb,
 created_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(workspace_id,owner_id,id), CHECK(status <> 'REVOKED' OR credential IS NULL)
);
CREATE INDEX integration_connections_workspace_id_owner_id_status_idx ON integration_connections(workspace_id,owner_id,status);
CREATE TABLE integration_authorization_attempts (
 id uuid PRIMARY KEY, workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
 owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,session_id uuid NOT NULL REFERENCES auth_sessions(id) ON DELETE CASCADE,
 state_hash text NOT NULL UNIQUE, challenge text NOT NULL, sealed jsonb NOT NULL,
 expires_at timestamptz(6) NOT NULL, consumed_at timestamptz(6)
);
CREATE INDEX integration_authorization_attempts_expires_at_idx ON integration_authorization_attempts(expires_at);
CREATE TABLE connector_action_proposals (
 id uuid PRIMARY KEY, workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
 owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE, connection_id uuid NOT NULL,
 request_id uuid NOT NULL,envelope jsonb NOT NULL,digest text NOT NULL CHECK(digest ~ '^sha256:v1:[a-f0-9]{64}$'),
 status text NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','APPROVED','REJECTED','EXPIRED','INVALIDATED')),
 expires_at timestamptz(6) NOT NULL,decided_at timestamptz(6),
 CONSTRAINT connector_proposals_connection_fk FOREIGN KEY(workspace_id,owner_id,connection_id) REFERENCES integration_connections(workspace_id,owner_id,id) ON DELETE CASCADE,
 UNIQUE(workspace_id,owner_id,request_id)
);
CREATE INDEX connector_proposals_pending_idx ON connector_action_proposals(workspace_id,owner_id,status,expires_at);
CREATE FUNCTION vaartiva_connector_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF TG_TABLE_NAME='connector_action_proposals' THEN
  IF (to_jsonb(NEW)-ARRAY['status','decided_at']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['status','decided_at'])
   OR OLD.status <> 'PENDING' OR NEW.status='PENDING' OR NEW.decided_at IS NULL THEN
   RAISE EXCEPTION 'immutable proposal' USING ERRCODE='23514';
  END IF;
 ELSE
  IF (to_jsonb(NEW)-ARRAY['status','authorization_revision','credential']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['status','authorization_revision','credential'])
   OR OLD.status='REVOKED' OR NEW.authorization_revision <> OLD.authorization_revision+1 THEN
   RAISE EXCEPTION 'invalid connection transition' USING ERRCODE='23514';
  END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER connector_proposal_guard BEFORE UPDATE ON connector_action_proposals FOR EACH ROW EXECUTE FUNCTION vaartiva_connector_guard();
CREATE TRIGGER connector_connection_guard BEFORE UPDATE ON integration_connections FOR EACH ROW EXECUTE FUNCTION vaartiva_connector_guard();
ALTER TABLE integration_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE integration_authorization_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE connector_action_proposals ENABLE ROW LEVEL SECURITY;
CREATE POLICY connector_owner ON integration_connections TO vaartiva_app
 USING(owner_id=vaartiva_registered_user_id() AND workspace_id=vaartiva_workspace_scope() AND vaartiva_active_membership(workspace_id) IS NOT NULL)
 WITH CHECK(owner_id=vaartiva_registered_user_id() AND workspace_id=vaartiva_workspace_scope() AND vaartiva_active_membership(workspace_id) IS NOT NULL);
CREATE POLICY connector_owner ON integration_authorization_attempts TO vaartiva_app
 USING(owner_id=vaartiva_registered_user_id() AND session_id=vaartiva_uuid_setting('vaartiva.session_id') AND workspace_id=vaartiva_workspace_scope() AND vaartiva_active_membership(workspace_id) IS NOT NULL)
 WITH CHECK(owner_id=vaartiva_registered_user_id() AND workspace_id=vaartiva_workspace_scope() AND vaartiva_active_membership(workspace_id) IS NOT NULL);
CREATE POLICY connector_owner ON connector_action_proposals TO vaartiva_app
 USING(owner_id=vaartiva_registered_user_id() AND workspace_id=vaartiva_workspace_scope() AND vaartiva_active_membership(workspace_id) IS NOT NULL)
 WITH CHECK(owner_id=vaartiva_registered_user_id() AND workspace_id=vaartiva_workspace_scope() AND vaartiva_active_membership(workspace_id) IS NOT NULL);
GRANT SELECT,INSERT ON integration_connections,integration_authorization_attempts,connector_action_proposals TO vaartiva_app;
GRANT UPDATE(status,authorization_revision,credential) ON integration_connections TO vaartiva_app;
GRANT UPDATE(consumed_at) ON integration_authorization_attempts TO vaartiva_app;
GRANT UPDATE(status,decided_at) ON connector_action_proposals TO vaartiva_app;
-- Account closure immediately destroys connector secret material; no worker recovery can restore it.
CREATE FUNCTION vaartiva_connector_account_closed() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.lifecycle_state <> 'ACTIVE' AND OLD.lifecycle_state='ACTIVE' THEN
  UPDATE integration_connections SET status='REVOKED',authorization_revision=authorization_revision+1,credential=NULL WHERE owner_id=NEW.id AND status <> 'REVOKED';
  UPDATE connector_action_proposals SET status='INVALIDATED',decided_at=clock_timestamp() WHERE owner_id=NEW.id AND status='PENDING';
  DELETE FROM integration_authorization_attempts WHERE owner_id=NEW.id;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION vaartiva_connector_account_closed() FROM PUBLIC;
CREATE TRIGGER connector_account_closed AFTER UPDATE OF lifecycle_state ON users FOR EACH ROW EXECUTE FUNCTION vaartiva_connector_account_closed();
-- Permanent loss of membership closes private connector access and destroys secrets.
CREATE FUNCTION vaartiva_connector_membership_removed() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.removed_at IS NOT NULL AND OLD.removed_at IS NULL THEN
  UPDATE integration_connections SET status='REVOKED',authorization_revision=authorization_revision+1,credential=NULL
   WHERE owner_id=NEW.user_id AND workspace_id=NEW.workspace_id AND status <> 'REVOKED';
  UPDATE connector_action_proposals SET status='INVALIDATED',decided_at=clock_timestamp()
   WHERE owner_id=NEW.user_id AND workspace_id=NEW.workspace_id AND status='PENDING';
  DELETE FROM integration_authorization_attempts WHERE owner_id=NEW.user_id AND workspace_id=NEW.workspace_id;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION vaartiva_connector_membership_removed() FROM PUBLIC;
CREATE TRIGGER connector_membership_removed AFTER UPDATE OF removed_at ON workspace_members FOR EACH ROW EXECUTE FUNCTION vaartiva_connector_membership_removed();
-- Reuse existing authorization predicates in one statement snapshot for final approval.
CREATE FUNCTION vaartiva_connector_execution_current(eid uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.agent_executions e
 WHERE e.id=eid AND e.workspace_id=public.vaartiva_workspace_scope()
 AND e.requester_id=public.vaartiva_registered_user_id()
 AND e.status='COMPLETED' AND e.audience='private' AND e.delegation_id IS NULL
 AND public.vaartiva_active_membership(e.workspace_id) IS NOT NULL
 AND public.vaartiva_agent_authority_current(e.agent_instance_id,e.delegation_id)
 AND (e.meeting_id IS NULL OR public.vaartiva_meeting_agent_access(e.workspace_id,e.meeting_id,e.occurrence_id))
 AND NOT EXISTS(SELECT 1 FROM public.private_assistant_messages m WHERE m.execution_id=e.id
   AND m.keyword_session_id IS NOT NULL AND NOT public.vaartiva_keyword_authorized(m.keyword_session_id,m.keyword_track_id,m.keyword_consent_sequence))
 AND NOT EXISTS(SELECT 1 FROM public.private_assistant_messages m JOIN public.private_assistant_conversations c ON c.id=m.conversation_id
   WHERE m.execution_id=e.id AND c.deleted_at IS NOT NULL)
 AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(e.sources) source WHERE
  NOT EXISTS(SELECT 1 FROM public.knowledge_documents d JOIN public.knowledge_document_versions v ON v.id=d.active_version_id
   WHERE d.id=(source->'evidence'->>'documentId')::uuid
    AND v.id=(source->'evidence'->'citation'->>'versionId')::uuid
    AND v.published_run_id=(source->'evidence'->'citation'->>'runId')::uuid
    AND d.deleted_at IS NULL AND v.status='READY' AND v.scan_status='CLEAN' AND v.cleaned_at IS NULL
    AND public.vaartiva_transcript_provenance(v.id) IS NULL AND public.vaartiva_knowledge_document_access(d.id,'read'))))
$$;
REVOKE ALL ON FUNCTION vaartiva_connector_execution_current(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_connector_execution_current(uuid) TO vaartiva_app;
COMMIT;

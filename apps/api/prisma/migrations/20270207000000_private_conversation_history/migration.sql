BEGIN;
-- Conversation history belongs to its owner, not to the session that created it.
-- Existing execution receipts remain session-bound, so logout still fences work.
ALTER TABLE private_assistant_conversations ALTER COLUMN session_id DROP NOT NULL;
ALTER TABLE private_assistant_conversations DROP CONSTRAINT private_assistant_conversations_session_id_fkey;
ALTER TABLE private_assistant_conversations ADD CONSTRAINT private_assistant_conversations_session_id_fkey FOREIGN KEY(session_id) REFERENCES auth_sessions(id) ON DELETE SET NULL;
ALTER TABLE facilitator_suggestions ALTER COLUMN session_id DROP NOT NULL;
ALTER TABLE facilitator_suggestions DROP CONSTRAINT facilitator_suggestions_session_id_fkey;
ALTER TABLE facilitator_suggestions ADD CONSTRAINT facilitator_suggestions_session_id_fkey FOREIGN KEY(session_id) REFERENCES auth_sessions(id) ON DELETE SET NULL;
CREATE FUNCTION vaartiva_private_assistant_access(w uuid,u uuid,m uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT public.vaartiva_registered_user_id()=u AND public.vaartiva_active_membership(w) IS NOT NULL
 AND EXISTS(SELECT 1 FROM public.meetings WHERE id=m AND workspace_id=w AND status<>'CANCELLED' AND public.vaartiva_meeting_role(m) IS NOT NULL)
$$;
DROP POLICY private_conversation_owner ON private_assistant_conversations;
CREATE POLICY private_conversation_owner ON private_assistant_conversations TO vaartiva_app
 USING(vaartiva_private_assistant_access(workspace_id,owner_id,meeting_id)) WITH CHECK(vaartiva_private_assistant_access(workspace_id,owner_id,meeting_id));
DROP POLICY facilitator_recipient ON facilitator_suggestions;
CREATE POLICY facilitator_recipient ON facilitator_suggestions TO vaartiva_app
 USING(vaartiva_private_assistant_access(workspace_id,recipient_id,meeting_id)) WITH CHECK(vaartiva_private_assistant_access(workspace_id,recipient_id,meeting_id));
ALTER TABLE private_assistant_messages ADD COLUMN response jsonb, ADD COLUMN source_snapshot jsonb, ADD COLUMN agent_id text, ADD COLUMN completed_at timestamptz;
ALTER TABLE private_assistant_messages ADD CHECK((response IS NULL AND source_snapshot IS NULL AND completed_at IS NULL) OR
 (response IS NOT NULL AND source_snapshot IS NOT NULL AND completed_at IS NOT NULL AND octet_length(response::text)<=32000 AND jsonb_typeof(source_snapshot)='array' AND jsonb_array_length(source_snapshot) BETWEEN 1 AND 4 AND agent_id IN ('knowledge-specialist','decision-analyst')));
REVOKE INSERT ON private_assistant_messages FROM vaartiva_app;
GRANT INSERT(conversation_id,id,request_digest,question,execution_id,created_at,keyword_session_id,keyword_track_id,keyword_consent_sequence) ON private_assistant_messages TO vaartiva_app;
CREATE FUNCTION vaartiva_complete_private_message(eid uuid) RETURNS boolean
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE e public.agent_executions;
BEGIN
 SELECT * INTO e FROM public.agent_executions WHERE id=eid AND status='COMPLETED';
 IF e.id IS NULL OR NOT public.vaartiva_private_assistant_access(e.workspace_id,e.requester_id,e.meeting_id) THEN RETURN false;END IF;
 UPDATE public.private_assistant_messages m SET response=e.output,source_snapshot=e.sources,agent_id=e.agent_id,completed_at=clock_timestamp()
 FROM public.private_assistant_conversations c WHERE m.execution_id=eid AND c.id=m.conversation_id AND c.deleted_at IS NULL
 AND c.owner_id=e.requester_id AND c.workspace_id=e.workspace_id AND c.meeting_id=e.meeting_id AND c.occurrence_id IS NOT DISTINCT FROM e.occurrence_id;
 RETURN FOUND;
END $$;
-- Current source changes invalidate derived answers without deleting the owner's
-- authored questions. Existing execution invalidation fences concurrent writes.
CREATE FUNCTION vaartiva_private_sources_invalidate() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE w uuid;
BEGIN
 IF TG_TABLE_NAME='knowledge_documents' THEN SELECT workspace_id INTO w FROM public.knowledge_scopes WHERE id=OLD.scope_id;
 ELSIF TG_TABLE_NAME='knowledge_document_versions' THEN SELECT s.workspace_id INTO w FROM public.knowledge_documents d JOIN public.knowledge_scopes s ON s.id=d.scope_id WHERE d.id=OLD.document_id;
 ELSE w:=OLD.workspace_id;END IF;
 UPDATE public.private_assistant_messages m SET response=NULL,source_snapshot=NULL,completed_at=NULL
 FROM public.private_assistant_conversations c WHERE c.id=m.conversation_id AND c.workspace_id=w;
 RETURN NULL;
END $$;
CREATE TRIGGER private_document_invalidate AFTER UPDATE OR DELETE ON knowledge_documents FOR EACH ROW EXECUTE FUNCTION vaartiva_private_sources_invalidate();
CREATE TRIGGER private_version_invalidate AFTER UPDATE OR DELETE ON knowledge_document_versions FOR EACH ROW EXECUTE FUNCTION vaartiva_private_sources_invalidate();
CREATE TRIGGER private_scope_invalidate AFTER UPDATE OR DELETE ON knowledge_scopes FOR EACH ROW EXECUTE FUNCTION vaartiva_private_sources_invalidate();
CREATE TRIGGER private_grant_invalidate AFTER UPDATE OR DELETE ON knowledge_access_grants FOR EACH ROW EXECUTE FUNCTION vaartiva_private_sources_invalidate();
CREATE TRIGGER private_membership_invalidate AFTER UPDATE OR DELETE ON workspace_members FOR EACH ROW EXECUTE FUNCTION vaartiva_private_sources_invalidate();
CREATE TRIGGER private_meeting_invalidate AFTER UPDATE OR DELETE ON meetings FOR EACH ROW EXECUTE FUNCTION vaartiva_private_sources_invalidate();
CREATE FUNCTION vaartiva_private_user_closed() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.lifecycle_state<>'ACTIVE' THEN UPDATE public.private_assistant_conversations SET deleted_at=clock_timestamp() WHERE owner_id=OLD.id AND deleted_at IS NULL;END IF;RETURN NULL;
END $$;
CREATE TRIGGER private_user_closed AFTER UPDATE OF lifecycle_state ON users FOR EACH ROW EXECUTE FUNCTION vaartiva_private_user_closed();
CREATE FUNCTION vaartiva_private_keyword_revoked() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.purpose='KEYWORD_ACTIVATION' AND NEW.decision<>'GRANTED' THEN
 UPDATE public.private_assistant_messages m SET response=NULL,source_snapshot=NULL,completed_at=NULL
 FROM public.private_assistant_conversations c WHERE c.id=m.conversation_id AND c.owner_id=NEW.user_id AND m.keyword_session_id=NEW.session_id;
 END IF;RETURN NULL;
END $$;
CREATE TRIGGER private_keyword_revoked AFTER INSERT ON meeting_processing_consents FOR EACH ROW EXECUTE FUNCTION vaartiva_private_keyword_revoked();
REVOKE ALL ON FUNCTION vaartiva_private_assistant_access(uuid,uuid,uuid),vaartiva_complete_private_message(uuid),vaartiva_private_sources_invalidate(),vaartiva_private_user_closed() FROM PUBLIC;
REVOKE ALL ON FUNCTION vaartiva_private_keyword_revoked() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_private_assistant_access(uuid,uuid,uuid),vaartiva_complete_private_message(uuid) TO vaartiva_app;
COMMIT;

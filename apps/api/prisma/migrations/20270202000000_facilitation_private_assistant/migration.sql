BEGIN;
CREATE TABLE private_assistant_conversations (
 id uuid PRIMARY KEY,workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
 owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 session_id uuid NOT NULL REFERENCES auth_sessions(id) ON DELETE CASCADE,
 meeting_id uuid NOT NULL,occurrence_id uuid,deleted_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(workspace_id,meeting_id) REFERENCES meetings(workspace_id,id) ON DELETE CASCADE ON UPDATE NO ACTION,
 FOREIGN KEY(workspace_id,meeting_id,occurrence_id) REFERENCES meeting_occurrences(workspace_id,meeting_id,id) ON DELETE CASCADE ON UPDATE NO ACTION
);
CREATE INDEX private_conversations_owner_idx ON private_assistant_conversations(workspace_id,owner_id,meeting_id,created_at DESC);
CREATE TABLE private_assistant_messages (
 conversation_id uuid NOT NULL REFERENCES private_assistant_conversations(id) ON DELETE CASCADE,
 id uuid NOT NULL,request_digest varchar(64) NOT NULL,question varchar(2000) NOT NULL CHECK(length(question)>0),
 execution_id uuid UNIQUE REFERENCES agent_executions(id) ON DELETE SET NULL,
 created_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(conversation_id,id)
);
CREATE INDEX private_messages_history_idx ON private_assistant_messages(conversation_id,created_at);
CREATE TABLE facilitator_suggestions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
 recipient_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 session_id uuid NOT NULL REFERENCES auth_sessions(id) ON DELETE CASCADE,
 meeting_id uuid NOT NULL,occurrence_id uuid,source_id uuid NOT NULL,
 source_kind text NOT NULL CHECK(source_kind IN ('agenda','decision')),source_revision integer NOT NULL CHECK(source_revision>0),
 source_updated_at timestamptz NOT NULL,category text NOT NULL CHECK(category IN ('agenda_attention','unresolved_decision')),
 priority integer NOT NULL CHECK(priority IN (1,2)),title varchar(200) NOT NULL,recommendation varchar(500) NOT NULL,
 identity text NOT NULL UNIQUE,status text NOT NULL DEFAULT 'AVAILABLE' CHECK(status IN ('AVAILABLE','ACCEPTED','DISMISSED','EXPIRED','INVALIDATED')),
 created_at timestamptz NOT NULL DEFAULT now(),expires_at timestamptz NOT NULL,updated_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(workspace_id,meeting_id) REFERENCES meetings(workspace_id,id) ON DELETE CASCADE ON UPDATE NO ACTION,
 FOREIGN KEY(workspace_id,meeting_id,occurrence_id) REFERENCES meeting_occurrences(workspace_id,meeting_id,id) ON DELETE CASCADE ON UPDATE NO ACTION,
 CHECK(expires_at>created_at)
);
CREATE INDEX facilitator_suggestions_recipient_idx ON facilitator_suggestions(workspace_id,recipient_id,meeting_id,created_at DESC);
ALTER TABLE private_assistant_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE private_assistant_conversations FORCE ROW LEVEL SECURITY;
ALTER TABLE private_assistant_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE private_assistant_messages FORCE ROW LEVEL SECURITY;
ALTER TABLE facilitator_suggestions ENABLE ROW LEVEL SECURITY;
ALTER TABLE facilitator_suggestions FORCE ROW LEVEL SECURITY;
GRANT SELECT,INSERT ON private_assistant_conversations TO vaartiva_app;
GRANT UPDATE(deleted_at,updated_at) ON private_assistant_conversations TO vaartiva_app;
GRANT SELECT,INSERT ON private_assistant_messages TO vaartiva_app;
GRANT SELECT,INSERT ON facilitator_suggestions TO vaartiva_app;
GRANT UPDATE(status,updated_at) ON facilitator_suggestions TO vaartiva_app;
CREATE POLICY private_conversation_owner ON private_assistant_conversations TO vaartiva_app
 USING(vaartiva_agent_access(workspace_id,owner_id,session_id,meeting_id))
 WITH CHECK(vaartiva_agent_access(workspace_id,owner_id,session_id,meeting_id));
CREATE POLICY private_message_read ON private_assistant_messages FOR SELECT TO vaartiva_app
 USING(EXISTS(SELECT 1 FROM private_assistant_conversations c WHERE c.id=conversation_id AND c.deleted_at IS NULL));
CREATE POLICY private_message_insert ON private_assistant_messages FOR INSERT TO vaartiva_app
 WITH CHECK(EXISTS(SELECT 1 FROM private_assistant_conversations c JOIN agent_executions e ON e.id=execution_id
 WHERE c.id=conversation_id AND c.deleted_at IS NULL AND e.requester_id=c.owner_id AND e.workspace_id=c.workspace_id
 AND e.meeting_id=c.meeting_id AND e.occurrence_id IS NOT DISTINCT FROM c.occurrence_id AND e.audience='private'));
CREATE POLICY facilitator_recipient ON facilitator_suggestions TO vaartiva_app
 USING(vaartiva_agent_access(workspace_id,recipient_id,session_id,meeting_id))
 WITH CHECK(vaartiva_agent_access(workspace_id,recipient_id,session_id,meeting_id));
-- Deletion is a durable tombstone. The same creation ID cannot recreate history.
-- Remove execution receipts before messages; late inference cannot commit a result.
CREATE FUNCTION vaartiva_private_conversation_purge() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF TG_OP='DELETE' OR (NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL) THEN
  DELETE FROM public.agent_executions e WHERE e.id IN(SELECT m.execution_id FROM public.private_assistant_messages m WHERE m.conversation_id=OLD.id);
  DELETE FROM public.private_assistant_messages WHERE conversation_id=OLD.id;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD;END IF;
 IF OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS NULL THEN RAISE EXCEPTION 'Deleted conversation' USING ERRCODE='55000';END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER private_conversation_purge BEFORE DELETE OR UPDATE OF deleted_at ON private_assistant_conversations
 FOR EACH ROW EXECUTE FUNCTION vaartiva_private_conversation_purge();
REVOKE ALL ON FUNCTION vaartiva_private_conversation_purge() FROM PUBLIC;
COMMIT;

BEGIN;
-- Match completion/deletion lock order: execution first, then saved private message.
CREATE OR REPLACE FUNCTION vaartiva_agent_authority_revoked() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF TG_TABLE_NAME='agent_delegations' THEN
  IF NEW.revoked_at IS NULL THEN RETURN NULL;END IF;
 ELSE
  IF NEW.status<>'STOPPED' THEN RETURN NULL;END IF;
 END IF;
 DELETE FROM public.agent_executions WHERE (TG_TABLE_NAME='agent_delegations' AND delegation_id=NEW.id) OR (TG_TABLE_NAME='meeting_agent_instances' AND agent_instance_id=NEW.id);
 UPDATE public.private_assistant_messages SET response=NULL,source_snapshot=NULL,completed_at=NULL WHERE
 (TG_TABLE_NAME='agent_delegations' AND delegation_id=NEW.id) OR (TG_TABLE_NAME='meeting_agent_instances' AND agent_instance_id=NEW.id);
 IF TG_TABLE_NAME='meeting_agent_instances' THEN UPDATE public.meeting_ai_interactions SET status='CANCELLED',audio_state='CANCELLED',response=NULL WHERE agent_instance_id=NEW.id AND status IN ('QUEUED','GENERATING','SPEAKING');END IF;
 RETURN NULL;
END $$;
DROP POLICY private_message_insert ON private_assistant_messages;
CREATE POLICY private_message_insert ON private_assistant_messages FOR INSERT TO vaartiva_app
 WITH CHECK(EXISTS(SELECT 1 FROM private_assistant_conversations c JOIN agent_executions e ON e.id=execution_id
 WHERE c.id=conversation_id AND c.deleted_at IS NULL AND e.requester_id=c.owner_id AND e.workspace_id=c.workspace_id
 AND e.meeting_id=c.meeting_id AND e.occurrence_id IS NOT DISTINCT FROM c.occurrence_id AND e.audience='private'
 AND e.agent_instance_id IS NOT DISTINCT FROM private_assistant_messages.agent_instance_id
 AND e.delegation_id IS NOT DISTINCT FROM private_assistant_messages.delegation_id
 AND e.destination=private_assistant_messages.destination));
COMMIT;

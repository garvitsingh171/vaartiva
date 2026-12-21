BEGIN;
CREATE FUNCTION vaartiva_meeting_agent_deleted() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 UPDATE public.meeting_ai_interactions SET status='CANCELLED',audio_state='CANCELLED',response=NULL WHERE agent_instance_id=OLD.id AND status IN ('QUEUED','GENERATING','SPEAKING');
 RETURN OLD;
END $$;
CREATE TRIGGER meeting_agent_deleted BEFORE DELETE ON meeting_agent_instances FOR EACH ROW EXECUTE FUNCTION vaartiva_meeting_agent_deleted();
REVOKE ALL ON FUNCTION vaartiva_meeting_agent_deleted() FROM PUBLIC;
ALTER TABLE meeting_ai_interactions DROP CONSTRAINT meeting_ai_interactions_agent_instance_id_fkey;
ALTER TABLE meeting_ai_interactions ADD CONSTRAINT meeting_ai_interactions_agent_instance_id_fkey FOREIGN KEY(agent_instance_id) REFERENCES meeting_agent_instances(id) ON DELETE SET NULL ON UPDATE NO ACTION;
COMMIT;

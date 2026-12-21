BEGIN;
CREATE OR REPLACE FUNCTION vaartiva_agent_next() RETURNS TABLE(id uuid,requester_id uuid,session_id uuid,workspace_id uuid)
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 DELETE FROM public.agent_executions e WHERE NOT EXISTS(
 SELECT 1 FROM public.auth_sessions s JOIN public.users u ON u.id=s.user_id
 JOIN public.workspace_members m ON m.user_id=u.id AND m.workspace_id=e.workspace_id AND m.removed_at IS NULL
 WHERE s.id=e.session_id AND s.user_id=e.requester_id AND s.expires_at>clock_timestamp() AND u.lifecycle_state='ACTIVE');
 UPDATE public.agent_executions e SET status='TIMED_OUT',output=NULL,lease_token=NULL,lease_until=NULL,updated_at=clock_timestamp()
 WHERE e.status IN ('QUEUED','PROCESSING') AND e.deadline<=clock_timestamp();
 UPDATE public.agent_executions e SET status='FAILED',error_code='RETRY_EXHAUSTED',lease_token=NULL,lease_until=NULL,updated_at=clock_timestamp()
 WHERE e.status='PROCESSING' AND e.attempts>=2 AND e.lease_until<clock_timestamp();
 RETURN QUERY SELECT e.id,e.requester_id,e.session_id,e.workspace_id FROM public.agent_executions e
 WHERE (e.status='QUEUED' OR e.status='PROCESSING' AND e.lease_until<clock_timestamp())
 AND e.deadline>clock_timestamp() AND e.attempts<2 ORDER BY e.created_at LIMIT 1;
END $$;
CREATE FUNCTION vaartiva_agent_user_invalidate() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.lifecycle_state<>'ACTIVE' THEN DELETE FROM public.agent_executions WHERE requester_id=OLD.id; END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER agent_user_invalidate AFTER UPDATE OF lifecycle_state ON users
 FOR EACH ROW EXECUTE FUNCTION vaartiva_agent_user_invalidate();
REVOKE ALL ON FUNCTION vaartiva_agent_user_invalidate() FROM PUBLIC;
COMMIT;

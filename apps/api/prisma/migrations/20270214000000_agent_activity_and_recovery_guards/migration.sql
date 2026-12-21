BEGIN;
CREATE FUNCTION vaartiva_meeting_agent_activity(iid uuid) RETURNS text
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE a public.meeting_agent_instances;result text;
BEGIN
 SELECT * INTO a FROM public.meeting_agent_instances WHERE id=iid AND visibility='PUBLIC';
 IF a.id IS NULL OR NOT public.vaartiva_meeting_agent_access(a.workspace_id,a.meeting_id,a.occurrence_id) THEN RAISE EXCEPTION 'Unavailable' USING ERRCODE='42501';END IF;
 SELECT r.status INTO result FROM public.meeting_ai_interactions r JOIN public.meeting_media_sessions s ON s.id=r.session_id JOIN public.meeting_ai_sessions ai ON ai.session_id=s.id
 WHERE r.agent_instance_id=iid AND s.ended_at IS NULL AND ai.status='CONNECTED' AND ai.lease_until>clock_timestamp() AND r.generation=ai.generation AND r.deadline_at>clock_timestamp() AND r.status IN ('GENERATING','SPEAKING') ORDER BY r.created_at LIMIT 1;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION vaartiva_meeting_agent_activity(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_meeting_agent_activity(uuid) TO vaartiva_app;
-- Normalize only metadata for pre-existing terminal receipts; never replay their effects.
UPDATE agent_executions SET checkpoint=jsonb_build_object('schemaVersion',1,'stage',CASE WHEN status='COMPLETED' THEN 'COMPLETED' ELSE 'TERMINAL' END,'generation',ownership_generation)
WHERE status IN ('COMPLETED','FAILED','CANCELLED','TIMED_OUT');
COMMIT;

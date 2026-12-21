BEGIN;
-- Explicit Ask already reserves the single active request in the authoritative
-- queue. Project that reservation too, so null floor never misrepresents it as free.
CREATE OR REPLACE FUNCTION vaartiva_agent_floor_state(sid uuid) RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE a public.meeting_ai_sessions;s public.meeting_media_sessions;r public.meeting_ai_interactions;live boolean;
BEGIN
 SELECT * INTO s FROM public.meeting_media_sessions WHERE id=sid;
 IF s.id IS NULL OR NOT public.vaartiva_meeting_agent_access(s.workspace_id,s.meeting_id,s.occurrence_id) THEN RAISE EXCEPTION 'Unavailable' USING ERRCODE='42501';END IF;
 SELECT * INTO a FROM public.meeting_ai_sessions WHERE session_id=sid;
 SELECT * INTO r FROM public.meeting_ai_interactions WHERE session_id=sid AND generation=a.generation AND status IN ('GENERATING','SPEAKING') AND deadline_at>clock_timestamp() ORDER BY created_at,id LIMIT 1;
 live:=s.ended_at IS NULL AND a.status='CONNECTED' AND a.lease_until>clock_timestamp() AND r.id IS NOT NULL
 AND (r.agent_instance_id IS NULL OR a.floor_request_id=r.id AND a.floor_generation=r.floor_generation AND a.floor_lease_until>clock_timestamp());
 RETURN jsonb_build_object('sessionId',sid,'generation',COALESCE(a.floor_generation,0),'publisherGeneration',COALESCE(a.generation,0),
 'agentInstanceId',CASE WHEN live THEN r.agent_instance_id END,'requestId',CASE WHEN live THEN r.id END,
 'leaseUntil',CASE WHEN live THEN CASE WHEN r.agent_instance_id IS NULL THEN a.lease_until ELSE a.floor_lease_until END END,
 'privateAudioAvailable',false,'transport','shared_public_publisher');
END $$;
ALTER TABLE meeting_agent_instances ADD CONSTRAINT meeting_agent_mode_bound CHECK(visibility='PUBLIC' OR (visibility='BACKGROUND')=(definition_id='meeting-summary'));
COMMIT;

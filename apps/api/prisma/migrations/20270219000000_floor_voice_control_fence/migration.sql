BEGIN;
-- A delayed cleanup request from a previous logical speaker must never change the
-- shared publisher permissions once another logical request owns the floor.
ALTER FUNCTION vaartiva_ai_voice_control(uuid,uuid,integer,uuid,uuid) RENAME TO vaartiva_ai_floor_base_voice_control;
REVOKE ALL ON FUNCTION vaartiva_ai_floor_base_voice_control(uuid,uuid,integer,uuid,uuid) FROM vaartiva_app;
CREATE FUNCTION vaartiva_ai_voice_control(sid uuid,rid uuid,gen integer,dispatch uuid,owner uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT public.vaartiva_ai_floor_base_voice_control(sid,rid,gen,dispatch,owner) AND EXISTS(
 SELECT 1 FROM public.meeting_ai_interactions r JOIN public.meeting_ai_sessions a ON a.session_id=r.session_id WHERE r.id=rid AND r.session_id=sid AND
 CASE WHEN r.agent_instance_id IS NOT NULL THEN a.floor_request_id=r.id AND a.floor_generation=r.floor_generation
 ELSE a.floor_request_id IS NULL OR a.floor_request_id=r.id END)
$$;
REVOKE ALL ON FUNCTION vaartiva_ai_voice_control(uuid,uuid,integer,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_ai_voice_control(uuid,uuid,integer,uuid,uuid) TO vaartiva_app;
COMMIT;

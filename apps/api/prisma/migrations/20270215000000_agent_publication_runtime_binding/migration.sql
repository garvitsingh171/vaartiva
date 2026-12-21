BEGIN;
ALTER TABLE agent_executions ADD CONSTRAINT agent_checkpoint_types CHECK(
 jsonb_typeof(checkpoint->'schemaVersion')='number' AND jsonb_typeof(checkpoint->'generation')='number' AND jsonb_typeof(checkpoint->'stage')='string');
CREATE FUNCTION vaartiva_public_request_agent(sid uuid,rid uuid) RETURNS uuid
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE result uuid;s public.meeting_media_sessions;
BEGIN
 SELECT * INTO s FROM public.meeting_media_sessions WHERE id=sid;
 IF s.id IS NULL OR COALESCE(public.vaartiva_meeting_role(s.meeting_id)::text,'') NOT IN ('HOST','CO_HOST') THEN RAISE EXCEPTION 'Unavailable' USING ERRCODE='42501';END IF;
 SELECT agent_instance_id INTO result FROM public.meeting_ai_interactions WHERE id=rid AND session_id=sid;RETURN result;
END $$;
REVOKE ALL ON FUNCTION vaartiva_public_request_agent(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_public_request_agent(uuid,uuid) TO vaartiva_app;
-- Bind provenance to every owner callback, including busy checks and partial text.
ALTER FUNCTION vaartiva_ai_work(uuid,uuid,integer,uuid,uuid,text,text,jsonb,jsonb) RENAME TO vaartiva_ai_floor_base_work;
REVOKE ALL ON FUNCTION vaartiva_ai_floor_base_work(uuid,uuid,integer,uuid,uuid,text,text,jsonb,jsonb) FROM vaartiva_app;
CREATE FUNCTION vaartiva_ai_work(sid uuid,dispatch uuid,gen integer,owner uuid,rid uuid,op text,content text,refs jsonb,usage_data jsonb) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE result jsonb;r public.meeting_ai_interactions;
BEGIN
 result:=public.vaartiva_ai_floor_base_work(sid,dispatch,gen,owner,rid,op,content,refs,usage_data);
 IF result IS NOT NULL THEN SELECT * INTO r FROM public.meeting_ai_interactions WHERE id=COALESCE((result->>'id')::uuid,rid) AND session_id=sid;
 IF r.agent_instance_id IS NOT NULL THEN RETURN result||jsonb_build_object('agentInstanceId',r.agent_instance_id,'floorGeneration',r.floor_generation);END IF;END IF;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION vaartiva_ai_work(uuid,uuid,integer,uuid,uuid,text,text,jsonb,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_ai_work(uuid,uuid,integer,uuid,uuid,text,text,jsonb,jsonb) TO vaartiva_app;
COMMIT;

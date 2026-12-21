BEGIN;
CREATE FUNCTION vaartiva_request_agent_speech(sid uuid,iid uuid,suggestion uuid,rid uuid) RETURNS uuid
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE a public.meeting_agent_instances;s public.meeting_media_sessions;f public.facilitator_suggestions;prior public.meeting_ai_interactions;q text;k text;
BEGIN
 SELECT * INTO s FROM public.meeting_media_sessions WHERE id=sid FOR UPDATE;
 IF s.id IS NULL OR s.ended_at IS NOT NULL OR COALESCE(public.vaartiva_meeting_role(s.meeting_id)::text,'') NOT IN ('HOST','CO_HOST') THEN RAISE EXCEPTION 'Unavailable' USING ERRCODE='42501';END IF;
 SELECT * INTO a FROM public.meeting_agent_instances WHERE id=iid AND workspace_id=s.workspace_id AND meeting_id=s.meeting_id AND occurrence_id IS NOT DISTINCT FROM s.occurrence_id AND visibility='PUBLIC' AND status='AVAILABLE';
 IF a.id IS NULL THEN RETURN NULL;END IF;
 SELECT * INTO prior FROM public.meeting_ai_interactions WHERE id=rid;
 IF prior.id IS NOT NULL THEN
 IF prior.session_id<>sid OR prior.agent_instance_id IS DISTINCT FROM iid OR prior.source_suggestion_id IS DISTINCT FROM suggestion OR prior.requester_id<>public.vaartiva_registered_user_id() THEN RAISE EXCEPTION 'Request conflict' USING ERRCODE='55000';END IF;RETURN rid;END IF;
 SELECT * INTO f FROM public.facilitator_suggestions WHERE id=suggestion AND recipient_id=public.vaartiva_registered_user_id() AND meeting_id=s.meeting_id AND occurrence_id IS NOT DISTINCT FROM s.occurrence_id AND status='AVAILABLE' AND expires_at>clock_timestamp();
 IF f.id IS NULL OR (a.definition_id='agenda-facilitator') IS DISTINCT FROM (f.source_kind='agenda') THEN RETURN NULL;END IF;
 IF EXISTS(SELECT 1 FROM public.meeting_ai_interactions WHERE session_id=sid AND agent_instance_id=iid AND created_at>clock_timestamp()-interval '60 seconds') THEN RETURN NULL;END IF;
 k:='agent-rule:'||sid::text||':'||f.source_kind||':'||f.source_id::text||':'||f.source_revision::text;
 IF EXISTS(SELECT 1 FROM public.meeting_ai_interactions WHERE invocation_key=k) THEN RETURN NULL;END IF;
 q:=CASE WHEN f.source_kind='agenda' THEN 'An agenda item is in progress. Please review the current item before moving on.' ELSE 'A proposed or deferred decision awaits review. Please review the decision register; it is not a confirmed decision.' END;
 PERFORM public.vaartiva_ai_enqueue_voice(sid,rid,q,true);
 UPDATE public.meeting_ai_interactions SET agent_instance_id=iid,source_suggestion_id=suggestion,invocation_kind='PROACTIVE',invocation_key=k WHERE id=rid;
 IF NOT public.vaartiva_facilitation_current(sid,rid) THEN RAISE EXCEPTION 'Ineligible speech' USING ERRCODE='55000';END IF;
 RETURN rid;
END $$;
-- Existing request queue remains authoritative; no second queue or worker-local floor.
ALTER FUNCTION vaartiva_ai_work(uuid,uuid,integer,uuid,uuid,text,text,jsonb,jsonb) RENAME TO vaartiva_ai_multi_base_work;
REVOKE ALL ON FUNCTION vaartiva_ai_multi_base_work(uuid,uuid,integer,uuid,uuid,text,text,jsonb,jsonb) FROM vaartiva_app;
CREATE FUNCTION vaartiva_ai_work(sid uuid,dispatch uuid,gen integer,owner uuid,rid uuid,op text,content text,refs jsonb,usage_data jsonb) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE a public.meeting_ai_sessions;r public.meeting_ai_interactions;result jsonb;now_time timestamptz:=clock_timestamp();
BEGIN
 PERFORM id FROM public.meeting_media_sessions WHERE id=sid FOR UPDATE;
 SELECT * INTO a FROM public.meeting_ai_sessions WHERE session_id=sid;
 IF a.owner_token IS DISTINCT FROM owner OR a.dispatch_id IS DISTINCT FROM dispatch OR a.generation IS DISTINCT FROM gen OR a.status<>'CONNECTED' OR a.lease_until<=now_time THEN RAISE EXCEPTION 'Ownership lost' USING ERRCODE='55000';END IF;
 IF a.floor_request_id IS NOT NULL THEN
  SELECT * INTO r FROM public.meeting_ai_interactions WHERE id=a.floor_request_id;
  IF r.status NOT IN ('GENERATING','SPEAKING') OR r.id IS NULL OR a.floor_lease_until<=now_time THEN
   UPDATE public.meeting_ai_interactions SET status='CANCELLED',audio_state='CANCELLED',response=NULL WHERE id=a.floor_request_id AND status IN ('GENERATING','SPEAKING');
   UPDATE public.meeting_ai_sessions SET floor_request_id=NULL,floor_lease_until=NULL,floor_release_after=now_time+interval '1 second' WHERE session_id=sid;
   a.floor_release_after:=now_time+interval '1 second';
  ELSIF rid=a.floor_request_id THEN
   UPDATE public.meeting_ai_sessions SET floor_lease_until=least(a.lease_until,r.deadline_at) WHERE session_id=sid;
  END IF;
 END IF;
 IF op='claim' AND a.floor_release_after>now_time THEN RETURN NULL;END IF;
 IF rid IS NOT NULL THEN
  SELECT * INTO r FROM public.meeting_ai_interactions WHERE id=rid AND session_id=sid;
  IF r.agent_instance_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.meeting_agent_instances i WHERE i.id=r.agent_instance_id AND i.status='AVAILABLE' AND i.visibility='PUBLIC') THEN
   UPDATE public.meeting_ai_interactions SET status='CANCELLED',audio_state='CANCELLED',response=NULL WHERE id=rid AND status IN ('QUEUED','GENERATING','SPEAKING');RETURN NULL;
  END IF;
 END IF;
 result:=public.vaartiva_ai_multi_base_work(sid,dispatch,gen,owner,rid,op,content,refs,usage_data);
 IF op='claim' AND result IS NOT NULL THEN
  SELECT * INTO r FROM public.meeting_ai_interactions WHERE id=(result->>'id')::uuid;
  IF r.agent_instance_id IS NOT NULL THEN
   IF NOT EXISTS(SELECT 1 FROM public.meeting_agent_instances WHERE id=r.agent_instance_id AND status='AVAILABLE' AND visibility='PUBLIC') THEN UPDATE public.meeting_ai_interactions SET status='CANCELLED',audio_state='CANCELLED',response=NULL WHERE id=r.id;RETURN NULL;END IF;
   UPDATE public.meeting_ai_sessions SET floor_generation=floor_generation+1,floor_request_id=r.id,floor_lease_until=least(lease_until,r.deadline_at),floor_release_after=NULL WHERE session_id=sid RETURNING * INTO a;
   UPDATE public.meeting_ai_interactions SET floor_generation=a.floor_generation WHERE id=r.id;
   RETURN result||jsonb_build_object('agentInstanceId',r.agent_instance_id,'floorGeneration',a.floor_generation);
  END IF;
 END IF;
 RETURN result;
END $$;
ALTER FUNCTION vaartiva_ai_voice_gate(uuid,uuid,integer,uuid,uuid) RENAME TO vaartiva_ai_multi_base_voice_gate;
REVOKE ALL ON FUNCTION vaartiva_ai_multi_base_voice_gate(uuid,uuid,integer,uuid,uuid) FROM vaartiva_app;
CREATE FUNCTION vaartiva_ai_voice_gate(sid uuid,rid uuid,gen integer,dispatch uuid,owner uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT public.vaartiva_ai_multi_base_voice_gate(sid,rid,gen,dispatch,owner) AND EXISTS(
 SELECT 1 FROM public.meeting_ai_interactions r JOIN public.meeting_ai_sessions a ON a.session_id=r.session_id WHERE r.id=rid AND r.session_id=sid AND
 (r.agent_instance_id IS NULL OR (a.floor_request_id=r.id AND a.floor_generation=r.floor_generation AND a.floor_lease_until>clock_timestamp() AND EXISTS(SELECT 1 FROM public.meeting_agent_instances i WHERE i.id=r.agent_instance_id AND i.status='AVAILABLE' AND i.visibility='PUBLIC'))))
$$;
CREATE FUNCTION vaartiva_agent_floor_state(sid uuid) RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE a public.meeting_ai_sessions;s public.meeting_media_sessions;r public.meeting_ai_interactions;
BEGIN
 SELECT * INTO s FROM public.meeting_media_sessions WHERE id=sid;
 IF s.id IS NULL OR NOT public.vaartiva_meeting_agent_access(s.workspace_id,s.meeting_id,s.occurrence_id) THEN RAISE EXCEPTION 'Unavailable' USING ERRCODE='42501';END IF;
 SELECT * INTO a FROM public.meeting_ai_sessions WHERE session_id=sid;
 SELECT * INTO r FROM public.meeting_ai_interactions WHERE id=a.floor_request_id AND status IN ('GENERATING','SPEAKING') AND deadline_at>clock_timestamp();
 RETURN jsonb_build_object('sessionId',sid,'generation',COALESCE(a.floor_generation,0),'agentInstanceId',CASE WHEN s.ended_at IS NULL AND a.lease_until>clock_timestamp() AND a.floor_lease_until>clock_timestamp() THEN r.agent_instance_id END,
 'requestId',CASE WHEN s.ended_at IS NULL AND a.lease_until>clock_timestamp() AND a.floor_lease_until>clock_timestamp() THEN r.id END,'leaseUntil',a.floor_lease_until,'privateAudioAvailable',false,'transport','shared_public_publisher');
END $$;
REVOKE ALL ON FUNCTION vaartiva_request_agent_speech(uuid,uuid,uuid,uuid),vaartiva_ai_work(uuid,uuid,integer,uuid,uuid,text,text,jsonb,jsonb),vaartiva_ai_voice_gate(uuid,uuid,integer,uuid,uuid),vaartiva_agent_floor_state(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_request_agent_speech(uuid,uuid,uuid,uuid),vaartiva_ai_work(uuid,uuid,integer,uuid,uuid,text,text,jsonb,jsonb),vaartiva_ai_voice_gate(uuid,uuid,integer,uuid,uuid),vaartiva_agent_floor_state(uuid) TO vaartiva_app;
COMMIT;

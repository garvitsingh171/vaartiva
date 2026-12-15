BEGIN;

CREATE FUNCTION vaartiva_ai_segment(sid uuid,dispatch uuid,gen integer,owner uuid,rid uuid,seq integer,t0 integer,t1 integer,published boolean) RETURNS boolean
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE r public.meeting_ai_interactions;previous jsonb;entry jsonb;
BEGIN
 IF seq IS NULL OR seq<0 OR seq>=64 OR t0 IS NULL OR t1 IS NULL OR t0<0 OR t1<=t0 OR t1-t0>1000 OR published IS NULL THEN RAISE EXCEPTION 'Invalid stream segment' USING ERRCODE='22023';END IF;
 IF public.vaartiva_ai_work(sid,dispatch,gen,owner,rid,'check',NULL,'[]',NULL) IS NULL THEN RETURN false;END IF;
 SELECT * INTO r FROM public.meeting_ai_interactions WHERE id=rid AND session_id=sid;
 IF NOT public.vaartiva_ai_voice_gate(sid,rid,gen,dispatch,owner) OR r.audio_state IN ('FAILED','UNAVAILABLE','CANCELLED') OR r.response IS NULL OR t1>length(r.response) THEN RETURN false;END IF;
 previous:=r.stream_segments->seq;
 IF previous IS NOT NULL THEN
  IF (previous->>'start')::integer<>t0 OR (previous->>'end')::integer<>t1 THEN RETURN false;END IF;
  IF NOT published OR previous->>'audioState'='PUBLISHED' THEN RETURN true;END IF;
  IF r.published_characters<>t0 OR r.audio_state<>'SPEAKING' THEN RETURN false;END IF;
  UPDATE public.meeting_ai_interactions SET stream_segments=jsonb_set(stream_segments,ARRAY[seq::text,'audioState'],'"PUBLISHED"'),published_characters=t1 WHERE id=rid;
  RETURN true;
 END IF;
 IF published OR seq<>jsonb_array_length(r.stream_segments) OR (seq=0 AND t0<>0) OR (seq>0 AND (r.stream_segments->(seq-1)->>'end')::integer<>t0) THEN RETURN false;END IF;
 entry:=jsonb_build_object('sequence',seq,'start',t0,'end',t1,'audioState','COMMITTED');
 UPDATE public.meeting_ai_interactions SET stream_segments=stream_segments||jsonb_build_array(entry),audio_state='READY' WHERE id=rid;
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION vaartiva_ai_voice_audience(sid uuid,rid uuid,gen integer,dispatch uuid,owner uuid,identities text[]) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT public.vaartiva_ai_voice_gate(sid,rid,gen,dispatch,owner)
 AND EXISTS(SELECT 1 FROM public.meeting_ai_interactions WHERE id=rid AND session_id=sid AND (status='SPEAKING' OR status='GENERATING' AND audio_state IN ('READY','SPEAKING') AND jsonb_array_length(stream_segments)>0))
 AND cardinality(identities) BETWEEN 1 AND 200
 AND NOT EXISTS(SELECT 1 FROM unnest(identities) identity WHERE identity IS NULL OR identity NOT IN (
 SELECT 'ai_'||sid::text||'_'||gen::text UNION SELECT 'transcription_'||sid::text
 UNION SELECT 'r_'||mp.id::text FROM public.meeting_participants mp JOIN public.workspace_members m ON m.id=mp.workspace_member_id AND m.removed_at IS NULL JOIN public.users u ON u.id=m.user_id AND u.lifecycle_state='ACTIVE' JOIN public.meeting_media_sessions s ON s.meeting_id=mp.meeting_id WHERE s.id=sid
 UNION SELECT 'a_'||a.id::text FROM public.admission_requests a JOIN public.meeting_media_sessions s ON s.meeting_id=a.meeting_id WHERE s.id=sid AND a.status='ADMITTED' AND a.expires_at>clock_timestamp() AND a.occurrence_id IS NOT DISTINCT FROM s.occurrence_id
 UNION SELECT 'g_'||g.id::text FROM public.guest_identities g JOIN public.meeting_media_sessions s ON s.meeting_id=g.meeting_id WHERE s.id=sid AND g.status='ADMITTED' AND g.expires_at>clock_timestamp() AND g.occurrence_id IS NOT DISTINCT FROM s.occurrence_id))
$$;
CREATE OR REPLACE FUNCTION vaartiva_ai_voice_started(sid uuid,rid uuid,gen integer,dispatch uuid,owner uuid) RETURNS boolean
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 PERFORM id FROM public.meeting_media_sessions WHERE id=sid FOR UPDATE;
 IF NOT public.vaartiva_ai_voice_gate(sid,rid,gen,dispatch,owner) THEN RETURN false;END IF;
 UPDATE public.meeting_ai_interactions SET audio_state='SPEAKING' WHERE id=rid AND session_id=sid AND status IN ('GENERATING','SPEAKING') AND audio_state='READY';
 RETURN true;
END $$;
CREATE OR REPLACE FUNCTION vaartiva_ai_voice_finish(sid uuid,rid uuid,gen integer,owner uuid,failed boolean) RETURNS boolean
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 PERFORM id FROM public.meeting_media_sessions WHERE id=sid FOR UPDATE;
 IF NOT EXISTS(SELECT 1 FROM public.meeting_ai_sessions a JOIN public.meeting_media_sessions s ON s.id=a.session_id WHERE a.session_id=sid AND a.generation=gen AND a.owner_token=owner AND a.status='CONNECTED' AND a.lease_until>clock_timestamp() AND s.ended_at IS NULL AND public.vaartiva_meeting_role(s.meeting_id) IN ('HOST','CO_HOST')) THEN RETURN false;END IF;
 UPDATE public.meeting_ai_interactions SET
 status=CASE WHEN status='SPEAKING' THEN 'COMPLETED' ELSE status END,
 audio_state=CASE WHEN failed THEN 'FAILED' WHEN status='SPEAKING' THEN 'COMPLETED' ELSE 'READY' END
 WHERE id=rid AND session_id=sid AND generation=gen AND status IN ('SPEAKING','GENERATING');RETURN FOUND;
END $$;
CREATE OR REPLACE FUNCTION vaartiva_ai_cancel(sid uuid,rid uuid) RETURNS boolean
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE s public.meeting_media_sessions;r public.meeting_ai_interactions;
BEGIN
 SELECT * INTO s FROM public.meeting_media_sessions WHERE id=sid FOR UPDATE;
 IF s.id IS NULL OR public.vaartiva_meeting_role(s.meeting_id) IS NULL THEN RAISE EXCEPTION 'AI unavailable' USING ERRCODE='42501';END IF;
 SELECT * INTO r FROM public.meeting_ai_interactions WHERE id=rid AND session_id=sid;
 IF r.id IS NULL THEN RETURN false;END IF;
 IF r.requester_id<>public.vaartiva_registered_user_id() AND public.vaartiva_meeting_role(s.meeting_id) NOT IN ('HOST','CO_HOST') THEN RAISE EXCEPTION 'Request unavailable' USING ERRCODE='42501';END IF;
 IF r.status='CANCELLED' THEN RETURN true;END IF;
 IF r.status NOT IN ('QUEUED','GENERATING','SPEAKING') THEN RETURN false;END IF;
 UPDATE public.meeting_ai_interactions SET status='CANCELLED',response=CASE WHEN r.status='SPEAKING' THEN response ELSE NULL END,
 audio_state=CASE WHEN voice_requested THEN 'CANCELLED' ELSE 'NONE' END WHERE id=rid;
 INSERT INTO public.access_audits(workspace_id,meeting_id,actor_user_id,action,target_type,target_id,request_id) VALUES(s.workspace_id,s.meeting_id,public.vaartiva_registered_user_id(),'ai.request.cancelled','ai_interaction',rid,rid);
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION vaartiva_ai_segment(uuid,uuid,integer,uuid,uuid,integer,integer,integer,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_ai_segment(uuid,uuid,integer,uuid,uuid,integer,integer,integer,boolean) TO vaartiva_app;
CREATE OR REPLACE FUNCTION vaartiva_ai_view(sid uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE result jsonb;
BEGIN
 result:=public.vaartiva_ai_text_view(sid);
 IF result->>'state' IN ('CONNECTED','PROCESSING') AND EXISTS(SELECT 1 FROM public.meeting_ai_interactions WHERE session_id=sid AND status IN ('GENERATING','SPEAKING') AND audio_state='SPEAKING') THEN result:=jsonb_set(result,'{state}','"SPEAKING"');END IF;
 IF result->>'state'='CONNECTED' AND EXISTS(SELECT 1 FROM public.meeting_ai_interactions WHERE session_id=sid AND status='SPEAKING' AND audio_state='READY') THEN result:=jsonb_set(result,'{state}','"PROCESSING"');END IF;
 RETURN result||jsonb_build_object('speechEnabled',COALESCE((SELECT speech_enabled FROM public.meeting_ai_sessions WHERE session_id=sid),false));
END $$;
COMMIT;

BEGIN;
CREATE FUNCTION vaartiva_lock_keyword_budget(sid uuid,rid uuid,destination text,conversation uuid) RETURNS boolean
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE s public.meeting_media_sessions;u uuid:=public.vaartiva_registered_user_id();
BEGIN
 SELECT * INTO s FROM public.meeting_media_sessions WHERE id=sid FOR UPDATE;
 IF s.id IS NULL OR s.ended_at IS NOT NULL OR u IS NULL OR public.vaartiva_meeting_role(s.meeting_id) IS NULL OR destination NOT IN ('public','private') THEN RETURN false;END IF;
 IF destination='private' AND NOT EXISTS(SELECT 1 FROM public.private_assistant_conversations WHERE id=conversation AND owner_id=u AND workspace_id=s.workspace_id AND meeting_id=s.meeting_id AND occurrence_id IS NOT DISTINCT FROM s.occurrence_id AND deleted_at IS NULL) THEN RETURN false;END IF;
 IF destination='public' AND EXISTS(SELECT 1 FROM public.meeting_ai_interactions WHERE id=rid AND session_id=sid AND requester_id=u AND invocation_kind='KEYWORD') THEN RETURN true;END IF;
 IF destination='private' AND EXISTS(SELECT 1 FROM public.private_assistant_messages m WHERE m.id=rid AND m.conversation_id=conversation AND m.keyword_session_id=sid) THEN RETURN true;END IF;
 IF EXISTS(SELECT 1 FROM public.meeting_ai_interactions WHERE id=rid AND requester_id=u) OR EXISTS(SELECT 1 FROM public.private_assistant_messages m JOIN public.private_assistant_conversations c ON c.id=m.conversation_id WHERE m.id=rid AND c.owner_id=u AND m.keyword_session_id=sid) THEN RETURN false;END IF;
 RETURN NOT EXISTS(SELECT 1 FROM public.meeting_ai_interactions WHERE session_id=sid AND requester_id=u AND invocation_kind='KEYWORD' AND created_at>clock_timestamp()-interval '10 seconds')
 AND NOT EXISTS(SELECT 1 FROM public.private_assistant_messages m JOIN public.private_assistant_conversations c ON c.id=m.conversation_id WHERE c.owner_id=u AND m.keyword_session_id=sid AND m.created_at>clock_timestamp()-interval '10 seconds');
END $$;
REVOKE ALL ON FUNCTION vaartiva_lock_keyword_budget(uuid,uuid,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_lock_keyword_budget(uuid,uuid,text,uuid) TO vaartiva_app;
CREATE OR REPLACE FUNCTION vaartiva_enqueue_keyword(sid uuid,rid uuid,track uuid,consent bigint,q text) RETURNS uuid
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE u uuid:=public.vaartiva_registered_user_id();prior public.meeting_ai_interactions;
BEGIN
 PERFORM id FROM public.meeting_media_sessions WHERE id=sid FOR UPDATE;
 SELECT * INTO prior FROM public.meeting_ai_interactions WHERE id=rid;
 IF prior.id IS NOT NULL THEN
  IF prior.session_id<>sid OR prior.requester_id<>u OR prior.prompt<>q OR prior.source_track_id IS DISTINCT FROM track OR prior.consent_sequence IS DISTINCT FROM consent OR prior.invocation_kind<>'KEYWORD' THEN RAISE EXCEPTION 'Activation conflict' USING ERRCODE='55000';END IF;
  RETURN rid;
 END IF;
 IF NOT public.vaartiva_lock_keyword_budget(sid,rid,'public',NULL) THEN RAISE EXCEPTION 'Activation cooldown' USING ERRCODE='54000';END IF;
 IF EXISTS(SELECT 1 FROM public.meeting_ai_interactions WHERE session_id=sid AND requester_id=u AND invocation_kind='KEYWORD' AND created_at>clock_timestamp()-interval '10 seconds') THEN RAISE EXCEPTION 'Activation cooldown' USING ERRCODE='54000';END IF;
 PERFORM public.vaartiva_ai_enqueue_voice(sid,rid,q,false);
 UPDATE public.meeting_ai_interactions SET invocation_kind='KEYWORD',invocation_key='keyword:'||rid::text,source_track_id=track,consent_sequence=consent WHERE id=rid;
 IF NOT public.vaartiva_facilitation_current(sid,rid) THEN RAISE EXCEPTION 'Activation unavailable' USING ERRCODE='55000';END IF;
 RETURN rid;
END $$;
COMMIT;

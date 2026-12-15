BEGIN;
ALTER TABLE knowledge_governance_policies ADD COLUMN public_ai_voice_allowed boolean NOT NULL DEFAULT false;
ALTER TABLE meeting_ai_sessions ADD COLUMN speech_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE meeting_ai_interactions ADD COLUMN voice_requested boolean NOT NULL DEFAULT false,
 ADD COLUMN response_revision integer NOT NULL DEFAULT 0,
 ADD COLUMN audio_state varchar(16) NOT NULL DEFAULT 'NONE' CHECK(audio_state IN ('NONE','READY','SPEAKING','COMPLETED','FAILED','UNAVAILABLE','CANCELLED'));
ALTER TABLE meeting_ai_interactions DROP CONSTRAINT meeting_ai_interactions_status_check;
ALTER TABLE meeting_ai_interactions ADD CONSTRAINT meeting_ai_interactions_status_check CHECK(status IN ('QUEUED','GENERATING','SPEAKING','COMPLETED','CANCELLED','FAILED'));
ALTER TABLE meeting_processing_consents DROP CONSTRAINT meeting_processing_consents_purpose_check;
ALTER TABLE meeting_processing_consents ADD CONSTRAINT meeting_processing_consents_purpose_check CHECK(purpose IN ('LIVE_TRANSCRIPTION','TRANSCRIPT_INDEXING','AI_SPEECH'));
CREATE FUNCTION vaartiva_ai_voice_policy_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.public_ai_voice_allowed AND NOT OLD.public_ai_voice_allowed AND NEW.version=OLD.version THEN RAISE EXCEPTION 'Voice policy requires renewed approval' USING ERRCODE='23514';END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER ai_voice_policy_guard BEFORE UPDATE ON knowledge_governance_policies FOR EACH ROW EXECUTE FUNCTION vaartiva_ai_voice_policy_guard();
CREATE FUNCTION vaartiva_ai_speech_status(sid uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE s public.meeting_media_sessions;c public.meeting_processing_consents;p public.knowledge_governance_policies;
BEGIN
 SELECT * INTO s FROM public.meeting_media_sessions WHERE id=sid;
 IF public.vaartiva_meeting_role(s.meeting_id) IS NULL AND NOT EXISTS(SELECT 1 FROM public.vaartiva_media_credential_state(s.meeting_id) actor WHERE actor.session_id=sid) THEN RAISE EXCEPTION 'Speech unavailable' USING ERRCODE='42501';END IF;
 SELECT * INTO p FROM public.knowledge_governance_policies WHERE workspace_id=s.workspace_id;
 SELECT * INTO c FROM public.meeting_processing_consents WHERE session_id=sid AND purpose='AI_SPEECH' AND user_id IS NOT DISTINCT FROM public.vaartiva_registered_user_id() AND guest_id IS NOT DISTINCT FROM public.vaartiva_guest_id() ORDER BY sequence DESC LIMIT 1;
 RETURN jsonb_build_object('meetingId',s.meeting_id,'sessionId',sid,'policyVersion',COALESCE(p.version,'UNAVAILABLE'),'notice',COALESCE(p.notice,'Public AI speech is disabled.'),'allowed',COALESCE(p.public_ai_voice_allowed,false),'enabled',COALESCE((SELECT speech_enabled FROM public.meeting_ai_sessions WHERE session_id=sid),false),'canManage',COALESCE(public.vaartiva_meeting_role(s.meeting_id)::text,'') IN ('HOST','CO_HOST'),'decision',CASE WHEN c.decision='GRANTED' AND c.policy_version IS DISTINCT FROM p.version THEN 'UNKNOWN' ELSE COALESCE(c.decision,'UNKNOWN') END,'revision',COALESCE(c.sequence,0)::text);
END $$;
CREATE FUNCTION vaartiva_ai_speech_decide(sid uuid,d text,v text,rid uuid,expected bigint) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE s public.meeting_media_sessions;c public.meeting_processing_consents;prior public.meeting_processing_consents;u uuid:=public.vaartiva_registered_user_id();g uuid:=public.vaartiva_guest_id();
BEGIN
 SELECT * INTO s FROM public.meeting_media_sessions WHERE id=sid FOR UPDATE;
 PERFORM public.vaartiva_ai_speech_status(sid);
 IF s.ended_at IS NOT NULL OR d IS NULL OR d NOT IN ('GRANTED','DENIED','WITHDRAWN') OR rid IS NULL OR expected IS NULL OR expected<0 THEN RAISE EXCEPTION 'Invalid speech consent' USING ERRCODE='22023';END IF;
 SELECT * INTO prior FROM public.meeting_processing_consents WHERE session_id=sid AND user_id IS NOT DISTINCT FROM u AND guest_id IS NOT DISTINCT FROM g AND request_id=rid;
 IF FOUND THEN IF (prior.purpose,prior.decision,prior.policy_version) IS DISTINCT FROM('AI_SPEECH',d,v) THEN RAISE EXCEPTION 'Consent conflict' USING ERRCODE='55000';END IF;RETURN public.vaartiva_ai_speech_status(sid);END IF;
 SELECT * INTO c FROM public.meeting_processing_consents WHERE session_id=sid AND purpose='AI_SPEECH' AND user_id IS NOT DISTINCT FROM u AND guest_id IS NOT DISTINCT FROM g ORDER BY sequence DESC LIMIT 1;
 IF COALESCE(c.sequence,0)<>expected THEN RAISE EXCEPTION 'Consent changed' USING ERRCODE='40001';END IF;
 IF d='WITHDRAWN' AND c.decision IS DISTINCT FROM 'GRANTED' THEN RAISE EXCEPTION 'No speech grant' USING ERRCODE='55000';END IF;
 IF d='GRANTED' AND NOT EXISTS(SELECT 1 FROM public.knowledge_governance_policies p WHERE p.workspace_id=s.workspace_id AND p.version=v AND p.public_ai_voice_allowed) THEN RAISE EXCEPTION 'Approved voice policy required' USING ERRCODE='55000';END IF;
 INSERT INTO public.meeting_processing_consents(session_id,user_id,guest_id,purpose,decision,policy_version,request_id) VALUES(sid,u,g,'AI_SPEECH',d,v,rid);
 INSERT INTO public.access_audits(workspace_id,meeting_id,actor_user_id,actor_guest_id,action,target_type,target_id,request_id,resulting_value) VALUES(s.workspace_id,s.meeting_id,u,g,'ai.speech.consent','meeting_media_session',sid,rid,d);
 RETURN public.vaartiva_ai_speech_status(sid);
END $$;
CREATE FUNCTION vaartiva_ai_set_speech(sid uuid,enabled boolean) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE s public.meeting_media_sessions;
BEGIN
 SELECT * INTO s FROM public.meeting_media_sessions WHERE id=sid FOR UPDATE;
 IF s.id IS NULL OR s.ended_at IS NOT NULL OR COALESCE(public.vaartiva_meeting_role(s.meeting_id)::text,'') NOT IN ('HOST','CO_HOST') THEN RAISE EXCEPTION 'Speech unavailable' USING ERRCODE='42501';END IF;
 IF enabled IS NULL OR enabled AND NOT EXISTS(SELECT 1 FROM public.knowledge_governance_policies WHERE workspace_id=s.workspace_id AND public_ai_voice_allowed) THEN RAISE EXCEPTION 'Speech policy required' USING ERRCODE='55000';END IF;
 UPDATE public.meeting_ai_sessions SET speech_enabled=enabled WHERE session_id=sid;
 INSERT INTO public.access_audits(workspace_id,meeting_id,actor_user_id,action,target_type,target_id,request_id,resulting_value) VALUES(s.workspace_id,s.meeting_id,public.vaartiva_registered_user_id(),'ai.speech.enabled','meeting_media_session',sid,gen_random_uuid(),enabled::text);
 RETURN true;
END $$;
CREATE FUNCTION vaartiva_ai_voice_gate(sid uuid,rid uuid,gen integer,dispatch uuid,owner uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.meeting_media_sessions s JOIN public.meeting_ai_sessions a ON a.session_id=s.id JOIN public.meeting_ai_interactions r ON r.session_id=s.id JOIN public.knowledge_governance_policies p ON p.workspace_id=s.workspace_id
 WHERE s.id=sid AND s.ended_at IS NULL AND r.id=rid AND r.generation=gen AND a.generation=gen AND a.dispatch_id=dispatch AND a.owner_token=owner AND a.status='CONNECTED' AND a.lease_until>clock_timestamp() AND a.speech_enabled AND r.voice_requested AND r.status IN ('GENERATING','SPEAKING','COMPLETED') AND r.invalidated_at IS NULL AND r.retain_until>clock_timestamp()
 AND EXISTS(SELECT 1 FROM public.meeting_participants mp JOIN public.workspace_members m ON m.id=mp.workspace_member_id AND m.removed_at IS NULL JOIN public.users u ON u.id=m.user_id AND u.lifecycle_state='ACTIVE' WHERE mp.meeting_id=s.meeting_id AND m.user_id=r.requester_id)
 AND p.public_ai_allowed AND p.public_ai_voice_allowed AND p.version=a.policy_version AND public.vaartiva_meeting_role(s.meeting_id) IN ('HOST','CO_HOST') AND public.vaartiva_ai_refs_current(sid,r.sources)
 AND NOT EXISTS(SELECT 1 FROM (
 SELECT m.user_id,NULL::uuid AS guest_id FROM public.meeting_participants mp JOIN public.workspace_members m ON m.id=mp.workspace_member_id AND m.removed_at IS NULL WHERE mp.meeting_id=s.meeting_id
 UNION SELECT ar.user_id,NULL::uuid FROM public.admission_requests ar WHERE ar.meeting_id=s.meeting_id AND ar.status='ADMITTED' AND ar.expires_at>clock_timestamp() AND ar.occurrence_id IS NOT DISTINCT FROM s.occurrence_id
 UNION SELECT NULL::uuid,g.id FROM public.guest_identities g WHERE g.meeting_id=s.meeting_id AND g.status='ADMITTED' AND g.expires_at>clock_timestamp() AND g.occurrence_id IS NOT DISTINCT FROM s.occurrence_id
 ) audience WHERE NOT COALESCE((SELECT c.decision='GRANTED' AND c.policy_version=p.version FROM public.meeting_processing_consents c WHERE c.session_id=sid AND c.purpose='AI_SPEECH' AND c.user_id IS NOT DISTINCT FROM audience.user_id AND c.guest_id IS NOT DISTINCT FROM audience.guest_id ORDER BY c.sequence DESC LIMIT 1),false)))
$$;
CREATE FUNCTION vaartiva_ai_enqueue_voice(sid uuid,rid uuid,q text,voice boolean) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE prior public.meeting_ai_interactions; result uuid;
BEGIN
 PERFORM id FROM public.meeting_media_sessions WHERE id=sid FOR UPDATE;
 SELECT * INTO prior FROM public.meeting_ai_interactions WHERE id=rid;
 IF FOUND AND prior.voice_requested IS DISTINCT FROM voice THEN RAISE EXCEPTION 'Request mode conflict' USING ERRCODE='55000';END IF;
 IF voice IS NULL THEN RAISE EXCEPTION 'Request mode required' USING ERRCODE='22023';END IF;
 IF prior.id IS NULL AND (SELECT count(*) FROM public.meeting_ai_interactions WHERE session_id=sid AND status IN ('QUEUED','GENERATING','SPEAKING'))>=4 THEN RAISE EXCEPTION 'AI queue full' USING ERRCODE='54000';END IF;
 result:=public.vaartiva_ai_enqueue(sid,rid,q);
 IF voice AND NOT EXISTS(SELECT 1 FROM public.meeting_ai_sessions a JOIN public.meeting_media_sessions s ON s.id=a.session_id JOIN public.knowledge_governance_policies p ON p.workspace_id=s.workspace_id WHERE a.session_id=sid AND a.speech_enabled AND p.public_ai_voice_allowed) THEN RAISE EXCEPTION 'Speech disabled' USING ERRCODE='55000';END IF;
 IF prior.id IS NULL THEN UPDATE public.meeting_ai_interactions SET voice_requested=voice WHERE id=rid;END IF;
 RETURN result;
END $$;
ALTER FUNCTION vaartiva_ai_work(uuid,uuid,integer,uuid,uuid,text,text,jsonb,jsonb) RENAME TO vaartiva_ai_text_work;
REVOKE ALL ON FUNCTION vaartiva_ai_text_work(uuid,uuid,integer,uuid,uuid,text,text,jsonb,jsonb) FROM vaartiva_app;
CREATE FUNCTION vaartiva_ai_work(sid uuid,dispatch uuid,gen integer,owner uuid,rid uuid,op text,content text,refs jsonb,usage_data jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE r public.meeting_ai_interactions;result jsonb;
BEGIN
 PERFORM id FROM public.meeting_media_sessions WHERE id=sid FOR UPDATE;
 IF NOT EXISTS(SELECT 1 FROM public.meeting_ai_sessions a JOIN public.meeting_media_sessions s ON s.id=a.session_id WHERE a.session_id=sid AND a.generation=gen AND a.dispatch_id=dispatch AND a.owner_token=owner AND a.status='CONNECTED' AND a.lease_until>clock_timestamp() AND s.ended_at IS NULL AND public.vaartiva_meeting_role(s.meeting_id) IN ('HOST','CO_HOST')) THEN RAISE EXCEPTION 'Ownership lost' USING ERRCODE='55000';END IF;
 SELECT * INTO r FROM public.meeting_ai_interactions WHERE id=rid AND session_id=sid;
 IF r.status='SPEAKING' THEN
 IF NOT public.vaartiva_ai_voice_gate(sid,rid,gen,dispatch,owner) THEN UPDATE public.meeting_ai_interactions SET status='COMPLETED',audio_state='UNAVAILABLE' WHERE id=rid;RETURN NULL;END IF;
 IF op='check' THEN RETURN jsonb_build_object('id',rid,'sources',r.sources);END IF;
 RETURN NULL;
 END IF;
 IF op='claim' AND EXISTS(SELECT 1 FROM public.meeting_ai_interactions WHERE session_id=sid AND status='SPEAKING') THEN RETURN NULL;END IF;
 result:=public.vaartiva_ai_text_work(sid,dispatch,gen,owner,rid,op,content,refs,usage_data);
 IF op='fail' AND result IS NOT NULL THEN UPDATE public.meeting_ai_interactions SET response=NULL WHERE id=rid;END IF;
 IF op='claim' AND result IS NOT NULL THEN RETURN result||jsonb_build_object('voiceRequested',(SELECT voice_requested FROM public.meeting_ai_interactions WHERE id=(result->>'id')::uuid));END IF;
 IF op='complete' AND result IS NOT NULL AND r.voice_requested THEN
 IF public.vaartiva_ai_voice_gate(sid,rid,gen,dispatch,owner) THEN UPDATE public.meeting_ai_interactions SET status='SPEAKING',audio_state='READY',usage=COALESCE(usage,'{}'::jsonb)||jsonb_build_object('ttsRequestedCharacters',length(response)) WHERE id=rid;RETURN result||jsonb_build_object('speak',true);
 ELSE UPDATE public.meeting_ai_interactions SET audio_state='UNAVAILABLE' WHERE id=rid;END IF;
 END IF;
 RETURN result;
END $$;
CREATE FUNCTION vaartiva_ai_voice_finish(sid uuid,rid uuid,gen integer,owner uuid,failed boolean) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 PERFORM id FROM public.meeting_media_sessions WHERE id=sid FOR UPDATE;
 IF NOT EXISTS(SELECT 1 FROM public.meeting_ai_sessions WHERE session_id=sid AND generation=gen AND owner_token=owner) THEN RETURN false;END IF;
 UPDATE public.meeting_ai_interactions SET status='COMPLETED',audio_state=CASE WHEN failed THEN 'FAILED' ELSE 'COMPLETED' END,updated_at=clock_timestamp() WHERE id=rid AND session_id=sid AND generation=gen AND status='SPEAKING';RETURN FOUND;
END $$;
ALTER FUNCTION vaartiva_ai_cancel(uuid,uuid) RENAME TO vaartiva_ai_text_cancel;
REVOKE ALL ON FUNCTION vaartiva_ai_text_cancel(uuid,uuid) FROM vaartiva_app;
CREATE FUNCTION vaartiva_ai_cancel(sid uuid,rid uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE mid uuid;
BEGIN
 SELECT meeting_id INTO mid FROM public.meeting_media_sessions WHERE id=sid FOR UPDATE;
 IF public.vaartiva_meeting_role(mid) IS NULL THEN RAISE EXCEPTION 'Request unavailable' USING ERRCODE='42501';END IF;
 UPDATE public.meeting_ai_interactions SET status='CANCELLED',audio_state='CANCELLED' WHERE id=rid AND session_id=sid AND status='SPEAKING' AND (requester_id=public.vaartiva_registered_user_id() OR public.vaartiva_meeting_role(mid) IN ('HOST','CO_HOST'));
 IF FOUND THEN INSERT INTO public.access_audits(workspace_id,meeting_id,actor_user_id,action,target_type,target_id,request_id) SELECT workspace_id,mid,public.vaartiva_registered_user_id(),'ai.request.cancelled','ai_interaction',rid,rid FROM public.meeting_media_sessions WHERE id=sid; RETURN true;END IF;RETURN public.vaartiva_ai_text_cancel(sid,rid);
END $$;
CREATE FUNCTION vaartiva_ai_voice_end() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.ended_at IS NOT NULL THEN UPDATE public.meeting_ai_interactions SET status='CANCELLED',audio_state='CANCELLED' WHERE session_id=NEW.id AND status='SPEAKING';END IF;RETURN NEW;
END $$;
CREATE TRIGGER ai_voice_end AFTER UPDATE OF ended_at ON meeting_media_sessions FOR EACH ROW EXECUTE FUNCTION vaartiva_ai_voice_end();
REVOKE ALL ON FUNCTION vaartiva_ai_voice_policy_guard(),vaartiva_ai_voice_end(),vaartiva_ai_speech_status(uuid),vaartiva_ai_speech_decide(uuid,text,text,uuid,bigint),vaartiva_ai_set_speech(uuid,boolean),vaartiva_ai_voice_gate(uuid,uuid,integer,uuid,uuid),vaartiva_ai_enqueue_voice(uuid,uuid,text,boolean),vaartiva_ai_work(uuid,uuid,integer,uuid,uuid,text,text,jsonb,jsonb),vaartiva_ai_voice_finish(uuid,uuid,integer,uuid,boolean),vaartiva_ai_cancel(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_ai_speech_status(uuid),vaartiva_ai_speech_decide(uuid,text,text,uuid,bigint),vaartiva_ai_set_speech(uuid,boolean),vaartiva_ai_voice_gate(uuid,uuid,integer,uuid,uuid),vaartiva_ai_enqueue_voice(uuid,uuid,text,boolean),vaartiva_ai_work(uuid,uuid,integer,uuid,uuid,text,text,jsonb,jsonb),vaartiva_ai_voice_finish(uuid,uuid,integer,uuid,boolean),vaartiva_ai_cancel(uuid,uuid) TO vaartiva_app;

-- Enrich the existing checked views; the private implementations retain their ACL.
ALTER FUNCTION vaartiva_ai_view(uuid) RENAME TO vaartiva_ai_text_view;
REVOKE ALL ON FUNCTION vaartiva_ai_text_view(uuid) FROM vaartiva_app;
CREATE FUNCTION vaartiva_ai_view(sid uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE result jsonb;
BEGIN
 result:=public.vaartiva_ai_text_view(sid);
 IF result->>'state'='CONNECTED' AND EXISTS(SELECT 1 FROM public.meeting_ai_interactions WHERE session_id=sid AND status='SPEAKING' AND audio_state='SPEAKING') THEN result:=jsonb_set(result,'{state}','"SPEAKING"');END IF;
 IF result->>'state'='CONNECTED' AND EXISTS(SELECT 1 FROM public.meeting_ai_interactions WHERE session_id=sid AND status='SPEAKING' AND audio_state='READY') THEN result:=jsonb_set(result,'{state}','"PROCESSING"');END IF;
 RETURN result||jsonb_build_object('speechEnabled',COALESCE((SELECT speech_enabled FROM public.meeting_ai_sessions WHERE session_id=sid),false));
END $$;
ALTER FUNCTION vaartiva_ai_history(uuid,timestamptz,uuid) RENAME TO vaartiva_ai_text_history;
REVOKE ALL ON FUNCTION vaartiva_ai_text_history(uuid,timestamptz,uuid) FROM vaartiva_app;
CREATE FUNCTION vaartiva_ai_history(sid uuid,before_time timestamptz,before_id uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE result jsonb;
BEGIN
 result:=public.vaartiva_ai_text_history(sid,before_time,before_id);
 RETURN COALESCE((SELECT jsonb_agg(value||jsonb_build_object(
 'voiceRequested',r.voice_requested,
 'response',CASE WHEN value->>'status' IN ('FAILED','CANCELLED') AND r.audio_state='NONE' THEN NULL::jsonb ELSE value->'response' END,
 'status',CASE WHEN r.status='SPEAKING' AND NOT live.allowed THEN 'COMPLETED' ELSE value->>'status' END,
 'audioState',CASE WHEN r.status='SPEAKING' AND NOT live.allowed THEN 'UNAVAILABLE' ELSE r.audio_state END) ORDER BY n)
 FROM jsonb_array_elements(result) WITH ORDINALITY e(value,n)
 JOIN public.meeting_ai_interactions r ON r.id=(value->>'id')::uuid
 CROSS JOIN LATERAL (SELECT EXISTS(SELECT 1 FROM public.meeting_ai_sessions a JOIN public.meeting_media_sessions ms ON ms.id=a.session_id JOIN public.knowledge_governance_policies p ON p.workspace_id=ms.workspace_id WHERE a.session_id=sid AND a.generation=r.generation AND a.status='CONNECTED' AND a.lease_until>clock_timestamp() AND a.speech_enabled AND p.public_ai_allowed AND p.public_ai_voice_allowed AND p.version=a.policy_version) AS allowed) live),'[]'::jsonb);
END $$;
-- Unknown or revoked RTC identities never become an implicit public audience.
CREATE FUNCTION vaartiva_ai_voice_audience(sid uuid,rid uuid,gen integer,dispatch uuid,owner uuid,identities text[]) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT public.vaartiva_ai_voice_gate(sid,rid,gen,dispatch,owner)
 AND EXISTS(SELECT 1 FROM public.meeting_ai_interactions WHERE id=rid AND session_id=sid AND status='SPEAKING')
 AND cardinality(identities) BETWEEN 1 AND 200
 AND NOT EXISTS(SELECT 1 FROM unnest(identities) identity WHERE identity IS NULL OR identity NOT IN (
 SELECT 'ai_'||sid::text||'_'||gen::text
 UNION SELECT 'transcription_'||sid::text
 UNION SELECT 'r_'||mp.id::text FROM public.meeting_participants mp JOIN public.workspace_members m ON m.id=mp.workspace_member_id AND m.removed_at IS NULL JOIN public.users u ON u.id=m.user_id AND u.lifecycle_state='ACTIVE' JOIN public.meeting_media_sessions s ON s.meeting_id=mp.meeting_id WHERE s.id=sid
 UNION SELECT 'a_'||a.id::text FROM public.admission_requests a JOIN public.meeting_media_sessions s ON s.meeting_id=a.meeting_id WHERE s.id=sid AND a.status='ADMITTED' AND a.expires_at>clock_timestamp() AND a.occurrence_id IS NOT DISTINCT FROM s.occurrence_id
 UNION SELECT 'g_'||g.id::text FROM public.guest_identities g JOIN public.meeting_media_sessions s ON s.meeting_id=g.meeting_id WHERE s.id=sid AND g.status='ADMITTED' AND g.expires_at>clock_timestamp() AND g.occurrence_id IS NOT DISTINCT FROM s.occurrence_id
 ))
$$;
-- Stop/replacement is fenced before RTC removal, including a response already speaking.
CREATE FUNCTION vaartiva_ai_voice_session_stop() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.status<>'CONNECTED' OR NEW.generation<>OLD.generation OR NOT NEW.speech_enabled THEN
 UPDATE public.meeting_ai_interactions SET status='COMPLETED',audio_state='CANCELLED',updated_at=clock_timestamp() WHERE session_id=NEW.session_id AND status='SPEAKING';
 END IF;RETURN NEW;
END $$;
CREATE TRIGGER ai_voice_session_stop AFTER UPDATE ON meeting_ai_sessions FOR EACH ROW EXECUTE FUNCTION vaartiva_ai_voice_session_stop();
ALTER FUNCTION vaartiva_ai_retention(integer) RENAME TO vaartiva_ai_text_retention;
REVOKE ALL ON FUNCTION vaartiva_ai_text_retention(integer) FROM vaartiva_app,vaartiva_privacy;
CREATE FUNCTION vaartiva_ai_retention(batch integer) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 UPDATE public.meeting_ai_interactions r SET status='COMPLETED',audio_state='UNAVAILABLE',updated_at=clock_timestamp() WHERE status='SPEAKING' AND NOT EXISTS(SELECT 1 FROM public.meeting_ai_sessions a WHERE a.session_id=r.session_id AND a.generation=r.generation AND a.status='CONNECTED' AND a.lease_until>clock_timestamp());
 RETURN public.vaartiva_ai_text_retention(batch);
END $$;
REVOKE ALL ON FUNCTION vaartiva_ai_view(uuid),vaartiva_ai_history(uuid,timestamptz,uuid),vaartiva_ai_voice_audience(uuid,uuid,integer,uuid,uuid,text[]),vaartiva_ai_voice_session_stop(),vaartiva_ai_retention(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_ai_view(uuid),vaartiva_ai_history(uuid,timestamptz,uuid),vaartiva_ai_voice_audience(uuid,uuid,integer,uuid,uuid,text[]) TO vaartiva_app;

GRANT EXECUTE ON FUNCTION vaartiva_ai_retention(integer) TO vaartiva_privacy;
CREATE FUNCTION vaartiva_ai_partial(sid uuid,dispatch uuid,gen integer,owner uuid,rid uuid,revision integer,content text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE current jsonb;r public.meeting_ai_interactions;
BEGIN
 current:=public.vaartiva_ai_work(sid,dispatch,gen,owner,rid,'check',NULL,'[]'::jsonb,NULL);
 IF current IS NULL THEN RETURN false;END IF;
 SELECT * INTO r FROM public.meeting_ai_interactions WHERE id=rid AND session_id=sid;
 IF r.status<>'GENERATING' OR NOT public.vaartiva_ai_refs_current(sid,r.sources) THEN RETURN false;END IF;
 IF revision IS NULL OR revision<1 OR revision>1024 OR content IS NULL OR octet_length(content)>32000 OR length(btrim(content))=0 OR content ~ '[\x01-\x08\x0B\x0C\x0E-\x1F\x7F]' THEN RAISE EXCEPTION 'Invalid response fragment' USING ERRCODE='22023';END IF;
 IF revision=r.response_revision THEN RETURN content IS NOT DISTINCT FROM r.response;END IF;
 IF revision<>r.response_revision+1 OR left(content,length(COALESCE(r.response,'')))<>COALESCE(r.response,'') THEN RETURN false;END IF;
 UPDATE public.meeting_ai_interactions SET response=content,response_revision=revision,updated_at=clock_timestamp() WHERE id=rid;RETURN true;
END $$;
REVOKE ALL ON FUNCTION vaartiva_ai_partial(uuid,uuid,integer,uuid,uuid,integer,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_ai_partial(uuid,uuid,integer,uuid,uuid,integer,text) TO vaartiva_app;
ALTER TABLE meeting_ai_sessions DROP CONSTRAINT meeting_ai_sessions_status_check;
ALTER TABLE meeting_ai_sessions ADD CONSTRAINT meeting_ai_sessions_status_check CHECK(status IN ('REQUESTED','DISPATCHING','CONNECTED','STOPPING','STOPPED','FAILED'));
ALTER FUNCTION vaartiva_request_ai(uuid,uuid,boolean) RENAME TO vaartiva_request_ai_before_voice;
REVOKE ALL ON FUNCTION vaartiva_request_ai_before_voice(uuid,uuid,boolean) FROM vaartiva_app;
CREATE FUNCTION vaartiva_request_ai(sid uuid,rid uuid,enabled boolean) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE a public.meeting_ai_sessions;result jsonb;
BEGIN
 PERFORM id FROM public.meeting_media_sessions WHERE id=sid FOR UPDATE;
 SELECT * INTO a FROM public.meeting_ai_sessions WHERE session_id=sid;
 IF enabled AND a.status='STOPPING' THEN RAISE EXCEPTION 'Media removal is pending' USING ERRCODE='55000';END IF;
 result:=public.vaartiva_request_ai_before_voice(sid,rid,enabled);
 IF NOT enabled AND a.owner_token IS NOT NULL AND a.status IN ('CONNECTED','DISPATCHING','STOPPING') THEN UPDATE public.meeting_ai_sessions SET status='STOPPING' WHERE session_id=sid;END IF;
 RETURN public.vaartiva_ai_view(sid);
END $$;
CREATE FUNCTION vaartiva_ai_removed(sid uuid,gen integer,dispatch uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 PERFORM id FROM public.meeting_media_sessions WHERE id=sid FOR UPDATE;
 IF NOT EXISTS(SELECT 1 FROM public.meeting_media_sessions s WHERE s.id=sid AND public.vaartiva_meeting_role(s.meeting_id) IN ('HOST','CO_HOST')) THEN RAISE EXCEPTION 'Assistant unavailable' USING ERRCODE='42501';END IF;
 UPDATE public.meeting_ai_sessions SET status='STOPPED',updated_at=clock_timestamp() WHERE session_id=sid AND generation=gen AND dispatch_id=dispatch AND status='STOPPING';RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION vaartiva_request_ai(uuid,uuid,boolean),vaartiva_ai_removed(uuid,integer,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_request_ai(uuid,uuid,boolean),vaartiva_ai_removed(uuid,integer,uuid) TO vaartiva_app;
CREATE FUNCTION vaartiva_ai_voice_started(sid uuid,rid uuid,gen integer,dispatch uuid,owner uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 PERFORM id FROM public.meeting_media_sessions WHERE id=sid FOR UPDATE;
 IF NOT public.vaartiva_ai_voice_gate(sid,rid,gen,dispatch,owner) THEN RETURN false;END IF;
 UPDATE public.meeting_ai_interactions SET audio_state='SPEAKING' WHERE id=rid AND session_id=sid AND status='SPEAKING' AND audio_state='READY';
 IF FOUND THEN INSERT INTO public.access_audits(workspace_id,meeting_id,actor_user_id,action,target_type,target_id,request_id) SELECT workspace_id,meeting_id,public.vaartiva_registered_user_id(),'ai.speech.started','ai_interaction',rid,rid FROM public.meeting_media_sessions WHERE id=sid;END IF;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION vaartiva_ai_voice_started(uuid,uuid,integer,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_ai_voice_started(uuid,uuid,integer,uuid,uuid) TO vaartiva_app;
CREATE FUNCTION vaartiva_ai_voice_control(sid uuid,rid uuid,gen integer,dispatch uuid,owner uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.meeting_ai_sessions a JOIN public.meeting_media_sessions s ON s.id=a.session_id JOIN public.meeting_ai_interactions r ON r.session_id=a.session_id WHERE a.session_id=sid AND r.id=rid AND r.generation=gen AND a.generation=gen AND a.dispatch_id=dispatch AND a.owner_token=owner AND public.vaartiva_meeting_role(s.meeting_id) IN ('HOST','CO_HOST')) AND NOT EXISTS(SELECT 1 FROM public.meeting_ai_interactions WHERE session_id=sid AND status='SPEAKING' AND id<>rid)
$$;
REVOKE ALL ON FUNCTION vaartiva_ai_voice_control(uuid,uuid,integer,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_ai_voice_control(uuid,uuid,integer,uuid,uuid) TO vaartiva_app;
-- Snapshots are incomplete until final commit. All terminal paths (including
-- host stop, meeting end, replacement and maintenance) remove incomplete text.
CREATE FUNCTION vaartiva_ai_clear_incomplete() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.status IN ('FAILED','CANCELLED') AND NEW.audio_state='NONE' AND NEW.response IS NOT NULL THEN
 UPDATE public.meeting_ai_interactions SET response=NULL WHERE id=NEW.id;
 END IF;RETURN NEW;
END $$;
CREATE TRIGGER ai_clear_incomplete AFTER UPDATE OF status ON meeting_ai_interactions FOR EACH ROW EXECUTE FUNCTION vaartiva_ai_clear_incomplete();
REVOKE ALL ON FUNCTION vaartiva_ai_clear_incomplete() FROM PUBLIC;
COMMIT;

BEGIN;
-- Owner approval: purpose implementation and synthetic local fixtures only.
-- No default approval, real listening, transcript interpretation or provider activation.
ALTER TABLE knowledge_governance_policies ADD COLUMN keyword_activation_allowed boolean NOT NULL DEFAULT false, ADD COLUMN proactive_facilitation_allowed boolean NOT NULL DEFAULT false;
ALTER TABLE meeting_processing_consents DROP CONSTRAINT meeting_processing_consents_purpose_check;
ALTER TABLE meeting_processing_consents ADD CONSTRAINT meeting_processing_consents_purpose_check CHECK(purpose IN ('LIVE_TRANSCRIPTION','TRANSCRIPT_INDEXING','AI_SPEECH','PUBLIC_AI_CONTEXT','KEYWORD_ACTIVATION','PROACTIVE_FACILITATION'));
ALTER TABLE meeting_ai_sessions ADD COLUMN proactive_enabled boolean NOT NULL DEFAULT false, ADD COLUMN keyword_enabled boolean NOT NULL DEFAULT false, ADD COLUMN facilitation_revision integer NOT NULL DEFAULT 1 CHECK(facilitation_revision>0), ADD COLUMN last_proactive_at timestamptz;
ALTER TABLE meeting_ai_interactions ADD COLUMN invocation_kind text NOT NULL DEFAULT 'EXPLICIT' CHECK(invocation_kind IN ('EXPLICIT','PROACTIVE','KEYWORD')), ADD COLUMN invocation_key text UNIQUE, ADD COLUMN source_suggestion_id uuid, ADD COLUMN source_track_id uuid, ADD COLUMN consent_sequence bigint;
CREATE FUNCTION vaartiva_facilitation_policy_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF (NEW.keyword_activation_allowed IS DISTINCT FROM OLD.keyword_activation_allowed OR NEW.proactive_facilitation_allowed IS DISTINCT FROM OLD.proactive_facilitation_allowed) AND NEW.version=OLD.version THEN RAISE EXCEPTION 'New purpose policy requires new version' USING ERRCODE='23514';END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER facilitation_policy_guard BEFORE UPDATE ON knowledge_governance_policies FOR EACH ROW EXECUTE FUNCTION vaartiva_facilitation_policy_guard();
CREATE OR REPLACE FUNCTION vaartiva_processing_policy_allows(w uuid,p text,v text) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.knowledge_governance_policies policy WHERE policy.workspace_id=w AND policy.version=v
 AND CASE WHEN p='LIVE_TRANSCRIPTION' THEN policy.live_transcription_allowed OR policy.transcript_indexing_allowed
 WHEN p='TRANSCRIPT_INDEXING' THEN policy.transcript_indexing_allowed
 WHEN p='PUBLIC_AI_CONTEXT' THEN policy.transcript_ai_context_allowed AND policy.public_ai_allowed
 WHEN p='KEYWORD_ACTIVATION' THEN policy.keyword_activation_allowed
 WHEN p='PROACTIVE_FACILITATION' THEN policy.proactive_facilitation_allowed ELSE false END)
$$;
CREATE OR REPLACE FUNCTION vaartiva_decide_processing_consent(s uuid,p text,d text,v text,r uuid,expected bigint) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE session public.meeting_media_sessions; prior public.meeting_processing_consents;
 current_decision public.meeting_processing_consents; result uuid;
 u uuid:=public.vaartiva_registered_user_id(); g uuid:=public.vaartiva_guest_id();
BEGIN
 IF s IS NULL OR p IS NULL OR p NOT IN ('LIVE_TRANSCRIPTION','TRANSCRIPT_INDEXING','PUBLIC_AI_CONTEXT','KEYWORD_ACTIVATION','PROACTIVE_FACILITATION')
 OR d IS NULL OR d NOT IN ('GRANTED','DENIED','WITHDRAWN') OR v IS NULL
 OR v!~'^APPROVED-[A-Za-z0-9._-]{1,90}$' OR r IS NULL OR expected IS NULL OR expected<0
 THEN RAISE EXCEPTION 'Invalid consent command' USING ERRCODE='22023'; END IF;
 SELECT * INTO session FROM public.meeting_media_sessions WHERE id=s FOR UPDATE;
 IF NOT FOUND OR session.ended_at IS NOT NULL OR (u IS NULL AND g IS NULL)
 OR (u IS NOT NULL AND public.vaartiva_meeting_role(session.meeting_id) IS NULL
     AND NOT EXISTS(SELECT 1 FROM public.vaartiva_media_credential_state(session.meeting_id) actor WHERE actor.session_id=s))
 OR (g IS NOT NULL AND (p<>'LIVE_TRANSCRIPTION' OR NOT EXISTS(
   SELECT 1 FROM public.vaartiva_media_credential_state(session.meeting_id) actor
   WHERE actor.session_id=s AND actor.identity='g_'||g::text)))
 THEN RAISE EXCEPTION 'Consent unavailable' USING ERRCODE='42501'; END IF;
 SELECT * INTO prior FROM public.meeting_processing_consents
 WHERE session_id=s AND user_id IS NOT DISTINCT FROM u AND guest_id IS NOT DISTINCT FROM g AND request_id=r;
 IF FOUND THEN
  IF (prior.purpose,prior.decision,prior.policy_version) IS DISTINCT FROM(p,d,v)
  THEN RAISE EXCEPTION 'Consent request conflict' USING ERRCODE='55000'; END IF;
  RETURN prior.id;
 END IF;
 SELECT * INTO current_decision FROM public.meeting_processing_consents
 WHERE session_id=s AND user_id IS NOT DISTINCT FROM u AND guest_id IS NOT DISTINCT FROM g AND purpose=p
 ORDER BY sequence DESC LIMIT 1;
 IF COALESCE(current_decision.sequence,0)<>expected
 THEN RAISE EXCEPTION 'Consent revision changed' USING ERRCODE='40001'; END IF;
 IF current_decision.decision=d AND current_decision.policy_version=v THEN RETURN current_decision.id; END IF;
 IF d='WITHDRAWN' AND COALESCE(current_decision.decision,'UNKNOWN')<>'GRANTED'
 THEN RAISE EXCEPTION 'Consent was not granted' USING ERRCODE='55000'; END IF;
 IF d='GRANTED' AND NOT public.vaartiva_processing_policy_allows(session.workspace_id,p,v)
 THEN RAISE EXCEPTION 'Approved policy required' USING ERRCODE='55000'; END IF;
 INSERT INTO public.meeting_processing_consents(session_id,user_id,guest_id,purpose,decision,previous_decision,policy_version,request_id)
 VALUES(s,u,g,p,d,COALESCE(current_decision.decision,'UNKNOWN'),v,r) RETURNING id INTO result;
 IF p IN ('LIVE_TRANSCRIPTION','TRANSCRIPT_INDEXING') THEN UPDATE public.meeting_knowledge_indexing SET revision=revision+1,updated_at=clock_timestamp() WHERE session_id=s;END IF;
 INSERT INTO public.access_audits(workspace_id,meeting_id,actor_user_id,actor_guest_id,action,target_type,target_id,request_id,resulting_value)
 VALUES(session.workspace_id,session.meeting_id,u,g,'knowledge.consent.decided','knowledge',result,r,p||':'||d);
 RETURN result;
END $$;
CREATE FUNCTION vaartiva_facilitation_granted(sid uuid,u uuid,p text) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT COALESCE((SELECT c.decision='GRANTED' AND c.policy_version=k.version AND public.vaartiva_processing_policy_allows(s.workspace_id,p,k.version)
 FROM public.meeting_media_sessions s JOIN public.knowledge_governance_policies k ON k.workspace_id=s.workspace_id
 JOIN public.meeting_processing_consents c ON c.session_id=s.id AND c.user_id=u AND c.purpose=p
 WHERE s.id=sid AND s.ended_at IS NULL ORDER BY c.sequence DESC LIMIT 1),false)
$$;
CREATE FUNCTION vaartiva_keyword_track_allowed(sid uuid,track uuid,u uuid,consent bigint) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.meeting_audio_tracks t JOIN public.meeting_ai_sessions a ON a.session_id=t.session_id
 JOIN public.meeting_connections c ON c.session_id=t.session_id AND c.identity=t.identity
 WHERE t.id=track AND t.session_id=sid AND t.user_id=u AND t.ended_at IS NULL AND NOT t.muted
 AND t.observed_at>clock_timestamp()-interval '3 seconds' AND c.status='ACTIVE' AND c.revision=t.connection_revision AND c.lease_until>clock_timestamp()
 AND a.keyword_enabled AND public.vaartiva_facilitation_granted(sid,u,'KEYWORD_ACTIVATION')
 AND consent=(SELECT sequence FROM public.meeting_processing_consents WHERE session_id=sid AND user_id=u AND purpose='KEYWORD_ACTIVATION' ORDER BY sequence DESC LIMIT 1))
$$;
CREATE FUNCTION vaartiva_keyword_authorized(sid uuid,track uuid,consent bigint) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT public.vaartiva_keyword_track_allowed(sid,track,public.vaartiva_registered_user_id(),consent)
$$;
ALTER TABLE private_assistant_messages ADD COLUMN keyword_session_id uuid, ADD COLUMN keyword_track_id uuid, ADD COLUMN keyword_consent_sequence bigint;
REVOKE ALL ON FUNCTION vaartiva_keyword_track_allowed(uuid,uuid,uuid,bigint),vaartiva_keyword_authorized(uuid,uuid,bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_keyword_authorized(uuid,uuid,bigint) TO vaartiva_app;
CREATE FUNCTION vaartiva_facilitation_status(sid uuid) RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v jsonb;a public.meeting_ai_sessions;k public.knowledge_governance_policies;s public.meeting_media_sessions;u uuid:=public.vaartiva_registered_user_id();
BEGIN
 v:=public.vaartiva_ai_view(sid);SELECT * INTO s FROM public.meeting_media_sessions WHERE id=sid;
 SELECT * INTO a FROM public.meeting_ai_sessions WHERE session_id=sid;SELECT * INTO k FROM public.knowledge_governance_policies WHERE workspace_id=s.workspace_id;
 RETURN jsonb_build_object('sessionId',sid,'meetingId',s.meeting_id,'workspaceId',s.workspace_id,'policyVersion',k.version,'notice',k.notice,
 'revision',COALESCE(a.facilitation_revision,1),'proactiveEnabled',COALESCE(a.proactive_enabled,false),'keywordEnabled',COALESCE(a.keyword_enabled,false),
 'proactiveAllowed',COALESCE(k.proactive_facilitation_allowed,false),'keywordAllowed',COALESCE(k.keyword_activation_allowed,false),
 'canManage',COALESCE(public.vaartiva_meeting_role(s.meeting_id)::text IN ('HOST','CO_HOST'),false),'ended',s.ended_at IS NOT NULL,
 'consents',(SELECT COALESCE(jsonb_object_agg(p,jsonb_build_object('decision',COALESCE(c.decision,'UNKNOWN'),'revision',COALESCE(c.sequence,0)::text)),'{}') FROM unnest(ARRAY['PROACTIVE_FACILITATION','KEYWORD_ACTIVATION']) p LEFT JOIN LATERAL(SELECT decision,sequence FROM public.meeting_processing_consents WHERE session_id=sid AND user_id=u AND purpose=p ORDER BY sequence DESC LIMIT 1)c ON true));
END $$;
CREATE FUNCTION vaartiva_set_facilitation(sid uuid,rev integer,proactive boolean,keyword boolean) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE s public.meeting_media_sessions;a public.meeting_ai_sessions;k public.knowledge_governance_policies;
BEGIN
 SELECT * INTO s FROM public.meeting_media_sessions WHERE id=sid FOR UPDATE;
 IF s.id IS NULL OR s.ended_at IS NOT NULL OR COALESCE(public.vaartiva_meeting_role(s.meeting_id)::text,'') NOT IN ('HOST','CO_HOST') THEN RAISE EXCEPTION 'Unavailable' USING ERRCODE='42501';END IF;
 SELECT * INTO a FROM public.meeting_ai_sessions WHERE session_id=sid FOR UPDATE;
 SELECT * INTO k FROM public.knowledge_governance_policies WHERE workspace_id=s.workspace_id;
 IF a.session_id IS NULL OR a.facilitation_revision IS DISTINCT FROM rev OR proactive IS NULL OR keyword IS NULL OR (proactive AND NOT k.proactive_facilitation_allowed) OR (keyword AND NOT k.keyword_activation_allowed) THEN RAISE EXCEPTION 'Policy or revision changed' USING ERRCODE='55000';END IF;
 UPDATE public.meeting_ai_sessions SET proactive_enabled=proactive,keyword_enabled=keyword,facilitation_revision=facilitation_revision+1 WHERE session_id=sid;
 UPDATE public.meeting_ai_interactions SET status='CANCELLED',audio_state=CASE WHEN voice_requested THEN 'CANCELLED' ELSE 'NONE' END,response=NULL WHERE session_id=sid AND status IN ('QUEUED','GENERATING','SPEAKING') AND ((invocation_kind='PROACTIVE' AND NOT proactive) OR (invocation_kind='KEYWORD' AND NOT keyword));
 RETURN public.vaartiva_facilitation_status(sid);
END $$;
CREATE FUNCTION vaartiva_facilitation_current(sid uuid,rid uuid) RETURNS boolean
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE r public.meeting_ai_interactions;s public.meeting_media_sessions;a public.meeting_ai_sessions;f public.facilitator_suggestions;t public.meeting_audio_tracks;
BEGIN
 SELECT * INTO r FROM public.meeting_ai_interactions WHERE id=rid AND session_id=sid;
 IF r.id IS NULL THEN RETURN false;END IF;IF r.invocation_kind='EXPLICIT' THEN RETURN true;END IF;
 SELECT * INTO s FROM public.meeting_media_sessions WHERE id=sid;
 SELECT * INTO a FROM public.meeting_ai_sessions WHERE session_id=sid;
 IF s.ended_at IS NOT NULL OR a.policy_version IS DISTINCT FROM (SELECT version FROM public.knowledge_governance_policies WHERE workspace_id=s.workspace_id) THEN RETURN false;END IF;
 IF r.invocation_kind='KEYWORD' THEN
  SELECT * INTO t FROM public.meeting_audio_tracks WHERE id=r.source_track_id AND session_id=sid AND user_id=r.requester_id AND ended_at IS NULL AND NOT muted AND observed_at>clock_timestamp()-interval '3 seconds';
  RETURN COALESCE(a.keyword_enabled,false) AND t.id IS NOT NULL AND public.vaartiva_facilitation_granted(sid,r.requester_id,'KEYWORD_ACTIVATION')
   AND r.consent_sequence=(SELECT sequence FROM public.meeting_processing_consents WHERE session_id=sid AND user_id=r.requester_id AND purpose='KEYWORD_ACTIVATION' ORDER BY sequence DESC LIMIT 1)
   AND EXISTS(SELECT 1 FROM public.meeting_connections c WHERE c.session_id=sid AND c.identity=t.identity AND c.revision=t.connection_revision AND c.status='ACTIVE' AND c.lease_until>clock_timestamp());
 END IF;
 IF EXISTS(SELECT 1 FROM public.meeting_ai_interactions WHERE session_id=sid AND status='QUEUED' AND invocation_kind<>'PROACTIVE') THEN RETURN false;END IF;
 IF NOT COALESCE(a.proactive_enabled,false) OR NOT EXISTS(SELECT 1 FROM public.meetings WHERE id=s.meeting_id AND status='IN_PROGRESS') THEN RETURN false;END IF;
 IF EXISTS(SELECT 1 FROM public.guest_identities WHERE meeting_id=s.meeting_id AND status='ADMITTED' AND expires_at>clock_timestamp() AND occurrence_id IS NOT DISTINCT FROM s.occurrence_id) THEN RETURN false;END IF;
 IF EXISTS(SELECT 1 FROM (
  SELECT m.user_id FROM public.meeting_participants p JOIN public.workspace_members m ON m.id=p.workspace_member_id AND m.removed_at IS NULL WHERE p.meeting_id=s.meeting_id
  UNION SELECT ar.user_id FROM public.admission_requests ar WHERE ar.meeting_id=s.meeting_id AND ar.status='ADMITTED' AND ar.expires_at>clock_timestamp() AND ar.occurrence_id IS NOT DISTINCT FROM s.occurrence_id
 ) audience WHERE NOT public.vaartiva_facilitation_granted(sid,audience.user_id,'PROACTIVE_FACILITATION')) THEN RETURN false;END IF;
 SELECT * INTO f FROM public.facilitator_suggestions WHERE id=r.source_suggestion_id AND meeting_id=s.meeting_id AND occurrence_id IS NOT DISTINCT FROM s.occurrence_id AND status='AVAILABLE' AND expires_at>clock_timestamp();
 IF f.id IS NULL THEN RETURN false;END IF;
 IF f.source_kind='agenda' THEN RETURN EXISTS(SELECT 1 FROM public.agenda_items i JOIN public.meeting_agendas g ON g.id=i.agenda_id WHERE i.id=f.source_id AND i.meeting_id=s.meeting_id AND g.occurrence_id IS NOT DISTINCT FROM s.occurrence_id AND g.revision=f.source_revision AND i.updated_at=f.source_updated_at AND i.status='IN_PROGRESS');END IF;
 RETURN EXISTS(SELECT 1 FROM public.meeting_decisions d WHERE d.id=f.source_id AND d.meeting_id=s.meeting_id AND d.occurrence_id IS NOT DISTINCT FROM s.occurrence_id AND d.revision=f.source_revision AND d.updated_at=f.source_updated_at AND d.status IN ('PROPOSED','DEFERRED') AND d.archived_at IS NULL);
END $$;
CREATE FUNCTION vaartiva_enqueue_proactive(sid uuid,rid uuid,suggestion uuid) RETURNS uuid
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE s public.meeting_media_sessions;a public.meeting_ai_sessions;f public.facilitator_suggestions;q text;k text;
BEGIN
 SELECT * INTO s FROM public.meeting_media_sessions WHERE id=sid FOR UPDATE;
 IF s.id IS NULL OR COALESCE(public.vaartiva_meeting_role(s.meeting_id)::text,'') NOT IN ('HOST','CO_HOST') THEN RAISE EXCEPTION 'Unavailable' USING ERRCODE='42501';END IF;
 SELECT * INTO a FROM public.meeting_ai_sessions WHERE session_id=sid;
 IF NOT COALESCE(a.proactive_enabled,false) OR a.last_proactive_at>clock_timestamp()-interval '60 seconds' OR EXISTS(SELECT 1 FROM public.meeting_ai_interactions WHERE session_id=sid AND status IN ('QUEUED','GENERATING','SPEAKING')) THEN RETURN NULL;END IF;
 SELECT * INTO f FROM public.facilitator_suggestions WHERE id=suggestion AND recipient_id=public.vaartiva_registered_user_id() AND meeting_id=s.meeting_id AND occurrence_id IS NOT DISTINCT FROM s.occurrence_id;
 IF f.id IS NULL THEN RETURN NULL;END IF;
 k:='proactive:'||sid::text||':'||f.source_kind||':'||f.source_id::text||':'||f.source_revision::text;
 IF EXISTS(SELECT 1 FROM public.meeting_ai_interactions WHERE invocation_key=k) THEN RETURN NULL;END IF;
 q:=CASE WHEN f.source_kind='agenda' THEN 'An agenda item is in progress. Please review the current item before moving on.' ELSE 'A proposed or deferred decision awaits review. Please review the decision register; it is not a confirmed decision.' END;
 PERFORM public.vaartiva_ai_enqueue_voice(sid,rid,q,true);
 UPDATE public.meeting_ai_interactions SET invocation_kind='PROACTIVE',invocation_key=k,source_suggestion_id=suggestion WHERE id=rid;
 IF NOT public.vaartiva_facilitation_current(sid,rid) THEN DELETE FROM public.meeting_ai_interactions WHERE id=rid;RETURN NULL;END IF;
 UPDATE public.meeting_ai_sessions SET last_proactive_at=clock_timestamp() WHERE session_id=sid;
 RETURN rid;
END $$;
CREATE FUNCTION vaartiva_enqueue_keyword(sid uuid,rid uuid,track uuid,consent bigint,q text) RETURNS uuid
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE u uuid:=public.vaartiva_registered_user_id();prior public.meeting_ai_interactions;
BEGIN
 PERFORM id FROM public.meeting_media_sessions WHERE id=sid FOR UPDATE;
 SELECT * INTO prior FROM public.meeting_ai_interactions WHERE id=rid;
 IF prior.id IS NOT NULL THEN
  IF prior.session_id<>sid OR prior.requester_id<>u OR prior.prompt<>q OR prior.source_track_id IS DISTINCT FROM track OR prior.consent_sequence IS DISTINCT FROM consent OR prior.invocation_kind<>'KEYWORD' THEN RAISE EXCEPTION 'Activation conflict' USING ERRCODE='55000';END IF;
  RETURN rid;
 END IF;
 IF EXISTS(SELECT 1 FROM public.meeting_ai_interactions WHERE session_id=sid AND requester_id=u AND invocation_kind='KEYWORD' AND created_at>clock_timestamp()-interval '10 seconds') THEN RAISE EXCEPTION 'Activation cooldown' USING ERRCODE='54000';END IF;
 PERFORM public.vaartiva_ai_enqueue_voice(sid,rid,q,false);
 UPDATE public.meeting_ai_interactions SET invocation_kind='KEYWORD',invocation_key='keyword:'||rid::text,source_track_id=track,consent_sequence=consent WHERE id=rid;
 IF NOT public.vaartiva_facilitation_current(sid,rid) THEN RAISE EXCEPTION 'Activation unavailable' USING ERRCODE='55000';END IF;
 RETURN rid;
END $$;
ALTER FUNCTION vaartiva_ai_work(uuid,uuid,integer,uuid,uuid,text,text,jsonb,jsonb) RENAME TO vaartiva_ai_facilitation_base_work;
REVOKE ALL ON FUNCTION vaartiva_ai_facilitation_base_work(uuid,uuid,integer,uuid,uuid,text,text,jsonb,jsonb) FROM vaartiva_app;
CREATE FUNCTION vaartiva_ai_work(sid uuid,dispatch uuid,gen integer,owner uuid,rid uuid,op text,content text,refs jsonb,usage_data jsonb) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE result jsonb;r public.meeting_ai_interactions;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.meeting_ai_sessions a JOIN public.meeting_media_sessions s ON s.id=a.session_id WHERE a.session_id=sid AND a.generation=gen AND a.dispatch_id=dispatch AND a.owner_token=owner AND a.status='CONNECTED' AND a.lease_until>clock_timestamp() AND s.ended_at IS NULL AND public.vaartiva_meeting_role(s.meeting_id) IN ('HOST','CO_HOST')) THEN RAISE EXCEPTION 'Ownership lost' USING ERRCODE='55000';END IF;
 IF rid IS NOT NULL AND NOT public.vaartiva_facilitation_current(sid,rid) THEN
  UPDATE public.meeting_ai_interactions SET status='CANCELLED',audio_state='CANCELLED',response=NULL WHERE id=rid AND session_id=sid AND status IN ('QUEUED','GENERATING','SPEAKING');RETURN NULL;
 END IF;
 IF op='claim' AND EXISTS(SELECT 1 FROM public.meeting_ai_interactions WHERE session_id=sid AND status='QUEUED' AND invocation_kind<>'PROACTIVE') THEN
  UPDATE public.meeting_ai_interactions SET status='CANCELLED',audio_state='CANCELLED',response=NULL WHERE session_id=sid AND status='QUEUED' AND invocation_kind='PROACTIVE';
 END IF;
 result:=public.vaartiva_ai_facilitation_base_work(sid,dispatch,gen,owner,rid,op,content,refs,usage_data);
 IF op='claim' AND result IS NOT NULL THEN
  SELECT * INTO r FROM public.meeting_ai_interactions WHERE id=(result->>'id')::uuid;
  IF NOT public.vaartiva_facilitation_current(sid,r.id) THEN UPDATE public.meeting_ai_interactions SET status='CANCELLED',audio_state='CANCELLED',response=NULL WHERE id=r.id;RETURN NULL;END IF;
  IF r.invocation_kind='PROACTIVE' THEN RETURN result||jsonb_build_object('deterministicText',r.prompt,'invocationKind',r.invocation_kind);END IF;
  IF r.invocation_kind='KEYWORD' THEN RETURN result||jsonb_build_object('invocationKind',r.invocation_kind);END IF;
 END IF;
 RETURN result;
END $$;
ALTER FUNCTION vaartiva_ai_voice_gate(uuid,uuid,integer,uuid,uuid) RENAME TO vaartiva_ai_facilitation_base_voice_gate;
REVOKE ALL ON FUNCTION vaartiva_ai_facilitation_base_voice_gate(uuid,uuid,integer,uuid,uuid) FROM vaartiva_app;
CREATE FUNCTION vaartiva_ai_voice_gate(sid uuid,rid uuid,gen integer,dispatch uuid,owner uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT public.vaartiva_ai_facilitation_base_voice_gate(sid,rid,gen,dispatch,owner) AND public.vaartiva_facilitation_current(sid,rid)
$$;
CREATE FUNCTION vaartiva_facilitation_revoked() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.decision<>'GRANTED' AND NEW.purpose IN ('PROACTIVE_FACILITATION','KEYWORD_ACTIVATION') THEN
 IF NEW.purpose='KEYWORD_ACTIVATION' THEN DELETE FROM public.agent_executions e WHERE e.id IN(SELECT m.execution_id FROM public.private_assistant_messages m JOIN public.private_assistant_conversations c ON c.id=m.conversation_id WHERE m.keyword_session_id=NEW.session_id AND c.owner_id=NEW.user_id);END IF;
 UPDATE public.meeting_ai_interactions SET status='CANCELLED',audio_state='CANCELLED',response=NULL WHERE session_id=NEW.session_id AND status IN ('QUEUED','GENERATING','SPEAKING') AND ((NEW.purpose='PROACTIVE_FACILITATION' AND invocation_kind='PROACTIVE') OR (NEW.purpose='KEYWORD_ACTIVATION' AND invocation_kind='KEYWORD' AND requester_id=NEW.user_id));
 END IF;RETURN NULL;
END $$;
CREATE TRIGGER facilitation_revoked AFTER INSERT ON meeting_processing_consents FOR EACH ROW EXECUTE FUNCTION vaartiva_facilitation_revoked();
REVOKE ALL ON FUNCTION vaartiva_facilitation_policy_guard(),vaartiva_facilitation_granted(uuid,uuid,text),vaartiva_facilitation_status(uuid),vaartiva_set_facilitation(uuid,integer,boolean,boolean),vaartiva_facilitation_current(uuid,uuid),vaartiva_enqueue_proactive(uuid,uuid,uuid),vaartiva_enqueue_keyword(uuid,uuid,uuid,bigint,text),vaartiva_ai_work(uuid,uuid,integer,uuid,uuid,text,text,jsonb,jsonb),vaartiva_ai_voice_gate(uuid,uuid,integer,uuid,uuid),vaartiva_facilitation_revoked() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_facilitation_status(uuid),vaartiva_set_facilitation(uuid,integer,boolean,boolean),vaartiva_enqueue_proactive(uuid,uuid,uuid),vaartiva_enqueue_keyword(uuid,uuid,uuid,bigint,text),vaartiva_ai_work(uuid,uuid,integer,uuid,uuid,text,text,jsonb,jsonb),vaartiva_ai_voice_gate(uuid,uuid,integer,uuid,uuid) TO vaartiva_app;
COMMIT;

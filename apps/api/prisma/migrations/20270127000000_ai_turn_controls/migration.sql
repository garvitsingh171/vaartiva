BEGIN;
-- Transient audio is not persisted. Existing interactions carry recovery metadata.
ALTER TABLE meeting_ai_interactions
 ADD COLUMN state_version bigint NOT NULL DEFAULT 1,
 ADD COLUMN execution_stage varchar(16) NOT NULL DEFAULT 'QUEUED',
 ADD COLUMN deadline_at timestamptz(6) NOT NULL DEFAULT (clock_timestamp()+interval '90 seconds'),
 ADD COLUMN context_metadata jsonb NOT NULL DEFAULT '{}',
 ADD COLUMN stream_segments jsonb NOT NULL DEFAULT '[]' CHECK(jsonb_typeof(stream_segments)='array' AND jsonb_array_length(stream_segments)<=64),
 ADD COLUMN published_characters integer NOT NULL DEFAULT 0 CHECK(published_characters>=0);
UPDATE meeting_ai_interactions SET execution_stage=CASE status WHEN 'GENERATING' THEN 'LLM' WHEN 'SPEAKING' THEN 'TTS' WHEN 'QUEUED' THEN 'QUEUED' ELSE 'DONE' END,
 deadline_at=created_at+interval '90 seconds';
ALTER TABLE meeting_ai_interactions DROP CONSTRAINT meeting_ai_interactions_status_check;
ALTER TABLE meeting_ai_interactions ADD CONSTRAINT meeting_ai_interactions_status_check
 CHECK(status IN ('QUEUED','GENERATING','SPEAKING','COMPLETED','CANCELLED','FAILED','TIMED_OUT'));

CREATE FUNCTION vaartiva_ai_transition() RETURNS trigger LANGUAGE plpgsql
 SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF OLD.status IN ('COMPLETED','CANCELLED','FAILED','TIMED_OUT') AND NEW.status<>OLD.status
 THEN RAISE EXCEPTION 'Terminal AI turn is stable' USING ERRCODE='55000'; END IF;
 IF OLD.status='QUEUED' AND NEW.status NOT IN ('QUEUED','GENERATING','CANCELLED','FAILED','TIMED_OUT')
 OR OLD.status='GENERATING' AND NEW.status NOT IN ('GENERATING','SPEAKING','COMPLETED','CANCELLED','FAILED','TIMED_OUT')
 OR OLD.status='SPEAKING' AND NEW.status NOT IN ('SPEAKING','COMPLETED','CANCELLED','FAILED','TIMED_OUT')
 THEN RAISE EXCEPTION 'Invalid AI turn transition' USING ERRCODE='55000'; END IF;
 NEW.state_version:=OLD.state_version+1;
 NEW.updated_at:=clock_timestamp();
 IF NEW.status IN ('COMPLETED','CANCELLED','FAILED','TIMED_OUT') THEN NEW.execution_stage:='DONE'; END IF;
 IF NEW.status IN ('CANCELLED','FAILED','TIMED_OUT') AND OLD.status IN ('QUEUED','GENERATING') THEN NEW.response:=NULL; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER ai_turn_transition BEFORE UPDATE ON meeting_ai_interactions
 FOR EACH ROW EXECUTE FUNCTION vaartiva_ai_transition();

-- Replace the wrapper that temporarily completed a turn before starting speech.
-- Session locking serializes claim/completion/cancellation across API replicas.
CREATE OR REPLACE FUNCTION vaartiva_ai_work(sid uuid,dispatch uuid,gen integer,owner uuid,rid uuid,op text,content text,refs jsonb,usage_data jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE s public.meeting_media_sessions;a public.meeting_ai_sessions;r public.meeting_ai_interactions;voiced boolean;
BEGIN
 SELECT * INTO s FROM public.meeting_media_sessions WHERE id=sid FOR UPDATE;
 SELECT * INTO a FROM public.meeting_ai_sessions WHERE session_id=sid;
 IF s.id IS NULL OR s.ended_at IS NOT NULL OR COALESCE(public.vaartiva_meeting_role(s.meeting_id)::text,'') NOT IN ('HOST','CO_HOST')
 OR a.dispatch_id IS DISTINCT FROM dispatch OR a.generation IS DISTINCT FROM gen OR owner IS NULL
 OR a.owner_token IS DISTINCT FROM owner OR a.status IS DISTINCT FROM 'CONNECTED' OR a.lease_until<=clock_timestamp()
 OR NOT EXISTS(SELECT 1 FROM public.knowledge_governance_policies p WHERE p.workspace_id=s.workspace_id AND p.public_ai_allowed AND p.version=a.policy_version)
 THEN RAISE EXCEPTION 'AI ownership lost' USING ERRCODE='55000'; END IF;
 UPDATE public.meeting_ai_interactions SET status='TIMED_OUT',failure_code='TURN_TIMEOUT',audio_state=CASE WHEN voice_requested THEN 'CANCELLED' ELSE audio_state END
 WHERE session_id=sid AND status IN ('QUEUED','GENERATING','SPEAKING') AND deadline_at<=clock_timestamp();
 IF op='claim' THEN
  IF EXISTS(SELECT 1 FROM public.meeting_ai_interactions WHERE session_id=sid AND status IN ('GENERATING','SPEAKING')) THEN RETURN NULL; END IF;
  SELECT * INTO r FROM public.meeting_ai_interactions WHERE session_id=sid AND status='QUEUED' AND generation=gen AND retain_until>clock_timestamp() ORDER BY created_at,id LIMIT 1;
  IF r.id IS NULL THEN RETURN NULL; END IF;
  UPDATE public.meeting_ai_interactions SET status='GENERATING',execution_stage='CONTEXT' WHERE id=r.id;
  RETURN jsonb_build_object('id',r.id,'prompt',r.prompt,'voiceRequested',r.voice_requested);
 END IF;
 SELECT * INTO r FROM public.meeting_ai_interactions WHERE id=rid AND session_id=sid;
 IF r.id IS NULL OR r.generation<>gen OR r.status NOT IN ('GENERATING','SPEAKING') OR r.retain_until<=clock_timestamp() THEN RETURN NULL; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.meeting_participants p JOIN public.workspace_members m ON m.id=p.workspace_member_id AND m.removed_at IS NULL JOIN public.users u ON u.id=m.user_id AND u.lifecycle_state='ACTIVE' WHERE p.meeting_id=s.meeting_id AND m.user_id=r.requester_id)
 THEN UPDATE public.meeting_ai_interactions SET status='FAILED',failure_code='AUTHORIZATION_CHANGED' WHERE id=rid;RETURN NULL; END IF;
 IF NOT public.vaartiva_ai_refs_current(sid,r.sources) THEN
  UPDATE public.meeting_ai_interactions SET status='FAILED',failure_code='CONTEXT_UNAVAILABLE',invalidated_at=clock_timestamp() WHERE id=rid; RETURN NULL;
 END IF;
 IF r.status='SPEAKING' AND NOT public.vaartiva_ai_voice_gate(sid,rid,gen,dispatch,owner) THEN
 UPDATE public.meeting_ai_interactions SET status='COMPLETED',audio_state='UNAVAILABLE' WHERE id=rid;RETURN NULL;END IF;
 IF op='check' THEN RETURN jsonb_build_object('id',rid,'sources',r.sources); END IF;
 IF r.status='SPEAKING' THEN RETURN NULL; END IF;
 IF op='context' THEN
  IF NOT public.vaartiva_ai_refs_current(sid,refs) THEN UPDATE public.meeting_ai_interactions SET status='FAILED',failure_code='CONTEXT_UNAVAILABLE' WHERE id=rid;RETURN NULL; END IF;
  UPDATE public.meeting_ai_interactions SET sources=refs,context_metadata=COALESCE(usage_data,'{}'::jsonb),execution_stage='LLM' WHERE id=rid;RETURN jsonb_build_object('id',rid);
 ELSIF op='complete' AND content IS NOT NULL AND length(btrim(content))>0 AND octet_length(content)<=32000 THEN
  IF left(content,length(COALESCE(r.response,'')))<>COALESCE(r.response,'') THEN RAISE EXCEPTION 'Final text conflicts with committed output' USING ERRCODE='22023';END IF;
  voiced:=r.voice_requested AND r.audio_state NOT IN ('FAILED','UNAVAILABLE','CANCELLED') AND r.published_characters<length(content) AND public.vaartiva_ai_voice_gate(sid,rid,gen,dispatch,owner);
  UPDATE public.meeting_ai_interactions SET response=content,status=CASE WHEN voiced THEN 'SPEAKING' ELSE 'COMPLETED' END,
   execution_stage=CASE WHEN voiced THEN 'TTS' ELSE 'DONE' END,
   audio_state=CASE WHEN voiced THEN 'READY' WHEN r.audio_state IN ('FAILED','UNAVAILABLE','CANCELLED') THEN r.audio_state WHEN r.published_characters=length(content) AND r.published_characters>0 THEN 'COMPLETED' WHEN voice_requested THEN 'UNAVAILABLE' ELSE 'NONE' END,
   usage=CASE WHEN voiced AND jsonb_array_length(r.stream_segments)=0 THEN COALESCE(usage_data,'{}'::jsonb)||jsonb_build_object('ttsRequestedCharacters',length(content)) ELSE usage_data END WHERE id=rid;
 ELSIF op='fail' THEN
  UPDATE public.meeting_ai_interactions SET status='FAILED',response=NULL,failure_code='GENERATION_FAILED' WHERE id=rid;
 ELSE RAISE EXCEPTION 'Invalid completion' USING ERRCODE='22023'; END IF;
 INSERT INTO public.access_audits(workspace_id,meeting_id,actor_user_id,action,target_type,target_id,request_id,resulting_value)
 VALUES(s.workspace_id,s.meeting_id,public.vaartiva_registered_user_id(),'ai.request.settled','ai_interaction',rid,rid,CASE WHEN op='complete' THEN 'COMPLETED' ELSE 'FAILED' END);
 RETURN jsonb_build_object('id',rid)||CASE WHEN voiced THEN '{"speak":true}'::jsonb ELSE '{}'::jsonb END;
END $$;

CREATE FUNCTION vaartiva_ai_failure(sid uuid,dispatch uuid,gen integer,owner uuid,rid uuid,code text) RETURNS boolean
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF code NOT IN ('LLM_FIRST_TOKEN_TIMEOUT','LLM_INACTIVITY_TIMEOUT','LLM_TIMEOUT','TTS_FIRST_AUDIO_TIMEOUT','TTS_INACTIVITY_TIMEOUT','AUDIO_TIMEOUT','TURN_TIMEOUT','PROVIDER_RATE_LIMITED','PROVIDER_UNAVAILABLE','INVALID_PROVIDER_RESPONSE','CONTEXT_UNAVAILABLE','EXECUTION_FAILED') OR code IS NULL
 THEN RAISE EXCEPTION 'Invalid failure code' USING ERRCODE='22023';END IF;
 IF public.vaartiva_ai_work(sid,dispatch,gen,owner,rid,'check',NULL,'[]',NULL) IS NULL THEN RETURN false;END IF;
 UPDATE public.meeting_ai_interactions SET status=CASE WHEN code LIKE '%TIMEOUT' THEN 'TIMED_OUT' ELSE 'FAILED' END,
 response=NULL,failure_code=code WHERE id=rid AND session_id=sid AND status='GENERATING';RETURN FOUND;
END $$;

-- Extend current checked history without a second event transport. A full
-- snapshot can repair skipped polling revisions; versions never imply deltas.
ALTER FUNCTION vaartiva_ai_history(uuid,timestamptz,uuid) RENAME TO vaartiva_ai_history_before_turns;
REVOKE ALL ON FUNCTION vaartiva_ai_history_before_turns(uuid,timestamptz,uuid) FROM vaartiva_app;
CREATE FUNCTION vaartiva_ai_history(sid uuid,before_time timestamptz,before_id uuid) RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE result jsonb;
BEGIN
 result:=public.vaartiva_ai_history_before_turns(sid,before_time,before_id);
 RETURN COALESCE((SELECT jsonb_agg(value||jsonb_build_object('schemaVersion',1,'sessionId',sid,'meetingId',s.meeting_id,
 'generation',r.generation,'identity','ai_'||sid::text||'_'||r.generation::text,'version',r.state_version::text,
 'updatedAt',r.updated_at,'responseRevision',r.response_revision,'executionStage',r.execution_stage,
 'publishedCharacters',CASE WHEN r.invalidated_at IS NULL AND public.vaartiva_ai_refs_current(sid,r.sources) THEN r.published_characters ELSE 0 END,'context',CASE WHEN r.invalidated_at IS NULL AND public.vaartiva_ai_refs_current(sid,r.sources) THEN r.context_metadata ELSE '{}'::jsonb END,'segments',CASE WHEN r.invalidated_at IS NULL AND public.vaartiva_ai_refs_current(sid,r.sources) THEN r.stream_segments ELSE '[]'::jsonb END,
 'status',CASE WHEN r.status IN ('QUEUED','GENERATING','SPEAKING') AND r.deadline_at<=clock_timestamp() THEN 'TIMED_OUT' ELSE value->>'status' END,
 'failureCode',CASE WHEN r.status IN ('QUEUED','GENERATING','SPEAKING') AND r.deadline_at<=clock_timestamp() THEN 'TURN_TIMEOUT' ELSE value->>'failureCode' END,
 'response',CASE WHEN r.status IN ('QUEUED','GENERATING','SPEAKING') AND r.deadline_at<=clock_timestamp() THEN NULL::jsonb ELSE value->'response' END) ORDER BY n)
 FROM jsonb_array_elements(result) WITH ORDINALITY e(value,n) JOIN public.meeting_ai_interactions r ON r.id=(value->>'id')::uuid JOIN public.meeting_media_sessions s ON s.id=r.session_id),'[]'::jsonb);
END $$;
REVOKE ALL ON FUNCTION vaartiva_ai_transition(),vaartiva_ai_failure(uuid,uuid,integer,uuid,uuid,text),vaartiva_ai_history(uuid,timestamptz,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_ai_failure(uuid,uuid,integer,uuid,uuid,text),vaartiva_ai_history(uuid,timestamptz,uuid) TO vaartiva_app;
CREATE FUNCTION vaartiva_ai_barge_in(sid uuid,dispatch uuid,gen integer,owner uuid,rid uuid,ident text,participant text,track text) RETURNS boolean
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t public.meeting_audio_tracks;
BEGIN
 IF public.vaartiva_ai_work(sid,dispatch,gen,owner,rid,'check',NULL,'[]',NULL) IS NULL THEN RETURN false;END IF;
 SELECT * INTO t FROM public.meeting_audio_tracks WHERE session_id=sid AND identity=ident AND participant_sid=participant AND track_sid=track AND ended_at IS NULL;
 IF t.id IS NULL OR t.user_id IS NULL OR NOT COALESCE((public.vaartiva_audio_track_gate(t.id)->>'eligible')::boolean,false) THEN RETURN false;END IF;
 UPDATE public.meeting_ai_interactions SET status='CANCELLED',audio_state='CANCELLED',failure_code='INTERRUPTED'
 WHERE id=rid AND session_id=sid AND generation=gen AND status IN ('GENERATING','SPEAKING') AND audio_state='SPEAKING' AND requester_id=t.user_id;
 IF NOT FOUND THEN RETURN false;END IF;
 INSERT INTO public.access_audits(workspace_id,meeting_id,actor_user_id,action,target_type,target_id,request_id)
 VALUES(t.workspace_id,t.meeting_id,t.user_id,'ai.request.interrupted','ai_interaction',rid,rid);
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION vaartiva_ai_barge_in(uuid,uuid,integer,uuid,uuid,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_ai_barge_in(uuid,uuid,integer,uuid,uuid,text,text,text) TO vaartiva_app;
COMMIT;

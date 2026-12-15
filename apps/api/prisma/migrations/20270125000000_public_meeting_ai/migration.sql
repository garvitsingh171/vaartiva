BEGIN;
ALTER TABLE knowledge_governance_policies ADD COLUMN public_ai_allowed boolean NOT NULL DEFAULT false,
 ADD COLUMN public_ai_provider_id varchar(100), ADD COLUMN public_ai_max_age_seconds integer,
 ADD CONSTRAINT public_ai_policy_ck CHECK(NOT public_ai_allowed OR (public_ai_provider_id ~ '^[a-z][a-z0-9._-]{0,99}$' AND public_ai_max_age_seconds>0 AND public_ai_provider_id IS NOT NULL AND public_ai_max_age_seconds IS NOT NULL));
CREATE FUNCTION vaartiva_public_ai_policy_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.version=OLD.version AND (NEW.public_ai_allowed AND NOT OLD.public_ai_allowed OR
 (NEW.public_ai_provider_id,NEW.public_ai_max_age_seconds) IS DISTINCT FROM(OLD.public_ai_provider_id,OLD.public_ai_max_age_seconds))
 THEN RAISE EXCEPTION 'AI policy change requires a new approved version' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER public_ai_policy_guard BEFORE UPDATE ON knowledge_governance_policies FOR EACH ROW EXECUTE FUNCTION vaartiva_public_ai_policy_guard();
CREATE TABLE meeting_ai_sessions (
 session_id uuid PRIMARY KEY REFERENCES meeting_media_sessions(id) ON DELETE RESTRICT,
 generation integer NOT NULL CHECK(generation>0), dispatch_id uuid NOT NULL UNIQUE, request_id uuid NOT NULL,
 status varchar(16) NOT NULL CHECK(status IN ('REQUESTED','DISPATCHING','CONNECTED','STOPPED','FAILED')),
 policy_version varchar(100) NOT NULL, provider_id varchar(100) NOT NULL,
 owner_token uuid, lease_until timestamptz(6), updated_at timestamptz(6) NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE meeting_ai_interactions (
 id uuid PRIMARY KEY, session_id uuid NOT NULL REFERENCES meeting_media_sessions(id) ON DELETE RESTRICT,
 requester_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
 prompt text NOT NULL CHECK(octet_length(prompt) BETWEEN 1 AND 8000 AND length(btrim(prompt))>0),
 response text CHECK(octet_length(response)<=32000),
 status varchar(16) NOT NULL CHECK(status IN ('QUEUED','GENERATING','COMPLETED','CANCELLED','FAILED')),
 generation integer NOT NULL, sources jsonb NOT NULL DEFAULT '[]', usage jsonb,
 failure_code varchar(32), invalidated_at timestamptz(6), created_at timestamptz(6) NOT NULL DEFAULT clock_timestamp(),
 updated_at timestamptz(6) NOT NULL DEFAULT clock_timestamp(), retain_until timestamptz(6) NOT NULL,
 CHECK(status<>'COMPLETED' OR response IS NOT NULL OR invalidated_at IS NOT NULL)
);
CREATE INDEX meeting_ai_history_idx ON meeting_ai_interactions(session_id,created_at,id);
ALTER TABLE meeting_ai_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE meeting_ai_interactions ENABLE ROW LEVEL SECURITY;
-- These tables can only be mutated through checked functions, including for app logins.
CREATE FUNCTION vaartiva_ai_view(sid uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE s public.meeting_media_sessions; a public.meeting_ai_sessions; p public.knowledge_governance_policies;
BEGIN
 SELECT * INTO s FROM public.meeting_media_sessions WHERE id=sid;
 IF s.id IS NULL OR public.vaartiva_meeting_role(s.meeting_id) IS NULL THEN RAISE EXCEPTION 'AI unavailable' USING ERRCODE='42501'; END IF;
 SELECT * INTO a FROM public.meeting_ai_sessions WHERE session_id=sid;
 SELECT * INTO p FROM public.knowledge_governance_policies WHERE workspace_id=s.workspace_id;
 RETURN jsonb_build_object('sessionId',s.id,'meetingId',s.meeting_id,'occurrenceId',s.occurrence_id,'workspaceId',s.workspace_id,'roomName',s.room_name,
 'startedAt',s.started_at,'ended',s.ended_at IS NOT NULL,'canManage',public.vaartiva_meeting_role(s.meeting_id) IN ('HOST','CO_HOST'),
 'allowed',COALESCE(p.public_ai_allowed,false),'providerId',p.public_ai_provider_id,'policyVersion',p.version,
 'identity',CASE WHEN a.session_id IS NULL THEN NULL ELSE 'ai_'||sid::text||'_'||a.generation::text END,
 'generation',COALESCE(a.generation,0),'dispatchId',a.dispatch_id,
 'state',CASE WHEN s.ended_at IS NOT NULL THEN 'STOPPED' WHEN a.session_id IS NULL THEN 'ABSENT'
 WHEN NOT COALESCE(p.public_ai_allowed,false) OR p.version<>a.policy_version THEN 'UNAVAILABLE'
 WHEN a.status='REQUESTED' AND a.updated_at<=clock_timestamp()-interval '15 seconds' THEN 'UNAVAILABLE' WHEN a.status IN ('DISPATCHING','CONNECTED') AND a.lease_until<=clock_timestamp() THEN 'UNAVAILABLE' WHEN a.status='CONNECTED' AND EXISTS(SELECT 1 FROM public.meeting_ai_interactions r WHERE r.session_id=sid AND r.status='GENERATING') THEN 'PROCESSING' ELSE a.status END);
END $$;
CREATE FUNCTION vaartiva_request_ai(sid uuid,rid uuid,enabled boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE s public.meeting_media_sessions; a public.meeting_ai_sessions; p public.knowledge_governance_policies;
BEGIN
 SELECT * INTO s FROM public.meeting_media_sessions WHERE id=sid FOR UPDATE;
 IF s.id IS NULL OR COALESCE(public.vaartiva_meeting_role(s.meeting_id)::text,'') NOT IN ('HOST','CO_HOST') THEN RAISE EXCEPTION 'AI unavailable' USING ERRCODE='42501'; END IF;
 IF rid IS NULL OR enabled IS NULL THEN RAISE EXCEPTION 'Invalid request' USING ERRCODE='22023'; END IF;
 SELECT * INTO a FROM public.meeting_ai_sessions WHERE session_id=sid;
 IF NOT enabled THEN
 UPDATE public.meeting_ai_sessions SET status='STOPPED',lease_until=clock_timestamp(),updated_at=clock_timestamp() WHERE session_id=sid;
 UPDATE public.meeting_ai_interactions SET status='CANCELLED',updated_at=clock_timestamp() WHERE session_id=sid AND status IN ('QUEUED','GENERATING');
 ELSE
 SELECT * INTO p FROM public.knowledge_governance_policies WHERE workspace_id=s.workspace_id;
 IF s.ended_at IS NOT NULL OR NOT COALESCE(p.public_ai_allowed,false) THEN RAISE EXCEPTION 'Approved AI policy required' USING ERRCODE='55000'; END IF;
 IF a.request_id=rid OR a.status='REQUESTED' AND a.updated_at>clock_timestamp()-interval '15 seconds' OR a.status IN ('DISPATCHING','CONNECTED') AND a.lease_until>clock_timestamp() THEN RETURN public.vaartiva_ai_view(sid); END IF;
 UPDATE public.meeting_ai_interactions SET status='FAILED',failure_code='SESSION_REPLACED',updated_at=clock_timestamp() WHERE session_id=sid AND status IN ('QUEUED','GENERATING');
 INSERT INTO public.meeting_ai_sessions(session_id,generation,dispatch_id,request_id,status,policy_version,provider_id)
 VALUES(sid,COALESCE(a.generation,0)+1,gen_random_uuid(),rid,'REQUESTED',p.version,p.public_ai_provider_id)
 ON CONFLICT(session_id) DO UPDATE SET generation=EXCLUDED.generation,dispatch_id=EXCLUDED.dispatch_id,request_id=EXCLUDED.request_id,status='REQUESTED',policy_version=EXCLUDED.policy_version,provider_id=EXCLUDED.provider_id,owner_token=NULL,lease_until=NULL,updated_at=clock_timestamp();
 END IF;
 INSERT INTO public.access_audits(workspace_id,meeting_id,actor_user_id,action,target_type,target_id,request_id,resulting_value)
 VALUES(s.workspace_id,s.meeting_id,public.vaartiva_registered_user_id(),'ai.participation.requested','meeting_media_session',sid,rid,CASE WHEN enabled THEN 'REQUESTED' ELSE 'STOPPED' END);
 RETURN public.vaartiva_ai_view(sid);
END $$;
CREATE FUNCTION vaartiva_ai_heartbeat(sid uuid,dispatch uuid,gen integer,owner uuid,connected boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE s public.meeting_media_sessions; a public.meeting_ai_sessions;
BEGIN
 SELECT * INTO s FROM public.meeting_media_sessions WHERE id=sid FOR UPDATE;
 SELECT * INTO a FROM public.meeting_ai_sessions WHERE session_id=sid FOR UPDATE;
 IF s.id IS NULL OR s.ended_at IS NOT NULL OR COALESCE(public.vaartiva_meeting_role(s.meeting_id)::text,'') NOT IN ('HOST','CO_HOST')
 OR a.dispatch_id IS DISTINCT FROM dispatch OR a.generation IS DISTINCT FROM gen OR owner IS NULL
 OR NOT EXISTS(SELECT 1 FROM public.knowledge_governance_policies p WHERE p.workspace_id=s.workspace_id AND p.public_ai_allowed AND p.version=a.policy_version AND p.public_ai_provider_id=a.provider_id)
 OR NOT (a.status='REQUESTED' AND NOT connected AND a.owner_token IS NULL AND a.updated_at>clock_timestamp()-interval '15 seconds'
 OR a.status IN ('DISPATCHING','CONNECTED') AND a.owner_token=owner AND a.lease_until>clock_timestamp())
 THEN RAISE EXCEPTION 'AI ownership lost' USING ERRCODE='55000'; END IF;
 UPDATE public.meeting_ai_sessions SET owner_token=owner,status=CASE WHEN connected THEN 'CONNECTED' ELSE 'DISPATCHING' END,lease_until=clock_timestamp()+interval '2 seconds',updated_at=clock_timestamp() WHERE session_id=sid;
 RETURN public.vaartiva_ai_view(sid)||jsonb_build_object('validForMs',2000);
END $$;
CREATE FUNCTION vaartiva_ai_enqueue(sid uuid,rid uuid,question text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE s public.meeting_media_sessions; a public.meeting_ai_sessions; prior public.meeting_ai_interactions; age integer;
BEGIN
 SELECT * INTO s FROM public.meeting_media_sessions WHERE id=sid FOR UPDATE;
 IF s.id IS NULL OR public.vaartiva_meeting_role(s.meeting_id) IS NULL THEN RAISE EXCEPTION 'AI unavailable' USING ERRCODE='42501'; END IF;
 SELECT * INTO prior FROM public.meeting_ai_interactions WHERE id=rid;
 IF FOUND THEN
 IF prior.session_id<>sid OR prior.requester_id<>public.vaartiva_registered_user_id() OR prior.prompt<>question THEN RAISE EXCEPTION 'Request conflict' USING ERRCODE='55000'; END IF;
 RETURN rid;
 END IF;
 SELECT * INTO a FROM public.meeting_ai_sessions WHERE session_id=sid;
 SELECT public_ai_max_age_seconds INTO age FROM public.knowledge_governance_policies WHERE workspace_id=s.workspace_id AND public_ai_allowed AND version=a.policy_version;
 IF s.ended_at IS NOT NULL OR a.status IS DISTINCT FROM 'CONNECTED' OR a.lease_until<=clock_timestamp() OR age IS NULL THEN RAISE EXCEPTION 'AI unavailable' USING ERRCODE='55000'; END IF;
 IF rid IS NULL OR question IS NULL OR octet_length(question)>8000 OR length(btrim(question))=0 OR length(question)>2000 OR question ~ '[\x01-\x08\x0B\x0C\x0E-\x1F\x7F]' THEN RAISE EXCEPTION 'Invalid question' USING ERRCODE='22023'; END IF;
 IF (SELECT count(*) FROM public.meeting_ai_interactions WHERE session_id=sid AND status IN ('QUEUED','GENERATING'))>=4 OR (SELECT count(*) FROM public.meeting_ai_interactions WHERE session_id=sid)>=1200 THEN RAISE EXCEPTION 'AI queue full' USING ERRCODE='54000'; END IF;
 INSERT INTO public.meeting_ai_interactions(id,session_id,requester_id,prompt,status,generation,retain_until) VALUES(rid,sid,public.vaartiva_registered_user_id(),question,'QUEUED',a.generation,clock_timestamp()+make_interval(secs=>age));
 INSERT INTO public.access_audits(workspace_id,meeting_id,actor_user_id,action,target_type,target_id,request_id) VALUES(s.workspace_id,s.meeting_id,public.vaartiva_registered_user_id(),'ai.invoked','ai_interaction',rid,rid);
 RETURN rid;
END $$;
CREATE FUNCTION vaartiva_ai_cancel(sid uuid,rid uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE s public.meeting_media_sessions; changed boolean;
BEGIN
 SELECT * INTO s FROM public.meeting_media_sessions WHERE id=sid FOR UPDATE;
 IF s.id IS NULL OR public.vaartiva_meeting_role(s.meeting_id) IS NULL THEN RAISE EXCEPTION 'AI unavailable' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT 1 FROM public.meeting_ai_interactions WHERE id=rid AND session_id=sid AND requester_id<>public.vaartiva_registered_user_id()) AND public.vaartiva_meeting_role(s.meeting_id) NOT IN ('HOST','CO_HOST') THEN RAISE EXCEPTION 'Request unavailable' USING ERRCODE='42501'; END IF;
 UPDATE public.meeting_ai_interactions SET status='CANCELLED',response=NULL,updated_at=clock_timestamp() WHERE id=rid AND session_id=sid AND status IN ('QUEUED','GENERATING')
 AND (requester_id=public.vaartiva_registered_user_id() OR public.vaartiva_meeting_role(s.meeting_id) IN ('HOST','CO_HOST'));
 changed:=FOUND;
 IF changed THEN INSERT INTO public.access_audits(workspace_id,meeting_id,actor_user_id,action,target_type,target_id,request_id) VALUES(s.workspace_id,s.meeting_id,public.vaartiva_registered_user_id(),'ai.request.cancelled','ai_interaction',rid,rid); END IF;
 RETURN changed;
END $$;
-- A worker callback has a separate API-issued host capability; service identity
-- alone cannot claim work. Every operation checks the current session owner.
CREATE FUNCTION vaartiva_ai_work(sid uuid,dispatch uuid,gen integer,owner uuid,rid uuid,op text,content text,refs jsonb,usage_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE s public.meeting_media_sessions; a public.meeting_ai_sessions; r public.meeting_ai_interactions;
BEGIN
 SELECT * INTO s FROM public.meeting_media_sessions WHERE id=sid FOR UPDATE;
 SELECT * INTO a FROM public.meeting_ai_sessions WHERE session_id=sid;
 IF s.id IS NULL OR s.ended_at IS NOT NULL OR COALESCE(public.vaartiva_meeting_role(s.meeting_id)::text,'') NOT IN ('HOST','CO_HOST') OR a.dispatch_id IS DISTINCT FROM dispatch OR a.generation IS DISTINCT FROM gen
 OR a.owner_token IS DISTINCT FROM owner OR a.status IS DISTINCT FROM 'CONNECTED' OR a.lease_until<=clock_timestamp()
 OR NOT EXISTS(SELECT 1 FROM public.knowledge_governance_policies p WHERE p.workspace_id=s.workspace_id AND p.public_ai_allowed AND p.version=a.policy_version)
 THEN RAISE EXCEPTION 'AI ownership lost' USING ERRCODE='55000'; END IF;
 IF op='claim' THEN
 IF EXISTS(SELECT 1 FROM public.meeting_ai_interactions WHERE session_id=sid AND status='GENERATING') THEN RETURN NULL; END IF;
 SELECT * INTO r FROM public.meeting_ai_interactions WHERE session_id=sid AND status='QUEUED' AND generation=gen AND retain_until>clock_timestamp() ORDER BY created_at,id LIMIT 1 FOR UPDATE;
 IF r.id IS NULL THEN RETURN NULL; END IF;
 UPDATE public.meeting_ai_interactions SET status='GENERATING',updated_at=clock_timestamp() WHERE id=r.id;
 RETURN jsonb_build_object('id',r.id,'prompt',r.prompt);
 END IF;
 SELECT * INTO r FROM public.meeting_ai_interactions WHERE id=rid AND session_id=sid FOR UPDATE;
 IF r.id IS NULL OR r.generation<>gen OR r.status<>'GENERATING' OR r.retain_until<=clock_timestamp()
 THEN RETURN NULL; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.meeting_participants p JOIN public.workspace_members m ON m.id=p.workspace_member_id AND m.removed_at IS NULL JOIN public.users u ON u.id=m.user_id AND u.lifecycle_state='ACTIVE' WHERE p.meeting_id=s.meeting_id AND m.user_id=r.requester_id) THEN
 UPDATE public.meeting_ai_interactions SET status='FAILED',failure_code='AUTHORIZATION_CHANGED',updated_at=clock_timestamp() WHERE id=rid;RETURN NULL;END IF;
 IF op='check' THEN RETURN jsonb_build_object('id',rid,'sources',r.sources); END IF;
 IF op='context' THEN
 IF NOT public.vaartiva_ai_refs_current(sid,refs) THEN UPDATE public.meeting_ai_interactions SET status='FAILED',failure_code='CONTEXT_UNAVAILABLE',updated_at=clock_timestamp() WHERE id=rid; RETURN NULL; END IF;
 UPDATE public.meeting_ai_interactions SET sources=refs WHERE id=rid; RETURN jsonb_build_object('id',rid); END IF;
 IF op='complete' AND NOT public.vaartiva_ai_refs_current(sid,r.sources) THEN
 UPDATE public.meeting_ai_interactions SET status='FAILED',failure_code='CONTEXT_UNAVAILABLE',updated_at=clock_timestamp() WHERE id=rid;RETURN NULL;END IF;
 IF op='complete' AND content IS NOT NULL AND length(btrim(content))>0 AND octet_length(content)<=32000 THEN
 UPDATE public.meeting_ai_interactions SET response=content,status='COMPLETED',usage=usage_data,updated_at=clock_timestamp() WHERE id=rid;
 ELSIF op='fail' THEN UPDATE public.meeting_ai_interactions SET status='FAILED',failure_code='GENERATION_FAILED',updated_at=clock_timestamp() WHERE id=rid;
 ELSE RAISE EXCEPTION 'Invalid completion' USING ERRCODE='22023'; END IF;
 INSERT INTO public.access_audits(workspace_id,meeting_id,actor_user_id,action,target_type,target_id,request_id,resulting_value) VALUES(s.workspace_id,s.meeting_id,public.vaartiva_registered_user_id(),'ai.request.settled','ai_interaction',rid,rid,CASE WHEN op='complete' THEN 'COMPLETED' ELSE 'FAILED' END);
 RETURN jsonb_build_object('id',rid);
END $$;
CREATE FUNCTION vaartiva_ai_history(sid uuid,before_time timestamptz,before_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 PERFORM public.vaartiva_ai_view(sid);
 RETURN COALESCE((SELECT jsonb_agg(row_to_json(page)) FROM (
 SELECT id,requester_id AS "requesterId",prompt,
 (requester_id=public.vaartiva_registered_user_id() OR EXISTS(SELECT 1 FROM public.meeting_media_sessions session WHERE session.id=sid AND public.vaartiva_meeting_role(session.meeting_id) IN ('HOST','CO_HOST'))) AS "canCancel",
 CASE WHEN invalidated_at IS NULL AND public.vaartiva_ai_refs_current(sid,sources) THEN response ELSE NULL END AS response,
 CASE WHEN status IN ('QUEUED','GENERATING') AND NOT EXISTS(SELECT 1 FROM public.meeting_ai_sessions a JOIN public.meeting_media_sessions ms ON ms.id=a.session_id JOIN public.knowledge_governance_policies policy ON policy.workspace_id=ms.workspace_id WHERE a.session_id=sid AND a.generation=meeting_ai_interactions.generation AND a.status='CONNECTED' AND a.lease_until>clock_timestamp() AND policy.public_ai_allowed AND policy.version=a.policy_version) THEN 'FAILED' ELSE status END AS status,
 CASE WHEN invalidated_at IS NULL AND public.vaartiva_ai_refs_current(sid,sources) THEN sources ELSE '[]'::jsonb END AS sources,
 usage,CASE WHEN invalidated_at IS NULL AND public.vaartiva_ai_refs_current(sid,sources) THEN failure_code ELSE 'CONTEXT_UNAVAILABLE' END AS "failureCode",created_at AS "createdAt"
 FROM public.meeting_ai_interactions WHERE session_id=sid AND retain_until>clock_timestamp() AND (before_time IS NULL OR (created_at,id)<(before_time,before_id))
 ORDER BY created_at DESC,id DESC LIMIT 50) page),'[]'::jsonb);
END $$;
CREATE FUNCTION vaartiva_ai_end() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.ended_at IS NOT NULL AND OLD.ended_at IS NULL THEN
 UPDATE public.meeting_ai_sessions SET status='STOPPED',lease_until=clock_timestamp() WHERE session_id=NEW.id;
 UPDATE public.meeting_ai_interactions SET status='CANCELLED',updated_at=clock_timestamp() WHERE session_id=NEW.id AND status IN ('QUEUED','GENERATING');
 END IF; RETURN NEW;
END $$;
CREATE TRIGGER meeting_ai_end AFTER UPDATE OF ended_at ON meeting_media_sessions FOR EACH ROW EXECUTE FUNCTION vaartiva_ai_end();
ALTER TABLE retention_holds DROP CONSTRAINT retention_hold_category_check;
ALTER TABLE retention_holds ADD CONSTRAINT retention_hold_category_check CHECK(category IN ('AUTH_SESSION','AUTH_VERIFICATION','PRIVACY_CHALLENGE','SECURITY_EVENT','DOCUMENT_VERSION','WORKSPACE_FILE','KNOWLEDGE_DOCUMENT','AGENT_MEMORY','TRANSCRIPT_CAPTURE','AI_INTERACTION'));
CREATE FUNCTION vaartiva_ai_retention(batch integer) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE total integer;
BEGIN
 IF batch IS NULL OR batch NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'Invalid batch' USING ERRCODE='22023'; END IF;
 UPDATE public.meeting_ai_interactions r SET status='FAILED',failure_code='WORKER_LOST',updated_at=clock_timestamp() WHERE status IN ('GENERATING','QUEUED') AND NOT EXISTS(SELECT 1 FROM public.meeting_ai_sessions a WHERE a.session_id=r.session_id AND a.generation=r.generation AND a.status='CONNECTED' AND a.lease_until>clock_timestamp());
 DELETE FROM public.meeting_ai_interactions WHERE id IN (SELECT r.id FROM public.meeting_ai_interactions r WHERE (r.retain_until<=clock_timestamp() OR EXISTS(SELECT 1 FROM public.users u WHERE u.id=r.requester_id AND u.lifecycle_state<>'ACTIVE')) AND NOT EXISTS(SELECT 1 FROM public.retention_holds h WHERE h.category='AI_INTERACTION' AND h.resource_id=r.id AND h.released_at IS NULL) ORDER BY r.created_at,r.id LIMIT batch FOR UPDATE SKIP LOCKED);
 GET DIAGNOSTICS total=ROW_COUNT; RETURN total;
END $$;
CREATE FUNCTION vaartiva_public_ai_source(sid uuid,doc uuid,ver uuid,run uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.meeting_media_sessions session
 JOIN public.knowledge_scopes scope ON scope.workspace_id=session.workspace_id AND scope.meeting_id=session.meeting_id AND scope.visibility='MEETING'
 JOIN public.knowledge_documents d ON d.scope_id=scope.id AND d.id=doc AND d.deleted_at IS NULL AND d.active_version_id=ver
 JOIN public.knowledge_document_versions v ON v.id=ver AND v.published_run_id=run AND v.status='READY' AND v.scan_status='CLEAN' AND v.cleaned_at IS NULL
 JOIN public.knowledge_ingestion_runs r ON r.id=run AND r.status='READY'
 JOIN public.knowledge_publications p ON p.derivative_document_id=d.id AND p.status='PUBLISHED'
 WHERE session.id=sid AND public.vaartiva_meeting_role(session.meeting_id) IS NOT NULL
 AND NOT EXISTS(SELECT 1 FROM public.guest_identities g WHERE g.meeting_id=session.meeting_id AND g.status='ADMITTED' AND g.expires_at>clock_timestamp() AND g.occurrence_id IS NOT DISTINCT FROM session.occurrence_id)
 AND NOT EXISTS(SELECT 1 FROM public.admission_requests a WHERE a.meeting_id=session.meeting_id AND a.status='ADMITTED' AND a.expires_at>clock_timestamp() AND a.occurrence_id IS NOT DISTINCT FROM session.occurrence_id AND NOT EXISTS(SELECT 1 FROM public.meeting_participants mp JOIN public.workspace_members m ON m.id=mp.workspace_member_id AND m.removed_at IS NULL WHERE mp.meeting_id=session.meeting_id AND m.user_id=a.user_id)))
$$;
CREATE FUNCTION vaartiva_ai_presence(mid uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE sid uuid; a public.meeting_ai_sessions;
BEGIN
 SELECT session_id INTO sid FROM public.vaartiva_media_credential_state(mid);
 IF sid IS NULL THEN RAISE EXCEPTION 'Presence unavailable' USING ERRCODE='42501'; END IF;
 SELECT * INTO a FROM public.meeting_ai_sessions WHERE session_id=sid;
 RETURN jsonb_build_object('identity',CASE WHEN a.session_id IS NULL THEN NULL ELSE 'ai_'||sid::text||'_'||a.generation::text END,
 'connected',COALESCE(a.status='CONNECTED' AND a.lease_until>clock_timestamp(),false));
END $$;
REVOKE ALL ON FUNCTION vaartiva_ai_presence(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_ai_presence(uuid) TO vaartiva_app;
CREATE FUNCTION vaartiva_ai_refs_current(sid uuid,refs jsonb) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE ref jsonb;
BEGIN
 IF jsonb_typeof(refs)<>'array' OR jsonb_array_length(refs)>4 THEN RETURN false; END IF;
 FOR ref IN SELECT value FROM jsonb_array_elements(refs) LOOP
 IF ref->>'type'<>'DOCUMENT_VERSION' OR NOT public.vaartiva_public_ai_source(sid,(ref->>'documentId')::uuid,(ref->'citation'->>'versionId')::uuid,(ref->'citation'->>'runId')::uuid) THEN RETURN false; END IF;
 END LOOP;RETURN true;
END $$;
REVOKE ALL ON FUNCTION vaartiva_ai_refs_current(uuid,jsonb) FROM PUBLIC;
CREATE FUNCTION vaartiva_ai_latest(mid uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE sid uuid;
BEGIN
 IF public.vaartiva_meeting_role(mid) IS NULL THEN RAISE EXCEPTION 'AI unavailable' USING ERRCODE='42501'; END IF;
 SELECT id INTO sid FROM public.meeting_media_sessions WHERE meeting_id=mid ORDER BY started_at DESC,id DESC LIMIT 1;
 IF sid IS NULL THEN RETURN NULL; END IF;
 RETURN public.vaartiva_ai_view(sid);
END $$;
REVOKE ALL ON FUNCTION vaartiva_public_ai_source(uuid,uuid,uuid,uuid),vaartiva_ai_latest(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_public_ai_source(uuid,uuid,uuid,uuid),vaartiva_ai_latest(uuid) TO vaartiva_app;
CREATE FUNCTION vaartiva_ai_source_deleted() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL THEN
 UPDATE public.meeting_ai_interactions r SET response=CASE WHEN EXISTS(SELECT 1 FROM public.retention_holds h WHERE h.category='AI_INTERACTION' AND h.resource_id=r.id AND h.released_at IS NULL) THEN r.response ELSE NULL END,
 status=CASE WHEN r.status IN ('QUEUED','GENERATING') THEN 'FAILED' ELSE r.status END,invalidated_at=clock_timestamp(),failure_code='CONTEXT_UNAVAILABLE',updated_at=clock_timestamp()
 WHERE r.sources @> jsonb_build_array(jsonb_build_object('documentId',NEW.id));
 END IF; RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION vaartiva_ai_source_deleted() FROM PUBLIC;
CREATE TRIGGER ai_source_deleted AFTER UPDATE OF deleted_at ON knowledge_documents FOR EACH ROW EXECUTE FUNCTION vaartiva_ai_source_deleted();
REVOKE ALL ON FUNCTION vaartiva_public_ai_policy_guard(),vaartiva_ai_end(),vaartiva_ai_view(uuid),vaartiva_request_ai(uuid,uuid,boolean),vaartiva_ai_heartbeat(uuid,uuid,integer,uuid,boolean),vaartiva_ai_enqueue(uuid,uuid,text),vaartiva_ai_cancel(uuid,uuid),vaartiva_ai_work(uuid,uuid,integer,uuid,uuid,text,text,jsonb,jsonb),vaartiva_ai_history(uuid,timestamptz,uuid),vaartiva_ai_retention(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_ai_view(uuid),vaartiva_request_ai(uuid,uuid,boolean),vaartiva_ai_heartbeat(uuid,uuid,integer,uuid,boolean),vaartiva_ai_enqueue(uuid,uuid,text),vaartiva_ai_cancel(uuid,uuid),vaartiva_ai_work(uuid,uuid,integer,uuid,uuid,text,text,jsonb,jsonb),vaartiva_ai_history(uuid,timestamptz,uuid) TO vaartiva_app;
GRANT EXECUTE ON FUNCTION vaartiva_ai_retention(integer) TO vaartiva_privacy;
COMMIT;

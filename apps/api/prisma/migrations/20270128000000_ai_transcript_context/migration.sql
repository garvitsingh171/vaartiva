BEGIN;
ALTER TABLE knowledge_governance_policies ADD COLUMN transcript_ai_context_allowed boolean NOT NULL DEFAULT false;
ALTER TABLE meeting_processing_consents DROP CONSTRAINT meeting_processing_consents_purpose_check;
ALTER TABLE meeting_processing_consents ADD CONSTRAINT meeting_processing_consents_purpose_check
 CHECK(purpose IN ('LIVE_TRANSCRIPTION','TRANSCRIPT_INDEXING','AI_SPEECH','PUBLIC_AI_CONTEXT'));
CREATE FUNCTION vaartiva_ai_context_policy_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.transcript_ai_context_allowed AND NOT OLD.transcript_ai_context_allowed AND NEW.version=OLD.version
 THEN RAISE EXCEPTION 'Public transcript context requires new approval' USING ERRCODE='23514';END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER ai_context_policy_guard BEFORE UPDATE ON knowledge_governance_policies
 FOR EACH ROW EXECUTE FUNCTION vaartiva_ai_context_policy_guard();

CREATE OR REPLACE FUNCTION vaartiva_processing_policy_allows(w uuid,p text,v text) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.knowledge_governance_policies policy WHERE policy.workspace_id=w AND policy.version=v
 AND CASE WHEN p='LIVE_TRANSCRIPTION' THEN policy.live_transcription_allowed OR policy.transcript_indexing_allowed
 WHEN p='TRANSCRIPT_INDEXING' THEN policy.transcript_indexing_allowed
 WHEN p='PUBLIC_AI_CONTEXT' THEN policy.transcript_ai_context_allowed AND policy.public_ai_allowed ELSE false END)
$$;

CREATE FUNCTION vaartiva_ai_context_allowed(sid uuid,at_time timestamptz) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT public.vaartiva_transcript_consent_state(sid,at_time) AND EXISTS(
 SELECT 1 FROM public.meeting_media_sessions s JOIN public.knowledge_governance_policies policy ON policy.workspace_id=s.workspace_id
 WHERE s.id=sid AND policy.public_ai_allowed AND policy.transcript_ai_context_allowed
 AND NOT EXISTS(SELECT 1 FROM public.meeting_participants p JOIN public.workspace_members m ON m.id=p.workspace_member_id
 WHERE p.meeting_id=s.meeting_id AND NOT COALESCE((SELECT c.decision='GRANTED' AND c.policy_version=policy.version AND c.decided_at<=at_time
 FROM public.meeting_processing_consents c WHERE c.session_id=sid AND c.user_id=m.user_id AND c.purpose='PUBLIC_AI_CONTEXT' ORDER BY c.sequence DESC LIMIT 1),false)))
$$;

-- Original sources remain in meeting scope. No publication, copy or memory grant
-- is manufactured. Only current finalized indexed segments can enter this path.
ALTER FUNCTION vaartiva_public_ai_source(uuid,uuid,uuid,uuid) RENAME TO vaartiva_public_ai_published_source;
REVOKE ALL ON FUNCTION vaartiva_public_ai_published_source(uuid,uuid,uuid,uuid) FROM vaartiva_app;
CREATE FUNCTION vaartiva_public_ai_source(sid uuid,doc uuid,ver uuid,run uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT public.vaartiva_public_ai_published_source(sid,doc,ver,run) OR EXISTS(
 SELECT 1 FROM public.transcript_segments t JOIN public.transcript_segment_revisions r ON r.segment_id=t.id
 JOIN public.meeting_media_sessions s ON s.id=t.session_id
 JOIN public.knowledge_documents d ON d.id=t.document_id AND d.active_version_id=r.version_id AND d.deleted_at IS NULL
 JOIN public.knowledge_document_versions v ON v.id=r.version_id AND v.status='READY' AND v.scan_status='CLEAN' AND v.cleaned_at IS NULL
 JOIN public.knowledge_ingestion_runs k ON k.id=v.published_run_id AND k.status='READY'
 WHERE t.session_id=sid AND t.meeting_id=s.meeting_id AND t.workspace_id=s.workspace_id AND d.id=doc AND v.id=ver AND k.id=run
 AND public.vaartiva_meeting_role(t.meeting_id) IS NOT NULL AND r.invalidated_at IS NULL AND r.retain_until>clock_timestamp()
 AND public.vaartiva_ai_context_allowed(sid,r.started_at) AND public.vaartiva_transcript_version_eligible(ver))
$$;
CREATE OR REPLACE FUNCTION vaartiva_ai_refs_current(sid uuid,refs jsonb) RETURNS boolean
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE ref jsonb;doc uuid;
BEGIN
 IF refs IS NULL OR jsonb_typeof(refs)<>'array' OR jsonb_array_length(refs)>4 THEN RETURN false;END IF;
 FOR ref IN SELECT value FROM jsonb_array_elements(refs) LOOP
  IF ref->>'type'='DOCUMENT_VERSION' THEN doc:=(ref->>'documentId')::uuid;
  ELSIF ref->>'type'='TRANSCRIPT_SEGMENT' THEN
   SELECT t.document_id INTO doc FROM public.transcript_segments t JOIN public.transcript_segment_revisions r ON r.segment_id=t.id
   JOIN public.meeting_media_sessions s ON s.id=t.session_id WHERE t.id=(ref->>'segmentId')::uuid AND t.session_id=sid
   AND t.session_id=(ref->>'sessionId')::uuid AND t.meeting_id=(ref->>'meetingId')::uuid
   AND s.occurrence_id IS NOT DISTINCT FROM (ref->>'occurrenceId')::uuid AND r.revision=(ref->>'revision')::integer AND r.version_id=(ref->'citation'->>'versionId')::uuid;
  ELSE RETURN false;END IF;
  IF doc IS NULL OR NOT public.vaartiva_public_ai_source(sid,doc,(ref->'citation'->>'versionId')::uuid,(ref->'citation'->>'runId')::uuid) THEN RETURN false;END IF;
 END LOOP;RETURN true;
END $$;

CREATE FUNCTION vaartiva_ai_context_status(sid uuid) RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE result jsonb;p public.knowledge_governance_policies;c public.meeting_processing_consents;
BEGIN
 result:=public.vaartiva_ai_view(sid);
 SELECT * INTO p FROM public.knowledge_governance_policies WHERE workspace_id=(result->>'workspaceId')::uuid;
 SELECT * INTO c FROM public.meeting_processing_consents WHERE session_id=sid AND user_id=public.vaartiva_registered_user_id() AND purpose='PUBLIC_AI_CONTEXT' ORDER BY sequence DESC LIMIT 1;
 RETURN jsonb_build_object('meetingId',result->'meetingId','sessionId',sid,'policyVersion',COALESCE(p.version,'UNAVAILABLE'),
 'notice',COALESCE(p.notice,'Public transcript context is disabled.'),'allowed',COALESCE(p.transcript_ai_context_allowed AND p.public_ai_allowed,false),
 'enabled',COALESCE(p.transcript_ai_context_allowed,false),'canManage',false,
 'decision',CASE WHEN c.policy_version IS DISTINCT FROM p.version THEN 'UNKNOWN' ELSE COALESCE(c.decision,'UNKNOWN') END,'revision',COALESCE(c.sequence,0)::text);
END $$;

-- Keep withdrawal purpose-specific: speech/context refusal must not erase the
-- separately consented transcript. It invalidates derived AI answers instead.
CREATE OR REPLACE FUNCTION vaartiva_transcript_invalidate() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE sid uuid;
BEGIN
 IF TG_TABLE_NAME='meeting_processing_consents' THEN
  IF NEW.decision='GRANTED' OR NEW.purpose NOT IN ('LIVE_TRANSCRIPTION','TRANSCRIPT_INDEXING') THEN RETURN NEW;END IF;
  sid:=NEW.session_id;
 ELSE
  IF NEW.requested OR NOT OLD.requested THEN RETURN NEW;END IF;sid:=NEW.session_id;
 END IF;
 UPDATE public.transcript_segment_revisions SET invalidated_at=COALESCE(invalidated_at,clock_timestamp()) WHERE segment_id IN(SELECT id FROM public.transcript_segments WHERE session_id=sid);
 RETURN NEW;
END $$;
CREATE FUNCTION vaartiva_ai_context_revoked() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.purpose='PUBLIC_AI_CONTEXT' AND NEW.decision<>'GRANTED' THEN
 UPDATE public.meeting_ai_interactions SET invalidated_at=COALESCE(invalidated_at,clock_timestamp()),
 status=CASE WHEN status IN ('QUEUED','GENERATING','SPEAKING') THEN 'FAILED' ELSE status END,
 failure_code='CONTEXT_UNAVAILABLE' WHERE session_id=NEW.session_id AND sources @> '[{"type":"TRANSCRIPT_SEGMENT"}]';
 END IF;RETURN NEW;
END $$;
CREATE TRIGGER ai_context_revoked AFTER INSERT ON meeting_processing_consents FOR EACH ROW EXECUTE FUNCTION vaartiva_ai_context_revoked();
REVOKE ALL ON FUNCTION vaartiva_ai_context_policy_guard(),vaartiva_ai_context_allowed(uuid,timestamptz),vaartiva_public_ai_source(uuid,uuid,uuid,uuid),vaartiva_ai_context_status(uuid),vaartiva_ai_context_revoked() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_public_ai_source(uuid,uuid,uuid,uuid),vaartiva_ai_context_status(uuid) TO vaartiva_app;
-- Extend the existing revision-checked consent operation for the new purpose.
CREATE OR REPLACE FUNCTION vaartiva_decide_processing_consent(s uuid,p text,d text,v text,r uuid,expected bigint) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE session public.meeting_media_sessions; prior public.meeting_processing_consents;
 current_decision public.meeting_processing_consents; result uuid;
 u uuid:=public.vaartiva_registered_user_id(); g uuid:=public.vaartiva_guest_id();
BEGIN
 IF s IS NULL OR p IS NULL OR p NOT IN ('LIVE_TRANSCRIPTION','TRANSCRIPT_INDEXING','PUBLIC_AI_CONTEXT')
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
 IF p<>'PUBLIC_AI_CONTEXT' THEN UPDATE public.meeting_knowledge_indexing SET revision=revision+1,updated_at=clock_timestamp() WHERE session_id=s;END IF;
 INSERT INTO public.access_audits(workspace_id,meeting_id,actor_user_id,actor_guest_id,action,target_type,target_id,request_id,resulting_value)
 VALUES(session.workspace_id,session.meeting_id,u,g,'knowledge.consent.decided','knowledge',result,r,p||':'||d);
 RETURN result;
END $$;

CREATE OR REPLACE FUNCTION vaartiva_transcript_provenance(vid uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT jsonb_build_object('speakerMembershipId',s.speaker_membership_id,'segmentId',s.id,'sessionId',s.session_id,'meetingId',s.meeting_id,'occurrenceId',session.occurrence_id,'revision',r.revision,'startedAt',r.started_at,'endedAt',r.ended_at)
 FROM public.transcript_segment_revisions r JOIN public.transcript_segments s ON s.id=r.segment_id JOIN public.meeting_media_sessions session ON session.id=s.session_id
 WHERE r.version_id=vid AND public.vaartiva_knowledge_document_access(s.document_id,'read') AND public.vaartiva_transcript_version_eligible(vid)
$$;
CREATE FUNCTION vaartiva_public_ai_validate_refs(sid uuid,refs jsonb) RETURNS boolean
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 PERFORM public.vaartiva_ai_view(sid);
 RETURN public.vaartiva_ai_refs_current(sid,refs);
END $$;
REVOKE ALL ON FUNCTION vaartiva_public_ai_validate_refs(uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_public_ai_validate_refs(uuid,jsonb) TO vaartiva_app;
CREATE OR REPLACE FUNCTION vaartiva_ai_source_deleted() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL THEN
 UPDATE public.meeting_ai_interactions r SET response=CASE WHEN EXISTS(SELECT 1 FROM public.retention_holds h WHERE h.category='AI_INTERACTION' AND h.resource_id=r.id AND h.released_at IS NULL) THEN r.response ELSE NULL END,
 status=CASE WHEN r.status IN ('QUEUED','GENERATING','SPEAKING') THEN 'FAILED' ELSE r.status END,
 invalidated_at=clock_timestamp(),failure_code='CONTEXT_UNAVAILABLE'
 WHERE r.sources @> jsonb_build_array(jsonb_build_object('documentId',NEW.id)) OR EXISTS(
 SELECT 1 FROM jsonb_array_elements(r.sources) ref JOIN public.transcript_segment_revisions tr ON tr.version_id=(ref->'citation'->>'versionId')::uuid
 WHERE ref->>'type'='TRANSCRIPT_SEGMENT' AND tr.document_id=NEW.id);
 END IF;RETURN NEW;
END $$;
COMMIT;

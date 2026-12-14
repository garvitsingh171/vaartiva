BEGIN;
CREATE TABLE meeting_transcription_streams (
 id uuid PRIMARY KEY,
 track_id uuid NOT NULL REFERENCES meeting_audio_tracks(id) ON DELETE RESTRICT,
 owner_id uuid NOT NULL,
 lease_token uuid NOT NULL DEFAULT gen_random_uuid(),
 consent_sequence bigint NOT NULL REFERENCES meeting_processing_consents(sequence) ON DELETE RESTRICT,
 policy_version varchar(100) NOT NULL,
 provider_id varchar(100) NOT NULL,
 request_revision integer NOT NULL CHECK(request_revision>0),
 retention_seconds integer NOT NULL CHECK(retention_seconds>0),
 started_at timestamptz(6) NOT NULL DEFAULT clock_timestamp(),
 lease_until timestamptz(6) NOT NULL,
 audio_started_at timestamptz(6),
 audio_through timestamptz(6),
 provider_active boolean NOT NULL DEFAULT false,
 stopped_at timestamptz(6),
 CONSTRAINT transcription_audio_interval_ck CHECK((audio_through IS NULL AND audio_started_at IS NULL) OR (audio_through IS NOT NULL AND audio_started_at IS NOT NULL AND audio_started_at>=started_at AND audio_through>audio_started_at))
);
CREATE UNIQUE INDEX transcription_stream_one_owner_idx ON meeting_transcription_streams(track_id) WHERE stopped_at IS NULL;
CREATE TABLE meeting_transcript_events (
 id uuid PRIMARY KEY,
 track_id uuid NOT NULL REFERENCES meeting_audio_tracks(id) ON DELETE RESTRICT,
 stream_id uuid REFERENCES meeting_transcription_streams(id) ON DELETE RESTRICT,
 kind varchar(8) NOT NULL CHECK(kind IN ('FINAL','GAP')),
 started_at timestamptz(6),
 ended_at timestamptz(6),
 body varchar(8000),
 language varchar(35),
 reason varchar(32),
 request_digest varchar(64) NOT NULL CHECK(request_digest ~ '^[a-f0-9]{64}$'),
 retain_until timestamptz(6) NOT NULL,
 deleted_at timestamptz(6),
 created_at timestamptz(6) NOT NULL DEFAULT clock_timestamp(),
 CONSTRAINT transcript_event_interval_ck CHECK((started_at IS NULL AND ended_at IS NULL) OR (started_at IS NOT NULL AND ended_at IS NOT NULL AND ended_at>started_at AND ended_at<=started_at+interval '30 minutes')),
 CONSTRAINT transcript_event_kind_ck CHECK(
   (kind='FINAL' AND stream_id IS NOT NULL AND started_at IS NOT NULL AND ended_at IS NOT NULL AND reason IS NULL AND body IS NOT NULL AND length(btrim(body))>0 AND octet_length(body)<=8000)
   OR (kind='GAP' AND body IS NULL AND language IS NULL AND reason IS NOT NULL AND reason IN ('CONSENT_REVOKED','CONSENT_NOT_GRANTED','TRACK_UNAVAILABLE','STT_PROVIDER_FAILURE','WORKER_INTERRUPTED','STREAM_RESTART','BACKPRESSURE','AUDIO_BUFFER_DROPPED','CAPACITY_LIMIT','MEETING_ENDED')))
);
CREATE INDEX transcript_events_track_time_idx ON meeting_transcript_events(track_id,started_at,id);
CREATE INDEX transcript_events_retention_idx ON meeting_transcript_events(retain_until,id);
CREATE UNIQUE INDEX transcript_gap_stream_reason_idx ON meeting_transcript_events(stream_id,reason) WHERE kind='GAP' AND stream_id IS NOT NULL;
ALTER TABLE meeting_transcription_streams ENABLE ROW LEVEL SECURITY;
ALTER TABLE meeting_transcript_events ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION vaartiva_claim_transcription(tid uuid,stream uuid,worker uuid,expected_request integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE gate jsonb; prior public.meeting_transcription_streams; result public.meeting_transcription_streams; sid uuid;
BEGIN
 SELECT session_id INTO sid FROM public.meeting_audio_tracks WHERE id=tid;
 PERFORM p.workspace_id FROM public.knowledge_governance_policies p JOIN public.meeting_media_sessions s ON s.workspace_id=p.workspace_id WHERE s.id=sid FOR SHARE OF p;
 PERFORM id FROM public.meeting_media_sessions WHERE id=sid FOR UPDATE;
 IF expected_request IS NOT NULL AND expected_request IS DISTINCT FROM (SELECT transcription_revision FROM public.meeting_media_sessions WHERE id=sid) THEN RAISE EXCEPTION 'Capture request changed' USING ERRCODE='40001'; END IF;
 gate:=public.vaartiva_audio_track_gate(tid);
 IF NOT (gate->>'eligible')::boolean THEN RAISE EXCEPTION 'Track ineligible' USING ERRCODE='55000'; END IF;
 IF stream IS NULL OR worker IS NULL THEN RAISE EXCEPTION 'Invalid stream owner' USING ERRCODE='22023'; END IF;
 SELECT * INTO prior FROM public.meeting_transcription_streams WHERE track_id=tid AND stopped_at IS NULL FOR UPDATE;
 IF FOUND AND prior.lease_until<=clock_timestamp() THEN
  UPDATE public.meeting_transcription_streams SET stopped_at=clock_timestamp(),provider_active=false WHERE id=prior.id;
  INSERT INTO public.meeting_transcript_events(id,track_id,stream_id,kind,reason,request_digest,retain_until)
  SELECT gen_random_uuid(),tid,prior.id,'GAP','WORKER_INTERRUPTED',repeat('0',64),clock_timestamp()+make_interval(secs=>prior.retention_seconds)
  ON CONFLICT DO NOTHING;
 ELSIF FOUND THEN
  IF prior.id<>stream OR prior.owner_id<>worker OR prior.consent_sequence<>(gate->>'consentRevision')::bigint OR prior.policy_version<>gate->>'policyVersion' OR prior.request_revision<>(SELECT transcription_revision FROM public.meeting_media_sessions WHERE id=sid)
  THEN RAISE EXCEPTION 'Stream already owned' USING ERRCODE='55000'; END IF;
  result:=prior;
 END IF;
 IF result.id IS NULL THEN
  IF EXISTS(SELECT 1 FROM public.meeting_transcription_streams WHERE id=stream)
  THEN RAISE EXCEPTION 'Stream identity conflict' USING ERRCODE='55000'; END IF;
  IF (SELECT count(*) FROM public.meeting_transcription_streams st JOIN public.meeting_audio_tracks t ON t.id=st.track_id WHERE t.session_id=sid)>=1200
  THEN RAISE EXCEPTION 'Stream capacity reached' USING ERRCODE='54000'; END IF;
  INSERT INTO public.meeting_transcription_streams(id,track_id,owner_id,consent_sequence,policy_version,provider_id,request_revision,retention_seconds,lease_until)
  VALUES(stream,tid,worker,(gate->>'consentRevision')::bigint,gate->>'policyVersion',gate->>'providerId',
  (SELECT transcription_revision FROM public.meeting_media_sessions WHERE id=sid),
  (SELECT transcription_max_age_seconds FROM public.knowledge_governance_policies WHERE workspace_id=(gate->>'workspaceId')::uuid),clock_timestamp()+interval '1 second') RETURNING * INTO result;
 END IF;
 RETURN gate||jsonb_build_object('streamId',result.id,'leaseToken',result.lease_token,'startedAt',result.started_at,'leaseUntil',result.lease_until,'validForMs',GREATEST(0,LEAST(1000,extract(epoch FROM result.lease_until-clock_timestamp())*1000))::integer);
END $$;

CREATE FUNCTION vaartiva_renew_transcription(stream uuid,token uuid,audio_start timestamptz,audio_end timestamptz,active boolean,expected_request integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE st public.meeting_transcription_streams; gate jsonb; sid uuid;
BEGIN
 SELECT t.session_id INTO sid FROM public.meeting_transcription_streams s JOIN public.meeting_audio_tracks t ON t.id=s.track_id WHERE s.id=stream;
 PERFORM p.workspace_id FROM public.knowledge_governance_policies p JOIN public.meeting_media_sessions s ON s.workspace_id=p.workspace_id WHERE s.id=sid FOR SHARE OF p;
 PERFORM id FROM public.meeting_media_sessions WHERE id=sid FOR UPDATE;
 SELECT * INTO st FROM public.meeting_transcription_streams WHERE id=stream AND lease_token=token FOR UPDATE;
 IF NOT FOUND OR st.stopped_at IS NOT NULL OR st.lease_until<=clock_timestamp() OR st.started_at<clock_timestamp()-interval '10 minutes'
 THEN RAISE EXCEPTION 'Stream lease expired' USING ERRCODE='55000'; END IF;
 IF st.request_revision IS DISTINCT FROM (SELECT transcription_revision FROM public.meeting_media_sessions WHERE id=sid)
 OR expected_request IS NOT NULL AND st.request_revision<>expected_request THEN RAISE EXCEPTION 'Capture request changed' USING ERRCODE='40001'; END IF;
 gate:=public.vaartiva_audio_track_gate(st.track_id);
 IF NOT (gate->>'eligible')::boolean OR st.consent_sequence<>(gate->>'consentRevision')::bigint OR st.policy_version<>gate->>'policyVersion' OR st.provider_id<>gate->>'providerId'
 THEN RAISE EXCEPTION 'Stream no longer authorized' USING ERRCODE='55000'; END IF;
 IF (audio_start IS NULL)<>(audio_end IS NULL) OR (audio_start IS NOT NULL AND (
  audio_start<st.started_at OR audio_end<=audio_start OR audio_end>st.lease_until OR audio_end>clock_timestamp()+interval '100 milliseconds'
  OR st.audio_started_at IS NOT NULL AND (audio_start<>st.audio_started_at OR audio_end<st.audio_through)))
 THEN RAISE EXCEPTION 'Invalid audio interval' USING ERRCODE='22023'; END IF;
 UPDATE public.meeting_transcription_streams SET lease_until=clock_timestamp()+interval '1 second',audio_started_at=COALESCE(audio_start,audio_started_at),audio_through=COALESCE(audio_end,audio_through),provider_active=COALESCE(active,false) WHERE id=stream RETURNING * INTO st;
 RETURN gate||jsonb_build_object('streamId',st.id,'leaseToken',st.lease_token,'startedAt',st.started_at,'leaseUntil',st.lease_until,'validForMs',1000);
END $$;

CREATE FUNCTION vaartiva_store_transcript_event(tid uuid,stream uuid,token uuid,event uuid,k text,t0 timestamptz,t1 timestamptz,content text,lang text,why text,hash text,expected_request integer DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE track public.meeting_audio_tracks; st public.meeting_transcription_streams; gate jsonb; prior public.meeting_transcript_events; lifetime integer;
BEGIN
 SELECT * INTO track FROM public.meeting_audio_tracks WHERE id=tid;
 PERFORM workspace_id FROM public.knowledge_governance_policies WHERE workspace_id=track.workspace_id FOR SHARE;
 PERFORM id FROM public.meeting_media_sessions WHERE id=track.session_id FOR UPDATE;
 IF NOT public.vaartiva_transcription_host(track.session_id) THEN RAISE EXCEPTION 'Transcript unavailable' USING ERRCODE='42501'; END IF;
 IF event IS NULL OR k IS NULL OR k NOT IN ('FINAL','GAP') OR hash IS NULL OR hash!~'^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'Invalid event' USING ERRCODE='22023'; END IF;
 IF (t0 IS NULL)<>(t1 IS NULL) OR t0 IS NOT NULL AND (t0<(SELECT started_at FROM public.meeting_media_sessions WHERE id=track.session_id) OR t1>clock_timestamp()+interval '100 milliseconds')
 THEN RAISE EXCEPTION 'Invalid meeting interval' USING ERRCODE='22023'; END IF;
 SELECT * INTO st FROM public.meeting_transcription_streams WHERE id=stream AND track_id=tid AND lease_token=token;
 IF stream IS NOT NULL AND NOT FOUND THEN RAISE EXCEPTION 'Stream unavailable' USING ERRCODE='42501'; END IF;
 SELECT * INTO prior FROM public.meeting_transcript_events WHERE id=event;
 IF FOUND THEN
  IF prior.track_id<>tid OR prior.stream_id IS DISTINCT FROM stream OR prior.request_digest<>hash OR prior.deleted_at IS NOT NULL
  THEN RAISE EXCEPTION 'Event conflict' USING ERRCODE='55000'; END IF;
  RETURN prior.id;
 END IF;
 IF (SELECT count(*) FROM public.meeting_transcript_events e JOIN public.meeting_audio_tracks t ON t.id=e.track_id WHERE t.session_id=track.session_id)>=1200 THEN RAISE EXCEPTION 'Event capacity reached' USING ERRCODE='54000'; END IF;
 IF k='FINAL' THEN
  gate:=public.vaartiva_audio_track_gate(tid);
  IF NOT COALESCE((gate->>'eligible')::boolean,false) OR st.id IS NULL OR st.stopped_at IS NOT NULL OR st.lease_until<=clock_timestamp()
   OR NOT st.provider_active OR st.consent_sequence<>(gate->>'consentRevision')::bigint OR st.policy_version<>gate->>'policyVersion'
   OR st.request_revision IS DISTINCT FROM (SELECT transcription_revision FROM public.meeting_media_sessions WHERE id=track.session_id)
   OR expected_request IS NOT NULL AND st.request_revision<>expected_request
   OR t0 IS NULL OR t1 IS NULL OR st.audio_started_at IS NULL OR t0<st.audio_started_at OR t1>st.audio_through
   OR content IS NULL OR lang IS NOT NULL AND (length(lang)>35 OR lang!~'^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*$')
  THEN RAISE EXCEPTION 'Final segment not authorized' USING ERRCODE='55000'; END IF;
 ELSIF stream IS NOT NULL THEN
  SELECT * INTO prior FROM public.meeting_transcript_events WHERE stream_id=stream AND reason=why AND kind='GAP';
  IF FOUND THEN RETURN prior.id; END IF;
 END IF;
 lifetime:=st.retention_seconds;
 IF lifetime IS NULL THEN SELECT transcription_max_age_seconds INTO lifetime FROM public.knowledge_governance_policies WHERE workspace_id=track.workspace_id AND live_transcription_allowed; END IF;
 IF lifetime IS NULL THEN RAISE EXCEPTION 'Approved retention required' USING ERRCODE='55000'; END IF;
 INSERT INTO public.meeting_transcript_events(id,track_id,stream_id,kind,started_at,ended_at,body,language,reason,request_digest,retain_until)
 VALUES(event,tid,stream,k,t0,t1,content,lang,why,hash,COALESCE(t0,clock_timestamp())+make_interval(secs=>lifetime));
 IF k='GAP' AND stream IS NOT NULL THEN
  UPDATE public.meeting_transcription_streams SET stopped_at=COALESCE(stopped_at,clock_timestamp()),provider_active=false WHERE id=stream AND lease_token=token;
 END IF;
 RETURN event;
END $$;

-- Meeting reads remain registered, role- and workspace-scoped. A guest can give
-- consent, but never gains transcript/knowledge retrieval from doing so.
CREATE FUNCTION vaartiva_read_transcript_events(sid uuid,before_time timestamptz,before_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE mid uuid;
BEGIN
 SELECT meeting_id INTO mid FROM public.meeting_media_sessions WHERE id=sid;
 IF public.vaartiva_meeting_role(mid) IS NULL THEN RAISE EXCEPTION 'Transcript unavailable' USING ERRCODE='42501'; END IF;
 RETURN COALESCE((SELECT jsonb_agg(row_to_json(page)) FROM (
 SELECT e.id,e.kind,e.started_at AS "startedAt",e.ended_at AS "endedAt",e.body AS text,e.language,e.reason,e.stream_id AS "streamId",e.track_id AS "trackId",t.identity,e.created_at AS "createdAt"
 FROM public.meeting_transcript_events e JOIN public.meeting_audio_tracks t ON t.id=e.track_id
 WHERE t.session_id=sid AND e.deleted_at IS NULL AND e.retain_until>clock_timestamp()
 AND (before_time IS NULL OR (e.created_at,e.id)<(before_time,before_id))
 ORDER BY e.created_at DESC,e.id DESC LIMIT 50) page),'[]'::jsonb);
END $$;
CREATE FUNCTION vaartiva_delete_transcript_capture(sid uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE total integer;
BEGIN
 PERFORM id FROM public.meeting_media_sessions WHERE id=sid FOR UPDATE;
 IF NOT public.vaartiva_transcription_host(sid) THEN RAISE EXCEPTION 'Transcript unavailable' USING ERRCODE='42501'; END IF;
 UPDATE public.meeting_media_sessions SET transcription_requested=false,transcription_revision=transcription_revision+1 WHERE id=sid;
 UPDATE public.meeting_transcription_streams SET stopped_at=COALESCE(stopped_at,clock_timestamp()),provider_active=false WHERE track_id IN(SELECT id FROM public.meeting_audio_tracks WHERE session_id=sid);
 UPDATE public.meeting_transcript_events SET deleted_at=clock_timestamp() WHERE deleted_at IS NULL AND track_id IN(SELECT id FROM public.meeting_audio_tracks WHERE session_id=sid);
 GET DIAGNOSTICS total=ROW_COUNT;
 INSERT INTO public.access_audits(workspace_id,meeting_id,actor_user_id,action,target_type,target_id,request_id)
 SELECT workspace_id,meeting_id,public.vaartiva_registered_user_id(),'transcription.deleted','meeting_media_session',id,gen_random_uuid() FROM public.meeting_media_sessions WHERE id=sid;
 RETURN total;
END $$;

ALTER TABLE retention_holds DROP CONSTRAINT retention_hold_category_check;
ALTER TABLE retention_holds ADD CONSTRAINT retention_hold_category_check CHECK(category IN ('AUTH_SESSION','AUTH_VERIFICATION','PRIVACY_CHALLENGE','SECURITY_EVENT','DOCUMENT_VERSION','WORKSPACE_FILE','KNOWLEDGE_DOCUMENT','AGENT_MEMORY','TRANSCRIPT_CAPTURE'));
CREATE FUNCTION vaartiva_transcription_retention(batch integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE total integer;
BEGIN
 IF batch IS NULL OR batch NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'Invalid batch' USING ERRCODE='22023'; END IF;
 DELETE FROM public.meeting_transcript_events WHERE id IN (
  SELECT e.id FROM public.meeting_transcript_events e WHERE (e.retain_until<=clock_timestamp() OR e.deleted_at IS NOT NULL)
  AND NOT EXISTS(SELECT 1 FROM public.retention_holds h WHERE h.category='TRANSCRIPT_CAPTURE' AND h.resource_id=e.id AND h.released_at IS NULL)
  ORDER BY e.retain_until,e.id FOR UPDATE SKIP LOCKED LIMIT batch);
 GET DIAGNOSTICS total=ROW_COUNT;
 IF total>0 THEN INSERT INTO public.retention_runs(category,policy_version,deleted_count) VALUES('TRANSCRIPT_CAPTURE','CAPTURE_POLICY_SNAPSHOT',total); END IF;
 RETURN total;
END $$;

CREATE FUNCTION vaartiva_stop_meeting_transcription() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.ended_at IS NOT NULL AND OLD.ended_at IS NULL THEN
  INSERT INTO public.meeting_transcript_events(id,track_id,stream_id,kind,reason,request_digest,retain_until)
  SELECT gen_random_uuid(),st.track_id,st.id,'GAP','MEETING_ENDED',repeat('0',64),clock_timestamp()+make_interval(secs=>st.retention_seconds)
  FROM public.meeting_transcription_streams st JOIN public.meeting_audio_tracks t ON t.id=st.track_id WHERE t.session_id=NEW.id AND st.stopped_at IS NULL ON CONFLICT DO NOTHING;
  UPDATE public.meeting_audio_tracks SET ended_at=COALESCE(ended_at,clock_timestamp()) WHERE session_id=NEW.id;
  UPDATE public.meeting_transcription_streams SET stopped_at=COALESCE(stopped_at,clock_timestamp()),provider_active=false WHERE track_id IN(SELECT id FROM public.meeting_audio_tracks WHERE session_id=NEW.id);
 END IF; RETURN NEW;
END $$;
CREATE TRIGGER meeting_transcription_end AFTER UPDATE OF ended_at ON meeting_media_sessions FOR EACH ROW EXECUTE FUNCTION vaartiva_stop_meeting_transcription();
REVOKE ALL ON FUNCTION vaartiva_claim_transcription(uuid,uuid,uuid,integer),vaartiva_renew_transcription(uuid,uuid,timestamptz,timestamptz,boolean,integer),vaartiva_store_transcript_event(uuid,uuid,uuid,uuid,text,timestamptz,timestamptz,text,text,text,text,integer),vaartiva_read_transcript_events(uuid,timestamptz,uuid),vaartiva_delete_transcript_capture(uuid),vaartiva_transcription_retention(integer),vaartiva_stop_meeting_transcription() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_claim_transcription(uuid,uuid,uuid,integer),vaartiva_renew_transcription(uuid,uuid,timestamptz,timestamptz,boolean,integer),vaartiva_store_transcript_event(uuid,uuid,uuid,uuid,text,timestamptz,timestamptz,text,text,text,text,integer),vaartiva_read_transcript_events(uuid,timestamptz,uuid),vaartiva_delete_transcript_capture(uuid) TO vaartiva_app;
GRANT EXECUTE ON FUNCTION vaartiva_transcription_retention(integer) TO vaartiva_privacy;
CREATE FUNCTION vaartiva_transcription_context(sid uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE session public.meeting_media_sessions;
BEGIN
 SELECT * INTO session FROM public.meeting_media_sessions WHERE id=sid;
 IF NOT public.vaartiva_transcription_host(sid) THEN RAISE EXCEPTION 'Transcription unavailable' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('workspaceId',session.workspace_id,'meetingId',session.meeting_id,'sessionId',session.id,'roomName',session.room_name,'requested',session.transcription_requested,'revision',session.transcription_revision);
END $$;
CREATE FUNCTION vaartiva_transcription_status(mid uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE session public.meeting_media_sessions; policy public.knowledge_governance_policies; consent public.meeting_processing_consents; u uuid:=public.vaartiva_registered_user_id();g uuid:=public.vaartiva_guest_id(); active_count integer;
BEGIN
 IF (SELECT count(*) FROM public.vaartiva_media_credential_state(mid))<>1 THEN RAISE EXCEPTION 'Current meeting context is ambiguous or unavailable' USING ERRCODE='42501'; END IF;
 SELECT s.* INTO session FROM public.vaartiva_media_credential_state(mid) actor JOIN public.meeting_media_sessions s ON s.id=actor.session_id;
 IF NOT FOUND OR NOT (
  u IS NOT NULL AND public.vaartiva_meeting_role(mid) IS NOT NULL OR
  EXISTS(SELECT 1 FROM public.vaartiva_media_credential_state(mid) actor WHERE actor.session_id=session.id))
 THEN RAISE EXCEPTION 'Transcription unavailable' USING ERRCODE='42501'; END IF;
 SELECT * INTO policy FROM public.knowledge_governance_policies WHERE workspace_id=session.workspace_id;
 SELECT * INTO consent FROM public.meeting_processing_consents WHERE session_id=session.id AND purpose='LIVE_TRANSCRIPTION' AND user_id IS NOT DISTINCT FROM u AND guest_id IS NOT DISTINCT FROM g ORDER BY sequence DESC LIMIT 1;
 SELECT count(*) INTO active_count FROM public.meeting_transcription_streams st JOIN public.meeting_audio_tracks t ON t.id=st.track_id
 WHERE t.session_id=session.id AND t.ended_at IS NULL AND NOT t.muted AND st.stopped_at IS NULL AND st.provider_active AND st.lease_until>clock_timestamp() AND st.policy_version=policy.version
 AND st.request_revision=session.transcription_revision
 AND EXISTS(SELECT 1 FROM public.meeting_processing_consents c WHERE c.sequence=st.consent_sequence AND c.decision='GRANTED' AND NOT EXISTS(SELECT 1 FROM public.meeting_processing_consents newer WHERE newer.session_id=c.session_id AND newer.purpose=c.purpose AND newer.user_id IS NOT DISTINCT FROM c.user_id AND newer.guest_id IS NOT DISTINCT FROM c.guest_id AND newer.sequence>c.sequence));
 RETURN jsonb_build_object('sessionId',session.id,'occurrenceId',session.occurrence_id,'requested',session.transcription_requested,'revision',session.transcription_revision,
 'canManage',COALESCE(public.vaartiva_meeting_role(mid)::text,'') IN ('HOST','CO_HOST'),
 'myDecision',COALESCE(CASE WHEN consent.policy_version=policy.version OR consent.decision<>'GRANTED' THEN consent.decision ELSE 'UNKNOWN' END,'UNKNOWN'),
 'consentRevision',COALESCE(consent.sequence,0)::text,'activeStreams',active_count,
 'policy',CASE WHEN policy.workspace_id IS NULL THEN NULL ELSE jsonb_build_object('version',policy.version,'notice',policy.notice,'allowed',policy.live_transcription_allowed,'selective',policy.selective_transcription_allowed,'providerId',policy.transcription_provider_id,'maxAgeSeconds',policy.transcription_max_age_seconds) END);
END $$;
REVOKE ALL ON FUNCTION vaartiva_transcription_context(uuid),vaartiva_transcription_status(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_transcription_context(uuid),vaartiva_transcription_status(uuid) TO vaartiva_app;

CREATE FUNCTION vaartiva_transcript_session_matches(sid uuid,mid uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT public.vaartiva_meeting_role(mid) IS NOT NULL AND EXISTS(SELECT 1 FROM public.meeting_media_sessions WHERE id=sid AND meeting_id=mid)
$$;
CREATE FUNCTION vaartiva_transcription_stream_matches(sid uuid,tid uuid,stream uuid,token uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT public.vaartiva_transcription_host(sid) AND EXISTS(SELECT 1 FROM public.meeting_transcription_streams s JOIN public.meeting_audio_tracks t ON t.id=s.track_id WHERE s.id=stream AND t.id=tid AND t.session_id=sid AND s.lease_token=token)
$$;
REVOKE ALL ON FUNCTION vaartiva_transcript_session_matches(uuid,uuid),vaartiva_transcription_stream_matches(uuid,uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_transcript_session_matches(uuid,uuid),vaartiva_transcription_stream_matches(uuid,uuid,uuid,uuid) TO vaartiva_app;

COMMIT;

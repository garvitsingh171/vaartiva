BEGIN;
ALTER TABLE knowledge_governance_policies ADD COLUMN live_transcription_allowed boolean NOT NULL DEFAULT false;
ALTER TABLE knowledge_governance_policies ADD COLUMN selective_transcription_allowed boolean NOT NULL DEFAULT false;
ALTER TABLE knowledge_governance_policies ADD COLUMN transcription_provider_id varchar(100);
ALTER TABLE knowledge_governance_policies ADD COLUMN transcription_max_age_seconds integer;
ALTER TABLE knowledge_governance_policies ADD CONSTRAINT transcription_policy_ck CHECK(
 NOT live_transcription_allowed OR (transcription_provider_id IS NOT NULL AND transcription_provider_id ~ '^[a-z][a-z0-9._-]{0,99}$'
 AND transcription_max_age_seconds IS NOT NULL AND transcription_max_age_seconds>0));
ALTER TABLE meeting_media_sessions ADD COLUMN transcription_requested boolean NOT NULL DEFAULT false;
ALTER TABLE meeting_media_sessions ADD COLUMN transcription_revision integer NOT NULL DEFAULT 0;
ALTER TABLE meeting_media_sessions ADD COLUMN transcription_observation bigint NOT NULL DEFAULT 0;

CREATE OR REPLACE FUNCTION vaartiva_governance_version_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.version=OLD.version AND (
 (NEW.notice,NEW.approval_reference,NEW.transcript_max_age_seconds,NEW.memory_max_age_seconds,NEW.transcription_provider_id,NEW.transcription_max_age_seconds)
 IS DISTINCT FROM (OLD.notice,OLD.approval_reference,OLD.transcript_max_age_seconds,OLD.memory_max_age_seconds,OLD.transcription_provider_id,OLD.transcription_max_age_seconds)
 OR NEW.transcript_indexing_allowed AND NOT OLD.transcript_indexing_allowed
 OR NEW.personal_memory_allowed AND NOT OLD.personal_memory_allowed
 OR NEW.organization_memory_allowed AND NOT OLD.organization_memory_allowed
 OR NEW.live_transcription_allowed AND NOT OLD.live_transcription_allowed
 OR NEW.selective_transcription_allowed AND NOT OLD.selective_transcription_allowed)
 THEN RAISE EXCEPTION 'Material policy changes require a new approved version' USING ERRCODE='23514'; END IF;
 NEW.updated_at:=clock_timestamp(); RETURN NEW;
END $$;

-- Purpose-specific approval: capture never depends on granting indexing.
CREATE FUNCTION vaartiva_processing_policy_allows(w uuid,p text,v text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.knowledge_governance_policies policy WHERE policy.workspace_id=w AND policy.version=v
 AND CASE WHEN p='LIVE_TRANSCRIPTION' THEN policy.live_transcription_allowed OR policy.transcript_indexing_allowed
 WHEN p='TRANSCRIPT_INDEXING' THEN policy.transcript_indexing_allowed ELSE false END)
$$;
REVOKE ALL ON FUNCTION vaartiva_processing_policy_allows(uuid,text,text) FROM PUBLIC;

CREATE TABLE meeting_audio_tracks (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 workspace_id uuid NOT NULL,
 meeting_id uuid NOT NULL,
 session_id uuid NOT NULL,
 identity varchar(100) NOT NULL,
 user_id uuid REFERENCES users(id) ON DELETE RESTRICT,
 guest_id uuid REFERENCES guest_identities(id) ON DELETE RESTRICT,
 participant_sid varchar(100) NOT NULL,
 track_sid varchar(100) NOT NULL,
 connection_revision bigint NOT NULL,
 muted boolean NOT NULL,
 observed_at timestamptz(6) NOT NULL DEFAULT clock_timestamp(),
 ended_at timestamptz(6),
 CONSTRAINT meeting_audio_tracks_actor_ck CHECK((user_id IS NULL) <> (guest_id IS NULL)),
 CONSTRAINT meeting_audio_tracks_session_fk FOREIGN KEY(workspace_id,meeting_id,session_id) REFERENCES meeting_media_sessions(workspace_id,meeting_id,id) ON DELETE RESTRICT,
 CONSTRAINT meeting_audio_tracks_publication_uq UNIQUE(session_id,participant_sid,track_sid)
);
CREATE INDEX meeting_audio_tracks_active_idx ON meeting_audio_tracks(session_id,identity) WHERE ended_at IS NULL;
ALTER TABLE meeting_audio_tracks ENABLE ROW LEVEL SECURITY;
-- No direct table privileges, including to the worker or auth role.

CREATE FUNCTION vaartiva_transcription_host(s uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.meeting_media_sessions session JOIN public.meetings m ON m.id=session.meeting_id
 JOIN public.workspaces w ON w.id=m.workspace_id AND w.closed_at IS NULL WHERE session.id=s AND session.ended_at IS NULL
 AND m.status='IN_PROGRESS' AND COALESCE(public.vaartiva_meeting_role(m.id)::text,'') IN ('HOST','CO_HOST'))
$$;
CREATE FUNCTION vaartiva_set_transcription(s uuid,expected integer,enabled boolean) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE result integer;
BEGIN
 PERFORM id FROM public.meeting_media_sessions WHERE id=s FOR UPDATE;
 IF NOT public.vaartiva_transcription_host(s) THEN RAISE EXCEPTION 'Transcription unavailable' USING ERRCODE='42501'; END IF;
 IF expected IS NULL OR enabled IS NULL OR NOT EXISTS(SELECT 1 FROM public.meeting_media_sessions WHERE id=s AND transcription_revision=expected)
 THEN RAISE EXCEPTION 'Transcription changed' USING ERRCODE='40001'; END IF;
 IF enabled AND NOT EXISTS(SELECT 1 FROM public.knowledge_governance_policies p JOIN public.meeting_media_sessions session ON session.workspace_id=p.workspace_id WHERE session.id=s AND p.live_transcription_allowed)
 THEN RAISE EXCEPTION 'Approved capture policy required' USING ERRCODE='55000'; END IF;
 UPDATE public.meeting_media_sessions SET transcription_requested=enabled,transcription_revision=transcription_revision+1 WHERE id=s RETURNING transcription_revision INTO result;
 INSERT INTO public.access_audits(workspace_id,meeting_id,actor_user_id,action,target_type,target_id,request_id,resulting_value)
 SELECT workspace_id,meeting_id,public.vaartiva_registered_user_id(),'transcription.requested','meeting_media_session',id,gen_random_uuid(),CASE WHEN enabled THEN 'REQUESTED' ELSE 'DISABLED' END FROM public.meeting_media_sessions WHERE id=s;
 RETURN result;
END $$;

-- Reserve a server/database sequence BEFORE the asynchronous LiveKit read. An
-- older response cannot supersede a newer observation, even across API replicas.
CREATE FUNCTION vaartiva_begin_audio_snapshot(s uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE session public.meeting_media_sessions;
BEGIN
 PERFORM id FROM public.meeting_media_sessions WHERE id=s FOR UPDATE;
 IF NOT public.vaartiva_transcription_host(s) THEN RAISE EXCEPTION 'Transcription unavailable' USING ERRCODE='42501'; END IF;
 UPDATE public.meeting_media_sessions SET transcription_observation=transcription_observation+1 WHERE id=s RETURNING * INTO session;
 RETURN jsonb_build_object('roomName',session.room_name,'observation',session.transcription_observation::text);
END $$;

CREATE FUNCTION vaartiva_commit_audio_snapshot(s uuid,observation bigint,publications jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE session public.meeting_media_sessions; item jsonb; u uuid; g uuid; c public.meeting_connections; ids uuid[]:='{}'; tid uuid;
BEGIN
 SELECT * INTO session FROM public.meeting_media_sessions WHERE id=s FOR UPDATE;
 IF NOT public.vaartiva_transcription_host(s) THEN RAISE EXCEPTION 'Transcription unavailable' USING ERRCODE='42501'; END IF;
 IF session.transcription_observation<>observation THEN RAISE EXCEPTION 'Observation superseded' USING ERRCODE='40001'; END IF;
 IF jsonb_typeof(publications)<>'array' OR jsonb_array_length(publications)>24 THEN RAISE EXCEPTION 'Invalid publications' USING ERRCODE='22023'; END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(publications) LOOP
  u:=NULL;g:=NULL;
  -- Only microphone audio from the trusted SDK snapshot is admitted. No client
  -- metadata, display names, speaker activity, or diarization establish identity.
  IF item->>'source'<>'MICROPHONE' OR item->>'kind'<>'AUDIO'
  OR length(item->>'participantSid') NOT BETWEEN 1 AND 100 OR length(item->>'trackSid') NOT BETWEEN 1 AND 100
  OR jsonb_typeof(item->'muted')<>'boolean' THEN CONTINUE; END IF;
  SELECT * INTO c FROM public.meeting_connections WHERE session_id=s AND identity=item->>'identity' AND status='ACTIVE' AND lease_until>clock_timestamp();
  IF NOT FOUND THEN CONTINUE; END IF;
  IF c.active_connection_id::text IS DISTINCT FROM item->>'connectionId' OR c.revision::text IS DISTINCT FROM item->>'connectionRevision' THEN CONTINUE; END IF;
  IF left(c.identity,2)='r_' THEN
   SELECT m.user_id INTO u FROM public.meeting_participants p JOIN public.workspace_members m ON m.id=p.workspace_member_id AND m.removed_at IS NULL
   JOIN public.users account ON account.id=m.user_id AND account.lifecycle_state='ACTIVE'
   WHERE p.id::text=substr(c.identity,3) AND p.meeting_id=session.meeting_id AND p.workspace_id=session.workspace_id AND p.role IN ('HOST','CO_HOST');
  ELSIF left(c.identity,2)='a_' THEN
   SELECT a.user_id INTO u FROM public.admission_requests a JOIN public.users account ON account.id=a.user_id AND account.lifecycle_state='ACTIVE'
   WHERE a.id::text=substr(c.identity,3) AND a.meeting_id=session.meeting_id AND a.workspace_id=session.workspace_id AND a.status='ADMITTED' AND a.expires_at>clock_timestamp() AND a.occurrence_id IS NOT DISTINCT FROM session.occurrence_id;
  ELSIF left(c.identity,2)='g_' THEN
   SELECT id INTO g FROM public.guest_identities WHERE id::text=substr(c.identity,3) AND meeting_id=session.meeting_id AND workspace_id=session.workspace_id
   AND status='ADMITTED' AND expires_at>clock_timestamp() AND occurrence_id IS NOT DISTINCT FROM session.occurrence_id;
  END IF;
  IF u IS NULL AND g IS NULL THEN CONTINUE; END IF;
  IF (SELECT count(*) FROM public.meeting_audio_tracks WHERE session_id=s)>=1000 AND NOT EXISTS(SELECT 1 FROM public.meeting_audio_tracks WHERE session_id=s AND participant_sid=item->>'participantSid' AND track_sid=item->>'trackSid')
  THEN RAISE EXCEPTION 'Publication capacity reached' USING ERRCODE='54000'; END IF;
  -- Multiple microphone publications for one identity are uncertain: reject all.
  IF (SELECT count(*) FROM jsonb_array_elements(publications) x WHERE x->>'identity'=c.identity AND x->>'source'='MICROPHONE' AND x->>'kind'='AUDIO')<>1 THEN CONTINUE; END IF;
  INSERT INTO public.meeting_audio_tracks(workspace_id,meeting_id,session_id,identity,user_id,guest_id,participant_sid,track_sid,connection_revision,muted)
  VALUES(session.workspace_id,session.meeting_id,s,c.identity,u,g,item->>'participantSid',item->>'trackSid',c.revision,(item->>'muted')::boolean)
  ON CONFLICT(session_id,participant_sid,track_sid) DO UPDATE SET observed_at=clock_timestamp(),muted=excluded.muted
  WHERE meeting_audio_tracks.ended_at IS NULL AND meeting_audio_tracks.identity=excluded.identity AND meeting_audio_tracks.connection_revision=excluded.connection_revision
  RETURNING id INTO tid;
  IF tid IS NOT NULL THEN ids:=array_append(ids,tid); END IF;
 END LOOP;
 UPDATE public.meeting_audio_tracks SET ended_at=clock_timestamp() WHERE session_id=s AND ended_at IS NULL AND NOT(id=ANY(ids));
 RETURN COALESCE((SELECT jsonb_agg(jsonb_build_object('id',id,'identity',identity,'participantSid',participant_sid,'trackSid',track_sid,'muted',muted)) FROM public.meeting_audio_tracks WHERE id=ANY(ids)),'[]'::jsonb);
END $$;

CREATE FUNCTION vaartiva_audio_track_gate(tid uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE track public.meeting_audio_tracks; session public.meeting_media_sessions; policy public.knowledge_governance_policies; consent public.meeting_processing_consents;
BEGIN
 SELECT * INTO track FROM public.meeting_audio_tracks WHERE id=tid;
 SELECT * INTO session FROM public.meeting_media_sessions WHERE id=track.session_id;
 IF NOT public.vaartiva_transcription_host(session.id) THEN RAISE EXCEPTION 'Transcription unavailable' USING ERRCODE='42501'; END IF;
 SELECT * INTO policy FROM public.knowledge_governance_policies WHERE workspace_id=session.workspace_id;
 SELECT * INTO consent FROM public.meeting_processing_consents WHERE session_id=session.id AND purpose='LIVE_TRANSCRIPTION'
 AND user_id IS NOT DISTINCT FROM track.user_id AND guest_id IS NOT DISTINCT FROM track.guest_id ORDER BY sequence DESC LIMIT 1;
 RETURN jsonb_build_object('eligible',COALESCE(session.transcription_requested AND policy.live_transcription_allowed
 AND track.ended_at IS NULL AND NOT track.muted AND track.observed_at>clock_timestamp()-interval '2 seconds'
 AND EXISTS(SELECT 1 FROM public.meeting_connections c WHERE c.session_id=session.id AND c.identity=track.identity AND c.status='ACTIVE' AND c.revision=track.connection_revision AND c.lease_until>clock_timestamp())
 AND ((left(track.identity,2)='r_' AND EXISTS(SELECT 1 FROM public.meeting_participants p JOIN public.workspace_members m ON m.id=p.workspace_member_id AND m.removed_at IS NULL JOIN public.users u ON u.id=m.user_id AND u.lifecycle_state='ACTIVE' WHERE p.id::text=substr(track.identity,3) AND p.meeting_id=session.meeting_id AND m.user_id=track.user_id AND p.role IN ('HOST','CO_HOST')))
 OR (left(track.identity,2)='a_' AND EXISTS(SELECT 1 FROM public.admission_requests a JOIN public.users u ON u.id=a.user_id AND u.lifecycle_state='ACTIVE' WHERE a.id::text=substr(track.identity,3) AND a.meeting_id=session.meeting_id AND a.user_id=track.user_id AND a.status='ADMITTED' AND a.expires_at>clock_timestamp() AND a.occurrence_id IS NOT DISTINCT FROM session.occurrence_id))
 OR (left(track.identity,2)='g_' AND EXISTS(SELECT 1 FROM public.guest_identities g WHERE g.id=track.guest_id AND g.meeting_id=session.meeting_id AND g.status='ADMITTED' AND g.expires_at>clock_timestamp() AND g.occurrence_id IS NOT DISTINCT FROM session.occurrence_id)))
 AND consent.decision='GRANTED' AND consent.policy_version=policy.version
 AND (policy.selective_transcription_allowed OR (
  NOT EXISTS(SELECT 1 FROM public.guest_identities g WHERE g.meeting_id=session.meeting_id AND g.status='ADMITTED' AND g.expires_at>clock_timestamp() AND g.occurrence_id IS NOT DISTINCT FROM session.occurrence_id)
  AND NOT EXISTS(SELECT 1 FROM public.admission_requests a WHERE a.meeting_id=session.meeting_id AND a.status='ADMITTED' AND a.expires_at>clock_timestamp() AND a.occurrence_id IS NOT DISTINCT FROM session.occurrence_id AND NOT EXISTS(SELECT 1 FROM public.meeting_participants p JOIN public.workspace_members m ON m.id=p.workspace_member_id AND m.removed_at IS NULL WHERE p.meeting_id=session.meeting_id AND m.user_id=a.user_id))
  AND NOT EXISTS(SELECT 1 FROM public.meeting_participants p JOIN public.workspace_members m ON m.id=p.workspace_member_id JOIN public.users contributor ON contributor.id=m.user_id
   WHERE p.meeting_id=session.meeting_id AND (m.removed_at IS NOT NULL OR contributor.lifecycle_state<>'ACTIVE' OR NOT COALESCE((SELECT c.decision='GRANTED' AND c.policy_version=policy.version FROM public.meeting_processing_consents c WHERE c.session_id=session.id AND c.user_id=m.user_id AND c.purpose='LIVE_TRANSCRIPTION' ORDER BY c.sequence DESC LIMIT 1),false))))),false),
 'consentRevision',COALESCE(consent.sequence,0)::text,'consentState',COALESCE(consent.decision,'UNKNOWN'),'policyVersion',policy.version,'providerId',policy.transcription_provider_id,
 'sessionId',session.id,'meetingId',session.meeting_id,'workspaceId',session.workspace_id,'occurrenceId',session.occurrence_id,
 'identity',track.identity,'participantSid',track.participant_sid,'trackSid',track.track_sid,'trackId',track.id);
END $$;

REVOKE ALL ON FUNCTION vaartiva_transcription_host(uuid),vaartiva_set_transcription(uuid,integer,boolean),vaartiva_begin_audio_snapshot(uuid),vaartiva_commit_audio_snapshot(uuid,bigint,jsonb),vaartiva_audio_track_gate(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_transcription_host(uuid),vaartiva_set_transcription(uuid,integer,boolean),vaartiva_begin_audio_snapshot(uuid),vaartiva_commit_audio_snapshot(uuid,bigint,jsonb),vaartiva_audio_track_gate(uuid) TO vaartiva_app;
CREATE OR REPLACE FUNCTION vaartiva_decide_processing_consent(s uuid,p text,d text,v text,r uuid,expected bigint) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE session public.meeting_media_sessions; prior public.meeting_processing_consents;
 current_decision public.meeting_processing_consents; result uuid;
 u uuid:=public.vaartiva_registered_user_id(); g uuid:=public.vaartiva_guest_id();
BEGIN
 IF s IS NULL OR p IS NULL OR p NOT IN ('LIVE_TRANSCRIPTION','TRANSCRIPT_INDEXING')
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
 UPDATE public.meeting_knowledge_indexing SET revision=revision+1,updated_at=clock_timestamp() WHERE session_id=s;
 INSERT INTO public.access_audits(workspace_id,meeting_id,actor_user_id,actor_guest_id,action,target_type,target_id,request_id,resulting_value)
 VALUES(session.workspace_id,session.meeting_id,u,g,'knowledge.consent.decided','knowledge',result,r,p||':'||d);
 RETURN result;
END $$;

COMMIT;

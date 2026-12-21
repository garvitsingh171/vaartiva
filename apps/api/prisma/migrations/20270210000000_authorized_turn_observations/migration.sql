BEGIN;
ALTER TABLE meeting_ai_sessions ADD COLUMN turn_clear_until timestamptz, ADD COLUMN human_speaking boolean NOT NULL DEFAULT true, ADD COLUMN turn_leases jsonb NOT NULL DEFAULT '[]';
CREATE FUNCTION vaartiva_facilitation_observer_allowed(sid uuid) RETURNS boolean
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE s public.meeting_media_sessions;
BEGIN
 SELECT * INTO s FROM public.meeting_media_sessions WHERE id=sid;
 IF s.id IS NULL OR s.ended_at IS NOT NULL OR NOT public.vaartiva_transcription_host(sid) THEN RETURN false;END IF;
 IF NOT EXISTS(SELECT 1 FROM public.meeting_ai_sessions a JOIN public.knowledge_governance_policies k ON k.workspace_id=s.workspace_id WHERE a.session_id=sid AND a.proactive_enabled AND k.proactive_facilitation_allowed AND k.version=a.policy_version) THEN RETURN false;END IF;
 IF EXISTS(SELECT 1 FROM public.guest_identities WHERE meeting_id=s.meeting_id AND status='ADMITTED' AND expires_at>clock_timestamp() AND occurrence_id IS NOT DISTINCT FROM s.occurrence_id) THEN RETURN false;END IF;
 RETURN NOT EXISTS(SELECT 1 FROM (
  SELECT m.user_id FROM public.meeting_participants p JOIN public.workspace_members m ON m.id=p.workspace_member_id AND m.removed_at IS NULL WHERE p.meeting_id=s.meeting_id
  UNION SELECT ar.user_id FROM public.admission_requests ar WHERE ar.meeting_id=s.meeting_id AND ar.status='ADMITTED' AND ar.expires_at>clock_timestamp() AND ar.occurrence_id IS NOT DISTINCT FROM s.occurrence_id
 ) audience WHERE NOT public.vaartiva_facilitation_granted(sid,audience.user_id,'PROACTIVE_FACILITATION'));
END $$;
CREATE FUNCTION vaartiva_record_turn_observation(sid uuid,revision integer,leases jsonb,speaking boolean,observed_ms bigint) RETURNS boolean
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE entry jsonb;tid uuid;seen uuid[]:='{}';until_time timestamptz:=to_timestamp(observed_ms/1000.0)+interval '1 second';
BEGIN
 PERFORM id FROM public.meeting_media_sessions WHERE id=sid FOR UPDATE;
 IF NOT public.vaartiva_facilitation_observer_allowed(sid) OR speaking IS NULL OR observed_ms IS NULL OR until_time<=clock_timestamp() OR until_time>clock_timestamp()+interval '1 second'
 OR NOT EXISTS(SELECT 1 FROM public.meeting_media_sessions WHERE id=sid AND transcription_requested AND transcription_revision=revision)
 THEN RETURN false;END IF;
 IF leases IS NULL OR jsonb_typeof(leases)<>'array' OR jsonb_array_length(leases)>24 THEN RETURN false;END IF;
 FOR entry IN SELECT value FROM jsonb_array_elements(leases) LOOP
  tid:=(entry->>'trackId')::uuid;
  IF tid=ANY(seen) OR NOT COALESCE((public.vaartiva_audio_track_gate(tid)->>'eligible')::boolean,false)
  OR NOT EXISTS(SELECT 1 FROM public.meeting_transcription_streams st JOIN public.meeting_audio_tracks t ON t.id=st.track_id WHERE st.id=(entry->>'streamId')::uuid AND st.lease_token=(entry->>'leaseToken')::uuid AND st.track_id=tid AND t.session_id=sid AND st.request_revision=revision AND st.provider_active AND st.stopped_at IS NULL AND st.lease_until>clock_timestamp() AND st.consent_sequence=(public.vaartiva_audio_track_gate(tid)->>'consentRevision')::bigint)
  THEN RETURN false;END IF;
  seen:=array_append(seen,tid);
 END LOOP;
 -- Silence is usable only with complete, currently authorized track coverage.
 IF NOT speaking AND EXISTS(SELECT 1 FROM public.meeting_audio_tracks WHERE session_id=sid AND ended_at IS NULL AND NOT muted AND NOT(id=ANY(seen))) THEN RETURN false;END IF;
 IF speaking AND cardinality(seen)=0 THEN RETURN false;END IF;
 UPDATE public.meeting_ai_sessions SET human_speaking=speaking,turn_clear_until=until_time,turn_leases=leases WHERE session_id=sid;
 IF speaking THEN UPDATE public.meeting_ai_interactions SET status='CANCELLED',audio_state='CANCELLED',response=NULL,failure_code='INTERRUPTED' WHERE session_id=sid AND invocation_kind='PROACTIVE' AND status IN ('QUEUED','GENERATING','SPEAKING');END IF;
 RETURN true;
END $$;
CREATE FUNCTION vaartiva_proactive_turn_ms(sid uuid) RETURNS integer
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE a public.meeting_ai_sessions;entry jsonb;seen uuid[]:='{}';tid uuid;
BEGIN
 IF NOT public.vaartiva_facilitation_observer_allowed(sid) THEN RETURN 0;END IF;
 SELECT * INTO a FROM public.meeting_ai_sessions WHERE session_id=sid;
 IF a.human_speaking OR a.turn_clear_until IS NULL OR a.turn_clear_until<=clock_timestamp() THEN RETURN 0;END IF;
 FOR entry IN SELECT value FROM jsonb_array_elements(a.turn_leases) LOOP
  tid:=(entry->>'trackId')::uuid;seen:=array_append(seen,tid);
  IF NOT COALESCE((public.vaartiva_audio_track_gate(tid)->>'eligible')::boolean,false) OR NOT EXISTS(SELECT 1 FROM public.meeting_transcription_streams st WHERE st.id=(entry->>'streamId')::uuid AND st.track_id=tid AND st.lease_token=(entry->>'leaseToken')::uuid AND st.provider_active AND st.stopped_at IS NULL AND st.lease_until>clock_timestamp() AND st.request_revision=(SELECT transcription_revision FROM public.meeting_media_sessions WHERE id=sid) AND st.consent_sequence=(public.vaartiva_audio_track_gate(tid)->>'consentRevision')::bigint) THEN RETURN 0;END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM public.meeting_audio_tracks WHERE session_id=sid AND ended_at IS NULL AND NOT muted AND NOT(id=ANY(seen))) THEN RETURN 0;END IF;
 RETURN greatest(0,least(1000,floor(extract(epoch FROM a.turn_clear_until-clock_timestamp())*1000)::integer));
END $$;
REVOKE ALL ON FUNCTION vaartiva_facilitation_observer_allowed(uuid),vaartiva_record_turn_observation(uuid,integer,jsonb,boolean,bigint),vaartiva_proactive_turn_ms(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_facilitation_observer_allowed(uuid),vaartiva_record_turn_observation(uuid,integer,jsonb,boolean,bigint),vaartiva_proactive_turn_ms(uuid) TO vaartiva_app;
CREATE OR REPLACE FUNCTION vaartiva_facilitation_current(sid uuid,rid uuid) RETURNS boolean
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
 IF public.vaartiva_proactive_turn_ms(sid)<=0 THEN RETURN false;END IF;
 IF EXISTS(SELECT 1 FROM public.meeting_ai_interactions WHERE session_id=sid AND status='QUEUED' AND invocation_kind<>'PROACTIVE') THEN RETURN false;END IF;
 IF NOT COALESCE(a.proactive_enabled,false) OR NOT EXISTS(SELECT 1 FROM public.meetings WHERE id=s.meeting_id AND status='IN_PROGRESS') THEN RETURN false;END IF;
 IF EXISTS(SELECT 1 FROM public.guest_identities WHERE meeting_id=s.meeting_id AND status='ADMITTED' AND expires_at>clock_timestamp() AND occurrence_id IS NOT DISTINCT FROM s.occurrence_id) THEN RETURN false;END IF;
 IF EXISTS(SELECT 1 FROM (
  SELECT m.user_id FROM public.meeting_participants p JOIN public.workspace_members m ON m.id=p.workspace_member_id AND m.removed_at IS NULL WHERE p.meeting_id=s.meeting_id
  UNION SELECT ar.user_id FROM public.admission_requests ar WHERE ar.meeting_id=s.meeting_id AND ar.status='ADMITTED' AND ar.expires_at>clock_timestamp() AND ar.occurrence_id IS NOT DISTINCT FROM s.occurrence_id
 ) audience WHERE NOT public.vaartiva_facilitation_granted(sid,audience.user_id,'PROACTIVE_FACILITATION')) THEN RETURN false;END IF;
 SELECT * INTO f FROM public.facilitator_suggestions WHERE id=r.source_suggestion_id AND meeting_id=s.meeting_id AND occurrence_id IS NOT DISTINCT FROM s.occurrence_id AND status='AVAILABLE' AND expires_at>clock_timestamp();
 IF f.id IS NULL THEN RETURN false;END IF;
 IF f.source_kind='agenda' THEN RETURN EXISTS(SELECT 1 FROM public.agenda_items i JOIN public.meeting_agendas g ON g.id=i.agenda_id WHERE i.id=f.source_id AND i.meeting_id=s.meeting_id AND g.occurrence_id IS NOT DISTINCT FROM s.occurrence_id AND g.revision=f.source_revision AND date_trunc('milliseconds',i.updated_at)=f.source_updated_at AND i.status='IN_PROGRESS');END IF;
 RETURN EXISTS(SELECT 1 FROM public.meeting_decisions d WHERE d.id=f.source_id AND d.meeting_id=s.meeting_id AND d.occurrence_id IS NOT DISTINCT FROM s.occurrence_id AND d.revision=f.source_revision AND date_trunc('milliseconds',d.updated_at)=f.source_updated_at AND d.status IN ('PROPOSED','DEFERRED') AND d.archived_at IS NULL);
END $$;
CREATE OR REPLACE FUNCTION vaartiva_reserve_facilitation_check(sid uuid) RETURNS boolean
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE s public.meeting_media_sessions;
BEGIN
 SELECT * INTO s FROM public.meeting_media_sessions WHERE id=sid;
 IF s.id IS NULL OR s.ended_at IS NOT NULL OR COALESCE(public.vaartiva_meeting_role(s.meeting_id)::text,'') NOT IN ('HOST','CO_HOST') THEN RETURN false;END IF;
 IF EXISTS(SELECT 1 FROM public.guest_identities WHERE meeting_id=s.meeting_id AND status='ADMITTED' AND expires_at>clock_timestamp() AND occurrence_id IS NOT DISTINCT FROM s.occurrence_id) THEN RETURN false;END IF;
 IF EXISTS(SELECT 1 FROM (
  SELECT m.user_id FROM public.meeting_participants p JOIN public.workspace_members m ON m.id=p.workspace_member_id AND m.removed_at IS NULL WHERE p.meeting_id=s.meeting_id
  UNION SELECT ar.user_id FROM public.admission_requests ar WHERE ar.meeting_id=s.meeting_id AND ar.status='ADMITTED' AND ar.expires_at>clock_timestamp() AND ar.occurrence_id IS NOT DISTINCT FROM s.occurrence_id
 ) audience WHERE NOT public.vaartiva_facilitation_granted(sid,audience.user_id,'PROACTIVE_FACILITATION')) THEN RETURN false;END IF;
 IF public.vaartiva_proactive_turn_ms(sid)<=0 THEN RETURN false;END IF;
 UPDATE public.meeting_ai_sessions a SET facilitation_check_at=clock_timestamp()
 WHERE session_id=sid AND proactive_enabled AND speech_enabled AND status='CONNECTED' AND lease_until>clock_timestamp()
 AND (facilitation_check_at IS NULL OR facilitation_check_at<clock_timestamp()-interval '5 seconds')
 AND (last_proactive_at IS NULL OR last_proactive_at<clock_timestamp()-interval '60 seconds')
 AND EXISTS(SELECT 1 FROM public.knowledge_governance_policies k WHERE k.workspace_id=s.workspace_id AND k.proactive_facilitation_allowed AND k.public_ai_voice_allowed AND k.version=a.policy_version)
 AND NOT EXISTS(SELECT 1 FROM public.meeting_ai_interactions WHERE session_id=sid AND status IN ('QUEUED','GENERATING','SPEAKING'));
 RETURN FOUND;
END $$;
CREATE OR REPLACE FUNCTION vaartiva_enqueue_proactive(sid uuid,rid uuid,suggestion uuid) RETURNS uuid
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
 IF NOT EXISTS(SELECT 1 FROM public.knowledge_governance_policies WHERE workspace_id=s.workspace_id AND proactive_facilitation_allowed AND version=a.policy_version) OR EXISTS(SELECT 1 FROM public.guest_identities WHERE meeting_id=s.meeting_id AND status='ADMITTED' AND expires_at>clock_timestamp() AND occurrence_id IS NOT DISTINCT FROM s.occurrence_id) THEN RETURN NULL;END IF;
 IF EXISTS(SELECT 1 FROM (
 SELECT m.user_id FROM public.meeting_participants p JOIN public.workspace_members m ON m.id=p.workspace_member_id AND m.removed_at IS NULL WHERE p.meeting_id=s.meeting_id
 UNION SELECT ar.user_id FROM public.admission_requests ar WHERE ar.meeting_id=s.meeting_id AND ar.status='ADMITTED' AND ar.expires_at>clock_timestamp() AND ar.occurrence_id IS NOT DISTINCT FROM s.occurrence_id
 ) audience WHERE NOT public.vaartiva_facilitation_granted(sid,audience.user_id,'PROACTIVE_FACILITATION')) THEN RETURN NULL;END IF;
 IF public.vaartiva_proactive_turn_ms(sid)<=0 THEN RETURN NULL;END IF;
 PERFORM public.vaartiva_ai_enqueue_voice(sid,rid,q,true);
 UPDATE public.meeting_ai_interactions SET invocation_kind='PROACTIVE',invocation_key=k,source_suggestion_id=suggestion WHERE id=rid;
 IF NOT public.vaartiva_facilitation_current(sid,rid) THEN DELETE FROM public.meeting_ai_interactions WHERE id=rid;RETURN NULL;END IF;
 UPDATE public.meeting_ai_sessions SET last_proactive_at=clock_timestamp() WHERE session_id=sid;
 RETURN rid;
END $$;
COMMIT;

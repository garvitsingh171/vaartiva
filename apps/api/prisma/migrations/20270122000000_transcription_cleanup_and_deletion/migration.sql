BEGIN;
CREATE FUNCTION vaartiva_transcript_manager(sid uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.meeting_media_sessions s WHERE s.id=sid AND COALESCE(public.vaartiva_meeting_role(s.meeting_id)::text,'') IN ('HOST','CO_HOST'))
$$;
CREATE OR REPLACE FUNCTION vaartiva_delete_transcript_capture(sid uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE total integer;
BEGIN
 PERFORM id FROM public.meeting_media_sessions WHERE id=sid FOR UPDATE;
 IF NOT public.vaartiva_transcript_manager(sid) THEN RAISE EXCEPTION 'Transcript unavailable' USING ERRCODE='42501'; END IF;
 UPDATE public.meeting_media_sessions SET transcription_requested=false,transcription_revision=transcription_revision+1 WHERE id=sid;
 UPDATE public.meeting_transcription_streams SET stopped_at=COALESCE(stopped_at,clock_timestamp()),provider_active=false WHERE track_id IN(SELECT id FROM public.meeting_audio_tracks WHERE session_id=sid);
 UPDATE public.meeting_transcript_events SET deleted_at=clock_timestamp() WHERE deleted_at IS NULL AND track_id IN(SELECT id FROM public.meeting_audio_tracks WHERE session_id=sid);
 GET DIAGNOSTICS total=ROW_COUNT;
 INSERT INTO public.access_audits(workspace_id,meeting_id,actor_user_id,action,target_type,target_id,request_id)
 SELECT workspace_id,meeting_id,public.vaartiva_registered_user_id(),'transcription.deleted','meeting_media_session',id,gen_random_uuid() FROM public.meeting_media_sessions WHERE id=sid;
 RETURN total;
END $$;
CREATE OR REPLACE FUNCTION vaartiva_transcription_retention(batch integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE total integer; st record;
BEGIN
 IF batch IS NULL OR batch NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'Invalid batch' USING ERRCODE='22023'; END IF;
 -- Recovery also runs when a crashed worker never returns to reclaim its track.
 -- Unknown interruption boundaries are NULL, never fabricated from persistence time.
 FOR st IN SELECT s.id,s.track_id,s.retention_seconds FROM public.meeting_transcription_streams s
 WHERE s.stopped_at IS NULL AND s.lease_until<=clock_timestamp() ORDER BY s.lease_until,s.id FOR UPDATE SKIP LOCKED LIMIT batch LOOP
  UPDATE public.meeting_transcription_streams SET stopped_at=clock_timestamp(),provider_active=false WHERE id=st.id;
  INSERT INTO public.meeting_transcript_events(id,track_id,stream_id,kind,reason,request_digest,retain_until)
  VALUES(gen_random_uuid(),st.track_id,st.id,'GAP','WORKER_INTERRUPTED',repeat('0',64),clock_timestamp()+make_interval(secs=>st.retention_seconds)) ON CONFLICT DO NOTHING;
 END LOOP;
 DELETE FROM public.meeting_transcript_events WHERE id IN (
  SELECT e.id FROM public.meeting_transcript_events e WHERE (e.retain_until<=clock_timestamp() OR e.deleted_at IS NOT NULL)
  AND NOT EXISTS(SELECT 1 FROM public.retention_holds h WHERE h.category='TRANSCRIPT_CAPTURE' AND h.resource_id=e.id AND h.released_at IS NULL)
  ORDER BY e.retain_until,e.id FOR UPDATE SKIP LOCKED LIMIT batch);
 GET DIAGNOSTICS total=ROW_COUNT;
 IF total>0 THEN INSERT INTO public.retention_runs(category,policy_version,deleted_count) VALUES('TRANSCRIPT_CAPTURE','CAPTURE_POLICY_SNAPSHOT',total); END IF;
 RETURN total;
END $$;
REVOKE ALL ON FUNCTION vaartiva_transcript_manager(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_transcript_manager(uuid) TO vaartiva_app;
CREATE FUNCTION vaartiva_capture_retention_restricted() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.transcription_max_age_seconds IS NOT NULL AND NEW.transcription_max_age_seconds>0 THEN
  UPDATE public.meeting_transcription_streams st SET retention_seconds=LEAST(st.retention_seconds,NEW.transcription_max_age_seconds)
  WHERE st.track_id IN(SELECT id FROM public.meeting_audio_tracks WHERE workspace_id=NEW.workspace_id);
  UPDATE public.meeting_transcript_events e SET retain_until=LEAST(e.retain_until,COALESCE(e.started_at,e.created_at)+make_interval(secs=>NEW.transcription_max_age_seconds))
  WHERE e.track_id IN(SELECT id FROM public.meeting_audio_tracks WHERE workspace_id=NEW.workspace_id);
 END IF; RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION vaartiva_capture_retention_restricted() FROM PUBLIC;
CREATE TRIGGER capture_retention_restricted AFTER UPDATE OF transcription_max_age_seconds ON knowledge_governance_policies
 FOR EACH ROW EXECUTE FUNCTION vaartiva_capture_retention_restricted();
COMMIT;

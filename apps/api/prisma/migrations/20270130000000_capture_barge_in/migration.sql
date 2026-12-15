BEGIN;
CREATE UNIQUE INDEX ai_capture_activity_once_idx ON access_audits(target_id,request_id)
 WHERE action='ai.capture.activity' AND target_type='meeting_media_session';
-- Activity arrives through an already consented, actively leased capture stream.
-- The public AI remains unable to subscribe to participant media.
CREATE FUNCTION vaartiva_ai_capture_barge_in(sid uuid,tid uuid,stream uuid,token uuid,revision integer,activity uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE a public.meeting_ai_sessions;r public.meeting_ai_interactions;t public.meeting_audio_tracks;
BEGIN
 PERFORM id FROM public.meeting_media_sessions WHERE id=sid FOR UPDATE;
 IF NOT public.vaartiva_transcription_host(sid)
 OR NOT EXISTS(SELECT 1 FROM public.meeting_media_sessions WHERE id=sid AND transcription_requested AND transcription_revision=revision)
 THEN RAISE EXCEPTION 'Capture authority changed' USING ERRCODE='42501';END IF;
 SELECT * INTO t FROM public.meeting_audio_tracks WHERE id=tid AND session_id=sid;
 IF t.id IS NULL OR t.user_id IS NULL OR t.ended_at IS NOT NULL OR t.muted
 OR NOT COALESCE((public.vaartiva_audio_track_gate(tid)->>'eligible')::boolean,false)
 OR NOT EXISTS(SELECT 1 FROM public.meeting_transcription_streams s
   WHERE s.id=stream AND s.track_id=tid AND s.lease_token=token AND s.request_revision=revision
   AND s.stopped_at IS NULL AND s.provider_active AND s.lease_until>clock_timestamp()
   AND s.consent_sequence=(public.vaartiva_audio_track_gate(tid)->>'consentRevision')::bigint)
 THEN RETURN NULL;END IF;
 IF activity IS NULL THEN RAISE EXCEPTION 'Activity identity required' USING ERRCODE='22023';END IF;
 -- Reuse the existing audit ledger as a content-free idempotency receipt. Record
 -- even idle observations so a delayed replay cannot cancel a later AI turn.
 IF EXISTS(SELECT 1 FROM public.access_audits WHERE target_type='meeting_media_session' AND target_id=sid AND action='ai.capture.activity' AND request_id=activity)
 OR (SELECT count(*) FROM public.access_audits WHERE target_type='meeting_media_session' AND target_id=sid AND action='ai.capture.activity')>=1200
 THEN RETURN NULL;END IF;
 INSERT INTO public.access_audits(workspace_id,meeting_id,actor_user_id,action,target_type,target_id,request_id)
 VALUES(t.workspace_id,t.meeting_id,t.user_id,'ai.capture.activity','meeting_media_session',sid,activity);
 SELECT * INTO a FROM public.meeting_ai_sessions WHERE session_id=sid;
 SELECT * INTO r FROM public.meeting_ai_interactions WHERE session_id=sid AND generation=a.generation
   AND requester_id=t.user_id AND status IN ('GENERATING','SPEAKING') AND audio_state='SPEAKING';
 IF r.id IS NULL OR NOT public.vaartiva_ai_barge_in(sid,a.dispatch_id,a.generation,a.owner_token,r.id,t.identity,t.participant_sid,t.track_sid)
 THEN RETURN NULL;END IF;
 RETURN jsonb_build_object('requestId',r.id,'generation',a.generation,'dispatchId',a.dispatch_id);
END $$;
REVOKE ALL ON FUNCTION vaartiva_ai_capture_barge_in(uuid,uuid,uuid,uuid,integer,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_ai_capture_barge_in(uuid,uuid,uuid,uuid,integer,uuid) TO vaartiva_app;
COMMIT;

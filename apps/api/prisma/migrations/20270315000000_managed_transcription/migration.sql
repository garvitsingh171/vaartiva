BEGIN;

CREATE TABLE transcription_deployments (
 id uuid PRIMARY KEY,
 mode varchar(12) NOT NULL CHECK(mode IN ('synthetic','production')),
 approval_reference varchar(120) NOT NULL UNIQUE CHECK(length(btrim(approval_reference))>=3),
 expires_at timestamptz(6) NOT NULL,
 revoked_at timestamptz(6),
 retention_seconds integer NOT NULL CHECK(retention_seconds BETWEEN 1 AND 31536000),
 reservation_seconds integer NOT NULL CHECK(reservation_seconds BETWEEN 1 AND 600),
 rate_micro_usd integer NOT NULL CHECK(rate_micro_usd BETWEEN 1 AND 100000000),
 daily_micro_usd integer NOT NULL CHECK(daily_micro_usd>0),
 workspace_daily_micro_usd integer NOT NULL CHECK(workspace_daily_micro_usd BETWEEN 1 AND daily_micro_usd),
 max_meetings integer NOT NULL CHECK(max_meetings BETWEEN 1 AND 10000),
 max_streams integer NOT NULL CHECK(max_streams BETWEEN 1 AND 10000),
 max_workspace_streams integer NOT NULL CHECK(max_workspace_streams BETWEEN 1 AND max_streams),
 max_meeting_streams integer NOT NULL CHECK(max_meeting_streams BETWEEN 1 AND LEAST(6,max_workspace_streams)),
 max_meeting_audio_seconds integer NOT NULL CHECK(max_meeting_audio_seconds BETWEEN reservation_seconds AND 86400),
 synthetic_audio_seconds integer CHECK(
  (mode='synthetic' AND synthetic_audio_seconds IS NOT NULL AND synthetic_audio_seconds BETWEEN 1 AND 300)
  OR (mode='production' AND synthetic_audio_seconds IS NULL))
);
CREATE UNIQUE INDEX transcription_deployment_one_live_idx ON transcription_deployments(mode) WHERE revoked_at IS NULL;
CREATE TABLE transcription_reservations (
 stream_id uuid PRIMARY KEY REFERENCES meeting_transcription_streams(id) ON DELETE RESTRICT ON UPDATE NO ACTION,
 deployment_id uuid NOT NULL REFERENCES transcription_deployments(id) ON DELETE RESTRICT ON UPDATE NO ACTION,
 workspace_id uuid NOT NULL,
 session_id uuid NOT NULL,
 reserved_on date NOT NULL,
 audio_ms integer NOT NULL CHECK(audio_ms BETWEEN 1000 AND 600000),
 cost_micro_usd integer NOT NULL CHECK(cost_micro_usd>0)
);
CREATE INDEX transcription_reservations_budget_idx ON transcription_reservations(reserved_on,workspace_id);
CREATE INDEX transcription_reservations_scope_idx ON transcription_reservations(deployment_id,session_id);
ALTER TABLE transcription_deployments ENABLE ROW LEVEL SECURITY;
ALTER TABLE transcription_reservations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON transcription_deployments,transcription_reservations FROM PUBLIC,vaartiva_app,vaartiva_auth,vaartiva_privacy,vaartiva_meeting_worker;

ALTER TABLE knowledge_governance_policies ADD COLUMN saved_transcription_allowed boolean NOT NULL DEFAULT false;
CREATE UNLOGGED TABLE meeting_caption_finals (
 id uuid PRIMARY KEY,
 stream_id uuid NOT NULL REFERENCES meeting_transcription_streams(id) ON DELETE CASCADE,
 body text NOT NULL CHECK(octet_length(body) BETWEEN 1 AND 8000),
 started_at timestamptz(6) NOT NULL,
 ended_at timestamptz(6) NOT NULL CHECK(ended_at>started_at),
 language varchar(35),
 request_digest varchar(64) NOT NULL,
 expires_at timestamptz(6) NOT NULL
);
CREATE INDEX meeting_caption_finals_expiry_idx ON meeting_caption_finals(expires_at);
CREATE INDEX meeting_caption_finals_stream_idx ON meeting_caption_finals(stream_id);
ALTER TABLE meeting_caption_finals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON meeting_caption_finals FROM PUBLIC,vaartiva_app,vaartiva_auth,vaartiva_privacy;

ALTER TABLE security_events DROP CONSTRAINT security_events_type_check,
 DROP CONSTRAINT security_events_target_check,
 ADD CONSTRAINT security_events_type_check CHECK (
   event_type IN ('account.profile.updated','account.preferences.updated','account.avatar.updated','account.avatar.removed',
    'authorization.denied','auth.registration.succeeded','auth.login.succeeded','auth.login.failed',
    'auth.password.reset.completed','auth.session.revoked','privacy.export.requested','privacy.export.completed',
    'privacy.export.failed','privacy.export.downloaded','privacy.deletion.requested','privacy.deletion.blocked',
    'privacy.deletion.access_revoked','privacy.deletion.completed','privacy.deletion.partial','privacy.retention.started',
    'privacy.retention.completed','privacy.retention.failed','file.cleanup.finished')
   OR (actor_type='SYSTEM' AND outcome='SUCCESS' AND target_id IS NOT NULL AND (
    (event_type IN ('workspace.transcription.approved','workspace.transcription.revoked')
     AND target_type IS NOT DISTINCT FROM 'WORKSPACE')
    OR (event_type IN ('transcription.deployment.approved','transcription.deployment.revoked')
     AND target_type IS NOT DISTINCT FROM 'TRANSCRIPTION_DEPLOYMENT')))),
 ADD CONSTRAINT security_events_target_check CHECK (
   (target_type IS NULL AND target_id IS NULL)
   OR (target_type IN ('ACCOUNT','DATA_EXPORT_REQUEST','ACCOUNT_DELETION_REQUEST','WORKSPACE_FILE') AND target_id IS NOT NULL)
   OR (target_type='WORKSPACE' AND target_id IS NOT NULL
       AND event_type IN ('workspace.transcription.approved','workspace.transcription.revoked'))
   OR (target_type='TRANSCRIPTION_DEPLOYMENT' AND target_id IS NOT NULL
       AND event_type IN ('transcription.deployment.approved','transcription.deployment.revoked')));

-- The workspace envelope names one reviewed deployment revision. Revoking or
-- replacing a deployment invalidates the old envelope without enabling new workspaces.
CREATE FUNCTION vaartiva_transcription_deployment(w uuid) RETURNS public.transcription_deployments
LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT d FROM public.knowledge_governance_policies p
 JOIN public.transcription_deployments d ON d.id::text=p.approval_scope->'managedDeepgram'->>'deploymentId'
 WHERE p.workspace_id=w AND p.transcription_provider_id='deepgram' AND NOT p.selective_transcription_allowed
  AND p.approval_scope->'managedDeepgram'->'revoked'='false'::jsonb
  AND p.approval_scope->'liveTranscriptionAllowed'='true'::jsonb
  AND p.transcription_max_age_seconds BETWEEN 1 AND d.retention_seconds
  AND d.revoked_at IS NULL AND d.expires_at>statement_timestamp()
$$;
CREATE FUNCTION vaartiva_managed_transcription_mode(w uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 PERFORM public.vaartiva_workspace_ai_member(w,false);
 RETURN (public.vaartiva_transcription_deployment(w)).mode;
END $$;
REVOKE ALL ON FUNCTION vaartiva_transcription_deployment(uuid),vaartiva_managed_transcription_mode(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_managed_transcription_mode(uuid) TO vaartiva_app;

-- Resolve current connections to verified registered workspace users. Retain
-- unrecognized/guest connections as NULL rows so they pause the whole room.
CREATE FUNCTION vaartiva_managed_capture_audience(s uuid) RETURNS TABLE(identity text,user_id uuid)
LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT c.identity,u.id
 FROM public.meeting_media_sessions sess JOIN public.meeting_connections c ON c.session_id=sess.id
 LEFT JOIN public.meeting_participants p ON 'r_'||p.id::text=c.identity AND p.meeting_id=sess.meeting_id
  AND p.workspace_id=sess.workspace_id AND p.role IN ('HOST','CO_HOST')
 LEFT JOIN public.admission_requests a ON 'a_'||a.id::text=c.identity AND a.workspace_id=sess.workspace_id
  AND a.meeting_id=sess.meeting_id AND a.occurrence_id IS NOT DISTINCT FROM sess.occurrence_id
  AND a.status='ADMITTED' AND a.expires_at>statement_timestamp()
 LEFT JOIN public.workspace_members m ON m.workspace_id=sess.workspace_id AND m.removed_at IS NULL
  AND (m.id=p.workspace_member_id OR m.user_id=a.user_id)
 LEFT JOIN public.users u ON u.id=m.user_id AND u.email_verified AND u.lifecycle_state='ACTIVE'
 WHERE sess.id=s AND sess.ended_at IS NULL AND c.status IN ('ACTIVE','TRANSFERRING')
  AND c.lease_until>statement_timestamp()
$$;
REVOKE ALL ON FUNCTION vaartiva_managed_capture_audience(uuid) FROM PUBLIC;

CREATE FUNCTION vaartiva_managed_room_consents(s uuid,v text) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT NOT EXISTS(SELECT 1 FROM public.meeting_media_sessions ms JOIN public.guest_identities g
   ON g.workspace_id=ms.workspace_id AND g.meeting_id=ms.meeting_id AND g.occurrence_id IS NOT DISTINCT FROM ms.occurrence_id
   WHERE ms.id=s AND g.status='ADMITTED' AND g.expires_at>statement_timestamp())
 AND NOT EXISTS(SELECT 1 FROM public.vaartiva_managed_capture_audience(s) a
   WHERE a.user_id IS NULL OR NOT COALESCE((SELECT c.decision='GRANTED' AND c.policy_version=v
    FROM public.meeting_processing_consents c WHERE c.session_id=s AND c.user_id=a.user_id
    AND c.purpose='LIVE_TRANSCRIPTION' ORDER BY c.sequence DESC LIMIT 1),false))
$$;
REVOKE ALL ON FUNCTION vaartiva_managed_room_consents(uuid,text) FROM PUBLIC;

ALTER FUNCTION vaartiva_audio_track_gate(uuid) RENAME TO vaartiva_pre_managed_audio_track_gate;
REVOKE EXECUTE ON FUNCTION vaartiva_pre_managed_audio_track_gate(uuid) FROM vaartiva_app;
CREATE FUNCTION vaartiva_audio_track_gate(tid uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE track public.meeting_audio_tracks; sess public.meeting_media_sessions; p public.knowledge_governance_policies;
 d public.transcription_deployments; receipt public.meeting_processing_consents; eligible boolean;
BEGIN
 SELECT * INTO track FROM public.meeting_audio_tracks WHERE id=tid;
 SELECT * INTO p FROM public.knowledge_governance_policies WHERE workspace_id=track.workspace_id;
 IF NOT COALESCE(p.approval_scope ? 'managedDeepgram',false) THEN
  RETURN public.vaartiva_pre_managed_audio_track_gate(tid);
 END IF;
 IF NOT public.vaartiva_transcription_host(track.session_id)
 THEN RAISE EXCEPTION 'Transcription unavailable' USING ERRCODE='42501'; END IF;
 SELECT * INTO sess FROM public.meeting_media_sessions WHERE id=track.session_id;
 SELECT * INTO d FROM public.vaartiva_transcription_deployment(track.workspace_id);
 SELECT * INTO receipt FROM public.meeting_processing_consents
 WHERE session_id=sess.id AND user_id=track.user_id AND purpose='LIVE_TRANSCRIPTION' ORDER BY sequence DESC LIMIT 1;
 eligible:=d.id IS NOT NULL AND sess.transcription_requested AND p.live_transcription_allowed
  AND track.ended_at IS NULL AND NOT track.muted AND track.observed_at>clock_timestamp()-interval '2 seconds'
  AND EXISTS(SELECT 1 FROM public.meeting_connections c WHERE c.session_id=sess.id AND c.identity=track.identity
   AND c.status='ACTIVE' AND c.revision=track.connection_revision AND c.lease_until>clock_timestamp())
  AND receipt.decision='GRANTED' AND receipt.policy_version=p.version
  AND EXISTS(SELECT 1 FROM public.vaartiva_managed_capture_audience(sess.id) a WHERE a.identity=track.identity AND a.user_id=track.user_id)
  AND public.vaartiva_managed_room_consents(sess.id,p.version);
 RETURN jsonb_build_object('eligible',COALESCE(eligible,false),'consentRevision',COALESCE(receipt.sequence,0)::text,
  'consentState',COALESCE(receipt.decision,'UNKNOWN'),'policyVersion',p.version,'providerId',p.transcription_provider_id,
  'sessionId',sess.id,'meetingId',sess.meeting_id,'workspaceId',sess.workspace_id,'occurrenceId',sess.occurrence_id,
  'identity',track.identity,'participantSid',track.participant_sid,'trackSid',track.track_sid,'trackId',track.id);
END $$;
REVOKE ALL ON FUNCTION vaartiva_audio_track_gate(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_audio_track_gate(uuid) TO vaartiva_app;

-- Prepaid, idempotent worst-case quota. A failed provider connection, timeout,
-- interrupted worker, or unacknowledged response does not return spend capacity.
CREATE FUNCTION vaartiva_reserve_transcription(stream uuid, gate jsonb) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE d public.transcription_deployments; w uuid:=(gate->>'workspaceId')::uuid; s uuid:=(gate->>'sessionId')::uuid;
 today date:=(clock_timestamp() AT TIME ZONE 'UTC')::date; price integer;
 global_cost bigint; local_cost bigint; total integer; workspace_total integer; meeting_total integer; meetings integer;
BEGIN
 IF EXISTS(SELECT 1 FROM public.transcription_reservations r WHERE r.stream_id=stream)
 OR NOT EXISTS(SELECT 1 FROM public.knowledge_governance_policies p WHERE p.workspace_id=w AND p.approval_scope ? 'managedDeepgram')
 THEN RETURN; END IF;
 PERFORM pg_advisory_xact_lock(hashtext('vaartiva.transcription.reserve'));
 SELECT * INTO d FROM public.vaartiva_transcription_deployment(w);
 IF d.id IS NULL THEN RAISE EXCEPTION 'Transcription approval inactive' USING ERRCODE='55000'; END IF;
 price:=ceil(d.reservation_seconds::numeric*d.rate_micro_usd/60)::integer;
 SELECT COALESCE(sum(r.cost_micro_usd),0),COALESCE(sum(r.cost_micro_usd) FILTER(WHERE r.workspace_id=w),0)
 INTO global_cost,local_cost FROM public.transcription_reservations r WHERE r.reserved_on=today;
 IF global_cost+price>d.daily_micro_usd OR local_cost+price>d.workspace_daily_micro_usd
 OR COALESCE((SELECT sum(r.audio_ms) FROM public.transcription_reservations r
      WHERE r.session_id=s AND r.deployment_id=d.id),0)+d.reservation_seconds*1000>d.max_meeting_audio_seconds*1000
 OR (d.mode='synthetic' AND COALESCE((SELECT sum(r.audio_ms) FROM public.transcription_reservations r
      WHERE r.deployment_id=d.id),0)+d.reservation_seconds*1000>d.synthetic_audio_seconds*1000)
 THEN RAISE EXCEPTION 'Transcription usage budget exhausted' USING ERRCODE='VTD01'; END IF;
 SELECT count(*),count(*) FILTER(WHERE r.workspace_id=w),count(*) FILTER(WHERE r.session_id=s),count(DISTINCT r.session_id)
 INTO total,workspace_total,meeting_total,meetings
 FROM public.transcription_reservations r JOIN public.meeting_transcription_streams st ON st.id=r.stream_id
 JOIN public.meeting_media_sessions sess ON sess.id=r.session_id
 WHERE r.deployment_id=d.id AND st.stopped_at IS NULL AND st.lease_until>clock_timestamp() AND sess.ended_at IS NULL;
 IF total>=d.max_streams OR workspace_total>=d.max_workspace_streams OR meeting_total>=d.max_meeting_streams
 OR (meeting_total=0 AND meetings>=d.max_meetings)
 THEN RAISE EXCEPTION 'Transcription capacity reached' USING ERRCODE='54000'; END IF;
 INSERT INTO public.transcription_reservations VALUES(stream,d.id,w,s,today,d.reservation_seconds*1000,price);
END $$;
CREATE FUNCTION vaartiva_reserved_transcription(stream uuid, gate jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE reservation public.transcription_reservations; deadline timestamptz;
BEGIN
 SELECT * INTO reservation FROM public.transcription_reservations r WHERE r.stream_id=stream;
 IF NOT FOUND THEN RETURN gate; END IF;
 UPDATE public.meeting_transcription_streams st SET lease_until=LEAST(st.lease_until,
  st.started_at+make_interval(secs=>reservation.audio_ms/1000),
  ((reservation.reserved_on+1)::timestamp AT TIME ZONE 'UTC'),
  (SELECT expires_at FROM public.transcription_deployments WHERE id=reservation.deployment_id))
 WHERE st.id=stream RETURNING lease_until INTO deadline;
 IF deadline<=clock_timestamp() THEN RAISE EXCEPTION 'Transcription reservation expired' USING ERRCODE='55000'; END IF;
 RETURN gate||jsonb_build_object('leaseUntil',deadline,'audioBudgetMs',reservation.audio_ms,
  'validForMs',GREATEST(0,LEAST(1000,floor(extract(epoch FROM deadline-clock_timestamp())*1000)))::integer);
END $$;
REVOKE ALL ON FUNCTION vaartiva_reserve_transcription(uuid,jsonb),vaartiva_reserved_transcription(uuid,jsonb) FROM PUBLIC;
ALTER FUNCTION vaartiva_claim_transcription(uuid,uuid,uuid,integer) RENAME TO vaartiva_claim_transcription_base;
ALTER FUNCTION vaartiva_renew_transcription(uuid,uuid,timestamptz,timestamptz,boolean,integer) RENAME TO vaartiva_renew_transcription_base;
REVOKE EXECUTE ON FUNCTION vaartiva_claim_transcription_base(uuid,uuid,uuid,integer),vaartiva_renew_transcription_base(uuid,uuid,timestamptz,timestamptz,boolean,integer) FROM vaartiva_app;
CREATE FUNCTION vaartiva_claim_transcription(tid uuid,stream uuid,worker uuid,expected_request integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE gate jsonb;
BEGIN
 gate:=public.vaartiva_claim_transcription_base(tid,stream,worker,expected_request);
 PERFORM public.vaartiva_reserve_transcription(stream,gate);
 RETURN public.vaartiva_reserved_transcription(stream,gate);
END $$;
CREATE FUNCTION vaartiva_renew_transcription(stream uuid,token uuid,audio_start timestamptz,audio_end timestamptz,active boolean,expected_request integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 RETURN public.vaartiva_reserved_transcription(stream,
  public.vaartiva_renew_transcription_base(stream,token,audio_start,audio_end,active,expected_request));
END $$;
REVOKE ALL ON FUNCTION vaartiva_claim_transcription(uuid,uuid,uuid,integer),vaartiva_renew_transcription(uuid,uuid,timestamptz,timestamptz,boolean,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_claim_transcription(uuid,uuid,uuid,integer),vaartiva_renew_transcription(uuid,uuid,timestamptz,timestamptz,boolean,integer) TO vaartiva_app;

ALTER FUNCTION vaartiva_transcription_status(uuid) RENAME TO vaartiva_pre_managed_transcription_status;
REVOKE EXECUTE ON FUNCTION vaartiva_pre_managed_transcription_status(uuid) FROM vaartiva_app;
CREATE FUNCTION vaartiva_transcription_status(mid uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE status jsonb; p public.knowledge_governance_policies; mode text; sid uuid; ready boolean; interruption text;
BEGIN
 status:=public.vaartiva_pre_managed_transcription_status(mid);
 SELECT policy.* INTO p FROM public.meeting_media_sessions s
 JOIN public.knowledge_governance_policies policy ON policy.workspace_id=s.workspace_id
 WHERE s.id=(status->>'sessionId')::uuid;
 IF NOT COALESCE(p.approval_scope ? 'managedDeepgram',false) THEN RETURN status; END IF;
 mode:=(public.vaartiva_transcription_deployment(p.workspace_id)).mode;
 sid:=(status->>'sessionId')::uuid;
 ready:=public.vaartiva_managed_room_consents(sid,p.version);
 status:=jsonb_set(status,'{policy,allowed}',to_jsonb(mode IS NOT NULL AND p.live_transcription_allowed));
 status:=jsonb_set(status,'{policy,notice}',to_jsonb(
  (p.approval_scope->'managedDeepgram'->>'notice') ||
  CASE WHEN p.saved_transcription_allowed
   THEN ' Finalized transcripts are saved for up to '||p.transcription_max_age_seconds||' seconds and are available to authorized meeting roles.'
   ELSE ' Captions are temporary and finalized text is not saved as a meeting transcript.' END));
 IF mode IS NULL OR NOT ready THEN
  status:=jsonb_set(status,'{activeStreams}','0'::jsonb);
 END IF;
 SELECT CASE WHEN e.reason='CAPACITY_LIMIT' THEN 'CAPACITY_LIMIT' ELSE 'TEMPORARILY_INTERRUPTED' END
 INTO interruption FROM public.meeting_transcript_events e JOIN public.meeting_audio_tracks t ON t.id=e.track_id
 WHERE t.session_id=sid AND e.kind='GAP' AND e.deleted_at IS NULL AND e.retain_until>clock_timestamp()
  AND e.reason IN ('CAPACITY_LIMIT','STT_PROVIDER_FAILURE','WORKER_INTERRUPTED','BACKPRESSURE')
  AND e.created_at>clock_timestamp()-interval '20 seconds' ORDER BY e.created_at DESC LIMIT 1;
 RETURN status||jsonb_build_object('managed',true,'managedMode',mode,'roomConsentReady',ready,'interruption',interruption);
END $$;
REVOKE ALL ON FUNCTION vaartiva_transcription_status(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_transcription_status(uuid) TO vaartiva_app;

ALTER FUNCTION vaartiva_set_transcription(uuid,integer,boolean) RENAME TO vaartiva_pre_managed_set_transcription;
REVOKE EXECUTE ON FUNCTION vaartiva_pre_managed_set_transcription(uuid,integer,boolean) FROM vaartiva_app;
CREATE FUNCTION vaartiva_set_transcription(s uuid,expected integer,enabled boolean) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE revision integer; p public.knowledge_governance_policies;
BEGIN
 revision:=public.vaartiva_pre_managed_set_transcription(s,expected,enabled);
 IF enabled THEN
  SELECT policy.* INTO p FROM public.knowledge_governance_policies policy
  JOIN public.meeting_media_sessions m ON m.workspace_id=policy.workspace_id WHERE m.id=s;
  IF p.approval_scope ? 'managedDeepgram' AND (public.vaartiva_transcription_deployment(p.workspace_id)).id IS NULL
  THEN RAISE EXCEPTION 'Active deployment approval required' USING ERRCODE='55000'; END IF;
 END IF;
 RETURN revision;
END $$;
REVOKE ALL ON FUNCTION vaartiva_set_transcription(uuid,integer,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_set_transcription(uuid,integer,boolean) TO vaartiva_app;

ALTER FUNCTION vaartiva_save_workspace_ai(uuid,integer,jsonb,boolean,boolean) RENAME TO vaartiva_pre_managed_save_workspace_ai;
REVOKE EXECUTE ON FUNCTION vaartiva_pre_managed_save_workspace_ai(uuid,integer,jsonb,boolean,boolean) FROM vaartiva_app;
CREATE FUNCTION vaartiva_save_workspace_ai(w uuid,expected integer,changes jsonb,confirmed boolean,local_ready boolean) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE p public.knowledge_governance_policies; member uuid; save boolean; next_revision integer; ordinary jsonb;
BEGIN
 member:=public.vaartiva_workspace_ai_member(w,true);
 IF changes IS NULL OR jsonb_typeof(changes)<>'object' OR changes='{}'::jsonb OR confirmed IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'Confirmed settings required' USING ERRCODE='22023'; END IF;
 ordinary:=changes-'savedTranscriptionAllowed';
 IF ordinary<>'{}'::jsonb THEN
  next_revision:=public.vaartiva_pre_managed_save_workspace_ai(w,expected,ordinary,confirmed,local_ready);
 ELSE
  PERFORM id FROM public.workspaces WHERE id=w FOR UPDATE;
  member:=public.vaartiva_workspace_ai_member(w,true);
  next_revision:=expected;
 END IF;
 SELECT * INTO p FROM public.knowledge_governance_policies WHERE workspace_id=w FOR UPDATE;
 IF next_revision IS DISTINCT FROM COALESCE(p.revision,0)
 THEN RAISE EXCEPTION 'AI settings changed' USING ERRCODE='40001'; END IF;
 IF changes->'liveTranscriptionAllowed'='true'::jsonb AND p.approval_scope ? 'managedDeepgram'
  AND (public.vaartiva_transcription_deployment(w)).id IS NULL
 THEN RAISE EXCEPTION 'Active deployment approval required' USING ERRCODE='55000'; END IF;
 IF NOT changes ? 'savedTranscriptionAllowed' THEN RETURN next_revision; END IF;
 IF jsonb_typeof(changes->'savedTranscriptionAllowed') IS DISTINCT FROM 'boolean'
 THEN RAISE EXCEPTION 'Boolean required' USING ERRCODE='22023'; END IF;
 save:=(changes->>'savedTranscriptionAllowed')::boolean;
 IF save AND (NOT p.live_transcription_allowed OR (public.vaartiva_transcription_deployment(w)).id IS NULL
  OR p.approval_scope->'managedDeepgram'->'allowSavedTranscripts' IS DISTINCT FROM 'true'::jsonb)
 THEN RAISE EXCEPTION 'Saved transcript approval and live transcription required' USING ERRCODE='55000'; END IF;
 IF save IS NOT DISTINCT FROM COALESCE(p.saved_transcription_allowed,false) THEN RETURN next_revision; END IF;
 UPDATE public.knowledge_governance_policies SET saved_transcription_allowed=save,
  version='APPROVED-ws-'||gen_random_uuid()::text WHERE workspace_id=w RETURNING revision INTO next_revision;
 INSERT INTO public.access_audits(workspace_id,actor_user_id,actor_membership_id,action,target_type,target_id,
  previous_value,resulting_value,request_id)
 VALUES(w,public.vaartiva_registered_user_id(),member,'workspace.ai.updated','knowledge_governance_policy',w,
  jsonb_build_object('revision',p.revision,'version',p.version,
   'preferences',jsonb_build_object('savedTranscriptionAllowed',p.saved_transcription_allowed))::text,
  (SELECT jsonb_build_object('revision',next_revision,'version',version,
   'preferences',jsonb_build_object('savedTranscriptionAllowed',save))::text
   FROM public.knowledge_governance_policies WHERE workspace_id=w),
  COALESCE(public.vaartiva_uuid_setting('vaartiva.request_id'),gen_random_uuid()));
 RETURN next_revision;
END $$;
REVOKE ALL ON FUNCTION vaartiva_save_workspace_ai(uuid,integer,jsonb,boolean,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_save_workspace_ai(uuid,integer,jsonb,boolean,boolean) TO vaartiva_app;

ALTER FUNCTION vaartiva_store_transcript_event(uuid,uuid,uuid,uuid,text,timestamptz,timestamptz,text,text,text,text,integer)
 RENAME TO vaartiva_store_transcript_event_base;
REVOKE EXECUTE ON FUNCTION vaartiva_store_transcript_event_base(uuid,uuid,uuid,uuid,text,timestamptz,timestamptz,text,text,text,text,integer) FROM vaartiva_app;
CREATE FUNCTION vaartiva_store_transcript_event(tid uuid,stream uuid,token uuid,event uuid,k text,t0 timestamptz,t1 timestamptz,
 content text,lang text,why text,hash text,expected_request integer DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t public.meeting_audio_tracks; p public.knowledge_governance_policies; prior public.meeting_caption_finals; expires timestamptz;
BEGIN
 SELECT * INTO t FROM public.meeting_audio_tracks WHERE id=tid;
 SELECT * INTO p FROM public.knowledge_governance_policies WHERE workspace_id=t.workspace_id FOR SHARE;
 IF k IS DISTINCT FROM 'FINAL' OR NOT COALESCE(p.approval_scope ? 'managedDeepgram',false) OR p.saved_transcription_allowed
 THEN RETURN public.vaartiva_store_transcript_event_base(tid,stream,token,event,k,t0,t1,content,lang,why,hash,expected_request); END IF;
 IF NOT public.vaartiva_transcription_host(t.session_id) OR NOT EXISTS(
  SELECT 1 FROM public.meeting_transcription_streams WHERE id=stream AND track_id=tid AND lease_token=token)
 THEN RAISE EXCEPTION 'Caption unavailable' USING ERRCODE='42501'; END IF;
 IF event IS NULL OR hash IS NULL OR hash!~'^[a-f0-9]{64}$' OR lang IS NOT NULL AND lang!~'^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8}){0,3}$'
  OR length(lang)>35 OR expected_request IS NULL OR t1 IS NULL
 THEN RAISE EXCEPTION 'Invalid final caption' USING ERRCODE='22023'; END IF;
 PERFORM id FROM public.meeting_media_sessions WHERE id=t.session_id FOR UPDATE;
 SELECT * INTO prior FROM public.meeting_caption_finals WHERE id=event;
 IF FOUND THEN
  IF prior.stream_id<>stream OR prior.request_digest<>hash THEN
   RAISE EXCEPTION 'Final caption conflict' USING ERRCODE='55000';
  END IF;
  RETURN event;
 END IF;
 expires:=LEAST(t1+interval '12 seconds',t0+make_interval(secs=>p.transcription_max_age_seconds));
 IF expires<=clock_timestamp() THEN
  RAISE EXCEPTION 'Final caption expired' USING ERRCODE='55000';
 END IF;
 PERFORM public.vaartiva_store_caption(stream,token,event,2147483647,content,t0,t1,expected_request);
 DELETE FROM public.meeting_caption_partials WHERE stream_id=stream AND id=event;
 DELETE FROM public.meeting_caption_finals WHERE id IN (
  SELECT id FROM public.meeting_caption_finals WHERE expires_at<=clock_timestamp()
  ORDER BY expires_at LIMIT 1000 FOR UPDATE SKIP LOCKED);
 INSERT INTO public.meeting_caption_finals VALUES(event,stream,content,t0,t1,lang,hash,expires);
 RETURN event;
END $$;
REVOKE ALL ON FUNCTION vaartiva_store_transcript_event(uuid,uuid,uuid,uuid,text,timestamptz,timestamptz,text,text,text,text,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_store_transcript_event(uuid,uuid,uuid,uuid,text,timestamptz,timestamptz,text,text,text,text,integer) TO vaartiva_app;

ALTER FUNCTION vaartiva_read_captions(uuid) RENAME TO vaartiva_read_captions_base;
REVOKE EXECUTE ON FUNCTION vaartiva_read_captions_base(uuid) FROM vaartiva_app;
CREATE FUNCTION vaartiva_read_captions(sid uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF EXISTS(SELECT FROM public.meeting_media_sessions s
  JOIN public.knowledge_governance_policies p ON p.workspace_id=s.workspace_id
  WHERE s.id=sid AND p.approval_scope ? 'managedDeepgram')
 THEN RAISE EXCEPTION 'Use the scoped live caption window' USING ERRCODE='42501'; END IF;
 RETURN public.vaartiva_read_captions_base(sid);
END $$;
REVOKE ALL ON FUNCTION vaartiva_read_captions(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_read_captions(uuid) TO vaartiva_app;

-- Admitted registered members can read an active caption window without gaining
-- a durable meeting role or authority to read after the meeting.
CREATE FUNCTION vaartiva_read_live_captions(sid uuid,mid uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE s public.meeting_media_sessions; p public.knowledge_governance_policies; actor uuid;
 history boolean; partials jsonb; finals jsonb;
BEGIN
 SELECT * INTO s FROM public.meeting_media_sessions WHERE id=sid AND meeting_id=mid;
 IF NOT FOUND THEN RAISE EXCEPTION 'Captions unavailable' USING ERRCODE='42501'; END IF;
 SELECT * INTO p FROM public.knowledge_governance_policies WHERE workspace_id=s.workspace_id;
 history:=public.vaartiva_meeting_role(mid) IS NOT NULL;
 IF NOT COALESCE(p.approval_scope ? 'managedDeepgram',false) THEN
  RETURN jsonb_build_object('partials',public.vaartiva_read_captions(sid),'historyAvailable',true);
 END IF;
 actor:=public.vaartiva_registered_user_id();
 IF actor IS NULL OR NOT (history OR EXISTS(
  SELECT 1 FROM public.vaartiva_media_credential_state(mid) m
  JOIN public.vaartiva_managed_capture_audience(sid) a USING(identity)
  WHERE m.session_id=sid AND a.user_id=actor))
 THEN RAISE EXCEPTION 'Captions unavailable' USING ERRCODE='42501'; END IF;
 IF s.ended_at IS NOT NULL OR NOT s.transcription_requested OR NOT p.live_transcription_allowed
  OR (public.vaartiva_transcription_deployment(s.workspace_id)).id IS NULL
  OR NOT EXISTS(SELECT 1 FROM public.vaartiva_managed_capture_audience(sid) a WHERE a.user_id=actor)
  OR NOT public.vaartiva_managed_room_consents(sid,p.version)
 THEN RETURN jsonb_build_object('partials','[]'::jsonb,'finals','[]'::jsonb,'historyAvailable',history); END IF;
 WITH eligible AS MATERIALIZED (
  SELECT st.id,t.id AS track_id,t.identity FROM public.meeting_transcription_streams st
  JOIN public.meeting_audio_tracks t ON t.id=st.track_id
  JOIN public.meeting_connections c ON c.session_id=sid AND c.identity=t.identity AND c.revision=t.connection_revision
  WHERE t.session_id=sid AND t.ended_at IS NULL AND NOT t.muted AND t.observed_at>clock_timestamp()-interval '2 seconds'
   AND c.status='ACTIVE' AND c.lease_until>clock_timestamp() AND st.stopped_at IS NULL AND st.provider_active
   AND st.lease_until>clock_timestamp() AND st.policy_version=p.version AND st.request_revision=s.transcription_revision
 )
 SELECT COALESCE((SELECT jsonb_agg(row_to_json(x)) FROM (
   SELECT c.id,c.revision,c.body AS text,c.started_at AS "startedAt",c.ended_at AS "endedAt",
    c.expires_at AS "expiresAt",c.stream_id AS "streamId",e.identity
   FROM public.meeting_caption_partials c JOIN eligible e ON e.id=c.stream_id
   WHERE c.expires_at>clock_timestamp()
    AND c.started_at+make_interval(secs=>p.transcription_max_age_seconds)>clock_timestamp()
    AND NOT EXISTS(SELECT FROM public.meeting_caption_finals f WHERE f.id=c.id)
    AND NOT EXISTS(SELECT FROM public.meeting_transcript_events f WHERE f.id=c.id)
   ORDER BY c.started_at,c.id LIMIT 96) x),'[]'::jsonb),
  COALESCE((SELECT jsonb_agg(row_to_json(x)) FROM (
   SELECT f.id,'FINAL' AS kind,f.started_at AS "startedAt",f.ended_at AS "endedAt",f.body AS text,f.language,
    NULL::text AS reason,e.id AS "streamId",e.track_id AS "trackId",e.identity,f.ended_at AS "createdAt"
   FROM (
    SELECT c.id,c.stream_id,c.started_at,c.ended_at,c.body,c.language FROM public.meeting_caption_finals c
     WHERE c.expires_at>clock_timestamp()
    UNION ALL
    SELECT c.id,c.stream_id,c.started_at,c.ended_at,c.body,c.language FROM public.meeting_transcript_events c
     WHERE c.kind='FINAL' AND c.deleted_at IS NULL AND c.retain_until>clock_timestamp()
      AND c.ended_at>clock_timestamp()-interval '12 seconds'
   ) f JOIN eligible e ON e.id=f.stream_id ORDER BY f.ended_at DESC,f.id DESC LIMIT 50) x),'[]'::jsonb)
 INTO partials,finals;
 RETURN jsonb_build_object('partials',partials,'finals',finals,'historyAvailable',history);
END $$;
REVOKE ALL ON FUNCTION vaartiva_read_live_captions(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_read_live_captions(uuid,uuid) TO vaartiva_app;

ALTER FUNCTION vaartiva_caption_retention(integer) RENAME TO vaartiva_caption_partial_retention;
REVOKE EXECUTE ON FUNCTION vaartiva_caption_partial_retention(integer) FROM vaartiva_privacy;
CREATE FUNCTION vaartiva_caption_retention(batch integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE partial_count integer; final_count integer;
BEGIN
 partial_count:=public.vaartiva_caption_partial_retention(batch);
 DELETE FROM public.meeting_caption_finals WHERE id IN (
  SELECT id FROM public.meeting_caption_finals WHERE expires_at<=clock_timestamp()
  ORDER BY expires_at LIMIT batch FOR UPDATE SKIP LOCKED);
 GET DIAGNOSTICS final_count=ROW_COUNT;
 RETURN partial_count+final_count;
END $$;
REVOKE ALL ON FUNCTION vaartiva_caption_retention(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_caption_retention(integer) TO vaartiva_privacy;

CREATE FUNCTION vaartiva_purge_stopped_caption_finals() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.stopped_at IS NOT NULL THEN
  DELETE FROM public.meeting_caption_finals WHERE stream_id=NEW.id;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION vaartiva_purge_stopped_caption_finals() FROM PUBLIC;
CREATE TRIGGER purge_stopped_caption_finals AFTER UPDATE OF stopped_at ON meeting_transcription_streams
 FOR EACH ROW EXECUTE FUNCTION vaartiva_purge_stopped_caption_finals();

COMMIT;

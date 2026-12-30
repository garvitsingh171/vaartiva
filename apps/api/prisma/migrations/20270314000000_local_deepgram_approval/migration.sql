BEGIN;

-- A deployment login is not a Vaartiva user. Use the system security ledger.
-- Preserve the existing checks for all other event types and targets.
ALTER TABLE security_events DROP CONSTRAINT security_events_type_check,
 DROP CONSTRAINT security_events_target_check,
 ADD CONSTRAINT security_events_type_check CHECK (
  event_type IN ('account.profile.updated','account.preferences.updated',
    'account.avatar.updated','account.avatar.removed','authorization.denied',
    'auth.registration.succeeded','auth.login.succeeded','auth.login.failed',
    'auth.password.reset.completed','auth.session.revoked',
    'privacy.export.requested','privacy.export.completed','privacy.export.failed',
    'privacy.export.downloaded','privacy.deletion.requested',
    'privacy.deletion.blocked','privacy.deletion.access_revoked',
    'privacy.deletion.completed','privacy.deletion.partial',
    'privacy.retention.started','privacy.retention.completed','privacy.retention.failed','file.cleanup.finished')
  OR (event_type IN ('workspace.transcription.approved','workspace.transcription.revoked')
    AND actor_type='SYSTEM' AND target_type IS NOT DISTINCT FROM 'WORKSPACE'
    AND target_id IS NOT NULL AND outcome='SUCCESS')),
 ADD CONSTRAINT security_events_target_check CHECK (
  (target_type IS NULL AND target_id IS NULL)
  OR (target_type IN ('ACCOUNT','DATA_EXPORT_REQUEST','ACCOUNT_DELETION_REQUEST','WORKSPACE_FILE') AND target_id IS NOT NULL)
  OR (target_type='WORKSPACE' AND target_id IS NOT NULL
    AND event_type IN ('workspace.transcription.approved','workspace.transcription.revoked')));

-- Add a restriction to the original track gate. The base function still owns
-- admission, whole-room consent, microphone attribution and stream eligibility.
CREATE FUNCTION vaartiva_local_deepgram_meeting(approval jsonb, mid uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT COALESCE(approval->'revoked'='false'::jsonb AND approval->>'meetingId'=mid::text
  AND EXISTS(SELECT 1 FROM public.meetings m WHERE m.id=mid AND m.status IN ('SCHEDULED','IN_PROGRESS'))
  AND NOT EXISTS(SELECT 1 FROM public.meeting_schedules WHERE meeting_id=mid AND recurrence IS NOT NULL)
  AND approval->'membershipIds'=(
    SELECT CASE WHEN count(*)=2 AND count(u.id)=2
     THEN jsonb_agg(p.workspace_member_id::text ORDER BY p.workspace_member_id::text) END
    FROM public.meeting_participants p
    LEFT JOIN public.workspace_members m ON m.workspace_id=p.workspace_id AND m.id=p.workspace_member_id AND m.removed_at IS NULL
    LEFT JOIN public.users u ON u.id=m.user_id AND u.lifecycle_state='ACTIVE' AND u.email_verified
    WHERE p.meeting_id=mid
  ),false)
$$;
REVOKE ALL ON FUNCTION vaartiva_local_deepgram_meeting(jsonb,uuid) FROM PUBLIC;

ALTER FUNCTION vaartiva_set_transcription(uuid,integer,boolean) RENAME TO vaartiva_set_transcription_base;
REVOKE EXECUTE ON FUNCTION vaartiva_set_transcription_base(uuid,integer,boolean) FROM vaartiva_app;
CREATE FUNCTION vaartiva_set_transcription(s uuid,expected integer,enabled boolean) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE revision integer; permitted boolean;
BEGIN
 -- Authenticate the host and take the existing session lock first. Raising
 -- below rolls back both the request and its audit entry.
 revision:=public.vaartiva_set_transcription_base(s,expected,enabled);
 IF enabled THEN
  SELECT NOT (p.approval_scope ? 'localDeepgram')
    OR public.vaartiva_local_deepgram_meeting(p.approval_scope->'localDeepgram',m.meeting_id)
  INTO permitted FROM public.meeting_media_sessions m
  JOIN public.knowledge_governance_policies p ON p.workspace_id=m.workspace_id WHERE m.id=s;
  IF permitted IS DISTINCT FROM true THEN
   RAISE EXCEPTION 'This meeting is outside the local Deepgram approval' USING ERRCODE='55000';
  END IF;
 END IF;
 RETURN revision;
END $$;
REVOKE ALL ON FUNCTION vaartiva_set_transcription(uuid,integer,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_set_transcription(uuid,integer,boolean) TO vaartiva_app;

ALTER FUNCTION vaartiva_audio_track_gate(uuid) RENAME TO vaartiva_audio_track_base_gate;
REVOKE EXECUTE ON FUNCTION vaartiva_audio_track_base_gate(uuid) FROM vaartiva_app;
CREATE FUNCTION vaartiva_audio_track_gate(tid uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE gate jsonb; policy public.knowledge_governance_policies;
BEGIN
 gate:=public.vaartiva_audio_track_base_gate(tid);
 IF gate->'eligible'='true'::jsonb THEN
  SELECT * INTO policy FROM public.knowledge_governance_policies WHERE workspace_id=(gate->>'workspaceId')::uuid;
  IF policy.approval_scope ? 'localDeepgram' AND (
   policy.selective_transcription_allowed OR policy.transcription_provider_id IS DISTINCT FROM 'deepgram'
   OR NOT public.vaartiva_local_deepgram_meeting(policy.approval_scope->'localDeepgram',(gate->>'meetingId')::uuid)
   OR NOT EXISTS(SELECT 1 FROM public.meeting_audio_tracks t JOIN public.workspace_members m
     ON m.workspace_id=t.workspace_id AND m.user_id=t.user_id AND m.removed_at IS NULL
     WHERE t.id=tid AND policy.approval_scope->'localDeepgram'->'membershipIds' ? m.id::text)
  ) THEN
   gate:=jsonb_set(gate,'{eligible}','false'::jsonb);
  END IF;
 END IF;
 RETURN gate;
END $$;
REVOKE ALL ON FUNCTION vaartiva_audio_track_gate(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_audio_track_gate(uuid) TO vaartiva_app;

ALTER FUNCTION vaartiva_transcription_status(uuid) RENAME TO vaartiva_transcription_base_status;
REVOKE EXECUTE ON FUNCTION vaartiva_transcription_base_status(uuid) FROM vaartiva_app;
CREATE FUNCTION vaartiva_transcription_status(mid uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE status jsonb; approval jsonb; in_scope boolean;
BEGIN
 status:=public.vaartiva_transcription_base_status(mid);
 SELECT p.approval_scope->'localDeepgram' INTO approval
 FROM public.meeting_media_sessions s JOIN public.knowledge_governance_policies p ON p.workspace_id=s.workspace_id
 WHERE s.id=(status->>'sessionId')::uuid;
 IF approval IS NOT NULL THEN
  in_scope:=public.vaartiva_registered_user_id() IS NOT NULL AND public.vaartiva_local_deepgram_meeting(approval,mid);
  status:=jsonb_set(status,'{policy,allowed}',to_jsonb(in_scope AND status->'policy'->'allowed'='true'::jsonb));
  IF in_scope THEN status:=jsonb_set(status,'{policy,notice}',approval->'notice'); END IF;
 END IF;
 RETURN status;
END $$;
REVOKE ALL ON FUNCTION vaartiva_transcription_status(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_transcription_status(uuid) TO vaartiva_app;

COMMIT;

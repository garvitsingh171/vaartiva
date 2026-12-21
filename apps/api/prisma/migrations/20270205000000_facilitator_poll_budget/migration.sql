BEGIN;
ALTER TABLE meeting_ai_sessions ADD COLUMN facilitation_check_at timestamptz;
CREATE FUNCTION vaartiva_reserve_facilitation_check(sid uuid) RETURNS boolean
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
 UPDATE public.meeting_ai_sessions a SET facilitation_check_at=clock_timestamp()
 WHERE session_id=sid AND proactive_enabled AND speech_enabled AND status='CONNECTED' AND lease_until>clock_timestamp()
 AND (facilitation_check_at IS NULL OR facilitation_check_at<clock_timestamp()-interval '5 seconds')
 AND (last_proactive_at IS NULL OR last_proactive_at<clock_timestamp()-interval '60 seconds')
 AND EXISTS(SELECT 1 FROM public.knowledge_governance_policies k WHERE k.workspace_id=s.workspace_id AND k.proactive_facilitation_allowed AND k.public_ai_voice_allowed AND k.version=a.policy_version)
 AND NOT EXISTS(SELECT 1 FROM public.meeting_ai_interactions WHERE session_id=sid AND status IN ('QUEUED','GENERATING','SPEAKING'));
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION vaartiva_reserve_facilitation_check(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_reserve_facilitation_check(uuid) TO vaartiva_app;
COMMIT;

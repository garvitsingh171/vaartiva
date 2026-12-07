BEGIN;

CREATE TABLE meeting_media_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  meeting_id uuid NOT NULL,
  room_name text NOT NULL UNIQUE,
  started_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ended_at timestamptz,
  CONSTRAINT meeting_media_sessions_meeting_fk FOREIGN KEY (workspace_id,meeting_id)
    REFERENCES meetings(workspace_id,id) ON DELETE RESTRICT,
  CONSTRAINT meeting_media_sessions_meeting_uq UNIQUE(meeting_id),
  CONSTRAINT meeting_media_sessions_end_valid CHECK (ended_at IS NULL OR ended_at>=started_at)
);
ALTER TABLE meeting_media_sessions RENAME CONSTRAINT meeting_media_sessions_room_name_key TO meeting_media_sessions_room_name_uq;
ALTER TABLE meeting_media_sessions ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION vaartiva_start_media_session(p_meeting uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v_meeting public.meetings%ROWTYPE; v_session uuid;
BEGIN
  SELECT * INTO v_meeting FROM public.meetings WHERE id=p_meeting FOR UPDATE;
  IF NOT FOUND OR NOT public.vaartiva_can_manage_meeting(p_meeting) THEN
    RAISE EXCEPTION 'Meeting unavailable' USING ERRCODE='42501';
  END IF;
  IF v_meeting.status='IN_PROGRESS' THEN
    SELECT id INTO v_session FROM public.meeting_media_sessions WHERE meeting_id=p_meeting AND ended_at IS NULL;
    IF v_session IS NULL THEN RAISE EXCEPTION 'Media session unavailable' USING ERRCODE='23514'; END IF;
    RETURN v_session;
  END IF;
  IF v_meeting.status<>'SCHEDULED' THEN RAISE EXCEPTION 'Meeting cannot start' USING ERRCODE='23514'; END IF;
  INSERT INTO public.meeting_media_sessions(workspace_id,meeting_id,room_name)
    VALUES(v_meeting.workspace_id,p_meeting,'vaartiva_'||gen_random_uuid()::text) RETURNING id INTO v_session;
  UPDATE public.meetings SET status='IN_PROGRESS',started_at=CURRENT_TIMESTAMP WHERE id=p_meeting;
  RETURN v_session;
END;
$$;
CREATE FUNCTION vaartiva_end_media_session(p_meeting uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v_meeting public.meetings%ROWTYPE; v_session uuid;
BEGIN
  SELECT * INTO v_meeting FROM public.meetings WHERE id=p_meeting FOR UPDATE;
  IF NOT FOUND OR NOT public.vaartiva_can_manage_meeting(p_meeting) THEN
    RAISE EXCEPTION 'Meeting unavailable' USING ERRCODE='42501';
  END IF;
  IF v_meeting.status<>'IN_PROGRESS' THEN RAISE EXCEPTION 'Meeting is not active' USING ERRCODE='23514'; END IF;
  UPDATE public.meeting_media_sessions SET ended_at=CURRENT_TIMESTAMP WHERE meeting_id=p_meeting AND ended_at IS NULL RETURNING id INTO v_session;
  IF v_session IS NULL THEN RAISE EXCEPTION 'Media session unavailable' USING ERRCODE='23514'; END IF;
  UPDATE public.meetings SET status='ENDED',ended_at=CURRENT_TIMESTAMP WHERE id=p_meeting;
  RETURN v_session;
END;
$$;
CREATE FUNCTION vaartiva_media_credential_state(p_meeting uuid)
RETURNS TABLE(session_id uuid,room_name text,workspace_id uuid,identity text,meeting_role text,admission_expiry timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v_user uuid; v_guest uuid; v_role public.meeting_participant_role; v_roster uuid;
BEGIN
  v_user := public.vaartiva_registered_user_id();
  v_guest := public.vaartiva_guest_id();
  IF v_user IS NULL AND v_guest IS NULL THEN RETURN; END IF;
  IF v_user IS NOT NULL THEN
    v_role := public.vaartiva_meeting_role(p_meeting);
    IF v_role IN ('HOST','CO_HOST') THEN
      SELECT mp.id INTO v_roster FROM public.meeting_participants mp
      JOIN public.workspace_members wm ON wm.id=mp.workspace_member_id AND wm.workspace_id=mp.workspace_id
      WHERE mp.meeting_id=p_meeting AND wm.user_id=v_user AND wm.removed_at IS NULL LIMIT 1;
      IF v_roster IS NOT NULL THEN
        RETURN QUERY SELECT ms.id,ms.room_name,ms.workspace_id,'r_'||v_roster::text,v_role::text,NULL::timestamptz
          FROM public.meeting_media_sessions ms JOIN public.meetings m ON m.id=ms.meeting_id
          JOIN public.workspaces w ON w.id=m.workspace_id
          WHERE ms.meeting_id=p_meeting AND ms.ended_at IS NULL AND m.status='IN_PROGRESS' AND w.closed_at IS NULL;
      END IF;
      RETURN;
    END IF;
    RETURN QUERY SELECT ms.id,ms.room_name,ms.workspace_id,'a_'||a.id::text,'PARTICIPANT'::text,a.expires_at
      FROM public.admission_requests a JOIN public.meeting_media_sessions ms ON ms.meeting_id=a.meeting_id
      JOIN public.meetings m ON m.id=ms.meeting_id JOIN public.workspaces w ON w.id=m.workspace_id
      WHERE a.meeting_id=p_meeting AND a.user_id=v_user AND a.status='ADMITTED' AND a.expires_at>CURRENT_TIMESTAMP
        AND ms.ended_at IS NULL AND m.status='IN_PROGRESS' AND w.closed_at IS NULL
      ORDER BY a.created_at DESC LIMIT 1;
  ELSE
    RETURN QUERY SELECT ms.id,ms.room_name,ms.workspace_id,'g_'||g.id::text,'PARTICIPANT'::text,g.expires_at
      FROM public.guest_identities g JOIN public.meeting_media_sessions ms ON ms.meeting_id=g.meeting_id
      JOIN public.meetings m ON m.id=ms.meeting_id JOIN public.workspaces w ON w.id=m.workspace_id
      WHERE g.id=v_guest AND g.meeting_id=p_meeting AND g.status='ADMITTED' AND g.expires_at>CURRENT_TIMESTAMP
        AND ms.ended_at IS NULL AND m.status='IN_PROGRESS' AND w.closed_at IS NULL;
  END IF;
END;
$$;
CREATE FUNCTION vaartiva_lock_media_meeting(p_meeting uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  IF public.vaartiva_registered_user_id() IS NULL AND public.vaartiva_guest_id() IS NULL THEN RETURN false; END IF;
  PERFORM 1 FROM public.meetings WHERE id=p_meeting FOR SHARE;
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION vaartiva_start_media_session(uuid),vaartiva_end_media_session(uuid),vaartiva_media_credential_state(uuid),vaartiva_lock_media_meeting(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_start_media_session(uuid),vaartiva_end_media_session(uuid),vaartiva_media_credential_state(uuid),vaartiva_lock_media_meeting(uuid) TO vaartiva_app;
CREATE POLICY media_token_audit_insert ON access_audits FOR INSERT TO vaartiva_app WITH CHECK (
  action='media.token.issued' AND target_type='meeting_media_session' AND meeting_id IS NOT NULL
  AND ((actor_user_id=public.vaartiva_registered_user_id() AND actor_guest_id IS NULL)
    OR (actor_guest_id=public.vaartiva_guest_id() AND actor_user_id IS NULL))
  AND EXISTS (SELECT 1 FROM public.vaartiva_media_credential_state(access_audits.meeting_id) s
    WHERE s.session_id=access_audits.target_id AND s.workspace_id=access_audits.workspace_id)
);
CREATE POLICY media_token_audit_read ON access_audits FOR SELECT TO vaartiva_app USING (
  action='media.token.issued' AND target_type='meeting_media_session' AND meeting_id IS NOT NULL
  AND ((actor_user_id=public.vaartiva_registered_user_id() AND actor_guest_id IS NULL)
    OR (actor_guest_id=public.vaartiva_guest_id() AND actor_user_id IS NULL))
  AND EXISTS (SELECT 1 FROM public.vaartiva_media_credential_state(access_audits.meeting_id) s
    WHERE s.session_id=access_audits.target_id AND s.workspace_id=access_audits.workspace_id)
);

COMMIT;

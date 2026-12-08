BEGIN;

CREATE TABLE meeting_schedules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  meeting_id uuid NOT NULL,
  local_date varchar(10) NOT NULL,
  local_time varchar(5) NOT NULL,
  timezone varchar(100) NOT NULL,
  disambiguation varchar(7) CHECK (disambiguation IN ('earlier','later')),
  duration_minutes integer NOT NULL CHECK (duration_minutes BETWEEN 5 AND 720),
  recurrence jsonb,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  cancelled_at timestamptz(6),
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  updated_at timestamptz(6) NOT NULL DEFAULT now(),
  CONSTRAINT meeting_schedules_meeting_uq UNIQUE (meeting_id),
  CONSTRAINT meeting_schedules_workspace_meeting_uq UNIQUE (workspace_id,meeting_id),
  CONSTRAINT meeting_schedules_scope_uq UNIQUE (workspace_id,meeting_id,id),
  CONSTRAINT meeting_schedules_meeting_fk FOREIGN KEY (workspace_id,meeting_id)
    REFERENCES meetings(workspace_id,id) ON DELETE RESTRICT ON UPDATE NO ACTION
);

CREATE TABLE meeting_occurrences (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  meeting_id uuid NOT NULL,
  schedule_id uuid NOT NULL,
  recurrence_key varchar(16) NOT NULL,
  starts_at timestamptz(6) NOT NULL,
  ends_at timestamptz(6) NOT NULL,
  status varchar(12) NOT NULL DEFAULT 'SCHEDULED' CHECK (status IN ('SCHEDULED','CANCELLED','COMPLETED')),
  overridden_at timestamptz(6),
  cancelled_at timestamptz(6),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  updated_at timestamptz(6) NOT NULL DEFAULT now(),
  CONSTRAINT meeting_occurrences_dates_ck CHECK (ends_at > starts_at),
  CONSTRAINT meeting_occurrences_cancelled_ck CHECK ((status='CANCELLED')=(cancelled_at IS NOT NULL)),
  CONSTRAINT meeting_occurrences_recurrence_uq UNIQUE (schedule_id,recurrence_key),
  CONSTRAINT meeting_occurrences_scope_uq UNIQUE (workspace_id,meeting_id,id),
  CONSTRAINT meeting_occurrences_meeting_fk FOREIGN KEY (workspace_id,meeting_id)
    REFERENCES meetings(workspace_id,id) ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT meeting_occurrences_schedule_fk FOREIGN KEY (workspace_id,meeting_id,schedule_id)
    REFERENCES meeting_schedules(workspace_id,meeting_id,id) ON DELETE RESTRICT ON UPDATE NO ACTION
);
CREATE INDEX meeting_occurrences_upcoming_idx ON meeting_occurrences(workspace_id,starts_at,id);
CREATE INDEX meeting_occurrences_meeting_time_idx ON meeting_occurrences(meeting_id,starts_at,id);

ALTER TABLE admission_requests ADD COLUMN occurrence_id uuid;
ALTER TABLE guest_identities ADD COLUMN occurrence_id uuid;
ALTER TABLE meeting_media_sessions ADD COLUMN occurrence_id uuid;
ALTER TABLE admission_requests ADD CONSTRAINT admission_requests_occurrence_fk
  FOREIGN KEY (workspace_id,meeting_id,occurrence_id)
  REFERENCES meeting_occurrences(workspace_id,meeting_id,id) ON DELETE RESTRICT;
ALTER TABLE guest_identities ADD CONSTRAINT guest_identities_occurrence_fk
  FOREIGN KEY (workspace_id,meeting_id,occurrence_id)
  REFERENCES meeting_occurrences(workspace_id,meeting_id,id) ON DELETE RESTRICT;
ALTER TABLE meeting_media_sessions ADD CONSTRAINT meeting_media_sessions_occurrence_fk
  FOREIGN KEY (workspace_id,meeting_id,occurrence_id)
  REFERENCES meeting_occurrences(workspace_id,meeting_id,id) ON DELETE RESTRICT;
ALTER TABLE meeting_media_sessions DROP CONSTRAINT meeting_media_sessions_meeting_uq;
CREATE UNIQUE INDEX meeting_media_sessions_instant_uq ON meeting_media_sessions(meeting_id) WHERE occurrence_id IS NULL;
CREATE UNIQUE INDEX meeting_media_sessions_active_uq ON meeting_media_sessions(meeting_id) WHERE ended_at IS NULL;
ALTER TABLE meeting_media_sessions ADD CONSTRAINT meeting_media_sessions_occurrence_uq UNIQUE (occurrence_id);
DROP INDEX admission_requests_one_active_uq;
CREATE UNIQUE INDEX admission_requests_one_active_instant_uq ON admission_requests(meeting_id,user_id)
  WHERE occurrence_id IS NULL AND status IN ('PENDING','ADMITTED');
CREATE UNIQUE INDEX admission_requests_one_active_occurrence_uq ON admission_requests(occurrence_id,user_id)
  WHERE occurrence_id IS NOT NULL AND status IN ('PENDING','ADMITTED');
GRANT INSERT (occurrence_id) ON admission_requests,guest_identities TO vaartiva_app;

CREATE FUNCTION vaartiva_joinable_occurrence(p_meeting uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
  SELECT o.id FROM public.meeting_occurrences o
  JOIN public.meeting_schedules s ON s.id=o.schedule_id
  JOIN public.meetings m ON m.id=o.meeting_id
  WHERE o.meeting_id=p_meeting AND s.cancelled_at IS NULL
    AND o.status='SCHEDULED' AND m.status IN ('SCHEDULED','IN_PROGRESS')
    AND o.starts_at <= CURRENT_TIMESTAMP + interval '30 minutes'
    AND (o.ends_at > CURRENT_TIMESTAMP OR EXISTS (
      SELECT 1 FROM public.meeting_media_sessions ms WHERE ms.occurrence_id=o.id AND ms.ended_at IS NULL))
  ORDER BY o.starts_at,o.id LIMIT 1
$$;
REVOKE ALL ON FUNCTION vaartiva_joinable_occurrence(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_joinable_occurrence(uuid) TO vaartiva_app;
CREATE FUNCTION vaartiva_next_occurrence_preview(p_meeting uuid)
RETURNS TABLE(occurrence_id uuid,starts_at timestamptz,ends_at timestamptz,timezone text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
  SELECT o.id,o.starts_at,o.ends_at,s.timezone::text FROM public.meeting_occurrences o
  JOIN public.meeting_schedules s ON s.id=o.schedule_id
  WHERE o.meeting_id=p_meeting AND o.status='SCHEDULED' AND s.cancelled_at IS NULL
    AND (o.ends_at>CURRENT_TIMESTAMP OR EXISTS (SELECT 1 FROM public.meeting_media_sessions ms
      WHERE ms.occurrence_id=o.id AND ms.ended_at IS NULL))
    AND (public.vaartiva_can_read_meeting(p_meeting)
      OR public.vaartiva_join_invitation_matches(p_meeting)
      OR public.vaartiva_token_meeting(p_meeting))
  ORDER BY o.starts_at,o.id LIMIT 1
$$;
REVOKE ALL ON FUNCTION vaartiva_next_occurrence_preview(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_next_occurrence_preview(uuid) TO vaartiva_app;
CREATE FUNCTION vaartiva_has_schedule(p_meeting uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.meeting_schedules WHERE meeting_id=p_meeting)
$$;
REVOKE ALL ON FUNCTION vaartiva_has_schedule(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_has_schedule(uuid) TO vaartiva_app;
CREATE FUNCTION vaartiva_occurrence_admission_valid(p_occurrence uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.meeting_occurrences o
    JOIN public.meeting_schedules s ON s.id=o.schedule_id
    WHERE o.id=p_occurrence AND o.status='SCHEDULED'
      AND ((s.cancelled_at IS NULL AND o.ends_at>CURRENT_TIMESTAMP)
        OR EXISTS (SELECT 1 FROM public.meeting_media_sessions ms
          WHERE ms.occurrence_id=o.id AND ms.ended_at IS NULL)))
$$;
REVOKE ALL ON FUNCTION vaartiva_occurrence_admission_valid(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_occurrence_admission_valid(uuid) TO vaartiva_app;
CREATE FUNCTION vaartiva_active_occurrences(p_meeting uuid) RETURNS TABLE(id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
  SELECT ms.occurrence_id FROM public.meeting_media_sessions ms
  WHERE ms.meeting_id=p_meeting AND ms.ended_at IS NULL AND ms.occurrence_id IS NOT NULL
    AND public.vaartiva_can_manage_meeting(p_meeting)
$$;
REVOKE ALL ON FUNCTION vaartiva_active_occurrences(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_active_occurrences(uuid) TO vaartiva_app;
CREATE FUNCTION vaartiva_require_occurrence_scope() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  IF public.vaartiva_has_schedule(NEW.meeting_id) <> (NEW.occurrence_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Occurrence scope is required for scheduled meetings' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER admission_requests_occurrence_scope BEFORE INSERT OR UPDATE OF occurrence_id
  ON admission_requests FOR EACH ROW EXECUTE FUNCTION vaartiva_require_occurrence_scope();
CREATE TRIGGER guest_identities_occurrence_scope BEFORE INSERT OR UPDATE OF occurrence_id
  ON guest_identities FOR EACH ROW EXECUTE FUNCTION vaartiva_require_occurrence_scope();
CREATE TRIGGER meeting_media_sessions_occurrence_scope BEFORE INSERT OR UPDATE OF occurrence_id
  ON meeting_media_sessions FOR EACH ROW EXECUTE FUNCTION vaartiva_require_occurrence_scope();

CREATE FUNCTION vaartiva_schedule_version_bump() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.version := OLD.version + 1;
  NEW.updated_at := CURRENT_TIMESTAMP;
  RETURN NEW;
END;
$$;
CREATE TRIGGER meeting_schedules_version_bump BEFORE UPDATE ON meeting_schedules
  FOR EACH ROW EXECUTE FUNCTION vaartiva_schedule_version_bump();
CREATE TRIGGER meeting_occurrences_version_bump BEFORE UPDATE ON meeting_occurrences
  FOR EACH ROW EXECUTE FUNCTION vaartiva_schedule_version_bump();

ALTER TABLE meeting_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE meeting_occurrences ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON meeting_schedules,meeting_occurrences TO vaartiva_app;
GRANT INSERT ON meeting_schedules,meeting_occurrences TO vaartiva_app;
GRANT UPDATE (local_date,local_time,timezone,disambiguation,duration_minutes,recurrence,cancelled_at)
  ON meeting_schedules TO vaartiva_app;
GRANT UPDATE (starts_at,ends_at,status,overridden_at,cancelled_at)
  ON meeting_occurrences TO vaartiva_app;

CREATE POLICY meeting_schedules_read ON meeting_schedules FOR SELECT TO vaartiva_app USING (
  public.vaartiva_can_read_meeting(meeting_id)
  OR (current_setting('vaartiva.purpose',true)='meeting_create'
    AND workspace_id=public.vaartiva_workspace_scope()
    AND meeting_id=public.vaartiva_meeting_scope())
);
CREATE POLICY meeting_schedules_create ON meeting_schedules FOR INSERT TO vaartiva_app WITH CHECK (
  version=1 AND cancelled_at IS NULL
  AND
  workspace_id=public.vaartiva_workspace_scope()
  AND meeting_id=public.vaartiva_meeting_scope()
  AND current_setting('vaartiva.purpose',true)='meeting_create'
  AND EXISTS (SELECT 1 FROM public.meetings m WHERE m.id=meeting_schedules.meeting_id
    AND m.workspace_id=meeting_schedules.workspace_id
    AND public.vaartiva_can_create_meeting(m.workspace_id,m.created_by_membership_id))
);
CREATE POLICY meeting_schedules_change ON meeting_schedules FOR UPDATE TO vaartiva_app
  USING (public.vaartiva_can_manage_meeting(meeting_id))
  WITH CHECK (public.vaartiva_can_manage_meeting(meeting_id));

CREATE POLICY meeting_occurrences_read ON meeting_occurrences FOR SELECT TO vaartiva_app USING (
  public.vaartiva_can_read_meeting(meeting_id)
  OR (current_setting('vaartiva.purpose',true)='meeting_create'
    AND workspace_id=public.vaartiva_workspace_scope()
    AND meeting_id=public.vaartiva_meeting_scope())
);
CREATE POLICY meeting_occurrences_create ON meeting_occurrences FOR INSERT TO vaartiva_app WITH CHECK (
  version=1 AND status='SCHEDULED' AND cancelled_at IS NULL AND overridden_at IS NULL
  AND
  meeting_id=public.vaartiva_meeting_scope()
  AND ((current_setting('vaartiva.purpose',true)='meeting_create'
      AND workspace_id=public.vaartiva_workspace_scope())
    OR public.vaartiva_can_manage_meeting(meeting_id))
  AND EXISTS (SELECT 1 FROM public.meeting_schedules s WHERE s.id=meeting_occurrences.schedule_id
    AND s.meeting_id=meeting_occurrences.meeting_id AND s.workspace_id=meeting_occurrences.workspace_id)
);
CREATE POLICY meeting_occurrences_change ON meeting_occurrences FOR UPDATE TO vaartiva_app
  USING (public.vaartiva_can_manage_meeting(meeting_id))
  WITH CHECK (public.vaartiva_can_manage_meeting(meeting_id));

DROP POLICY admission_requests_create ON admission_requests;
CREATE POLICY admission_requests_create ON admission_requests FOR INSERT TO vaartiva_app WITH CHECK (
  status='PENDING' AND user_id=public.vaartiva_registered_user_id()
  AND public.vaartiva_join_invitation_matches(meeting_id)
  AND expires_at>CURRENT_TIMESTAMP AND decided_at IS NULL AND decided_by_membership_id IS NULL
  AND occurrence_id IS NOT DISTINCT FROM public.vaartiva_joinable_occurrence(meeting_id)
  AND (NOT public.vaartiva_has_schedule(meeting_id) OR occurrence_id IS NOT NULL)
);
DROP POLICY guest_identities_create ON guest_identities;
CREATE POLICY guest_identities_create ON guest_identities FOR INSERT TO vaartiva_app WITH CHECK (
  current_setting('vaartiva.purpose',true)='guest_redeem'
  AND status='PENDING' AND expires_at>CURRENT_TIMESTAMP
  AND public.vaartiva_guest_issuer_authorized()
  AND occurrence_id IS NOT DISTINCT FROM public.vaartiva_joinable_occurrence(meeting_id)
  AND (NOT public.vaartiva_has_schedule(meeting_id) OR occurrence_id IS NOT NULL)
  AND EXISTS (SELECT 1 FROM public.guest_invitations gi WHERE gi.id=guest_identities.invitation_id
    AND gi.workspace_id=guest_identities.workspace_id AND gi.meeting_id=guest_identities.meeting_id
    AND gi.token_hash=public.vaartiva_token_digest()
    AND gi.redeemed_at IS NULL AND gi.revoked_at IS NULL AND gi.expires_at>CURRENT_TIMESTAMP)
);

CREATE POLICY meeting_schedule_audit_insert ON access_audits FOR INSERT TO vaartiva_app WITH CHECK (
  action IN ('meeting.schedule.updated','meeting.schedule.cancelled','meeting.occurrence.updated','meeting.occurrence.cancelled')
  AND actor_user_id=public.vaartiva_registered_user_id() AND actor_guest_id IS NULL
  AND public.vaartiva_can_manage_meeting(meeting_id)
  AND EXISTS (SELECT 1 FROM public.meetings m WHERE m.id=access_audits.meeting_id
    AND m.workspace_id=access_audits.workspace_id)
  AND ((target_type='meeting_schedule' AND EXISTS (SELECT 1 FROM public.meeting_schedules s
    WHERE s.id=access_audits.target_id AND s.meeting_id=access_audits.meeting_id
      AND s.workspace_id=access_audits.workspace_id))
    OR (target_type='meeting_occurrence' AND EXISTS (SELECT 1 FROM public.meeting_occurrences o
      WHERE o.id=access_audits.target_id AND o.meeting_id=access_audits.meeting_id
        AND o.workspace_id=access_audits.workspace_id)))
);
CREATE POLICY meeting_schedule_audit_read ON access_audits FOR SELECT TO vaartiva_app USING (
  action IN ('meeting.schedule.updated','meeting.schedule.cancelled','meeting.occurrence.updated','meeting.occurrence.cancelled')
  AND public.vaartiva_can_read_meeting(meeting_id)
  AND EXISTS (SELECT 1 FROM public.meetings m WHERE m.id=access_audits.meeting_id
    AND m.workspace_id=access_audits.workspace_id)
);

CREATE OR REPLACE FUNCTION vaartiva_start_media_session(p_meeting uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v_meeting public.meetings%ROWTYPE; v_session uuid; v_occurrence uuid;
BEGIN
  SELECT * INTO v_meeting FROM public.meetings WHERE id=p_meeting FOR UPDATE;
  IF NOT FOUND OR NOT public.vaartiva_can_manage_meeting(p_meeting) THEN
    RAISE EXCEPTION 'Meeting unavailable' USING ERRCODE='42501';
  END IF;
  IF v_meeting.status='IN_PROGRESS' THEN
    SELECT id INTO v_session FROM public.meeting_media_sessions
      WHERE meeting_id=p_meeting AND ended_at IS NULL ORDER BY started_at DESC LIMIT 1;
    IF v_session IS NULL THEN RAISE EXCEPTION 'Media session unavailable' USING ERRCODE='23514'; END IF;
    RETURN v_session;
  END IF;
  IF v_meeting.status<>'SCHEDULED' THEN RAISE EXCEPTION 'Meeting cannot start' USING ERRCODE='23514'; END IF;
  IF public.vaartiva_has_schedule(p_meeting) THEN
    v_occurrence := public.vaartiva_joinable_occurrence(p_meeting);
    IF v_occurrence IS NULL THEN RAISE EXCEPTION 'Occurrence unavailable' USING ERRCODE='23514'; END IF;
  END IF;
  INSERT INTO public.meeting_media_sessions(workspace_id,meeting_id,occurrence_id,room_name)
    VALUES(v_meeting.workspace_id,p_meeting,v_occurrence,'vaartiva_'||gen_random_uuid()::text)
    RETURNING id INTO v_session;
  UPDATE public.meetings SET status='IN_PROGRESS',started_at=CURRENT_TIMESTAMP WHERE id=p_meeting;
  RETURN v_session;
END;
$$;

CREATE PROCEDURE vaartiva_cancel_scheduled_meeting(p_meeting uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  IF NOT public.vaartiva_can_manage_meeting(p_meeting) OR NOT EXISTS (
    SELECT 1 FROM public.meeting_schedules WHERE meeting_id=p_meeting AND cancelled_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Meeting unavailable' USING ERRCODE='42501';
  END IF;
  UPDATE public.meetings SET status='CANCELLED' WHERE id=p_meeting AND status='SCHEDULED';
END;
$$;
REVOKE ALL ON PROCEDURE vaartiva_cancel_scheduled_meeting(uuid) FROM PUBLIC;
GRANT EXECUTE ON PROCEDURE vaartiva_cancel_scheduled_meeting(uuid) TO vaartiva_app;

CREATE OR REPLACE FUNCTION vaartiva_end_media_session(p_meeting uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v_meeting public.meetings%ROWTYPE; v_session uuid; v_occurrence uuid; v_future boolean;
BEGIN
  SELECT * INTO v_meeting FROM public.meetings WHERE id=p_meeting FOR UPDATE;
  IF NOT FOUND OR NOT public.vaartiva_can_manage_meeting(p_meeting) THEN
    RAISE EXCEPTION 'Meeting unavailable' USING ERRCODE='42501';
  END IF;
  IF v_meeting.status<>'IN_PROGRESS' THEN RAISE EXCEPTION 'Meeting is not active' USING ERRCODE='23514'; END IF;
  UPDATE public.meeting_media_sessions SET ended_at=CURRENT_TIMESTAMP
    WHERE meeting_id=p_meeting AND ended_at IS NULL
    RETURNING id,occurrence_id INTO v_session,v_occurrence;
  IF v_session IS NULL THEN RAISE EXCEPTION 'Media session unavailable' USING ERRCODE='23514'; END IF;
  IF v_occurrence IS NOT NULL THEN
    UPDATE public.meeting_occurrences SET status='COMPLETED' WHERE id=v_occurrence;
    SELECT EXISTS(SELECT 1 FROM public.meeting_occurrences o
      JOIN public.meeting_schedules s ON s.id=o.schedule_id
      WHERE o.meeting_id=p_meeting AND o.status='SCHEDULED'
        AND s.cancelled_at IS NULL) INTO v_future;
    IF v_future THEN
      UPDATE public.meetings SET status='SCHEDULED',started_at=NULL,ended_at=NULL,
        scheduled_at=(SELECT min(o.starts_at) FROM public.meeting_occurrences o
          WHERE o.meeting_id=p_meeting AND o.status='SCHEDULED') WHERE id=p_meeting;
    ELSE
      UPDATE public.meetings SET status='ENDED',ended_at=CURRENT_TIMESTAMP WHERE id=p_meeting;
    END IF;
  ELSE
    UPDATE public.meetings SET status='ENDED',ended_at=CURRENT_TIMESTAMP WHERE id=p_meeting;
  END IF;
  RETURN v_session;
END;
$$;

CREATE OR REPLACE FUNCTION vaartiva_media_credential_state(p_meeting uuid)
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
        AND a.occurrence_id IS NOT DISTINCT FROM ms.occurrence_id
        AND ms.ended_at IS NULL AND m.status='IN_PROGRESS' AND w.closed_at IS NULL
      ORDER BY a.created_at DESC LIMIT 1;
  ELSE
    RETURN QUERY SELECT ms.id,ms.room_name,ms.workspace_id,'g_'||g.id::text,'PARTICIPANT'::text,g.expires_at
      FROM public.guest_identities g JOIN public.meeting_media_sessions ms ON ms.meeting_id=g.meeting_id
      JOIN public.meetings m ON m.id=ms.meeting_id JOIN public.workspaces w ON w.id=m.workspace_id
      WHERE g.id=v_guest AND g.meeting_id=p_meeting AND g.status='ADMITTED' AND g.expires_at>CURRENT_TIMESTAMP
        AND g.occurrence_id IS NOT DISTINCT FROM ms.occurrence_id
        AND ms.ended_at IS NULL AND m.status='IN_PROGRESS' AND w.closed_at IS NULL;
  END IF;
END;
$$;

COMMIT;

BEGIN;

CREATE TABLE admission_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  meeting_id uuid NOT NULL,
  user_id uuid NOT NULL,
  status guest_admission_status NOT NULL DEFAULT 'PENDING',
  version integer NOT NULL DEFAULT 1,
  expires_at timestamptz NOT NULL,
  decided_at timestamptz,
  decided_by_membership_id uuid,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT admission_requests_workspace_fk FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE RESTRICT,
  CONSTRAINT admission_requests_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT admission_requests_meeting_fk FOREIGN KEY (workspace_id, meeting_id) REFERENCES meetings(workspace_id,id) ON DELETE RESTRICT,
  CONSTRAINT admission_requests_decider_fk FOREIGN KEY (workspace_id,decided_by_membership_id) REFERENCES workspace_members(workspace_id,id) ON DELETE RESTRICT,
  CONSTRAINT admission_requests_version_valid CHECK (version > 0),
  CONSTRAINT admission_requests_expiry_valid CHECK (expires_at > created_at AND expires_at <= created_at + interval '31 minutes'),
  CONSTRAINT admission_requests_decision_consistent CHECK (
    (status = 'PENDING' AND decided_at IS NULL AND decided_by_membership_id IS NULL)
    OR (status IN ('ADMITTED','DENIED','REVOKED') AND decided_at IS NOT NULL AND decided_by_membership_id IS NOT NULL)
    OR (status IN ('CANCELLED','EXPIRED') AND decided_at IS NOT NULL)
  )
);
CREATE UNIQUE INDEX admission_requests_one_active_uq ON admission_requests(meeting_id,user_id)
  WHERE status IN ('PENDING','ADMITTED');
CREATE INDEX admission_requests_pending_idx ON admission_requests(meeting_id,status,created_at,id);
CREATE INDEX admission_requests_user_idx ON admission_requests(user_id,meeting_id,created_at DESC);
CREATE TRIGGER admission_requests_set_updated_at BEFORE UPDATE ON admission_requests
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE FUNCTION vaartiva_join_invitation_matches(p_meeting uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.vaartiva_registered_user_id() IS NOT NULL
    AND current_setting('vaartiva.purpose',true) = 'meeting_join'
    AND p_meeting = public.vaartiva_meeting_scope()
    AND coalesce(current_setting('vaartiva.token_hash',true),'') ~ '^[a-f0-9]{64}$'
    AND EXISTS (SELECT 1 FROM public.meetings m JOIN public.workspaces w ON w.id=m.workspace_id
      WHERE m.id=p_meeting AND m.invitation_token_digest=current_setting('vaartiva.token_hash',true)
        AND m.status IN ('SCHEDULED','IN_PROGRESS') AND w.closed_at IS NULL)
$$;
CREATE FUNCTION vaartiva_join_invitation_details(p_meeting uuid)
RETURNS TABLE(id uuid, workspace_id uuid, title text, public_meeting_id varchar(12),
  requires_passcode boolean, passcode_hash text, status meeting_status)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT m.id,m.workspace_id,m.title,m.public_meeting_id,m.requires_passcode,m.passcode_hash,m.status
  FROM public.meetings m WHERE m.id=p_meeting AND public.vaartiva_join_invitation_matches(m.id)
$$;
CREATE FUNCTION vaartiva_join_invitation_anchor(p_digest text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT m.id FROM public.meetings m JOIN public.workspaces w ON w.id=m.workspace_id
  WHERE public.vaartiva_registered_user_id() IS NOT NULL
    AND p_digest ~ '^[a-f0-9]{64}$' AND m.invitation_token_digest=p_digest
    AND m.status IN ('SCHEDULED','IN_PROGRESS') AND w.closed_at IS NULL LIMIT 1
$$;
CREATE FUNCTION vaartiva_admission_display_name(p_user uuid,p_meeting uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT u.display_name FROM public.users u WHERE u.id=p_user
    AND public.vaartiva_can_manage_meeting(p_meeting)
$$;
CREATE FUNCTION vaartiva_admission_meeting_status(p_meeting uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT m.status::text FROM public.meetings m WHERE m.id=p_meeting AND (
    public.vaartiva_can_manage_meeting(p_meeting) OR EXISTS (
      SELECT 1 FROM public.admission_requests a WHERE a.meeting_id=p_meeting
        AND a.user_id=public.vaartiva_registered_user_id()))
$$;
REVOKE ALL ON FUNCTION vaartiva_join_invitation_matches(uuid),vaartiva_join_invitation_details(uuid),
  vaartiva_join_invitation_anchor(text),vaartiva_admission_display_name(uuid,uuid),
  vaartiva_admission_meeting_status(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_join_invitation_matches(uuid),vaartiva_join_invitation_details(uuid),
  vaartiva_join_invitation_anchor(text),vaartiva_admission_display_name(uuid,uuid),
  vaartiva_admission_meeting_status(uuid) TO vaartiva_app;

DROP POLICY meetings_read ON meetings;
CREATE POLICY meetings_read ON meetings FOR SELECT TO vaartiva_app USING (
  public.vaartiva_can_read_meeting(id) OR public.vaartiva_token_meeting(id)
  OR public.vaartiva_join_invitation_matches(id)
  OR (current_setting('vaartiva.purpose',true) = 'meeting_create'
    AND id = public.vaartiva_meeting_scope() AND workspace_id = public.vaartiva_workspace_scope()
    AND status = 'SCHEDULED' AND version = 1 AND started_at IS NULL AND ended_at IS NULL
    AND public.vaartiva_can_create_meeting(workspace_id,created_by_membership_id))
);

CREATE FUNCTION vaartiva_admission_transition_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'PENDING' THEN RAISE EXCEPTION 'Admission must start pending' USING ERRCODE='23514'; END IF;
    RETURN NEW;
  END IF;
  IF (NEW.workspace_id,NEW.meeting_id,NEW.user_id,NEW.expires_at,NEW.created_at)
      IS DISTINCT FROM (OLD.workspace_id,OLD.meeting_id,OLD.user_id,OLD.expires_at,OLD.created_at) THEN
    RAISE EXCEPTION 'Admission identity is immutable' USING ERRCODE='23514';
  END IF;
  IF NOT ((OLD.status='PENDING' AND NEW.status IN ('ADMITTED','DENIED','CANCELLED','EXPIRED'))
    OR (OLD.status='ADMITTED' AND NEW.status IN ('REVOKED','EXPIRED'))) THEN
    RAISE EXCEPTION 'Invalid admission transition' USING ERRCODE='23514';
  END IF;
  IF NEW.status IN ('ADMITTED','DENIED','REVOKED') THEN
    IF NOT public.vaartiva_can_manage_meeting(OLD.meeting_id) OR NEW.decided_by_membership_id IS NULL
      OR NOT EXISTS (SELECT 1 FROM public.workspace_members wm
        WHERE wm.id=NEW.decided_by_membership_id AND wm.workspace_id=OLD.workspace_id
          AND wm.user_id=public.vaartiva_registered_user_id() AND wm.removed_at IS NULL) THEN
      RAISE EXCEPTION 'Host decision required' USING ERRCODE='23514';
    END IF;
    IF NEW.status='ADMITTED' AND (OLD.expires_at <= CURRENT_TIMESTAMP OR NOT EXISTS (
      SELECT 1 FROM public.meetings m WHERE m.id=OLD.meeting_id AND m.status IN ('SCHEDULED','IN_PROGRESS'))) THEN
      RAISE EXCEPTION 'Admission is unavailable' USING ERRCODE='23514';
    END IF;
  ELSIF NEW.status='CANCELLED' AND OLD.user_id <> public.vaartiva_registered_user_id() THEN
    RAISE EXCEPTION 'Only the participant may cancel' USING ERRCODE='23514';
  ELSIF NEW.status='EXPIRED' AND OLD.expires_at > CURRENT_TIMESTAMP AND EXISTS (
    SELECT 1 FROM public.meetings m WHERE m.id=OLD.meeting_id AND m.status IN ('SCHEDULED','IN_PROGRESS')) THEN
    RAISE EXCEPTION 'Admission has not expired' USING ERRCODE='23514';
  END IF;
  NEW.version := OLD.version + 1;
  RETURN NEW;
END;
$$;
CREATE TRIGGER admission_requests_transition_guard BEFORE INSERT OR UPDATE ON admission_requests
  FOR EACH ROW EXECUTE FUNCTION vaartiva_admission_transition_guard();

ALTER TABLE admission_requests ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON admission_requests TO vaartiva_app;
GRANT INSERT (id,workspace_id,meeting_id,user_id,status,version,expires_at,created_at,updated_at) ON admission_requests TO vaartiva_app;
GRANT UPDATE (status,decided_at,decided_by_membership_id) ON admission_requests TO vaartiva_app;
CREATE POLICY admission_requests_read ON admission_requests FOR SELECT TO vaartiva_app USING (
  user_id=public.vaartiva_registered_user_id() OR public.vaartiva_can_manage_meeting(meeting_id)
);
CREATE POLICY admission_requests_create ON admission_requests FOR INSERT TO vaartiva_app WITH CHECK (
  status='PENDING' AND user_id=public.vaartiva_registered_user_id()
  AND public.vaartiva_join_invitation_matches(meeting_id)
  AND expires_at > CURRENT_TIMESTAMP AND decided_at IS NULL AND decided_by_membership_id IS NULL
);
CREATE POLICY admission_requests_change ON admission_requests FOR UPDATE TO vaartiva_app
  USING (public.vaartiva_can_manage_meeting(meeting_id)
    OR (user_id=public.vaartiva_registered_user_id() AND status IN ('PENDING','ADMITTED')))
  WITH CHECK (public.vaartiva_can_manage_meeting(meeting_id)
    OR (user_id=public.vaartiva_registered_user_id() AND status IN ('CANCELLED','EXPIRED')));
CREATE POLICY admission_requests_audit ON access_audits FOR INSERT TO vaartiva_app WITH CHECK (
  actor_user_id=public.vaartiva_registered_user_id() AND actor_guest_id IS NULL
  AND action IN ('admission.requested','admission.cancelled','admission.expired')
  AND target_type='admission_request' AND meeting_id IS NOT NULL
  AND EXISTS (SELECT 1 FROM public.admission_requests a WHERE a.id=access_audits.target_id
    AND a.user_id=access_audits.actor_user_id AND a.meeting_id=access_audits.meeting_id
    AND a.workspace_id=access_audits.workspace_id)
);
CREATE POLICY admission_requests_audit_read ON access_audits FOR SELECT TO vaartiva_app USING (
  actor_user_id=public.vaartiva_registered_user_id() AND action LIKE 'admission.%'
  AND target_type='admission_request' AND meeting_id IS NOT NULL
  AND EXISTS (SELECT 1 FROM public.admission_requests a WHERE a.id=access_audits.target_id
    AND a.user_id=access_audits.actor_user_id AND a.meeting_id=access_audits.meeting_id
    AND a.workspace_id=access_audits.workspace_id)
);

COMMIT;

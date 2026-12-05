BEGIN;

ALTER TABLE meetings ADD COLUMN version integer NOT NULL DEFAULT 1;
ALTER TABLE meetings ADD CONSTRAINT meetings_version_positive CHECK (version > 0);
CREATE INDEX meetings_workspace_page_idx ON meetings(workspace_id,created_at DESC,id DESC);

-- Material business changes advance the server-owned version, including later
-- lifecycle changes. Existing rows start at version 1.
CREATE FUNCTION vaartiva_bump_meeting_version() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF ROW(NEW.title,NEW.description,NEW.scheduled_at,NEW.status,NEW.started_at,NEW.ended_at)
    IS DISTINCT FROM
    ROW(OLD.title,OLD.description,OLD.scheduled_at,OLD.status,OLD.started_at,OLD.ended_at) THEN
    NEW.version := OLD.version + 1;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER meetings_bump_version BEFORE UPDATE ON meetings
  FOR EACH ROW EXECUTE FUNCTION vaartiva_bump_meeting_version();

CREATE FUNCTION vaartiva_can_create_meeting(p_workspace uuid,p_creator uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.workspace_members wm
    JOIN public.workspaces w ON w.id = wm.workspace_id
    WHERE wm.id = p_creator AND wm.workspace_id = p_workspace
      AND wm.user_id = public.vaartiva_registered_user_id()
      AND wm.removed_at IS NULL AND w.closed_at IS NULL
      AND ((w.type = 'PERSONAL' AND wm.role = 'OWNER')
        OR (w.type = 'ORGANIZATION' AND wm.role IN ('OWNER','ADMIN'))))
$$;

CREATE FUNCTION vaartiva_meeting_role(p_meeting uuid) RETURNS meeting_participant_role
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE WHEN mt.created_by_membership_id = wm.id THEN 'HOST'::public.meeting_participant_role
    ELSE (SELECT mp.role FROM public.meeting_participants mp
      WHERE mp.workspace_id = mt.workspace_id AND mp.meeting_id = mt.id
        AND mp.workspace_member_id = wm.id LIMIT 1) END
  FROM public.meetings mt
  JOIN public.workspaces w ON w.id = mt.workspace_id AND w.closed_at IS NULL
  JOIN public.workspace_members wm ON wm.workspace_id = mt.workspace_id
    AND wm.user_id = public.vaartiva_registered_user_id() AND wm.removed_at IS NULL
  WHERE mt.id = p_meeting LIMIT 1
$$;

CREATE FUNCTION vaartiva_can_read_meeting(p_meeting uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.vaartiva_meeting_role(p_meeting) IS NOT NULL
$$;

REVOKE ALL ON FUNCTION vaartiva_can_create_meeting(uuid,uuid),
  vaartiva_meeting_role(uuid),vaartiva_can_read_meeting(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_can_create_meeting(uuid,uuid),
  vaartiva_meeting_role(uuid),vaartiva_can_read_meeting(uuid) TO vaartiva_app;

GRANT INSERT (id,workspace_id,created_by_membership_id,title,description,scheduled_at)
  ON meetings TO vaartiva_app;
GRANT UPDATE (title,description,scheduled_at) ON meetings TO vaartiva_app;

DROP POLICY meetings_read ON meetings;
CREATE POLICY meetings_read ON meetings FOR SELECT TO vaartiva_app USING (
  public.vaartiva_can_read_meeting(id) OR public.vaartiva_token_meeting(id)
  OR (current_setting('vaartiva.purpose',true) = 'meeting_create'
    AND id = public.vaartiva_meeting_scope()
    AND workspace_id = public.vaartiva_workspace_scope()
    AND status = 'SCHEDULED' AND version = 1
    AND started_at IS NULL AND ended_at IS NULL
    AND public.vaartiva_can_create_meeting(workspace_id,created_by_membership_id))
);
CREATE POLICY meetings_create ON meetings FOR INSERT TO vaartiva_app WITH CHECK (
  current_setting('vaartiva.purpose',true) = 'meeting_create'
  AND id = public.vaartiva_meeting_scope()
  AND workspace_id = public.vaartiva_workspace_scope()
  AND status = 'SCHEDULED' AND version = 1
  AND started_at IS NULL AND ended_at IS NULL
  AND public.vaartiva_can_create_meeting(workspace_id,created_by_membership_id)
);
CREATE POLICY meetings_update_metadata ON meetings FOR UPDATE TO vaartiva_app
  USING (status = 'SCHEDULED' AND public.vaartiva_can_manage_meeting(id))
  WITH CHECK (status = 'SCHEDULED' AND public.vaartiva_can_manage_meeting(id));

DROP POLICY participants_create ON meeting_participants;
CREATE POLICY participants_create ON meeting_participants FOR INSERT TO vaartiva_app WITH CHECK (
  (public.vaartiva_can_manage_meeting(meeting_id) AND guest_identity_id IS NOT NULL
    AND workspace_member_id IS NULL AND role = 'PARTICIPANT'
    AND EXISTS (SELECT 1 FROM guest_identities g WHERE g.id = guest_identity_id
      AND g.meeting_id = meeting_id AND g.workspace_id = workspace_id
      AND g.status = 'ADMITTED' AND g.expires_at > CURRENT_TIMESTAMP))
  OR (current_setting('vaartiva.purpose',true) = 'meeting_create'
    AND workspace_id = public.vaartiva_workspace_scope()
    AND meeting_id = public.vaartiva_meeting_scope()
    AND guest_identity_id IS NULL AND role = 'HOST'
    AND public.vaartiva_can_create_meeting(workspace_id,workspace_member_id)
    AND EXISTS (SELECT 1 FROM meetings mt WHERE mt.id = meeting_id
      AND mt.workspace_id = workspace_id AND mt.created_by_membership_id = workspace_member_id))
);

COMMIT;

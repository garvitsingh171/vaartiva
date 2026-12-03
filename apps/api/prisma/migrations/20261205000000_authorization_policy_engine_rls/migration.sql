BEGIN;

-- Role creation is an administrative, cluster-level step. This migration is
-- intentionally unable to create roles and fails before changing tables if
-- the reviewed non-login grant groups have not been provisioned.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'vaartiva_app' AND NOT rolsuper AND NOT rolbypassrls AND NOT rolcanlogin)
    OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'vaartiva_auth' AND NOT rolsuper AND NOT rolbypassrls AND NOT rolcanlogin) THEN
    RAISE EXCEPTION 'provision restricted vaartiva_app and vaartiva_auth grant groups before RLS migration';
  END IF;
END $$;

REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO vaartiva_app, vaartiva_auth;

-- These invoker helpers reject missing, malformed, and mixed principal shapes.
CREATE FUNCTION vaartiva_uuid_setting(p_name text) RETURNS uuid
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public AS $$
DECLARE v text;
BEGIN
  v := current_setting(p_name, true);
  IF v ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RETURN v::uuid;
  END IF;
  RETURN NULL;
END;
$$;
CREATE FUNCTION vaartiva_registered_user_id() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE WHEN current_setting('vaartiva.principal_kind', true) = 'registered'
    AND coalesce(current_setting('vaartiva.guest_id', true), '') = ''
    AND public.vaartiva_uuid_setting('vaartiva.session_id') IS NOT NULL
    AND public.vaartiva_uuid_setting('vaartiva.user_id') IS NOT NULL
  THEN (SELECT s.user_id FROM public.auth_sessions s
    WHERE s.id = public.vaartiva_uuid_setting('vaartiva.session_id')
      AND s.user_id = public.vaartiva_uuid_setting('vaartiva.user_id')
      AND s.expires_at > CURRENT_TIMESTAMP LIMIT 1)
  ELSE NULL::uuid END
$$;
CREATE FUNCTION vaartiva_guest_id() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE WHEN current_setting('vaartiva.principal_kind', true) = 'guest'
    AND coalesce(current_setting('vaartiva.user_id', true), '') = ''
    AND coalesce(current_setting('vaartiva.token_hash', true), '') = ''
    AND public.vaartiva_uuid_setting('vaartiva.session_id') IS NOT NULL
    AND public.vaartiva_uuid_setting('vaartiva.guest_id') IS NOT NULL
  THEN (SELECT s.guest_id FROM public.guest_sessions s
    WHERE s.id = public.vaartiva_uuid_setting('vaartiva.session_id')
      AND s.guest_id = public.vaartiva_uuid_setting('vaartiva.guest_id')
      AND s.revoked_at IS NULL AND s.expires_at > CURRENT_TIMESTAMP LIMIT 1)
  ELSE NULL::uuid END
$$;
CREATE FUNCTION vaartiva_workspace_scope() RETURNS uuid
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT public.vaartiva_uuid_setting('vaartiva.workspace_id')
$$;
CREATE FUNCTION vaartiva_meeting_scope() RETURNS uuid
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT public.vaartiva_uuid_setting('vaartiva.meeting_id')
$$;
CREATE FUNCTION vaartiva_token_digest() RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT CASE WHEN coalesce(current_setting('vaartiva.token_hash', true), '') ~ '^[a-f0-9]{64}$'
    AND ((current_setting('vaartiva.principal_kind', true) = 'token'
      AND coalesce(current_setting('vaartiva.user_id', true), '') = ''
      AND coalesce(current_setting('vaartiva.guest_id', true), '') = ''
      AND current_setting('vaartiva.purpose', true) IN ('workspace_inspect','guest_inspect','guest_redeem','guest_verify'))
      OR (public.vaartiva_registered_user_id() IS NOT NULL AND current_setting('vaartiva.purpose', true) = 'invitation_accept'))
  THEN current_setting('vaartiva.token_hash', true) ELSE NULL::text END
$$;

-- Table-owner functions read only the relationship needed by a policy. Their
-- owner bypasses RLS to avoid recursive membership and meeting policies.
CREATE FUNCTION vaartiva_active_membership(p_workspace uuid) RETURNS workspace_role
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT role FROM public.workspace_members
  WHERE workspace_id = p_workspace AND user_id = public.vaartiva_registered_user_id()
    AND removed_at IS NULL LIMIT 1
$$;
CREATE FUNCTION vaartiva_can_manage_meeting(p_meeting uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.meetings mt
    JOIN public.workspace_members wm ON wm.workspace_id = mt.workspace_id
      AND wm.user_id = public.vaartiva_registered_user_id() AND wm.removed_at IS NULL
    WHERE mt.id = p_meeting AND (
      mt.created_by_membership_id = wm.id OR EXISTS (
        SELECT 1 FROM public.meeting_participants mp
        WHERE mp.meeting_id = mt.id AND mp.workspace_id = mt.workspace_id
          AND mp.workspace_member_id = wm.id AND mp.role IN ('HOST','CO_HOST')
      ))
  )
$$;
CREATE FUNCTION vaartiva_token_workspace(p_workspace uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.vaartiva_token_digest() IS NOT NULL AND (
    (current_setting('vaartiva.purpose', true) IN ('workspace_inspect','invitation_accept')
      AND EXISTS (SELECT 1 FROM public.workspace_invitations wi
        WHERE wi.workspace_id = p_workspace AND wi.token_hash = public.vaartiva_token_digest()))
    OR (current_setting('vaartiva.purpose', true) IN ('guest_inspect','guest_redeem')
      AND EXISTS (SELECT 1 FROM public.guest_invitations gi
        WHERE gi.workspace_id = p_workspace AND gi.token_hash = public.vaartiva_token_digest()))
    OR (current_setting('vaartiva.purpose', true) = 'guest_verify'
      AND EXISTS (SELECT 1 FROM public.guest_sessions gs
        JOIN public.guest_identities g ON g.id = gs.guest_id
        WHERE g.workspace_id = p_workspace AND gs.token_hash = public.vaartiva_token_digest()))
  )
$$;
CREATE FUNCTION vaartiva_token_meeting(p_meeting uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.vaartiva_token_digest() IS NOT NULL AND (
    (current_setting('vaartiva.purpose', true) IN ('guest_inspect','guest_redeem')
      AND EXISTS (SELECT 1 FROM public.guest_invitations gi
        WHERE gi.meeting_id = p_meeting AND gi.token_hash = public.vaartiva_token_digest()))
    OR (current_setting('vaartiva.purpose', true) = 'guest_verify'
      AND EXISTS (SELECT 1 FROM public.guest_sessions gs
        JOIN public.guest_identities g ON g.id = gs.guest_id
        WHERE g.meeting_id = p_meeting AND gs.token_hash = public.vaartiva_token_digest()))
  )
$$;
CREATE FUNCTION vaartiva_token_guest(p_guest uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.vaartiva_token_digest() IS NOT NULL AND (
    (current_setting('vaartiva.purpose', true) = 'guest_redeem'
      AND EXISTS (SELECT 1 FROM public.guest_identities g
        JOIN public.guest_invitations gi ON gi.id = g.invitation_id
        WHERE g.id = p_guest AND gi.token_hash = public.vaartiva_token_digest()
          AND gi.redeemed_at IS NULL AND gi.revoked_at IS NULL
          AND gi.expires_at > CURRENT_TIMESTAMP))
    OR (current_setting('vaartiva.purpose', true) = 'guest_verify'
      AND EXISTS (SELECT 1 FROM public.guest_sessions gs
        WHERE gs.guest_id = p_guest AND gs.token_hash = public.vaartiva_token_digest()))
  )
$$;
CREATE FUNCTION vaartiva_invitation_issuer(p_membership uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.vaartiva_registered_user_id() IS NOT NULL
    AND current_setting('vaartiva.purpose', true) = 'invitation_accept'
    AND EXISTS (SELECT 1 FROM public.workspace_invitations wi
      JOIN public.users u ON lower(btrim(u.email)) = wi.email
      WHERE wi.invited_by_membership_id = p_membership
        AND wi.token_hash = public.vaartiva_token_digest()
        AND u.id = public.vaartiva_registered_user_id() AND u.email_verified)
$$;
CREATE FUNCTION vaartiva_can_accept_membership(p_workspace uuid, p_user uuid, p_role workspace_role) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT p_user = public.vaartiva_registered_user_id()
    AND current_setting('vaartiva.purpose', true) = 'invitation_accept'
    AND EXISTS (SELECT 1 FROM public.workspace_invitations wi
      JOIN public.users u ON lower(btrim(u.email)) = wi.email
      JOIN public.workspace_members issuer ON issuer.id = wi.invited_by_membership_id
        AND issuer.workspace_id = wi.workspace_id AND issuer.removed_at IS NULL
      WHERE wi.workspace_id = p_workspace AND wi.token_hash = public.vaartiva_token_digest()
        AND wi.status = 'PENDING' AND wi.expires_at > CURRENT_TIMESTAMP
        AND wi.role = p_role AND u.id = p_user AND u.email_verified
        AND (issuer.role = 'OWNER' OR (issuer.role = 'ADMIN' AND wi.role = 'MEMBER')))
$$;
CREATE FUNCTION vaartiva_invitation_recipient(p_invitation uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.vaartiva_registered_user_id() IS NOT NULL
    AND current_setting('vaartiva.purpose', true) = 'invitation_accept'
    AND EXISTS (SELECT 1 FROM public.workspace_invitations wi
      JOIN public.users u ON lower(btrim(u.email)) = wi.email
      JOIN public.workspace_members issuer ON issuer.id = wi.invited_by_membership_id
        AND issuer.workspace_id = wi.workspace_id AND issuer.removed_at IS NULL
      WHERE wi.id = p_invitation AND wi.token_hash = public.vaartiva_token_digest()
        AND u.id = public.vaartiva_registered_user_id() AND u.email_verified
        AND (issuer.role = 'OWNER' OR (issuer.role = 'ADMIN' AND wi.role = 'MEMBER')))
$$;
CREATE FUNCTION vaartiva_guest_issuer_authorized() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT current_setting('vaartiva.purpose', true) = 'guest_redeem'
    AND public.vaartiva_token_digest() IS NOT NULL
    AND EXISTS (SELECT 1 FROM public.guest_invitations gi
      JOIN public.meetings mt ON mt.id = gi.meeting_id AND mt.workspace_id = gi.workspace_id
      JOIN public.workspace_members wm ON wm.id = gi.issued_by_membership_id
        AND wm.workspace_id = gi.workspace_id AND wm.removed_at IS NULL
      WHERE gi.token_hash = public.vaartiva_token_digest()
        AND (mt.created_by_membership_id = wm.id OR EXISTS (
          SELECT 1 FROM public.meeting_participants mp
          WHERE mp.meeting_id = mt.id AND mp.workspace_id = mt.workspace_id
            AND mp.workspace_member_id = wm.id AND mp.role IN ('HOST','CO_HOST'))))
$$;
CREATE FUNCTION vaartiva_workspace_has_members(p_workspace uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT current_setting('vaartiva.purpose', true) = 'workspace_create'
    AND p_workspace = public.vaartiva_workspace_scope()
    AND EXISTS (SELECT 1 FROM public.workspace_members WHERE workspace_id = p_workspace)
$$;
CREATE FUNCTION vaartiva_lock_workspace(p_workspace uuid)
RETURNS TABLE(id uuid, name text, type text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.vaartiva_active_membership(p_workspace) IS NULL AND NOT (
    public.vaartiva_registered_user_id() IS NOT NULL
    AND current_setting('vaartiva.purpose', true) = 'invitation_accept'
    AND EXISTS (SELECT 1 FROM public.workspace_invitations wi
      WHERE wi.workspace_id = p_workspace AND wi.token_hash = public.vaartiva_token_digest())
  ) THEN RETURN; END IF;
  RETURN QUERY SELECT w.id, w.name, w.type::text FROM public.workspaces w
    WHERE w.id = p_workspace FOR UPDATE;
END;
$$;
CREATE FUNCTION vaartiva_lock_meeting(p_meeting uuid)
RETURNS TABLE(id uuid, "workspaceId" uuid, status text, "creatorId" uuid, title text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_workspace uuid;
BEGIN
  SELECT m.workspace_id INTO v_workspace FROM public.meetings m WHERE m.id = p_meeting;
  IF v_workspace IS NULL OR NOT (
    public.vaartiva_can_manage_meeting(p_meeting)
    OR (current_setting('vaartiva.purpose', true) = 'guest_redeem'
      AND public.vaartiva_token_meeting(p_meeting))
  ) THEN RETURN; END IF;
  PERFORM 1 FROM public.workspaces w WHERE w.id = v_workspace FOR UPDATE;
  RETURN QUERY SELECT m.id, m.workspace_id, m.status::text,
    m.created_by_membership_id, m.title FROM public.meetings m
    WHERE m.id = p_meeting AND m.workspace_id = v_workspace FOR UPDATE;
END;
$$;

-- Existing integrity triggers must see the complete committed tenant state.
-- The table owner supplies that visibility, while fixed search paths and
-- revoked direct execution prevent the application role from calling them.
ALTER FUNCTION lock_workspace_membership_scope() SECURITY DEFINER;
ALTER FUNCTION require_active_workspace_owner() SECURITY DEFINER;
ALTER FUNCTION require_active_meeting_membership() SECURITY DEFINER;
ALTER FUNCTION enforce_personal_workspace_membership() SECURITY DEFINER;
ALTER FUNCTION guard_workspace_invitation() SECURITY DEFINER;
ALTER FUNCTION require_admitted_guest_participant() SECURITY DEFINER;
ALTER FUNCTION require_admitted_guest_roster() SECURITY DEFINER;
ALTER FUNCTION lock_workspace_membership_scope() SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION require_active_workspace_owner() SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION require_active_meeting_membership() SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION enforce_personal_workspace_membership() SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION guard_workspace_invitation() SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION require_admitted_guest_participant() SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION require_admitted_guest_roster() SET search_path = pg_catalog, public, pg_temp;

REVOKE ALL ON FUNCTION lock_workspace_membership_scope(), require_active_workspace_owner(),
  require_active_meeting_membership(), enforce_personal_workspace_membership(),
  guard_workspace_invitation(), require_admitted_guest_participant(),
  require_admitted_guest_roster() FROM PUBLIC;
REVOKE ALL ON FUNCTION vaartiva_uuid_setting(text), vaartiva_registered_user_id(), vaartiva_guest_id(),
  vaartiva_workspace_scope(), vaartiva_meeting_scope(), vaartiva_token_digest(),
  vaartiva_active_membership(uuid), vaartiva_can_manage_meeting(uuid),
  vaartiva_token_workspace(uuid), vaartiva_token_meeting(uuid), vaartiva_token_guest(uuid),
  vaartiva_invitation_issuer(uuid), vaartiva_can_accept_membership(uuid,uuid,workspace_role),
  vaartiva_invitation_recipient(uuid),
  vaartiva_guest_issuer_authorized(), vaartiva_workspace_has_members(uuid),
  vaartiva_lock_workspace(uuid), vaartiva_lock_meeting(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_uuid_setting(text), vaartiva_registered_user_id(), vaartiva_guest_id(),
  vaartiva_workspace_scope(), vaartiva_meeting_scope(), vaartiva_token_digest(),
  vaartiva_active_membership(uuid), vaartiva_can_manage_meeting(uuid),
  vaartiva_token_workspace(uuid), vaartiva_token_meeting(uuid), vaartiva_token_guest(uuid),
  vaartiva_invitation_issuer(uuid), vaartiva_can_accept_membership(uuid,uuid,workspace_role),
  vaartiva_invitation_recipient(uuid),
  vaartiva_guest_issuer_authorized(), vaartiva_workspace_has_members(uuid),
  vaartiva_lock_workspace(uuid), vaartiva_lock_meeting(uuid) TO vaartiva_app;

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM vaartiva_app, vaartiva_auth;
GRANT USAGE ON TYPE workspace_role, workspace_type, meeting_status,
  meeting_participant_role, theme_preference, workspace_invitation_status,
  invitation_delivery_status, guest_admission_status TO vaartiva_app, vaartiva_auth;
GRANT SELECT, INSERT, UPDATE, DELETE ON users, auth_sessions, auth_accounts,
  auth_verifications, auth_rate_limits TO vaartiva_auth;
GRANT SELECT (id,email,display_name,email_verified,avatar_object_key,theme,timezone,created_at,updated_at)
  ON users TO vaartiva_app;
GRANT UPDATE (display_name,avatar_object_key,theme,timezone) ON users TO vaartiva_app;
GRANT SELECT (user_id) ON auth_accounts TO vaartiva_app;
GRANT SELECT, INSERT, UPDATE ON auth_rate_limits TO vaartiva_app;
GRANT SELECT ON workspaces, workspace_members, workspace_invitations, meetings,
  meeting_participants, guest_invitations, guest_identities, guest_sessions,
  access_audits TO vaartiva_app;
GRANT INSERT, UPDATE (name) ON workspaces TO vaartiva_app;
GRANT INSERT, UPDATE (role,removed_at)
  ON workspace_members TO vaartiva_app;
GRANT INSERT,
  UPDATE (status,delivery_status,token_hash,expires_at,last_issued_at,accepted_at,
    accepted_by_user_id,revoked_at,revoked_by_membership_id)
  ON workspace_invitations TO vaartiva_app;
GRANT INSERT,
  UPDATE (redeemed_at,revoked_at) ON guest_invitations TO vaartiva_app;
GRANT INSERT,
  UPDATE (status,admitted_at,admitted_by_membership_id,denied_at,revoked_at)
  ON guest_identities TO vaartiva_app;
GRANT INSERT, UPDATE (revoked_at)
  ON guest_sessions TO vaartiva_app;
GRANT INSERT
  ON meeting_participants TO vaartiva_app;
GRANT INSERT ON access_audits TO vaartiva_app;

ALTER TABLE workspaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE workspace_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE workspace_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE meetings ENABLE ROW LEVEL SECURITY;
ALTER TABLE meeting_participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE guest_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE guest_identities ENABLE ROW LEVEL SECURITY;
ALTER TABLE guest_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE access_audits ENABLE ROW LEVEL SECURITY;

CREATE POLICY workspaces_read ON workspaces FOR SELECT TO vaartiva_app USING (
  (public.vaartiva_active_membership(id) = 'OWNER'
    OR (type = 'ORGANIZATION' AND public.vaartiva_active_membership(id) IS NOT NULL))
  OR (public.vaartiva_registered_user_id() IS NOT NULL
    AND current_setting('vaartiva.purpose', true) = 'workspace_create'
    AND id = public.vaartiva_workspace_scope())
  OR public.vaartiva_token_workspace(id)
);
CREATE POLICY workspaces_create ON workspaces FOR INSERT TO vaartiva_app WITH CHECK (
  public.vaartiva_registered_user_id() IS NOT NULL
  AND current_setting('vaartiva.purpose', true) = 'workspace_create'
  AND id = public.vaartiva_workspace_scope()
  AND EXISTS (SELECT 1 FROM users u WHERE u.id = public.vaartiva_registered_user_id()
    AND u.email_verified AND EXISTS (SELECT 1 FROM auth_accounts a WHERE a.user_id = u.id))
);
CREATE POLICY workspaces_rename ON workspaces FOR UPDATE TO vaartiva_app
  USING (public.vaartiva_active_membership(id) = 'OWNER'
    OR (type = 'ORGANIZATION' AND public.vaartiva_active_membership(id) = 'ADMIN'))
  WITH CHECK (public.vaartiva_active_membership(id) = 'OWNER'
    OR (type = 'ORGANIZATION' AND public.vaartiva_active_membership(id) = 'ADMIN'));

CREATE POLICY members_read ON workspace_members FOR SELECT TO vaartiva_app USING (
  user_id = public.vaartiva_registered_user_id()
  OR (public.vaartiva_active_membership(workspace_id) IS NOT NULL
    AND EXISTS (SELECT 1 FROM workspaces w WHERE w.id = workspace_id AND w.type = 'ORGANIZATION'))
  OR public.vaartiva_invitation_issuer(id)
);
CREATE POLICY members_create ON workspace_members FOR INSERT TO vaartiva_app WITH CHECK (
  removed_at IS NULL AND ((user_id = public.vaartiva_registered_user_id() AND role = 'OWNER'
    AND current_setting('vaartiva.purpose', true) = 'workspace_create'
    AND workspace_id = public.vaartiva_workspace_scope()
    AND NOT public.vaartiva_workspace_has_members(workspace_id))
  OR public.vaartiva_can_accept_membership(workspace_id,user_id,role))
);
CREATE POLICY members_change ON workspace_members FOR UPDATE TO vaartiva_app USING (
  removed_at IS NULL AND role <> 'OWNER' AND user_id <> public.vaartiva_registered_user_id()
  AND EXISTS (SELECT 1 FROM workspaces w WHERE w.id = workspace_id AND w.type = 'ORGANIZATION')
  AND (public.vaartiva_active_membership(workspace_id) = 'OWNER'
    OR (public.vaartiva_active_membership(workspace_id) = 'ADMIN' AND role = 'MEMBER'))
) WITH CHECK (
  role <> 'OWNER' AND user_id <> public.vaartiva_registered_user_id()
  AND (public.vaartiva_active_membership(workspace_id) = 'OWNER'
    OR (public.vaartiva_active_membership(workspace_id) = 'ADMIN' AND role = 'MEMBER'))
);

CREATE POLICY workspace_invitations_read ON workspace_invitations FOR SELECT TO vaartiva_app USING (
  public.vaartiva_active_membership(workspace_id) = 'OWNER'
  OR (public.vaartiva_active_membership(workspace_id) = 'ADMIN' AND role = 'MEMBER')
  OR token_hash = public.vaartiva_token_digest()
);
CREATE POLICY workspace_invitations_create ON workspace_invitations FOR INSERT TO vaartiva_app WITH CHECK (
  status = 'PENDING' AND accepted_at IS NULL AND accepted_by_user_id IS NULL
  AND revoked_at IS NULL AND revoked_by_membership_id IS NULL
  AND
  (public.vaartiva_active_membership(workspace_id) = 'OWNER'
    OR (public.vaartiva_active_membership(workspace_id) = 'ADMIN' AND role = 'MEMBER'))
  AND EXISTS (SELECT 1 FROM workspace_members actor WHERE actor.id = invited_by_membership_id
    AND actor.workspace_id = workspace_id AND actor.user_id = public.vaartiva_registered_user_id()
    AND actor.removed_at IS NULL)
);
CREATE POLICY workspace_invitations_change ON workspace_invitations FOR UPDATE TO vaartiva_app USING (
  public.vaartiva_active_membership(workspace_id) = 'OWNER'
  OR (public.vaartiva_active_membership(workspace_id) = 'ADMIN' AND role = 'MEMBER')
  OR (current_setting('vaartiva.purpose', true) = 'invitation_accept'
    AND token_hash = public.vaartiva_token_digest()
    AND status = 'PENDING' AND expires_at > CURRENT_TIMESTAMP
    AND public.vaartiva_invitation_recipient(id))
) WITH CHECK (
  public.vaartiva_active_membership(workspace_id) = 'OWNER'
  OR (public.vaartiva_active_membership(workspace_id) = 'ADMIN' AND role = 'MEMBER')
  OR (current_setting('vaartiva.purpose', true) = 'invitation_accept'
    AND token_hash = public.vaartiva_token_digest() AND status = 'ACCEPTED'
    AND accepted_by_user_id = public.vaartiva_registered_user_id()
    AND public.vaartiva_invitation_recipient(id))
);

CREATE POLICY meetings_read ON meetings FOR SELECT TO vaartiva_app USING (
  public.vaartiva_can_manage_meeting(id) OR public.vaartiva_token_meeting(id)
);
CREATE POLICY participants_read ON meeting_participants FOR SELECT TO vaartiva_app USING (
  public.vaartiva_can_manage_meeting(meeting_id)
);
CREATE POLICY participants_create ON meeting_participants FOR INSERT TO vaartiva_app WITH CHECK (
  public.vaartiva_can_manage_meeting(meeting_id) AND guest_identity_id IS NOT NULL
  AND workspace_member_id IS NULL AND role = 'PARTICIPANT'
  AND EXISTS (SELECT 1 FROM guest_identities g WHERE g.id = guest_identity_id
    AND g.meeting_id = meeting_id AND g.workspace_id = workspace_id
    AND g.status = 'ADMITTED' AND g.expires_at > CURRENT_TIMESTAMP)
);

CREATE POLICY guest_invitations_read ON guest_invitations FOR SELECT TO vaartiva_app USING (
  public.vaartiva_can_manage_meeting(meeting_id)
  OR token_hash = public.vaartiva_token_digest()
);
CREATE POLICY guest_invitations_create ON guest_invitations FOR INSERT TO vaartiva_app WITH CHECK (
  redeemed_at IS NULL AND revoked_at IS NULL AND
  public.vaartiva_can_manage_meeting(meeting_id)
  AND EXISTS (SELECT 1 FROM workspace_members actor WHERE actor.id = issued_by_membership_id
    AND actor.workspace_id = workspace_id AND actor.user_id = public.vaartiva_registered_user_id()
    AND actor.removed_at IS NULL)
);
CREATE POLICY guest_invitations_change ON guest_invitations FOR UPDATE TO vaartiva_app USING (
  public.vaartiva_can_manage_meeting(meeting_id)
  OR (current_setting('vaartiva.purpose', true) = 'guest_redeem'
    AND token_hash = public.vaartiva_token_digest())
) WITH CHECK (
  public.vaartiva_can_manage_meeting(meeting_id)
  OR (current_setting('vaartiva.purpose', true) = 'guest_redeem'
    AND token_hash = public.vaartiva_token_digest()
    AND redeemed_at IS NOT NULL AND revoked_at IS NULL
    AND EXISTS (SELECT 1 FROM guest_identities g
      JOIN guest_sessions s ON s.guest_id = g.id
      WHERE g.invitation_id = guest_invitations.id AND s.revoked_at IS NULL))
);

CREATE POLICY guest_identities_read ON guest_identities FOR SELECT TO vaartiva_app USING (
  public.vaartiva_can_manage_meeting(meeting_id)
  OR (id = public.vaartiva_guest_id() AND meeting_id = public.vaartiva_meeting_scope()
    AND workspace_id = public.vaartiva_workspace_scope())
  OR public.vaartiva_token_guest(id)
  OR (current_setting('vaartiva.purpose', true) = 'guest_redeem'
    AND id::text = current_setting('vaartiva.bootstrap_guest_id', true)
    AND EXISTS (SELECT 1 FROM guest_invitations gi WHERE gi.id = invitation_id
      AND gi.token_hash = public.vaartiva_token_digest()))
);
CREATE POLICY guest_identities_create ON guest_identities FOR INSERT TO vaartiva_app WITH CHECK (
  current_setting('vaartiva.purpose', true) = 'guest_redeem'
  AND status = 'PENDING' AND expires_at > CURRENT_TIMESTAMP
  AND public.vaartiva_guest_issuer_authorized()
  AND EXISTS (SELECT 1 FROM guest_invitations gi WHERE gi.id = invitation_id
    AND gi.workspace_id = workspace_id AND gi.meeting_id = meeting_id
    AND gi.token_hash = public.vaartiva_token_digest()
    AND gi.redeemed_at IS NULL AND gi.revoked_at IS NULL AND gi.expires_at > CURRENT_TIMESTAMP)
);
CREATE POLICY guest_identities_change ON guest_identities FOR UPDATE TO vaartiva_app
  USING (public.vaartiva_can_manage_meeting(meeting_id))
  WITH CHECK (public.vaartiva_can_manage_meeting(meeting_id));

CREATE POLICY guest_sessions_read ON guest_sessions FOR SELECT TO vaartiva_app USING (
  (current_setting('vaartiva.purpose', true) = 'guest_verify'
    AND token_hash = public.vaartiva_token_digest())
  OR (guest_id = public.vaartiva_guest_id()
    AND id::text = current_setting('vaartiva.session_id', true))
  OR public.vaartiva_token_guest(guest_id)
);
CREATE POLICY guest_sessions_create ON guest_sessions FOR INSERT TO vaartiva_app WITH CHECK (
  current_setting('vaartiva.purpose', true) = 'guest_redeem'
  AND public.vaartiva_token_guest(guest_id) AND expires_at > CURRENT_TIMESTAMP
  AND revoked_at IS NULL
);
CREATE POLICY guest_sessions_revoke ON guest_sessions FOR UPDATE TO vaartiva_app USING (
  guest_id = public.vaartiva_guest_id() AND id::text = current_setting('vaartiva.session_id', true)
    AND revoked_at IS NULL AND expires_at > CURRENT_TIMESTAMP
) WITH CHECK (
  guest_id = public.vaartiva_guest_id() AND id::text = current_setting('vaartiva.session_id', true)
    AND revoked_at IS NOT NULL
);

CREATE POLICY access_audits_read ON access_audits FOR SELECT TO vaartiva_app USING (
  (actor_user_id = public.vaartiva_registered_user_id()
    AND public.vaartiva_active_membership(workspace_id) IS NOT NULL)
  OR (actor_guest_id = public.vaartiva_guest_id() AND meeting_id = public.vaartiva_meeting_scope())
  OR (actor_guest_id IS NOT NULL AND public.vaartiva_token_guest(actor_guest_id))
);
CREATE POLICY access_audits_create ON access_audits FOR INSERT TO vaartiva_app WITH CHECK (
  (actor_user_id = public.vaartiva_registered_user_id()
    AND public.vaartiva_active_membership(workspace_id) IS NOT NULL)
  OR (actor_guest_id = public.vaartiva_guest_id() AND meeting_id = public.vaartiva_meeting_scope()
    AND workspace_id = public.vaartiva_workspace_scope())
  OR (actor_guest_id IS NOT NULL AND public.vaartiva_token_guest(actor_guest_id)
    AND EXISTS (SELECT 1 FROM guest_identities g WHERE g.id = actor_guest_id
      AND g.meeting_id = meeting_id AND g.workspace_id = workspace_id))
);

COMMIT;

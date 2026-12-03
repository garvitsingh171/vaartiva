BEGIN;

-- The unique pending-email index includes expired rows until their status changes.
-- An ADMIN cannot see an owner's ADMIN invitation through RLS, but must still be
-- able to close an expired one before issuing a MEMBER invitation. Return only
-- the conflict bit for the exact address; never return the hidden row or role.
CREATE FUNCTION vaartiva_prepare_workspace_invitation(p_workspace uuid, p_email text)
RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  actor_role public.workspace_role;
BEGIN
  IF p_email IS NULL OR length(p_email) > 254
    OR p_email <> lower(btrim(p_email))
    OR p_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' THEN
    RAISE EXCEPTION 'invitation target unavailable' USING ERRCODE = '42501';
  END IF;

  -- Membership changes and invitation issuance take this same workspace lock.
  -- Recheck the current role after acquiring it so a completed demotion wins.
  PERFORM 1 FROM public.workspaces w
    WHERE w.id = p_workspace AND w.type = 'ORGANIZATION' FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invitation target unavailable' USING ERRCODE = '42501';
  END IF;
  SELECT wm.role INTO actor_role FROM public.workspace_members wm
    WHERE wm.workspace_id = p_workspace
      AND wm.user_id = public.vaartiva_registered_user_id()
      AND wm.removed_at IS NULL LIMIT 1;
  IF actor_role IS NULL OR actor_role NOT IN ('OWNER', 'ADMIN') THEN
    RAISE EXCEPTION 'invitation target unavailable' USING ERRCODE = '42501';
  END IF;

  UPDATE public.workspace_invitations wi SET status = 'EXPIRED'
    WHERE wi.workspace_id = p_workspace AND wi.email = p_email
      AND wi.status = 'PENDING' AND wi.expires_at <= statement_timestamp();

  RETURN EXISTS (
    SELECT 1 FROM public.workspace_invitations wi
      WHERE wi.workspace_id = p_workspace AND wi.email = p_email AND wi.status = 'PENDING'
  );
END;
$$;

REVOKE ALL ON FUNCTION vaartiva_prepare_workspace_invitation(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_prepare_workspace_invitation(uuid,text) TO vaartiva_app;

COMMIT;

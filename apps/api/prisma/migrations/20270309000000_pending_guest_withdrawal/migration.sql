-- A guest signing out can withdraw only its own unanswered request. Keep the
-- existing host-only UPDATE policy on guest_identities and all transition guards.
CREATE FUNCTION public.vaartiva_withdraw_pending_guest() RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH withdrawn AS (
    UPDATE public.guest_identities
       SET status = 'REVOKED', revoked_at = CURRENT_TIMESTAMP
     WHERE id = public.vaartiva_guest_id()
       AND workspace_id = public.vaartiva_workspace_scope()
       AND meeting_id = public.vaartiva_meeting_scope()
       AND status = 'PENDING' AND expires_at > CURRENT_TIMESTAMP
    RETURNING id
  )
  SELECT EXISTS (SELECT 1 FROM withdrawn)
$$;
REVOKE ALL ON FUNCTION public.vaartiva_withdraw_pending_guest() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.vaartiva_withdraw_pending_guest() TO vaartiva_app;

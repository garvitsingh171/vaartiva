BEGIN;

-- Poll audits reference both rows. Admission locks the workspace first, and
-- ballot submission then locks the poll after the meeting. Use compatible
-- shared locks in that same order, including for voters without meeting UPDATE.
CREATE FUNCTION public.vaartiva_lock_poll_scope(p_meeting uuid)
RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_workspace uuid;
BEGIN
  IF public.vaartiva_meeting_scope() IS DISTINCT FROM p_meeting
     OR NOT public.vaartiva_can_read_meeting(p_meeting) THEN
    RETURN false;
  END IF;

  SELECT m.workspace_id INTO v_workspace FROM public.meetings m WHERE m.id = p_meeting;
  PERFORM 1 FROM public.workspaces w WHERE w.id = v_workspace FOR KEY SHARE;
  IF NOT FOUND THEN RETURN false; END IF;

  PERFORM 1 FROM public.meetings m
    WHERE m.id = p_meeting AND m.workspace_id = v_workspace FOR SHARE;
  RETURN FOUND AND public.vaartiva_can_read_meeting(p_meeting);
END;
$$;

REVOKE ALL ON FUNCTION public.vaartiva_lock_poll_scope(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.vaartiva_lock_poll_scope(uuid) TO vaartiva_app;

COMMIT;

-- Keep provider rooms, raw connections and the lifecycle ledger private. An admission
-- alone permits a clock only for the caller's currently authorized media session.
CREATE FUNCTION vaartiva_session_overview(p_meeting uuid, p_session uuid, p_occurrence uuid)
RETURNS TABLE(session_id uuid, occurrence_id uuid, started_at timestamptz, ended_at timestamptz,
  connection_count integer, roster_workspace uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT ms.id, ms.occurrence_id, ms.started_at, ms.ended_at,
    CASE WHEN public.vaartiva_can_manage_meeting(p_meeting) THEN
      (SELECT count(*)::integer FROM public.meeting_connections c WHERE c.session_id=ms.id)
    END,
    CASE WHEN public.vaartiva_meeting_role(p_meeting) IN ('HOST','CO_HOST','PARTICIPANT')
      THEN ms.workspace_id END
  FROM public.meeting_media_sessions ms
  WHERE ms.meeting_id=p_meeting
    AND (p_session IS NULL OR ms.id=p_session)
    AND (p_occurrence IS NULL OR ms.occurrence_id=p_occurrence)
    AND (public.vaartiva_can_read_meeting(p_meeting) OR EXISTS (
      SELECT 1 FROM public.vaartiva_media_credential_state(p_meeting) a WHERE a.session_id=ms.id))
  ORDER BY ms.started_at DESC, ms.id DESC LIMIT 1
$$;
REVOKE ALL ON FUNCTION vaartiva_session_overview(uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_session_overview(uuid,uuid,uuid) TO vaartiva_app;

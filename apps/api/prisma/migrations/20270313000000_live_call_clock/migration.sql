-- Business sessions can stay open while the SFU is empty. Keep the lifecycle
-- ledger intact. A provider room timestamp belongs only to an owned connection.
ALTER TABLE meeting_media_sessions
  ADD COLUMN call_started_at timestamptz,
  ADD COLUMN room_created_at timestamptz,
  ADD COLUMN call_seen_at timestamptz;

CREATE FUNCTION vaartiva_observe_call(p_meeting uuid, p_session uuid, p_connection uuid, p_created timestamptz)
RETURNS timestamptz LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE observed timestamptz := clock_timestamp(); origin timestamptz;
BEGIN
  IF NOT public.vaartiva_meeting_connection_owned(p_meeting,p_connection) THEN RETURN NULL; END IF;
  -- Same room always preserves its start, even after a long network interruption.
  -- Bridge a short room recreation during reconnect (three 30-second leases).
  UPDATE public.meeting_media_sessions s SET
    call_started_at = CASE
      WHEN s.call_started_at IS NULL THEN least(p_created,observed)
      WHEN p_created IS NULL OR p_created <= s.room_created_at
        OR p_created <= s.call_seen_at + interval '90 seconds' THEN s.call_started_at
      ELSE least(p_created,observed) END,
    room_created_at = CASE WHEN p_created IS NULL THEN s.room_created_at
      ELSE greatest(s.room_created_at,least(p_created,observed)) END,
    call_seen_at = greatest(s.call_seen_at,observed)
  WHERE s.id=p_session AND s.meeting_id=p_meeting AND s.ended_at IS NULL
    AND (p_created IS NOT NULL OR s.call_seen_at >= observed - interval '90 seconds')
    AND EXISTS (SELECT 1 FROM public.vaartiva_media_credential_state(p_meeting) a WHERE a.session_id=s.id)
  RETURNING call_started_at INTO origin;
  RETURN origin;
END;
$$;

CREATE FUNCTION vaartiva_call_clock(p_meeting uuid,p_session uuid)
RETURNS TABLE(call_started_at timestamptz, present boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
  SELECT s.call_started_at, s.ended_at IS NULL
    AND s.call_seen_at > CURRENT_TIMESTAMP - interval '30 seconds' AND EXISTS (
    SELECT 1 FROM public.meeting_connections c WHERE c.session_id=s.id
      AND c.status='ACTIVE' AND c.lease_until > CURRENT_TIMESTAMP)
  FROM public.meeting_media_sessions s
  WHERE s.meeting_id=p_meeting AND (p_session=s.id OR (p_session IS NULL AND s.ended_at IS NULL))
    AND (public.vaartiva_can_read_meeting(p_meeting) OR EXISTS (
      SELECT 1 FROM public.vaartiva_media_credential_state(p_meeting) a WHERE a.session_id=s.id))
$$;
REVOKE ALL ON FUNCTION vaartiva_observe_call(uuid,uuid,uuid,timestamptz), vaartiva_call_clock(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_observe_call(uuid,uuid,uuid,timestamptz), vaartiva_call_clock(uuid,uuid) TO vaartiva_app;

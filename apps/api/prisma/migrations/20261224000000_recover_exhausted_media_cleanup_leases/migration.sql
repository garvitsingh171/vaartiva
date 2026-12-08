BEGIN;

-- A worker can die after claiming attempt five. Reclassify only expired leases,
-- in bounded batches, so the controlled FAILED-row retry can recover them.
CREATE OR REPLACE FUNCTION vaartiva_claim_media_cleanup()
RETURNS TABLE(session_id uuid,meeting_id uuid,workspace_id uuid,room_name text,lease_token uuid,attempt_count integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v_id uuid;
BEGIN
  WITH expired AS (
    SELECT c.session_id FROM public.meeting_media_cleanup c
    WHERE c.status='PROCESSING' AND c.attempt_count>=5
      AND c.lease_until<CURRENT_TIMESTAMP
    ORDER BY c.lease_until,c.session_id
    FOR UPDATE SKIP LOCKED LIMIT 100
  )
  UPDATE public.meeting_media_cleanup c
    SET status='FAILED',lease_token=NULL,lease_until=NULL,
      failure_code='LEASE_EXHAUSTED'
    FROM expired WHERE c.session_id=expired.session_id;

  SELECT c.session_id INTO v_id FROM public.meeting_media_cleanup c
  JOIN public.meeting_media_sessions s ON s.id=c.session_id AND s.ended_at IS NOT NULL
  WHERE c.attempt_count < 5 AND
    ((c.status='PENDING' AND c.next_attempt_at<=CURRENT_TIMESTAMP)
      OR (c.status='PROCESSING' AND c.lease_until<CURRENT_TIMESTAMP))
  ORDER BY c.next_attempt_at,c.session_id FOR UPDATE OF c SKIP LOCKED LIMIT 1;
  IF v_id IS NULL THEN RETURN; END IF;
  RETURN QUERY UPDATE public.meeting_media_cleanup c SET status='PROCESSING',
    attempt_count=c.attempt_count+1,lease_token=gen_random_uuid(),
    lease_until=CURRENT_TIMESTAMP+interval '2 minutes',failure_code=NULL
    WHERE c.session_id=v_id
    RETURNING c.session_id,c.meeting_id,c.workspace_id,c.room_name,c.lease_token,c.attempt_count;
END;
$$;

COMMIT;

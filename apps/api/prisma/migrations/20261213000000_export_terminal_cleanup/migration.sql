BEGIN;

CREATE OR REPLACE FUNCTION vaartiva_claim_expired_export() RETURNS SETOF data_export_requests
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_id uuid;
BEGIN
  SELECT r.id INTO v_id FROM data_export_requests r
  WHERE (r.status = 'READY' AND r.expires_at <= CURRENT_TIMESTAMP)
    OR (r.status = 'FAILED' AND r.attempt_count = 3 AND r.next_attempt_at IS NULL)
    OR (r.status IN ('EXPIRED','CANCELLED') AND r.cleanup_verified_at IS NULL
      AND (r.lease_until IS NULL OR r.lease_until < CURRENT_TIMESTAMP))
  ORDER BY r.requested_at, r.id FOR UPDATE OF r SKIP LOCKED LIMIT 1;
  IF v_id IS NULL THEN RETURN; END IF;
  RETURN QUERY UPDATE data_export_requests r SET status = CASE
      WHEN status = 'CANCELLED' THEN 'CANCELLED' ELSE 'EXPIRED' END,
    lease_token = gen_random_uuid(), lease_until = CURRENT_TIMESTAMP + interval '10 minutes'
    WHERE r.id = v_id RETURNING r.*;
END;
$$;

COMMIT;

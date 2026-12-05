BEGIN;

-- Earlier releases allowed a retryable FAILED export beside a newer active
-- export. Keep the currently active request, or the newest retryable failure,
-- and send superseded failures through the existing verified object cleanup.
WITH ranked AS (
  SELECT id, row_number() OVER (PARTITION BY user_id ORDER BY
    CASE WHEN status IN ('REQUESTED','PROCESSING','READY') THEN 0 ELSE 1 END,
    requested_at DESC,id DESC) AS position
  FROM data_export_requests
  WHERE status IN ('REQUESTED','PROCESSING','READY')
    OR (status = 'FAILED' AND next_attempt_at IS NOT NULL)
)
UPDATE data_export_requests r SET status = 'CANCELLED', next_attempt_at = NULL,
  lease_token = NULL, lease_until = NULL, cleanup_verified_at = NULL,
  failure_code = 'SUPERSEDED_EXPORT'
FROM ranked WHERE ranked.id = r.id AND ranked.position > 1 AND r.status = 'FAILED';

UPDATE data_export_requests SET next_attempt_at = NULL
  WHERE status = 'FAILED' AND attempt_count = 3 AND next_attempt_at IS NOT NULL;

DROP INDEX data_export_requests_one_active_user_uq;
CREATE UNIQUE INDEX data_export_requests_one_active_user_uq ON data_export_requests(user_id)
  WHERE status IN ('REQUESTED','PROCESSING','READY')
    OR (status = 'FAILED' AND next_attempt_at IS NOT NULL);

-- An exhausted PROCESSING lease can result from a worker crash before it
-- records failure. Reclaim it as EXPIRED so every known object key is deleted.
CREATE OR REPLACE FUNCTION vaartiva_claim_expired_export() RETURNS SETOF data_export_requests
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_id uuid; v_user uuid; v_status text;
BEGIN
  SELECT r.id,r.user_id,r.status INTO v_id,v_user,v_status FROM data_export_requests r
  WHERE (r.status = 'READY' AND r.expires_at <= CURRENT_TIMESTAMP)
    OR (r.status = 'FAILED' AND r.attempt_count = 3 AND r.next_attempt_at IS NULL)
    OR (r.status = 'PROCESSING' AND r.attempt_count = 3
      AND r.lease_until < CURRENT_TIMESTAMP)
    OR (r.status IN ('EXPIRED','CANCELLED') AND r.cleanup_verified_at IS NULL
      AND (r.lease_until IS NULL OR r.lease_until < CURRENT_TIMESTAMP))
  ORDER BY r.requested_at, r.id FOR UPDATE OF r SKIP LOCKED LIMIT 1;
  IF v_id IS NULL THEN RETURN; END IF;
  RETURN QUERY UPDATE data_export_requests r SET status = CASE
      WHEN status = 'CANCELLED' THEN 'CANCELLED' ELSE 'EXPIRED' END,
    next_attempt_at = NULL,
    failure_code = CASE WHEN status = 'PROCESSING' THEN 'EXPORT_LEASE_EXHAUSTED'
      ELSE failure_code END,
    lease_token = gen_random_uuid(), lease_until = CURRENT_TIMESTAMP + interval '10 minutes'
    WHERE r.id = v_id RETURNING r.*;
  IF v_status = 'PROCESSING' THEN
    INSERT INTO security_events(event_type,actor_type,actor_user_id,target_type,target_id,
      outcome,reason_code,request_id) VALUES
      ('privacy.export.failed','REGISTERED',v_user,'DATA_EXPORT_REQUEST',v_id,
       'FAILURE','EXPORT_LEASE_EXHAUSTED',gen_random_uuid());
  END IF;
END;
$$;

-- Session deletion must not cascade into privacy challenges. Challenge holds
-- and challenge retention remain independent of the session's retention rule.
CREATE OR REPLACE FUNCTION vaartiva_retention_preview(p_category text,p_version text) RETURNS bigint
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_days integer; v_count bigint; v_cutoff timestamptz;
BEGIN
  SELECT retention_days INTO v_days FROM retention_policies
    WHERE category = p_category AND policy_version = p_version;
  IF v_days IS NULL THEN RAISE EXCEPTION 'retention policy unavailable' USING ERRCODE = '22023'; END IF;
  v_cutoff := CURRENT_TIMESTAMP - make_interval(days => v_days);
  IF p_category = 'AUTH_SESSION' THEN
    SELECT count(*) INTO v_count FROM auth_sessions s WHERE s.expires_at <= v_cutoff
      AND NOT EXISTS (SELECT 1 FROM retention_holds h WHERE h.category = p_category
        AND h.resource_id = s.id AND h.released_at IS NULL)
      AND NOT EXISTS (SELECT 1 FROM privacy_challenges c WHERE c.session_id = s.id);
  ELSIF p_category = 'AUTH_VERIFICATION' THEN
    SELECT count(*) INTO v_count FROM auth_verifications v WHERE v.expires_at <= v_cutoff
      AND NOT EXISTS (SELECT 1 FROM retention_holds h WHERE h.category = p_category
        AND h.resource_id = v.id AND h.released_at IS NULL);
  ELSIF p_category = 'PRIVACY_CHALLENGE' THEN
    SELECT count(*) INTO v_count FROM privacy_challenges c WHERE c.expires_at <= v_cutoff
      AND NOT EXISTS (SELECT 1 FROM retention_holds h WHERE h.category = p_category
        AND h.resource_id = c.id AND h.released_at IS NULL);
  ELSIF p_category = 'SECURITY_EVENT' THEN
    SELECT count(*) INTO v_count FROM security_events e WHERE e.occurred_at <= v_cutoff
      AND NOT EXISTS (SELECT 1 FROM retention_holds h WHERE h.category = p_category
        AND h.resource_id = e.id AND h.released_at IS NULL);
  END IF;
  RETURN v_count;
END;
$$;

CREATE OR REPLACE FUNCTION vaartiva_retention_execute(p_category text,p_version text,p_limit integer)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_days integer; v_cutoff timestamptz; v_count integer;
BEGIN
  IF p_limit NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'invalid retention batch' USING ERRCODE = '22023'; END IF;
  SELECT retention_days INTO v_days FROM retention_policies
    WHERE category = p_category AND policy_version = p_version AND status = 'APPROVED';
  IF v_days IS NULL THEN RAISE EXCEPTION 'approved retention policy required' USING ERRCODE = '42501'; END IF;
  v_cutoff := CURRENT_TIMESTAMP - make_interval(days => v_days);
  IF p_category = 'AUTH_SESSION' THEN
    DELETE FROM auth_sessions WHERE id IN (SELECT s.id FROM auth_sessions s
      WHERE s.expires_at <= v_cutoff AND NOT EXISTS (SELECT 1 FROM retention_holds h
        WHERE h.category = p_category AND h.resource_id = s.id AND h.released_at IS NULL)
        AND NOT EXISTS (SELECT 1 FROM privacy_challenges c WHERE c.session_id = s.id)
      ORDER BY s.expires_at,s.id FOR UPDATE SKIP LOCKED LIMIT p_limit);
    GET DIAGNOSTICS v_count = ROW_COUNT;
  ELSIF p_category = 'AUTH_VERIFICATION' THEN
    DELETE FROM auth_verifications WHERE id IN (SELECT v.id FROM auth_verifications v
      WHERE v.expires_at <= v_cutoff AND NOT EXISTS (SELECT 1 FROM retention_holds h
        WHERE h.category = p_category AND h.resource_id = v.id AND h.released_at IS NULL)
      ORDER BY v.expires_at,v.id FOR UPDATE SKIP LOCKED LIMIT p_limit);
    GET DIAGNOSTICS v_count = ROW_COUNT;
  ELSIF p_category = 'PRIVACY_CHALLENGE' THEN
    DELETE FROM privacy_challenges WHERE id IN (SELECT c.id FROM privacy_challenges c
      WHERE c.expires_at <= v_cutoff AND NOT EXISTS (SELECT 1 FROM retention_holds h
        WHERE h.category = p_category AND h.resource_id = c.id AND h.released_at IS NULL)
      ORDER BY c.expires_at,c.id FOR UPDATE SKIP LOCKED LIMIT p_limit);
    GET DIAGNOSTICS v_count = ROW_COUNT;
  ELSIF p_category = 'SECURITY_EVENT' THEN
    PERFORM set_config('vaartiva.retention_purge','approved',true);
    DELETE FROM security_events WHERE id IN (SELECT e.id FROM security_events e
      WHERE e.occurred_at <= v_cutoff AND NOT EXISTS (SELECT 1 FROM retention_holds h
        WHERE h.category = p_category AND h.resource_id = e.id AND h.released_at IS NULL)
      ORDER BY e.occurred_at,e.id FOR UPDATE SKIP LOCKED LIMIT p_limit);
    GET DIAGNOSTICS v_count = ROW_COUNT;
    PERFORM set_config('vaartiva.retention_purge','',true);
  ELSE
    RAISE EXCEPTION 'unsupported retention category' USING ERRCODE = '22023';
  END IF;
  INSERT INTO retention_runs(category,policy_version,deleted_count)
    VALUES (p_category,p_version,v_count);
  INSERT INTO security_events(event_type,actor_type,outcome,request_id)
    VALUES ('privacy.retention.completed','SYSTEM','SUCCESS',gen_random_uuid());
  RETURN v_count;
END;
$$;

COMMIT;

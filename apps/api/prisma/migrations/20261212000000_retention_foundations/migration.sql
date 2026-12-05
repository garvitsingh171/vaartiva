BEGIN;

CREATE TABLE retention_policies (
  category text NOT NULL CHECK (category IN
    ('AUTH_SESSION','AUTH_VERIFICATION','PRIVACY_CHALLENGE','SECURITY_EVENT')),
  policy_version text NOT NULL CHECK (policy_version ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$'),
  status text NOT NULL CHECK (status IN ('DRAFT','APPROVED')),
  retention_days integer NOT NULL CHECK (retention_days BETWEEN 0 AND 3650),
  trigger_name text NOT NULL CHECK (trigger_name IN ('EXPIRES_AT','OCCURRED_AT')),
  approved_at timestamptz(6),
  PRIMARY KEY(category,policy_version),
  CONSTRAINT retention_policy_approval_check CHECK
    ((status = 'DRAFT' AND approved_at IS NULL) OR
      (status = 'APPROVED' AND approved_at IS NOT NULL)),
  CONSTRAINT retention_policy_trigger_check CHECK
    ((category = 'SECURITY_EVENT' AND trigger_name = 'OCCURRED_AT') OR
      (category <> 'SECURITY_EVENT' AND trigger_name = 'EXPIRES_AT')),
  CONSTRAINT retention_audit_positive_days CHECK
    (category <> 'SECURITY_EVENT' OR retention_days > 0)
);
CREATE UNIQUE INDEX retention_one_approved_category_uq ON retention_policies(category)
  WHERE status = 'APPROVED';
INSERT INTO retention_policies(category,policy_version,status,retention_days,trigger_name)
  VALUES ('AUTH_SESSION','VRT-036-DRAFT-1','DRAFT',0,'EXPIRES_AT'),
    ('AUTH_VERIFICATION','VRT-036-DRAFT-1','DRAFT',0,'EXPIRES_AT'),
    ('PRIVACY_CHALLENGE','VRT-036-DRAFT-1','DRAFT',0,'EXPIRES_AT'),
    ('SECURITY_EVENT','VRT-036-DRAFT-1','DRAFT',1,'OCCURRED_AT');

CREATE TABLE retention_holds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category text NOT NULL,
  resource_id uuid NOT NULL,
  reason_code text NOT NULL CHECK (reason_code ~ '^[A-Z][A-Z0-9_]{0,63}$'),
  approved_by text NOT NULL CHECK (length(approved_by) BETWEEN 1 AND 100),
  review_at timestamptz(6) NOT NULL,
  released_at timestamptz(6),
  policy_version text NOT NULL,
  created_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT retention_hold_category_check CHECK (category IN
    ('AUTH_SESSION','AUTH_VERIFICATION','PRIVACY_CHALLENGE','SECURITY_EVENT'))
);
CREATE INDEX retention_holds_resource_idx ON retention_holds(category,resource_id)
  WHERE released_at IS NULL;
ALTER TABLE retention_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE retention_holds ENABLE ROW LEVEL SECURITY;

CREATE TABLE retention_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category text NOT NULL,
  policy_version text NOT NULL,
  deleted_count integer NOT NULL,
  ran_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE retention_runs ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION vaartiva_retention_preview(p_category text,p_version text) RETURNS bigint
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
        AND h.resource_id = s.id AND h.released_at IS NULL);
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

-- The append-only rule stays in force for ordinary runtime operations. Only a
-- fixed-purpose retention function can set this transaction-local flag, and
-- only the privacy role can execute that function.
CREATE OR REPLACE FUNCTION prevent_security_event_mutation() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('vaartiva.retention_purge',true) = 'approved' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'security events are append-only' USING ERRCODE = '55000';
END;
$$;

CREATE FUNCTION vaartiva_retention_execute(p_category text,p_version text,p_limit integer)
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

REVOKE ALL ON FUNCTION vaartiva_retention_preview(text,text),
  vaartiva_retention_execute(text,text,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_retention_preview(text,text),
  vaartiva_retention_execute(text,text,integer) TO vaartiva_privacy;

COMMIT;

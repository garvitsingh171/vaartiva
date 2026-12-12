BEGIN;
ALTER TABLE retention_policies DROP CONSTRAINT retention_policies_category_check;
ALTER TABLE retention_policies ADD CONSTRAINT retention_policies_category_check CHECK
  (category IN ('AUTH_SESSION','AUTH_VERIFICATION','PRIVACY_CHALLENGE','SECURITY_EVENT','DOCUMENT_VERSION'));
ALTER TABLE retention_policies DROP CONSTRAINT retention_policies_trigger_name_check;
ALTER TABLE retention_policies ADD CONSTRAINT retention_policies_trigger_name_check CHECK
  (trigger_name IN ('EXPIRES_AT','OCCURRED_AT','CREATED_AT'));
ALTER TABLE retention_policies DROP CONSTRAINT retention_policy_trigger_check;
ALTER TABLE retention_policies ADD CONSTRAINT retention_policy_trigger_check CHECK
  ((category='SECURITY_EVENT' AND trigger_name='OCCURRED_AT') OR
   (category='DOCUMENT_VERSION' AND trigger_name='CREATED_AT') OR
   (category NOT IN ('SECURITY_EVENT','DOCUMENT_VERSION') AND trigger_name='EXPIRES_AT'));
ALTER TABLE retention_holds DROP CONSTRAINT retention_hold_category_check;
ALTER TABLE retention_holds ADD CONSTRAINT retention_hold_category_check CHECK
  (category IN ('AUTH_SESSION','AUTH_VERIFICATION','PRIVACY_CHALLENGE','SECURITY_EVENT','DOCUMENT_VERSION'));
-- Preview placeholder. No expiry is approved or automatically executed.
INSERT INTO retention_policies(category,policy_version,status,retention_days,trigger_name)
  VALUES ('DOCUMENT_VERSION','VRT-077-DRAFT-1','DRAFT',0,'CREATED_AT');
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
  ELSIF p_category = 'DOCUMENT_VERSION' THEN
    SELECT count(*) INTO v_count FROM document_versions v WHERE v.created_at <= v_cutoff
      AND NOT EXISTS (SELECT 1 FROM retention_holds h WHERE h.category=p_category AND h.resource_id=v.id AND h.released_at IS NULL)
      AND v.number < (SELECT max(latest.number) FROM document_versions latest WHERE latest.document_id=v.document_id)
      AND NOT (v.reason='PRE_RESTORE' AND EXISTS (SELECT 1 FROM collaborative_documents d WHERE d.id=v.document_id AND d.generation=v.generation+1));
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
  ELSIF p_category = 'DOCUMENT_VERSION' THEN
    DELETE FROM document_versions WHERE id IN (SELECT v.id FROM document_versions v WHERE v.created_at <= v_cutoff
      AND NOT EXISTS (SELECT 1 FROM retention_holds h WHERE h.category=p_category AND h.resource_id=v.id AND h.released_at IS NULL)
      AND v.number < (SELECT max(latest.number) FROM document_versions latest WHERE latest.document_id=v.document_id)
      AND NOT (v.reason='PRE_RESTORE' AND EXISTS (SELECT 1 FROM collaborative_documents d WHERE d.id=v.document_id AND d.generation=v.generation+1))
      ORDER BY v.created_at,v.id FOR UPDATE SKIP LOCKED LIMIT p_limit);
    GET DIAGNOSTICS v_count = ROW_COUNT;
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

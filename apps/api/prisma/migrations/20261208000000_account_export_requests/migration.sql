BEGIN;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'vaartiva_privacy'
      AND NOT rolcanlogin AND NOT rolsuper AND NOT rolbypassrls) THEN
    RAISE EXCEPTION 'provision restricted vaartiva_privacy group before export migration';
  END IF;
END $$;

CREATE TABLE data_export_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'REQUESTED',
  requested_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  started_at timestamptz(6), completed_at timestamptz(6), expires_at timestamptz(6),
  object_key text NOT NULL, object_keys text[] NOT NULL,
  artifact_size integer, checksum text,
  attempt_count integer NOT NULL DEFAULT 0,
  lease_token uuid, lease_until timestamptz(6), next_attempt_at timestamptz(6),
  cleanup_verified_at timestamptz(6), failure_code text,
  updated_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT data_export_requests_status_check CHECK
    (status IN ('REQUESTED','PROCESSING','READY','FAILED','EXPIRED','CANCELLED')),
  CONSTRAINT data_export_requests_attempt_check CHECK (attempt_count BETWEEN 0 AND 3),
  CONSTRAINT data_export_requests_key_check CHECK
    (object_key ~ '^privacy-exports/[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}\.zip$'
      AND object_key LIKE 'privacy-exports/' || user_id::text || '/' || id::text || '/%'),
  CONSTRAINT data_export_requests_keys_count_check CHECK
    (cardinality(object_keys) BETWEEN 1 AND 3 AND object_key = ANY(object_keys)),
  CONSTRAINT data_export_requests_size_check CHECK (artifact_size IS NULL OR artifact_size BETWEEN 1 AND 20971520),
  CONSTRAINT data_export_requests_checksum_check CHECK (checksum IS NULL OR checksum ~ '^[a-f0-9]{64}$'),
  CONSTRAINT data_export_requests_failure_check CHECK
    (failure_code IS NULL OR failure_code ~ '^[A-Z][A-Z0-9_]{0,63}$')
);
ALTER TABLE data_export_requests DROP CONSTRAINT data_export_requests_user_id_fkey;
ALTER TABLE data_export_requests ADD CONSTRAINT data_export_requests_user_fk
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT ON UPDATE NO ACTION;
CREATE INDEX data_export_requests_user_time_idx ON data_export_requests(user_id, requested_at DESC);
CREATE INDEX data_export_requests_claim_idx ON data_export_requests(status, lease_until);
CREATE UNIQUE INDEX data_export_requests_one_active_user_uq ON data_export_requests(user_id)
  WHERE status IN ('REQUESTED','PROCESSING','READY');
CREATE TRIGGER data_export_requests_set_updated_at BEFORE UPDATE ON data_export_requests
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

GRANT USAGE ON SCHEMA public TO vaartiva_privacy;
GRANT SELECT ON data_export_requests TO vaartiva_app;
GRANT INSERT (id,user_id,object_key,object_keys) ON data_export_requests TO vaartiva_app;
ALTER TABLE data_export_requests ENABLE ROW LEVEL SECURITY;
CREATE POLICY data_export_requests_read ON data_export_requests FOR SELECT TO vaartiva_app
  USING (user_id = vaartiva_registered_user_id());
CREATE POLICY data_export_requests_create ON data_export_requests FOR INSERT TO vaartiva_app
  WITH CHECK (user_id = vaartiva_registered_user_id() AND status = 'REQUESTED'
    AND attempt_count = 0 AND started_at IS NULL AND completed_at IS NULL
    AND expires_at IS NULL AND artifact_size IS NULL AND checksum IS NULL
    AND lease_token IS NULL AND lease_until IS NULL AND cleanup_verified_at IS NULL
    AND failure_code IS NULL AND object_keys = ARRAY[object_key]);

-- Only these fixed-purpose functions are callable by the API-owned processor.
-- The processor role receives no direct business-table privileges.
CREATE FUNCTION vaartiva_claim_export() RETURNS SETOF data_export_requests
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_id uuid; v_user uuid; v_attempts integer; v_key text;
BEGIN
  SELECT r.id,r.user_id,r.attempt_count INTO v_id,v_user,v_attempts
  FROM data_export_requests r JOIN users u ON u.id = r.user_id
  WHERE u.lifecycle_state = 'ACTIVE' AND r.attempt_count < 3
    AND (r.status = 'REQUESTED'
      OR (r.status = 'FAILED' AND r.next_attempt_at <= CURRENT_TIMESTAMP)
      OR (r.status = 'PROCESSING' AND r.lease_until < CURRENT_TIMESTAMP))
  ORDER BY r.requested_at, r.id FOR UPDATE OF r SKIP LOCKED LIMIT 1;
  IF v_id IS NULL THEN RETURN; END IF;
  IF v_attempts > 0 THEN
    v_key := 'privacy-exports/' || v_user::text || '/' || v_id::text || '/' || gen_random_uuid()::text || '.zip';
  END IF;
  RETURN QUERY UPDATE data_export_requests r SET status = 'PROCESSING',
    started_at = CURRENT_TIMESTAMP, attempt_count = attempt_count + 1,
    lease_token = gen_random_uuid(), lease_until = CURRENT_TIMESTAMP + interval '10 minutes',
    object_key = coalesce(v_key, r.object_key),
    object_keys = CASE WHEN v_key IS NULL THEN r.object_keys ELSE array_append(r.object_keys,v_key) END,
    failure_code = NULL, next_attempt_at = NULL
    WHERE r.id = v_id RETURNING r.*;
END;
$$;

CREATE FUNCTION vaartiva_export_snapshot(p_id uuid, p_lease uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_user uuid; v_result jsonb;
BEGIN
  SELECT r.user_id INTO v_user FROM data_export_requests r JOIN users u ON u.id = r.user_id
    WHERE r.id = p_id AND r.status = 'PROCESSING' AND r.lease_token = p_lease
      AND r.lease_until > CURRENT_TIMESTAMP AND u.lifecycle_state = 'ACTIVE';
  IF v_user IS NULL THEN RAISE EXCEPTION 'export lease unavailable' USING ERRCODE = '55000'; END IF;
  IF (SELECT count(*) FROM workspace_members WHERE user_id = v_user) > 10000
    OR (SELECT count(*) FROM meeting_participants p JOIN workspace_members m
      ON m.id = p.workspace_member_id WHERE m.user_id = v_user) > 10000 THEN
    RAISE EXCEPTION 'export data exceeds current size limit' USING ERRCODE = '54000';
  END IF;
  SELECT jsonb_build_object(
    'account', jsonb_build_object('id',u.id,'email',u.email,'displayName',u.display_name,
      'emailVerified',u.email_verified,'createdAt',u.created_at),
    'preferences',jsonb_build_object('theme',u.theme,'timezone',u.timezone),
    'providers',(SELECT coalesce(jsonb_agg(jsonb_build_object('provider',a.provider_id,
      'connectedAt',a.created_at) ORDER BY a.created_at),'[]'::jsonb)
      FROM auth_accounts a WHERE a.user_id = v_user),
    'memberships',(SELECT coalesce(jsonb_agg(jsonb_build_object('workspaceId',m.workspace_id,
      'workspaceName',CASE WHEN m.removed_at IS NULL THEN w.name ELSE NULL END,
      'workspaceType',w.type,'role',m.role,'joinedAt',m.created_at,
      'removedAt',m.removed_at) ORDER BY m.created_at),'[]'::jsonb)
      FROM workspace_members m JOIN workspaces w ON w.id = m.workspace_id
      WHERE m.user_id = v_user),
    'meetings',(SELECT coalesce(jsonb_agg(jsonb_build_object('meetingId',mt.id,
      'workspaceId',mt.workspace_id,'title',mt.title,'status',mt.status,
      'joinedAt',p.created_at,'role',p.role) ORDER BY p.created_at),'[]'::jsonb)
      FROM meeting_participants p JOIN workspace_members m ON m.id = p.workspace_member_id
      JOIN meetings mt ON mt.id = p.meeting_id AND mt.workspace_id = m.workspace_id
      WHERE m.user_id = v_user AND m.removed_at IS NULL),
    'avatarObjectKey',u.avatar_object_key
  ) INTO v_result FROM users u WHERE u.id = v_user;
  RETURN v_result;
END;
$$;

CREATE FUNCTION vaartiva_finish_export(p_id uuid, p_lease uuid, p_size integer,
  p_checksum text, p_ttl_seconds integer) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_user uuid;
BEGIN
  IF p_size NOT BETWEEN 1 AND 20971520 OR p_checksum !~ '^[a-f0-9]{64}$'
    OR p_ttl_seconds NOT BETWEEN 60 AND 86400 THEN
    RAISE EXCEPTION 'invalid export artifact metadata' USING ERRCODE = '22023';
  END IF;
  UPDATE data_export_requests r SET status = 'READY', completed_at = CURRENT_TIMESTAMP,
    expires_at = CURRENT_TIMESTAMP + make_interval(secs => p_ttl_seconds),
    artifact_size = p_size, checksum = p_checksum, lease_token = NULL, lease_until = NULL
  FROM users u WHERE r.id = p_id AND r.user_id = u.id AND u.lifecycle_state = 'ACTIVE'
    AND r.status = 'PROCESSING' AND r.lease_token = p_lease
    AND r.lease_until > CURRENT_TIMESTAMP RETURNING r.user_id INTO v_user;
  IF v_user IS NULL THEN RETURN false; END IF;
  INSERT INTO security_events(event_type,actor_type,actor_user_id,target_type,target_id,outcome,request_id)
    VALUES ('privacy.export.completed','REGISTERED',v_user,'DATA_EXPORT_REQUEST',p_id,'SUCCESS',gen_random_uuid());
  RETURN true;
END;
$$;

CREATE FUNCTION vaartiva_fail_export(p_id uuid, p_lease uuid, p_code text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_user uuid;
BEGIN
  IF p_code !~ '^[A-Z][A-Z0-9_]{0,63}$' THEN
    RAISE EXCEPTION 'invalid export failure code' USING ERRCODE = '22023';
  END IF;
  UPDATE data_export_requests r SET status = 'FAILED', failure_code = p_code,
    lease_token = NULL, lease_until = NULL,
    next_attempt_at = CASE WHEN attempt_count < 3 THEN
      CURRENT_TIMESTAMP + make_interval(secs => attempt_count * 60) ELSE NULL END
  WHERE r.id = p_id AND r.status = 'PROCESSING' AND r.lease_token = p_lease
    RETURNING r.user_id INTO v_user;
  IF v_user IS NULL THEN RETURN false; END IF;
  INSERT INTO security_events(event_type,actor_type,actor_user_id,target_type,target_id,outcome,reason_code,request_id)
    VALUES ('privacy.export.failed','REGISTERED',v_user,'DATA_EXPORT_REQUEST',p_id,'FAILURE',p_code,gen_random_uuid());
  RETURN true;
END;
$$;

CREATE FUNCTION vaartiva_claim_expired_export() RETURNS SETOF data_export_requests
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_id uuid;
BEGIN
  SELECT r.id INTO v_id FROM data_export_requests r
  WHERE (r.status = 'READY' AND r.expires_at <= CURRENT_TIMESTAMP)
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

CREATE FUNCTION vaartiva_finish_export_cleanup(p_id uuid, p_lease uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  UPDATE data_export_requests SET cleanup_verified_at = CURRENT_TIMESTAMP,
    lease_token = NULL, lease_until = NULL, failure_code = NULL
    WHERE id = p_id AND lease_token = p_lease AND status IN ('EXPIRED','CANCELLED');
  RETURN FOUND;
END;
$$;

CREATE FUNCTION vaartiva_fail_export_cleanup(p_id uuid, p_lease uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  UPDATE data_export_requests SET lease_token = NULL,
    lease_until = CURRENT_TIMESTAMP + interval '5 minutes',
    failure_code = 'STORAGE_DELETE_FAILED'
    WHERE id = p_id AND lease_token = p_lease AND status IN ('EXPIRED','CANCELLED');
  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION vaartiva_claim_export(), vaartiva_export_snapshot(uuid,uuid),
  vaartiva_finish_export(uuid,uuid,integer,text,integer),
  vaartiva_fail_export(uuid,uuid,text), vaartiva_claim_expired_export(),
  vaartiva_finish_export_cleanup(uuid,uuid),
  vaartiva_fail_export_cleanup(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_claim_export(), vaartiva_export_snapshot(uuid,uuid),
  vaartiva_finish_export(uuid,uuid,integer,text,integer),
  vaartiva_fail_export(uuid,uuid,text), vaartiva_claim_expired_export(),
  vaartiva_finish_export_cleanup(uuid,uuid),
  vaartiva_fail_export_cleanup(uuid,uuid) TO vaartiva_privacy;

COMMIT;

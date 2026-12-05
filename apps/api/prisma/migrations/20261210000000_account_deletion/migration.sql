BEGIN;

ALTER TABLE workspaces ADD COLUMN closed_at timestamptz(6);
ALTER TABLE workspaces ADD CONSTRAINT workspaces_closed_personal_only
  CHECK (closed_at IS NULL OR type = 'PERSONAL'::workspace_type);

-- An active personal workspace still has one immutable owner. A closed one
-- retains that structural relationship without granting ordinary authority.
CREATE OR REPLACE FUNCTION vaartiva_active_membership(p_workspace uuid) RETURNS workspace_role
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT m.role FROM public.workspace_members m JOIN public.workspaces w ON w.id = m.workspace_id
  WHERE m.workspace_id = p_workspace AND m.user_id = public.vaartiva_registered_user_id()
    AND m.removed_at IS NULL AND w.closed_at IS NULL LIMIT 1
$$;

CREATE TABLE account_deletion_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL UNIQUE REFERENCES users(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'IN_PROGRESS'
    CHECK (status IN ('IN_PROGRESS','PARTIAL','COMPLETED')),
  requested_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  access_revoked_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at timestamptz(6),
  avatar_object_key text,
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  next_attempt_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  lease_token uuid,
  lease_until timestamptz(6),
  failure_code text CHECK (failure_code IS NULL OR failure_code ~ '^[A-Z][A-Z0-9_]{0,63}$'),
  receipt_hash text NOT NULL UNIQUE CHECK (receipt_hash ~ '^[a-f0-9]{64}$'),
  receipt_expires_at timestamptz(6) NOT NULL,
  updated_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX account_deletion_requests_claim_idx
  ON account_deletion_requests(status,next_attempt_at,lease_until);
ALTER TABLE account_deletion_requests ENABLE ROW LEVEL SECURITY;
CREATE TRIGGER account_deletion_requests_set_updated_at BEFORE UPDATE ON account_deletion_requests
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- The ordinary API may invoke only the fixed account-scoped acceptance path.
-- It has no direct write access to lifecycle or deletion-request columns.
CREATE FUNCTION vaartiva_accept_account_deletion(p_id uuid, p_receipt_hash text,
  p_receipt_seconds integer, p_request_id uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_user uuid; v_avatar text; v_wait timestamptz;
BEGIN
  v_user := vaartiva_registered_user_id();
  IF v_user IS NULL OR p_receipt_hash !~ '^[a-f0-9]{64}$'
    OR p_receipt_seconds NOT BETWEEN 3600 AND 2592000 THEN
    RAISE EXCEPTION 'invalid deletion request' USING ERRCODE = '22023';
  END IF;
  SELECT avatar_object_key INTO v_avatar FROM users
    WHERE id = v_user AND lifecycle_state = 'ACTIVE' FOR UPDATE;
  IF NOT FOUND THEN RETURN 'INELIGIBLE'; END IF;
  -- Lock membership rows so ownership and deletion cannot race an owner change.
  PERFORM 1 FROM workspace_members m JOIN workspaces w ON w.id = m.workspace_id
    WHERE m.user_id = v_user AND m.removed_at IS NULL
    ORDER BY w.id FOR UPDATE OF m;
  IF EXISTS (SELECT 1 FROM workspace_members m JOIN workspaces w ON w.id = m.workspace_id
    WHERE m.user_id = v_user AND m.removed_at IS NULL
      AND m.role = 'OWNER'::workspace_role AND w.type = 'ORGANIZATION'::workspace_type) THEN
    INSERT INTO security_events(event_type,actor_type,actor_user_id,target_type,target_id,
      outcome,reason_code,request_id) VALUES
      ('privacy.deletion.blocked','REGISTERED',v_user,'ACCOUNT',v_user,
       'DENIED','ORGANIZATION_OWNERSHIP',p_request_id);
    RETURN 'BLOCKED';
  END IF;
  IF EXISTS (SELECT 1 FROM account_deletion_requests WHERE user_id = v_user) THEN
    RETURN 'INELIGIBLE';
  END IF;
  SELECT greatest(CURRENT_TIMESTAMP,coalesce(max(lease_until),CURRENT_TIMESTAMP))
    INTO v_wait FROM data_export_requests WHERE user_id = v_user AND status = 'PROCESSING';
  INSERT INTO account_deletion_requests(id,user_id,avatar_object_key,receipt_hash,
    receipt_expires_at,next_attempt_at)
    VALUES (p_id,v_user,v_avatar,p_receipt_hash,
      CURRENT_TIMESTAMP + make_interval(secs => p_receipt_seconds),v_wait);
  UPDATE data_export_requests SET status = 'CANCELLED', lease_token = NULL,
    lease_until = NULL, cleanup_verified_at = NULL
    WHERE user_id = v_user;
  UPDATE workspaces w SET closed_at = CURRENT_TIMESTAMP
    FROM workspace_members m WHERE m.workspace_id = w.id AND m.user_id = v_user
      AND m.role = 'OWNER'::workspace_role AND m.removed_at IS NULL
      AND w.type = 'PERSONAL'::workspace_type AND w.closed_at IS NULL;
  UPDATE users SET lifecycle_state = 'DELETION_PENDING',
    deletion_requested_at = CURRENT_TIMESTAMP WHERE id = v_user;
  DELETE FROM auth_sessions WHERE user_id = v_user;
  INSERT INTO security_events(event_type,actor_type,actor_user_id,target_type,target_id,
    outcome,request_id) VALUES
    ('privacy.deletion.requested','REGISTERED',v_user,'ACCOUNT_DELETION_REQUEST',p_id,
     'SUCCESS',p_request_id),
    ('privacy.deletion.access_revoked','REGISTERED',v_user,'ACCOUNT_DELETION_REQUEST',p_id,
     'SUCCESS',p_request_id);
  RETURN 'ACCEPTED';
END;
$$;

CREATE FUNCTION vaartiva_claim_account_deletion() RETURNS SETOF account_deletion_requests
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_id uuid;
BEGIN
  SELECT id INTO v_id FROM account_deletion_requests
    WHERE status IN ('IN_PROGRESS','PARTIAL') AND next_attempt_at <= CURRENT_TIMESTAMP
      AND (lease_until IS NULL OR lease_until < CURRENT_TIMESTAMP)
    ORDER BY requested_at,id FOR UPDATE SKIP LOCKED LIMIT 1;
  IF v_id IS NULL THEN RETURN; END IF;
  RETURN QUERY UPDATE account_deletion_requests r SET status = 'IN_PROGRESS',
    attempt_count = attempt_count + 1, lease_token = gen_random_uuid(),
    lease_until = CURRENT_TIMESTAMP + interval '10 minutes', failure_code = NULL
    WHERE r.id = v_id RETURNING r.*;
END;
$$;

CREATE FUNCTION vaartiva_deletion_cleanup(p_id uuid,p_lease uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_user uuid; v_avatar text; v_exports jsonb;
BEGIN
  SELECT user_id,avatar_object_key INTO v_user,v_avatar FROM account_deletion_requests
    WHERE id = p_id AND lease_token = p_lease AND lease_until > CURRENT_TIMESTAMP
      AND status = 'IN_PROGRESS';
  IF v_user IS NULL THEN RAISE EXCEPTION 'deletion lease unavailable' USING ERRCODE = '55000'; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'keys',object_keys)),'[]'::jsonb)
    INTO v_exports FROM data_export_requests WHERE user_id = v_user;
  RETURN jsonb_build_object('avatar',v_avatar,'exports',v_exports);
END;
$$;

-- Database-owned cleanup is repeatable. Retained references and audit IDs stay
-- intact. This executes only after access was already revoked.
CREATE FUNCTION vaartiva_prepare_account_deletion(p_id uuid,p_lease uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_user uuid;
BEGIN
  SELECT user_id INTO v_user FROM account_deletion_requests WHERE id = p_id
    AND lease_token = p_lease AND lease_until > CURRENT_TIMESTAMP AND status = 'IN_PROGRESS';
  IF v_user IS NULL THEN RETURN false; END IF;
  UPDATE workspace_invitations i SET status = 'REVOKED'::workspace_invitation_status,
    revoked_at = CURRENT_TIMESTAMP, revoked_by_membership_id = i.invited_by_membership_id
    WHERE i.status = 'PENDING'::workspace_invitation_status AND EXISTS
      (SELECT 1 FROM workspace_members m WHERE m.id = i.invited_by_membership_id
        AND m.user_id = v_user);
  UPDATE guest_invitations g SET revoked_at = CURRENT_TIMESTAMP
    WHERE revoked_at IS NULL AND redeemed_at IS NULL AND EXISTS (SELECT 1 FROM workspace_members m
      WHERE m.id = g.issued_by_membership_id AND m.user_id = v_user);
  UPDATE workspace_members m SET removed_at = CURRENT_TIMESTAMP
    FROM workspaces w WHERE m.workspace_id = w.id AND m.user_id = v_user
      AND m.removed_at IS NULL AND w.type = 'ORGANIZATION'::workspace_type
      AND m.role <> 'OWNER'::workspace_role;
  DELETE FROM auth_accounts WHERE user_id = v_user;
  DELETE FROM auth_sessions WHERE user_id = v_user;
  UPDATE users SET auth_image = NULL, avatar_object_key = NULL,
    display_name = 'Deleted account', email = 'deleted+' || id::text || '@vaartiva.invalid',
    theme = 'SYSTEM'::theme_preference, timezone = 'UTC'
    WHERE id = v_user AND lifecycle_state = 'DELETION_PENDING';
  RETURN true;
END;
$$;

CREATE FUNCTION vaartiva_finish_account_deletion(p_id uuid,p_lease uuid,p_request_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_user uuid;
BEGIN
  SELECT user_id INTO v_user FROM account_deletion_requests WHERE id = p_id
    AND lease_token = p_lease AND lease_until > CURRENT_TIMESTAMP AND status = 'IN_PROGRESS'
    FOR UPDATE;
  IF v_user IS NULL THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM auth_accounts WHERE user_id = v_user)
    OR EXISTS (SELECT 1 FROM auth_sessions WHERE user_id = v_user)
    OR EXISTS (SELECT 1 FROM workspace_members m JOIN workspaces w ON w.id = m.workspace_id
      WHERE m.user_id = v_user AND m.removed_at IS NULL AND w.type = 'ORGANIZATION'::workspace_type)
    OR EXISTS (SELECT 1 FROM data_export_requests WHERE user_id = v_user
      AND status <> 'CANCELLED') THEN RETURN false; END IF;
  UPDATE data_export_requests SET cleanup_verified_at = CURRENT_TIMESTAMP,
    lease_token = NULL, lease_until = NULL WHERE user_id = v_user;
  UPDATE users SET lifecycle_state = 'DELETED' WHERE id = v_user;
  UPDATE account_deletion_requests SET status = 'COMPLETED',
    completed_at = CURRENT_TIMESTAMP, lease_token = NULL, lease_until = NULL,
    failure_code = NULL WHERE id = p_id;
  INSERT INTO security_events(event_type,actor_type,actor_user_id,target_type,target_id,
    outcome,request_id) VALUES
    ('privacy.deletion.completed','REGISTERED',v_user,'ACCOUNT_DELETION_REQUEST',p_id,
     'SUCCESS',p_request_id);
  RETURN true;
END;
$$;

CREATE FUNCTION vaartiva_fail_account_deletion(p_id uuid,p_lease uuid,p_code text,
  p_request_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_user uuid; v_attempt integer;
BEGIN
  IF p_code !~ '^[A-Z][A-Z0-9_]{0,63}$' THEN RETURN false; END IF;
  UPDATE account_deletion_requests SET status = 'PARTIAL', failure_code = p_code,
    lease_token = NULL, lease_until = NULL,
    next_attempt_at = CURRENT_TIMESTAMP + make_interval(secs => least(3600,60 * (attempt_count + 1)))
    WHERE id = p_id AND lease_token = p_lease
    RETURNING user_id,attempt_count INTO v_user,v_attempt;
  IF v_user IS NULL THEN RETURN false; END IF;
  INSERT INTO security_events(event_type,actor_type,actor_user_id,target_type,target_id,
    outcome,reason_code,request_id) VALUES
    ('privacy.deletion.partial','REGISTERED',v_user,'ACCOUNT_DELETION_REQUEST',p_id,
     'FAILURE',p_code,p_request_id);
  RETURN true;
END;
$$;

CREATE FUNCTION vaartiva_deletion_receipt_status(p_hash text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT status FROM account_deletion_requests WHERE receipt_hash = p_hash
    AND receipt_expires_at > CURRENT_TIMESTAMP
$$;

REVOKE ALL ON FUNCTION vaartiva_accept_account_deletion(uuid,text,integer,uuid),
  vaartiva_claim_account_deletion(),vaartiva_deletion_cleanup(uuid,uuid),
  vaartiva_prepare_account_deletion(uuid,uuid),vaartiva_finish_account_deletion(uuid,uuid,uuid),
  vaartiva_fail_account_deletion(uuid,uuid,text,uuid),vaartiva_deletion_receipt_status(text)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_accept_account_deletion(uuid,text,integer,uuid),
  vaartiva_deletion_receipt_status(text) TO vaartiva_app;
GRANT EXECUTE ON FUNCTION vaartiva_claim_account_deletion(),vaartiva_deletion_cleanup(uuid,uuid),
  vaartiva_prepare_account_deletion(uuid,uuid),vaartiva_finish_account_deletion(uuid,uuid,uuid),
  vaartiva_fail_account_deletion(uuid,uuid,text,uuid) TO vaartiva_privacy;

COMMIT;

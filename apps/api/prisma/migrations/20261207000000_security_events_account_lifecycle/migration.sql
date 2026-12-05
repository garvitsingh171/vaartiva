BEGIN;

ALTER TABLE users ADD COLUMN lifecycle_state text NOT NULL DEFAULT 'ACTIVE';
ALTER TABLE users ADD COLUMN deletion_requested_at timestamptz(6);
ALTER TABLE users ADD CONSTRAINT users_lifecycle_state_check
  CHECK (lifecycle_state IN ('ACTIVE', 'DELETION_PENDING', 'DELETED'));
ALTER TABLE users ADD CONSTRAINT users_deletion_time_check
  CHECK ((lifecycle_state = 'ACTIVE' AND deletion_requested_at IS NULL)
    OR (lifecycle_state <> 'ACTIVE' AND deletion_requested_at IS NOT NULL));
GRANT SELECT (lifecycle_state, deletion_requested_at) ON users TO vaartiva_app;

CREATE FUNCTION prevent_disabled_account_session() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM users WHERE id = NEW.user_id AND lifecycle_state = 'ACTIVE') THEN
    RAISE EXCEPTION 'account is not active' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER auth_sessions_active_account
  BEFORE INSERT OR UPDATE OF user_id ON auth_sessions
  FOR EACH ROW EXECUTE FUNCTION prevent_disabled_account_session();

CREATE FUNCTION prevent_account_reactivation() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF OLD.lifecycle_state <> 'ACTIVE' AND NEW.lifecycle_state = 'ACTIVE' THEN
    RAISE EXCEPTION 'account reactivation requires a separately reviewed workflow' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER users_no_implicit_reactivation
  BEFORE UPDATE OF lifecycle_state ON users
  FOR EACH ROW EXECUTE FUNCTION prevent_account_reactivation();

CREATE OR REPLACE FUNCTION vaartiva_registered_user_id() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE WHEN current_setting('vaartiva.principal_kind', true) = 'registered'
    AND coalesce(current_setting('vaartiva.guest_id', true), '') = ''
    AND public.vaartiva_uuid_setting('vaartiva.session_id') IS NOT NULL
    AND public.vaartiva_uuid_setting('vaartiva.user_id') IS NOT NULL
  THEN (SELECT s.user_id FROM public.auth_sessions s JOIN public.users u ON u.id = s.user_id
    WHERE s.id = public.vaartiva_uuid_setting('vaartiva.session_id')
      AND s.user_id = public.vaartiva_uuid_setting('vaartiva.user_id')
      AND s.expires_at > CURRENT_TIMESTAMP AND u.lifecycle_state = 'ACTIVE' LIMIT 1)
  ELSE NULL::uuid END
$$;

CREATE TABLE security_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type text NOT NULL,
  actor_type text NOT NULL,
  actor_user_id uuid,
  target_type text,
  target_id uuid,
  outcome text NOT NULL,
  reason_code text,
  request_id uuid NOT NULL,
  occurred_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT security_events_actor_check CHECK (
    (actor_type = 'REGISTERED' AND actor_user_id IS NOT NULL)
    OR (actor_type IN ('ANONYMOUS','SYSTEM') AND actor_user_id IS NULL)),
  CONSTRAINT security_events_outcome_check CHECK (outcome IN ('SUCCESS','DENIED','FAILURE')),
  CONSTRAINT security_events_type_check CHECK (
    event_type IN ('account.profile.updated','account.preferences.updated',
      'account.avatar.updated','account.avatar.removed','authorization.denied',
      'auth.registration.succeeded','auth.login.succeeded','auth.login.failed',
      'auth.password.reset.completed','auth.session.revoked',
      'privacy.export.requested','privacy.export.completed','privacy.export.failed',
      'privacy.export.downloaded','privacy.deletion.requested',
      'privacy.deletion.blocked','privacy.deletion.access_revoked',
      'privacy.deletion.completed','privacy.deletion.partial',
      'privacy.retention.started','privacy.retention.completed','privacy.retention.failed')),
  CONSTRAINT security_events_reason_code_check CHECK (
    reason_code IS NULL OR reason_code ~ '^[A-Z][A-Z0-9_]{0,63}$'),
  CONSTRAINT security_events_target_check CHECK (
    (target_type IS NULL AND target_id IS NULL)
    OR (target_type IN ('ACCOUNT','DATA_EXPORT_REQUEST','ACCOUNT_DELETION_REQUEST') AND target_id IS NOT NULL))
);
CREATE INDEX security_events_actor_time_idx ON security_events(actor_user_id, occurred_at DESC);
CREATE INDEX security_events_type_time_idx ON security_events(event_type, occurred_at DESC);
CREATE FUNCTION prevent_security_event_mutation() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  RAISE EXCEPTION 'security events are append-only' USING ERRCODE = '55000';
END;
$$;
CREATE TRIGGER security_events_append_only
  BEFORE UPDATE OR DELETE ON security_events
  FOR EACH ROW EXECUTE FUNCTION prevent_security_event_mutation();

GRANT SELECT, INSERT ON security_events TO vaartiva_app;
GRANT INSERT ON security_events TO vaartiva_auth;
ALTER TABLE security_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY security_events_read ON security_events FOR SELECT TO vaartiva_app USING (
  actor_type = 'REGISTERED' AND actor_user_id = public.vaartiva_registered_user_id());
CREATE POLICY security_events_create ON security_events FOR INSERT TO vaartiva_app WITH CHECK (
  actor_type = 'REGISTERED' AND actor_user_id = public.vaartiva_registered_user_id());
CREATE POLICY security_events_auth_failure ON security_events FOR INSERT TO vaartiva_auth WITH CHECK (
  event_type = 'auth.login.failed' AND actor_type = 'ANONYMOUS'
  AND actor_user_id IS NULL AND outcome = 'FAILURE'
  AND target_type IS NULL AND target_id IS NULL);

-- Authentication mutations use a different restricted role. Triggers keep
-- their evidence atomic without granting that role arbitrary audit writes.
CREATE FUNCTION record_authentication_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_user_id uuid; v_type text;
BEGIN
  IF TG_TABLE_NAME = 'users' AND TG_OP = 'INSERT' THEN
    v_user_id := NEW.id;
    v_type := 'auth.registration.succeeded';
  ELSIF TG_TABLE_NAME = 'auth_sessions' AND TG_OP = 'INSERT' THEN
    v_user_id := NEW.user_id;
    v_type := 'auth.login.succeeded';
  ELSIF TG_TABLE_NAME = 'auth_sessions' AND TG_OP = 'DELETE' THEN
    v_user_id := OLD.user_id;
    v_type := 'auth.session.revoked';
  ELSIF TG_TABLE_NAME = 'auth_accounts' AND TG_OP = 'UPDATE'
    AND OLD.password IS DISTINCT FROM NEW.password
    AND OLD.password IS NOT NULL AND NEW.password IS NOT NULL THEN
    v_user_id := NEW.user_id;
    v_type := 'auth.password.reset.completed';
  ELSE
    RETURN COALESCE(NEW, OLD);
  END IF;
  INSERT INTO security_events (event_type,actor_type,actor_user_id,target_type,target_id,outcome,request_id)
    VALUES (v_type,'REGISTERED',v_user_id,'ACCOUNT',v_user_id,'SUCCESS',gen_random_uuid());
  RETURN COALESCE(NEW, OLD);
END;
$$;
REVOKE ALL ON FUNCTION record_authentication_change() FROM PUBLIC;
CREATE TRIGGER users_registration_audit AFTER INSERT ON users
  FOR EACH ROW EXECUTE FUNCTION record_authentication_change();
CREATE TRIGGER auth_sessions_create_audit AFTER INSERT ON auth_sessions
  FOR EACH ROW EXECUTE FUNCTION record_authentication_change();
CREATE TRIGGER auth_sessions_revoke_audit AFTER DELETE ON auth_sessions
  FOR EACH ROW EXECUTE FUNCTION record_authentication_change();
CREATE TRIGGER auth_accounts_password_audit AFTER UPDATE OF password ON auth_accounts
  FOR EACH ROW EXECUTE FUNCTION record_authentication_change();

COMMIT;

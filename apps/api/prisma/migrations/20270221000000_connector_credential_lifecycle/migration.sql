BEGIN;
ALTER TABLE integration_connections
 ADD COLUMN credential_version integer NOT NULL DEFAULT 1 CHECK(credential_version>0),
 ADD COLUMN expires_at timestamptz(6),ADD COLUMN refresh_lease uuid,ADD COLUMN refresh_until timestamptz(6),
 ADD COLUMN provider_revocation text NOT NULL DEFAULT 'NOT_REQUESTED' CHECK(provider_revocation IN ('NOT_REQUESTED','CONFIRMED','FAILED'));
ALTER TABLE integration_authorization_attempts
 ADD COLUMN connector_id text NOT NULL DEFAULT 'synthetic-notes',
 ADD COLUMN connector_version text NOT NULL DEFAULT '1.0.0',
 ADD COLUMN redirect_uri text NOT NULL DEFAULT 'https://synthetic.invalid/vaartiva/callback',
 ADD COLUMN code_hash text;
GRANT UPDATE(credential_version,expires_at,refresh_lease,refresh_until,provider_revocation) ON integration_connections TO vaartiva_app;
GRANT UPDATE(code_hash) ON integration_authorization_attempts TO vaartiva_app;
CREATE OR REPLACE FUNCTION vaartiva_connector_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF TG_TABLE_NAME='connector_action_proposals' THEN
  IF (to_jsonb(NEW)-ARRAY['status','decided_at']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['status','decided_at'])
   OR OLD.status <> 'PENDING' OR NEW.status='PENDING' OR NEW.decided_at IS NULL THEN
   RAISE EXCEPTION 'immutable proposal' USING ERRCODE='23514';
  END IF;
 ELSE
  IF (to_jsonb(NEW)-ARRAY['status','authorization_revision','credential','credential_version','expires_at','refresh_lease','refresh_until','provider_revocation']) IS DISTINCT FROM
     (to_jsonb(OLD)-ARRAY['status','authorization_revision','credential','credential_version','expires_at','refresh_lease','refresh_until','provider_revocation'])
   OR NEW.authorization_revision<OLD.authorization_revision OR NEW.authorization_revision>OLD.authorization_revision+1
   OR NEW.credential_version<OLD.credential_version OR NEW.credential_version>OLD.credential_version+1
   OR (OLD.status='REVOKED' AND (NEW.status<>'REVOKED' OR NEW.credential IS NOT NULL))
   OR (OLD.status IS DISTINCT FROM NEW.status AND NEW.authorization_revision<>OLD.authorization_revision+1)
   OR (OLD.credential IS DISTINCT FROM NEW.credential AND NEW.status <> 'REVOKED' AND NEW.credential_version<>OLD.credential_version+1)
   OR (OLD.scopes IS DISTINCT FROM NEW.scopes) THEN
   RAISE EXCEPTION 'invalid connection transition' USING ERRCODE='23514';
  END IF;
 END IF;
 RETURN NEW;
END $$;
-- Expired/consumed attempts have no further purpose; erase both verifier and code.
CREATE FUNCTION vaartiva_connector_attempt_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF (to_jsonb(NEW)-ARRAY['code_hash','consumed_at','sealed']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['code_hash','consumed_at','sealed'])
 OR OLD.consumed_at IS NOT NULL OR (OLD.code_hash IS NOT NULL AND NEW.code_hash IS DISTINCT FROM OLD.code_hash AND NEW.consumed_at IS NULL) THEN
 RAISE EXCEPTION 'invalid authorization transition' USING ERRCODE='23514';END IF;
 IF NEW.consumed_at IS NOT NULL THEN NEW.sealed='{}'::jsonb;NEW.code_hash=NULL;END IF;
 RETURN NEW;
END $$;
GRANT UPDATE(sealed) ON integration_authorization_attempts TO vaartiva_app;
CREATE TRIGGER connector_attempt_guard BEFORE UPDATE ON integration_authorization_attempts FOR EACH ROW EXECUTE FUNCTION vaartiva_connector_attempt_guard();
CREATE FUNCTION vaartiva_connector_cleanup_attempts() RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE n integer;
BEGIN
 DELETE FROM integration_authorization_attempts WHERE id IN
 (SELECT id FROM integration_authorization_attempts WHERE consumed_at IS NOT NULL OR expires_at<=clock_timestamp() LIMIT 1000);
 GET DIAGNOSTICS n=ROW_COUNT; RETURN n;
END $$;
REVOKE ALL ON FUNCTION vaartiva_connector_cleanup_attempts() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_connector_cleanup_attempts() TO vaartiva_privacy;
-- Account exports include connection metadata only; never credentials or derived action bodies.
CREATE FUNCTION vaartiva_connector_export(rid uuid,lease uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE uid uuid;
BEGIN
 SELECT r.user_id INTO uid FROM data_export_requests r JOIN users u ON u.id=r.user_id
 WHERE r.id=rid AND r.status='PROCESSING' AND r.lease_token=lease AND r.lease_until>clock_timestamp() AND u.lifecycle_state='ACTIVE';
 IF uid IS NULL THEN RAISE EXCEPTION 'export lease unavailable' USING ERRCODE='55000';END IF;
 RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',c.id,'workspaceId',c.workspace_id,'connectorId',c.connector_id,
 'status',c.status,'providerAccount',c.provider_account,'scopes',c.scopes,'createdAt',c.created_at)),'[]'::jsonb)
 FROM integration_connections c WHERE c.owner_id=uid AND EXISTS(SELECT 1 FROM workspace_members m JOIN workspaces w ON w.id=m.workspace_id
 WHERE m.workspace_id=c.workspace_id AND m.user_id=uid AND m.removed_at IS NULL AND w.closed_at IS NULL));
END $$;
REVOKE ALL ON FUNCTION vaartiva_connector_export(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_connector_export(uuid,uuid) TO vaartiva_privacy;
COMMIT;

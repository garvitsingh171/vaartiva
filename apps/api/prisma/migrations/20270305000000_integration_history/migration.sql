BEGIN;
ALTER TABLE connector_action_proposals ADD COLUMN created_at timestamptz(6);
-- This migration-only backfill preserves the proposal guard for ordinary runtime writes.
ALTER TABLE connector_action_proposals DISABLE TRIGGER connector_proposal_guard;
UPDATE connector_action_proposals SET created_at=(envelope->>'createdAt')::timestamptz;
ALTER TABLE connector_action_proposals ENABLE TRIGGER connector_proposal_guard;
ALTER TABLE connector_action_proposals ALTER COLUMN created_at SET NOT NULL;
ALTER TABLE connector_action_proposals ALTER COLUMN created_at SET DEFAULT CURRENT_TIMESTAMP;
CREATE INDEX connector_proposal_history_idx ON connector_action_proposals(workspace_id,owner_id,created_at DESC,id DESC);
CREATE FUNCTION vaartiva_proposal_created_at() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN NEW.created_at:=(NEW.envelope->>'createdAt')::timestamptz;RETURN NEW;END $$;
CREATE TRIGGER connector_proposal_created_at BEFORE INSERT ON connector_action_proposals FOR EACH ROW EXECUTE FUNCTION vaartiva_proposal_created_at();
CREATE FUNCTION vaartiva_sync_scope_identity() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF (NEW.id,NEW.workspace_id,NEW.owner_id,NEW.connection_id,NEW.connector_id,NEW.connector_version,NEW.resource_type,NEW.resource_id,NEW.authorization_revision,NEW.configuration) IS DISTINCT FROM (OLD.id,OLD.workspace_id,OLD.owner_id,OLD.connection_id,OLD.connector_id,OLD.connector_version,OLD.resource_type,OLD.resource_id,OLD.authorization_revision,OLD.configuration) THEN RAISE EXCEPTION 'SYNC_IDENTITY_IMMUTABLE';END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER sync_scope_identity BEFORE UPDATE ON connector_sync_scopes FOR EACH ROW EXECUTE FUNCTION vaartiva_sync_scope_identity();
REVOKE ALL ON FUNCTION vaartiva_proposal_created_at(),vaartiva_sync_scope_identity() FROM PUBLIC;
COMMIT;

BEGIN;
CREATE FUNCTION vaartiva_action_revoked() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF TG_TABLE_NAME='integration_connections' THEN
  IF NEW.status='CONNECTED' AND NEW.authorization_revision=OLD.authorization_revision THEN RETURN NEW;END IF;
  UPDATE connector_action_executions e SET status=CASE WHEN e.dispatched_at IS NULL THEN 'CANCELLED' ELSE 'RECONCILIATION_REQUIRED' END,
   generation=e.generation+1,lease_token=NULL,lease_until=NULL,error_code='AUTHORIZATION_CHANGED',updated_at=clock_timestamp()
  FROM connector_action_proposals p WHERE p.id=e.proposal_id AND p.connection_id=NEW.id AND e.status NOT IN ('SUCCEEDED','FAILED','CANCELLED');
 ELSIF TG_TABLE_NAME='connector_action_proposals' THEN
  IF TG_OP='UPDATE' AND NEW.status='APPROVED' THEN RETURN NEW;END IF;
  UPDATE connector_action_executions e SET status=CASE WHEN e.dispatched_at IS NULL THEN 'CANCELLED' ELSE 'RECONCILIATION_REQUIRED' END,
   generation=e.generation+1,lease_token=NULL,lease_until=NULL,error_code='PROPOSAL_REMOVED',updated_at=clock_timestamp()
  WHERE e.proposal_id=OLD.id AND e.status NOT IN ('SUCCEEDED','FAILED','CANCELLED');
 END IF;RETURN COALESCE(NEW,OLD);
END $$;
REVOKE ALL ON FUNCTION vaartiva_action_revoked() FROM PUBLIC;
CREATE TRIGGER action_connection_revoked AFTER UPDATE OF status,authorization_revision ON integration_connections FOR EACH ROW EXECUTE FUNCTION vaartiva_action_revoked();
CREATE TRIGGER action_proposal_deleted BEFORE DELETE ON connector_action_proposals FOR EACH ROW EXECUTE FUNCTION vaartiva_action_revoked();
CREATE TRIGGER action_proposal_invalidated AFTER UPDATE OF status ON connector_action_proposals FOR EACH ROW EXECUTE FUNCTION vaartiva_action_revoked();
COMMIT;

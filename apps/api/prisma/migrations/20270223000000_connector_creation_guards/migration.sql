BEGIN;
CREATE FUNCTION vaartiva_connector_creation_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF TG_TABLE_NAME='connector_action_proposals' THEN
  IF NEW.status<>'PENDING' OR NEW.decided_at IS NOT NULL THEN RAISE EXCEPTION 'proposals require a later decision' USING ERRCODE='23514';END IF;
  IF NEW.expires_at<=clock_timestamp() OR NEW.expires_at>clock_timestamp()+interval '11 minutes' THEN
    RAISE EXCEPTION 'invalid proposal deadline' USING ERRCODE='23514';END IF;
 ELSE
  IF TG_OP='UPDATE' AND OLD.status='REAUTHORIZATION_REQUIRED' AND NEW.status NOT IN ('REAUTHORIZATION_REQUIRED','REVOKED') THEN
    RAISE EXCEPTION 'reconnect with a new authorization' USING ERRCODE='23514';END IF;
  IF TG_OP='INSERT' AND (NEW.status<>'CONNECTED' OR NEW.credential IS NULL OR NEW.authorization_revision<>1 OR NEW.credential_version<>1) THEN
    RAISE EXCEPTION 'connection requires sealed authorization' USING ERRCODE='23514';END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER connector_proposal_creation BEFORE INSERT ON connector_action_proposals FOR EACH ROW EXECUTE FUNCTION vaartiva_connector_creation_guard();
CREATE TRIGGER connector_connection_creation BEFORE INSERT OR UPDATE ON integration_connections FOR EACH ROW EXECUTE FUNCTION vaartiva_connector_creation_guard();
COMMIT;

BEGIN;
CREATE FUNCTION vaartiva_drive_connection_revoked() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.status='CONNECTED' AND NEW.authorization_revision=OLD.authorization_revision THEN RETURN NEW;END IF;
 UPDATE knowledge_ingestion_runs r SET status='CANCELLED',failure_code='CONNECTION_CHANGED',lease_token=NULL,lease_until=NULL
 FROM knowledge_document_versions v JOIN connector_document_imports i ON i.document_id=v.document_id
 WHERE r.version_id=v.id AND i.connection_id=NEW.id AND r.status IN ('QUEUED','PROCESSING','RETRY_SCHEDULED');
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION vaartiva_drive_connection_revoked() FROM PUBLIC;
CREATE TRIGGER drive_import_connection_revoked AFTER UPDATE OF status,authorization_revision ON integration_connections FOR EACH ROW EXECUTE FUNCTION vaartiva_drive_connection_revoked();
COMMIT;

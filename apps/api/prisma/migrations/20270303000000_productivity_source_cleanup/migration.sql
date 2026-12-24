BEGIN;
CREATE FUNCTION vaartiva_drive_scope_deleted() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 DELETE FROM connector_action_proposals WHERE execution_id IS NULL AND envelope->'source'->>'kind'='drive' AND envelope->'source'->>'scopeId'=OLD.id::text;
 RETURN OLD;
END $$;
REVOKE ALL ON FUNCTION vaartiva_drive_scope_deleted() FROM PUBLIC;
CREATE TRIGGER productivity_drive_scope_deleted BEFORE DELETE ON knowledge_scopes FOR EACH ROW EXECUTE FUNCTION vaartiva_drive_scope_deleted();
COMMIT;

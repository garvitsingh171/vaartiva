BEGIN;
-- Only new API-decoded checkpoints receive an exact plain-text search projection.
-- Historical binary Yjs snapshots remain resolvable; SQL must not guess their text.
ALTER TABLE document_versions ADD COLUMN search_text text CHECK(search_text IS NULL OR char_length(search_text)<=100000);
CREATE FUNCTION vaartiva_notes_search_immutable() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN IF NEW.search_text IS DISTINCT FROM OLD.search_text THEN RAISE EXCEPTION 'Notes search projection is immutable' USING ERRCODE='23514'; END IF; RETURN NEW; END $$;
CREATE TRIGGER notes_search_immutable BEFORE UPDATE ON document_versions FOR EACH ROW EXECUTE FUNCTION vaartiva_notes_search_immutable();
REVOKE ALL ON FUNCTION vaartiva_notes_search_immutable() FROM PUBLIC;
CREATE INDEX notes_version_search_idx ON document_versions USING gin(to_tsvector('simple',COALESCE(search_text,'')));
COMMIT;

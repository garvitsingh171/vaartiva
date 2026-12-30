BEGIN;
-- Null retains the original visibility-based label on existing scopes.
ALTER TABLE knowledge_scopes ADD COLUMN name varchar(100)
 CHECK (name IS NULL OR (length(trim(name))>0 AND name !~ '[[:cntrl:]]'));
CREATE INDEX knowledge_upload_recovery_idx ON knowledge_document_versions(uploader_user_id,request_id);
COMMIT;

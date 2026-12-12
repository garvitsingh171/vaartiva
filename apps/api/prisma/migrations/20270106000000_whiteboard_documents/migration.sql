BEGIN;
ALTER TABLE collaborative_documents DROP CONSTRAINT collaborative_documents_type_ck;
ALTER TABLE collaborative_documents ADD CONSTRAINT collaborative_documents_type_ck CHECK(document_type IN ('MEETING_NOTES','WHITEBOARD'));
-- Canonical uniqueness already includes document_type for both meeting and occurrence scope.
COMMIT;

BEGIN;
-- simple preserves multilingual lexemes and identifiers without English stemming.
CREATE INDEX knowledge_chunks_lexical_idx ON knowledge_chunks USING gin(to_tsvector('simple',text));
CREATE INDEX knowledge_documents_title_lexical_idx ON knowledge_documents USING gin(to_tsvector('simple',title));
CREATE INDEX knowledge_documents_exact_title_idx ON knowledge_documents(lower(title)) WHERE deleted_at IS NULL;
COMMIT;

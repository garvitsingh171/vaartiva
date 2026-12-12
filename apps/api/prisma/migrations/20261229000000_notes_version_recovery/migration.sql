BEGIN;
ALTER TABLE collaborative_documents ADD COLUMN generation integer NOT NULL DEFAULT 1
  CONSTRAINT collaborative_documents_generation_ck CHECK (generation > 0);
CREATE TABLE document_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL,
  number integer NOT NULL CHECK (number > 0),
  generation integer NOT NULL CHECK (generation > 0),
  revision bigint NOT NULL CHECK (revision >= 0),
  reason varchar(24) NOT NULL CHECK (reason IN ('AUTOMATIC','MANUAL','PRE_RESTORE','MEETING_END')),
  label varchar(120),
  creator_id uuid,
  snapshot bytea NOT NULL CHECK (octet_length(snapshot) <= 5242880),
  digest varchar(64) NOT NULL CHECK (digest ~ '^[a-f0-9]{64}$'),
  created_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT document_versions_document_fk FOREIGN KEY(document_id)
    REFERENCES collaborative_documents(id) ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT document_versions_number_uq UNIQUE(document_id, number)
);
CREATE INDEX document_versions_list_idx ON document_versions(document_id,created_at DESC);
ALTER TABLE document_versions ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON document_versions TO vaartiva_app;
CREATE POLICY document_versions_read ON document_versions FOR SELECT TO vaartiva_app USING (
  EXISTS (SELECT 1 FROM collaborative_documents d WHERE d.id=document_id
    AND public.vaartiva_meeting_role(d.meeting_id) IN ('HOST','CO_HOST','PARTICIPANT')));
CREATE POLICY document_versions_create ON document_versions FOR INSERT TO vaartiva_app WITH CHECK (
  EXISTS (SELECT 1 FROM collaborative_documents d WHERE d.id=document_id
    AND public.vaartiva_can_edit_collaborative_document(d.meeting_id)));
-- Ordinary application roles cannot update or delete historical bytes. Purging must use the
-- existing approved privacy maintenance boundary; no unapproved expiry period is installed.
CREATE TABLE document_recoveries (
  id uuid PRIMARY KEY,
  document_id uuid NOT NULL,
  version_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  expected_generation integer NOT NULL CHECK (expected_generation > 0),
  generation integer NOT NULL CHECK (generation = expected_generation + 1),
  created_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT document_recoveries_document_fk FOREIGN KEY(document_id)
    REFERENCES collaborative_documents(id) ON DELETE RESTRICT ON UPDATE NO ACTION
);
CREATE INDEX document_recoveries_document_idx ON document_recoveries(document_id);
ALTER TABLE document_recoveries ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON document_recoveries TO vaartiva_app;
CREATE POLICY document_recoveries_read ON document_recoveries FOR SELECT TO vaartiva_app USING (
  EXISTS (SELECT 1 FROM collaborative_documents d WHERE d.id=document_id
    AND public.vaartiva_meeting_role(d.meeting_id) IN ('HOST','CO_HOST')));
CREATE POLICY document_recoveries_create ON document_recoveries FOR INSERT TO vaartiva_app WITH CHECK (
  EXISTS (SELECT 1 FROM collaborative_documents d WHERE d.id=document_id
    AND public.vaartiva_can_manage_agenda(d.meeting_id)));
COMMIT;

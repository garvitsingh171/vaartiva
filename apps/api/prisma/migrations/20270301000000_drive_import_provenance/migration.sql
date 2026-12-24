BEGIN;
CREATE TABLE connector_document_imports(
 id uuid PRIMARY KEY,workspace_id uuid NOT NULL,owner_id uuid NOT NULL,connection_id uuid NOT NULL,
 scope_id uuid NOT NULL REFERENCES knowledge_scopes(id),external_id text NOT NULL,source_revision text NOT NULL,authorization_revision integer NOT NULL,
 document_id uuid NOT NULL UNIQUE REFERENCES knowledge_documents(id) ON DELETE CASCADE,display_name text NOT NULL,mime_type text NOT NULL,created_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 FOREIGN KEY(workspace_id,owner_id,connection_id) REFERENCES integration_connections(workspace_id,owner_id,id) ON DELETE CASCADE,
 CONSTRAINT connector_import_identity UNIQUE(connection_id,external_id,source_revision,scope_id));
ALTER TABLE connector_document_imports ENABLE ROW LEVEL SECURITY;
CREATE POLICY connector_import_owner ON connector_document_imports TO vaartiva_app USING(owner_id=vaartiva_registered_user_id() AND workspace_id=vaartiva_workspace_scope() AND vaartiva_active_membership(workspace_id) IS NOT NULL)
 WITH CHECK(owner_id=vaartiva_registered_user_id() AND workspace_id=vaartiva_workspace_scope() AND EXISTS(SELECT 1 FROM knowledge_documents d JOIN knowledge_scopes k ON k.id=d.scope_id WHERE d.id=connector_document_imports.document_id AND k.id=connector_document_imports.scope_id AND k.workspace_id=connector_document_imports.workspace_id AND k.visibility='PRIVATE' AND vaartiva_knowledge_access(k.id,'write')));
GRANT SELECT,INSERT ON connector_document_imports TO vaartiva_app;
CREATE FUNCTION vaartiva_import_document_current(did uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT NOT EXISTS(SELECT 1 FROM connector_document_imports i WHERE i.document_id=did) OR EXISTS(SELECT 1 FROM connector_document_imports i JOIN integration_connections c ON c.id=i.connection_id WHERE i.document_id=did AND i.owner_id=vaartiva_registered_user_id() AND c.status='CONNECTED' AND c.authorization_revision=i.authorization_revision)
$$;
REVOKE ALL ON FUNCTION vaartiva_import_document_current(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_import_document_current(uuid) TO vaartiva_app;
CREATE OR REPLACE FUNCTION vaartiva_knowledge_document_access(d uuid,operation text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.knowledge_documents x WHERE x.id=d AND x.deleted_at IS NULL AND public.vaartiva_knowledge_access(x.scope_id,operation)
 AND NOT EXISTS(SELECT 1 FROM public.knowledge_publications p WHERE p.derivative_document_id=x.id AND (p.status<>'PUBLISHED' OR operation='write')))
 AND public.vaartiva_import_document_current(d) AND public.vaartiva_transcript_document_eligible(d)
 AND (operation<>'write' OR NOT EXISTS(SELECT 1 FROM public.transcript_segments WHERE document_id=d))
$$;

DROP POLICY knowledge_document_read ON knowledge_documents;
CREATE POLICY knowledge_document_read ON knowledge_documents FOR SELECT TO vaartiva_app USING(deleted_at IS NULL AND public.vaartiva_knowledge_access(scope_id,'read') AND public.vaartiva_publication_document_visible(id,'read') AND public.vaartiva_transcript_document_eligible(id) AND public.vaartiva_import_document_current(id));
CREATE FUNCTION vaartiva_import_job_permitted(jid uuid,lease uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM knowledge_ingestion_runs r JOIN knowledge_document_versions v ON v.id=r.version_id WHERE r.id=jid AND r.lease_token=lease AND NOT EXISTS(SELECT 1 FROM connector_document_imports i JOIN integration_connections c ON c.id=i.connection_id WHERE i.document_id=v.document_id AND (c.status<>'CONNECTED' OR c.authorization_revision<>i.authorization_revision)))
$$;
REVOKE ALL ON FUNCTION vaartiva_import_job_permitted(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_import_job_permitted(uuid,uuid) TO vaartiva_privacy;
COMMIT;

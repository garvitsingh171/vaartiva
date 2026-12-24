BEGIN;
ALTER TABLE connector_document_imports ADD COLUMN provider_id text,ADD COLUMN external_meeting_id text,ADD COLUMN external_occurrence_id text,ADD COLUMN artifact_kind text,ADD COLUMN policy_reference text;
ALTER TABLE connector_document_imports ADD CONSTRAINT external_import_provenance_ck CHECK(
 (provider_id IS NULL AND external_meeting_id IS NULL AND external_occurrence_id IS NULL AND artifact_kind IS NULL AND policy_reference IS NULL)
 OR (provider_id='google-meet' AND external_meeting_id IS NOT NULL AND external_occurrence_id IS NOT NULL AND artifact_kind='transcript' AND policy_reference IS NOT NULL));
ALTER TABLE connector_action_proposals DROP CONSTRAINT connector_proposal_envelope_scope_ck;
ALTER TABLE connector_action_proposals ADD CONSTRAINT connector_proposal_envelope_scope_ck CHECK(
 envelope->>'id'=id::text AND envelope->>'workspaceId'=workspace_id::text AND envelope->>'requesterId'=owner_id::text
 AND envelope->>'connectionId'=connection_id::text AND envelope->>'audience'='private' AND envelope->>'approval'='owner' AND envelope->>'schemaVersion'='1'
 AND ((execution_id IS NOT NULL AND envelope->>'executionId'=execution_id::text AND NOT envelope ? 'source') OR
 (execution_id IS NULL AND envelope->'executionId'='null'::jsonb AND envelope->>'agentId'='human' AND envelope->'source'->>'kind' IN ('notes','task','summary','drive','external-artifact') AND length(envelope->'source'->>'revision') BETWEEN 1 AND 100)));
CREATE OR REPLACE FUNCTION vaartiva_connector_proposal_current(pid uuid) RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE p connector_action_proposals;s jsonb;
BEGIN
 SELECT * INTO p FROM connector_action_proposals WHERE id=pid AND owner_id=vaartiva_registered_user_id() AND workspace_id=vaartiva_workspace_scope() AND vaartiva_active_membership(workspace_id) IS NOT NULL;
 IF p.id IS NULL THEN RETURN false;END IF;
 IF p.execution_id IS NOT NULL THEN RETURN vaartiva_connector_execution_current(p.execution_id);END IF;
 s:=p.envelope->'source';
 IF s->>'kind'='notes' THEN RETURN EXISTS(SELECT 1 FROM document_versions v JOIN collaborative_documents d ON d.id=v.document_id WHERE v.id=(s->>'id')::uuid AND d.workspace_id=p.workspace_id AND v.digest=s->>'revision' AND d.generation=v.generation AND vaartiva_meeting_role(d.meeting_id) IN ('HOST','CO_HOST'));
 ELSIF s->>'kind'='task' THEN RETURN EXISTS(SELECT 1 FROM workspace_tasks t WHERE t.id=(s->>'id')::uuid AND t.workspace_id=p.workspace_id AND t.archived_at IS NULL AND t.revision::text=s->>'revision' AND vaartiva_can_manage_task_scope(t.workspace_id,t.meeting_id));
 ELSIF s->>'kind'='summary' THEN RETURN vaartiva_connector_execution_current((s->>'id')::uuid);
 ELSIF s->>'kind' IN ('drive','external-artifact') THEN RETURN EXISTS(SELECT 1 FROM knowledge_scopes k JOIN workspace_members m ON m.id=k.owner_membership_id WHERE k.id=(s->>'scopeId')::uuid AND k.workspace_id=p.workspace_id AND k.visibility='PRIVATE' AND m.user_id=p.owner_id AND m.removed_at IS NULL AND vaartiva_knowledge_access(k.id,'write'));
 END IF;RETURN false;
END $$;
CREATE OR REPLACE FUNCTION vaartiva_drive_scope_deleted() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 DELETE FROM connector_action_proposals WHERE execution_id IS NULL AND envelope->'source'->>'kind' IN ('drive','external-artifact') AND envelope->'source'->>'scopeId'=OLD.id::text;
 RETURN OLD;
END $$;
CREATE FUNCTION vaartiva_import_proposals_deleted() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 DELETE FROM connector_action_proposals WHERE execution_id IS NULL AND connection_id=OLD.connection_id AND envelope->'source'->>'kind' IN ('drive','external-artifact') AND envelope->'source'->>'id'=OLD.external_id AND envelope->'source'->>'scopeId'=OLD.scope_id::text;
 RETURN OLD;
END $$;
REVOKE ALL ON FUNCTION vaartiva_import_proposals_deleted() FROM PUBLIC;
CREATE TRIGGER import_proposal_cleanup BEFORE DELETE ON connector_document_imports FOR EACH ROW EXECUTE FUNCTION vaartiva_import_proposals_deleted();
CREATE FUNCTION vaartiva_import_document_deleted() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL THEN
 DELETE FROM connector_action_proposals p USING connector_document_imports i WHERE i.document_id=NEW.id AND p.execution_id IS NULL AND p.connection_id=i.connection_id AND p.envelope->'source'->>'id'=i.external_id AND p.envelope->'source'->>'scopeId'=i.scope_id::text;
 END IF;RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION vaartiva_import_document_deleted() FROM PUBLIC;
CREATE TRIGGER import_document_deletion AFTER UPDATE OF deleted_at ON knowledge_documents FOR EACH ROW EXECUTE FUNCTION vaartiva_import_document_deleted();
COMMIT;

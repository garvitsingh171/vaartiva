BEGIN;
ALTER TABLE connector_action_proposals ALTER COLUMN execution_id DROP NOT NULL;
ALTER TABLE connector_action_proposals DROP CONSTRAINT connector_proposal_envelope_scope_ck;
ALTER TABLE connector_action_proposals ADD CONSTRAINT connector_proposal_envelope_scope_ck CHECK(
 envelope->>'id'=id::text AND envelope->>'workspaceId'=workspace_id::text AND envelope->>'requesterId'=owner_id::text
 AND envelope->>'connectionId'=connection_id::text AND envelope->>'audience'='private' AND envelope->>'approval'='owner' AND envelope->>'schemaVersion'='1'
 AND ((execution_id IS NOT NULL AND envelope->>'executionId'=execution_id::text AND NOT envelope ? 'source') OR
 (execution_id IS NULL AND envelope->'executionId'='null'::jsonb AND envelope->>'agentId'='human' AND envelope->'source'->>'kind' IN ('notes','task','summary','drive') AND length(envelope->'source'->>'revision') BETWEEN 1 AND 100)));
CREATE FUNCTION vaartiva_connector_proposal_current(pid uuid) RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE p connector_action_proposals;s jsonb;
BEGIN
 SELECT * INTO p FROM connector_action_proposals WHERE id=pid AND owner_id=vaartiva_registered_user_id() AND workspace_id=vaartiva_workspace_scope() AND vaartiva_active_membership(workspace_id) IS NOT NULL;
 IF p.id IS NULL THEN RETURN false;END IF;
 IF p.execution_id IS NOT NULL THEN RETURN vaartiva_connector_execution_current(p.execution_id);END IF;
 s:=p.envelope->'source';
 IF s->>'kind'='notes' THEN RETURN EXISTS(SELECT 1 FROM document_versions v JOIN collaborative_documents d ON d.id=v.document_id WHERE v.id=(s->>'id')::uuid AND d.workspace_id=p.workspace_id AND v.digest=s->>'revision' AND d.generation=v.generation AND vaartiva_meeting_role(d.meeting_id) IN ('HOST','CO_HOST'));
 ELSIF s->>'kind'='task' THEN RETURN EXISTS(SELECT 1 FROM workspace_tasks t WHERE t.id=(s->>'id')::uuid AND t.workspace_id=p.workspace_id AND t.archived_at IS NULL AND t.revision::text=s->>'revision' AND vaartiva_can_manage_task_scope(t.workspace_id,t.meeting_id));
 ELSIF s->>'kind'='summary' THEN RETURN vaartiva_connector_execution_current((s->>'id')::uuid);
 ELSIF s->>'kind'='drive' THEN RETURN EXISTS(SELECT 1 FROM knowledge_scopes k JOIN workspace_members m ON m.id=k.owner_membership_id WHERE k.id=(s->>'scopeId')::uuid AND k.workspace_id=p.workspace_id AND k.visibility='PRIVATE' AND m.user_id=p.owner_id AND m.removed_at IS NULL AND vaartiva_knowledge_access(k.id,'write'));
 END IF;RETURN false;
END $$;
REVOKE ALL ON FUNCTION vaartiva_connector_proposal_current(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_connector_proposal_current(uuid) TO vaartiva_app;
CREATE FUNCTION vaartiva_productivity_source_deleted() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 DELETE FROM connector_action_proposals WHERE execution_id IS NULL AND envelope->'source'->>'kind'=CASE TG_TABLE_NAME WHEN 'document_versions' THEN 'notes' WHEN 'workspace_tasks' THEN 'task' ELSE 'summary' END AND envelope->'source'->>'id'=OLD.id::text;
 RETURN OLD;
END $$;
REVOKE ALL ON FUNCTION vaartiva_productivity_source_deleted() FROM PUBLIC;
CREATE TRIGGER productivity_notes_deleted BEFORE DELETE ON document_versions FOR EACH ROW EXECUTE FUNCTION vaartiva_productivity_source_deleted();
CREATE TRIGGER productivity_task_deleted BEFORE DELETE ON workspace_tasks FOR EACH ROW EXECUTE FUNCTION vaartiva_productivity_source_deleted();
CREATE TRIGGER productivity_summary_deleted BEFORE DELETE ON agent_executions FOR EACH ROW EXECUTE FUNCTION vaartiva_productivity_source_deleted();
COMMIT;

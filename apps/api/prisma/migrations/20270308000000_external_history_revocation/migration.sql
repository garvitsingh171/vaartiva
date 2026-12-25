BEGIN;
CREATE OR REPLACE FUNCTION vaartiva_connector_proposal_current(pid uuid) RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE p connector_action_proposals;s jsonb;
BEGIN
 SELECT * INTO p FROM connector_action_proposals WHERE id=pid AND owner_id=vaartiva_registered_user_id() AND workspace_id=vaartiva_workspace_scope() AND vaartiva_active_membership(workspace_id) IS NOT NULL;
 IF p.id IS NULL THEN RETURN false;END IF;
 IF p.execution_id IS NOT NULL THEN RETURN vaartiva_connector_execution_current(p.execution_id);END IF;
 s:=p.envelope->'source';
 IF s->>'kind'='external-artifact' AND NOT EXISTS(SELECT 1 FROM integration_connections c WHERE c.id=p.connection_id AND c.status='CONNECTED' AND c.authorization_revision=(p.envelope->>'authorizationRevision')::integer) THEN RETURN false;END IF;
 IF s->>'kind'='notes' THEN RETURN EXISTS(SELECT 1 FROM document_versions v JOIN collaborative_documents d ON d.id=v.document_id WHERE v.id=(s->>'id')::uuid AND d.workspace_id=p.workspace_id AND v.digest=s->>'revision' AND d.generation=v.generation AND vaartiva_meeting_role(d.meeting_id) IN ('HOST','CO_HOST'));
 ELSIF s->>'kind'='task' THEN RETURN EXISTS(SELECT 1 FROM workspace_tasks t WHERE t.id=(s->>'id')::uuid AND t.workspace_id=p.workspace_id AND t.archived_at IS NULL AND t.revision::text=s->>'revision' AND vaartiva_can_manage_task_scope(t.workspace_id,t.meeting_id));
 ELSIF s->>'kind'='summary' THEN RETURN vaartiva_connector_execution_current((s->>'id')::uuid);
 ELSIF s->>'kind' IN ('drive','external-artifact') THEN RETURN EXISTS(SELECT 1 FROM knowledge_scopes k JOIN workspace_members m ON m.id=k.owner_membership_id WHERE k.id=(s->>'scopeId')::uuid AND k.workspace_id=p.workspace_id AND k.visibility='PRIVATE' AND m.user_id=p.owner_id AND m.removed_at IS NULL AND vaartiva_knowledge_access(k.id,'write'));
 END IF;RETURN false;
END $$;
COMMIT;

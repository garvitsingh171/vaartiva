BEGIN;
CREATE UNIQUE INDEX agent_executions_connector_scope_uq ON agent_executions(workspace_id,requester_id,id);
ALTER TABLE connector_action_proposals ADD COLUMN execution_id uuid;
-- Existing rows in an upgrade must point to the exact retained execution, or are erased as inaccessible derivatives.
DELETE FROM connector_action_proposals p WHERE NOT EXISTS(SELECT 1 FROM agent_executions e WHERE e.id=(p.envelope->>'executionId')::uuid AND e.workspace_id=p.workspace_id AND e.requester_id=p.owner_id);
ALTER TABLE connector_action_proposals DISABLE TRIGGER connector_proposal_guard;
UPDATE connector_action_proposals SET execution_id=(envelope->>'executionId')::uuid;
ALTER TABLE connector_action_proposals ENABLE TRIGGER connector_proposal_guard;
ALTER TABLE connector_action_proposals ALTER COLUMN execution_id SET NOT NULL;
ALTER TABLE connector_action_proposals ADD CONSTRAINT connector_proposals_execution_fk FOREIGN KEY(workspace_id,owner_id,execution_id)
 REFERENCES agent_executions(workspace_id,requester_id,id) ON DELETE CASCADE;
ALTER TABLE connector_action_proposals ADD CONSTRAINT connector_proposal_envelope_scope_ck CHECK(
 envelope->>'id'=id::text AND envelope->>'workspaceId'=workspace_id::text AND envelope->>'requesterId'=owner_id::text
 AND envelope->>'connectionId'=connection_id::text AND envelope->>'executionId'=execution_id::text
 AND envelope->>'audience'='private' AND envelope->>'approval'='owner' AND envelope->>'schemaVersion'='1');
COMMIT;

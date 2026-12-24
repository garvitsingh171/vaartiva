BEGIN;
ALTER TABLE integration_connections ADD COLUMN provider_metadata jsonb NOT NULL DEFAULT '{}'::jsonb;
CREATE TABLE connector_action_executions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),proposal_id uuid UNIQUE REFERENCES connector_action_proposals(id) ON DELETE SET NULL,
 operation_key text NOT NULL UNIQUE,digest text NOT NULL,workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
 owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,session_id uuid NOT NULL,
 status text NOT NULL DEFAULT 'QUEUED' CHECK(status IN ('QUEUED','RUNNING','SUCCEEDED','FAILED','CANCELLED','RETRY_SCHEDULED','RECONCILIATION_REQUIRED')),
 attempts integer NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 3),generation integer NOT NULL DEFAULT 0 CHECK(generation>=0),
 lease_token uuid,lease_until timestamptz(6),deadline timestamptz(6) NOT NULL,next_attempt_at timestamptz(6),
 dispatched_at timestamptz(6),completed_at timestamptz(6),error_code text,result jsonb,simulation boolean NOT NULL DEFAULT true,
 created_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,updated_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX action_execution_queue_idx ON connector_action_executions(status,next_attempt_at,created_at);
CREATE INDEX action_execution_owner_idx ON connector_action_executions(workspace_id,owner_id,created_at);
ALTER TABLE connector_action_executions ENABLE ROW LEVEL SECURITY;
CREATE POLICY action_execution_owner ON connector_action_executions TO vaartiva_app
 USING(owner_id=vaartiva_registered_user_id() AND workspace_id=vaartiva_workspace_scope() AND vaartiva_active_membership(workspace_id) IS NOT NULL)
 WITH CHECK(owner_id=vaartiva_registered_user_id() AND workspace_id=vaartiva_workspace_scope() AND vaartiva_active_membership(workspace_id) IS NOT NULL);
GRANT SELECT,INSERT ON connector_action_executions TO vaartiva_app;
GRANT UPDATE(status,attempts,generation,lease_token,lease_until,next_attempt_at,dispatched_at,completed_at,error_code,result,updated_at) ON connector_action_executions TO vaartiva_app;
CREATE FUNCTION vaartiva_action_execution_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.status<>'QUEUED' OR NEW.attempts<>0 OR NEW.generation<>0 OR NEW.result IS NOT NULL OR NEW.dispatched_at IS NOT NULL OR
   NOT EXISTS(SELECT 1 FROM connector_action_proposals p WHERE p.id=NEW.proposal_id AND p.workspace_id=NEW.workspace_id AND p.owner_id=NEW.owner_id
    AND p.status='APPROVED' AND p.digest=NEW.digest AND p.expires_at=NEW.deadline AND p.expires_at>clock_timestamp()) OR
   NOT EXISTS(SELECT 1 FROM access_audits a WHERE a.target_id=NEW.proposal_id AND a.actor_user_id=NEW.owner_id AND a.action='connector.proposal.approved') THEN
    RAISE EXCEPTION 'approved snapshot required' USING ERRCODE='23514';END IF;
 ELSE
  IF (to_jsonb(NEW)-ARRAY['proposal_id','status','attempts','generation','lease_token','lease_until','next_attempt_at','dispatched_at','completed_at','error_code','result','updated_at']) IS DISTINCT FROM
     (to_jsonb(OLD)-ARRAY['proposal_id','status','attempts','generation','lease_token','lease_until','next_attempt_at','dispatched_at','completed_at','error_code','result','updated_at']) OR
   (NEW.proposal_id IS DISTINCT FROM OLD.proposal_id AND NEW.proposal_id IS NOT NULL) OR
   NEW.attempts<OLD.attempts OR NEW.generation<OLD.generation OR
   (OLD.dispatched_at IS NOT NULL AND NEW.dispatched_at IS DISTINCT FROM OLD.dispatched_at) OR
   (OLD.status IN ('SUCCEEDED','FAILED','CANCELLED') AND (to_jsonb(NEW)-ARRAY['proposal_id','updated_at']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['proposal_id','updated_at'])) THEN
    RAISE EXCEPTION 'immutable execution identity or terminal result' USING ERRCODE='23514';END IF;
 END IF;RETURN NEW;
END $$;
CREATE TRIGGER action_execution_guard BEFORE INSERT OR UPDATE ON connector_action_executions FOR EACH ROW EXECUTE FUNCTION vaartiva_action_execution_guard();
CREATE FUNCTION vaartiva_action_next() RETURNS TABLE(id uuid,workspace_id uuid,owner_id uuid,session_id uuid)
 LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT e.id,e.workspace_id,e.owner_id,e.session_id FROM connector_action_executions e
 JOIN users u ON u.id=e.owner_id JOIN auth_sessions s ON s.id=e.session_id AND s.user_id=u.id
 WHERE u.lifecycle_state='ACTIVE' AND s.expires_at>clock_timestamp() AND e.deadline>clock_timestamp()
 AND ((e.status IN ('QUEUED','RETRY_SCHEDULED') AND (e.next_attempt_at IS NULL OR e.next_attempt_at<=clock_timestamp()))
 OR (e.status='RUNNING' AND e.lease_until<=clock_timestamp()))
 ORDER BY e.created_at LIMIT 1
$$;
REVOKE ALL ON FUNCTION vaartiva_action_next() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_action_next() TO vaartiva_privacy;
COMMIT;

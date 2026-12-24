BEGIN;
CREATE OR REPLACE FUNCTION vaartiva_action_execution_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.status<>'QUEUED' OR NEW.attempts<>0 OR NEW.generation<>0 OR NEW.result IS NOT NULL OR NEW.dispatched_at IS NOT NULL OR
   NOT EXISTS(SELECT 1 FROM connector_action_proposals p WHERE p.id=NEW.proposal_id AND p.workspace_id=NEW.workspace_id AND p.owner_id=NEW.owner_id
    AND p.status='APPROVED' AND p.digest=NEW.digest AND p.expires_at=NEW.deadline AND p.expires_at>clock_timestamp()) OR
   NOT EXISTS(SELECT 1 FROM access_audits a WHERE a.target_id=NEW.proposal_id AND a.actor_user_id=NEW.owner_id AND a.action='connector.proposal.approved') THEN
    RAISE EXCEPTION 'approved snapshot required' USING ERRCODE='23514';END IF;
 ELSE
  IF OLD.proposal_id IS NOT NULL AND NEW.proposal_id IS NULL THEN NEW.result:=NULL;END IF;
  IF (to_jsonb(NEW)-ARRAY['proposal_id','status','attempts','generation','lease_token','lease_until','next_attempt_at','dispatched_at','completed_at','error_code','result','updated_at']) IS DISTINCT FROM
     (to_jsonb(OLD)-ARRAY['proposal_id','status','attempts','generation','lease_token','lease_until','next_attempt_at','dispatched_at','completed_at','error_code','result','updated_at']) OR
   (NEW.proposal_id IS DISTINCT FROM OLD.proposal_id AND NEW.proposal_id IS NOT NULL) OR
   NEW.attempts<OLD.attempts OR NEW.generation<OLD.generation OR
   (OLD.dispatched_at IS NOT NULL AND NEW.dispatched_at IS DISTINCT FROM OLD.dispatched_at) OR
   (OLD.status IN ('SUCCEEDED','FAILED','CANCELLED') AND
    CASE WHEN OLD.proposal_id IS NOT NULL AND NEW.proposal_id IS NULL THEN
      (to_jsonb(NEW)-ARRAY['proposal_id','result','updated_at']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['proposal_id','result','updated_at'])
    ELSE (to_jsonb(NEW)-ARRAY['updated_at']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['updated_at']) END) THEN
    RAISE EXCEPTION 'immutable execution identity or terminal result' USING ERRCODE='23514';END IF;
 END IF;RETURN NEW;
END $$;
CREATE FUNCTION vaartiva_action_export(rid uuid,lease uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE uid uuid;
BEGIN
 SELECT r.user_id INTO uid FROM data_export_requests r JOIN users u ON u.id=r.user_id
 WHERE r.id=rid AND r.status='PROCESSING' AND r.lease_token=lease AND r.lease_until>clock_timestamp() AND u.lifecycle_state='ACTIVE';
 IF uid IS NULL THEN RAISE EXCEPTION 'export lease unavailable' USING ERRCODE='55000';END IF;
 RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',e.id,'workspaceId',e.workspace_id,'status',e.status,
  'attempts',e.attempts,'simulation',e.simulation,'createdAt',e.created_at,'completedAt',e.completed_at)),'[]'::jsonb)
 FROM connector_action_executions e WHERE e.owner_id=uid AND EXISTS(SELECT 1 FROM workspace_members m JOIN workspaces w ON w.id=m.workspace_id
 WHERE m.workspace_id=e.workspace_id AND m.user_id=uid AND m.removed_at IS NULL AND w.closed_at IS NULL));
END $$;
REVOKE ALL ON FUNCTION vaartiva_action_export(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_action_export(uuid,uuid) TO vaartiva_privacy;
COMMIT;

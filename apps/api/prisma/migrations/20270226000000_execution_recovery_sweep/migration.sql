BEGIN;
CREATE FUNCTION vaartiva_action_sweep() RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE r record;n integer:=0;
BEGIN
 FOR r IN WITH candidates AS (
 SELECT e.id FROM connector_action_executions e WHERE
 (e.status IN ('QUEUED','RETRY_SCHEDULED') AND (e.deadline<=clock_timestamp() OR NOT EXISTS(SELECT 1 FROM auth_sessions s JOIN users u ON u.id=s.user_id WHERE s.id=e.session_id AND s.user_id=e.owner_id AND s.expires_at>clock_timestamp() AND u.lifecycle_state='ACTIVE')))
 OR(e.status='RUNNING' AND e.lease_until<=clock_timestamp() AND(e.dispatched_at IS NOT NULL OR e.deadline<=clock_timestamp()))
 ORDER BY e.created_at LIMIT 1000 FOR UPDATE SKIP LOCKED)
 UPDATE connector_action_executions e SET status=CASE WHEN e.dispatched_at IS NULL THEN 'FAILED' ELSE 'RECONCILIATION_REQUIRED' END,
 generation=e.generation+1,lease_token=NULL,lease_until=NULL,error_code='EXPIRED_OR_UNCERTAIN',updated_at=clock_timestamp()
 FROM candidates c WHERE e.id=c.id RETURNING e.id,e.workspace_id,e.owner_id
 LOOP
  INSERT INTO access_audits(workspace_id,actor_user_id,action,target_type,target_id,request_id)
   VALUES(r.workspace_id,r.owner_id,'action.recovered','connector',r.id,gen_random_uuid());n:=n+1;
 END LOOP;RETURN n;
END $$;
REVOKE ALL ON FUNCTION vaartiva_action_sweep() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_action_sweep() TO vaartiva_privacy;
COMMIT;

BEGIN;
CREATE FUNCTION vaartiva_connector_webhook_denied() RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 INSERT INTO security_events(event_type,actor_type,outcome,reason_code,request_id) VALUES('authorization.denied','SYSTEM','DENIED','CONNECTOR_ACCESS_DENIED',gen_random_uuid())
$$;
REVOKE ALL ON FUNCTION vaartiva_connector_webhook_denied() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_connector_webhook_denied() TO vaartiva_app;
CREATE OR REPLACE FUNCTION vaartiva_connector_sync_next() RETURNS TABLE(id uuid,workspace_id uuid,owner_id uuid,session_id uuid,kind text)
 LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT q.id,q.workspace_id,q.owner_id,a.id,q.kind FROM (
  SELECT e.id,e.workspace_id,e.owner_id,e.received_at AS queued,'inbox'::text AS kind FROM connector_webhook_inbox e WHERE (e.status IN ('QUEUED','RETRY_SCHEDULED') AND coalesce(e.retry_at,clock_timestamp())<=clock_timestamp()) OR (e.status='RUNNING' AND e.lease_until<=clock_timestamp())
  UNION ALL SELECT s.id,s.workspace_id,s.owner_id,s.created_at,'sync' FROM connector_sync_scopes s WHERE (s.status IN ('QUEUED','RETRY_SCHEDULED') AND coalesce(s.retry_at,clock_timestamp())<=clock_timestamp()) OR (s.status='RUNNING' AND s.lease_until<=clock_timestamp())
 ) q JOIN LATERAL(SELECT x.id FROM auth_sessions x JOIN users u ON u.id=x.user_id WHERE x.user_id=q.owner_id AND x.expires_at>clock_timestamp() AND u.lifecycle_state='ACTIVE' ORDER BY x.expires_at DESC LIMIT 1)a ON true
 ORDER BY q.queued LIMIT 1
$$;
COMMIT;

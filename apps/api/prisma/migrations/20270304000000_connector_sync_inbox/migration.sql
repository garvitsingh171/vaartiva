BEGIN;
CREATE TABLE connector_sync_scopes (
 id uuid PRIMARY KEY,workspace_id uuid NOT NULL,owner_id uuid NOT NULL,connection_id uuid NOT NULL,
 connector_id text NOT NULL,connector_version text NOT NULL DEFAULT '1.0.0',resource_type text NOT NULL,resource_id text NOT NULL,
 authorization_revision integer NOT NULL,configuration jsonb NOT NULL DEFAULT '{}',cursor jsonb,
 status text NOT NULL DEFAULT 'IDLE',generation integer NOT NULL DEFAULT 0,attempts integer NOT NULL DEFAULT 0,pages integer NOT NULL DEFAULT 0,
 requested_revision integer NOT NULL DEFAULT 0,claimed_revision integer NOT NULL DEFAULT 0,cycle_id uuid NOT NULL,
 lease_token uuid,lease_until timestamptz(6),retry_at timestamptz(6),last_success_at timestamptz(6),error_code text,
 created_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 FOREIGN KEY(workspace_id,owner_id,connection_id) REFERENCES integration_connections(workspace_id,owner_id,id) ON DELETE CASCADE,
 UNIQUE(connection_id,resource_type,resource_id),UNIQUE(workspace_id,owner_id,id),
 CHECK(connector_id IN ('github','google-calendar','slack') AND connector_version='1.0.0'),
 CHECK(resource_type IN ('issues','events','lifecycle') AND length(resource_id) BETWEEN 1 AND 256),
 CHECK(status IN ('IDLE','QUEUED','RUNNING','RETRY_SCHEDULED','FAILED','INVALIDATED','CANCELLED')),
 CHECK(generation>=0 AND attempts BETWEEN 0 AND 30 AND pages BETWEEN 0 AND 10)
);
CREATE INDEX connector_sync_ready_idx ON connector_sync_scopes(status,retry_at);
CREATE TABLE connector_webhook_inbox (
 id uuid PRIMARY KEY,workspace_id uuid NOT NULL,owner_id uuid NOT NULL,scope_id uuid NOT NULL,
 delivery_id text NOT NULL,logical_id text,event_type text NOT NULL,payload_hash text NOT NULL,
 metadata jsonb NOT NULL,verified boolean NOT NULL DEFAULT true,status text NOT NULL DEFAULT 'QUEUED',attempts integer NOT NULL DEFAULT 0,
 generation integer NOT NULL DEFAULT 0,lease_token uuid,lease_until timestamptz(6),retry_at timestamptz(6),
 error_code text,received_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,processed_at timestamptz(6),
 expires_at timestamptz(6) NOT NULL DEFAULT (CURRENT_TIMESTAMP+interval '24 hours'),
 FOREIGN KEY(workspace_id,owner_id,scope_id) REFERENCES connector_sync_scopes(workspace_id,owner_id,id) ON DELETE CASCADE,
 UNIQUE(scope_id,delivery_id),UNIQUE(scope_id,logical_id),
 CHECK(verified AND length(delivery_id) BETWEEN 1 AND 200 AND payload_hash ~ '^[a-f0-9]{64}$'),
 CHECK(event_type IN ('github.issues','github.installation.revoked','slack.app_uninstalled')),
 CHECK(status IN ('QUEUED','RUNNING','PROCESSED','RETRY_SCHEDULED','FAILED','IGNORED') AND attempts BETWEEN 0 AND 3)
);
CREATE INDEX connector_inbox_ready_idx ON connector_webhook_inbox(status,retry_at,received_at);
CREATE TABLE connector_sync_records (
 id uuid PRIMARY KEY,workspace_id uuid NOT NULL,owner_id uuid NOT NULL,scope_id uuid NOT NULL,external_id text NOT NULL,
 revision text NOT NULL,modified_at timestamptz(6) NOT NULL,deleted boolean NOT NULL,locally_erased boolean NOT NULL DEFAULT false,
 seen_cycle uuid NOT NULL,
 FOREIGN KEY(workspace_id,owner_id,scope_id) REFERENCES connector_sync_scopes(workspace_id,owner_id,id) ON DELETE CASCADE,
 UNIQUE(scope_id,external_id),CHECK(length(external_id) BETWEEN 1 AND 256 AND length(revision) BETWEEN 1 AND 500)
);
ALTER TABLE connector_sync_scopes ENABLE ROW LEVEL SECURITY;
ALTER TABLE connector_webhook_inbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE connector_sync_records ENABLE ROW LEVEL SECURITY;
CREATE POLICY sync_scope_owner ON connector_sync_scopes TO vaartiva_app
 USING(owner_id=vaartiva_registered_user_id() AND workspace_id=vaartiva_workspace_scope() AND vaartiva_active_membership(workspace_id) IS NOT NULL)
 WITH CHECK(owner_id=vaartiva_registered_user_id() AND workspace_id=vaartiva_workspace_scope() AND vaartiva_active_membership(workspace_id) IS NOT NULL);
CREATE POLICY webhook_inbox_owner ON connector_webhook_inbox TO vaartiva_app
 USING(owner_id=vaartiva_registered_user_id() AND workspace_id=vaartiva_workspace_scope() AND vaartiva_active_membership(workspace_id) IS NOT NULL);
CREATE POLICY sync_record_owner ON connector_sync_records TO vaartiva_app
 USING(owner_id=vaartiva_registered_user_id() AND workspace_id=vaartiva_workspace_scope() AND vaartiva_active_membership(workspace_id) IS NOT NULL)
 WITH CHECK(owner_id=vaartiva_registered_user_id() AND workspace_id=vaartiva_workspace_scope() AND vaartiva_active_membership(workspace_id) IS NOT NULL);
GRANT SELECT,INSERT,UPDATE ON connector_sync_scopes,connector_sync_records TO vaartiva_app;
GRANT SELECT,UPDATE ON connector_webhook_inbox TO vaartiva_app;
CREATE FUNCTION vaartiva_connector_ingress_scope(sid uuid,provider text) RETURNS TABLE(id uuid,workspace_id uuid,owner_id uuid,connection_id uuid,resource_id text,configuration jsonb,provider_metadata jsonb,authorization_revision integer)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT s.id,s.workspace_id,s.owner_id,s.connection_id,s.resource_id,s.configuration,c.provider_metadata,s.authorization_revision
 FROM connector_sync_scopes s JOIN integration_connections c ON c.id=s.connection_id
 WHERE s.id=sid AND s.connector_id=provider AND c.connector_id=provider AND c.status='CONNECTED' AND c.authorization_revision=s.authorization_revision
 AND s.status<>'CANCELLED' AND EXISTS(SELECT 1 FROM workspace_members m WHERE m.workspace_id=s.workspace_id AND m.user_id=s.owner_id AND m.removed_at IS NULL)
$$;
REVOKE ALL ON FUNCTION vaartiva_connector_ingress_scope(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_connector_ingress_scope(uuid,text) TO vaartiva_app;
CREATE FUNCTION vaartiva_connector_inbox_accept(sid uuid,provider text,delivery text,logical text,etype text,phash text,normalized jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE s connector_sync_scopes; prior connector_webhook_inbox; eid uuid:=gen_random_uuid();
BEGIN
 SELECT * INTO s FROM connector_sync_scopes WHERE id=sid AND connector_id=provider FOR UPDATE;
 IF s.id IS NULL OR NOT EXISTS(SELECT 1 FROM vaartiva_connector_ingress_scope(sid,provider)) THEN RAISE EXCEPTION 'INGRESS_UNAVAILABLE';END IF;
 SELECT * INTO prior FROM connector_webhook_inbox WHERE scope_id=sid AND (delivery_id=delivery OR (logical IS NOT NULL AND logical_id=logical));
 IF prior.id IS NOT NULL THEN
  IF prior.payload_hash<>phash THEN RAISE EXCEPTION 'DELIVERY_CONFLICT';END IF;
  RETURN jsonb_build_object('id',prior.id,'duplicate',true);
 END IF;
 IF (SELECT count(*) FROM connector_webhook_inbox WHERE scope_id=sid)>=1000 THEN RAISE EXCEPTION 'INBOX_CAPACITY';END IF;
 IF (provider='github' AND etype NOT IN ('github.issues','github.installation.revoked')) OR (provider='slack' AND etype<>'slack.app_uninstalled') OR provider NOT IN ('github','slack') OR octet_length(normalized::text)>1024 THEN RAISE EXCEPTION 'EVENT_UNSUPPORTED';END IF;
 INSERT INTO connector_webhook_inbox(id,workspace_id,owner_id,scope_id,delivery_id,logical_id,event_type,payload_hash,metadata)
 VALUES(eid,s.workspace_id,s.owner_id,sid,delivery,logical,etype,phash,normalized);
 INSERT INTO access_audits(workspace_id,actor_user_id,action,target_type,target_id,request_id)
 VALUES(s.workspace_id,s.owner_id,'connector.webhook.accepted','connector',eid,gen_random_uuid());
 RETURN jsonb_build_object('id',eid,'duplicate',false);
END $$;
REVOKE ALL ON FUNCTION vaartiva_connector_inbox_accept(uuid,text,text,text,text,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_connector_inbox_accept(uuid,text,text,text,text,text,jsonb) TO vaartiva_app;
CREATE FUNCTION vaartiva_connector_sync_revoked() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.status='CONNECTED' AND NEW.authorization_revision=OLD.authorization_revision THEN RETURN NEW;END IF;
 UPDATE connector_sync_scopes SET status='CANCELLED',cursor=NULL,lease_token=NULL,lease_until=NULL,generation=generation+1,error_code='CONNECTION_CHANGED' WHERE connection_id=NEW.id;
 UPDATE connector_webhook_inbox e SET status='IGNORED',lease_token=NULL,lease_until=NULL,error_code='CONNECTION_CHANGED',processed_at=clock_timestamp()
 FROM connector_sync_scopes s WHERE e.scope_id=s.id AND s.connection_id=NEW.id AND e.status IN ('QUEUED','RUNNING','RETRY_SCHEDULED');
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION vaartiva_connector_sync_revoked() FROM PUBLIC;
CREATE TRIGGER connector_sync_revoked AFTER UPDATE OF status,authorization_revision ON integration_connections FOR EACH ROW EXECUTE FUNCTION vaartiva_connector_sync_revoked();
CREATE FUNCTION vaartiva_connector_sync_next() RETURNS TABLE(id uuid,workspace_id uuid,owner_id uuid,session_id uuid,kind text)
 LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT q.id,q.workspace_id,q.owner_id,a.id,q.kind FROM (
  SELECT e.id,e.workspace_id,e.owner_id,e.received_at AS queued,'inbox'::text AS kind FROM connector_webhook_inbox e WHERE ((e.status IN ('QUEUED','RETRY_SCHEDULED') AND coalesce(e.retry_at,clock_timestamp())<=clock_timestamp()) OR (e.status='RUNNING' AND e.lease_until<=clock_timestamp())) AND e.attempts<3
  UNION ALL SELECT s.id,s.workspace_id,s.owner_id,s.created_at,'sync' FROM connector_sync_scopes s WHERE ((s.status IN ('QUEUED','RETRY_SCHEDULED') AND coalesce(s.retry_at,clock_timestamp())<=clock_timestamp()) OR (s.status='RUNNING' AND s.lease_until<=clock_timestamp())) AND s.attempts<30
 ) q JOIN LATERAL(SELECT x.id FROM auth_sessions x JOIN users u ON u.id=x.user_id WHERE x.user_id=q.owner_id AND x.expires_at>clock_timestamp() AND u.lifecycle_state='ACTIVE' ORDER BY x.expires_at DESC LIMIT 1)a ON true
 ORDER BY q.queued LIMIT 1
$$;
REVOKE ALL ON FUNCTION vaartiva_connector_sync_next() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_connector_sync_next() TO vaartiva_privacy;
COMMIT;

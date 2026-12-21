BEGIN;
CREATE TABLE agent_executions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),workspace_id uuid NOT NULL,
 requester_id uuid NOT NULL,session_id uuid NOT NULL,meeting_id uuid,occurrence_id uuid,
 agent_id text NOT NULL,version text NOT NULL,purpose text NOT NULL,audience text NOT NULL DEFAULT 'private',
 question text NOT NULL,identity text NOT NULL,status text NOT NULL DEFAULT 'QUEUED',
 sources jsonb NOT NULL,output jsonb,usage jsonb,attempts integer NOT NULL DEFAULT 0,
 lease_token uuid,lease_until timestamptz,deadline timestamptz NOT NULL,error_code text,
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
 CONSTRAINT agent_executions_workspace_fk FOREIGN KEY(workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
 CONSTRAINT agent_executions_requester_fk FOREIGN KEY(requester_id) REFERENCES users(id) ON DELETE CASCADE,
 CONSTRAINT agent_executions_session_fk FOREIGN KEY(session_id) REFERENCES auth_sessions(id) ON DELETE CASCADE,
 CONSTRAINT agent_executions_meeting_fk FOREIGN KEY(workspace_id,meeting_id) REFERENCES meetings(workspace_id,id) ON DELETE CASCADE ON UPDATE NO ACTION,
 CONSTRAINT agent_executions_occurrence_fk FOREIGN KEY(workspace_id,meeting_id,occurrence_id) REFERENCES meeting_occurrences(workspace_id,meeting_id,id) ON DELETE CASCADE ON UPDATE NO ACTION,
 CONSTRAINT agent_executions_bounds CHECK (
 audience='private' AND version='1.0.0' AND purpose IN ('knowledge','decision_analysis','summary')
 AND status IN ('QUEUED','PROCESSING','COMPLETED','FAILED','CANCELLED','TIMED_OUT')
 AND attempts BETWEEN 0 AND 2 AND length(question) BETWEEN 1 AND 2000
 AND jsonb_typeof(sources)='array' AND jsonb_array_length(sources) BETWEEN 1 AND 4
 AND (purpose='knowledge' OR meeting_id IS NOT NULL)
 AND (occurrence_id IS NULL OR meeting_id IS NOT NULL)
 AND (output IS NULL OR status='COMPLETED'))
);
CREATE UNIQUE INDEX agent_executions_identity_uq ON agent_executions(identity);
CREATE INDEX agent_executions_queue_idx ON agent_executions(status,created_at);
CREATE INDEX agent_executions_owner_idx ON agent_executions(workspace_id,requester_id);
-- No business persistence leaves the API. RLS denies guests and stale sessions.
CREATE FUNCTION vaartiva_agent_access(w uuid,u uuid,s uuid,m uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT public.vaartiva_registered_user_id()=u
 AND EXISTS(SELECT 1 FROM public.auth_sessions a JOIN public.users usr ON usr.id=a.user_id
 WHERE a.id=s AND a.user_id=u AND a.expires_at>clock_timestamp() AND usr.lifecycle_state='ACTIVE')
 AND EXISTS(SELECT 1 FROM public.workspace_members WHERE workspace_id=w AND user_id=u AND removed_at IS NULL)
 AND (m IS NULL OR EXISTS(SELECT 1 FROM public.meetings WHERE id=m AND workspace_id=w AND status<>'CANCELLED'
 AND public.vaartiva_meeting_role(m) IS NOT NULL))
$$;
ALTER TABLE agent_executions ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_executions FORCE ROW LEVEL SECURITY;
GRANT SELECT,INSERT,UPDATE ON agent_executions TO vaartiva_app;
CREATE POLICY agent_executions_owner ON agent_executions TO vaartiva_app
 USING(vaartiva_agent_access(workspace_id,requester_id,session_id,meeting_id))
 WITH CHECK(vaartiva_agent_access(workspace_id,requester_id,session_id,meeting_id));
REVOKE ALL ON FUNCTION vaartiva_agent_access(uuid,uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_agent_access(uuid,uuid,uuid,uuid) TO vaartiva_app;
-- Maintenance receives only queued identity metadata, never source text/output.
CREATE FUNCTION vaartiva_agent_next() RETURNS TABLE(id uuid,requester_id uuid,session_id uuid,workspace_id uuid)
 LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT e.id,e.requester_id,e.session_id,e.workspace_id FROM public.agent_executions e
 WHERE (e.status='QUEUED' OR e.status='PROCESSING' AND e.lease_until<clock_timestamp())
 AND e.deadline>clock_timestamp() AND e.attempts<2 ORDER BY e.created_at LIMIT 1
$$;
REVOKE ALL ON FUNCTION vaartiva_agent_next() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_agent_next() TO vaartiva_privacy;
-- Lifecycle invalidation also removes source text/questions and completed outputs.
-- Broad workspace invalidation deliberately favors privacy over cache availability.
CREATE FUNCTION vaartiva_agent_invalidate() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF TG_TABLE_NAME='knowledge_documents' THEN
 DELETE FROM public.agent_executions WHERE workspace_id IN (SELECT workspace_id FROM public.knowledge_scopes WHERE id=OLD.scope_id);
 ELSIF TG_TABLE_NAME='knowledge_document_versions' THEN
 DELETE FROM public.agent_executions WHERE workspace_id IN (SELECT s.workspace_id FROM public.knowledge_documents d JOIN public.knowledge_scopes s ON s.id=d.scope_id WHERE d.id=OLD.document_id);
 ELSE
 DELETE FROM public.agent_executions WHERE workspace_id=OLD.workspace_id;
 END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER agent_document_invalidate AFTER UPDATE OR DELETE ON knowledge_documents
 FOR EACH ROW EXECUTE FUNCTION vaartiva_agent_invalidate();
CREATE TRIGGER agent_scope_invalidate AFTER UPDATE OR DELETE ON knowledge_scopes
 FOR EACH ROW EXECUTE FUNCTION vaartiva_agent_invalidate();
CREATE TRIGGER agent_membership_invalidate AFTER UPDATE OR DELETE ON workspace_members
 FOR EACH ROW EXECUTE FUNCTION vaartiva_agent_invalidate();
CREATE TRIGGER agent_meeting_invalidate AFTER UPDATE OR DELETE ON meetings
 FOR EACH ROW EXECUTE FUNCTION vaartiva_agent_invalidate();
CREATE TRIGGER agent_grant_invalidate AFTER UPDATE OR DELETE ON knowledge_access_grants
 FOR EACH ROW EXECUTE FUNCTION vaartiva_agent_invalidate();
CREATE TRIGGER agent_version_invalidate AFTER UPDATE OR DELETE ON knowledge_document_versions
 FOR EACH ROW EXECUTE FUNCTION vaartiva_agent_invalidate();
REVOKE ALL ON FUNCTION vaartiva_agent_invalidate() FROM PUBLIC;
COMMIT;

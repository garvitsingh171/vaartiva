BEGIN;
CREATE TABLE knowledge_deletion_operations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE RESTRICT,
 document_id uuid UNIQUE REFERENCES knowledge_documents(id) ON DELETE RESTRICT,
 memory_id uuid UNIQUE REFERENCES agent_memories(id) ON DELETE RESTRICT,
 requested_by_membership_id uuid,
 reason varchar(32) NOT NULL CHECK(reason IN ('USER_REQUEST','SOURCE_LIFECYCLE')),
 requested_at timestamptz(6) NOT NULL DEFAULT clock_timestamp(),
 effective_at timestamptz(6) NOT NULL DEFAULT clock_timestamp(),
 completed_at timestamptz(6),
 CHECK((document_id IS NULL)<>(memory_id IS NULL)),
 CONSTRAINT knowledge_deletion_operations_requester_fk FOREIGN KEY(workspace_id,requested_by_membership_id) REFERENCES workspace_members(workspace_id,id) ON DELETE RESTRICT
);
CREATE INDEX knowledge_deletion_pending_idx ON knowledge_deletion_operations(requested_at,id) WHERE completed_at IS NULL;
ALTER TABLE knowledge_deletion_operations ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON knowledge_deletion_operations TO vaartiva_app;
CREATE FUNCTION vaartiva_deletion_access(op uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.knowledge_deletion_operations operation WHERE operation.id=op AND
 (operation.document_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.knowledge_documents d WHERE d.id=operation.document_id AND public.vaartiva_knowledge_access(d.scope_id,'manage')) OR operation.memory_id IS NOT NULL AND public.vaartiva_memory_access(operation.memory_id,'manage')))
$$;
CREATE POLICY deletion_operation_read ON knowledge_deletion_operations FOR SELECT TO vaartiva_app USING(vaartiva_deletion_access(id));
CREATE FUNCTION vaartiva_record_knowledge_deletion() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE w uuid; actor uuid;
BEGIN
 IF OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN
 SELECT workspace_id INTO w FROM public.knowledge_scopes WHERE id=NEW.scope_id;
 SELECT id INTO actor FROM public.workspace_members WHERE workspace_id=w AND user_id=public.vaartiva_registered_user_id() AND removed_at IS NULL;
 INSERT INTO public.knowledge_deletion_operations(workspace_id,document_id,requested_by_membership_id,reason) VALUES(w,NEW.id,actor,CASE WHEN actor IS NULL THEN 'SOURCE_LIFECYCLE' ELSE 'USER_REQUEST' END) ON CONFLICT(document_id) DO NOTHING;
 UPDATE public.agent_memories SET revoked_at=COALESCE(revoked_at,clock_timestamp()),updated_at=clock_timestamp() WHERE id IN (SELECT memory_id FROM public.agent_memory_sources WHERE document_id=NEW.id) AND cleaned_at IS NULL;
 END IF; RETURN NEW;
END $$;
CREATE TRIGGER record_knowledge_deletion AFTER UPDATE OF deleted_at ON knowledge_documents FOR EACH ROW EXECUTE FUNCTION vaartiva_record_knowledge_deletion();
CREATE FUNCTION vaartiva_request_knowledge_deletion(did uuid) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE doc public.knowledge_documents; result uuid;
BEGIN
 SELECT * INTO doc FROM public.knowledge_documents WHERE id=did FOR UPDATE;
 IF NOT FOUND OR NOT public.vaartiva_knowledge_access(doc.scope_id,'manage') THEN RAISE EXCEPTION 'Knowledge unavailable' USING ERRCODE='42501'; END IF;
 IF doc.deleted_at IS NULL THEN
 IF NOT public.vaartiva_delete_knowledge_document(did) THEN RETURN NULL; END IF;
 END IF;
 SELECT id INTO result FROM public.knowledge_deletion_operations WHERE document_id=did;
 RETURN result;
END $$;
CREATE FUNCTION vaartiva_request_memory_deletion(mid uuid) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE memory public.agent_memories; actor uuid; result uuid;
BEGIN
 SELECT * INTO memory FROM public.agent_memories WHERE id=mid FOR UPDATE;
 IF NOT FOUND OR NOT public.vaartiva_memory_access(mid,'manage') THEN RAISE EXCEPTION 'Memory unavailable' USING ERRCODE='42501'; END IF;
 SELECT id INTO actor FROM public.workspace_members WHERE workspace_id=memory.workspace_id AND user_id=public.vaartiva_registered_user_id() AND removed_at IS NULL;
 UPDATE public.agent_memories SET deleted_at=COALESCE(deleted_at,clock_timestamp()),revoked_at=COALESCE(revoked_at,clock_timestamp()),updated_at=clock_timestamp() WHERE id=mid;
 INSERT INTO public.knowledge_deletion_operations(workspace_id,memory_id,requested_by_membership_id,reason) VALUES(memory.workspace_id,mid,actor,'USER_REQUEST') ON CONFLICT(memory_id) DO NOTHING;
 SELECT id INTO result FROM public.knowledge_deletion_operations WHERE memory_id=mid;
 INSERT INTO public.access_audits(workspace_id,actor_user_id,action,target_type,target_id,request_id,resulting_value) VALUES(memory.workspace_id,public.vaartiva_registered_user_id(),'memory.deletion.requested','knowledge',mid,gen_random_uuid(),'ACCESS_REMOVED');
 RETURN result;
END $$;
CREATE FUNCTION vaartiva_memory_cleanup(batch integer) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE row public.agent_memories; total integer:=0;
BEGIN
 IF batch IS NULL OR batch NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'Invalid batch'; END IF;
 FOR row IN SELECT m.* FROM public.agent_memories m WHERE m.cleaned_at IS NULL
 AND (m.deleted_at IS NOT NULL OR m.revoked_at IS NOT NULL OR m.expires_at<=clock_timestamp()
 OR EXISTS(SELECT 1 FROM public.workspace_members member JOIN public.users u ON u.id=member.user_id JOIN public.knowledge_scopes scope ON scope.id=m.scope_id AND scope.visibility='PRIVATE' WHERE member.id=m.owner_membership_id AND (u.lifecycle_state<>'ACTIVE' OR member.removed_at IS NOT NULL))
 OR EXISTS(SELECT 1 FROM public.workspaces w WHERE w.id=m.workspace_id AND w.closed_at IS NOT NULL))
 AND NOT EXISTS(SELECT 1 FROM public.retention_holds h WHERE h.category='AGENT_MEMORY' AND h.resource_id=m.id AND h.released_at IS NULL)
 ORDER BY m.expires_at,m.id FOR UPDATE SKIP LOCKED LIMIT batch LOOP
 UPDATE public.agent_memories SET content=NULL,revoked_at=COALESCE(revoked_at,clock_timestamp()),cleaned_at=clock_timestamp(),updated_at=clock_timestamp() WHERE id=row.id;
 DELETE FROM public.agent_memory_sources WHERE memory_id=row.id;
 total:=total+1;
 END LOOP;
 RETURN total;
END $$;
CREATE FUNCTION vaartiva_deletion_progress(op uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE operation public.knowledge_deletion_operations; remaining integer; held boolean; failed boolean; processing boolean;
BEGIN
 SELECT * INTO operation FROM public.knowledge_deletion_operations WHERE id=op;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF operation.completed_at IS NOT NULL THEN RETURN jsonb_build_object('id',op,'resourceType',CASE WHEN operation.document_id IS NOT NULL THEN 'DOCUMENT' ELSE 'MEMORY' END,'status','COMPLETED','accessRemoved',true,'completedAt',operation.completed_at); END IF;
 IF operation.memory_id IS NOT NULL THEN
 SELECT CASE WHEN m.cleaned_at IS NULL THEN 1 ELSE 0 END,EXISTS(SELECT 1 FROM public.retention_holds h WHERE h.category='AGENT_MEMORY' AND h.resource_id=m.id AND h.released_at IS NULL) INTO remaining,held FROM public.agent_memories m WHERE m.id=operation.memory_id;
 failed:=false; processing:=false;
 ELSE
 WITH RECURSIVE dependencies(id) AS (SELECT operation.document_id UNION SELECT p.derivative_document_id FROM public.knowledge_publications p JOIN dependencies d ON p.source_document_id=d.id WHERE p.derivative_document_id IS NOT NULL), pending AS (
 SELECT v.id,public.vaartiva_knowledge_held(d.id) AS held,v.cleanup_attempts>=8 AS failed,v.cleanup_until>clock_timestamp() AS processing FROM dependencies d JOIN public.knowledge_document_versions v ON v.document_id=d.id WHERE v.cleaned_at IS NULL
 UNION ALL SELECT m.id,EXISTS(SELECT 1 FROM public.retention_holds h WHERE h.category='AGENT_MEMORY' AND h.resource_id=m.id AND h.released_at IS NULL),false,false FROM public.agent_memories m WHERE m.cleaned_at IS NULL AND EXISTS(SELECT 1 FROM public.agent_memory_sources s JOIN dependencies d ON d.id=s.document_id WHERE s.memory_id=m.id)
 ) SELECT count(*)::integer,COALESCE(bool_or(pending.held),false),COALESCE(bool_or(pending.failed),false),COALESCE(bool_or(pending.processing),false) INTO remaining,held,failed,processing FROM pending;
 END IF;
 RETURN jsonb_build_object('id',op,'resourceType',CASE WHEN operation.document_id IS NOT NULL THEN 'DOCUMENT' ELSE 'MEMORY' END,'status',CASE WHEN held THEN 'RETENTION_RESTRICTED' WHEN failed THEN 'FAILED' WHEN processing THEN 'PROCESSING' ELSE 'PENDING' END,'accessRemoved',true,'remainingItems',remaining,'cleanupVerified',remaining=0,'requestedAt',operation.requested_at,'effectiveAt',operation.effective_at);
END $$;
CREATE FUNCTION vaartiva_reconcile_knowledge_deletions(batch integer) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE operation public.knowledge_deletion_operations; total integer:=0;
BEGIN
 IF batch IS NULL OR batch NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'Invalid batch'; END IF;
 FOR operation IN SELECT * FROM public.knowledge_deletion_operations WHERE completed_at IS NULL ORDER BY requested_at,id FOR UPDATE SKIP LOCKED LIMIT batch LOOP
 IF (public.vaartiva_deletion_progress(operation.id)->>'cleanupVerified')::boolean THEN
 UPDATE public.knowledge_deletion_operations SET completed_at=clock_timestamp() WHERE id=operation.id;
 total:=total+1;
 END IF;
 END LOOP;
 RETURN total;
END $$;
CREATE FUNCTION vaartiva_get_deletion_progress(op uuid,w uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN IF NOT public.vaartiva_deletion_access(op) OR NOT EXISTS(SELECT 1 FROM public.knowledge_deletion_operations WHERE id=op AND workspace_id=w) THEN RAISE EXCEPTION 'Deletion unavailable' USING ERRCODE='42501'; END IF; RETURN public.vaartiva_deletion_progress(op); END $$;
CREATE FUNCTION vaartiva_retry_knowledge_deletion(op uuid,w uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE did uuid;
BEGIN
 IF NOT public.vaartiva_deletion_access(op) OR NOT EXISTS(SELECT 1 FROM public.knowledge_deletion_operations WHERE id=op AND workspace_id=w AND completed_at IS NULL) THEN RAISE EXCEPTION 'Deletion unavailable' USING ERRCODE='42501'; END IF;
 SELECT document_id INTO did FROM public.knowledge_deletion_operations WHERE id=op;
 WITH RECURSIVE dependencies(id) AS (SELECT did UNION SELECT p.derivative_document_id FROM public.knowledge_publications p JOIN dependencies d ON p.source_document_id=d.id WHERE p.derivative_document_id IS NOT NULL)
 UPDATE public.knowledge_document_versions SET cleanup_attempts=0,cleanup_after=clock_timestamp() WHERE document_id IN(SELECT id FROM dependencies) AND cleaned_at IS NULL AND cleanup_attempts>=8 AND (cleanup_until IS NULL OR cleanup_until<=clock_timestamp());
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION vaartiva_deletion_access(uuid),vaartiva_record_knowledge_deletion(),vaartiva_request_knowledge_deletion(uuid),vaartiva_request_memory_deletion(uuid),vaartiva_memory_cleanup(integer),vaartiva_deletion_progress(uuid),vaartiva_reconcile_knowledge_deletions(integer),vaartiva_get_deletion_progress(uuid,uuid),vaartiva_retry_knowledge_deletion(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_deletion_access(uuid),vaartiva_request_knowledge_deletion(uuid),vaartiva_request_memory_deletion(uuid),vaartiva_get_deletion_progress(uuid,uuid),vaartiva_retry_knowledge_deletion(uuid,uuid) TO vaartiva_app;
GRANT EXECUTE ON FUNCTION vaartiva_memory_cleanup(integer),vaartiva_reconcile_knowledge_deletions(integer) TO vaartiva_privacy;
CREATE OR REPLACE FUNCTION vaartiva_claim_knowledge_cleanup()
RETURNS TABLE(id uuid,lease_token uuid,staging_key text,object_key text,remove_original boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE row public.knowledge_document_versions; token uuid; remove_all boolean;
BEGIN
 SELECT v.* INTO row FROM public.knowledge_document_versions v JOIN public.knowledge_documents d ON d.id=v.document_id
 WHERE v.cleaned_at IS NULL AND v.cleanup_attempts<8 AND v.expires_at+interval '5 minutes'<=clock_timestamp()
 AND v.cleanup_after<=clock_timestamp() AND (v.cleanup_until IS NULL OR v.cleanup_until<=clock_timestamp())
 AND (v.staging_cleaned_at IS NULL OR d.deleted_at IS NOT NULL OR v.status IN ('UPLOAD_PENDING','EXPIRED','REJECTED'))
 AND NOT public.vaartiva_knowledge_held(d.id)
 AND NOT EXISTS(SELECT 1 FROM public.knowledge_ingestion_runs r WHERE r.version_id=v.id AND r.lease_until>clock_timestamp())
 ORDER BY v.cleanup_after,v.id FOR UPDATE OF v SKIP LOCKED LIMIT 1;
 IF NOT FOUND THEN RETURN; END IF;
 remove_all:=row.status IN ('UPLOAD_PENDING','EXPIRED','REJECTED') OR EXISTS(SELECT 1 FROM public.knowledge_documents d WHERE d.id=row.document_id AND d.deleted_at IS NOT NULL);
 token:=gen_random_uuid();
 UPDATE public.knowledge_document_versions SET cleanup_lease=token,cleanup_until=clock_timestamp()+interval '2 minutes',cleanup_attempts=cleanup_attempts+1,status=CASE WHEN status='UPLOAD_PENDING' THEN 'EXPIRED' ELSE status END WHERE knowledge_document_versions.id=row.id;
 RETURN QUERY SELECT row.id,token,row.staging_key::text,row.object_key::text,remove_all;
END $$;
-- Account closure keeps the existing held-private-data gate and includes memory.
ALTER FUNCTION vaartiva_account_knowledge_held() RENAME TO vaartiva_account_documents_held;
REVOKE ALL ON FUNCTION vaartiva_account_documents_held() FROM vaartiva_app;
CREATE FUNCTION vaartiva_account_knowledge_held() RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 RETURN public.vaartiva_account_documents_held() OR EXISTS(SELECT 1 FROM public.agent_memories m JOIN public.knowledge_scopes s ON s.id=m.scope_id AND s.visibility='PRIVATE' JOIN public.workspace_members member ON member.id=m.owner_membership_id WHERE member.user_id=public.vaartiva_registered_user_id() AND m.cleaned_at IS NULL AND EXISTS(SELECT 1 FROM public.retention_holds h WHERE h.category='AGENT_MEMORY' AND h.resource_id=m.id AND h.released_at IS NULL));
END $$;
REVOKE ALL ON FUNCTION vaartiva_account_knowledge_held() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_account_knowledge_held() TO vaartiva_app;
ALTER FUNCTION vaartiva_export_collaboration_activity(uuid,uuid) RENAME TO vaartiva_export_collaboration_before_memory;
REVOKE ALL ON FUNCTION vaartiva_export_collaboration_before_memory(uuid,uuid) FROM vaartiva_privacy;
CREATE FUNCTION vaartiva_export_collaboration_activity(p_export uuid,p_lease uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE result jsonb; uid uuid; memories jsonb; consents jsonb;
BEGIN
 result:=public.vaartiva_export_collaboration_before_memory(p_export,p_lease);
 SELECT user_id INTO uid FROM public.data_export_requests WHERE id=p_export;
 IF (SELECT count(*) FROM public.agent_memories memory JOIN public.workspace_members member ON member.id=memory.owner_membership_id JOIN public.knowledge_scopes scope ON scope.id=memory.scope_id WHERE member.user_id=uid AND scope.visibility='PRIVATE' AND memory.cleaned_at IS NULL)>1000 OR (SELECT count(*) FROM public.meeting_processing_consents WHERE user_id=uid)>10000 THEN RAISE EXCEPTION 'Export exceeds memory limit' USING ERRCODE='54000'; END IF;
 SELECT COALESCE(jsonb_agg(jsonb_build_object('id',memory.id,'content',memory.content,'purpose',memory.purpose,'origin',memory.origin,'revision',memory.revision,'expiresAt',memory.expires_at) ORDER BY memory.created_at,memory.id),'[]'::jsonb) INTO memories FROM public.agent_memories memory JOIN public.workspace_members member ON member.id=memory.owner_membership_id AND member.removed_at IS NULL JOIN public.knowledge_scopes scope ON scope.id=memory.scope_id AND scope.visibility='PRIVATE' JOIN public.knowledge_governance_policies policy ON policy.workspace_id=memory.workspace_id AND policy.version=memory.policy_version AND policy.personal_memory_allowed JOIN public.agent_memory_preferences pref ON pref.membership_id=member.id AND pref.enabled AND pref.policy_version=policy.version WHERE member.user_id=uid AND memory.deleted_at IS NULL AND memory.revoked_at IS NULL AND memory.cleaned_at IS NULL AND memory.expires_at>clock_timestamp() AND NOT EXISTS(SELECT 1 FROM public.agent_memory_sources src JOIN public.knowledge_documents d ON d.id=src.document_id WHERE src.memory_id=memory.id AND d.deleted_at IS NOT NULL);
 SELECT COALESCE(jsonb_agg(jsonb_build_object('id',id,'sessionId',session_id,'purpose',purpose,'decision',decision,'policyVersion',policy_version,'decidedAt',decided_at) ORDER BY sequence),'[]'::jsonb) INTO consents FROM public.meeting_processing_consents WHERE user_id=uid;
 IF octet_length(memories::text)+octet_length(consents::text)>8388608 THEN RAISE EXCEPTION 'Export exceeds memory limit' USING ERRCODE='54000'; END IF;
 RETURN result||jsonb_build_object('personalMemory',memories,'myProcessingConsents',consents);
END $$;
REVOKE ALL ON FUNCTION vaartiva_export_collaboration_activity(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_export_collaboration_activity(uuid,uuid) TO vaartiva_privacy;
CREATE FUNCTION vaartiva_knowledge_presentation(d uuid) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT CASE WHEN NOT public.vaartiva_knowledge_document_access(d,'read') THEN NULL WHEN EXISTS(SELECT 1 FROM public.knowledge_publications p WHERE p.derivative_document_id=d AND p.status='PUBLISHED') THEN 'PUBLISHED_DERIVATIVE' ELSE 'ORIGINAL' END
$$;
REVOKE ALL ON FUNCTION vaartiva_knowledge_presentation(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_knowledge_presentation(uuid) TO vaartiva_app;
CREATE FUNCTION vaartiva_memory_source_changed() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.active_version_id IS DISTINCT FROM OLD.active_version_id THEN UPDATE public.agent_memories SET revoked_at=COALESCE(revoked_at,clock_timestamp()) WHERE cleaned_at IS NULL AND id IN(SELECT memory_id FROM public.agent_memory_sources WHERE document_id=NEW.id AND version_id IS DISTINCT FROM NEW.active_version_id); END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION vaartiva_memory_source_changed() FROM PUBLIC;
CREATE TRIGGER memory_source_changed AFTER UPDATE OF active_version_id ON knowledge_documents FOR EACH ROW EXECUTE FUNCTION vaartiva_memory_source_changed();
COMMIT;

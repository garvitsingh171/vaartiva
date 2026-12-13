BEGIN;
CREATE TABLE knowledge_publications (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE RESTRICT,
 source_document_id uuid NOT NULL REFERENCES knowledge_documents(id) ON DELETE RESTRICT,
 source_version_id uuid NOT NULL,source_run_id uuid NOT NULL,source_head_version_id uuid NOT NULL,source_head_run_id uuid NOT NULL,
 destination_scope_id uuid NOT NULL,creator_membership_id uuid NOT NULL,
 request_id uuid NOT NULL,title varchar(200) NOT NULL,sanitized_text text NOT NULL,redactions jsonb NOT NULL,
 processing_config jsonb NOT NULL,processing_config_hash varchar(64) NOT NULL CHECK(processing_config_hash ~ '^[a-f0-9]{64}$'),
 fingerprint varchar(64) NOT NULL CHECK(fingerprint ~ '^[a-f0-9]{64}$'),
 status varchar(16) NOT NULL DEFAULT 'DRAFT' CHECK(status IN ('DRAFT','IN_REVIEW','APPROVED','PROCESSING','PUBLISHED','REJECTED','FAILED','WITHDRAWN')),
 reviewer_membership_id uuid,reviewed_at timestamptz(6),approved_fingerprint varchar(64),
 derivative_document_id uuid UNIQUE REFERENCES knowledge_documents(id) ON DELETE RESTRICT,derivative_version_id uuid,
 lease_token uuid,lease_until timestamptz(6),attempts integer NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 3),failure_code varchar(40),
 created_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,published_at timestamptz(6),withdrawn_at timestamptz(6),
 CONSTRAINT knowledge_publication_request_uq UNIQUE(workspace_id,request_id),
 CONSTRAINT knowledge_publication_source_version_fk FOREIGN KEY(source_document_id,source_version_id) REFERENCES knowledge_document_versions(document_id,id) ON DELETE RESTRICT ON UPDATE NO ACTION,
 CONSTRAINT knowledge_publication_source_run_fk FOREIGN KEY(source_version_id,source_run_id) REFERENCES knowledge_ingestion_runs(version_id,id) ON DELETE RESTRICT ON UPDATE NO ACTION,
 CONSTRAINT knowledge_publication_head_version_fk FOREIGN KEY(source_document_id,source_head_version_id) REFERENCES knowledge_document_versions(document_id,id) ON DELETE RESTRICT ON UPDATE NO ACTION,
 CONSTRAINT knowledge_publication_head_run_fk FOREIGN KEY(source_head_version_id,source_head_run_id) REFERENCES knowledge_ingestion_runs(version_id,id) ON DELETE RESTRICT ON UPDATE NO ACTION,
 CONSTRAINT knowledge_publication_destination_fk FOREIGN KEY(workspace_id,destination_scope_id) REFERENCES knowledge_scopes(workspace_id,id) ON DELETE RESTRICT ON UPDATE NO ACTION,
 CONSTRAINT knowledge_publication_creator_fk FOREIGN KEY(workspace_id,creator_membership_id) REFERENCES workspace_members(workspace_id,id) ON DELETE RESTRICT ON UPDATE NO ACTION,
 CONSTRAINT knowledge_publication_reviewer_fk FOREIGN KEY(workspace_id,reviewer_membership_id) REFERENCES workspace_members(workspace_id,id) ON DELETE RESTRICT ON UPDATE NO ACTION,
 CONSTRAINT knowledge_publication_derivative_version_fk FOREIGN KEY(derivative_document_id,derivative_version_id) REFERENCES knowledge_document_versions(document_id,id) ON DELETE RESTRICT ON UPDATE NO ACTION,
 CONSTRAINT knowledge_publication_content_ck CHECK(length(btrim(title)) BETWEEN 1 AND 200 AND octet_length(sanitized_text)<=1000000 AND (status='WITHDRAWN' OR length(btrim(sanitized_text))>0) AND jsonb_typeof(redactions)='array'),
 CONSTRAINT knowledge_publication_approval_ck CHECK(status NOT IN ('APPROVED','PROCESSING','PUBLISHED') OR (approved_fingerprint=fingerprint AND reviewer_membership_id IS NOT NULL AND reviewed_at IS NOT NULL))
);
CREATE INDEX knowledge_publications_source_idx ON knowledge_publications(source_document_id,created_at,id);
CREATE INDEX knowledge_publications_queue_idx ON knowledge_publications(status,lease_until);
CREATE FUNCTION vaartiva_scope_manager(s uuid,m uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.knowledge_scopes k JOIN public.workspace_members member ON member.id=m AND member.workspace_id=k.workspace_id AND member.removed_at IS NULL
 JOIN public.workspaces w ON w.id=k.workspace_id AND w.closed_at IS NULL JOIN public.users u ON u.id=member.user_id AND u.lifecycle_state='ACTIVE'
 WHERE k.id=s AND CASE k.visibility WHEN 'PRIVATE' THEN k.owner_membership_id=m WHEN 'ORGANIZATION' THEN member.role IN ('OWNER','ADMIN')
 WHEN 'MEETING' THEN EXISTS(SELECT 1 FROM public.meeting_participants p WHERE p.meeting_id=k.meeting_id AND p.workspace_member_id=m AND p.role IN ('HOST','CO_HOST')) ELSE false END)
$$;
CREATE FUNCTION vaartiva_publication_authorized(p public.knowledge_publications,m uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.knowledge_documents d JOIN public.knowledge_scopes s ON s.id=d.scope_id
 JOIN public.knowledge_scopes destination ON destination.id=p.destination_scope_id AND destination.workspace_id=s.workspace_id AND destination.visibility<>'PRIVATE'
 JOIN public.knowledge_document_versions v ON v.id=p.source_version_id AND v.document_id=d.id AND v.status='READY' AND v.scan_status='CLEAN' AND v.cleaned_at IS NULL
 JOIN public.knowledge_ingestion_runs r ON r.id=p.source_run_id AND r.version_id=v.id AND r.status='READY'
 WHERE d.id=p.source_document_id AND d.deleted_at IS NULL AND s.workspace_id=p.workspace_id
 AND public.vaartiva_scope_manager(s.id,m) AND public.vaartiva_scope_manager(destination.id,m))
$$;
CREATE FUNCTION vaartiva_can_manage_publication(p uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.knowledge_publications x JOIN public.workspace_members m ON m.workspace_id=x.workspace_id AND m.user_id=public.vaartiva_registered_user_id() AND m.removed_at IS NULL
 WHERE x.id=p AND public.vaartiva_publication_authorized(x,m.id))
$$;
-- Publication visibility gates every existing document/version/chunk/citation API.
CREATE OR REPLACE FUNCTION vaartiva_knowledge_document_access(d uuid,operation text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.knowledge_documents x WHERE x.id=d AND x.deleted_at IS NULL AND public.vaartiva_knowledge_access(x.scope_id,operation)
 AND NOT EXISTS(SELECT 1 FROM public.knowledge_publications p WHERE p.derivative_document_id=x.id AND (p.status<>'PUBLISHED' OR operation='write')))
$$;
CREATE FUNCTION vaartiva_publication_document_visible(d uuid,operation text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT NOT EXISTS(SELECT 1 FROM public.knowledge_publications p WHERE p.derivative_document_id=d AND (p.status<>'PUBLISHED' OR operation='write'))
$$;
REVOKE ALL ON FUNCTION vaartiva_publication_document_visible(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_publication_document_visible(uuid,text) TO vaartiva_app;
DROP POLICY knowledge_document_read ON knowledge_documents;
CREATE POLICY knowledge_document_read ON knowledge_documents FOR SELECT TO vaartiva_app USING(deleted_at IS NULL AND public.vaartiva_knowledge_access(scope_id,'read') AND public.vaartiva_publication_document_visible(id,'read'));
ALTER TABLE knowledge_publications ENABLE ROW LEVEL SECURITY;
GRANT SELECT,INSERT ON knowledge_publications TO vaartiva_app;
CREATE FUNCTION vaartiva_can_read_publication_row(p public.knowledge_publications) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.workspace_members m WHERE m.workspace_id=p.workspace_id AND m.user_id=public.vaartiva_registered_user_id() AND m.removed_at IS NULL AND public.vaartiva_publication_authorized(p,m.id))
$$;
REVOKE ALL ON FUNCTION vaartiva_can_read_publication_row(public.knowledge_publications) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_can_read_publication_row(public.knowledge_publications) TO vaartiva_app;
CREATE POLICY knowledge_publication_read ON knowledge_publications FOR SELECT TO vaartiva_app USING(public.vaartiva_can_read_publication_row(knowledge_publications));
CREATE FUNCTION vaartiva_can_create_publication(p public.knowledge_publications) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.workspace_members m WHERE m.id=p.creator_membership_id AND m.user_id=public.vaartiva_registered_user_id() AND public.vaartiva_publication_authorized(p,m.id))
$$;
REVOKE ALL ON FUNCTION vaartiva_can_create_publication(public.knowledge_publications) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_can_create_publication(public.knowledge_publications) TO vaartiva_app;
CREATE POLICY knowledge_publication_create ON knowledge_publications FOR INSERT TO vaartiva_app WITH CHECK(status='DRAFT' AND derivative_document_id IS NULL AND derivative_version_id IS NULL AND reviewer_membership_id IS NULL AND approved_fingerprint IS NULL AND reviewed_at IS NULL AND published_at IS NULL AND withdrawn_at IS NULL AND lease_token IS NULL AND lease_until IS NULL AND attempts=0 AND failure_code IS NULL AND public.vaartiva_can_create_publication(knowledge_publications));
CREATE FUNCTION vaartiva_publication_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF (NEW.workspace_id,NEW.source_document_id,NEW.source_version_id,NEW.source_run_id,NEW.source_head_version_id,NEW.source_head_run_id,NEW.destination_scope_id,NEW.creator_membership_id,NEW.request_id,NEW.title,NEW.fingerprint,NEW.processing_config,NEW.processing_config_hash,NEW.created_at) IS DISTINCT FROM
 (OLD.workspace_id,OLD.source_document_id,OLD.source_version_id,OLD.source_run_id,OLD.source_head_version_id,OLD.source_head_run_id,OLD.destination_scope_id,OLD.creator_membership_id,OLD.request_id,OLD.title,OLD.fingerprint,OLD.processing_config,OLD.processing_config_hash,OLD.created_at) THEN RAISE EXCEPTION 'Publication revision is immutable' USING ERRCODE='23514'; END IF;
 IF (NEW.sanitized_text,NEW.redactions) IS DISTINCT FROM (OLD.sanitized_text,OLD.redactions) AND NOT (NEW.status='WITHDRAWN' AND NEW.sanitized_text='' AND NEW.redactions='[]'::jsonb) THEN RAISE EXCEPTION 'Publication content is immutable' USING ERRCODE='23514'; END IF;
 IF OLD.status='WITHDRAWN' AND NEW IS DISTINCT FROM OLD THEN RAISE EXCEPTION 'Withdrawal is final' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER knowledge_publication_guard BEFORE UPDATE ON knowledge_publications FOR EACH ROW EXECUTE FUNCTION vaartiva_publication_guard();
CREATE FUNCTION vaartiva_transition_publication(p uuid,expected text,decision text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE row public.knowledge_publications; member uuid; destination public.knowledge_scopes; event text;
BEGIN
 SELECT * INTO row FROM public.knowledge_publications WHERE id=p;
 -- Derivative-before-publication lock order also used by ingestion finalization.
 IF row.derivative_document_id IS NOT NULL THEN PERFORM id FROM public.knowledge_documents WHERE id=row.derivative_document_id FOR UPDATE; END IF;
 SELECT * INTO row FROM public.knowledge_publications WHERE id=p FOR UPDATE;
 SELECT m.id INTO member FROM public.workspace_members m WHERE m.workspace_id=row.workspace_id AND m.user_id=public.vaartiva_registered_user_id() AND m.removed_at IS NULL;
 IF row.id IS NULL OR member IS NULL OR NOT public.vaartiva_publication_authorized(row,member) THEN RAISE EXCEPTION 'Publication unavailable' USING ERRCODE='42501'; END IF;
 IF row.fingerprint<>expected THEN RAISE EXCEPTION 'Preview changed' USING ERRCODE='55000'; END IF;
 IF decision='WITHDRAWN' AND row.status='WITHDRAWN' THEN RETURN true; END IF;
 IF decision='IN_REVIEW' AND row.status='DRAFT' THEN event:='publication.review_requested';
 ELSIF decision IN ('APPROVED','REJECTED') AND row.status='IN_REVIEW' THEN
 IF NOT EXISTS(SELECT 1 FROM public.knowledge_documents d JOIN public.knowledge_document_versions v ON v.id=d.active_version_id WHERE d.id=row.source_document_id AND v.id=row.source_head_version_id AND v.published_run_id=row.source_head_run_id) THEN RAISE EXCEPTION 'Source changed during review' USING ERRCODE='55000'; END IF;
 event:=CASE decision WHEN 'APPROVED' THEN 'publication.approved' ELSE 'publication.rejected' END;
 ELSIF decision='WITHDRAWN' AND row.status NOT IN ('WITHDRAWN') THEN event:='publication.withdrawn';
 ELSE RAISE EXCEPTION 'Publication transition unavailable' USING ERRCODE='55000'; END IF;
 UPDATE public.knowledge_publications SET status=decision,
 reviewer_membership_id=CASE WHEN decision IN ('APPROVED','REJECTED') THEN member ELSE reviewer_membership_id END,
 reviewed_at=CASE WHEN decision IN ('APPROVED','REJECTED') THEN clock_timestamp() ELSE reviewed_at END,
 approved_fingerprint=CASE WHEN decision='APPROVED' THEN fingerprint ELSE approved_fingerprint END,
 withdrawn_at=CASE WHEN decision='WITHDRAWN' THEN clock_timestamp() ELSE withdrawn_at END,
 sanitized_text=CASE WHEN decision='WITHDRAWN' THEN '' ELSE sanitized_text END,redactions=CASE WHEN decision='WITHDRAWN' THEN '[]'::jsonb ELSE redactions END,
 lease_token=CASE WHEN decision='WITHDRAWN' THEN NULL ELSE lease_token END,lease_until=CASE WHEN decision='WITHDRAWN' THEN NULL ELSE lease_until END WHERE id=p;
 IF decision='WITHDRAWN' AND row.derivative_document_id IS NOT NULL AND NOT public.vaartiva_knowledge_held(row.derivative_document_id) THEN
 UPDATE public.knowledge_documents SET deleted_at=clock_timestamp(),title='Withdrawn publication' WHERE id=row.derivative_document_id AND deleted_at IS NULL;
 END IF;
 SELECT * INTO destination FROM public.knowledge_scopes WHERE id=row.destination_scope_id;
 PERFORM public.vaartiva_emit_activity(row.workspace_id,destination.meeting_id,NULL,public.vaartiva_registered_user_id(),event,'publication',p,CASE WHEN decision IN ('WITHDRAWN','IN_REVIEW') THEN NULL ELSE row.creator_membership_id END,'publication:'||p::text||':'||decision);
 INSERT INTO public.access_audits(workspace_id,actor_user_id,actor_membership_id,action,target_type,target_id,request_id,resulting_value)
 VALUES(row.workspace_id,public.vaartiva_registered_user_id(),member,event,'knowledge_publication',p,COALESCE(NULLIF(current_setting('vaartiva.request_id',true),'')::uuid,gen_random_uuid()),row.fingerprint);
 RETURN true;
END $$;
CREATE FUNCTION vaartiva_claim_publication(p_quota bigint DEFAULT 104857600) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE row public.knowledge_publications; doc uuid; ver uuid; actor uuid; token uuid; hash text;
BEGIN
 UPDATE public.knowledge_publications SET status='FAILED',failure_code='RETRY_EXHAUSTED',lease_token=NULL,lease_until=NULL WHERE status='PROCESSING' AND lease_until<=clock_timestamp() AND attempts>=3;
 SELECT * INTO row FROM public.knowledge_publications WHERE attempts<3 AND (status='APPROVED' OR (status='PROCESSING' AND lease_until<=clock_timestamp())) ORDER BY created_at,id FOR UPDATE SKIP LOCKED LIMIT 1;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF NOT public.vaartiva_publication_authorized(row,row.creator_membership_id) OR NOT public.vaartiva_publication_authorized(row,row.reviewer_membership_id)
 OR NOT EXISTS(SELECT 1 FROM public.knowledge_documents d JOIN public.knowledge_document_versions v ON v.id=d.active_version_id WHERE d.id=row.source_document_id AND v.id=row.source_head_version_id AND v.published_run_id=row.source_head_run_id) THEN
 UPDATE public.knowledge_publications SET status='FAILED',failure_code='PERMISSION_OR_SOURCE_CHANGED',lease_token=NULL,lease_until=NULL WHERE id=row.id; RETURN jsonb_build_object('blocked',true); END IF;
 hash:=encode(sha256(convert_to(row.sanitized_text,'UTF8')),'hex');
 IF row.derivative_document_id IS NULL THEN
 PERFORM pg_advisory_xact_lock(hashtextextended('file-quota:'||row.workspace_id::text,0));
 IF p_quota IS NULL OR p_quota NOT BETWEEN 1048576 AND 10737418240 OR
 (SELECT COALESCE(sum(size_bytes),0) FROM public.knowledge_document_versions v JOIN public.knowledge_documents d ON d.id=v.document_id JOIN public.knowledge_scopes s ON s.id=d.scope_id WHERE s.workspace_id=row.workspace_id AND v.cleaned_at IS NULL)
 +(SELECT COALESCE(sum(size_bytes),0) FROM public.workspace_files WHERE workspace_id=row.workspace_id AND status<>'DELETED')+octet_length(row.sanitized_text)>p_quota OR
 (SELECT count(*) FROM public.knowledge_documents WHERE scope_id=row.destination_scope_id AND deleted_at IS NULL)>=1000 THEN
 UPDATE public.knowledge_publications SET status='FAILED',failure_code='STORAGE_QUOTA' WHERE id=row.id; RETURN jsonb_build_object('blocked',true); END IF;
 doc:=gen_random_uuid();ver:=gen_random_uuid();
 SELECT user_id INTO actor FROM public.workspace_members WHERE id=row.creator_membership_id;
 INSERT INTO public.knowledge_documents(id,scope_id,title) VALUES(doc,row.destination_scope_id,row.title);
 INSERT INTO public.knowledge_document_versions(id,document_id,number,uploader_user_id,display_name,content_type,size_bytes,sha256,staging_key,object_key,request_id,request_digest,expires_at)
 VALUES(ver,doc,1,actor,'publication.txt','text/plain',octet_length(row.sanitized_text),hash,'knowledge/staging/'||ver::text,'knowledge/verified/'||ver::text,row.id,row.fingerprint,clock_timestamp()+interval '1 minute');
 ELSE doc:=row.derivative_document_id;ver:=row.derivative_version_id; END IF;
 token:=gen_random_uuid();
 UPDATE public.knowledge_publications SET status='PROCESSING',derivative_document_id=doc,derivative_version_id=ver,lease_token=token,lease_until=clock_timestamp()+interval '2 minutes',attempts=attempts+1 WHERE id=row.id;
 RETURN jsonb_build_object('id',row.id,'leaseToken',token,'text',row.sanitized_text,'versionId',ver,'objectKey','knowledge/verified/'||ver::text,'sha256',hash,'sizeBytes',octet_length(row.sanitized_text),'config',row.processing_config,'configHash',row.processing_config_hash);
END $$;
CREATE FUNCTION vaartiva_complete_publication_snapshot(p uuid,token uuid,p_config jsonb,p_config_hash text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE row public.knowledge_publications;
BEGIN
 SELECT * INTO row FROM public.knowledge_publications WHERE id=p FOR UPDATE;
 IF p_config IS DISTINCT FROM row.processing_config OR p_config_hash IS DISTINCT FROM row.processing_config_hash OR row.status<>'PROCESSING' OR row.lease_token IS DISTINCT FROM token OR row.lease_until<=clock_timestamp() OR NOT public.vaartiva_publication_authorized(row,row.creator_membership_id) OR NOT public.vaartiva_publication_authorized(row,row.reviewer_membership_id) THEN RETURN false; END IF;
 UPDATE public.knowledge_document_versions SET status='QUARANTINED' WHERE id=row.derivative_version_id AND status='UPLOAD_PENDING';
 INSERT INTO public.knowledge_ingestion_runs(version_id,config,config_hash) VALUES(row.derivative_version_id,p_config,p_config_hash) ON CONFLICT(version_id,config_hash) DO NOTHING;
 -- Durable ingestion now owns retries; no publication dispatcher lease remains active.
 UPDATE public.knowledge_publications SET lease_token=NULL,lease_until=NULL WHERE id=p;
 RETURN true;
END $$;
CREATE FUNCTION vaartiva_publication_ready() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE row public.knowledge_publications; destination public.knowledge_scopes; actor uuid;
BEGIN
 SELECT * INTO row FROM public.knowledge_publications WHERE derivative_document_id=NEW.id FOR UPDATE;
 IF NOT FOUND OR row.status<>'PROCESSING' OR NEW.active_version_id IS DISTINCT FROM row.derivative_version_id THEN RETURN NEW; END IF;
 IF NOT public.vaartiva_publication_authorized(row,row.creator_membership_id) OR NOT public.vaartiva_publication_authorized(row,row.reviewer_membership_id) OR NOT EXISTS(SELECT 1 FROM public.knowledge_documents d JOIN public.knowledge_document_versions v ON v.id=d.active_version_id WHERE d.id=row.source_document_id AND v.id=row.source_head_version_id AND v.published_run_id=row.source_head_run_id) THEN UPDATE public.knowledge_publications SET status='FAILED',failure_code='PERMISSION_CHANGED' WHERE id=row.id; RETURN NEW; END IF;
 UPDATE public.knowledge_publications SET status='PUBLISHED',published_at=clock_timestamp(),lease_token=NULL,lease_until=NULL WHERE id=row.id;
 SELECT * INTO destination FROM public.knowledge_scopes WHERE id=row.destination_scope_id;
 SELECT user_id INTO actor FROM public.workspace_members WHERE id=row.creator_membership_id;
 PERFORM public.vaartiva_emit_activity(row.workspace_id,destination.meeting_id,NULL,actor,'knowledge.published','knowledge',NEW.id,NULL,'publication:'||row.id::text||':PUBLISHED');
 INSERT INTO public.access_audits(workspace_id,actor_user_id,action,target_type,target_id,request_id,resulting_value) VALUES(row.workspace_id,actor,'publication.activated','knowledge_publication',row.id,row.id,row.fingerprint);
 RETURN NEW;
END $$;
CREATE TRIGGER publication_ready AFTER UPDATE OF active_version_id ON knowledge_documents FOR EACH ROW EXECUTE FUNCTION vaartiva_publication_ready();
CREATE FUNCTION vaartiva_publication_source_deleted() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE p public.knowledge_publications;
BEGIN
 IF NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL THEN
 FOR p IN SELECT * FROM public.knowledge_publications WHERE source_document_id=NEW.id AND status<>'WITHDRAWN' LOOP
 UPDATE public.knowledge_publications SET status='WITHDRAWN',withdrawn_at=clock_timestamp(),sanitized_text='',redactions='[]'::jsonb,lease_token=NULL,lease_until=NULL WHERE id=p.id;
 IF p.derivative_document_id IS NOT NULL AND NOT public.vaartiva_knowledge_held(p.derivative_document_id) THEN UPDATE public.knowledge_documents SET deleted_at=clock_timestamp(),title='Withdrawn publication' WHERE id=p.derivative_document_id AND deleted_at IS NULL; END IF;
 END LOOP;
 END IF; RETURN NEW;
END $$;
CREATE TRIGGER publication_source_deleted AFTER UPDATE OF deleted_at ON knowledge_documents FOR EACH ROW EXECUTE FUNCTION vaartiva_publication_source_deleted();
REVOKE ALL ON FUNCTION vaartiva_scope_manager(uuid,uuid),vaartiva_publication_authorized(public.knowledge_publications,uuid),vaartiva_can_manage_publication(uuid),vaartiva_publication_guard(),vaartiva_transition_publication(uuid,text,text),vaartiva_claim_publication(bigint),vaartiva_complete_publication_snapshot(uuid,uuid,jsonb,text),vaartiva_publication_ready(),vaartiva_publication_source_deleted() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_can_manage_publication(uuid),vaartiva_transition_publication(uuid,text,text) TO vaartiva_app;
GRANT EXECUTE ON FUNCTION vaartiva_claim_publication(bigint),vaartiva_complete_publication_snapshot(uuid,uuid,jsonb,text) TO vaartiva_privacy;
CREATE OR REPLACE FUNCTION vaartiva_activity_visible(a public.collaboration_activities,u uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE member uuid; s public.knowledge_scopes;
BEGIN
 IF a.resource_type='invitation' THEN RETURN EXISTS(SELECT 1 FROM public.workspace_invitations i JOIN public.users x ON lower(x.email)=lower(i.email) AND x.lifecycle_state='ACTIVE' JOIN public.workspaces w ON w.id=i.workspace_id AND w.closed_at IS NULL WHERE i.id=a.resource_id AND x.id=u AND i.status='PENDING' AND i.expires_at>clock_timestamp()); END IF;
 SELECT m.id INTO member FROM public.workspace_members m JOIN public.workspaces w ON w.id=m.workspace_id
 JOIN public.users x ON x.id=m.user_id WHERE m.workspace_id=a.workspace_id AND m.user_id=u
 AND m.removed_at IS NULL AND w.closed_at IS NULL AND x.lifecycle_state='ACTIVE';
 IF member IS NULL THEN RETURN false; END IF;
 IF a.recipient_membership_id IS NOT NULL AND member<>a.recipient_membership_id THEN RETURN false; END IF;
 IF a.meeting_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.meeting_participants p WHERE p.meeting_id=a.meeting_id AND p.workspace_member_id=member) THEN RETURN false; END IF;
 CASE a.resource_type
 WHEN 'task' THEN RETURN EXISTS(SELECT 1 FROM public.workspace_tasks t WHERE t.id=a.resource_id AND t.workspace_id=a.workspace_id AND t.archived_at IS NULL);
 WHEN 'file' THEN RETURN EXISTS(SELECT 1 FROM public.workspace_files f WHERE f.id=a.resource_id AND f.status='READY');
 WHEN 'comment','mention' THEN RETURN EXISTS(SELECT 1 FROM public.file_comments c JOIN public.workspace_files f ON f.id=c.file_id WHERE c.id=a.resource_id AND c.deleted_at IS NULL AND f.status='READY');
 WHEN 'agenda' THEN RETURN EXISTS(SELECT 1 FROM public.agenda_items i WHERE i.id=a.resource_id);
 WHEN 'decision' THEN RETURN EXISTS(SELECT 1 FROM public.meeting_decisions d WHERE d.id=a.resource_id);
 WHEN 'poll' THEN RETURN EXISTS(SELECT 1 FROM public.meeting_polls p WHERE p.id=a.resource_id AND p.status<>'DRAFT');
 WHEN 'invitation' THEN RETURN EXISTS(SELECT 1 FROM public.workspace_invitations i JOIN public.users x ON lower(x.email)=lower(i.email) WHERE i.id=a.resource_id AND x.id=u AND i.status='PENDING' AND i.expires_at>clock_timestamp());
 WHEN 'knowledge' THEN
 SELECT k.* INTO s FROM public.knowledge_documents d JOIN public.knowledge_scopes k ON k.id=d.scope_id WHERE d.id=a.resource_id AND d.deleted_at IS NULL AND NOT EXISTS(SELECT 1 FROM public.knowledge_publications p WHERE p.derivative_document_id=d.id AND p.status<>'PUBLISHED');
 IF NOT FOUND THEN SELECT * INTO s FROM public.knowledge_scopes WHERE id=a.resource_id; END IF;
 IF s.id IS NULL THEN RETURN false; END IF;
 RETURN CASE s.visibility
 WHEN 'PRIVATE' THEN EXISTS(SELECT 1 FROM public.workspace_members m WHERE m.id=s.owner_membership_id AND m.removed_at IS NULL) AND
 (s.owner_membership_id=member OR EXISTS(SELECT 1 FROM public.knowledge_access_grants g WHERE g.scope_id=s.id AND g.membership_id=member))
 WHEN 'ORGANIZATION' THEN true
 WHEN 'MEETING' THEN EXISTS(SELECT 1 FROM public.meeting_participants p WHERE p.meeting_id=s.meeting_id AND p.workspace_member_id=member)
 ELSE false END;
 WHEN 'publication' THEN RETURN EXISTS(SELECT 1 FROM public.knowledge_publications p JOIN public.knowledge_scopes scope ON scope.id=p.destination_scope_id WHERE p.id=a.resource_id AND CASE WHEN a.event_type='publication.withdrawn' THEN scope.visibility='ORGANIZATION' OR (scope.visibility='MEETING' AND EXISTS(SELECT 1 FROM public.meeting_participants participant WHERE participant.meeting_id=scope.meeting_id AND participant.workspace_member_id=member)) ELSE public.vaartiva_publication_authorized(p,member) END);
 ELSE RETURN true;
 END CASE;
END $$;


CREATE FUNCTION vaartiva_fail_publication_snapshot(p uuid,token uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN UPDATE public.knowledge_publications SET failure_code='STORAGE_FAILURE' WHERE id=p AND status='PROCESSING' AND lease_token=token AND lease_until>clock_timestamp(); RETURN FOUND; END $$;
CREATE FUNCTION vaartiva_publication_version_failed() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN IF NEW.status IN ('FAILED','REJECTED') THEN UPDATE public.knowledge_publications SET status='FAILED',failure_code='INGESTION_FAILED',lease_token=NULL,lease_until=NULL WHERE derivative_version_id=NEW.id AND status='PROCESSING'; END IF; RETURN NEW; END $$;
CREATE TRIGGER publication_version_failed AFTER UPDATE OF status ON knowledge_document_versions FOR EACH ROW EXECUTE FUNCTION vaartiva_publication_version_failed();
REVOKE ALL ON FUNCTION vaartiva_fail_publication_snapshot(uuid,uuid),vaartiva_publication_version_failed() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_fail_publication_snapshot(uuid,uuid) TO vaartiva_privacy;
ALTER FUNCTION vaartiva_embedding_eligible(uuid,text) RENAME TO vaartiva_embedding_source_eligible;
REVOKE ALL ON FUNCTION vaartiva_embedding_source_eligible(uuid,text) FROM vaartiva_app;
CREATE FUNCTION vaartiva_embedding_eligible(r uuid,c text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT public.vaartiva_embedding_source_eligible(r,c) AND NOT EXISTS(
 SELECT 1 FROM public.knowledge_ingestion_runs run JOIN public.knowledge_document_versions v ON v.id=run.version_id
 JOIN public.knowledge_publications p ON p.derivative_document_id=v.document_id WHERE run.id=r AND p.status<>'PUBLISHED')
$$;
REVOKE ALL ON FUNCTION vaartiva_embedding_eligible(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_embedding_eligible(uuid,text) TO vaartiva_app;
-- PostgreSQL SQL-function dependencies bind to function OIDs. Replace the vector
-- policy explicitly after wrapping eligibility, so held withdrawals are excluded.
DROP POLICY embedding_vector_read ON knowledge_embeddings;
CREATE POLICY embedding_vector_read ON knowledge_embeddings FOR SELECT TO vaartiva_app USING(public.vaartiva_knowledge_run_access(run_id) AND public.vaartiva_embedding_eligible(run_id,configuration_id));
CREATE FUNCTION vaartiva_publication_withdrawal_cleanup() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.status='WITHDRAWN' AND OLD.status<>'WITHDRAWN' AND NEW.derivative_document_id IS NOT NULL THEN
 UPDATE public.knowledge_embedding_jobs SET status='CANCELLED',lease_token=NULL,lease_until=NULL
 WHERE run_id IN(SELECT r.id FROM public.knowledge_ingestion_runs r JOIN public.knowledge_document_versions v ON v.id=r.version_id WHERE v.document_id=NEW.derivative_document_id);
 -- Retention holds keep derived bytes restricted; unheld data follows normal cleanup.
 IF NOT public.vaartiva_knowledge_held(NEW.derivative_document_id) THEN
 DELETE FROM public.knowledge_embeddings WHERE run_id IN(SELECT r.id FROM public.knowledge_ingestion_runs r JOIN public.knowledge_document_versions v ON v.id=r.version_id WHERE v.document_id=NEW.derivative_document_id);
 END IF;
 END IF; RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION vaartiva_publication_withdrawal_cleanup() FROM PUBLIC;
CREATE TRIGGER publication_withdrawal_cleanup AFTER UPDATE OF status ON knowledge_publications FOR EACH ROW EXECUTE FUNCTION vaartiva_publication_withdrawal_cleanup();
CREATE FUNCTION vaartiva_publication_hold_released() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.category='KNOWLEDGE_DOCUMENT' AND OLD.released_at IS NULL AND NEW.released_at IS NOT NULL
 AND NOT public.vaartiva_knowledge_held(NEW.resource_id) AND EXISTS(
 SELECT 1 FROM public.knowledge_publications p WHERE p.derivative_document_id=NEW.resource_id AND p.status='WITHDRAWN') THEN
 UPDATE public.knowledge_documents SET deleted_at=clock_timestamp(),title='Withdrawn publication' WHERE id=NEW.resource_id AND deleted_at IS NULL;
 END IF; RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION vaartiva_publication_hold_released() FROM PUBLIC;
CREATE TRIGGER publication_hold_released AFTER UPDATE OF released_at ON retention_holds FOR EACH ROW EXECUTE FUNCTION vaartiva_publication_hold_released();
CREATE FUNCTION vaartiva_published_document_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.title IS DISTINCT FROM OLD.title AND NEW.deleted_at IS NULL AND EXISTS(SELECT 1 FROM public.knowledge_publications WHERE derivative_document_id=OLD.id) THEN
 RAISE EXCEPTION 'Published title requires a new reviewed publication' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION vaartiva_published_document_guard() FROM PUBLIC;
CREATE TRIGGER published_document_guard BEFORE UPDATE ON knowledge_documents FOR EACH ROW EXECUTE FUNCTION vaartiva_published_document_guard();
ALTER FUNCTION vaartiva_retry_knowledge(uuid,jsonb,text) RENAME TO vaartiva_retry_source_knowledge;
REVOKE ALL ON FUNCTION vaartiva_retry_source_knowledge(uuid,jsonb,text) FROM vaartiva_app;
CREATE FUNCTION vaartiva_retry_knowledge(v uuid,c jsonb,h text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM public.knowledge_publications p JOIN public.knowledge_document_versions ver ON ver.document_id=p.derivative_document_id WHERE ver.id=v) THEN
 RAISE EXCEPTION 'Publication processing requires a new reviewed revision' USING ERRCODE='42501'; END IF;
 RETURN public.vaartiva_retry_source_knowledge(v,c,h);
END $$;
REVOKE ALL ON FUNCTION vaartiva_retry_knowledge(uuid,jsonb,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_retry_knowledge(uuid,jsonb,text) TO vaartiva_app;
CREATE FUNCTION vaartiva_publication_derivative_deleted() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL THEN
 UPDATE public.knowledge_publications SET status='WITHDRAWN',withdrawn_at=clock_timestamp(),sanitized_text='',redactions='[]'::jsonb,lease_token=NULL,lease_until=NULL WHERE derivative_document_id=NEW.id AND status<>'WITHDRAWN';
 END IF; RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION vaartiva_publication_derivative_deleted() FROM PUBLIC;
CREATE TRIGGER publication_derivative_deleted AFTER UPDATE OF deleted_at ON knowledge_documents FOR EACH ROW EXECUTE FUNCTION vaartiva_publication_derivative_deleted();
COMMIT;

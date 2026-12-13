BEGIN;
-- CreateTable
CREATE TABLE "knowledge_scopes" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "workspace_id" UUID NOT NULL,
    "owner_membership_id" UUID NOT NULL,
    "meeting_id" UUID,
    "visibility" VARCHAR(16) NOT NULL,
    "sensitivity" VARCHAR(16) NOT NULL DEFAULT 'CONFIDENTIAL',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "knowledge_scopes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "knowledge_access_grants" (
    "scope_id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "permission" VARCHAR(8) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "knowledge_access_grants_pkey" PRIMARY KEY ("scope_id","membership_id")
);

-- CreateTable
CREATE TABLE "knowledge_documents" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "scope_id" UUID NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "next_number" INTEGER NOT NULL DEFAULT 1,
    "active_version_id" UUID,
    "deleted_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "knowledge_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "knowledge_document_versions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "document_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "uploader_user_id" UUID NOT NULL,
    "display_name" VARCHAR(200) NOT NULL,
    "content_type" VARCHAR(100) NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "sha256" VARCHAR(64) NOT NULL,
    "staging_key" VARCHAR(250) NOT NULL,
    "object_key" VARCHAR(250) NOT NULL,
    "request_id" UUID NOT NULL,
    "request_digest" VARCHAR(64) NOT NULL,
    "status" VARCHAR(16) NOT NULL DEFAULT 'UPLOAD_PENDING',
    "scan_status" VARCHAR(16) NOT NULL DEFAULT 'PENDING',
    "published_run_id" UUID,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "staging_cleaned_at" TIMESTAMPTZ(6),
    "cleaned_at" TIMESTAMPTZ(6),
    "cleanup_lease" UUID,
    "cleanup_until" TIMESTAMPTZ(6),
    "cleanup_attempts" INTEGER NOT NULL DEFAULT 0,
    "cleanup_after" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "knowledge_document_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "knowledge_ingestion_runs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "version_id" UUID NOT NULL,
    "config_hash" VARCHAR(64) NOT NULL,
    "config" JSONB NOT NULL,
    "status" VARCHAR(16) NOT NULL DEFAULT 'QUEUED',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lease_token" UUID,
    "lease_until" TIMESTAMPTZ(6),
    "next_attempt_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "failure_code" VARCHAR(40),
    "blocks" JSONB,
    "result_hash" VARCHAR(64),
    "completed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "knowledge_ingestion_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "knowledge_chunks" (
    "run_id" UUID NOT NULL,
    "index" INTEGER NOT NULL,
    "content_hash" VARCHAR(64) NOT NULL,
    "text" TEXT NOT NULL,
    "spans" JSONB NOT NULL,

    CONSTRAINT "knowledge_chunks_pkey" PRIMARY KEY ("run_id","index")
);

-- CreateIndex
CREATE INDEX "knowledge_scopes_list_idx" ON "knowledge_scopes"("workspace_id", "visibility");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_scopes_tenant_uq" ON "knowledge_scopes"("workspace_id", "id");

-- CreateIndex
CREATE INDEX "knowledge_grants_member_idx" ON "knowledge_access_grants"("membership_id");

-- CreateIndex
CREATE INDEX "knowledge_documents_list_idx" ON "knowledge_documents"("scope_id", "created_at", "id");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_versions_staging_uq" ON "knowledge_document_versions"("staging_key");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_versions_object_uq" ON "knowledge_document_versions"("object_key");

-- CreateIndex
CREATE INDEX "knowledge_versions_cleanup_idx" ON "knowledge_document_versions"("status", "expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_versions_document_uq" ON "knowledge_document_versions"("document_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_versions_number_uq" ON "knowledge_document_versions"("document_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_versions_request_uq" ON "knowledge_document_versions"("document_id", "request_id");

-- CreateIndex
CREATE INDEX "knowledge_runs_queue_idx" ON "knowledge_ingestion_runs"("status", "next_attempt_at", "lease_until");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_runs_version_uq" ON "knowledge_ingestion_runs"("version_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_runs_config_uq" ON "knowledge_ingestion_runs"("version_id", "config_hash");

-- AddForeignKey
ALTER TABLE "knowledge_scopes" ADD CONSTRAINT "knowledge_scopes_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "knowledge_scopes" ADD CONSTRAINT "knowledge_scopes_owner_fk" FOREIGN KEY ("workspace_id", "owner_membership_id") REFERENCES "workspace_members"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "knowledge_scopes" ADD CONSTRAINT "knowledge_scopes_meeting_fk" FOREIGN KEY ("workspace_id", "meeting_id") REFERENCES "meetings"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "knowledge_access_grants" ADD CONSTRAINT "knowledge_grants_scope_fk" FOREIGN KEY ("workspace_id", "scope_id") REFERENCES "knowledge_scopes"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "knowledge_access_grants" ADD CONSTRAINT "knowledge_grants_member_fk" FOREIGN KEY ("workspace_id", "membership_id") REFERENCES "workspace_members"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "knowledge_documents" ADD CONSTRAINT "knowledge_documents_scope_fk" FOREIGN KEY ("scope_id") REFERENCES "knowledge_scopes"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "knowledge_documents" ADD CONSTRAINT "knowledge_documents_active_fk" FOREIGN KEY ("id", "active_version_id") REFERENCES "knowledge_document_versions"("document_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "knowledge_document_versions" ADD CONSTRAINT "knowledge_versions_document_fk" FOREIGN KEY ("document_id") REFERENCES "knowledge_documents"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "knowledge_document_versions" ADD CONSTRAINT "knowledge_versions_published_fk" FOREIGN KEY ("id", "published_run_id") REFERENCES "knowledge_ingestion_runs"("version_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "knowledge_ingestion_runs" ADD CONSTRAINT "knowledge_runs_version_fk" FOREIGN KEY ("version_id") REFERENCES "knowledge_document_versions"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "knowledge_chunks" ADD CONSTRAINT "knowledge_chunks_run_fk" FOREIGN KEY ("run_id") REFERENCES "knowledge_ingestion_runs"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

ALTER TABLE knowledge_document_versions ADD CONSTRAINT knowledge_versions_uploader_fk FOREIGN KEY(uploader_user_id) REFERENCES users(id) ON DELETE RESTRICT ON UPDATE NO ACTION;

-- Knowledge uses current membership and source ACLs, never an organization-admin
-- override for PRIVATE content. Owner helpers avoid recursive RLS evaluation.
ALTER TABLE knowledge_scopes ADD CONSTRAINT knowledge_scope_shape_ck CHECK (
 sensitivity='CONFIDENTIAL' AND ((visibility IN ('PRIVATE','ORGANIZATION') AND meeting_id IS NULL) OR (visibility='MEETING' AND meeting_id IS NOT NULL)));
ALTER TABLE knowledge_access_grants ADD CONSTRAINT knowledge_grant_permission_ck CHECK(permission IN ('READ','WRITE'));
ALTER TABLE knowledge_documents ADD CONSTRAINT knowledge_document_shape_ck CHECK(length(btrim(title)) BETWEEN 1 AND 200 AND next_number>0);
ALTER TABLE knowledge_document_versions ADD CONSTRAINT knowledge_version_shape_ck CHECK (
 number>0 AND length(btrim(display_name)) BETWEEN 1 AND 200 AND expires_at>created_at AND expires_at<=created_at+interval '15 minutes' AND size_bytes BETWEEN 1 AND 20971520 AND sha256 ~ '^[a-f0-9]{64}$' AND request_digest ~ '^[a-f0-9]{64}$'
 AND content_type IN ('text/plain','text/markdown','application/pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document')
 AND status IN ('UPLOAD_PENDING','QUARANTINED','READY','FAILED','REJECTED','EXPIRED')
 AND scan_status IN ('PENDING','CLEAN','INFECTED')
 AND staging_key=('knowledge/staging/'||id::text) AND object_key=('knowledge/verified/'||id::text)
 AND (status<>'READY' OR (scan_status='CLEAN' AND published_run_id IS NOT NULL)));
ALTER TABLE knowledge_ingestion_runs ADD CONSTRAINT knowledge_run_shape_ck CHECK (
 config_hash ~ '^[a-f0-9]{64}$' AND attempts BETWEEN 0 AND 3
 AND status IN ('QUEUED','PROCESSING','READY','FAILED','REJECTED','CANCELLED')
 AND ((lease_token IS NULL)=(lease_until IS NULL))
 AND (status<>'READY' OR (blocks IS NOT NULL AND result_hash ~ '^[a-f0-9]{64}$' AND completed_at IS NOT NULL)));
ALTER TABLE knowledge_chunks ADD CONSTRAINT knowledge_chunk_shape_ck CHECK (index>=0 AND length(btrim(text))>0 AND length(text)<=10000 AND content_hash ~ '^[a-f0-9]{64}$' AND jsonb_typeof(spans)='array');

CREATE FUNCTION vaartiva_knowledge_access(s uuid,operation text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT operation IN ('read','write','manage') AND EXISTS(
 SELECT 1 FROM public.knowledge_scopes k
 JOIN public.workspaces w ON w.id=k.workspace_id AND w.closed_at IS NULL
 JOIN public.workspace_members m ON m.workspace_id=k.workspace_id AND m.user_id=public.vaartiva_registered_user_id() AND m.removed_at IS NULL
 JOIN public.workspace_members owner ON owner.id=k.owner_membership_id
 WHERE k.id=s AND CASE k.visibility
 WHEN 'PRIVATE' THEN owner.removed_at IS NULL AND (m.id=k.owner_membership_id OR (operation<>'manage' AND EXISTS(
  SELECT 1 FROM public.knowledge_access_grants g WHERE g.scope_id=k.id AND g.membership_id=m.id AND (g.permission='WRITE' OR operation='read'))))
 WHEN 'ORGANIZATION' THEN w.type='ORGANIZATION' AND (operation<>'manage' OR m.role IN ('OWNER','ADMIN'))
 WHEN 'MEETING' THEN public.vaartiva_meeting_role(k.meeting_id) IS NOT NULL AND (operation<>'manage' OR public.vaartiva_meeting_role(k.meeting_id) IN ('HOST','CO_HOST'))
 ELSE false END)
$$;
CREATE FUNCTION vaartiva_knowledge_document_access(d uuid,operation text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.knowledge_documents x WHERE x.id=d AND x.deleted_at IS NULL AND public.vaartiva_knowledge_access(x.scope_id,operation))
$$;
CREATE FUNCTION vaartiva_knowledge_version_access(v uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.knowledge_document_versions x WHERE x.id=v AND public.vaartiva_knowledge_document_access(x.document_id,'read'))
$$;
CREATE FUNCTION vaartiva_knowledge_run_access(r uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.knowledge_ingestion_runs x WHERE x.id=r AND public.vaartiva_knowledge_version_access(x.version_id))
$$;
REVOKE ALL ON FUNCTION vaartiva_knowledge_access(uuid,text),vaartiva_knowledge_document_access(uuid,text),vaartiva_knowledge_version_access(uuid),vaartiva_knowledge_run_access(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_knowledge_access(uuid,text),vaartiva_knowledge_document_access(uuid,text),vaartiva_knowledge_version_access(uuid),vaartiva_knowledge_run_access(uuid) TO vaartiva_app;

ALTER TABLE knowledge_scopes ENABLE ROW LEVEL SECURITY;
ALTER TABLE knowledge_access_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE knowledge_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE knowledge_document_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE knowledge_ingestion_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE knowledge_chunks ENABLE ROW LEVEL SECURITY;
GRANT SELECT,INSERT ON knowledge_scopes,knowledge_documents,knowledge_document_versions TO vaartiva_app;
GRANT SELECT,INSERT,DELETE ON knowledge_access_grants TO vaartiva_app;
GRANT UPDATE(permission) ON knowledge_access_grants TO vaartiva_app;
GRANT UPDATE(title,deleted_at) ON knowledge_documents TO vaartiva_app;
GRANT SELECT ON knowledge_ingestion_runs,knowledge_chunks TO vaartiva_app;
CREATE POLICY knowledge_scope_read ON knowledge_scopes FOR SELECT TO vaartiva_app USING(public.vaartiva_knowledge_access(id,'read') OR
 (visibility='PRIVATE' AND EXISTS(SELECT 1 FROM public.workspace_members m JOIN public.workspaces w ON w.id=m.workspace_id WHERE m.id=owner_membership_id AND m.user_id=public.vaartiva_registered_user_id() AND m.removed_at IS NULL AND w.closed_at IS NULL)) OR
 (visibility='ORGANIZATION' AND public.vaartiva_can_read_task_scope(workspace_id,NULL)) OR
 (visibility='MEETING' AND public.vaartiva_can_read_task_scope(workspace_id,meeting_id)));
CREATE POLICY knowledge_scope_create ON knowledge_scopes FOR INSERT TO vaartiva_app WITH CHECK(
 EXISTS(SELECT 1 FROM public.workspace_members m JOIN public.workspaces w ON w.id=m.workspace_id WHERE m.id=owner_membership_id AND m.workspace_id=knowledge_scopes.workspace_id AND m.user_id=public.vaartiva_registered_user_id() AND m.removed_at IS NULL AND w.closed_at IS NULL AND
 (visibility='PRIVATE' OR (visibility='ORGANIZATION' AND w.type='ORGANIZATION' AND m.role IN ('OWNER','ADMIN')) OR (visibility='MEETING' AND public.vaartiva_meeting_role(meeting_id) IN ('HOST','CO_HOST')))));
CREATE POLICY knowledge_grant_read ON knowledge_access_grants FOR SELECT TO vaartiva_app USING(public.vaartiva_knowledge_access(scope_id,'manage') OR membership_id IN (SELECT id FROM public.workspace_members WHERE user_id=public.vaartiva_registered_user_id() AND removed_at IS NULL));
CREATE POLICY knowledge_grant_create ON knowledge_access_grants FOR INSERT TO vaartiva_app WITH CHECK(public.vaartiva_knowledge_access(scope_id,'manage') AND EXISTS(SELECT 1 FROM public.knowledge_scopes s WHERE s.id=scope_id AND s.visibility='PRIVATE') AND EXISTS(SELECT 1 FROM public.workspace_members m WHERE m.id=membership_id AND m.removed_at IS NULL));
CREATE POLICY knowledge_grant_change ON knowledge_access_grants FOR UPDATE TO vaartiva_app USING(public.vaartiva_knowledge_access(scope_id,'manage')) WITH CHECK(public.vaartiva_knowledge_access(scope_id,'manage'));
CREATE POLICY knowledge_grant_delete ON knowledge_access_grants FOR DELETE TO vaartiva_app USING(public.vaartiva_knowledge_access(scope_id,'manage'));
CREATE POLICY knowledge_document_read ON knowledge_documents FOR SELECT TO vaartiva_app USING(deleted_at IS NULL AND public.vaartiva_knowledge_access(scope_id,'read'));
CREATE POLICY knowledge_document_create ON knowledge_documents FOR INSERT TO vaartiva_app WITH CHECK(public.vaartiva_knowledge_access(scope_id,'write') AND deleted_at IS NULL AND active_version_id IS NULL AND next_number=1);
CREATE POLICY knowledge_document_change ON knowledge_documents FOR UPDATE TO vaartiva_app USING(public.vaartiva_knowledge_document_access(id,'manage')) WITH CHECK(public.vaartiva_knowledge_access(scope_id,'manage'));
CREATE POLICY knowledge_version_read ON knowledge_document_versions FOR SELECT TO vaartiva_app USING(public.vaartiva_knowledge_document_access(document_id,'read'));
CREATE POLICY knowledge_version_create ON knowledge_document_versions FOR INSERT TO vaartiva_app WITH CHECK(public.vaartiva_knowledge_document_access(document_id,'write') AND uploader_user_id=public.vaartiva_registered_user_id() AND status='UPLOAD_PENDING' AND scan_status='PENDING' AND published_run_id IS NULL AND cleaned_at IS NULL AND staging_cleaned_at IS NULL AND cleanup_lease IS NULL AND cleanup_until IS NULL AND cleanup_attempts=0);
CREATE POLICY knowledge_run_read ON knowledge_ingestion_runs FOR SELECT TO vaartiva_app USING(public.vaartiva_knowledge_version_access(version_id));
CREATE POLICY knowledge_chunk_read ON knowledge_chunks FOR SELECT TO vaartiva_app USING(public.vaartiva_knowledge_run_access(run_id) AND EXISTS(SELECT 1 FROM public.knowledge_ingestion_runs r WHERE r.id=run_id AND r.status='READY'));

-- Number allocation locks the logical document, including inserts made outside HTTP.
CREATE FUNCTION vaartiva_knowledge_version_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE n integer;
BEGIN
 IF TG_OP='INSERT' THEN
  SELECT next_number INTO n FROM public.knowledge_documents WHERE id=NEW.document_id AND deleted_at IS NULL FOR UPDATE;
  IF n IS NULL OR NEW.number<>n THEN RAISE EXCEPTION 'Version allocation conflict' USING ERRCODE='23514'; END IF;
  UPDATE public.knowledge_documents SET next_number=n+1,updated_at=clock_timestamp() WHERE id=NEW.document_id;
  RETURN NEW;
 END IF;
 IF (NEW.id,NEW.document_id,NEW.number,NEW.uploader_user_id,NEW.content_type,NEW.size_bytes,NEW.sha256,NEW.staging_key,NEW.object_key,NEW.request_id,NEW.request_digest,NEW.expires_at,NEW.created_at) IS DISTINCT FROM
 (OLD.id,OLD.document_id,OLD.number,OLD.uploader_user_id,OLD.content_type,OLD.size_bytes,OLD.sha256,OLD.staging_key,OLD.object_key,OLD.request_id,OLD.request_digest,OLD.expires_at,OLD.created_at) THEN
 RAISE EXCEPTION 'Knowledge content identity is immutable' USING ERRCODE='23514'; END IF;
 IF NEW.display_name IS DISTINCT FROM OLD.display_name AND NOT (NEW.cleaned_at IS NOT NULL AND EXISTS(SELECT 1 FROM public.knowledge_documents d WHERE d.id=NEW.document_id AND d.deleted_at IS NOT NULL)) THEN
 RAISE EXCEPTION 'Knowledge filename is immutable until deletion' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION vaartiva_knowledge_version_guard() FROM PUBLIC;
CREATE TRIGGER knowledge_version_guard BEFORE INSERT OR UPDATE ON knowledge_document_versions FOR EACH ROW EXECUTE FUNCTION vaartiva_knowledge_version_guard();
CREATE TRIGGER knowledge_documents_updated BEFORE UPDATE ON knowledge_documents FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE FUNCTION vaartiva_complete_knowledge_upload(v uuid,c jsonb,h text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE row public.knowledge_document_versions; r uuid;
BEGIN
 SELECT * INTO row FROM public.knowledge_document_versions WHERE id=v;
 IF NOT FOUND OR NOT public.vaartiva_knowledge_document_access(row.document_id,'write') OR row.uploader_user_id<>public.vaartiva_registered_user_id() THEN RAISE EXCEPTION 'Knowledge unavailable' USING ERRCODE='42501'; END IF;
 PERFORM id FROM public.knowledge_documents WHERE id=row.document_id FOR UPDATE;
 SELECT * INTO row FROM public.knowledge_document_versions WHERE id=v FOR UPDATE;
 IF row.status<>'UPLOAD_PENDING' THEN
  SELECT id INTO r FROM public.knowledge_ingestion_runs WHERE version_id=v ORDER BY created_at LIMIT 1;
  IF r IS NOT NULL THEN RETURN r; END IF;
 END IF;
 IF row.status<>'UPLOAD_PENDING' OR row.expires_at<=clock_timestamp() OR row.cleanup_lease IS NOT NULL THEN RAISE EXCEPTION 'Upload unavailable' USING ERRCODE='55000'; END IF;
 UPDATE public.knowledge_document_versions SET status='QUARANTINED' WHERE id=v;
 INSERT INTO public.knowledge_ingestion_runs(version_id,config,config_hash) VALUES(v,c,h) RETURNING id INTO r;
 RETURN r;
END $$;
CREATE FUNCTION vaartiva_retry_knowledge(v uuid,c jsonb,h text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE row public.knowledge_document_versions; r uuid;
BEGIN
 SELECT * INTO row FROM public.knowledge_document_versions WHERE id=v;
 IF NOT FOUND OR NOT public.vaartiva_knowledge_document_access(row.document_id,'manage') THEN RAISE EXCEPTION 'Knowledge unavailable' USING ERRCODE='42501'; END IF;
 PERFORM id FROM public.knowledge_documents WHERE id=row.document_id FOR UPDATE;
 SELECT * INTO row FROM public.knowledge_document_versions WHERE id=v FOR UPDATE;
 IF row.status NOT IN ('FAILED','READY') OR row.cleaned_at IS NOT NULL THEN RAISE EXCEPTION 'Retry unavailable' USING ERRCODE='55000'; END IF;
 IF EXISTS(SELECT 1 FROM public.knowledge_ingestion_runs WHERE version_id=v AND status IN ('QUEUED','PROCESSING')) THEN RAISE EXCEPTION 'Processing active' USING ERRCODE='55000'; END IF;
 INSERT INTO public.knowledge_ingestion_runs(version_id,config,config_hash) VALUES(v,c,h)
 ON CONFLICT(version_id,config_hash) DO UPDATE SET status='QUEUED',attempts=0,failure_code=NULL,next_attempt_at=clock_timestamp()
 WHERE knowledge_ingestion_runs.status='FAILED' RETURNING id INTO r;
 IF r IS NULL THEN SELECT id INTO r FROM public.knowledge_ingestion_runs WHERE version_id=v AND config_hash=h AND status='READY'; END IF;
 IF r IS NULL THEN RAISE EXCEPTION 'Retry unavailable' USING ERRCODE='55000'; END IF;
 RETURN r;
END $$;
REVOKE ALL ON FUNCTION vaartiva_complete_knowledge_upload(uuid,jsonb,text),vaartiva_retry_knowledge(uuid,jsonb,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_complete_knowledge_upload(uuid,jsonb,text),vaartiva_retry_knowledge(uuid,jsonb,text) TO vaartiva_app;

-- A committed QUARANTINED version and its durable job are one transaction.
-- Reclaiming expired leases makes process crashes and duplicate dispatch harmless.
CREATE FUNCTION vaartiva_claim_knowledge_ingestion()
RETURNS TABLE(id uuid,version_id uuid,lease_token uuid,object_key text,size_bytes integer,sha256 text,content_type text,config jsonb,config_hash text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE row public.knowledge_ingestion_runs; token uuid;
BEGIN
 UPDATE public.knowledge_ingestion_runs SET status='FAILED',failure_code='RETRY_EXHAUSTED',lease_token=NULL,lease_until=NULL
 WHERE status='PROCESSING' AND lease_until<=clock_timestamp() AND attempts>=3;
 UPDATE public.knowledge_document_versions v SET status='FAILED'
 WHERE v.status='QUARANTINED' AND NOT EXISTS(SELECT 1 FROM public.knowledge_ingestion_runs r WHERE r.version_id=v.id AND r.status IN ('QUEUED','PROCESSING','READY'));
 SELECT r.* INTO row FROM public.knowledge_ingestion_runs r
 JOIN public.knowledge_document_versions v ON v.id=r.version_id JOIN public.knowledge_documents d ON d.id=v.document_id
 JOIN public.knowledge_scopes s ON s.id=d.scope_id JOIN public.workspaces w ON w.id=s.workspace_id
 WHERE d.deleted_at IS NULL AND w.closed_at IS NULL AND v.status IN ('QUARANTINED','READY','FAILED') AND v.cleaned_at IS NULL
 AND r.attempts<3 AND r.next_attempt_at<=clock_timestamp() AND (r.status='QUEUED' OR (r.status='PROCESSING' AND r.lease_until<=clock_timestamp()))
 ORDER BY r.next_attempt_at,r.id FOR UPDATE OF r SKIP LOCKED LIMIT 1;
 IF NOT FOUND THEN RETURN; END IF;
 token:=gen_random_uuid();
 UPDATE public.knowledge_ingestion_runs r SET status='PROCESSING',attempts=r.attempts+1,lease_token=token,lease_until=clock_timestamp()+interval '5 minutes' WHERE r.id=row.id;
 RETURN QUERY SELECT row.id,v.id,token,v.object_key::text,v.size_bytes,v.sha256::text,v.content_type::text,row.config,row.config_hash::text FROM public.knowledge_document_versions v WHERE v.id=row.version_id;
END $$;
CREATE FUNCTION vaartiva_fail_knowledge_ingestion(r uuid,token uuid,code text,terminal boolean,malicious boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE row public.knowledge_ingestion_runs; d uuid;
BEGIN
 SELECT v.document_id INTO d FROM public.knowledge_ingestion_runs x JOIN public.knowledge_document_versions v ON v.id=x.version_id WHERE x.id=r;
 PERFORM id FROM public.knowledge_documents WHERE id=d FOR UPDATE;
 SELECT * INTO row FROM public.knowledge_ingestion_runs WHERE id=r AND status='PROCESSING' AND lease_token=token AND lease_until>clock_timestamp() FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 IF code NOT IN ('SCANNER_UNAVAILABLE','SCANNER_TIMEOUT','SCANNER_INDETERMINATE','MALWARE','UNSUPPORTED_FORMAT','INVALID_FORMAT','ENCRYPTED_FILE','EXTRACTION_TIMEOUT','EXTRACTION_LIMIT','EMPTY_DOCUMENT','STORAGE_FAILURE','WORKER_FAILURE','INVALID_RESULT') THEN code:='WORKER_FAILURE'; END IF;
 UPDATE public.knowledge_ingestion_runs SET status=CASE WHEN malicious OR terminal THEN 'REJECTED' WHEN row.attempts>=3 THEN 'FAILED' ELSE 'QUEUED' END,
 failure_code=code,lease_token=NULL,lease_until=NULL,next_attempt_at=clock_timestamp()+make_interval(secs=>LEAST(300,5*power(2,row.attempts)::integer)) WHERE id=r;
 UPDATE public.knowledge_document_versions SET status=CASE WHEN malicious THEN 'REJECTED' WHEN published_run_id IS NOT NULL THEN 'READY' WHEN terminal THEN 'REJECTED' WHEN row.attempts>=3 THEN 'FAILED' ELSE 'QUARANTINED' END,
 scan_status=CASE WHEN malicious THEN 'INFECTED' ELSE scan_status END WHERE id=row.version_id;
 IF malicious THEN
 UPDATE public.knowledge_documents SET active_version_id=(SELECT v.id FROM public.knowledge_document_versions v
 WHERE v.document_id=d AND v.status='READY' ORDER BY v.number DESC LIMIT 1)
 WHERE id=d AND active_version_id=row.version_id;
 END IF;
 INSERT INTO public.access_audits(workspace_id,meeting_id,actor_user_id,action,target_type,target_id,request_id,resulting_value)
 SELECT s.workspace_id,s.meeting_id,v.uploader_user_id,'knowledge.processing.failed','knowledge_version',v.id,r,code
 FROM public.knowledge_document_versions v JOIN public.knowledge_documents d ON d.id=v.document_id JOIN public.knowledge_scopes s ON s.id=d.scope_id WHERE v.id=row.version_id;
 RETURN true;
END $$;
CREATE FUNCTION vaartiva_publish_knowledge(r uuid,token uuid,p_blocks jsonb,p_chunks jsonb,p_hash text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE row public.knowledge_ingestion_runs; v public.knowledge_document_versions; d public.knowledge_documents;
BEGIN
 SELECT x.* INTO v FROM public.knowledge_document_versions x JOIN public.knowledge_ingestion_runs y ON y.version_id=x.id WHERE y.id=r;
 SELECT * INTO d FROM public.knowledge_documents WHERE id=v.document_id FOR UPDATE;
 SELECT * INTO row FROM public.knowledge_ingestion_runs WHERE id=r FOR UPDATE;
 IF row.status='READY' AND row.result_hash=p_hash AND d.deleted_at IS NULL THEN RETURN true; END IF;
 IF row.status<>'PROCESSING' OR row.lease_token IS DISTINCT FROM token OR row.lease_until<=clock_timestamp() OR d.deleted_at IS NOT NULL OR v.cleaned_at IS NOT NULL OR
 NOT EXISTS(SELECT 1 FROM public.knowledge_scopes s JOIN public.workspaces w ON w.id=s.workspace_id WHERE s.id=d.scope_id AND w.closed_at IS NULL) THEN RETURN false; END IF;
 IF jsonb_typeof(p_blocks)<>'array' OR jsonb_array_length(p_blocks) NOT BETWEEN 1 AND 10000 OR jsonb_typeof(p_chunks)<>'array' OR jsonb_array_length(p_chunks) NOT BETWEEN 1 AND 10000 OR octet_length(p_blocks::text)+octet_length(p_chunks::text)>16777216 THEN RAISE EXCEPTION 'Invalid processing output' USING ERRCODE='23514'; END IF;
 INSERT INTO public.knowledge_chunks(run_id,index,text,content_hash,spans)
 SELECT r,(x->>'index')::integer,x->>'text',x->>'contentHash',x->'spans' FROM jsonb_array_elements(p_chunks) x;
 UPDATE public.knowledge_ingestion_runs SET status='READY',blocks=p_blocks,result_hash=p_hash,completed_at=clock_timestamp(),lease_token=NULL,lease_until=NULL,failure_code=NULL WHERE id=r;
 UPDATE public.knowledge_document_versions SET status='READY',scan_status='CLEAN',published_run_id=r WHERE id=v.id;
 -- Highest successfully processed version wins; failed/new pending versions keep old content.
 UPDATE public.knowledge_documents SET active_version_id=v.id WHERE id=d.id AND (active_version_id IS NULL OR v.number>(SELECT number FROM public.knowledge_document_versions WHERE id=active_version_id));
 INSERT INTO public.access_audits(workspace_id,meeting_id,actor_user_id,action,target_type,target_id,request_id,resulting_value)
 SELECT s.workspace_id,s.meeting_id,v.uploader_user_id,'knowledge.version.published','knowledge_version',v.id,r,'READY' FROM public.knowledge_scopes s WHERE s.id=d.scope_id;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION vaartiva_claim_knowledge_ingestion(),vaartiva_fail_knowledge_ingestion(uuid,uuid,text,boolean,boolean),vaartiva_publish_knowledge(uuid,uuid,jsonb,jsonb,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_claim_knowledge_ingestion(),vaartiva_fail_knowledge_ingestion(uuid,uuid,text,boolean,boolean),vaartiva_publish_knowledge(uuid,uuid,jsonb,jsonb,text) TO vaartiva_privacy;

ALTER TABLE retention_holds DROP CONSTRAINT retention_hold_category_check;
ALTER TABLE retention_holds ADD CONSTRAINT retention_hold_category_check CHECK(category IN ('AUTH_SESSION','AUTH_VERIFICATION','PRIVACY_CHALLENGE','SECURITY_EVENT','DOCUMENT_VERSION','WORKSPACE_FILE','KNOWLEDGE_DOCUMENT'));
CREATE FUNCTION vaartiva_knowledge_held(d uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.retention_holds WHERE category='KNOWLEDGE_DOCUMENT' AND resource_id=d AND released_at IS NULL)
$$;
CREATE FUNCTION vaartiva_knowledge_delete_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN
  IF OLD.deleted_at IS NOT NULL OR NEW.deleted_at IS NULL OR public.vaartiva_knowledge_held(OLD.id) THEN RAISE EXCEPTION 'Knowledge deletion unavailable' USING ERRCODE='23514'; END IF;
  DELETE FROM public.knowledge_chunks WHERE run_id IN (SELECT r.id FROM public.knowledge_ingestion_runs r JOIN public.knowledge_document_versions v ON v.id=r.version_id WHERE v.document_id=OLD.id);
  UPDATE public.knowledge_ingestion_runs SET status='CANCELLED',blocks=NULL,result_hash=NULL,lease_token=NULL,lease_until=NULL WHERE version_id IN(SELECT id FROM public.knowledge_document_versions WHERE document_id=OLD.id);
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER knowledge_delete_guard BEFORE UPDATE ON knowledge_documents FOR EACH ROW EXECUTE FUNCTION vaartiva_knowledge_delete_guard();
CREATE FUNCTION vaartiva_delete_knowledge_document(d uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NOT public.vaartiva_knowledge_document_access(d,'manage') THEN RAISE EXCEPTION 'Knowledge unavailable' USING ERRCODE='42501'; END IF;
 IF public.vaartiva_knowledge_held(d) THEN RETURN false; END IF;
 UPDATE public.knowledge_documents SET deleted_at=clock_timestamp(),title='Deleted source' WHERE id=d;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION vaartiva_knowledge_held(uuid),vaartiva_knowledge_delete_guard(),vaartiva_delete_knowledge_document(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_delete_knowledge_document(uuid) TO vaartiva_app;

CREATE FUNCTION vaartiva_claim_knowledge_cleanup()
RETURNS TABLE(id uuid,lease_token uuid,staging_key text,object_key text,remove_original boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE row public.knowledge_document_versions; token uuid; remove_all boolean;
BEGIN
 SELECT v.* INTO row FROM public.knowledge_document_versions v JOIN public.knowledge_documents d ON d.id=v.document_id
 WHERE v.cleaned_at IS NULL AND v.expires_at+interval '5 minutes'<=clock_timestamp()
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
CREATE FUNCTION vaartiva_finish_knowledge_cleanup(v uuid,token uuid,remove_original boolean,success boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 UPDATE public.knowledge_document_versions SET cleanup_lease=NULL,cleanup_until=NULL,
 display_name=CASE WHEN success AND remove_original AND EXISTS(SELECT 1 FROM public.knowledge_documents d WHERE d.id=knowledge_document_versions.document_id AND d.deleted_at IS NOT NULL) THEN 'Deleted source' ELSE display_name END,
 staging_cleaned_at=CASE WHEN success THEN clock_timestamp() ELSE staging_cleaned_at END,
 cleaned_at=CASE WHEN success AND remove_original THEN clock_timestamp() ELSE cleaned_at END,
 cleanup_after=clock_timestamp()+make_interval(secs=>LEAST(3600,10*power(2,LEAST(cleanup_attempts,8))::integer))
 WHERE id=v AND cleanup_lease=token AND cleanup_until>clock_timestamp();
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION vaartiva_claim_knowledge_cleanup(),vaartiva_finish_knowledge_cleanup(uuid,uuid,boolean,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_claim_knowledge_cleanup(),vaartiva_finish_knowledge_cleanup(uuid,uuid,boolean,boolean) TO vaartiva_privacy;

-- Close personal knowledge at account-deletion acceptance, and do not report
-- physical account cleanup complete until its objects have been reconciled.
CREATE FUNCTION vaartiva_knowledge_account_lifecycle() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.lifecycle_state='DELETION_PENDING' AND OLD.lifecycle_state='ACTIVE' THEN
  UPDATE public.knowledge_documents d SET deleted_at=clock_timestamp(),title='Deleted source'
  FROM public.knowledge_scopes s JOIN public.workspace_members m ON m.id=s.owner_membership_id
  WHERE d.scope_id=s.id AND s.visibility='PRIVATE' AND m.user_id=NEW.id AND d.deleted_at IS NULL;
 ELSIF NEW.lifecycle_state='DELETED' AND OLD.lifecycle_state<>'DELETED' THEN
  IF EXISTS(SELECT 1 FROM public.knowledge_document_versions v JOIN public.knowledge_documents d ON d.id=v.document_id
   JOIN public.knowledge_scopes s ON s.id=d.scope_id JOIN public.workspace_members m ON m.id=s.owner_membership_id
   WHERE s.visibility='PRIVATE' AND m.user_id=NEW.id AND v.cleaned_at IS NULL) THEN
   RAISE EXCEPTION 'Knowledge cleanup incomplete' USING ERRCODE='55000';
  END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER knowledge_account_lifecycle BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION vaartiva_knowledge_account_lifecycle();
CREATE FUNCTION vaartiva_knowledge_hold_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.category='KNOWLEDGE_DOCUMENT' AND NEW.released_at IS NULL THEN
  PERFORM id FROM public.knowledge_documents WHERE id=NEW.resource_id FOR UPDATE;
  IF EXISTS(SELECT 1 FROM public.knowledge_documents WHERE id=NEW.resource_id AND deleted_at IS NOT NULL) OR
   EXISTS(SELECT 1 FROM public.knowledge_document_versions WHERE document_id=NEW.resource_id AND (cleaned_at IS NOT NULL OR cleanup_until>clock_timestamp())) THEN
   RAISE EXCEPTION 'Knowledge cleanup active or complete' USING ERRCODE='23514';
  END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER knowledge_hold_guard BEFORE INSERT OR UPDATE ON retention_holds FOR EACH ROW EXECUTE FUNCTION vaartiva_knowledge_hold_guard();
REVOKE ALL ON FUNCTION vaartiva_knowledge_account_lifecycle(),vaartiva_knowledge_hold_guard() FROM PUBLIC;
-- Existing export lease validation remains authoritative; include only owner-private
-- knowledge, not organization/meeting content belonging to other principals.
ALTER FUNCTION vaartiva_export_collaboration_activity(uuid,uuid) RENAME TO vaartiva_export_collaboration_activity_before_knowledge;
CREATE FUNCTION vaartiva_export_collaboration_activity(p_export uuid,p_lease uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE result jsonb; uid uuid; knowledge jsonb;
BEGIN
 result:=public.vaartiva_export_collaboration_activity_before_knowledge(p_export,p_lease);
 SELECT user_id INTO uid FROM public.data_export_requests WHERE id=p_export;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',d.id,'title',d.title,'createdAt',d.created_at,
  'versions',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',v.id,'number',v.number,'displayName',v.display_name,
  'createdAt',v.created_at,'blocks',r.blocks) ORDER BY v.number),'[]'::jsonb)
  FROM public.knowledge_document_versions v LEFT JOIN public.knowledge_ingestion_runs r ON r.id=v.published_run_id
  WHERE v.document_id=d.id AND v.cleaned_at IS NULL)) ORDER BY d.created_at,d.id),'[]'::jsonb)
 INTO knowledge FROM public.knowledge_documents d JOIN public.knowledge_scopes s ON s.id=d.scope_id
 JOIN public.workspace_members m ON m.id=s.owner_membership_id
 WHERE m.user_id=uid AND s.visibility='PRIVATE' AND d.deleted_at IS NULL;
 IF octet_length(knowledge::text)>8388608 THEN RAISE EXCEPTION 'Export exceeds knowledge limit' USING ERRCODE='54000'; END IF;
 RETURN result||jsonb_build_object('privateKnowledge',knowledge);
END $$;
REVOKE ALL ON FUNCTION vaartiva_export_collaboration_activity_before_knowledge(uuid,uuid),vaartiva_export_collaboration_activity(uuid,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION vaartiva_export_collaboration_activity_before_knowledge(uuid,uuid) FROM vaartiva_privacy;
GRANT EXECUTE ON FUNCTION vaartiva_export_collaboration_activity(uuid,uuid) TO vaartiva_privacy;
CREATE FUNCTION vaartiva_can_allocate_knowledge(w uuid,bytes integer,quota bigint) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT public.vaartiva_active_membership(w) IS NOT NULL AND bytes>0 AND
 (SELECT coalesce(sum(v.size_bytes),0) FROM public.knowledge_document_versions v
 JOIN public.knowledge_documents d ON d.id=v.document_id JOIN public.knowledge_scopes s ON s.id=d.scope_id
 WHERE s.workspace_id=w AND v.cleaned_at IS NULL)+
 (SELECT coalesce(sum(f.size_bytes),0) FROM public.workspace_files f WHERE f.workspace_id=w AND f.status<>'DELETED')+bytes<=quota
$$;
CREATE OR REPLACE FUNCTION vaartiva_can_allocate_workspace_file(w uuid,bytes integer,quota bigint) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT public.vaartiva_can_allocate_knowledge(w,bytes,quota) AND
 (SELECT count(*)<1000 FROM public.workspace_files WHERE workspace_id=w AND status<>'DELETED')
$$;
REVOKE ALL ON FUNCTION vaartiva_can_allocate_knowledge(uuid,integer,bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_can_allocate_knowledge(uuid,integer,bigint) TO vaartiva_app;
CREATE FUNCTION vaartiva_account_knowledge_held() RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE uid uuid;
BEGIN
 uid:=public.vaartiva_registered_user_id();
 IF uid IS NULL THEN RAISE EXCEPTION 'Account unavailable' USING ERRCODE='42501'; END IF;
 PERFORM d.id FROM public.knowledge_documents d JOIN public.knowledge_scopes s ON s.id=d.scope_id
 JOIN public.workspace_members m ON m.id=s.owner_membership_id
 WHERE s.visibility='PRIVATE' AND m.user_id=uid AND d.deleted_at IS NULL ORDER BY d.id FOR UPDATE OF d;
 RETURN EXISTS(SELECT 1 FROM public.knowledge_documents d JOIN public.knowledge_scopes s ON s.id=d.scope_id
 JOIN public.workspace_members m ON m.id=s.owner_membership_id WHERE s.visibility='PRIVATE' AND m.user_id=uid
 AND d.deleted_at IS NULL AND public.vaartiva_knowledge_held(d.id));
END $$;
REVOKE ALL ON FUNCTION vaartiva_account_knowledge_held() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_account_knowledge_held() TO vaartiva_app;
COMMIT;

BEGIN;
CREATE TABLE embedding_configurations (
 id varchar(64) PRIMARY KEY, provider varchar(20) NOT NULL DEFAULT 'openai',model varchar(64) NOT NULL DEFAULT 'text-embedding-3-small',dimensions integer NOT NULL DEFAULT 1536,
 processing_notice varchar(4000),enabled boolean NOT NULL DEFAULT false,approved_policy_version varchar(100),approval_reference varchar(250),
 pricing_version varchar(100) NOT NULL,pricing_effective_at timestamptz(6) NOT NULL,pricing_reference varchar(250) NOT NULL,
 micro_usd_per_million_tokens bigint NOT NULL CHECK(micro_usd_per_million_tokens>=0),
 daily_micro_usd bigint NOT NULL DEFAULT 0 CHECK(daily_micro_usd>=0),monthly_micro_usd bigint NOT NULL DEFAULT 0 CHECK(monthly_micro_usd>=0),
 created_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT embedding_configuration_shape_ck CHECK(provider='openai' AND model='text-embedding-3-small' AND dimensions=1536 AND id='openai-small-1536-v1' AND
 (NOT enabled OR (approved_policy_version IS NOT NULL AND approved_policy_version LIKE 'APPROVED-%' AND approval_reference IS NOT NULL AND length(btrim(approval_reference))>0 AND processing_notice IS NOT NULL AND length(btrim(processing_notice))>0 AND daily_micro_usd>0 AND monthly_micro_usd>0 AND micro_usd_per_million_tokens>0)))
);
-- No default pricing or provider approval is invented. Operators install reviewed configuration.
CREATE TABLE embedding_workspace_policies (
 workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE RESTRICT,configuration_id varchar(64) NOT NULL REFERENCES embedding_configurations(id) ON DELETE RESTRICT,
 approval_reference varchar(250) NOT NULL,queries_allowed boolean NOT NULL DEFAULT false,
 daily_micro_usd bigint NOT NULL CHECK(daily_micro_usd>0),monthly_micro_usd bigint NOT NULL CHECK(monthly_micro_usd>0),
 PRIMARY KEY(workspace_id,configuration_id)
);
CREATE TABLE embedding_processing_approvals (
 version_id uuid NOT NULL REFERENCES knowledge_document_versions(id) ON DELETE RESTRICT,configuration_id varchar(64) NOT NULL REFERENCES embedding_configurations(id) ON DELETE RESTRICT,
 approved_by_membership_id uuid NOT NULL REFERENCES workspace_members(id) ON DELETE RESTRICT,policy_version varchar(100) NOT NULL,
 revoked_at timestamptz(6),created_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(version_id,configuration_id)
);
CREATE TABLE embedding_query_approvals (
 user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE RESTRICT,
 configuration_id varchar(64) NOT NULL REFERENCES embedding_configurations(id) ON DELETE RESTRICT,
 policy_version varchar(100) NOT NULL,revoked_at timestamptz(6),created_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(user_id,workspace_id,configuration_id)
);
CREATE TABLE knowledge_embedding_jobs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),run_id uuid NOT NULL REFERENCES knowledge_ingestion_runs(id) ON DELETE CASCADE,
 configuration_id varchar(64) NOT NULL REFERENCES embedding_configurations(id) ON DELETE RESTRICT,
 status varchar(20) NOT NULL DEFAULT 'QUEUED' CHECK(status IN ('QUEUED','PROCESSING','READY','FAILED','BLOCKED','BUDGET_EXHAUSTED','CANCELLED')),
 next_index integer NOT NULL DEFAULT 0 CHECK(next_index>=0),attempts integer NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 3),
 lease_token uuid,lease_until timestamptz(6),next_attempt_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,failure_code varchar(40),
 created_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT knowledge_embedding_job_uq UNIQUE(run_id,configuration_id)
);
CREATE INDEX knowledge_embedding_jobs_queue_idx ON knowledge_embedding_jobs(status,next_attempt_at,lease_until);
CREATE TABLE embedding_usage (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE RESTRICT,
 configuration_id varchar(64) NOT NULL REFERENCES embedding_configurations(id) ON DELETE RESTRICT,
 job_id uuid REFERENCES knowledge_embedding_jobs(id) ON DELETE SET NULL,
 operation varchar(8) NOT NULL CHECK(operation IN ('DOCUMENT','QUERY')),user_id uuid REFERENCES users(id) ON DELETE RESTRICT,
 item_count integer NOT NULL CHECK(item_count BETWEEN 1 AND 16),reserved_tokens integer NOT NULL CHECK(reserved_tokens BETWEEN 1 AND 32000),reported_tokens integer CHECK(reported_tokens>0),
 pricing_version varchar(100) NOT NULL,pricing_effective_at timestamptz(6) NOT NULL,pricing_reference varchar(250) NOT NULL,
 micro_usd_per_million_tokens bigint NOT NULL, reserved_micro_usd bigint NOT NULL CHECK(reserved_micro_usd>0),estimated_micro_usd bigint,
 currency varchar(3) NOT NULL DEFAULT 'USD' CHECK(currency='USD'),
 status varchar(16) NOT NULL DEFAULT 'RESERVED' CHECK(status IN ('RESERVED','SUCCEEDED','FAILED','UNKNOWN','CANCELLED')),
 failure_code varchar(40),created_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,finished_at timestamptz(6),
 CONSTRAINT embedding_usage_tokens_ck CHECK(reported_tokens IS NULL OR reported_tokens<=reserved_tokens)
);
CREATE INDEX embedding_usage_budget_idx ON embedding_usage(configuration_id,created_at,workspace_id);
CREATE TABLE knowledge_embeddings (
 run_id uuid NOT NULL,chunk_index integer NOT NULL,configuration_id varchar(64) NOT NULL REFERENCES embedding_configurations(id) ON DELETE RESTRICT,
 content_hash varchar(64) NOT NULL,embedding vector(1536) NOT NULL,usage_id uuid NOT NULL REFERENCES embedding_usage(id) ON DELETE RESTRICT,
 created_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(run_id,chunk_index,configuration_id),
 CONSTRAINT knowledge_embeddings_chunk_fk FOREIGN KEY(run_id,chunk_index) REFERENCES knowledge_chunks(run_id,index) ON DELETE CASCADE ON UPDATE NO ACTION,
 CONSTRAINT knowledge_embeddings_nonzero_ck CHECK(vector_norm(embedding)>0)
);
-- Exact cosine search starts with authorized rows. No ANN index is added without scale/recall evidence.
CREATE FUNCTION vaartiva_embedding_eligible(r uuid,c text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.knowledge_ingestion_runs x
 JOIN public.knowledge_document_versions v ON v.id=x.version_id AND v.status='READY' AND v.scan_status='CLEAN' AND v.cleaned_at IS NULL AND v.published_run_id=x.id
 JOIN public.knowledge_documents d ON d.id=v.document_id AND d.deleted_at IS NULL AND d.active_version_id=v.id
 JOIN public.knowledge_scopes s ON s.id=d.scope_id AND s.visibility<>'MEETING'
 JOIN public.workspaces w ON w.id=s.workspace_id AND w.closed_at IS NULL
 JOIN public.embedding_processing_approvals a ON a.version_id=v.id AND a.configuration_id=c AND a.revoked_at IS NULL
 JOIN public.workspace_members m ON m.id=a.approved_by_membership_id AND m.workspace_id=s.workspace_id AND m.removed_at IS NULL
 JOIN public.users u ON u.id=m.user_id AND u.lifecycle_state='ACTIVE'
 JOIN public.embedding_configurations cfg ON cfg.id=c AND cfg.enabled AND cfg.approved_policy_version=a.policy_version
 JOIN public.embedding_workspace_policies p ON p.workspace_id=s.workspace_id AND p.configuration_id=c
 WHERE x.id=r AND x.status='READY' AND CASE s.visibility WHEN 'PRIVATE' THEN s.owner_membership_id=m.id WHEN 'ORGANIZATION' THEN m.role IN ('OWNER','ADMIN') ELSE false END)
$$;
CREATE FUNCTION vaartiva_reserve_embedding(w uuid,c text,op text,actor uuid,j uuid,items integer,tokens integer) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE cfg public.embedding_configurations; policy public.embedding_workspace_policies; cost bigint; request uuid; global_day bigint; global_month bigint; tenant_day bigint; tenant_month bigint;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('embedding-budget:'||c,0));
 SELECT * INTO cfg FROM public.embedding_configurations WHERE id=c AND enabled FOR SHARE;
 SELECT * INTO policy FROM public.embedding_workspace_policies WHERE workspace_id=w AND configuration_id=c FOR SHARE;
 IF cfg.id IS NULL OR policy.workspace_id IS NULL OR items NOT BETWEEN 1 AND 16 OR tokens NOT BETWEEN 1 AND 32000 OR op NOT IN ('DOCUMENT','QUERY') THEN RETURN NULL; END IF;
 IF (SELECT count(*) FROM public.embedding_usage WHERE configuration_id=c AND status='RESERVED' AND created_at>clock_timestamp()-interval '2 minutes')>=2 THEN RETURN NULL; END IF;
 cost:=ceil(tokens::numeric*cfg.micro_usd_per_million_tokens/1000000)::bigint;
 SELECT COALESCE(sum(CASE WHEN created_at>=date_trunc('day',clock_timestamp(),'UTC') THEN COALESCE(estimated_micro_usd,reserved_micro_usd) ELSE 0 END),0),
 COALESCE(sum(COALESCE(estimated_micro_usd,reserved_micro_usd)),0),
 COALESCE(sum(CASE WHEN workspace_id=w AND created_at>=date_trunc('day',clock_timestamp(),'UTC') THEN COALESCE(estimated_micro_usd,reserved_micro_usd) ELSE 0 END),0),
 COALESCE(sum(CASE WHEN workspace_id=w THEN COALESCE(estimated_micro_usd,reserved_micro_usd) ELSE 0 END),0)
 INTO global_day,global_month,tenant_day,tenant_month FROM public.embedding_usage WHERE configuration_id=c AND created_at>=date_trunc('month',clock_timestamp(),'UTC') AND status<>'CANCELLED';
 IF global_day+cost>cfg.daily_micro_usd OR global_month+cost>cfg.monthly_micro_usd OR tenant_day+cost>policy.daily_micro_usd OR tenant_month+cost>policy.monthly_micro_usd THEN RETURN NULL; END IF;
 INSERT INTO public.embedding_usage(workspace_id,configuration_id,job_id,operation,user_id,item_count,reserved_tokens,pricing_version,pricing_effective_at,pricing_reference,micro_usd_per_million_tokens,reserved_micro_usd)
 VALUES(w,c,j,op,actor,items,tokens,cfg.pricing_version,cfg.pricing_effective_at,cfg.pricing_reference,cfg.micro_usd_per_million_tokens,cost) RETURNING id INTO request;
 RETURN request;
END $$;
CREATE FUNCTION vaartiva_set_embedding_approval(v uuid,c text,policy text,approve boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE s public.knowledge_scopes; member uuid; r uuid;
BEGIN
 SELECT scope.* INTO s FROM public.knowledge_document_versions ver JOIN public.knowledge_documents d ON d.id=ver.document_id JOIN public.knowledge_scopes scope ON scope.id=d.scope_id
 WHERE ver.id=v AND d.deleted_at IS NULL AND public.vaartiva_knowledge_access(scope.id,'manage');
 SELECT m.id INTO member FROM public.workspace_members m WHERE m.workspace_id=s.workspace_id AND m.user_id=public.vaartiva_registered_user_id() AND m.removed_at IS NULL;
 IF member IS NULL OR s.visibility='MEETING' THEN RAISE EXCEPTION 'Processing unavailable' USING ERRCODE='42501'; END IF;
 PERFORM id FROM public.knowledge_document_versions WHERE id=v FOR UPDATE;
 IF approve THEN
 IF NOT EXISTS(SELECT 1 FROM public.embedding_configurations cfg JOIN public.embedding_workspace_policies p ON p.configuration_id=cfg.id AND p.workspace_id=s.workspace_id WHERE cfg.id=c AND cfg.enabled AND cfg.approved_policy_version=policy) THEN RAISE EXCEPTION 'Processing unavailable' USING ERRCODE='55000'; END IF;
 INSERT INTO public.embedding_processing_approvals(version_id,configuration_id,approved_by_membership_id,policy_version) VALUES(v,c,member,policy)
 ON CONFLICT(version_id,configuration_id) DO UPDATE SET revoked_at=NULL,policy_version=EXCLUDED.policy_version,approved_by_membership_id=member,created_at=clock_timestamp();
 INSERT INTO public.knowledge_embedding_jobs(run_id,configuration_id) SELECT x.id,c FROM public.knowledge_ingestion_runs x WHERE x.version_id=v AND x.status='READY'
 ON CONFLICT(run_id,configuration_id) DO UPDATE SET status='QUEUED',next_index=CASE WHEN knowledge_embedding_jobs.status='CANCELLED' THEN 0 ELSE knowledge_embedding_jobs.next_index END,attempts=0,next_attempt_at=clock_timestamp() WHERE knowledge_embedding_jobs.status IN ('BLOCKED','BUDGET_EXHAUSTED','FAILED','CANCELLED');
 ELSE
 UPDATE public.embedding_processing_approvals SET revoked_at=clock_timestamp() WHERE version_id=v AND configuration_id=c;
 UPDATE public.knowledge_embedding_jobs SET status='CANCELLED',lease_token=NULL,lease_until=NULL WHERE configuration_id=c AND run_id IN(SELECT id FROM public.knowledge_ingestion_runs WHERE version_id=v);
 DELETE FROM public.knowledge_embeddings WHERE configuration_id=c AND run_id IN(SELECT id FROM public.knowledge_ingestion_runs WHERE version_id=v);
 END IF;
 INSERT INTO public.access_audits(workspace_id,actor_user_id,actor_membership_id,action,target_type,target_id,request_id,resulting_value)
 VALUES(s.workspace_id,public.vaartiva_registered_user_id(),member,'knowledge.processing.approval_changed','knowledge_version',v,COALESCE(NULLIF(current_setting('vaartiva.request_id',true),'')::uuid,gen_random_uuid()),CASE WHEN approve THEN policy ELSE 'WITHDRAWN' END);
 RETURN true;
END $$;
CREATE FUNCTION vaartiva_claim_embedding() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE job public.knowledge_embedding_jobs; cfg public.embedding_configurations; chunks jsonb; w uuid; token uuid; request uuid; tokens integer;
BEGIN
 UPDATE public.embedding_usage SET status='UNKNOWN',failure_code='WORKER_LOST',finished_at=clock_timestamp() WHERE status='RESERVED' AND created_at<=clock_timestamp()-interval '2 minutes';
 UPDATE public.knowledge_embedding_jobs SET status='FAILED',failure_code='RETRY_EXHAUSTED',lease_token=NULL,lease_until=NULL WHERE status='PROCESSING' AND lease_until<=clock_timestamp() AND attempts>=3;
 SELECT * INTO job FROM public.knowledge_embedding_jobs WHERE attempts<3 AND next_attempt_at<=clock_timestamp() AND (status='QUEUED' OR (status='PROCESSING' AND lease_until<=clock_timestamp())) ORDER BY next_attempt_at,id FOR UPDATE SKIP LOCKED LIMIT 1;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF NOT public.vaartiva_embedding_eligible(job.run_id,job.configuration_id) THEN UPDATE public.knowledge_embedding_jobs SET status='BLOCKED',failure_code='PROCESSING_NOT_APPROVED',lease_token=NULL,lease_until=NULL WHERE id=job.id; RETURN jsonb_build_object('blocked',true); END IF;
 SELECT cfgrow.* INTO cfg FROM public.embedding_configurations cfgrow WHERE id=job.configuration_id;
 SELECT s.workspace_id INTO w FROM public.knowledge_ingestion_runs r JOIN public.knowledge_document_versions v ON v.id=r.version_id JOIN public.knowledge_documents d ON d.id=v.document_id JOIN public.knowledge_scopes s ON s.id=d.scope_id WHERE r.id=job.run_id;
 SELECT jsonb_agg(jsonb_build_object('index',x.index,'text',x.text,'contentHash',x.content_hash) ORDER BY x.index),sum(octet_length(x.text))::integer INTO chunks,tokens FROM (
 SELECT k.*,sum(octet_length(k.text)) OVER(ORDER BY k.index) AS cumulative_bytes FROM public.knowledge_chunks k
 WHERE k.run_id=job.run_id AND k.index>=job.next_index ORDER BY k.index LIMIT 16) x WHERE x.cumulative_bytes<=32000;
 IF chunks IS NULL THEN UPDATE public.knowledge_embedding_jobs SET status=CASE WHEN EXISTS(SELECT 1 FROM public.knowledge_chunks WHERE run_id=job.run_id AND index>=job.next_index) THEN 'FAILED' ELSE 'READY' END,failure_code=CASE WHEN EXISTS(SELECT 1 FROM public.knowledge_chunks WHERE run_id=job.run_id AND index>=job.next_index) THEN 'INPUT_LIMIT' ELSE NULL END,lease_token=NULL,lease_until=NULL WHERE id=job.id; RETURN jsonb_build_object('blocked',true); END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(chunks) x WHERE octet_length(x->>'text')>8000) THEN UPDATE public.knowledge_embedding_jobs SET status='FAILED',failure_code='INPUT_LIMIT' WHERE id=job.id; RETURN jsonb_build_object('blocked',true); END IF;
 request:=public.vaartiva_reserve_embedding(w,job.configuration_id,'DOCUMENT',NULL,job.id,jsonb_array_length(chunks),tokens);
 IF request IS NULL THEN UPDATE public.knowledge_embedding_jobs SET status=CASE WHEN (SELECT count(*) FROM public.embedding_usage WHERE status='RESERVED' AND created_at>clock_timestamp()-interval '2 minutes')>=2 THEN 'QUEUED' ELSE 'BUDGET_EXHAUSTED' END,failure_code='RESERVATION_UNAVAILABLE',next_attempt_at=clock_timestamp()+interval '5 seconds' WHERE id=job.id; RETURN jsonb_build_object('blocked',true); END IF;
 token:=gen_random_uuid();
 UPDATE public.knowledge_embedding_jobs SET status='PROCESSING',lease_token=token,lease_until=clock_timestamp()+interval '2 minutes',attempts=attempts+1 WHERE id=job.id;
 RETURN jsonb_build_object('id',job.id,'runId',job.run_id,'configuration',job.configuration_id,'leaseToken',token,'requestId',request,'policyVersion',cfg.approved_policy_version,'chunks',chunks);
END $$;
CREATE FUNCTION vaartiva_embedding_request_eligible(request uuid,token uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.embedding_usage u JOIN public.knowledge_embedding_jobs j ON j.id=u.job_id WHERE u.id=request AND u.status='RESERVED' AND j.lease_token=token AND j.lease_until>clock_timestamp() AND j.status='PROCESSING' AND public.vaartiva_embedding_eligible(j.run_id,j.configuration_id))
$$;
CREATE FUNCTION vaartiva_finish_embedding(request uuid,token uuid,result jsonb,reported integer,code text,retryable boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE usage public.embedding_usage; job public.knowledge_embedding_jobs; item jsonb; count integer:=0; max_index integer; cost bigint;
BEGIN
 SELECT * INTO usage FROM public.embedding_usage WHERE id=request FOR UPDATE;
 IF usage.id IS NULL OR usage.operation<>'DOCUMENT' THEN RETURN false; END IF;
 IF usage.status<>'RESERVED' THEN RETURN usage.status='SUCCEEDED'; END IF;
 SELECT * INTO job FROM public.knowledge_embedding_jobs WHERE id=usage.job_id FOR UPDATE;
 IF result IS NOT NULL AND reported BETWEEN 1 AND usage.reserved_tokens THEN
 cost:=ceil(reported::numeric*usage.micro_usd_per_million_tokens/1000000)::bigint;
 UPDATE public.embedding_usage SET status='SUCCEEDED',reported_tokens=reported,estimated_micro_usd=cost,finished_at=clock_timestamp() WHERE id=request;
 ELSE
 UPDATE public.embedding_usage SET status=CASE WHEN code IN ('PROCESSING_NOT_APPROVED','PROCESSING_DISABLED','INVALID_CONFIGURATION','WORKER_CAPACITY') THEN 'CANCELLED' ELSE 'UNKNOWN' END,failure_code=left(COALESCE(code,'INVALID_RESULT'),40),finished_at=clock_timestamp() WHERE id=request;
 END IF;
 IF job.lease_token IS DISTINCT FROM token OR job.status<>'PROCESSING' THEN RETURN false; END IF;
 IF NOT public.vaartiva_embedding_request_eligible(request,token) AND (NOT public.vaartiva_embedding_eligible(job.run_id,job.configuration_id) OR job.lease_until<=clock_timestamp()) THEN
 UPDATE public.knowledge_embedding_jobs SET status='CANCELLED',lease_token=NULL,lease_until=NULL WHERE id=job.id; RETURN false; END IF;
 IF result IS NOT NULL AND (reported IS NULL OR reported NOT BETWEEN 1 AND usage.reserved_tokens) THEN RAISE EXCEPTION 'Invalid usage' USING ERRCODE='23514'; END IF;
 IF result IS NULL THEN
 UPDATE public.knowledge_embedding_jobs SET status=CASE WHEN retryable AND attempts<3 THEN 'QUEUED' ELSE 'FAILED' END,failure_code=left(COALESCE(code,'PROVIDER_FAILURE'),40),lease_token=NULL,lease_until=NULL,next_attempt_at=clock_timestamp()+make_interval(secs=>10*power(2,attempts)::integer+(random()*5)::integer) WHERE id=job.id; RETURN false;
 END IF;
 IF jsonb_typeof(result)<>'array' OR jsonb_array_length(result)<>usage.item_count THEN RAISE EXCEPTION 'Invalid embeddings' USING ERRCODE='23514'; END IF;
 FOR item IN SELECT x FROM jsonb_array_elements(result) x LOOP
 IF jsonb_array_length(item->'vector')<>1536 OR NOT EXISTS(SELECT 1 FROM public.knowledge_chunks k WHERE k.run_id=job.run_id AND k.index=(item->>'index')::integer AND k.content_hash=item->>'contentHash' AND k.index>=job.next_index) THEN RAISE EXCEPTION 'Invalid embedding provenance' USING ERRCODE='23514'; END IF;
 INSERT INTO public.knowledge_embeddings(run_id,chunk_index,configuration_id,content_hash,embedding,usage_id) VALUES(job.run_id,(item->>'index')::integer,job.configuration_id,item->>'contentHash',(item->'vector')::text::vector,request) ON CONFLICT DO NOTHING;
 count:=count+1;max_index:=GREATEST(COALESCE(max_index,0),(item->>'index')::integer);
 END LOOP;
 UPDATE public.knowledge_embedding_jobs SET next_index=max_index+1,status=CASE WHEN EXISTS(SELECT 1 FROM public.knowledge_chunks WHERE run_id=job.run_id AND index>max_index) THEN 'QUEUED' ELSE 'READY' END,attempts=0,lease_token=NULL,lease_until=NULL,failure_code=NULL,next_attempt_at=clock_timestamp() WHERE id=job.id;
 RETURN true;
END $$;
CREATE FUNCTION vaartiva_embedding_ingestion_trigger() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.status='READY' AND OLD.status<>'READY' THEN
 INSERT INTO public.knowledge_embedding_jobs(run_id,configuration_id) SELECT NEW.id,a.configuration_id FROM public.embedding_processing_approvals a WHERE a.version_id=NEW.version_id AND a.revoked_at IS NULL ON CONFLICT DO NOTHING;
 END IF; RETURN NEW;
END $$;
CREATE TRIGGER embedding_ingestion AFTER UPDATE OF status ON knowledge_ingestion_runs FOR EACH ROW EXECUTE FUNCTION vaartiva_embedding_ingestion_trigger();
-- Deletion cancels leases and cascades vectors with the existing chunk deletion.
CREATE FUNCTION vaartiva_embedding_run_cleanup() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.status IN ('CANCELLED','REJECTED') THEN
 UPDATE public.knowledge_embedding_jobs SET status='CANCELLED',lease_token=NULL,lease_until=NULL WHERE run_id=NEW.id;
 DELETE FROM public.knowledge_embeddings WHERE run_id=NEW.id;
 END IF; RETURN NEW;
END $$;
CREATE TRIGGER embedding_run_cleanup AFTER UPDATE OF status ON knowledge_ingestion_runs FOR EACH ROW EXECUTE FUNCTION vaartiva_embedding_run_cleanup();
REVOKE ALL ON FUNCTION vaartiva_embedding_eligible(uuid,text),vaartiva_reserve_embedding(uuid,text,text,uuid,uuid,integer,integer),vaartiva_set_embedding_approval(uuid,text,text,boolean),vaartiva_claim_embedding(),vaartiva_embedding_request_eligible(uuid,uuid),vaartiva_finish_embedding(uuid,uuid,jsonb,integer,text,boolean),vaartiva_embedding_ingestion_trigger(),vaartiva_embedding_run_cleanup() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_set_embedding_approval(uuid,text,text,boolean) TO vaartiva_app;
GRANT EXECUTE ON FUNCTION vaartiva_claim_embedding(),vaartiva_embedding_request_eligible(uuid,uuid),vaartiva_finish_embedding(uuid,uuid,jsonb,integer,text,boolean) TO vaartiva_privacy;
ALTER TABLE embedding_configurations ENABLE ROW LEVEL SECURITY;
ALTER TABLE embedding_workspace_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE embedding_processing_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE embedding_query_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE knowledge_embedding_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE embedding_usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE knowledge_embeddings ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON embedding_configurations,embedding_workspace_policies,embedding_processing_approvals,embedding_query_approvals,knowledge_embedding_jobs,embedding_usage,knowledge_embeddings TO vaartiva_app;
CREATE POLICY embedding_config_read ON embedding_configurations FOR SELECT TO vaartiva_app USING(enabled AND public.vaartiva_registered_user_id() IS NOT NULL);
CREATE POLICY embedding_workspace_read ON embedding_workspace_policies FOR SELECT TO vaartiva_app USING(public.vaartiva_active_membership(workspace_id) IN ('OWNER','ADMIN'));
CREATE POLICY embedding_approval_read ON embedding_processing_approvals FOR SELECT TO vaartiva_app USING(public.vaartiva_knowledge_version_access(version_id));
CREATE POLICY embedding_query_approval_read ON embedding_query_approvals FOR SELECT TO vaartiva_app USING(user_id=public.vaartiva_registered_user_id() AND public.vaartiva_active_membership(workspace_id) IS NOT NULL);
CREATE POLICY embedding_job_read ON knowledge_embedding_jobs FOR SELECT TO vaartiva_app USING(public.vaartiva_knowledge_run_access(run_id));
CREATE POLICY embedding_usage_read ON embedding_usage FOR SELECT TO vaartiva_app USING(public.vaartiva_active_membership(workspace_id) IN ('OWNER','ADMIN'));
CREATE POLICY embedding_vector_read ON knowledge_embeddings FOR SELECT TO vaartiva_app USING(public.vaartiva_knowledge_run_access(run_id) AND public.vaartiva_embedding_eligible(run_id,configuration_id));
GRANT EXECUTE ON FUNCTION vaartiva_embedding_eligible(uuid,text) TO vaartiva_app;

CREATE FUNCTION vaartiva_set_query_embedding_approval(w uuid,c text,policy text,approve boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE actor uuid:=public.vaartiva_registered_user_id();
BEGIN
 IF actor IS NULL OR public.vaartiva_active_membership(w) IS NULL THEN RAISE EXCEPTION 'Processing unavailable' USING ERRCODE='42501'; END IF;
 IF approve THEN
 IF NOT EXISTS(SELECT 1 FROM public.embedding_configurations cfg JOIN public.embedding_workspace_policies p ON p.configuration_id=cfg.id AND p.workspace_id=w AND p.queries_allowed WHERE cfg.id=c AND cfg.enabled AND cfg.approved_policy_version=policy) THEN RAISE EXCEPTION 'Processing unavailable' USING ERRCODE='55000'; END IF;
 INSERT INTO public.embedding_query_approvals(user_id,workspace_id,configuration_id,policy_version) VALUES(actor,w,c,policy)
 ON CONFLICT(user_id,workspace_id,configuration_id) DO UPDATE SET revoked_at=NULL,policy_version=policy,created_at=clock_timestamp();
 ELSE UPDATE public.embedding_query_approvals SET revoked_at=clock_timestamp() WHERE user_id=actor AND workspace_id=w AND configuration_id=c; END IF;
 INSERT INTO public.access_audits(workspace_id,actor_user_id,action,target_type,target_id,request_id,resulting_value)
 VALUES(w,actor,'knowledge.query_processing.approval_changed','account',actor,COALESCE(NULLIF(current_setting('vaartiva.request_id',true),'')::uuid,gen_random_uuid()),CASE WHEN approve THEN policy ELSE 'WITHDRAWN' END);
 RETURN true;
END $$;
CREATE FUNCTION vaartiva_query_embedding_policy(w uuid,c text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT cfg.approved_policy_version::text FROM public.embedding_configurations cfg
 JOIN public.embedding_workspace_policies p ON p.configuration_id=cfg.id AND p.workspace_id=w AND p.queries_allowed
 JOIN public.embedding_query_approvals a ON a.configuration_id=cfg.id AND a.workspace_id=w AND a.user_id=public.vaartiva_registered_user_id() AND a.revoked_at IS NULL AND a.policy_version=cfg.approved_policy_version
 WHERE cfg.id=c AND cfg.enabled AND public.vaartiva_active_membership(w) IS NOT NULL
$$;
CREATE FUNCTION vaartiva_reserve_query_embedding(w uuid,c text,tokens integer) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF public.vaartiva_query_embedding_policy(w,c) IS NULL OR tokens NOT BETWEEN 1 AND 8000 THEN RETURN NULL; END IF;
 RETURN public.vaartiva_reserve_embedding(w,c,'QUERY',public.vaartiva_registered_user_id(),NULL,1,tokens);
END $$;
CREATE FUNCTION vaartiva_finish_query_embedding(request uuid,reported integer,code text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE usage public.embedding_usage;
BEGIN
 SELECT * INTO usage FROM public.embedding_usage WHERE id=request AND user_id=public.vaartiva_registered_user_id() AND operation='QUERY' FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 IF usage.status<>'RESERVED' THEN RETURN usage.status='SUCCEEDED'; END IF;
 IF reported IS NOT NULL AND reported NOT BETWEEN 1 AND usage.reserved_tokens THEN RAISE EXCEPTION 'Invalid usage' USING ERRCODE='23514'; END IF;
 UPDATE public.embedding_usage SET status=CASE WHEN reported IS NOT NULL THEN 'SUCCEEDED' WHEN code IN ('PROCESSING_NOT_APPROVED','PROCESSING_DISABLED','INVALID_CONFIGURATION','WORKER_CAPACITY') THEN 'CANCELLED' ELSE 'UNKNOWN' END,
 reported_tokens=reported,estimated_micro_usd=CASE WHEN reported IS NULL THEN NULL ELSE ceil(reported::numeric*micro_usd_per_million_tokens/1000000)::bigint END,
 failure_code=left(code,40),finished_at=clock_timestamp() WHERE id=request;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION vaartiva_set_query_embedding_approval(uuid,text,text,boolean),vaartiva_query_embedding_policy(uuid,text),vaartiva_reserve_query_embedding(uuid,text,integer),vaartiva_finish_query_embedding(uuid,integer,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_set_query_embedding_approval(uuid,text,text,boolean),vaartiva_query_embedding_policy(uuid,text),vaartiva_reserve_query_embedding(uuid,text,integer),vaartiva_finish_query_embedding(uuid,integer,text) TO vaartiva_app;
CREATE FUNCTION vaartiva_embedding_processing_notice(w uuid,c text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT jsonb_build_object('configuration',cfg.id,'provider',cfg.provider,'policyVersion',cfg.approved_policy_version,'notice',cfg.processing_notice,'queryApproved',public.vaartiva_query_embedding_policy(w,c) IS NOT NULL)
 FROM public.embedding_configurations cfg JOIN public.embedding_workspace_policies p ON p.configuration_id=cfg.id AND p.workspace_id=w
 WHERE cfg.id=c AND cfg.enabled AND public.vaartiva_active_membership(w) IS NOT NULL
$$;
REVOKE ALL ON FUNCTION vaartiva_embedding_processing_notice(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_embedding_processing_notice(uuid,text) TO vaartiva_app;
COMMIT;

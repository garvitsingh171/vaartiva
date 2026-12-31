BEGIN;
-- Augment the existing configuration, grant and usage ledgers. Legacy entries
-- retain their previous behavior until explicitly re-reviewed by an operator.
ALTER TABLE embedding_configurations
 ADD COLUMN processing_region varchar(6),
 ADD COLUMN provider_project_id varchar(100),
 ADD COLUMN expires_at timestamptz(6),
 ADD COLUMN review_hash varchar(64),
 ADD COLUMN retention_reference varchar(64),
 ADD CONSTRAINT embedding_regional_review_ck CHECK(
  (processing_region IS NULL AND provider_project_id IS NULL AND expires_at IS NULL
    AND review_hash IS NULL AND retention_reference IS NULL)
  OR (processing_region IS NOT NULL AND processing_region IN ('us','eu','global')
    AND provider_project_id IS NOT NULL AND provider_project_id ~ '^proj_[A-Za-z0-9_-]+$'
    AND expires_at IS NOT NULL
    AND review_hash IS NOT NULL AND review_hash ~ '^[0-9a-f]{64}$'
    AND retention_reference IS NOT NULL AND retention_reference ~ '^[0-9a-f]{64}$'
    AND approved_policy_version IS NOT NULL
    AND left(approved_policy_version,length(processing_region)+10)='APPROVED-'||upper(processing_region)||'-'));
ALTER TABLE embedding_workspace_policies
 ADD COLUMN policy_version varchar(100),
 ADD COLUMN revoked_at timestamptz(6);
ALTER TABLE embedding_usage ADD COLUMN policy_version varchar(100);

ALTER TABLE security_events DROP CONSTRAINT security_events_type_check,
 DROP CONSTRAINT security_events_target_check,
 ADD CONSTRAINT security_events_type_check CHECK (
   event_type IN ('account.profile.updated','account.preferences.updated','account.avatar.updated','account.avatar.removed',
    'authorization.denied','auth.registration.succeeded','auth.login.succeeded','auth.login.failed',
    'auth.password.reset.completed','auth.session.revoked','privacy.export.requested','privacy.export.completed',
    'privacy.export.failed','privacy.export.downloaded','privacy.deletion.requested','privacy.deletion.blocked',
    'privacy.deletion.access_revoked','privacy.deletion.completed','privacy.deletion.partial','privacy.retention.started',
    'privacy.retention.completed','privacy.retention.failed','file.cleanup.finished')
   OR (actor_type='SYSTEM' AND outcome='SUCCESS' AND target_id IS NOT NULL AND (
    (event_type IN ('workspace.transcription.approved','workspace.transcription.revoked')
     AND target_type IS NOT DISTINCT FROM 'WORKSPACE')
    OR (event_type IN ('embedding.operator.grant','embedding.operator.revoke-workspace')
     AND target_type IS NOT DISTINCT FROM 'WORKSPACE')
    OR (event_type IN ('embedding.operator.deploy','embedding.operator.revoke-deployment')
     AND target_type IS NOT DISTINCT FROM 'EMBEDDING_CONFIGURATION')
    OR (event_type IN ('transcription.deployment.approved','transcription.deployment.revoked')
     AND target_type IS NOT DISTINCT FROM 'TRANSCRIPTION_DEPLOYMENT')))),
 ADD CONSTRAINT security_events_target_check CHECK (
   (target_type IS NULL AND target_id IS NULL)
   OR (target_type IN ('ACCOUNT','DATA_EXPORT_REQUEST','ACCOUNT_DELETION_REQUEST','WORKSPACE_FILE') AND target_id IS NOT NULL)
   OR (target_type='WORKSPACE' AND target_id IS NOT NULL
       AND event_type IN ('workspace.transcription.approved','workspace.transcription.revoked','embedding.operator.grant','embedding.operator.revoke-workspace'))
   OR (target_type='EMBEDDING_CONFIGURATION' AND target_id IS NOT NULL
       AND event_type IN ('embedding.operator.deploy','embedding.operator.revoke-deployment'))
   OR (target_type='TRANSCRIPTION_DEPLOYMENT' AND target_id IS NOT NULL
       AND event_type IN ('transcription.deployment.approved','transcription.deployment.revoked')));

CREATE FUNCTION vaartiva_embedding_workspace_authorized(c text,w uuid,for_query boolean)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.embedding_configurations cfg
 JOIN public.embedding_workspace_policies p ON p.configuration_id=cfg.id AND p.workspace_id=w
 JOIN public.workspaces ws ON ws.id=p.workspace_id AND ws.closed_at IS NULL
 WHERE cfg.id=c AND cfg.enabled AND (cfg.expires_at IS NULL OR cfg.expires_at>statement_timestamp())
 AND p.revoked_at IS NULL AND (NOT for_query OR p.queries_allowed)
 AND (cfg.processing_region IS NULL AND p.policy_version IS NULL
      OR p.policy_version=cfg.approved_policy_version))
$$;
REVOKE ALL ON FUNCTION vaartiva_embedding_workspace_authorized(text,uuid,boolean) FROM PUBLIC;

CREATE OR REPLACE FUNCTION vaartiva_embedding_source_eligible(r uuid,c text) RETURNS boolean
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
 WHERE x.id=r AND x.status='READY' AND public.vaartiva_embedding_workspace_authorized(c,s.workspace_id,false)
 AND CASE s.visibility WHEN 'PRIVATE' THEN s.owner_membership_id=m.id WHEN 'ORGANIZATION' THEN m.role IN ('OWNER','ADMIN') ELSE false END)
$$;

CREATE OR REPLACE FUNCTION vaartiva_reserve_embedding(w uuid,c text,op text,actor uuid,j uuid,items integer,tokens integer) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE cfg public.embedding_configurations; policy public.embedding_workspace_policies; cost bigint; request uuid; global_day bigint; global_month bigint; tenant_day bigint; tenant_month bigint;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('embedding-budget:'||c,0));
 SELECT * INTO cfg FROM public.embedding_configurations WHERE id=c AND enabled FOR SHARE;
 SELECT * INTO policy FROM public.embedding_workspace_policies WHERE workspace_id=w AND configuration_id=c FOR SHARE;
 IF cfg.id IS NULL OR NOT public.vaartiva_embedding_workspace_authorized(c,w,op='QUERY')
 OR (op='DOCUMENT' AND NOT EXISTS(SELECT 1 FROM public.knowledge_embedding_jobs ej WHERE ej.id=j AND ej.configuration_id=c AND public.vaartiva_embedding_eligible(ej.run_id,c)))
 OR policy.workspace_id IS NULL OR items NOT BETWEEN 1 AND 16 OR tokens NOT BETWEEN 1 AND 32000 OR op NOT IN ('DOCUMENT','QUERY') THEN RETURN NULL; END IF;
 IF (SELECT count(*) FROM public.embedding_usage WHERE configuration_id=c AND status='RESERVED' AND created_at>clock_timestamp()-interval '2 minutes')>=2 THEN RETURN NULL; END IF;
 cost:=ceil(tokens::numeric*cfg.micro_usd_per_million_tokens/1000000)::bigint;
 SELECT COALESCE(sum(CASE WHEN created_at>=date_trunc('day',clock_timestamp(),'UTC') THEN COALESCE(estimated_micro_usd,reserved_micro_usd) ELSE 0 END),0),
 COALESCE(sum(COALESCE(estimated_micro_usd,reserved_micro_usd)),0),
 COALESCE(sum(CASE WHEN workspace_id=w AND created_at>=date_trunc('day',clock_timestamp(),'UTC') THEN COALESCE(estimated_micro_usd,reserved_micro_usd) ELSE 0 END),0),
 COALESCE(sum(CASE WHEN workspace_id=w THEN COALESCE(estimated_micro_usd,reserved_micro_usd) ELSE 0 END),0)
 INTO global_day,global_month,tenant_day,tenant_month FROM public.embedding_usage WHERE configuration_id=c AND created_at>=date_trunc('month',clock_timestamp(),'UTC') AND status<>'CANCELLED';
 IF global_day+cost>cfg.daily_micro_usd OR global_month+cost>cfg.monthly_micro_usd OR tenant_day+cost>policy.daily_micro_usd OR tenant_month+cost>policy.monthly_micro_usd THEN RETURN NULL; END IF;
 INSERT INTO public.embedding_usage(workspace_id,configuration_id,job_id,operation,user_id,item_count,reserved_tokens,pricing_version,pricing_effective_at,pricing_reference,micro_usd_per_million_tokens,reserved_micro_usd,policy_version)
 VALUES(w,c,j,op,actor,items,tokens,cfg.pricing_version,cfg.pricing_effective_at,cfg.pricing_reference,cfg.micro_usd_per_million_tokens,cost,cfg.approved_policy_version) RETURNING id INTO request;
 RETURN request;
END $$;

CREATE OR REPLACE FUNCTION vaartiva_set_embedding_approval(v uuid,c text,policy text,approve boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE s public.knowledge_scopes; member uuid; revised boolean;
BEGIN
 SELECT scope.* INTO s FROM public.knowledge_document_versions ver JOIN public.knowledge_documents d ON d.id=ver.document_id JOIN public.knowledge_scopes scope ON scope.id=d.scope_id
 WHERE ver.id=v AND d.deleted_at IS NULL AND public.vaartiva_knowledge_access(scope.id,'manage');
 SELECT m.id INTO member FROM public.workspace_members m WHERE m.workspace_id=s.workspace_id AND m.user_id=public.vaartiva_registered_user_id() AND m.removed_at IS NULL;
 IF member IS NULL OR s.visibility='MEETING' THEN RAISE EXCEPTION 'Processing unavailable' USING ERRCODE='42501'; END IF;
 PERFORM id FROM public.knowledge_document_versions WHERE id=v FOR UPDATE;
 IF approve THEN
 IF NOT EXISTS(SELECT 1 FROM public.embedding_configurations cfg JOIN public.embedding_workspace_policies p ON p.configuration_id=cfg.id AND p.workspace_id=s.workspace_id WHERE cfg.id=c AND cfg.enabled AND cfg.approved_policy_version=policy AND public.vaartiva_embedding_workspace_authorized(c,s.workspace_id,false)) THEN RAISE EXCEPTION 'Processing unavailable' USING ERRCODE='55000'; END IF;
 SELECT EXISTS(SELECT 1 FROM public.embedding_processing_approvals a WHERE a.version_id=v AND a.configuration_id=c AND a.policy_version<>policy) INTO revised;
 IF revised THEN
  DELETE FROM public.knowledge_embeddings e USING public.knowledge_ingestion_runs run
  WHERE e.run_id=run.id AND run.version_id=v AND e.configuration_id=c;
 END IF;
 INSERT INTO public.embedding_processing_approvals(version_id,configuration_id,approved_by_membership_id,policy_version) VALUES(v,c,member,policy)
 ON CONFLICT(version_id,configuration_id) DO UPDATE SET revoked_at=NULL,policy_version=EXCLUDED.policy_version,approved_by_membership_id=member,created_at=clock_timestamp();
 INSERT INTO public.knowledge_embedding_jobs(run_id,configuration_id) SELECT x.id,c FROM public.knowledge_ingestion_runs x WHERE x.version_id=v AND x.status='READY'
 ON CONFLICT(run_id,configuration_id) DO UPDATE SET status='QUEUED',next_index=CASE WHEN revised OR knowledge_embedding_jobs.status='CANCELLED' THEN 0 ELSE knowledge_embedding_jobs.next_index END,attempts=0,lease_token=NULL,lease_until=NULL,next_attempt_at=clock_timestamp() WHERE revised OR knowledge_embedding_jobs.status IN ('BLOCKED','BUDGET_EXHAUSTED','FAILED','CANCELLED');
 ELSE
 UPDATE public.embedding_processing_approvals SET revoked_at=clock_timestamp() WHERE version_id=v AND configuration_id=c;
 UPDATE public.knowledge_embedding_jobs SET status='CANCELLED',lease_token=NULL,lease_until=NULL WHERE configuration_id=c AND run_id IN(SELECT id FROM public.knowledge_ingestion_runs WHERE version_id=v);
 DELETE FROM public.knowledge_embeddings WHERE configuration_id=c AND run_id IN(SELECT id FROM public.knowledge_ingestion_runs WHERE version_id=v);
 END IF;
 INSERT INTO public.access_audits(workspace_id,actor_user_id,actor_membership_id,action,target_type,target_id,request_id,resulting_value)
 VALUES(s.workspace_id,public.vaartiva_registered_user_id(),member,'knowledge.processing.approval_changed','knowledge_version',v,COALESCE(NULLIF(current_setting('vaartiva.request_id',true),'')::uuid,gen_random_uuid()),CASE WHEN approve THEN policy ELSE 'WITHDRAWN' END);
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION vaartiva_claim_embedding() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE job public.knowledge_embedding_jobs; cfg public.embedding_configurations; chunks jsonb; w uuid; token uuid; request uuid; tokens integer;
BEGIN
 UPDATE public.embedding_usage SET status='UNKNOWN',failure_code='WORKER_LOST',finished_at=clock_timestamp() WHERE status='RESERVED' AND created_at<=clock_timestamp()-interval '2 minutes';
 UPDATE public.knowledge_embedding_jobs SET status='FAILED',failure_code='RETRY_EXHAUSTED',lease_token=NULL,lease_until=NULL WHERE status='PROCESSING' AND lease_until<=clock_timestamp() AND attempts>=3;
 SELECT * INTO job FROM public.knowledge_embedding_jobs WHERE attempts<3 AND next_attempt_at<=clock_timestamp() AND (status='QUEUED' OR (status='PROCESSING' AND lease_until<=clock_timestamp())) ORDER BY next_attempt_at,id FOR UPDATE SKIP LOCKED LIMIT 1;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF NOT public.vaartiva_embedding_eligible(job.run_id,job.configuration_id) THEN UPDATE public.knowledge_embedding_jobs SET status='BLOCKED',failure_code='PROCESSING_NOT_APPROVED',lease_token=NULL,lease_until=NULL WHERE id=job.id; RETURN jsonb_build_object('blocked',true); END IF;
 SELECT s.workspace_id INTO w FROM public.knowledge_ingestion_runs r JOIN public.knowledge_document_versions v ON v.id=r.version_id JOIN public.knowledge_documents d ON d.id=v.document_id JOIN public.knowledge_scopes s ON s.id=d.scope_id WHERE r.id=job.run_id;
 SELECT jsonb_agg(jsonb_build_object('index',x.index,'text',x.text,'contentHash',x.content_hash) ORDER BY x.index),sum(octet_length(x.text))::integer INTO chunks,tokens FROM (
 SELECT k.*,sum(octet_length(k.text)) OVER(ORDER BY k.index) AS cumulative_bytes FROM public.knowledge_chunks k
 WHERE k.run_id=job.run_id AND k.index>=job.next_index ORDER BY k.index LIMIT 16) x WHERE x.cumulative_bytes<=32000;
 IF chunks IS NULL THEN UPDATE public.knowledge_embedding_jobs SET status=CASE WHEN EXISTS(SELECT 1 FROM public.knowledge_chunks WHERE run_id=job.run_id AND index>=job.next_index) THEN 'FAILED' ELSE 'READY' END,failure_code=CASE WHEN EXISTS(SELECT 1 FROM public.knowledge_chunks WHERE run_id=job.run_id AND index>=job.next_index) THEN 'INPUT_LIMIT' ELSE NULL END,lease_token=NULL,lease_until=NULL WHERE id=job.id; RETURN jsonb_build_object('blocked',true); END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(chunks) x WHERE octet_length(x->>'text')>8000) THEN UPDATE public.knowledge_embedding_jobs SET status='FAILED',failure_code='INPUT_LIMIT' WHERE id=job.id; RETURN jsonb_build_object('blocked',true); END IF;
 request:=public.vaartiva_reserve_embedding(w,job.configuration_id,'DOCUMENT',NULL,job.id,jsonb_array_length(chunks),tokens);
 IF request IS NULL THEN UPDATE public.knowledge_embedding_jobs SET status=CASE WHEN (SELECT count(*) FROM public.embedding_usage WHERE status='RESERVED' AND created_at>clock_timestamp()-interval '2 minutes')>=2 THEN 'QUEUED' ELSE 'BUDGET_EXHAUSTED' END,failure_code='RESERVATION_UNAVAILABLE',next_attempt_at=clock_timestamp()+interval '5 seconds' WHERE id=job.id; RETURN jsonb_build_object('blocked',true); END IF;
 SELECT cfgrow.* INTO cfg FROM public.embedding_configurations cfgrow WHERE id=job.configuration_id;
 token:=gen_random_uuid();
 UPDATE public.knowledge_embedding_jobs SET status='PROCESSING',lease_token=token,lease_until=clock_timestamp()+interval '2 minutes',attempts=attempts+1 WHERE id=job.id;
 RETURN jsonb_build_object('id',job.id,'runId',job.run_id,'configuration',job.configuration_id,'leaseToken',token,'requestId',request,'policyVersion',cfg.approved_policy_version,'projectId',cfg.provider_project_id,'approvalExpiresAt',cfg.expires_at,'chunks',chunks);
END $$;

CREATE OR REPLACE FUNCTION vaartiva_embedding_request_eligible(request uuid,token uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.embedding_usage u JOIN public.knowledge_embedding_jobs j ON j.id=u.job_id
 JOIN public.embedding_configurations cfg ON cfg.id=u.configuration_id WHERE u.id=request AND u.status='RESERVED'
 AND (u.policy_version=cfg.approved_policy_version OR u.policy_version IS NULL AND cfg.processing_region IS NULL) AND j.lease_token=token AND j.lease_until>clock_timestamp() AND j.status='PROCESSING' AND public.vaartiva_embedding_eligible(j.run_id,j.configuration_id))
$$;

CREATE OR REPLACE FUNCTION vaartiva_finish_embedding(request uuid,token uuid,result jsonb,reported integer,code text,retryable boolean) RETURNS boolean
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
 IF NOT public.vaartiva_embedding_eligible(job.run_id,job.configuration_id)
 OR job.lease_until<=clock_timestamp()
 OR NOT EXISTS(SELECT 1 FROM public.embedding_configurations cfg WHERE cfg.id=usage.configuration_id
   AND (usage.policy_version=cfg.approved_policy_version OR usage.policy_version IS NULL AND cfg.processing_region IS NULL))
 THEN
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

CREATE OR REPLACE FUNCTION vaartiva_set_query_embedding_approval(w uuid,c text,policy text,approve boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE actor uuid:=public.vaartiva_registered_user_id();
BEGIN
 IF actor IS NULL OR public.vaartiva_active_membership(w) IS NULL THEN RAISE EXCEPTION 'Processing unavailable' USING ERRCODE='42501'; END IF;
 IF approve THEN
 IF NOT EXISTS(SELECT 1 FROM public.embedding_configurations cfg JOIN public.embedding_workspace_policies p ON p.configuration_id=cfg.id AND p.workspace_id=w AND p.queries_allowed WHERE cfg.id=c AND cfg.enabled AND cfg.approved_policy_version=policy AND public.vaartiva_embedding_workspace_authorized(c,w,true)) THEN RAISE EXCEPTION 'Processing unavailable' USING ERRCODE='55000'; END IF;
 INSERT INTO public.embedding_query_approvals(user_id,workspace_id,configuration_id,policy_version) VALUES(actor,w,c,policy)
 ON CONFLICT(user_id,workspace_id,configuration_id) DO UPDATE SET revoked_at=NULL,policy_version=policy,created_at=clock_timestamp();
 ELSE UPDATE public.embedding_query_approvals SET revoked_at=clock_timestamp() WHERE user_id=actor AND workspace_id=w AND configuration_id=c; END IF;
 INSERT INTO public.access_audits(workspace_id,actor_user_id,action,target_type,target_id,request_id,resulting_value)
 VALUES(w,actor,'knowledge.query_processing.approval_changed','account',actor,COALESCE(NULLIF(current_setting('vaartiva.request_id',true),'')::uuid,gen_random_uuid()),CASE WHEN approve THEN policy ELSE 'WITHDRAWN' END);
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION vaartiva_query_embedding_policy(w uuid,c text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT cfg.approved_policy_version::text FROM public.embedding_configurations cfg
 JOIN public.embedding_workspace_policies p ON p.configuration_id=cfg.id AND p.workspace_id=w AND p.queries_allowed
 JOIN public.embedding_query_approvals a ON a.configuration_id=cfg.id AND a.workspace_id=w AND a.user_id=public.vaartiva_registered_user_id() AND a.revoked_at IS NULL AND a.policy_version=cfg.approved_policy_version
 WHERE cfg.id=c AND cfg.enabled AND public.vaartiva_embedding_workspace_authorized(c,w,true) AND public.vaartiva_active_membership(w) IS NOT NULL
$$;

CREATE OR REPLACE FUNCTION vaartiva_embedding_processing_notice(w uuid,c text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT jsonb_build_object('configuration',cfg.id,'provider',cfg.provider,'policyVersion',cfg.approved_policy_version,'notice',cfg.processing_notice,'region',cfg.processing_region,'expiresAt',cfg.expires_at,'model',cfg.model,'queryApproved',public.vaartiva_query_embedding_policy(w,c) IS NOT NULL)
 FROM public.embedding_configurations cfg JOIN public.embedding_workspace_policies p ON p.configuration_id=cfg.id AND p.workspace_id=w
 WHERE cfg.id=c AND cfg.enabled AND public.vaartiva_embedding_workspace_authorized(c,w,false) AND public.vaartiva_active_membership(w) IS NOT NULL
$$;

COMMIT;

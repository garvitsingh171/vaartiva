BEGIN;
CREATE TABLE agent_memory_preferences (
 membership_id uuid PRIMARY KEY,
 workspace_id uuid NOT NULL,
 enabled boolean NOT NULL DEFAULT false,
 policy_version varchar(100) NOT NULL,
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 updated_at timestamptz(6) NOT NULL DEFAULT now(),
 CONSTRAINT agent_memory_preferences_scope_uq UNIQUE(workspace_id,membership_id),
 FOREIGN KEY(workspace_id,membership_id) REFERENCES workspace_members(workspace_id,id) ON DELETE RESTRICT
);
CREATE TABLE agent_memories (
 id uuid PRIMARY KEY,
 workspace_id uuid NOT NULL,
 scope_id uuid NOT NULL,
 owner_membership_id uuid NOT NULL,
 category varchar(32) NOT NULL CHECK(category IN ('PREFERENCE','APPROVED_CONTEXT')),
 purpose varchar(32) NOT NULL CHECK(purpose IN ('PERSONAL_ASSISTANCE','ORGANIZATION_ASSISTANCE')),
 content varchar(2000),
 origin varchar(20) NOT NULL CHECK(origin IN ('USER_SUPPLIED','SOURCE_APPROVED')),
 policy_version varchar(100) NOT NULL,
 request_digest varchar(64) NOT NULL CHECK(request_digest ~ '^[a-f0-9]{64}$'),
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 expires_at timestamptz(6) NOT NULL,
 revoked_at timestamptz(6),
 deleted_at timestamptz(6),
 cleaned_at timestamptz(6),
 created_at timestamptz(6) NOT NULL DEFAULT now(),
 updated_at timestamptz(6) NOT NULL DEFAULT now(),
 FOREIGN KEY(workspace_id,scope_id) REFERENCES knowledge_scopes(workspace_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(workspace_id,owner_membership_id) REFERENCES workspace_members(workspace_id,id) ON DELETE RESTRICT,
 CHECK(expires_at>created_at AND (content IS NULL OR length(btrim(content))>0) AND (cleaned_at IS NULL OR content IS NULL))
);
CREATE TABLE agent_memory_sources (
 memory_id uuid NOT NULL REFERENCES agent_memories(id) ON DELETE RESTRICT,
 document_id uuid NOT NULL,
 version_id uuid NOT NULL,
 run_id uuid NOT NULL,
 block integer NOT NULL CHECK(block>=0),
 start_offset integer NOT NULL CHECK(start_offset>=0),
 end_offset integer NOT NULL CHECK(end_offset>start_offset AND end_offset-start_offset<=10000),
 PRIMARY KEY(memory_id,document_id,version_id,run_id,block,start_offset,end_offset),
 FOREIGN KEY(document_id,version_id) REFERENCES knowledge_document_versions(document_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(version_id,run_id) REFERENCES knowledge_ingestion_runs(version_id,id) ON DELETE RESTRICT
);
CREATE INDEX agent_memories_list_idx ON agent_memories(workspace_id,scope_id,created_at DESC,id DESC);
CREATE INDEX agent_memories_cleanup_idx ON agent_memories(expires_at,id) WHERE cleaned_at IS NULL;
CREATE INDEX agent_memory_sources_document_idx ON agent_memory_sources(document_id,memory_id);
ALTER TABLE retention_holds DROP CONSTRAINT retention_hold_category_check;
ALTER TABLE retention_holds ADD CONSTRAINT retention_hold_category_check CHECK(category IN ('AUTH_SESSION','AUTH_VERIFICATION','PRIVACY_CHALLENGE','SECURITY_EVENT','DOCUMENT_VERSION','WORKSPACE_FILE','KNOWLEDGE_DOCUMENT','AGENT_MEMORY'));

CREATE FUNCTION vaartiva_memory_access(mid uuid,operation text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT operation IN ('read','manage') AND EXISTS(
 SELECT 1 FROM public.agent_memories m JOIN public.knowledge_scopes s ON s.id=m.scope_id
 JOIN public.workspaces w ON w.id=m.workspace_id AND w.closed_at IS NULL
 JOIN public.workspace_members member ON member.workspace_id=m.workspace_id AND member.user_id=public.vaartiva_registered_user_id() AND member.removed_at IS NULL
 WHERE m.id=mid AND (s.visibility='PRIVATE' AND s.owner_membership_id=m.owner_membership_id AND member.id=m.owner_membership_id
 OR s.visibility='ORGANIZATION' AND w.type='ORGANIZATION' AND (operation='read' OR member.role IN ('OWNER','ADMIN')))
 AND (operation='manage' OR (
 m.deleted_at IS NULL AND m.revoked_at IS NULL AND m.cleaned_at IS NULL AND m.expires_at>clock_timestamp()
 AND EXISTS(SELECT 1 FROM public.knowledge_governance_policies p WHERE p.workspace_id=m.workspace_id AND p.version=m.policy_version
 AND CASE s.visibility WHEN 'PRIVATE' THEN p.personal_memory_allowed AND EXISTS(SELECT 1 FROM public.agent_memory_preferences pref WHERE pref.membership_id=member.id AND pref.enabled AND pref.policy_version=p.version) WHEN 'ORGANIZATION' THEN p.organization_memory_allowed ELSE false END)
 AND NOT EXISTS(SELECT 1 FROM public.agent_memory_sources src
 LEFT JOIN public.knowledge_document_versions v ON v.id=src.version_id AND v.document_id=src.document_id
 LEFT JOIN public.knowledge_ingestion_runs r ON r.id=src.run_id AND r.version_id=v.id
 WHERE src.memory_id=m.id AND (v.id IS NULL OR v.status<>'READY' OR v.scan_status<>'CLEAN' OR v.cleaned_at IS NOT NULL OR r.status IS DISTINCT FROM 'READY' OR NOT public.vaartiva_knowledge_document_access(src.document_id,'read'))))))
$$;
ALTER TABLE agent_memory_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_memories ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_memory_sources ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON agent_memory_preferences,agent_memories,agent_memory_sources TO vaartiva_app;
CREATE POLICY memory_preference_read ON agent_memory_preferences FOR SELECT TO vaartiva_app USING(EXISTS(SELECT 1 FROM workspace_members m WHERE m.id=membership_id AND m.user_id=vaartiva_registered_user_id() AND m.removed_at IS NULL));
CREATE POLICY memory_read ON agent_memories FOR SELECT TO vaartiva_app USING(vaartiva_memory_access(id,'read'));
CREATE POLICY memory_source_read ON agent_memory_sources FOR SELECT TO vaartiva_app USING(vaartiva_memory_access(memory_id,'read'));
REVOKE ALL ON FUNCTION vaartiva_memory_access(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_memory_access(uuid,text) TO vaartiva_app;

CREATE FUNCTION vaartiva_set_memory_preference(w uuid,v text,expected integer,allowed boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE member uuid; policy public.knowledge_governance_policies; prior public.agent_memory_preferences;
BEGIN
 IF w IS NULL OR v IS NULL OR expected IS NULL OR expected<0 OR allowed IS NULL THEN RAISE EXCEPTION 'Invalid preference' USING ERRCODE='22023'; END IF;
 SELECT * INTO policy FROM public.knowledge_governance_policies WHERE workspace_id=w FOR SHARE;
 SELECT m.id INTO member FROM public.workspace_members m JOIN public.workspaces workspace ON workspace.id=m.workspace_id AND workspace.closed_at IS NULL WHERE m.workspace_id=w AND m.user_id=public.vaartiva_registered_user_id() AND m.removed_at IS NULL;
 IF member IS NULL THEN RAISE EXCEPTION 'Memory unavailable' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('memory-policy:'||member::text,0));
 IF allowed AND (policy.workspace_id IS NULL OR policy.version<>v OR NOT policy.personal_memory_allowed OR policy.memory_max_age_seconds IS NULL) THEN RAISE EXCEPTION 'Approved memory policy required' USING ERRCODE='55000'; END IF;
 SELECT * INTO prior FROM public.agent_memory_preferences WHERE membership_id=member;
 IF COALESCE(prior.revision,0)<>expected THEN RAISE EXCEPTION 'Preference changed' USING ERRCODE='40001'; END IF;
 INSERT INTO public.agent_memory_preferences(membership_id,workspace_id,enabled,policy_version) VALUES(member,w,allowed,v)
 ON CONFLICT(membership_id) DO UPDATE SET enabled=allowed,policy_version=v,revision=agent_memory_preferences.revision+1,updated_at=clock_timestamp();
 IF NOT allowed THEN UPDATE public.agent_memories SET revoked_at=COALESCE(revoked_at,clock_timestamp()) WHERE owner_membership_id=member AND scope_id IN (SELECT id FROM public.knowledge_scopes WHERE visibility='PRIVATE') AND deleted_at IS NULL; END IF;
 INSERT INTO public.access_audits(workspace_id,actor_user_id,action,target_type,target_id,request_id,resulting_value) VALUES(w,public.vaartiva_registered_user_id(),'memory.preference.changed','knowledge',member,gen_random_uuid(),CASE WHEN allowed THEN 'ENABLED' ELSE 'WITHDRAWN' END);
 RETURN true;
END $$;

CREATE FUNCTION vaartiva_save_memory(mid uuid,sid uuid,expected integer,body text,cat text,purpose text,pversion text,expiry timestamptz,sources jsonb,digest text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE scope public.knowledge_scopes; member public.workspace_members; policy public.knowledge_governance_policies; prior public.agent_memories; src jsonb; source_doc public.knowledge_documents; source_version public.knowledge_document_versions; source_run public.knowledge_ingestion_runs; block_text text;
BEGIN
 IF mid IS NULL OR sid IS NULL OR expected IS NULL OR expected<0 OR body IS NULL OR cat IS NULL OR purpose IS NULL OR pversion IS NULL OR expiry IS NULL OR sources IS NULL OR digest IS NULL THEN RAISE EXCEPTION 'Invalid memory command' USING ERRCODE='22023'; END IF;
 SELECT * INTO scope FROM public.knowledge_scopes WHERE id=sid;
 SELECT * INTO policy FROM public.knowledge_governance_policies WHERE workspace_id=scope.workspace_id FOR SHARE;
 SELECT m.* INTO member FROM public.workspace_members m JOIN public.workspaces w ON w.id=m.workspace_id AND w.closed_at IS NULL WHERE m.workspace_id=scope.workspace_id AND m.user_id=public.vaartiva_registered_user_id() AND m.removed_at IS NULL;
 IF member.id IS NULL OR scope.visibility NOT IN ('PRIVATE','ORGANIZATION') OR (scope.visibility='PRIVATE' AND scope.owner_membership_id<>member.id) OR (scope.visibility='ORGANIZATION' AND (member.role NOT IN ('OWNER','ADMIN') OR NOT public.vaartiva_knowledge_access(sid,'manage'))) THEN RAISE EXCEPTION 'Memory unavailable' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('memory-policy:'||member.id::text,0));
 IF policy.workspace_id IS NULL OR policy.version<>pversion OR policy.memory_max_age_seconds IS NULL OR expiry<=clock_timestamp() OR expiry>clock_timestamp()+make_interval(secs=>policy.memory_max_age_seconds) OR
 (scope.visibility='PRIVATE' AND (NOT policy.personal_memory_allowed OR purpose<>'PERSONAL_ASSISTANCE' OR NOT EXISTS(SELECT 1 FROM public.agent_memory_preferences p WHERE p.membership_id=member.id AND p.enabled AND p.policy_version=pversion))) OR
 (scope.visibility='ORGANIZATION' AND (NOT policy.organization_memory_allowed OR purpose<>'ORGANIZATION_ASSISTANCE' OR cat<>'APPROVED_CONTEXT')) THEN RAISE EXCEPTION 'Memory policy restricted' USING ERRCODE='55000'; END IF;
 IF length(btrim(body)) NOT BETWEEN 1 AND 2000 OR cat NOT IN ('PREFERENCE','APPROVED_CONTEXT') OR jsonb_typeof(sources)<>'array' OR jsonb_array_length(sources)>10 THEN RAISE EXCEPTION 'Invalid memory' USING ERRCODE='22023'; END IF;
 -- Serialize per-source deletions and validate exact provenance before committing.
 FOR src IN SELECT value FROM jsonb_array_elements(sources) ORDER BY value->>'documentId' LOOP
  SELECT * INTO source_doc FROM public.knowledge_documents WHERE id=(src->>'documentId')::uuid FOR SHARE;
  SELECT * INTO source_version FROM public.knowledge_document_versions WHERE id=(src->>'versionId')::uuid AND document_id=source_doc.id;
  SELECT * INTO source_run FROM public.knowledge_ingestion_runs WHERE id=(src->>'runId')::uuid AND version_id=source_version.id;
  block_text:=source_run.blocks->((src->>'block')::integer)->>'text';
  IF source_doc.id IS NULL OR source_doc.scope_id<>sid OR source_doc.deleted_at IS NOT NULL OR NOT public.vaartiva_knowledge_document_access(source_doc.id,'read') OR source_version.status IS DISTINCT FROM 'READY' OR source_version.scan_status IS DISTINCT FROM 'CLEAN' OR source_version.cleaned_at IS NOT NULL OR source_run.status IS DISTINCT FROM 'READY' OR block_text IS NULL OR (src->>'start')::integer<0 OR (src->>'end')::integer>length(block_text) OR (src->>'end')::integer<=(src->>'start')::integer THEN RAISE EXCEPTION 'Memory source unavailable' USING ERRCODE='42501'; END IF;
 END LOOP;
 PERFORM pg_advisory_xact_lock(hashtextextended('memory-capacity:'||sid::text,0));
 SELECT * INTO prior FROM public.agent_memories WHERE id=mid FOR UPDATE;
 IF FOUND THEN
  IF prior.scope_id<>sid OR NOT public.vaartiva_memory_access(mid,'manage') OR prior.deleted_at IS NOT NULL OR prior.revoked_at IS NOT NULL OR prior.cleaned_at IS NOT NULL THEN RAISE EXCEPTION 'Memory unavailable' USING ERRCODE='42501'; END IF;
  IF expected=0 AND prior.request_digest=digest THEN RETURN prior.id; END IF;
  IF prior.revision<>expected THEN RAISE EXCEPTION 'Memory changed' USING ERRCODE='40001'; END IF;
  UPDATE public.agent_memories SET content=body,category=cat,purpose=vaartiva_save_memory.purpose,policy_version=pversion,expires_at=expiry,request_digest=digest,revision=revision+1,updated_at=clock_timestamp(),origin=CASE WHEN jsonb_array_length(sources)=0 THEN 'USER_SUPPLIED' ELSE 'SOURCE_APPROVED' END WHERE id=mid;
  DELETE FROM public.agent_memory_sources WHERE memory_id=mid;
 ELSE
  IF expected<>0 OR (SELECT count(*) FROM public.agent_memories WHERE scope_id=sid AND deleted_at IS NULL AND revoked_at IS NULL AND expires_at>clock_timestamp())>=1000 THEN RAISE EXCEPTION 'Memory capacity or revision conflict' USING ERRCODE='55000'; END IF;
  INSERT INTO public.agent_memories(id,workspace_id,scope_id,owner_membership_id,category,purpose,content,origin,policy_version,request_digest,expires_at) VALUES(mid,scope.workspace_id,sid,member.id,cat,purpose,body,CASE WHEN jsonb_array_length(sources)=0 THEN 'USER_SUPPLIED' ELSE 'SOURCE_APPROVED' END,pversion,digest,expiry);
 END IF;
 FOR src IN SELECT value FROM jsonb_array_elements(sources) LOOP
  INSERT INTO public.agent_memory_sources(memory_id,document_id,version_id,run_id,block,start_offset,end_offset) VALUES(mid,(src->>'documentId')::uuid,(src->>'versionId')::uuid,(src->>'runId')::uuid,(src->>'block')::integer,(src->>'start')::integer,(src->>'end')::integer) ON CONFLICT DO NOTHING;
 END LOOP;
 INSERT INTO public.access_audits(workspace_id,actor_user_id,action,target_type,target_id,request_id,resulting_value) VALUES(scope.workspace_id,public.vaartiva_registered_user_id(),CASE WHEN expected=0 THEN 'memory.created' ELSE 'memory.updated' END,'knowledge',mid,gen_random_uuid(),'APPROVED');
 RETURN mid;
END $$;
REVOKE ALL ON FUNCTION vaartiva_set_memory_preference(uuid,text,integer,boolean),vaartiva_save_memory(uuid,uuid,integer,text,text,text,text,timestamptz,jsonb,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_set_memory_preference(uuid,text,integer,boolean),vaartiva_save_memory(uuid,uuid,integer,text,text,text,text,timestamptz,jsonb,text) TO vaartiva_app;
COMMIT;

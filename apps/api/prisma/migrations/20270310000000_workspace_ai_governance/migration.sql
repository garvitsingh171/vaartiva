BEGIN;
-- Preserve all existing approvals and effective settings. No enabled policy is seeded.
ALTER TABLE knowledge_governance_policies ADD COLUMN revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 ADD COLUMN approval_scope jsonb NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(approval_scope)='object');

-- A deployment authorization is not a workspace settings source. It contains no
-- provider credential and can only be provisioned/revoked by deployment tooling.
CREATE TABLE ai_deployment_authorizations (
 id varchar(32) PRIMARY KEY CHECK(id='local-synthetic'),
 max_age_seconds integer NOT NULL CHECK(max_age_seconds BETWEEN 60 AND 86400),
 authorized_at timestamptz(6) NOT NULL DEFAULT now(),
 revoked_at timestamptz(6)
);
ALTER TABLE ai_deployment_authorizations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ai_deployment_authorizations FROM PUBLIC,vaartiva_app,vaartiva_auth,vaartiva_privacy;

CREATE FUNCTION vaartiva_ai_preferences(p public.knowledge_governance_policies) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT jsonb_build_object(
 'publicAiAllowed',p.public_ai_allowed,
 'publicAiVoiceAllowed',p.public_ai_voice_allowed,
 'liveTranscriptionAllowed',p.live_transcription_allowed,
 'selectiveTranscriptionAllowed',p.selective_transcription_allowed,
 'transcriptAiContextAllowed',p.transcript_ai_context_allowed,
 'transcriptIndexingAllowed',p.transcript_indexing_allowed,
 'keywordActivationAllowed',p.keyword_activation_allowed,
 'proactiveFacilitationAllowed',p.proactive_facilitation_allowed,
 'personalMemoryAllowed',p.personal_memory_allowed,
 'organizationMemoryAllowed',p.organization_memory_allowed,
 'publicAiMaxAgeSeconds',p.public_ai_max_age_seconds,
 'transcriptionMaxAgeSeconds',p.transcription_max_age_seconds,
 'transcriptMaxAgeSeconds',p.transcript_max_age_seconds,
 'memoryMaxAgeSeconds',p.memory_max_age_seconds)
$$;
REVOKE ALL ON FUNCTION vaartiva_ai_preferences(public.knowledge_governance_policies) FROM PUBLIC;
-- Approval envelope is a snapshot of reviewed scope, not a second effective policy.
UPDATE knowledge_governance_policies p SET approval_scope=public.vaartiva_ai_preferences(p);

CREATE FUNCTION vaartiva_ai_policy_metadata() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF TG_OP='INSERT' THEN
  NEW.revision:=1;
  IF NEW.approval_scope='{}'::jsonb THEN NEW.approval_scope:=public.vaartiva_ai_preferences(NEW); END IF;
 ELSE NEW.revision:=OLD.revision+1;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION vaartiva_ai_policy_metadata() FROM PUBLIC;
CREATE TRIGGER ai_policy_metadata BEFORE INSERT OR UPDATE ON knowledge_governance_policies
 FOR EACH ROW EXECUTE FUNCTION vaartiva_ai_policy_metadata();

CREATE FUNCTION vaartiva_workspace_ai_member(w uuid,manage boolean) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE member uuid;
BEGIN
 SELECT m.id INTO member FROM public.workspace_members m JOIN public.workspaces s ON s.id=m.workspace_id AND s.closed_at IS NULL
 WHERE m.workspace_id=w AND public.vaartiva_workspace_scope()=w AND m.user_id=public.vaartiva_registered_user_id() AND m.removed_at IS NULL
 AND (s.type='ORGANIZATION' OR s.type='PERSONAL' AND m.role='OWNER') AND (NOT manage OR m.role='OWNER');
 IF member IS NULL THEN RAISE EXCEPTION 'Workspace settings unavailable' USING ERRCODE='42501'; END IF;
 RETURN member;
END $$;
REVOKE ALL ON FUNCTION vaartiva_workspace_ai_member(uuid,boolean) FROM PUBLIC;

CREATE FUNCTION vaartiva_local_ai_authorization(w uuid) RETURNS integer
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 PERFORM public.vaartiva_workspace_ai_member(w,false);
 RETURN (SELECT max_age_seconds FROM public.ai_deployment_authorizations WHERE id='local-synthetic' AND revoked_at IS NULL);
END $$;
REVOKE ALL ON FUNCTION vaartiva_local_ai_authorization(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_local_ai_authorization(uuid) TO vaartiva_app;

CREATE FUNCTION vaartiva_save_workspace_ai(w uuid,expected integer,changes jsonb,confirmed boolean,local_ready boolean) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE p public.knowledge_governance_policies; next jsonb; previous jsonb; scope jsonb; k text; member uuid; previous_version text;
 age integer; material boolean:=false; request uuid:=COALESCE(public.vaartiva_uuid_setting('vaartiva.request_id'),gen_random_uuid());
BEGIN
 -- Serialize local approval revocation/ceiling changes before taking workspace
 -- locks. Deployment tooling uses the same grant -> workspace -> session order.
 member:=public.vaartiva_workspace_ai_member(w,true);
 PERFORM id FROM public.ai_deployment_authorizations WHERE id='local-synthetic' FOR SHARE;
 -- Same order as membership mutations. Lock current media sessions before policy:
 -- processing commits lock a media session and then share-lock its policy.
 PERFORM id FROM public.workspaces WHERE id=w FOR UPDATE;
 member:=public.vaartiva_workspace_ai_member(w,true);
 PERFORM id FROM public.meeting_media_sessions WHERE workspace_id=w AND ended_at IS NULL ORDER BY id FOR UPDATE;
 SELECT * INTO p FROM public.knowledge_governance_policies WHERE workspace_id=w FOR UPDATE;
 previous_version:=p.version;
 IF expected IS NULL OR expected<0 OR expected<>COALESCE(p.revision,0) THEN RAISE EXCEPTION 'AI settings changed' USING ERRCODE='40001'; END IF;
 IF confirmed IS DISTINCT FROM true OR jsonb_typeof(changes) IS DISTINCT FROM 'object' OR changes='{}'::jsonb
 THEN RAISE EXCEPTION 'Confirmed settings required' USING ERRCODE='22023'; END IF;
 IF p.workspace_id IS NULL THEN
  SELECT max_age_seconds INTO age FROM public.ai_deployment_authorizations WHERE id='local-synthetic' AND revoked_at IS NULL;
  IF local_ready IS DISTINCT FROM true OR age IS NULL THEN RAISE EXCEPTION 'Operator approval required' USING ERRCODE='55000'; END IF;
  p.workspace_id:=w;p.version:='APPROVED-local-'||gen_random_uuid()::text;
  p.approval_reference:='local-synthetic:'||public.vaartiva_registered_user_id()::text||':'||request::text;
  p.notice:='Synthetic local testing only. Deterministic test replies are not generative AI. Test voice is silent. Use synthetic content only. Meeting host activation and separate participant consent remain required. No real audio or external-provider processing is authorized.';
  p.public_ai_provider_id:='mock-local';p.public_ai_max_age_seconds:=age;
  p.public_ai_allowed:=false;p.public_ai_voice_allowed:=false;p.live_transcription_allowed:=false;p.selective_transcription_allowed:=false;
  p.transcript_ai_context_allowed:=false;p.transcript_indexing_allowed:=false;p.keyword_activation_allowed:=false;p.proactive_facilitation_allowed:=false;
  p.personal_memory_allowed:=false;p.organization_memory_allowed:=false;
  p.approval_scope:=public.vaartiva_ai_preferences(p)||jsonb_build_object('publicAiAllowed',true,'publicAiVoiceAllowed',true,'publicAiMaxAgeSeconds',age);
 END IF;
 previous:=public.vaartiva_ai_preferences(p);next:=previous||changes;scope:=p.approval_scope;
 FOR k IN SELECT jsonb_object_keys(changes) LOOP
  IF NOT previous ? k THEN RAISE EXCEPTION 'Unsupported setting' USING ERRCODE='22023'; END IF;
  IF k = ANY(ARRAY['publicAiAllowed','publicAiVoiceAllowed','liveTranscriptionAllowed','selectiveTranscriptionAllowed','transcriptAiContextAllowed','transcriptIndexingAllowed','keywordActivationAllowed','proactiveFacilitationAllowed','personalMemoryAllowed','organizationMemoryAllowed']) THEN
   IF jsonb_typeof(changes->k) IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'Boolean required' USING ERRCODE='22023'; END IF;
   IF (changes->>k)::boolean AND NOT COALESCE((scope->>k)::boolean,false) THEN RAISE EXCEPTION 'Operator approval required' USING ERRCODE='55000'; END IF;
   IF (changes->>k)::boolean AND NOT (previous->>k)::boolean THEN material:=true; END IF;
  ELSE
   IF changes->k IS DISTINCT FROM previous->k AND (jsonb_typeof(changes->k) IS DISTINCT FROM 'number'
    OR (changes->>k)!~'^[1-9][0-9]{0,8}$' OR (changes->>k)::integer>COALESCE((scope->>k)::integer,0))
   THEN RAISE EXCEPTION 'Retention outside approved scope' USING ERRCODE='22023'; END IF;
   IF changes->k IS DISTINCT FROM previous->k THEN material:=true; END IF;
  END IF;
 END LOOP;
 IF (next->>'publicAiAllowed')::boolean AND (next->>'publicAiMaxAgeSeconds') IS NULL
 OR (next->>'liveTranscriptionAllowed')::boolean AND (next->>'transcriptionMaxAgeSeconds') IS NULL
 THEN RAISE EXCEPTION 'Approved retention required' USING ERRCODE='22023'; END IF;
 -- Local authorization cannot be repurposed to add mock approval to an existing
 -- operator policy, change its provider/notice, or approve any external purpose.
 IF p.public_ai_provider_id='mock-local' AND ((next->>'publicAiAllowed')::boolean AND NOT (previous->>'publicAiAllowed')::boolean
 OR (next->>'publicAiVoiceAllowed')::boolean AND NOT (previous->>'publicAiVoiceAllowed')::boolean) THEN
  IF local_ready IS DISTINCT FROM true OR NOT EXISTS(SELECT 1 FROM public.ai_deployment_authorizations WHERE id='local-synthetic' AND revoked_at IS NULL)
  THEN RAISE EXCEPTION 'Local deployment authorization required' USING ERRCODE='55000'; END IF;
 END IF;
 IF p.revision IS NOT NULL AND next=previous THEN RETURN p.revision; END IF;
 IF p.revision IS NULL THEN
  INSERT INTO public.knowledge_governance_policies(workspace_id,version,approval_reference,notice,public_ai_provider_id,approval_scope,public_ai_allowed,public_ai_voice_allowed,live_transcription_allowed,selective_transcription_allowed,transcript_ai_context_allowed,transcript_indexing_allowed,keyword_activation_allowed,proactive_facilitation_allowed,personal_memory_allowed,organization_memory_allowed,public_ai_max_age_seconds,transcription_max_age_seconds,transcript_max_age_seconds,memory_max_age_seconds)
  VALUES(w,p.version,p.approval_reference,p.notice,p.public_ai_provider_id,p.approval_scope,(next->>'publicAiAllowed')::boolean,(next->>'publicAiVoiceAllowed')::boolean,(next->>'liveTranscriptionAllowed')::boolean,(next->>'selectiveTranscriptionAllowed')::boolean,(next->>'transcriptAiContextAllowed')::boolean,(next->>'transcriptIndexingAllowed')::boolean,(next->>'keywordActivationAllowed')::boolean,(next->>'proactiveFacilitationAllowed')::boolean,(next->>'personalMemoryAllowed')::boolean,(next->>'organizationMemoryAllowed')::boolean,(next->>'publicAiMaxAgeSeconds')::integer,(next->>'transcriptionMaxAgeSeconds')::integer,(next->>'transcriptMaxAgeSeconds')::integer,(next->>'memoryMaxAgeSeconds')::integer) RETURNING * INTO p;
 ELSE
  IF material THEN p.version:='APPROVED-ws-'||gen_random_uuid()::text; END IF;
 UPDATE public.knowledge_governance_policies SET
 public_ai_allowed=(next->>'publicAiAllowed')::boolean,
 public_ai_voice_allowed=(next->>'publicAiVoiceAllowed')::boolean,
 live_transcription_allowed=(next->>'liveTranscriptionAllowed')::boolean,
 selective_transcription_allowed=(next->>'selectiveTranscriptionAllowed')::boolean,
 transcript_ai_context_allowed=(next->>'transcriptAiContextAllowed')::boolean,
 transcript_indexing_allowed=(next->>'transcriptIndexingAllowed')::boolean,
 keyword_activation_allowed=(next->>'keywordActivationAllowed')::boolean,
 proactive_facilitation_allowed=(next->>'proactiveFacilitationAllowed')::boolean,
 personal_memory_allowed=(next->>'personalMemoryAllowed')::boolean,
 organization_memory_allowed=(next->>'organizationMemoryAllowed')::boolean,
 public_ai_max_age_seconds=(next->>'publicAiMaxAgeSeconds')::integer,
 transcription_max_age_seconds=(next->>'transcriptionMaxAgeSeconds')::integer,
 transcript_max_age_seconds=(next->>'transcriptMaxAgeSeconds')::integer,
 memory_max_age_seconds=(next->>'memoryMaxAgeSeconds')::integer,version=p.version WHERE workspace_id=w RETURNING * INTO p;
 END IF;
 INSERT INTO public.access_audits(workspace_id,actor_user_id,actor_membership_id,action,target_type,target_id,previous_value,resulting_value,request_id)
 VALUES(w,public.vaartiva_registered_user_id(),member,'workspace.ai.updated','knowledge_governance_policy',w,
 jsonb_build_object('revision',expected,'version',previous_version,'preferences',previous)::text,
 jsonb_build_object('revision',p.revision,'version',p.version,'preferences',public.vaartiva_ai_preferences(p))::text,request);
 RETURN p.revision;
END $$;
REVOKE ALL ON FUNCTION vaartiva_save_workspace_ai(uuid,integer,jsonb,boolean,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_save_workspace_ai(uuid,integer,jsonb,boolean,boolean) TO vaartiva_app;

-- Existing terminal cleanup must preserve held, invalidated bytes as well.
CREATE OR REPLACE FUNCTION vaartiva_ai_transition() RETURNS trigger LANGUAGE plpgsql
 SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF OLD.status IN ('COMPLETED','CANCELLED','FAILED','TIMED_OUT') AND NEW.status<>OLD.status
 THEN RAISE EXCEPTION 'Terminal AI turn is stable' USING ERRCODE='55000'; END IF;
 IF OLD.status='QUEUED' AND NEW.status NOT IN ('QUEUED','GENERATING','CANCELLED','FAILED','TIMED_OUT')
 OR OLD.status='GENERATING' AND NEW.status NOT IN ('GENERATING','SPEAKING','COMPLETED','CANCELLED','FAILED','TIMED_OUT')
 OR OLD.status='SPEAKING' AND NEW.status NOT IN ('SPEAKING','COMPLETED','CANCELLED','FAILED','TIMED_OUT')
 THEN RAISE EXCEPTION 'Invalid AI turn transition' USING ERRCODE='55000'; END IF;
 NEW.state_version:=OLD.state_version+1;
 NEW.updated_at:=clock_timestamp();
 IF NEW.status IN ('COMPLETED','CANCELLED','FAILED','TIMED_OUT') THEN NEW.execution_stage:='DONE'; END IF;
 IF NEW.status IN ('CANCELLED','FAILED','TIMED_OUT') AND OLD.status IN ('QUEUED','GENERATING') AND NOT (NEW.invalidated_at IS NOT NULL AND EXISTS(SELECT 1 FROM public.retention_holds h WHERE h.category='AI_INTERACTION' AND h.resource_id=NEW.id AND h.released_at IS NULL)) THEN NEW.response:=NULL; END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION vaartiva_ai_clear_incomplete() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.status IN ('FAILED','CANCELLED') AND NEW.audio_state='NONE' AND NEW.response IS NOT NULL
 AND NOT (NEW.invalidated_at IS NOT NULL AND EXISTS(SELECT 1 FROM public.retention_holds h WHERE h.category='AI_INTERACTION' AND h.resource_id=NEW.id AND h.released_at IS NULL)) THEN
 UPDATE public.meeting_ai_interactions SET response=NULL WHERE id=NEW.id;
 END IF;RETURN NEW;
END $$;

-- Every update, including a future operator change, retains shorter deadlines.
-- Consent records and legal holds are never rewritten or deleted here.
CREATE FUNCTION vaartiva_workspace_ai_restrict() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.memory_max_age_seconds IS NOT NULL THEN
  UPDATE public.agent_memories SET expires_at=LEAST(expires_at,created_at+make_interval(secs=>NEW.memory_max_age_seconds)) WHERE workspace_id=NEW.workspace_id;
 END IF;
 IF NEW.transcript_max_age_seconds IS NOT NULL THEN
  UPDATE public.transcript_segment_revisions r SET retain_until=LEAST(r.retain_until,r.started_at+make_interval(secs=>NEW.transcript_max_age_seconds))
  WHERE r.segment_id IN(SELECT id FROM public.transcript_segments WHERE workspace_id=NEW.workspace_id);
 END IF;
 IF NEW.public_ai_max_age_seconds IS NOT NULL THEN
  UPDATE public.meeting_ai_interactions r SET retain_until=LEAST(r.retain_until,r.created_at+make_interval(secs=>NEW.public_ai_max_age_seconds))
  WHERE r.session_id IN(SELECT id FROM public.meeting_media_sessions WHERE workspace_id=NEW.workspace_id);
 END IF;
 IF NEW.version IS DISTINCT FROM OLD.version OR OLD.public_ai_allowed AND NOT NEW.public_ai_allowed
 OR OLD.transcript_ai_context_allowed AND NOT NEW.transcript_ai_context_allowed
 OR OLD.public_ai_voice_allowed AND NOT NEW.public_ai_voice_allowed
 OR OLD.keyword_activation_allowed AND NOT NEW.keyword_activation_allowed
 OR OLD.proactive_facilitation_allowed AND NOT NEW.proactive_facilitation_allowed THEN
  UPDATE public.meeting_ai_interactions r SET status='CANCELLED',
  response=CASE WHEN EXISTS(SELECT 1 FROM public.retention_holds h WHERE h.category='AI_INTERACTION' AND h.resource_id=r.id AND h.released_at IS NULL) THEN r.response ELSE NULL END,
  stream_segments=CASE WHEN EXISTS(SELECT 1 FROM public.retention_holds h WHERE h.category='AI_INTERACTION' AND h.resource_id=r.id AND h.released_at IS NULL) THEN r.stream_segments ELSE '[]'::jsonb END,
  audio_state=CASE WHEN r.voice_requested THEN 'CANCELLED' ELSE 'NONE' END,
  invalidated_at=COALESCE(r.invalidated_at,clock_timestamp()),updated_at=clock_timestamp()
  WHERE r.session_id IN(SELECT id FROM public.meeting_media_sessions WHERE workspace_id=NEW.workspace_id) AND r.status IN('QUEUED','GENERATING','SPEAKING')
  AND (NEW.version IS DISTINCT FROM OLD.version OR OLD.public_ai_allowed AND NOT NEW.public_ai_allowed
  OR OLD.transcript_ai_context_allowed AND NOT NEW.transcript_ai_context_allowed
  OR OLD.public_ai_voice_allowed AND NOT NEW.public_ai_voice_allowed AND r.voice_requested
  OR OLD.keyword_activation_allowed AND NOT NEW.keyword_activation_allowed AND r.invocation_kind='KEYWORD'
  OR OLD.proactive_facilitation_allowed AND NOT NEW.proactive_facilitation_allowed AND r.invocation_kind='PROACTIVE');
 END IF;
 -- Policy gates fence future permits/renewals. Do not claim that RTC sockets or
 -- already sent audio disappear synchronously with this database transaction.
 IF NOT NEW.public_ai_voice_allowed THEN
  UPDATE public.meeting_ai_sessions SET speech_enabled=false WHERE session_id IN(SELECT id FROM public.meeting_media_sessions WHERE workspace_id=NEW.workspace_id);
 END IF;
 IF NOT NEW.live_transcription_allowed THEN
  UPDATE public.meeting_media_sessions SET transcription_requested=false,transcription_revision=transcription_revision+1
  WHERE workspace_id=NEW.workspace_id AND transcription_requested;
 END IF;
 IF NOT NEW.keyword_activation_allowed OR NOT NEW.proactive_facilitation_allowed THEN
  UPDATE public.meeting_ai_sessions SET keyword_enabled=keyword_enabled AND NEW.keyword_activation_allowed,
  proactive_enabled=proactive_enabled AND NEW.proactive_facilitation_allowed,facilitation_revision=facilitation_revision+1
  WHERE session_id IN(SELECT id FROM public.meeting_media_sessions WHERE workspace_id=NEW.workspace_id)
  AND (keyword_enabled AND NOT NEW.keyword_activation_allowed OR proactive_enabled AND NOT NEW.proactive_facilitation_allowed);
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION vaartiva_workspace_ai_restrict() FROM PUBLIC;
CREATE TRIGGER workspace_ai_restrict AFTER UPDATE ON knowledge_governance_policies FOR EACH ROW EXECUTE FUNCTION vaartiva_workspace_ai_restrict();
CREATE FUNCTION vaartiva_workspace_ai_history(w uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 PERFORM public.vaartiva_workspace_ai_member(w,true);
 RETURN jsonb_build_object('changes',COALESCE((SELECT jsonb_agg(page.entry ORDER BY page.occurred_at DESC,page.id DESC) FROM (
 SELECT a.id,a.occurred_at,jsonb_build_object('id',a.id,'actorUserId',a.actor_user_id,'occurredAt',a.occurred_at,
 'revision',(a.resulting_value::jsonb->>'revision')::integer,'version',a.resulting_value::jsonb->>'version',
 'changedFields',COALESCE((SELECT jsonb_agg(k ORDER BY k) FROM jsonb_object_keys(a.resulting_value::jsonb->'preferences') k
 WHERE a.previous_value::jsonb->'preferences'->k IS DISTINCT FROM a.resulting_value::jsonb->'preferences'->k),'[]'::jsonb)) AS entry
 FROM public.access_audits a WHERE a.workspace_id=w AND a.action='workspace.ai.updated' ORDER BY a.occurred_at DESC,a.id DESC LIMIT 20) page),'[]'::jsonb));
END $$;
REVOKE ALL ON FUNCTION vaartiva_workspace_ai_history(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_workspace_ai_history(uuid) TO vaartiva_app;
COMMIT;

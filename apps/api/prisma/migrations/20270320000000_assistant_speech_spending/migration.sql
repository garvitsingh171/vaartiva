BEGIN;
ALTER TABLE assistant_provider_deployments ADD COLUMN speech_model varchar(100),
 ADD COLUMN speech_rate integer,
 ADD COLUMN revocation_reference varchar(64),
 ADD CONSTRAINT assistant_india_speech_configuration_ck CHECK (
  (speech_model IS NULL AND speech_rate IS NULL) OR
  (speech_model IS NOT NULL AND speech_model ~ '^flux-[a-z0-9-]+-(en|hi)$'
   AND speech_rate IS NOT NULL AND speech_rate BETWEEN 1 AND 1000000000)
 );
ALTER TABLE assistant_provider_grants ADD COLUMN speech_allowed boolean NOT NULL DEFAULT false,
 ADD COLUMN revocation_reference varchar(64);
ALTER TABLE assistant_provider_reservations ADD COLUMN segment integer NOT NULL DEFAULT -1 CHECK(segment BETWEEN -1 AND 63),
 ADD COLUMN speech_characters integer CHECK(speech_characters BETWEEN 1 AND 4000),
 DROP CONSTRAINT assistant_provider_reservations_pkey,
 ADD PRIMARY KEY (request_id,segment);
CREATE INDEX assistant_provider_reservations_expiry_idx ON assistant_provider_reservations(deployment_id,status,expires_at);

CREATE OR REPLACE FUNCTION vaartiva_openai_approval(sid uuid, deployment uuid) RETURNS jsonb
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT jsonb_build_object('projectId',d.project_id,'model',d.model,'maxInputBytes',d.max_input_bytes,
  'maxOutputTokens',d.max_output_tokens,'speechModel',
  CASE WHEN g.speech_allowed AND p.public_ai_voice_allowed AND p.approval_scope->'publicAiVoiceAllowed'='true'::jsonb
   THEN d.speech_model ELSE NULL END)
 FROM public.meeting_media_sessions s
 JOIN public.knowledge_governance_policies p ON p.workspace_id=s.workspace_id
 JOIN public.assistant_provider_grants g ON g.workspace_id=s.workspace_id AND g.meeting_id=s.meeting_id
 JOIN public.assistant_provider_deployments d ON d.id=g.deployment_id
 WHERE s.id=sid AND s.ended_at IS NULL AND public.vaartiva_meeting_role(s.meeting_id) IS NOT NULL
 AND p.public_ai_allowed AND p.public_ai_provider_id='openai'
 AND p.approval_reference=g.policy_reference AND p.approval_scope->'publicAiAllowed'='true'::jsonb
 AND d.id=deployment AND d.revoked_at IS NULL AND g.revoked_at IS NULL
 AND d.expires_at>statement_timestamp()
$$;

-- Only the two checked provider paths below can use this reservation helper.
CREATE FUNCTION vaartiva_reserve_assistant_spend(
 s public.meeting_media_sessions,r public.meeting_ai_interactions,deployment uuid,part integer,characters integer
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE d public.assistant_provider_deployments;g public.assistant_provider_grants;
 account_key varchar(64);cost integer;deployment_spend bigint;workspace_spend bigint;
 meeting_spend bigint;user_spend bigint;deployment_count bigint;workspace_count bigint; approval jsonb;
BEGIN
 SELECT * INTO d FROM public.assistant_provider_deployments WHERE id=deployment FOR UPDATE;
 approval:=public.vaartiva_openai_approval(s.id,deployment);
 IF d.id IS NULL OR approval IS NULL OR (part>=0 AND approval->>'speechModel' IS NULL)
 OR r.deadline_at<=clock_timestamp() OR d.expires_at<=clock_timestamp() THEN RETURN 'DENIED'; END IF;
 SELECT * INTO g FROM public.assistant_provider_grants
 WHERE deployment_id=d.id AND workspace_id=s.workspace_id AND meeting_id=s.meeting_id;
 IF EXISTS(SELECT 1 FROM public.assistant_provider_reservations WHERE request_id=r.id AND segment=part)
 THEN RETURN 'ALREADY_RESERVED'; END IF;
 UPDATE public.assistant_provider_reservations SET status='EXPIRED',settled_at=clock_timestamp()
 WHERE deployment_id=d.id AND status='RESERVED' AND expires_at<=clock_timestamp();
 account_key:=encode(sha256(convert_to(d.id::text||':'||r.requester_id::text,'UTF8')),'hex');
 cost:=CASE WHEN part=-1 THEN
  ceil(((d.max_input_bytes+1024)::bigint*d.input_rate+d.max_output_tokens::bigint*d.output_rate)/1000000.0)
  ELSE ceil(characters::bigint*d.speech_rate/1000000.0) END;
 SELECT count(*),count(*) FILTER(WHERE e.workspace_id=s.workspace_id),COALESCE(sum(charged_micro_usd),0),
  COALESCE(sum(charged_micro_usd) FILTER(WHERE e.workspace_id=s.workspace_id),0),
  COALESCE(sum(charged_micro_usd) FILTER(WHERE e.meeting_id=s.meeting_id),0),
  COALESCE(sum(charged_micro_usd) FILTER(WHERE e.workspace_id=s.workspace_id AND e.requester_key=account_key),0)
 INTO deployment_count,workspace_count,deployment_spend,workspace_spend,meeting_spend,user_spend
 FROM public.assistant_provider_reservations e WHERE deployment_id=d.id;
 IF deployment_count>=d.max_requests OR workspace_count>=g.max_requests
 OR deployment_spend+cost>d.budget_micro_usd OR workspace_spend+cost>g.budget_micro_usd
 OR meeting_spend+cost>g.meeting_micro_usd OR user_spend+cost>g.user_micro_usd
 THEN RETURN 'BUDGET_EXHAUSTED'; END IF;
 INSERT INTO public.assistant_provider_reservations
  (request_id,segment,deployment_id,workspace_id,meeting_id,requester_key,
   reserved_micro_usd,charged_micro_usd,speech_characters,status,expires_at)
 VALUES(r.id,part,d.id,s.workspace_id,s.meeting_id,account_key,
  cost,cost,characters,'RESERVED',LEAST(r.deadline_at,d.expires_at));
 RETURN 'RESERVED';
END $$;
REVOKE ALL ON FUNCTION vaartiva_reserve_assistant_spend(public.meeting_media_sessions,public.meeting_ai_interactions,uuid,integer,integer)
 FROM PUBLIC,vaartiva_app;

CREATE OR REPLACE FUNCTION vaartiva_reserve_openai_turn(sid uuid, dispatch uuid, gen integer, owner uuid, rid uuid, deployment uuid)
 RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE s public.meeting_media_sessions;a public.meeting_ai_sessions;r public.meeting_ai_interactions;
BEGIN
 IF public.vaartiva_ai_work(sid,dispatch,gen,owner,rid,'check',NULL,'[]',NULL) IS NULL THEN RETURN 'DENIED'; END IF;
 SELECT * INTO a FROM public.meeting_ai_sessions WHERE session_id=sid;
 SELECT * INTO s FROM public.meeting_media_sessions WHERE id=sid;
 SELECT * INTO r FROM public.meeting_ai_interactions WHERE id=rid AND session_id=sid;
 IF r.status<>'GENERATING' OR r.execution_stage<>'LLM' OR a.provider_id<>'openai'
 OR r.invocation_kind<>'EXPLICIT' OR r.agent_instance_id IS NOT NULL
 OR EXISTS (SELECT 1 FROM jsonb_array_elements(r.sources) e WHERE e->>'type' IS DISTINCT FROM 'DOCUMENT_VERSION')
 THEN RETURN 'DENIED'; END IF;
 RETURN public.vaartiva_reserve_assistant_spend(s,r,deployment,-1,NULL);
END $$;

CREATE FUNCTION vaartiva_reserve_assistant_speech(sid uuid, dispatch uuid, gen integer, owner uuid, rid uuid, deployment uuid, part integer)
 RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE s public.meeting_media_sessions;r public.meeting_ai_interactions;entry jsonb;characters integer;
BEGIN
 IF part IS NULL OR part NOT BETWEEN 0 AND 63
 OR public.vaartiva_ai_work(sid,dispatch,gen,owner,rid,'check',NULL,'[]',NULL) IS NULL
 OR NOT public.vaartiva_ai_voice_gate(sid,rid,gen,dispatch,owner)
 OR NOT EXISTS(SELECT 1 FROM public.assistant_provider_reservations e WHERE e.request_id=rid
               AND e.deployment_id=deployment AND e.segment=-1 AND e.status='RESERVED')
 THEN RETURN 'DENIED'; END IF;
 SELECT * INTO s FROM public.meeting_media_sessions WHERE id=sid;
 SELECT * INTO r FROM public.meeting_ai_interactions WHERE id=rid AND session_id=sid;
 entry:=r.stream_segments->part;
 IF entry->>'audioState' IS DISTINCT FROM 'COMMITTED' THEN RETURN 'DENIED'; END IF;
 characters:=octet_length(substring(r.response FROM (entry->>'start')::integer+1
  FOR (entry->>'end')::integer-(entry->>'start')::integer));
 IF characters IS NULL OR characters NOT BETWEEN 1 AND 4000 THEN RETURN 'DENIED'; END IF;
 RETURN public.vaartiva_reserve_assistant_spend(s,r,deployment,part,characters);
END $$;
REVOKE ALL ON FUNCTION vaartiva_reserve_assistant_speech(uuid,uuid,integer,uuid,uuid,uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_reserve_assistant_speech(uuid,uuid,integer,uuid,uuid,uuid,integer) TO vaartiva_app;

CREATE FUNCTION vaartiva_measure_assistant_speech(sid uuid, dispatch uuid, gen integer, owner uuid, rid uuid, part integer, characters integer)
 RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF part IS NULL OR part NOT BETWEEN 0 AND 63 OR characters IS NULL OR characters NOT BETWEEN 1 AND 4000
 OR public.vaartiva_ai_work(sid,dispatch,gen,owner,rid,'check',NULL,'[]',NULL) IS NULL
 OR NOT EXISTS(SELECT 1 FROM public.meeting_ai_interactions r WHERE r.id=rid AND r.session_id=sid
             AND r.stream_segments->part->>'audioState'='PUBLISHED')
 THEN RETURN false; END IF;
 UPDATE public.assistant_provider_reservations e SET status='MEASURED',speech_characters=characters,
  charged_micro_usd=ceil(characters::bigint*d.speech_rate/1000000.0),settled_at=clock_timestamp()
 FROM public.assistant_provider_deployments d WHERE e.request_id=rid AND e.segment=part AND e.deployment_id=d.id
 AND e.status='RESERVED' AND e.expires_at>clock_timestamp() AND characters<=e.speech_characters;
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION vaartiva_measure_assistant_speech(uuid,uuid,integer,uuid,uuid,integer,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_measure_assistant_speech(uuid,uuid,integer,uuid,uuid,integer,integer) TO vaartiva_app;

CREATE OR REPLACE FUNCTION vaartiva_settle_openai_turn() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE d public.assistant_provider_deployments; e public.assistant_provider_reservations;
 input_count integer; output_count integer;
BEGIN
 IF NEW.status NOT IN ('COMPLETED','FAILED','CANCELLED','TIMED_OUT') THEN RETURN NEW; END IF;
 UPDATE public.assistant_provider_reservations SET status='UNCERTAIN',settled_at=clock_timestamp()
 WHERE request_id=NEW.id AND segment>=0 AND status='RESERVED';
 SELECT * INTO e FROM public.assistant_provider_reservations
 WHERE request_id=NEW.id AND segment=-1 AND status='RESERVED' FOR UPDATE;
 IF e.request_id IS NULL THEN RETURN NEW; END IF;
 SELECT * INTO d FROM public.assistant_provider_deployments WHERE id=e.deployment_id;
 IF NEW.status='COMPLETED' AND clock_timestamp()<e.expires_at
 AND NEW.usage->>'inputTokens' ~ '^[0-9]{1,6}$' AND NEW.usage->>'outputTokens' ~ '^[0-9]{1,6}$'
 THEN
  input_count:=(NEW.usage->>'inputTokens')::integer;
  output_count:=(NEW.usage->>'outputTokens')::integer;
 END IF;
 IF input_count BETWEEN 1 AND d.max_input_bytes+1024 AND output_count BETWEEN 1 AND d.max_output_tokens THEN
  UPDATE public.assistant_provider_reservations SET status='MEASURED',input_tokens=input_count,output_tokens=output_count,
   charged_micro_usd=ceil((input_count::bigint*d.input_rate+output_count::bigint*d.output_rate)/1000000.0),
   settled_at=clock_timestamp() WHERE request_id=e.request_id AND segment=-1;
 ELSE
  UPDATE public.assistant_provider_reservations SET status='UNCERTAIN',settled_at=clock_timestamp()
  WHERE request_id=e.request_id AND segment=-1;
 END IF;
 RETURN NEW;
END $$;
COMMIT;

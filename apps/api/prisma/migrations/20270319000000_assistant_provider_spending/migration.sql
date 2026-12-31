BEGIN;

-- These are operator records. Each revision is bound to one project, model,
-- endpoint, purpose and audience. Runtime roles can only obtain scoped permits.
CREATE TABLE assistant_provider_deployments (
 id uuid PRIMARY KEY,
 project_id varchar(100) NOT NULL CHECK (project_id ~ '^proj_[A-Za-z0-9_-]+$'),
 model varchar(100) NOT NULL CHECK (model ~ '^[a-z0-9][a-z0-9._-]*$'),
 region varchar(2) NOT NULL DEFAULT 'in' CHECK (region='in'),
 approval_reference varchar(120) NOT NULL UNIQUE CHECK (length(btrim(approval_reference))>=3),
 entitlement_reference varchar(120) NOT NULL CHECK (length(btrim(entitlement_reference))>=3),
 pricing_version varchar(100) NOT NULL CHECK (length(btrim(pricing_version))>=3),
 input_rate integer NOT NULL CHECK (input_rate BETWEEN 1 AND 1000000000),
 output_rate integer NOT NULL CHECK (output_rate BETWEEN 1 AND 1000000000),
 max_input_bytes integer NOT NULL CHECK (max_input_bytes BETWEEN 1024 AND 32000),
 max_output_tokens integer NOT NULL CHECK (max_output_tokens BETWEEN 16 AND 8192),
 max_requests integer NOT NULL CHECK (max_requests BETWEEN 1 AND 100000),
 budget_micro_usd integer NOT NULL CHECK (budget_micro_usd>0),
 approved_at timestamptz(6) NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz(6) NOT NULL,
 revoked_at timestamptz(6),
 CHECK (expires_at>approved_at AND expires_at<=approved_at+'366 days'::interval)
);
CREATE TABLE assistant_provider_grants (
 deployment_id uuid NOT NULL REFERENCES assistant_provider_deployments(id) ON DELETE RESTRICT ON UPDATE NO ACTION,
 workspace_id uuid NOT NULL,
 meeting_id uuid NOT NULL,
 policy_reference varchar(250) NOT NULL,
 approval_reference varchar(120) NOT NULL UNIQUE CHECK (length(btrim(approval_reference))>=3),
 max_requests integer NOT NULL CHECK (max_requests BETWEEN 1 AND 100000),
 budget_micro_usd integer NOT NULL CHECK (budget_micro_usd>0),
 meeting_micro_usd integer NOT NULL CHECK (meeting_micro_usd BETWEEN 1 AND budget_micro_usd),
 user_micro_usd integer NOT NULL CHECK (user_micro_usd BETWEEN 1 AND meeting_micro_usd),
 revoked_at timestamptz(6),
 PRIMARY KEY (deployment_id,workspace_id)
);
CREATE TABLE assistant_provider_reservations (
 request_id uuid PRIMARY KEY,
 deployment_id uuid NOT NULL REFERENCES assistant_provider_deployments(id) ON DELETE RESTRICT ON UPDATE NO ACTION,
 workspace_id uuid NOT NULL,
 meeting_id uuid NOT NULL,
 -- Pseudonymous, revision-specific accounting key. No prompt, transcript,
 -- provider token or raw user identifier is persisted in the ledger.
 requester_key varchar(64) NOT NULL,
 reserved_micro_usd integer NOT NULL CHECK (reserved_micro_usd>0),
 charged_micro_usd integer NOT NULL CHECK (charged_micro_usd BETWEEN 0 AND reserved_micro_usd),
 input_tokens integer,
 output_tokens integer,
 status varchar(12) NOT NULL CHECK (status IN ('RESERVED','MEASURED','UNCERTAIN','EXPIRED')),
 expires_at timestamptz(6) NOT NULL,
 created_at timestamptz(6) NOT NULL DEFAULT clock_timestamp(),
 settled_at timestamptz(6)
);
CREATE INDEX assistant_provider_reservations_deployment_idx ON assistant_provider_reservations(deployment_id,workspace_id,meeting_id);
ALTER TABLE assistant_provider_deployments ENABLE ROW LEVEL SECURITY;
ALTER TABLE assistant_provider_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE assistant_provider_reservations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON assistant_provider_deployments,assistant_provider_grants,assistant_provider_reservations
 FROM PUBLIC,vaartiva_app,vaartiva_auth,vaartiva_privacy,vaartiva_meeting_worker;

CREATE FUNCTION vaartiva_openai_approval(sid uuid, deployment uuid) RETURNS jsonb
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT jsonb_build_object('projectId',d.project_id,'model',d.model,'maxInputBytes',d.max_input_bytes,
                           'maxOutputTokens',d.max_output_tokens)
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
REVOKE ALL ON FUNCTION vaartiva_openai_approval(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_openai_approval(uuid,uuid) TO vaartiva_app;

CREATE FUNCTION vaartiva_reserve_openai_turn(sid uuid, dispatch uuid, gen integer, owner uuid, rid uuid, deployment uuid)
 RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE s public.meeting_media_sessions; a public.meeting_ai_sessions; r public.meeting_ai_interactions;
 d public.assistant_provider_deployments; g public.assistant_provider_grants;
 requester_key varchar(64); cost integer; deployment_spend bigint; workspace_spend bigint;
 meeting_spend bigint; user_spend bigint; deployment_count bigint; workspace_count bigint;
BEGIN
 -- Existing ownership and evidence checks lock the media session first.
 IF public.vaartiva_ai_work(sid,dispatch,gen,owner,rid,'check',NULL,'[]',NULL) IS NULL THEN RETURN 'DENIED'; END IF;
 SELECT * INTO a FROM public.meeting_ai_sessions WHERE session_id=sid;
 SELECT * INTO s FROM public.meeting_media_sessions WHERE id=sid;
 SELECT * INTO r FROM public.meeting_ai_interactions WHERE id=rid AND session_id=sid;
 IF r.status<>'GENERATING' OR r.execution_stage<>'LLM' OR a.provider_id<>'openai'
 OR r.invocation_kind<>'EXPLICIT' OR r.agent_instance_id IS NOT NULL OR r.voice_requested
 OR EXISTS (SELECT 1 FROM jsonb_array_elements(r.sources) e WHERE e->>'type' IS DISTINCT FROM 'DOCUMENT_VERSION')
 THEN RETURN 'DENIED'; END IF;
 -- A single row lock serializes all reservations and operator revocations for
 -- this deployment. Settlement can only decrease a fully charged reservation.
 SELECT * INTO d FROM public.assistant_provider_deployments WHERE id=deployment FOR UPDATE;
 IF d.id IS NULL OR public.vaartiva_openai_approval(sid,deployment) IS NULL THEN RETURN 'DENIED'; END IF;
 SELECT * INTO g FROM public.assistant_provider_grants
 WHERE deployment_id=d.id AND workspace_id=s.workspace_id AND meeting_id=s.meeting_id;
 IF EXISTS(SELECT 1 FROM public.assistant_provider_reservations WHERE request_id=rid) THEN RETURN 'ALREADY_RESERVED'; END IF;
 UPDATE public.assistant_provider_reservations SET status='EXPIRED',settled_at=clock_timestamp()
 WHERE deployment_id=d.id AND status='RESERVED' AND expires_at<=clock_timestamp();
 requester_key:=encode(sha256(convert_to(d.id::text||':'||r.requester_id::text,'UTF8')),'hex');
 -- The adapter bounds serialized UTF-8 bytes. Reserve one token per byte
 -- plus framing headroom, and the entire model output limit including reasoning.
 cost:=ceil(((d.max_input_bytes+1024)::bigint*d.input_rate+d.max_output_tokens::bigint*d.output_rate)/1000000.0);
 SELECT count(*),count(*) FILTER(WHERE e.workspace_id=s.workspace_id),COALESCE(sum(charged_micro_usd),0),
  COALESCE(sum(charged_micro_usd) FILTER(WHERE e.workspace_id=s.workspace_id),0),
  COALESCE(sum(charged_micro_usd) FILTER(WHERE e.meeting_id=s.meeting_id),0),
  COALESCE(sum(charged_micro_usd) FILTER(WHERE e.workspace_id=s.workspace_id AND e.requester_key=vaartiva_reserve_openai_turn.requester_key),0)
 INTO deployment_count,workspace_count,deployment_spend,workspace_spend,meeting_spend,user_spend
 FROM public.assistant_provider_reservations e WHERE deployment_id=d.id;
 IF deployment_count>=d.max_requests OR workspace_count>=g.max_requests
 OR deployment_spend+cost>d.budget_micro_usd OR workspace_spend+cost>g.budget_micro_usd
 OR meeting_spend+cost>g.meeting_micro_usd OR user_spend+cost>g.user_micro_usd
 THEN RETURN 'BUDGET_EXHAUSTED'; END IF;
 INSERT INTO public.assistant_provider_reservations
 (request_id,deployment_id,workspace_id,meeting_id,requester_key,reserved_micro_usd,charged_micro_usd,status,expires_at)
 VALUES(r.id,d.id,s.workspace_id,s.meeting_id,requester_key,cost,cost,'RESERVED',LEAST(r.deadline_at,d.expires_at));
 RETURN 'RESERVED';
END $$;
REVOKE ALL ON FUNCTION vaartiva_reserve_openai_turn(uuid,uuid,integer,uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_reserve_openai_turn(uuid,uuid,integer,uuid,uuid,uuid) TO vaartiva_app;

CREATE FUNCTION vaartiva_settle_openai_turn() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE d public.assistant_provider_deployments; e public.assistant_provider_reservations;
 input_count integer; output_count integer;
BEGIN
 IF NEW.status NOT IN ('COMPLETED','FAILED','CANCELLED','TIMED_OUT') THEN RETURN NEW; END IF;
 SELECT * INTO e FROM public.assistant_provider_reservations WHERE request_id=NEW.id AND status='RESERVED' FOR UPDATE;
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
   settled_at=clock_timestamp() WHERE request_id=e.request_id;
 ELSE
  UPDATE public.assistant_provider_reservations SET status='UNCERTAIN',settled_at=clock_timestamp() WHERE request_id=e.request_id;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION vaartiva_settle_openai_turn() FROM PUBLIC;
CREATE TRIGGER assistant_provider_settle AFTER UPDATE OF status ON meeting_ai_interactions
 FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION vaartiva_settle_openai_turn();

COMMIT;

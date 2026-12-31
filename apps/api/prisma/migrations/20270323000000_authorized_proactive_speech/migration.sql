BEGIN;
CREATE OR REPLACE FUNCTION vaartiva_openai_approval(sid uuid, deployment uuid) RETURNS jsonb
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT jsonb_build_object('projectId',d.project_id,'model',d.model,'maxInputBytes',d.max_input_bytes,
  'maxOutputTokens',d.max_output_tokens,'proactive',
  p.proactive_facilitation_allowed AND p.approval_scope->'proactiveFacilitationAllowed'='true'::jsonb,
  'speechModel',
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

CREATE OR REPLACE FUNCTION vaartiva_reserve_assistant_speech(sid uuid, dispatch uuid, gen integer, owner uuid, rid uuid, deployment uuid, part integer)
 RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE s public.meeting_media_sessions;r public.meeting_ai_interactions;entry jsonb;characters integer;
BEGIN
 IF part IS NULL OR part NOT BETWEEN 0 AND 63
 OR public.vaartiva_ai_work(sid,dispatch,gen,owner,rid,'check',NULL,'[]',NULL) IS NULL
 OR NOT public.vaartiva_ai_voice_gate(sid,rid,gen,dispatch,owner)
 THEN RETURN 'DENIED'; END IF;
 SELECT * INTO s FROM public.meeting_media_sessions WHERE id=sid;
 SELECT * INTO r FROM public.meeting_ai_interactions WHERE id=rid AND session_id=sid;
 IF r.invocation_kind='PROACTIVE' THEN
  IF public.vaartiva_openai_approval(sid,deployment)->'proactive' IS DISTINCT FROM 'true'::jsonb
  THEN RETURN 'DENIED'; END IF;
 ELSIF r.invocation_kind<>'EXPLICIT' OR NOT EXISTS(SELECT 1 FROM public.assistant_provider_reservations e
  WHERE e.request_id=rid AND e.deployment_id=deployment AND e.segment=-1 AND e.status='RESERVED')
 THEN RETURN 'DENIED'; END IF;
 entry:=r.stream_segments->part;
 IF entry->>'audioState' IS DISTINCT FROM 'COMMITTED' THEN RETURN 'DENIED'; END IF;
 characters:=octet_length(substring(r.response FROM (entry->>'start')::integer+1
  FOR (entry->>'end')::integer-(entry->>'start')::integer));
 IF characters IS NULL OR characters NOT BETWEEN 1 AND 4000 THEN RETURN 'DENIED'; END IF;
 RETURN public.vaartiva_reserve_assistant_spend(s,r,deployment,part,characters);
END $$;

CREATE OR REPLACE FUNCTION vaartiva_workspace_openai_readiness(w uuid, deployment uuid) RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 PERFORM public.vaartiva_workspace_ai_member(w,false);
 RETURN (
  SELECT jsonb_build_object('model',d.model,'proactive',
   p.approval_scope->'proactiveFacilitationAllowed'='true'::jsonb,'speechModel',
   CASE WHEN g.speech_allowed AND p.approval_scope->'publicAiVoiceAllowed'='true'::jsonb
    THEN d.speech_model ELSE NULL END)
  FROM public.assistant_provider_deployments d
  JOIN public.assistant_provider_grants g ON g.deployment_id=d.id
  JOIN public.knowledge_governance_policies p ON p.workspace_id=g.workspace_id
  WHERE d.id=deployment AND g.workspace_id=w AND d.revoked_at IS NULL
  AND g.revoked_at IS NULL AND d.expires_at>statement_timestamp()
  AND p.approval_reference=g.policy_reference AND p.public_ai_provider_id='openai'
  AND p.approval_scope->'publicAiAllowed'='true'::jsonb
 );
END $$;
COMMIT;

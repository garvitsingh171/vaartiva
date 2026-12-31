BEGIN;
CREATE FUNCTION vaartiva_workspace_openai_readiness(w uuid, deployment uuid) RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 PERFORM public.vaartiva_workspace_ai_member(w,false);
 RETURN (
  SELECT jsonb_build_object('model',d.model,'speechModel',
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
REVOKE ALL ON FUNCTION vaartiva_workspace_openai_readiness(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_workspace_openai_readiness(uuid,uuid) TO vaartiva_app;
COMMIT;

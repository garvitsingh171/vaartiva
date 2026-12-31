BEGIN;
CREATE OR REPLACE FUNCTION vaartiva_ai_failure(sid uuid,dispatch uuid,gen integer,owner uuid,rid uuid,code text) RETURNS boolean
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF code NOT IN ('LLM_FIRST_TOKEN_TIMEOUT','LLM_INACTIVITY_TIMEOUT','LLM_TIMEOUT','TTS_FIRST_AUDIO_TIMEOUT','TTS_INACTIVITY_TIMEOUT','AUDIO_TIMEOUT','TURN_TIMEOUT','PROVIDER_RATE_LIMITED','PROVIDER_UNAVAILABLE','INVALID_PROVIDER_RESPONSE','CONTEXT_UNAVAILABLE','EXECUTION_FAILED','HUMAN_TURN','BUDGET_EXHAUSTED') OR code IS NULL
 THEN RAISE EXCEPTION 'Invalid failure code' USING ERRCODE='22023';END IF;
 IF public.vaartiva_ai_work(sid,dispatch,gen,owner,rid,'check',NULL,'[]',NULL) IS NULL THEN RETURN false;END IF;
 UPDATE public.meeting_ai_interactions SET status=CASE WHEN code LIKE '%TIMEOUT' THEN 'TIMED_OUT' ELSE 'FAILED' END,
 response=NULL,failure_code=code WHERE id=rid AND session_id=sid AND status='GENERATING';RETURN FOUND;
END $$;
COMMIT;

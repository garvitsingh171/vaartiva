BEGIN;

-- The existing ledger remains the authoritative current-state projection. No
-- independently writable consent cache/table is introduced.
ALTER TABLE meeting_processing_consents ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE meeting_processing_consents ADD COLUMN guest_id uuid REFERENCES guest_identities(id) ON DELETE RESTRICT;
ALTER TABLE meeting_processing_consents ADD COLUMN previous_decision varchar(16) NOT NULL DEFAULT 'UNKNOWN';
ALTER TABLE meeting_processing_consents ADD CONSTRAINT processing_consent_actor_ck CHECK ((user_id IS NULL) <> (guest_id IS NULL));
ALTER TABLE meeting_processing_consents ADD CONSTRAINT processing_consent_previous_ck CHECK (previous_decision IN ('UNKNOWN','GRANTED','DENIED','WITHDRAWN'));
ALTER TABLE meeting_processing_consents ADD CONSTRAINT processing_consent_guest_request_uq UNIQUE(session_id,guest_id,request_id);
CREATE INDEX processing_consent_guest_current_idx ON meeting_processing_consents(session_id,guest_id,purpose,sequence DESC);
WITH history AS (
 SELECT id,lag(decision,1,'UNKNOWN') OVER (PARTITION BY session_id,user_id,purpose ORDER BY sequence) AS previous
 FROM meeting_processing_consents
) UPDATE meeting_processing_consents c SET previous_decision=h.previous FROM history h WHERE h.id=c.id;

CREATE FUNCTION vaartiva_decide_processing_consent(s uuid,p text,d text,v text,r uuid,expected bigint) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE session public.meeting_media_sessions; prior public.meeting_processing_consents;
 current_decision public.meeting_processing_consents; result uuid;
 u uuid:=public.vaartiva_registered_user_id(); g uuid:=public.vaartiva_guest_id();
BEGIN
 IF s IS NULL OR p IS NULL OR p NOT IN ('LIVE_TRANSCRIPTION','TRANSCRIPT_INDEXING')
 OR d IS NULL OR d NOT IN ('GRANTED','DENIED','WITHDRAWN') OR v IS NULL
 OR v!~'^APPROVED-[A-Za-z0-9._-]{1,90}$' OR r IS NULL OR expected IS NULL OR expected<0
 THEN RAISE EXCEPTION 'Invalid consent command' USING ERRCODE='22023'; END IF;
 SELECT * INTO session FROM public.meeting_media_sessions WHERE id=s FOR UPDATE;
 IF NOT FOUND OR session.ended_at IS NOT NULL OR (u IS NULL AND g IS NULL)
 OR (u IS NOT NULL AND public.vaartiva_meeting_role(session.meeting_id) IS NULL
     AND NOT EXISTS(SELECT 1 FROM public.vaartiva_media_credential_state(session.meeting_id) actor WHERE actor.session_id=s))
 OR (g IS NOT NULL AND (p<>'LIVE_TRANSCRIPTION' OR NOT EXISTS(
   SELECT 1 FROM public.vaartiva_media_credential_state(session.meeting_id) actor
   WHERE actor.session_id=s AND actor.identity='g_'||g::text)))
 THEN RAISE EXCEPTION 'Consent unavailable' USING ERRCODE='42501'; END IF;
 SELECT * INTO prior FROM public.meeting_processing_consents
 WHERE session_id=s AND user_id IS NOT DISTINCT FROM u AND guest_id IS NOT DISTINCT FROM g AND request_id=r;
 IF FOUND THEN
  IF (prior.purpose,prior.decision,prior.policy_version) IS DISTINCT FROM(p,d,v)
  THEN RAISE EXCEPTION 'Consent request conflict' USING ERRCODE='55000'; END IF;
  RETURN prior.id;
 END IF;
 SELECT * INTO current_decision FROM public.meeting_processing_consents
 WHERE session_id=s AND user_id IS NOT DISTINCT FROM u AND guest_id IS NOT DISTINCT FROM g AND purpose=p
 ORDER BY sequence DESC LIMIT 1;
 IF COALESCE(current_decision.sequence,0)<>expected
 THEN RAISE EXCEPTION 'Consent revision changed' USING ERRCODE='40001'; END IF;
 IF current_decision.decision=d AND current_decision.policy_version=v THEN RETURN current_decision.id; END IF;
 IF d='WITHDRAWN' AND COALESCE(current_decision.decision,'UNKNOWN')<>'GRANTED'
 THEN RAISE EXCEPTION 'Consent was not granted' USING ERRCODE='55000'; END IF;
 IF d='GRANTED' AND NOT EXISTS(SELECT 1 FROM public.knowledge_governance_policies policy
 WHERE policy.workspace_id=session.workspace_id AND policy.version=v AND policy.transcript_indexing_allowed)
 THEN RAISE EXCEPTION 'Approved policy required' USING ERRCODE='55000'; END IF;
 INSERT INTO public.meeting_processing_consents(session_id,user_id,guest_id,purpose,decision,previous_decision,policy_version,request_id)
 VALUES(s,u,g,p,d,COALESCE(current_decision.decision,'UNKNOWN'),v,r) RETURNING id INTO result;
 UPDATE public.meeting_knowledge_indexing SET revision=revision+1,updated_at=clock_timestamp() WHERE session_id=s;
 INSERT INTO public.access_audits(workspace_id,meeting_id,actor_user_id,actor_guest_id,action,target_type,target_id,request_id,resulting_value)
 VALUES(session.workspace_id,session.meeting_id,u,g,'knowledge.consent.decided','knowledge',result,r,p||':'||d);
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION vaartiva_decide_processing_consent(uuid,text,text,text,uuid,bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_decide_processing_consent(uuid,text,text,text,uuid,bigint) TO vaartiva_app;

-- Existing in-process integrations can still withdraw safely. Unversioned grants
-- can only create an initial decision; they cannot resurrect a withdrawn grant.
CREATE OR REPLACE FUNCTION vaartiva_record_processing_consent(s uuid,p text,d text,v text,r uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE expected bigint:=0;
BEGIN
 IF d<>'GRANTED' THEN
 SELECT sequence INTO expected FROM public.meeting_processing_consents
 WHERE session_id=s AND user_id=public.vaartiva_registered_user_id() AND purpose=p ORDER BY sequence DESC LIMIT 1;
 END IF;
 RETURN public.vaartiva_decide_processing_consent(s,p,d,v,r,COALESCE(expected,0));
END $$;

CREATE FUNCTION vaartiva_consent_immutable() RETURNS trigger LANGUAGE plpgsql
SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF current_user<>(SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid='public.meeting_processing_consents'::regclass)
 THEN RAISE EXCEPTION 'Consent ledger is append only' USING ERRCODE='42501'; END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION vaartiva_consent_immutable() FROM PUBLIC;
CREATE TRIGGER processing_consent_immutable BEFORE UPDATE OR DELETE ON meeting_processing_consents
 FOR EACH ROW EXECUTE FUNCTION vaartiva_consent_immutable();
CREATE POLICY processing_consent_guest_read ON meeting_processing_consents FOR SELECT TO vaartiva_app
 USING(guest_id=vaartiva_guest_id());
COMMIT;

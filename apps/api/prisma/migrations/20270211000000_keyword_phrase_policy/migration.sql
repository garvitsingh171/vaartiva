BEGIN;
ALTER TABLE knowledge_governance_policies ADD COLUMN keyword_phrases jsonb NOT NULL DEFAULT '["hey vaartiva","हे वार्तिवा","हे वार्टीवा"]';
ALTER TABLE knowledge_governance_policies ADD CONSTRAINT keyword_phrases_bound CHECK(jsonb_typeof(keyword_phrases)='array' AND jsonb_array_length(keyword_phrases) BETWEEN 1 AND 3 AND keyword_phrases <@ '["hey vaartiva","हे वार्तिवा","हे वार्टीवा"]'::jsonb);
CREATE FUNCTION vaartiva_keyword_phrase_policy_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.keyword_phrases IS DISTINCT FROM OLD.keyword_phrases AND NEW.version=OLD.version THEN RAISE EXCEPTION 'Phrase changes require a new purpose policy version' USING ERRCODE='23514';END IF;RETURN NEW;
END $$;
CREATE TRIGGER keyword_phrase_policy_guard BEFORE UPDATE ON knowledge_governance_policies FOR EACH ROW EXECUTE FUNCTION vaartiva_keyword_phrase_policy_guard();
REVOKE ALL ON FUNCTION vaartiva_keyword_phrase_policy_guard() FROM PUBLIC;
CREATE OR REPLACE FUNCTION vaartiva_facilitation_status(sid uuid) RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v jsonb;a public.meeting_ai_sessions;k public.knowledge_governance_policies;s public.meeting_media_sessions;u uuid:=public.vaartiva_registered_user_id();
BEGIN
 v:=public.vaartiva_ai_view(sid);SELECT * INTO s FROM public.meeting_media_sessions WHERE id=sid;
 SELECT * INTO a FROM public.meeting_ai_sessions WHERE session_id=sid;SELECT * INTO k FROM public.knowledge_governance_policies WHERE workspace_id=s.workspace_id;
 RETURN jsonb_build_object('sessionId',sid,'meetingId',s.meeting_id,'workspaceId',s.workspace_id,'policyVersion',k.version,'notice',k.notice,
 'keywordPhrases',k.keyword_phrases,'revision',COALESCE(a.facilitation_revision,1),'proactiveEnabled',COALESCE(a.proactive_enabled,false),'keywordEnabled',COALESCE(a.keyword_enabled,false),
 'proactiveAllowed',COALESCE(k.proactive_facilitation_allowed,false),'keywordAllowed',COALESCE(k.keyword_activation_allowed,false),
 'canManage',COALESCE(public.vaartiva_meeting_role(s.meeting_id)::text IN ('HOST','CO_HOST'),false),'ended',s.ended_at IS NOT NULL,
 'consents',(SELECT COALESCE(jsonb_object_agg(p,jsonb_build_object('decision',COALESCE(c.decision,'UNKNOWN'),'revision',COALESCE(c.sequence,0)::text)),'{}') FROM unnest(ARRAY['PROACTIVE_FACILITATION','KEYWORD_ACTIVATION']) p LEFT JOIN LATERAL(SELECT decision,sequence FROM public.meeting_processing_consents WHERE session_id=sid AND user_id=u AND purpose=p ORDER BY sequence DESC LIMIT 1)c ON true));
END $$;
COMMIT;

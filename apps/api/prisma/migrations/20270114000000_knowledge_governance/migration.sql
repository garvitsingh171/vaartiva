BEGIN;
-- Operator-owned approval. No approved policy or guessed retention is seeded.
CREATE TABLE knowledge_governance_policies (
 workspace_id uuid PRIMARY KEY REFERENCES workspaces(id) ON DELETE RESTRICT,
 version varchar(100) NOT NULL,
 approval_reference varchar(250) NOT NULL,
 notice varchar(4000) NOT NULL,
 transcript_indexing_allowed boolean NOT NULL DEFAULT false,
 personal_memory_allowed boolean NOT NULL DEFAULT false,
 organization_memory_allowed boolean NOT NULL DEFAULT false,
 transcript_max_age_seconds integer,
 memory_max_age_seconds integer,
 updated_at timestamptz(6) NOT NULL DEFAULT now(),
 CONSTRAINT knowledge_governance_approval_ck CHECK(version ~ '^APPROVED-[A-Za-z0-9._-]{1,90}$' AND length(btrim(approval_reference))>0 AND length(btrim(notice))>0
 AND (NOT transcript_indexing_allowed OR COALESCE(transcript_max_age_seconds>0,false))
 AND (NOT personal_memory_allowed AND NOT organization_memory_allowed OR COALESCE(memory_max_age_seconds>0,false)))
);
CREATE TABLE meeting_knowledge_indexing (
 session_id uuid PRIMARY KEY,
 workspace_id uuid NOT NULL,
 meeting_id uuid NOT NULL,
 requested boolean NOT NULL DEFAULT false,
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 updated_at timestamptz(6) NOT NULL DEFAULT now(),
 CONSTRAINT meeting_knowledge_indexing_scope_uq UNIQUE(workspace_id,meeting_id,session_id),
 CONSTRAINT meeting_knowledge_indexing_session_fk FOREIGN KEY(workspace_id,meeting_id,session_id) REFERENCES meeting_media_sessions(workspace_id,meeting_id,id) ON DELETE RESTRICT
);
CREATE TABLE meeting_processing_consents (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 session_id uuid NOT NULL REFERENCES meeting_media_sessions(id) ON DELETE RESTRICT,
 user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
 purpose varchar(32) NOT NULL CHECK(purpose IN ('LIVE_TRANSCRIPTION','TRANSCRIPT_INDEXING')),
 decision varchar(16) NOT NULL CHECK(decision IN ('GRANTED','DENIED','WITHDRAWN')),
 policy_version varchar(100) NOT NULL,
 request_id uuid NOT NULL,
 sequence bigserial NOT NULL UNIQUE,
 decided_at timestamptz(6) NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(session_id,user_id,request_id)
);
CREATE INDEX meeting_processing_consents_current_idx ON meeting_processing_consents(session_id,user_id,purpose,sequence DESC);
ALTER TABLE knowledge_governance_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE meeting_knowledge_indexing ENABLE ROW LEVEL SECURITY;
ALTER TABLE meeting_processing_consents ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON knowledge_governance_policies,meeting_knowledge_indexing,meeting_processing_consents TO vaartiva_app;
CREATE POLICY governance_policy_read ON knowledge_governance_policies FOR SELECT TO vaartiva_app USING(EXISTS(SELECT 1 FROM workspace_members m JOIN workspaces w ON w.id=m.workspace_id WHERE m.workspace_id=knowledge_governance_policies.workspace_id AND m.user_id=vaartiva_registered_user_id() AND m.removed_at IS NULL AND w.closed_at IS NULL));
CREATE POLICY indexing_read ON meeting_knowledge_indexing FOR SELECT TO vaartiva_app USING(vaartiva_meeting_role(meeting_id) IS NOT NULL);
CREATE FUNCTION vaartiva_can_read_processing_consent(s uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT public.vaartiva_registered_user_id() IS NOT NULL AND EXISTS(SELECT 1 FROM public.meeting_media_sessions session WHERE session.id=s AND public.vaartiva_meeting_role(session.meeting_id) IS NOT NULL)
$$;
REVOKE ALL ON FUNCTION vaartiva_can_read_processing_consent(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_can_read_processing_consent(uuid) TO vaartiva_app;
CREATE POLICY processing_consent_read ON meeting_processing_consents FOR SELECT TO vaartiva_app USING(user_id=vaartiva_registered_user_id() AND vaartiva_can_read_processing_consent(session_id));
CREATE FUNCTION vaartiva_set_knowledge_indexing(s uuid,expected integer,enabled boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE session public.meeting_media_sessions; current_revision integer;
BEGIN
 IF s IS NULL OR expected IS NULL OR expected<0 OR enabled IS NULL THEN RAISE EXCEPTION 'Invalid indexing command' USING ERRCODE='22023'; END IF;
 SELECT * INTO session FROM public.meeting_media_sessions WHERE id=s FOR UPDATE;
 IF NOT FOUND OR session.ended_at IS NOT NULL OR COALESCE(public.vaartiva_meeting_role(session.meeting_id)::text,'') NOT IN ('HOST','CO_HOST') THEN RAISE EXCEPTION 'Knowledge unavailable' USING ERRCODE='42501'; END IF;
 IF enabled AND NOT EXISTS(SELECT 1 FROM public.knowledge_governance_policies p WHERE p.workspace_id=session.workspace_id AND p.transcript_indexing_allowed AND p.transcript_max_age_seconds>0) THEN RAISE EXCEPTION 'Approved policy required' USING ERRCODE='55000'; END IF;
 SELECT revision INTO current_revision FROM public.meeting_knowledge_indexing WHERE session_id=s;
 IF COALESCE(current_revision,0)<>expected THEN RAISE EXCEPTION 'Indexing changed' USING ERRCODE='40001'; END IF;
 INSERT INTO public.meeting_knowledge_indexing(session_id,workspace_id,meeting_id,requested) VALUES(s,session.workspace_id,session.meeting_id,enabled)
 ON CONFLICT(session_id) DO UPDATE SET requested=enabled,revision=meeting_knowledge_indexing.revision+1,updated_at=clock_timestamp();
 INSERT INTO public.access_audits(workspace_id,meeting_id,actor_user_id,action,target_type,target_id,request_id,resulting_value)
 VALUES(session.workspace_id,session.meeting_id,public.vaartiva_registered_user_id(),'knowledge.indexing.requested','knowledge',s,gen_random_uuid(),CASE WHEN enabled THEN 'REQUESTED' ELSE 'DISABLED' END);
 RETURN true;
END $$;
CREATE FUNCTION vaartiva_record_processing_consent(s uuid,p text,d text,v text,r uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE session public.meeting_media_sessions; prior public.meeting_processing_consents; result uuid; u uuid:=public.vaartiva_registered_user_id();
BEGIN
 SELECT * INTO session FROM public.meeting_media_sessions WHERE id=s FOR UPDATE;
 IF NOT FOUND OR u IS NULL OR session.ended_at IS NOT NULL OR public.vaartiva_meeting_role(session.meeting_id) IS NULL THEN RAISE EXCEPTION 'Knowledge unavailable' USING ERRCODE='42501'; END IF;
 IF p NOT IN ('LIVE_TRANSCRIPTION','TRANSCRIPT_INDEXING') OR d NOT IN ('GRANTED','DENIED','WITHDRAWN') THEN RAISE EXCEPTION 'Unsupported decision' USING ERRCODE='22023'; END IF;
 SELECT * INTO prior FROM public.meeting_processing_consents WHERE session_id=s AND user_id=u AND request_id=r;
 IF FOUND THEN
  IF (prior.purpose,prior.decision,prior.policy_version) IS DISTINCT FROM(p,d,v) THEN RAISE EXCEPTION 'Decision conflict' USING ERRCODE='55000'; END IF;
  RETURN prior.id;
 END IF;
 -- Withdrawal must remain possible after an operator disables or changes policy.
 IF d='GRANTED' AND NOT EXISTS(SELECT 1 FROM public.knowledge_governance_policies policy WHERE policy.workspace_id=session.workspace_id AND policy.version=v AND policy.transcript_indexing_allowed) THEN RAISE EXCEPTION 'Approved policy required' USING ERRCODE='55000'; END IF;
 INSERT INTO public.meeting_processing_consents(session_id,user_id,purpose,decision,policy_version,request_id) VALUES(s,u,p,d,v,r) RETURNING id INTO result;
 UPDATE public.meeting_knowledge_indexing SET revision=revision+1,updated_at=clock_timestamp() WHERE session_id=s;
 INSERT INTO public.access_audits(workspace_id,meeting_id,actor_user_id,action,target_type,target_id,request_id,resulting_value)
 VALUES(session.workspace_id,session.meeting_id,u,'knowledge.consent.decided','knowledge',result,r,p||':'||d);
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION vaartiva_set_knowledge_indexing(uuid,integer,boolean),vaartiva_record_processing_consent(uuid,text,text,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_set_knowledge_indexing(uuid,integer,boolean),vaartiva_record_processing_consent(uuid,text,text,text,uuid) TO vaartiva_app;
CREATE FUNCTION vaartiva_get_knowledge_session(w uuid,m uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE result jsonb;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.meetings meeting WHERE meeting.id=m AND meeting.workspace_id=w) OR public.vaartiva_meeting_role(m) IS NULL THEN RAISE EXCEPTION 'Knowledge unavailable' USING ERRCODE='42501'; END IF;
 SELECT jsonb_build_object('id',s.id,'occurrenceId',s.occurrence_id,'endedAt',s.ended_at) INTO result FROM public.meeting_media_sessions s WHERE s.workspace_id=w AND s.meeting_id=m ORDER BY s.started_at DESC,s.id DESC LIMIT 1;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION vaartiva_get_knowledge_session(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_get_knowledge_session(uuid,uuid) TO vaartiva_app;
CREATE FUNCTION vaartiva_governance_version_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.version=OLD.version AND ((NEW.notice,NEW.approval_reference,NEW.transcript_max_age_seconds,NEW.memory_max_age_seconds) IS DISTINCT FROM (OLD.notice,OLD.approval_reference,OLD.transcript_max_age_seconds,OLD.memory_max_age_seconds) OR NEW.transcript_indexing_allowed AND NOT OLD.transcript_indexing_allowed OR NEW.personal_memory_allowed AND NOT OLD.personal_memory_allowed OR NEW.organization_memory_allowed AND NOT OLD.organization_memory_allowed) THEN RAISE EXCEPTION 'Material policy changes require a new approved version' USING ERRCODE='23514'; END IF;
 NEW.updated_at:=clock_timestamp(); RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION vaartiva_governance_version_guard() FROM PUBLIC;
CREATE TRIGGER governance_version_guard BEFORE UPDATE ON knowledge_governance_policies FOR EACH ROW EXECUTE FUNCTION vaartiva_governance_version_guard();
COMMIT;

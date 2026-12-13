BEGIN;
ALTER TABLE meeting_knowledge_indexing ADD COLUMN scope_id uuid;
ALTER TABLE meeting_knowledge_indexing ADD CONSTRAINT meeting_indexing_scope_fk FOREIGN KEY(workspace_id,scope_id) REFERENCES knowledge_scopes(workspace_id,id) ON DELETE RESTRICT;
CREATE TABLE transcript_segments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 workspace_id uuid NOT NULL,
 meeting_id uuid NOT NULL,
 session_id uuid NOT NULL,
 segment_key uuid NOT NULL,
 speaker_membership_id uuid NOT NULL,
 document_id uuid NOT NULL UNIQUE REFERENCES knowledge_documents(id) ON DELETE RESTRICT,
 latest_revision integer NOT NULL CHECK(latest_revision BETWEEN 1 AND 100),
 created_at timestamptz(6) NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(session_id,segment_key),
 UNIQUE(id,document_id),
 CONSTRAINT transcript_segments_session_fk FOREIGN KEY(workspace_id,meeting_id,session_id) REFERENCES meeting_media_sessions(workspace_id,meeting_id,id) ON DELETE RESTRICT,
 CONSTRAINT transcript_segments_speaker_fk FOREIGN KEY(workspace_id,speaker_membership_id) REFERENCES workspace_members(workspace_id,id) ON DELETE RESTRICT
);
CREATE TABLE transcript_segment_revisions (
 segment_id uuid NOT NULL,
 document_id uuid NOT NULL,
 revision integer NOT NULL CHECK(revision BETWEEN 1 AND 100),
 version_id uuid NOT NULL UNIQUE,
 policy_version varchar(100) NOT NULL,
 indexing_revision integer NOT NULL,
 started_at timestamptz(6) NOT NULL,
 ended_at timestamptz(6) NOT NULL,
 retain_until timestamptz(6) NOT NULL,
 invalidated_at timestamptz(6),
 request_digest varchar(64) NOT NULL CHECK(request_digest ~ '^[a-f0-9]{64}$'),
 PRIMARY KEY(segment_id,revision),
 CONSTRAINT transcript_revision_version_uq UNIQUE(document_id,version_id),
 FOREIGN KEY(segment_id,document_id) REFERENCES transcript_segments(id,document_id) ON DELETE RESTRICT,
 FOREIGN KEY(document_id,version_id) REFERENCES knowledge_document_versions(document_id,id) ON DELETE RESTRICT,
 CHECK(ended_at>started_at AND ended_at<=started_at+interval '30 minutes' AND retain_until>ended_at)
);
CREATE INDEX transcript_revision_retention_idx ON transcript_segment_revisions(retain_until,segment_id);
ALTER TABLE transcript_segments ENABLE ROW LEVEL SECURITY;
ALTER TABLE transcript_segment_revisions ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON transcript_segments,transcript_segment_revisions TO vaartiva_app;

-- Conservative room-wide gate: every current registered roster contributor must
-- separately consent to capture and indexing. Any admitted guest/unknown identity
-- blocks this implementation; joining/recording never implies these decisions.
CREATE FUNCTION vaartiva_transcript_consent_state(sid uuid,at_time timestamptz) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.meeting_media_sessions session
 JOIN public.workspaces w ON w.id=session.workspace_id AND w.closed_at IS NULL
 JOIN public.knowledge_governance_policies policy ON policy.workspace_id=w.id AND policy.transcript_indexing_allowed AND policy.transcript_max_age_seconds>0
 JOIN public.meeting_knowledge_indexing config ON config.session_id=session.id AND config.requested
 WHERE session.id=sid AND at_time>=session.started_at
 AND EXISTS(SELECT 1 FROM public.meeting_participants p JOIN public.workspace_members m ON m.id=p.workspace_member_id AND m.removed_at IS NULL JOIN public.users u ON u.id=m.user_id AND u.lifecycle_state='ACTIVE' WHERE p.meeting_id=session.meeting_id)
 AND NOT EXISTS(SELECT 1 FROM public.guest_identities g WHERE g.meeting_id=session.meeting_id AND g.status='ADMITTED' AND g.expires_at>clock_timestamp() AND g.occurrence_id IS NOT DISTINCT FROM session.occurrence_id)
 AND NOT EXISTS(SELECT 1 FROM public.admission_requests a WHERE a.meeting_id=session.meeting_id AND a.status='ADMITTED' AND a.expires_at>clock_timestamp() AND a.occurrence_id IS NOT DISTINCT FROM session.occurrence_id AND NOT EXISTS(SELECT 1 FROM public.meeting_participants p JOIN public.workspace_members m ON m.id=p.workspace_member_id AND m.removed_at IS NULL WHERE p.meeting_id=session.meeting_id AND m.user_id=a.user_id))
 AND NOT EXISTS(SELECT 1 FROM public.meeting_participants p
 LEFT JOIN public.workspace_members m ON m.id=p.workspace_member_id
 LEFT JOIN public.users u ON u.id=m.user_id
 WHERE p.meeting_id=session.meeting_id AND (m.id IS NULL OR m.removed_at IS NOT NULL OR u.lifecycle_state<>'ACTIVE' OR EXISTS(
 SELECT 1 FROM (VALUES('LIVE_TRANSCRIPTION'),('TRANSCRIPT_INDEXING')) purpose(name)
 WHERE NOT COALESCE((SELECT c.decision='GRANTED' AND c.policy_version=policy.version AND c.decided_at<=at_time FROM public.meeting_processing_consents c WHERE c.session_id=sid AND c.user_id=m.user_id AND c.purpose=purpose.name ORDER BY c.sequence DESC LIMIT 1),false)))))
$$;
CREATE FUNCTION vaartiva_transcript_version_eligible(vid uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT NOT EXISTS(SELECT 1 FROM public.transcript_segment_revisions r WHERE r.version_id=vid) OR EXISTS(
 SELECT 1 FROM public.transcript_segment_revisions r JOIN public.transcript_segments s ON s.id=r.segment_id
 JOIN public.knowledge_governance_policies p ON p.workspace_id=s.workspace_id AND p.version=r.policy_version
 JOIN public.knowledge_documents d ON d.id=s.document_id AND d.deleted_at IS NULL
 WHERE r.version_id=vid AND r.invalidated_at IS NULL AND r.retain_until>clock_timestamp() AND public.vaartiva_transcript_consent_state(s.session_id,r.started_at))
$$;
CREATE FUNCTION vaartiva_transcript_document_eligible(did uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT NOT EXISTS(SELECT 1 FROM public.transcript_segments WHERE document_id=did) OR EXISTS(
 SELECT 1 FROM public.transcript_segments s JOIN public.knowledge_documents d ON d.id=s.document_id
 JOIN public.transcript_segment_revisions r ON r.segment_id=s.id AND r.version_id=COALESCE(d.active_version_id,(SELECT version_id FROM public.transcript_segment_revisions x WHERE x.segment_id=s.id ORDER BY revision DESC LIMIT 1))
 WHERE s.document_id=did AND public.vaartiva_transcript_version_eligible(r.version_id))
$$;
CREATE OR REPLACE FUNCTION vaartiva_knowledge_document_access(d uuid,operation text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.knowledge_documents x WHERE x.id=d AND x.deleted_at IS NULL AND public.vaartiva_knowledge_access(x.scope_id,operation)
 AND NOT EXISTS(SELECT 1 FROM public.knowledge_publications p WHERE p.derivative_document_id=x.id AND (p.status<>'PUBLISHED' OR operation='write')))
 AND public.vaartiva_transcript_document_eligible(d)
 AND (operation<>'write' OR NOT EXISTS(SELECT 1 FROM public.transcript_segments WHERE document_id=d))
$$;
DROP POLICY knowledge_document_read ON knowledge_documents;
-- Keep row-local checks for INSERT ... RETURNING: a STABLE helper that re-reads
-- the just-inserted document cannot see it in the command's original snapshot.
CREATE POLICY knowledge_document_read ON knowledge_documents FOR SELECT TO vaartiva_app USING(deleted_at IS NULL AND public.vaartiva_knowledge_access(scope_id,'read') AND public.vaartiva_publication_document_visible(id,'read') AND public.vaartiva_transcript_document_eligible(id));
DROP POLICY knowledge_version_read ON knowledge_document_versions;
CREATE POLICY knowledge_version_read ON knowledge_document_versions FOR SELECT TO vaartiva_app USING(vaartiva_knowledge_document_access(document_id,'read') AND vaartiva_transcript_version_eligible(id));
CREATE POLICY transcript_segment_read ON transcript_segments FOR SELECT TO vaartiva_app USING(vaartiva_knowledge_document_access(document_id,'read'));
CREATE POLICY transcript_revision_read ON transcript_segment_revisions FOR SELECT TO vaartiva_app USING(vaartiva_knowledge_document_access(document_id,'read') AND vaartiva_transcript_version_eligible(version_id));

CREATE FUNCTION vaartiva_transcript_gate(w uuid,mid uuid,sid uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE session public.meeting_media_sessions; config public.meeting_knowledge_indexing;
BEGIN
 SELECT * INTO session FROM public.meeting_media_sessions WHERE id=sid AND meeting_id=mid AND workspace_id=w;
 IF NOT FOUND OR public.vaartiva_meeting_role(mid) IS NULL THEN RAISE EXCEPTION 'Transcript unavailable' USING ERRCODE='42501'; END IF;
 SELECT * INTO config FROM public.meeting_knowledge_indexing WHERE session_id=sid;
 RETURN jsonb_build_object('eligible',session.ended_at IS NULL AND public.vaartiva_transcript_consent_state(sid,clock_timestamp()),'revision',COALESCE(config.revision,0),'scopeId',config.scope_id,'occurrenceId',session.occurrence_id);
END $$;

CREATE FUNCTION vaartiva_prepare_transcript(w uuid,mid uuid,sid uuid,expected integer,segment uuid,rev integer,speaker uuid,t0 timestamptz,t1 timestamptz,hash text,bytes integer,request_hash text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE session public.meeting_media_sessions; config public.meeting_knowledge_indexing; policy public.knowledge_governance_policies; member uuid; scope uuid; prior public.transcript_segments; old_revision public.transcript_segment_revisions; doc uuid; vid uuid; number integer; segment_id uuid;
BEGIN
 IF expected IS NULL OR segment IS NULL OR rev IS NULL OR rev NOT BETWEEN 1 AND 100 OR speaker IS NULL OR t0 IS NULL OR t1 IS NULL OR t1<=t0 OR t1>clock_timestamp()+interval '5 seconds' OR t1>t0+interval '30 minutes' OR hash IS NULL OR hash!~'^[a-f0-9]{64}$' OR request_hash IS NULL OR request_hash!~'^[a-f0-9]{64}$' OR bytes IS NULL OR bytes NOT BETWEEN 1 AND 8000 THEN RAISE EXCEPTION 'Invalid finalized segment' USING ERRCODE='22023'; END IF;
 -- Lock order: policy, session, indexing, source document, version. The same
 -- session lock orders consent and roster/admission changes with finalization.
 SELECT * INTO policy FROM public.knowledge_governance_policies WHERE workspace_id=w FOR SHARE;
 SELECT * INTO session FROM public.meeting_media_sessions WHERE id=sid AND meeting_id=mid AND workspace_id=w FOR UPDATE;
 IF NOT FOUND OR session.ended_at IS NOT NULL OR COALESCE(public.vaartiva_meeting_role(mid)::text,'') NOT IN ('HOST','CO_HOST') THEN RAISE EXCEPTION 'Transcript unavailable' USING ERRCODE='42501'; END IF;
 SELECT * INTO config FROM public.meeting_knowledge_indexing WHERE session_id=sid FOR UPDATE;
 IF config.revision IS DISTINCT FROM expected OR NOT public.vaartiva_transcript_consent_state(sid,t0) OR t1>=t0+make_interval(secs=>policy.transcript_max_age_seconds) OR NOT EXISTS(SELECT 1 FROM public.meeting_participants p JOIN public.workspace_members m ON m.id=p.workspace_member_id AND m.removed_at IS NULL WHERE p.meeting_id=mid AND m.id=speaker) THEN RAISE EXCEPTION 'Indexing no longer eligible' USING ERRCODE='55000'; END IF;
 SELECT id INTO member FROM public.workspace_members WHERE workspace_id=w AND user_id=public.vaartiva_registered_user_id() AND removed_at IS NULL;
 SELECT * INTO prior FROM public.transcript_segments WHERE session_id=sid AND segment_key=segment FOR UPDATE;
 IF FOUND THEN
 IF prior.speaker_membership_id<>speaker THEN RAISE EXCEPTION 'Segment identity conflict' USING ERRCODE='55000'; END IF;
 SELECT * INTO old_revision FROM public.transcript_segment_revisions x WHERE x.segment_id=prior.id AND x.revision=rev;
 IF FOUND THEN
 IF old_revision.request_digest<>request_hash OR EXISTS(SELECT 1 FROM public.knowledge_documents WHERE id=prior.document_id AND deleted_at IS NOT NULL) THEN RAISE EXCEPTION 'Segment revision conflict' USING ERRCODE='55000'; END IF;
 RETURN jsonb_build_object('documentId',prior.document_id,'versionId',old_revision.version_id,'segmentId',prior.id);
 END IF;
 IF rev<=prior.latest_revision OR EXISTS(SELECT 1 FROM public.knowledge_documents WHERE id=prior.document_id AND deleted_at IS NOT NULL) THEN RAISE EXCEPTION 'Segment revision conflict' USING ERRCODE='55000'; END IF;
 IF EXISTS(SELECT 1 FROM public.transcript_segment_revisions x WHERE x.segment_id=prior.id AND (x.started_at<>t0 OR x.ended_at<>t1)) THEN RAISE EXCEPTION 'Correction timestamps are immutable' USING ERRCODE='55000'; END IF;
 doc:=prior.document_id;segment_id:=prior.id;
 ELSE
 IF (SELECT count(*) FROM public.transcript_segments WHERE session_id=sid)>=1000 THEN RAISE EXCEPTION 'Session segment capacity' USING ERRCODE='55000'; END IF;
 scope:=config.scope_id;
 IF scope IS NULL THEN
 INSERT INTO public.knowledge_scopes(workspace_id,owner_membership_id,visibility,meeting_id) VALUES(w,member,'MEETING',mid) RETURNING id INTO scope;
 UPDATE public.meeting_knowledge_indexing SET scope_id=scope WHERE session_id=sid;
 END IF;
 INSERT INTO public.knowledge_documents(scope_id,title) VALUES(scope,'Transcript segment') RETURNING id INTO doc;
 INSERT INTO public.transcript_segments(workspace_id,meeting_id,session_id,segment_key,speaker_membership_id,document_id,latest_revision) VALUES(w,mid,sid,segment,speaker,doc,rev) RETURNING id INTO segment_id;
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('file-quota:'||w::text,0));
 IF NOT public.vaartiva_can_allocate_knowledge(w,bytes,COALESCE(NULLIF(current_setting('vaartiva.transcript_quota',true),''),'104857600')::bigint) THEN RAISE EXCEPTION 'Storage quota' USING ERRCODE='55000'; END IF;
 SELECT next_number INTO number FROM public.knowledge_documents WHERE id=doc FOR UPDATE;
 IF number>100 THEN RAISE EXCEPTION 'Version capacity' USING ERRCODE='55000'; END IF;
 vid:=gen_random_uuid();
 INSERT INTO public.knowledge_document_versions(id,document_id,number,uploader_user_id,display_name,content_type,size_bytes,sha256,staging_key,object_key,request_id,request_digest,expires_at)
 VALUES(vid,doc,number,public.vaartiva_registered_user_id(),'transcript.txt','text/plain',bytes,hash,'knowledge/staging/'||vid::text,'knowledge/verified/'||vid::text,vid,request_hash,clock_timestamp()+interval '5 minutes');
 INSERT INTO public.transcript_segment_revisions(segment_id,document_id,revision,version_id,policy_version,indexing_revision,started_at,ended_at,retain_until,request_digest) VALUES(segment_id,doc,rev,vid,policy.version,expected,t0,t1,t0+make_interval(secs=>policy.transcript_max_age_seconds),request_hash);
 UPDATE public.transcript_segments SET latest_revision=rev WHERE id=segment_id;
 RETURN jsonb_build_object('documentId',doc,'versionId',vid,'segmentId',segment_id);
END $$;

CREATE FUNCTION vaartiva_complete_transcript(vid uuid,config jsonb,config_hash text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE segment public.transcript_segments; revision public.transcript_segment_revisions; result uuid;
BEGIN
 PERFORM p.workspace_id FROM public.knowledge_governance_policies p JOIN public.transcript_segments s ON s.workspace_id=p.workspace_id JOIN public.transcript_segment_revisions x ON x.segment_id=s.id WHERE x.version_id=vid FOR SHARE OF p;
 SELECT * INTO revision FROM public.transcript_segment_revisions WHERE version_id=vid;
 SELECT * INTO segment FROM public.transcript_segments WHERE id=revision.segment_id;
 PERFORM id FROM public.meeting_media_sessions WHERE id=segment.session_id FOR UPDATE;
 IF NOT FOUND OR COALESCE(public.vaartiva_meeting_role(segment.meeting_id)::text,'') NOT IN ('HOST','CO_HOST') OR NOT public.vaartiva_transcript_version_eligible(vid) OR NOT EXISTS(SELECT 1 FROM public.meeting_knowledge_indexing c WHERE c.session_id=segment.session_id AND c.revision=revision.indexing_revision) THEN RAISE EXCEPTION 'Indexing no longer eligible' USING ERRCODE='55000'; END IF;
 -- The private immutable bytes have been verified by the API; reuse the same
 -- quarantine/job insertion without granting general document writes.
 SELECT id INTO result FROM public.knowledge_ingestion_runs WHERE version_id=vid;
 IF FOUND THEN RETURN result; END IF;
 INSERT INTO public.knowledge_ingestion_runs(version_id,config,config_hash) VALUES(vid,config,config_hash) RETURNING id INTO result;
 UPDATE public.knowledge_document_versions SET status='QUARANTINED' WHERE id=vid AND status='UPLOAD_PENDING';
 RETURN result;
END $$;

ALTER FUNCTION vaartiva_publish_knowledge(uuid,uuid,jsonb,jsonb,text) RENAME TO vaartiva_publish_before_transcript;
REVOKE ALL ON FUNCTION vaartiva_publish_before_transcript(uuid,uuid,jsonb,jsonb,text) FROM vaartiva_privacy;
CREATE FUNCTION vaartiva_publish_knowledge(r uuid,token uuid,blocks jsonb,chunks jsonb,hash text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE revision public.transcript_segment_revisions; sid uuid;
BEGIN
 PERFORM p.workspace_id FROM public.knowledge_governance_policies p JOIN public.transcript_segments s ON s.workspace_id=p.workspace_id JOIN public.transcript_segment_revisions x ON x.segment_id=s.id JOIN public.knowledge_ingestion_runs run ON run.version_id=x.version_id WHERE run.id=r FOR SHARE OF p;
 SELECT x.* INTO revision FROM public.transcript_segment_revisions x JOIN public.knowledge_ingestion_runs run ON run.version_id=x.version_id WHERE run.id=r;
 IF FOUND THEN
 SELECT session_id INTO sid FROM public.transcript_segments WHERE id=revision.segment_id;
 PERFORM id FROM public.meeting_media_sessions WHERE id=sid FOR UPDATE;
 IF NOT public.vaartiva_transcript_version_eligible(revision.version_id) OR NOT EXISTS(SELECT 1 FROM public.meeting_knowledge_indexing c WHERE c.session_id=sid AND c.revision=revision.indexing_revision) THEN
 UPDATE public.knowledge_ingestion_runs SET status='CANCELLED',lease_token=NULL,lease_until=NULL WHERE id=r AND lease_token=token;
 RETURN false;
 END IF;
 END IF;
 RETURN public.vaartiva_publish_before_transcript(r,token,blocks,chunks,hash);
END $$;

CREATE FUNCTION vaartiva_transcript_reconcile(batch integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE row record; total integer:=0;
BEGIN
 IF batch IS NULL OR batch NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'Invalid batch'; END IF;
 FOR row IN SELECT s.document_id FROM public.transcript_segments s JOIN public.knowledge_documents d ON d.id=s.document_id WHERE d.deleted_at IS NULL AND NOT public.vaartiva_transcript_document_eligible(d.id) AND NOT public.vaartiva_knowledge_held(d.id) ORDER BY s.id LIMIT batch FOR UPDATE OF d SKIP LOCKED LOOP
 UPDATE public.knowledge_documents SET deleted_at=clock_timestamp(),title='Deleted transcript' WHERE id=row.document_id;
 total:=total+1;
 END LOOP;
 RETURN total;
END $$;
-- No delegated document/knowledge permission can create transcript publications
-- while transcript-specific disclosure approval is absent.
CREATE FUNCTION vaartiva_transcript_publication_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN IF EXISTS(SELECT 1 FROM public.transcript_segments WHERE document_id=NEW.source_document_id) THEN RAISE EXCEPTION 'Transcript publication requires separate disclosure approval' USING ERRCODE='42501'; END IF;RETURN NEW;END $$;
CREATE TRIGGER transcript_publication_guard BEFORE INSERT ON knowledge_publications FOR EACH ROW EXECUTE FUNCTION vaartiva_transcript_publication_guard();

REVOKE ALL ON FUNCTION vaartiva_transcript_consent_state(uuid,timestamptz),vaartiva_transcript_version_eligible(uuid),vaartiva_transcript_document_eligible(uuid),vaartiva_transcript_gate(uuid,uuid,uuid),vaartiva_prepare_transcript(uuid,uuid,uuid,integer,uuid,integer,uuid,timestamptz,timestamptz,text,integer,text),vaartiva_complete_transcript(uuid,jsonb,text),vaartiva_publish_knowledge(uuid,uuid,jsonb,jsonb,text),vaartiva_transcript_reconcile(integer),vaartiva_transcript_publication_guard() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_knowledge_document_access(uuid,text),vaartiva_transcript_document_eligible(uuid),vaartiva_transcript_version_eligible(uuid),vaartiva_transcript_gate(uuid,uuid,uuid),vaartiva_prepare_transcript(uuid,uuid,uuid,integer,uuid,integer,uuid,timestamptz,timestamptz,text,integer,text),vaartiva_complete_transcript(uuid,jsonb,text) TO vaartiva_app;
GRANT EXECUTE ON FUNCTION vaartiva_publish_knowledge(uuid,uuid,jsonb,jsonb,text),vaartiva_transcript_reconcile(integer) TO vaartiva_privacy;
CREATE OR REPLACE FUNCTION vaartiva_knowledge_version_access(v uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT public.vaartiva_transcript_version_eligible(v) AND EXISTS(SELECT 1 FROM public.knowledge_document_versions x WHERE x.id=v AND public.vaartiva_knowledge_document_access(x.document_id,'read'))
$$;
CREATE FUNCTION vaartiva_transcript_invalidate() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE sid uuid;
BEGIN
 IF TG_TABLE_NAME='meeting_processing_consents' THEN
  IF NEW.decision='GRANTED' THEN RETURN NEW; END IF;
  sid:=NEW.session_id;
 ELSE
  IF NEW.requested OR NOT OLD.requested THEN RETURN NEW; END IF;
  sid:=NEW.session_id;
 END IF;
 UPDATE public.transcript_segment_revisions SET invalidated_at=COALESCE(invalidated_at,clock_timestamp()) WHERE segment_id IN(SELECT id FROM public.transcript_segments WHERE session_id=sid);
 RETURN NEW;
END $$;
CREATE TRIGGER transcript_consent_invalidated AFTER INSERT ON meeting_processing_consents FOR EACH ROW EXECUTE FUNCTION vaartiva_transcript_invalidate();
CREATE TRIGGER transcript_indexing_invalidated AFTER UPDATE OF requested ON meeting_knowledge_indexing FOR EACH ROW EXECUTE FUNCTION vaartiva_transcript_invalidate();
CREATE FUNCTION vaartiva_transcript_participant_lock() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE mid uuid;
BEGIN
 IF TG_OP='DELETE' THEN mid:=OLD.meeting_id; ELSE mid:=NEW.meeting_id; END IF;
 PERFORM id FROM public.meeting_media_sessions WHERE meeting_id=mid AND ended_at IS NULL ORDER BY id FOR UPDATE;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;RETURN NEW;
END $$;
CREATE TRIGGER transcript_roster_lock BEFORE INSERT OR UPDATE OR DELETE ON meeting_participants FOR EACH ROW EXECUTE FUNCTION vaartiva_transcript_participant_lock();
CREATE TRIGGER transcript_guest_lock BEFORE INSERT OR UPDATE ON guest_identities FOR EACH ROW EXECUTE FUNCTION vaartiva_transcript_participant_lock();
CREATE TRIGGER transcript_admission_lock BEFORE INSERT OR UPDATE ON admission_requests FOR EACH ROW EXECUTE FUNCTION vaartiva_transcript_participant_lock();
REVOKE ALL ON FUNCTION vaartiva_transcript_invalidate(),vaartiva_transcript_participant_lock() FROM PUBLIC;
CREATE FUNCTION vaartiva_transcript_provenance(vid uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT jsonb_build_object('segmentId',s.id,'sessionId',s.session_id,'meetingId',s.meeting_id,'occurrenceId',session.occurrence_id,'revision',r.revision,'startedAt',r.started_at,'endedAt',r.ended_at)
 FROM public.transcript_segment_revisions r JOIN public.transcript_segments s ON s.id=r.segment_id JOIN public.meeting_media_sessions session ON session.id=s.session_id
 WHERE r.version_id=vid AND public.vaartiva_knowledge_document_access(s.document_id,'read') AND public.vaartiva_transcript_version_eligible(vid)
$$;
REVOKE ALL ON FUNCTION vaartiva_transcript_provenance(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_transcript_provenance(uuid) TO vaartiva_app;
-- Historical Yjs checkpoints are decoded by API-owned code, never guessed in SQL.
CREATE FUNCTION vaartiva_missing_note_projection() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT jsonb_build_object('id',v.id,'digest',v.digest,'snapshot',encode(v.snapshot,'base64')) FROM public.document_versions v JOIN public.collaborative_documents d ON d.id=v.document_id JOIN public.workspaces w ON w.id=d.workspace_id AND w.closed_at IS NULL WHERE v.search_text IS NULL AND d.document_type='MEETING_NOTES' AND octet_length(v.snapshot)<=5242880 ORDER BY v.created_at,v.id LIMIT 1
$$;
CREATE OR REPLACE FUNCTION vaartiva_notes_search_immutable() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.search_text IS DISTINCT FROM OLD.search_text AND NOT(OLD.search_text IS NULL AND NEW.search_text IS NOT NULL AND current_user=(SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid='public.document_versions'::regclass)) THEN RAISE EXCEPTION 'Notes search projection is immutable' USING ERRCODE='23514'; END IF;RETURN NEW;
END $$;
CREATE FUNCTION vaartiva_finish_note_projection(vid uuid,hash text,projection text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF vid IS NULL OR hash IS NULL OR projection IS NULL OR length(projection)>100000 THEN RAISE EXCEPTION 'Invalid projection'; END IF;
 UPDATE public.document_versions SET search_text=projection WHERE id=vid AND search_text IS NULL AND digest=hash;
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION vaartiva_missing_note_projection(),vaartiva_finish_note_projection(uuid,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_missing_note_projection(),vaartiva_finish_note_projection(uuid,text,text) TO vaartiva_privacy;
CREATE FUNCTION vaartiva_transcript_job_permitted(job uuid,token uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE revision public.transcript_segment_revisions;sid uuid;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.knowledge_ingestion_runs WHERE id=job AND lease_token=token AND status='PROCESSING' AND lease_until>clock_timestamp()) THEN RETURN false; END IF;
 SELECT r.* INTO revision FROM public.transcript_segment_revisions r JOIN public.knowledge_ingestion_runs run ON run.version_id=r.version_id WHERE run.id=job;
 IF NOT FOUND THEN RETURN true; END IF;
 SELECT session_id INTO sid FROM public.transcript_segments WHERE id=revision.segment_id;
 IF NOT public.vaartiva_transcript_version_eligible(revision.version_id) OR NOT EXISTS(SELECT 1 FROM public.meeting_knowledge_indexing c WHERE c.session_id=sid AND c.revision=revision.indexing_revision) THEN
 UPDATE public.knowledge_ingestion_runs SET status='CANCELLED',lease_token=NULL,lease_until=NULL WHERE id=job AND lease_token=token;
 RETURN false;
 END IF;RETURN true;
END $$;
REVOKE ALL ON FUNCTION vaartiva_transcript_job_permitted(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_transcript_job_permitted(uuid,uuid) TO vaartiva_privacy;
CREATE FUNCTION vaartiva_transcript_policy_changed() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.version IS DISTINCT FROM OLD.version OR NOT NEW.transcript_indexing_allowed THEN
 UPDATE public.transcript_segment_revisions SET invalidated_at=COALESCE(invalidated_at,clock_timestamp()) WHERE segment_id IN(SELECT id FROM public.transcript_segments WHERE workspace_id=NEW.workspace_id);
 END IF;RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION vaartiva_transcript_policy_changed() FROM PUBLIC;
CREATE TRIGGER transcript_policy_changed AFTER UPDATE ON knowledge_governance_policies FOR EACH ROW EXECUTE FUNCTION vaartiva_transcript_policy_changed();
COMMIT;

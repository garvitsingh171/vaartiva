BEGIN;
ALTER TABLE security_events DROP CONSTRAINT security_events_type_check;
ALTER TABLE security_events ADD CONSTRAINT security_events_type_check CHECK (
    event_type IN ('account.profile.updated','account.preferences.updated',
      'account.avatar.updated','account.avatar.removed','authorization.denied',
      'auth.registration.succeeded','auth.login.succeeded','auth.login.failed',
      'auth.password.reset.completed','auth.session.revoked',
      'privacy.export.requested','privacy.export.completed','privacy.export.failed',
      'privacy.export.downloaded','privacy.deletion.requested',
      'privacy.deletion.blocked','privacy.deletion.access_revoked',
      'privacy.deletion.completed','privacy.deletion.partial',
      'privacy.retention.started','privacy.retention.completed','privacy.retention.failed','file.cleanup.finished'));
ALTER TABLE security_events DROP CONSTRAINT security_events_target_check;
ALTER TABLE security_events ADD CONSTRAINT security_events_target_check CHECK((target_type IS NULL AND target_id IS NULL) OR (target_type IN ('ACCOUNT','DATA_EXPORT_REQUEST','ACCOUNT_DELETION_REQUEST','WORKSPACE_FILE') AND target_id IS NOT NULL));
CREATE TABLE workspace_files (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),workspace_id uuid NOT NULL,meeting_id uuid,occurrence_id uuid,
 uploader_membership_id uuid NOT NULL,display_name varchar(200) NOT NULL CHECK(length(btrim(display_name)) BETWEEN 1 AND 200),
 object_key varchar(250) NOT NULL,content_type varchar(100) NOT NULL CHECK(content_type IN ('text/plain','application/pdf','image/png','image/jpeg')),
 size_bytes integer NOT NULL CHECK(size_bytes BETWEEN 1 AND 20971520),sha256 varchar(64) NOT NULL CHECK(sha256 ~ '^[a-f0-9]{64}$'),
 request_id uuid NOT NULL,request_digest varchar(64) NOT NULL,
 status varchar(12) NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','UPLOADING','READY','DELETING','DELETED')),
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0),expires_at timestamptz(6) NOT NULL,finalized_at timestamptz(6),deleted_at timestamptz(6),
 lease_token uuid,lease_until timestamptz(6),next_attempt_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,cleanup_attempts integer NOT NULL DEFAULT 0,
 created_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,updated_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT workspace_files_workspace_fk FOREIGN KEY(workspace_id) REFERENCES workspaces(id) ON DELETE RESTRICT ON UPDATE NO ACTION,
 CONSTRAINT workspace_files_meeting_fk FOREIGN KEY(workspace_id,meeting_id) REFERENCES meetings(workspace_id,id) ON DELETE RESTRICT ON UPDATE NO ACTION,
 CONSTRAINT workspace_files_occurrence_fk FOREIGN KEY(workspace_id,meeting_id,occurrence_id) REFERENCES meeting_occurrences(workspace_id,meeting_id,id) ON DELETE RESTRICT ON UPDATE NO ACTION,
 CONSTRAINT workspace_files_uploader_fk FOREIGN KEY(workspace_id,uploader_membership_id) REFERENCES workspace_members(workspace_id,id) ON DELETE RESTRICT ON UPDATE NO ACTION,
 CONSTRAINT workspace_files_key_uq UNIQUE(object_key),CONSTRAINT workspace_files_scope_uq UNIQUE(workspace_id,id),CONSTRAINT workspace_files_request_uq UNIQUE(workspace_id,request_id),
 CONSTRAINT workspace_files_occurrence_ck CHECK(occurrence_id IS NULL OR meeting_id IS NOT NULL),
 CONSTRAINT workspace_files_ready_ck CHECK(status<>'READY' OR finalized_at IS NOT NULL),
 CONSTRAINT workspace_files_deleted_ck CHECK((status='DELETED')=(deleted_at IS NOT NULL)),
 CONSTRAINT workspace_files_key_ck CHECK(object_key ~ ('^workspaces/'||workspace_id::text||'/files/'||id::text||'/[0-9a-f-]{36}$'))
);
CREATE INDEX workspace_files_list_idx ON workspace_files(workspace_id,meeting_id,occurrence_id,created_at,id);
CREATE INDEX workspace_files_cleanup_idx ON workspace_files(status,next_attempt_at,lease_until);
CREATE TABLE file_comments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),workspace_id uuid NOT NULL,file_id uuid NOT NULL,author_membership_id uuid NOT NULL,
 body varchar(2000) NOT NULL CHECK(length(btrim(body)) BETWEEN 1 AND 2000),revision integer NOT NULL DEFAULT 1 CHECK(revision>0),request_id uuid NOT NULL,request_digest varchar(64) NOT NULL,
 deleted_at timestamptz(6),created_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,updated_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT file_comments_file_fk FOREIGN KEY(workspace_id,file_id) REFERENCES workspace_files(workspace_id,id) ON DELETE RESTRICT ON UPDATE NO ACTION,
 CONSTRAINT file_comments_author_fk FOREIGN KEY(workspace_id,author_membership_id) REFERENCES workspace_members(workspace_id,id) ON DELETE RESTRICT ON UPDATE NO ACTION,
 CONSTRAINT file_comments_scope_uq UNIQUE(workspace_id,id),CONSTRAINT file_comments_request_uq UNIQUE(file_id,request_id)
);
CREATE INDEX file_comments_list_idx ON file_comments(file_id,created_at,id);
CREATE TABLE comment_mentions (
 workspace_id uuid NOT NULL,comment_id uuid NOT NULL,membership_id uuid NOT NULL,seen_at timestamptz(6),created_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(comment_id,membership_id),
 CONSTRAINT comment_mentions_comment_fk FOREIGN KEY(workspace_id,comment_id) REFERENCES file_comments(workspace_id,id) ON DELETE RESTRICT ON UPDATE NO ACTION,
 CONSTRAINT comment_mentions_member_fk FOREIGN KEY(workspace_id,membership_id) REFERENCES workspace_members(workspace_id,id) ON DELETE RESTRICT ON UPDATE NO ACTION
);
CREATE INDEX comment_mentions_inbox_idx ON comment_mentions(membership_id,seen_at);
CREATE FUNCTION vaartiva_can_read_workspace_file(f uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.workspace_files x WHERE x.id=f AND x.status='READY' AND public.vaartiva_can_read_task_scope(x.workspace_id,x.meeting_id))
$$;
CREATE FUNCTION vaartiva_can_manage_workspace_file(f uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.workspace_files x WHERE x.id=f AND public.vaartiva_can_read_task_scope(x.workspace_id,x.meeting_id)
 AND (public.vaartiva_can_manage_task_scope(x.workspace_id,x.meeting_id) OR EXISTS(SELECT 1 FROM public.workspace_members wm WHERE wm.id=x.uploader_membership_id AND wm.user_id=public.vaartiva_registered_user_id() AND wm.removed_at IS NULL)))
$$;
CREATE FUNCTION vaartiva_can_manage_file_comment(c uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.file_comments x JOIN public.workspace_files f ON f.id=x.file_id
 WHERE x.id=c AND public.vaartiva_can_read_workspace_file(f.id) AND x.deleted_at IS NULL
 AND (public.vaartiva_can_manage_task_scope(f.workspace_id,f.meeting_id) OR EXISTS(SELECT 1 FROM public.workspace_members wm WHERE wm.id=x.author_membership_id AND wm.user_id=public.vaartiva_registered_user_id() AND wm.removed_at IS NULL)))
$$;
CREATE FUNCTION vaartiva_can_allocate_workspace_file(w uuid,bytes integer,quota bigint) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT public.vaartiva_active_membership(w) IS NOT NULL AND bytes>0 AND
 (SELECT COALESCE(sum(size_bytes),0)+bytes<=quota AND count(*)<1000 FROM public.workspace_files WHERE workspace_id=w AND status<>'DELETED')
$$;
-- Recipient discovery is deliberately file-scoped; it does not grant roster access.
CREATE FUNCTION vaartiva_file_mention_members(f uuid,p_ids uuid[],p_query text,p_offset integer)
RETURNS TABLE(id uuid,name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT wm.id,u.display_name::text FROM public.workspace_files x
 JOIN public.workspace_members wm ON wm.workspace_id=x.workspace_id AND wm.removed_at IS NULL
 JOIN public.users u ON u.id=wm.user_id AND u.lifecycle_state='ACTIVE'
 WHERE x.id=f AND public.vaartiva_can_read_workspace_file(f)
 AND (x.meeting_id IS NULL OR EXISTS(SELECT 1 FROM public.meeting_participants p WHERE p.meeting_id=x.meeting_id AND p.workspace_member_id=wm.id))
 AND CASE WHEN p_ids IS NOT NULL THEN cardinality(p_ids) BETWEEN 1 AND 10 AND wm.id=ANY(p_ids)
 ELSE length(btrim(p_query)) BETWEEN 2 AND 100 AND position(lower(btrim(p_query)) IN lower(u.display_name))>0 END
 ORDER BY wm.id LIMIT 21 OFFSET LEAST(10000,GREATEST(0,p_offset))
$$;
REVOKE ALL ON FUNCTION vaartiva_file_mention_members(uuid,uuid[],text,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_file_mention_members(uuid,uuid[],text,integer) TO vaartiva_app;
CREATE FUNCTION vaartiva_workspace_file_held(f uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.retention_holds WHERE category='WORKSPACE_FILE' AND resource_id=f AND released_at IS NULL)
$$;
REVOKE ALL ON FUNCTION vaartiva_can_read_workspace_file(uuid),vaartiva_can_manage_workspace_file(uuid),vaartiva_can_manage_file_comment(uuid),vaartiva_can_allocate_workspace_file(uuid,integer,bigint),vaartiva_workspace_file_held(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_can_read_workspace_file(uuid),vaartiva_can_manage_workspace_file(uuid),vaartiva_can_manage_file_comment(uuid),vaartiva_can_allocate_workspace_file(uuid,integer,bigint),vaartiva_workspace_file_held(uuid) TO vaartiva_app;
ALTER TABLE workspace_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE file_comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE comment_mentions ENABLE ROW LEVEL SECURITY;
GRANT SELECT,INSERT,UPDATE ON workspace_files,file_comments TO vaartiva_app;
GRANT SELECT,INSERT,DELETE ON comment_mentions TO vaartiva_app;
GRANT UPDATE(seen_at) ON comment_mentions TO vaartiva_app;
CREATE POLICY workspace_files_read ON workspace_files FOR SELECT TO vaartiva_app USING(public.vaartiva_can_read_task_scope(workspace_id,meeting_id));
CREATE POLICY workspace_files_create ON workspace_files FOR INSERT TO vaartiva_app WITH CHECK(public.vaartiva_can_read_task_scope(workspace_id,meeting_id) AND status='PENDING' AND revision=1 AND finalized_at IS NULL AND deleted_at IS NULL AND EXISTS(SELECT 1 FROM public.workspace_members wm WHERE wm.id=uploader_membership_id AND wm.user_id=public.vaartiva_registered_user_id() AND wm.removed_at IS NULL));
CREATE POLICY workspace_files_change ON workspace_files FOR UPDATE TO vaartiva_app USING(public.vaartiva_can_manage_workspace_file(id)) WITH CHECK(public.vaartiva_can_manage_workspace_file(id));
CREATE POLICY file_comments_read ON file_comments FOR SELECT TO vaartiva_app USING(public.vaartiva_can_read_workspace_file(file_id));
CREATE POLICY file_comments_create ON file_comments FOR INSERT TO vaartiva_app WITH CHECK(public.vaartiva_can_read_workspace_file(file_id) AND revision=1 AND deleted_at IS NULL AND EXISTS(SELECT 1 FROM public.workspace_members wm WHERE wm.id=author_membership_id AND wm.user_id=public.vaartiva_registered_user_id() AND wm.removed_at IS NULL));
CREATE POLICY file_comments_change ON file_comments FOR UPDATE TO vaartiva_app USING(public.vaartiva_can_manage_file_comment(id)) WITH CHECK(public.vaartiva_can_read_workspace_file(file_id));
CREATE POLICY comment_mentions_read ON comment_mentions FOR SELECT TO vaartiva_app USING(EXISTS(SELECT 1 FROM public.file_comments c WHERE c.id=comment_id AND c.deleted_at IS NULL AND public.vaartiva_can_read_workspace_file(c.file_id)));
CREATE POLICY comment_mentions_create ON comment_mentions FOR INSERT TO vaartiva_app WITH CHECK(public.vaartiva_can_manage_file_comment(comment_id));
CREATE POLICY comment_mentions_remove ON comment_mentions FOR DELETE TO vaartiva_app USING(public.vaartiva_can_manage_file_comment(comment_id));
CREATE POLICY comment_mentions_seen ON comment_mentions FOR UPDATE TO vaartiva_app USING(EXISTS(SELECT 1 FROM public.workspace_members wm WHERE wm.id=membership_id AND wm.user_id=public.vaartiva_registered_user_id() AND wm.removed_at IS NULL)) WITH CHECK(EXISTS(SELECT 1 FROM public.workspace_members wm WHERE wm.id=membership_id AND wm.user_id=public.vaartiva_registered_user_id() AND wm.removed_at IS NULL));
CREATE FUNCTION vaartiva_workspace_file_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF TG_TABLE_NAME='workspace_files' THEN
  IF (NEW.workspace_id,NEW.meeting_id,NEW.occurrence_id,NEW.uploader_membership_id,NEW.object_key,NEW.size_bytes,NEW.content_type,NEW.sha256,NEW.request_id,NEW.request_digest,NEW.expires_at,NEW.created_at) IS DISTINCT FROM
   (OLD.workspace_id,OLD.meeting_id,OLD.occurrence_id,OLD.uploader_membership_id,OLD.object_key,OLD.size_bytes,OLD.content_type,OLD.sha256,OLD.request_id,OLD.request_digest,OLD.expires_at,OLD.created_at) OR NEW.revision<>OLD.revision+1 THEN
   RAISE EXCEPTION 'File ownership and upload declaration are immutable' USING ERRCODE='23514';
  END IF;
  IF NEW.status<>OLD.status AND NOT ((OLD.status='PENDING' AND NEW.status IN ('UPLOADING','DELETING')) OR (OLD.status='UPLOADING' AND NEW.status IN ('READY','DELETING')) OR (OLD.status='READY' AND NEW.status='DELETING') OR (OLD.status='DELETING' AND NEW.status='DELETED')) THEN
   RAISE EXCEPTION 'Invalid file lifecycle' USING ERRCODE='23514';
  END IF;
  IF OLD.status='DELETED' OR (NEW.status='DELETING' AND public.vaartiva_workspace_file_held(NEW.id)) THEN
   RAISE EXCEPTION 'File deletion is held or complete' USING ERRCODE='23514';
  END IF;
 ELSIF TG_TABLE_NAME='file_comments' THEN
  IF (NEW.workspace_id,NEW.file_id,NEW.author_membership_id,NEW.request_id,NEW.request_digest,NEW.created_at) IS DISTINCT FROM
   (OLD.workspace_id,OLD.file_id,OLD.author_membership_id,OLD.request_id,OLD.request_digest,OLD.created_at) OR NEW.revision<>OLD.revision+1 OR OLD.deleted_at IS NOT NULL THEN
   RAISE EXCEPTION 'Invalid comment update' USING ERRCODE='23514';
  END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER workspace_files_guard BEFORE UPDATE ON workspace_files FOR EACH ROW EXECUTE FUNCTION vaartiva_workspace_file_guard();
CREATE TRIGGER file_comments_guard BEFORE UPDATE ON file_comments FOR EACH ROW EXECUTE FUNCTION vaartiva_workspace_file_guard();
CREATE TRIGGER workspace_files_updated BEFORE UPDATE ON workspace_files FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER file_comments_updated BEFORE UPDATE ON file_comments FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE FUNCTION vaartiva_mention_scope_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.file_comments c
 CROSS JOIN LATERAL public.vaartiva_file_mention_members(c.file_id,ARRAY[NEW.membership_id],NULL,0) eligible
 WHERE c.id=NEW.comment_id AND eligible.id=NEW.membership_id) THEN
  RAISE EXCEPTION 'Mention recipient has no file access' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER comment_mentions_scope BEFORE INSERT ON comment_mentions FOR EACH ROW EXECUTE FUNCTION vaartiva_mention_scope_guard();
ALTER TABLE retention_holds DROP CONSTRAINT retention_hold_category_check;
ALTER TABLE retention_holds ADD CONSTRAINT retention_hold_category_check CHECK(category IN ('AUTH_SESSION','AUTH_VERIFICATION','PRIVACY_CHALLENGE','SECURITY_EVENT','DOCUMENT_VERSION','WORKSPACE_FILE'));

-- Reuse the restricted privacy maintenance identity for recoverable object cleanup.
CREATE FUNCTION vaartiva_claim_workspace_file_cleanup(p_file uuid DEFAULT NULL)
RETURNS TABLE(id uuid,object_key text,lease_token uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE row public.workspace_files; token uuid;
BEGIN
 IF p_file IS NULL THEN
  IF NOT pg_has_role(session_user,'vaartiva_privacy','member') THEN RAISE EXCEPTION 'Cleanup worker required' USING ERRCODE='42501'; END IF;
 ELSE
  IF NOT COALESCE(public.vaartiva_can_manage_workspace_file(p_file),false) THEN RAISE EXCEPTION 'File unavailable' USING ERRCODE='42501'; END IF;
 END IF;
 SELECT f.* INTO row FROM public.workspace_files f WHERE (p_file IS NULL OR f.id=p_file)
 AND (f.status='DELETING' OR (p_file IS NULL AND f.status IN ('PENDING','UPLOADING') AND f.expires_at<=clock_timestamp()))
 AND f.next_attempt_at<=clock_timestamp() AND (f.lease_until IS NULL OR f.lease_until<=clock_timestamp()) AND NOT public.vaartiva_workspace_file_held(f.id)
 ORDER BY f.next_attempt_at,f.id FOR UPDATE SKIP LOCKED LIMIT 1;
 IF NOT FOUND THEN RETURN; END IF;
 token:=gen_random_uuid();
 UPDATE public.workspace_files f SET status='DELETING',lease_token=token,lease_until=clock_timestamp()+interval '2 minutes',cleanup_attempts=cleanup_attempts+1,revision=revision+1 WHERE f.id=row.id;
 RETURN QUERY SELECT row.id,row.object_key::text,token;
END $$;
CREATE FUNCTION vaartiva_finish_workspace_file_cleanup(p_file uuid,p_lease uuid,success boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE row public.workspace_files;
BEGIN
 IF NOT pg_has_role(session_user,'vaartiva_privacy','member') AND NOT COALESCE(public.vaartiva_can_manage_workspace_file(p_file),false) THEN RAISE EXCEPTION 'File unavailable' USING ERRCODE='42501'; END IF;
 SELECT * INTO row FROM public.workspace_files WHERE id=p_file AND status='DELETING' AND lease_token=p_lease AND lease_until>clock_timestamp() FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 UPDATE public.workspace_files SET status=CASE WHEN success THEN 'DELETED' ELSE 'DELETING' END,deleted_at=CASE WHEN success THEN clock_timestamp() ELSE NULL END,
 lease_token=NULL,lease_until=NULL,next_attempt_at=clock_timestamp()+interval '1 second'*LEAST(600,10*GREATEST(1,row.cleanup_attempts)),revision=revision+1 WHERE id=p_file;
 INSERT INTO public.security_events(event_type,actor_type,target_type,target_id,outcome,reason_code,request_id)
 VALUES('file.cleanup.finished','SYSTEM','WORKSPACE_FILE',p_file,CASE WHEN success THEN 'SUCCESS' ELSE 'FAILURE' END,CASE WHEN success THEN NULL ELSE 'STORAGE_RETRY' END,gen_random_uuid());
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION vaartiva_claim_workspace_file_cleanup(uuid),vaartiva_finish_workspace_file_cleanup(uuid,uuid,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_claim_workspace_file_cleanup(uuid),vaartiva_finish_workspace_file_cleanup(uuid,uuid,boolean) TO vaartiva_app,vaartiva_privacy;
-- Holds must precede external deletion. Reject insertion during a live cleanup lease rather than
-- claim that a newly-created hold can undo an object deletion already in flight.
CREATE FUNCTION vaartiva_file_hold_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.category='WORKSPACE_FILE' AND NEW.released_at IS NULL THEN
  PERFORM id FROM public.workspace_files WHERE id=NEW.resource_id FOR UPDATE;
  IF EXISTS(SELECT 1 FROM public.workspace_files WHERE id=NEW.resource_id AND (status='DELETED' OR lease_until>clock_timestamp())) THEN
   RAISE EXCEPTION 'File cleanup is already active or complete' USING ERRCODE='23514';
  END IF;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION vaartiva_file_hold_guard() FROM PUBLIC;
CREATE TRIGGER retention_file_hold_guard BEFORE INSERT OR UPDATE ON retention_holds FOR EACH ROW EXECUTE FUNCTION vaartiva_file_hold_guard();
COMMIT;

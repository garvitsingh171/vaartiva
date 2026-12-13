BEGIN;
-- Activity is the transactional outbox. It contains identifiers, never copied content.
CREATE TABLE collaboration_activities (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE RESTRICT,
 meeting_id uuid, occurrence_id uuid, actor_user_id uuid REFERENCES users(id) ON DELETE RESTRICT,
 event_type varchar(64) NOT NULL, resource_type varchar(32) NOT NULL, resource_id uuid NOT NULL,
 recipient_membership_id uuid, event_key varchar(200) NOT NULL UNIQUE,
 created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 delivery_after uuid, delivered_at timestamptz(3),
 CONSTRAINT collaboration_activity_meeting_fk FOREIGN KEY(workspace_id,meeting_id) REFERENCES meetings(workspace_id,id) ON DELETE RESTRICT ON UPDATE NO ACTION,
 CONSTRAINT collaboration_activity_occurrence_fk FOREIGN KEY(workspace_id,meeting_id,occurrence_id) REFERENCES meeting_occurrences(workspace_id,meeting_id,id) ON DELETE RESTRICT ON UPDATE NO ACTION,
 CONSTRAINT collaboration_activity_recipient_fk FOREIGN KEY(workspace_id,recipient_membership_id) REFERENCES workspace_members(workspace_id,id) ON DELETE RESTRICT ON UPDATE NO ACTION,
 CONSTRAINT collaboration_activity_type_ck CHECK(resource_type IN ('task','file','comment','mention','agenda','decision','poll','membership','invitation','meeting','knowledge','publication'))
);
CREATE INDEX collaboration_activity_feed_idx ON collaboration_activities(workspace_id,created_at DESC,id DESC);
CREATE INDEX collaboration_activity_queue_idx ON collaboration_activities(created_at,id) WHERE delivered_at IS NULL;
CREATE TABLE user_notifications (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), activity_id uuid NOT NULL REFERENCES collaboration_activities(id) ON DELETE CASCADE,
 recipient_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
 created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, read_at timestamptz(3),
 CONSTRAINT user_notifications_recipient_uq UNIQUE(activity_id,recipient_user_id)
);
CREATE INDEX user_notifications_inbox_idx ON user_notifications(recipient_user_id,created_at DESC,id DESC);
CREATE INDEX user_notifications_unread_idx ON user_notifications(recipient_user_id,created_at DESC,id DESC) WHERE read_at IS NULL;

-- Private helper evaluates an arbitrary recipient for server-side delivery, with no
-- caller-controlled identity context and no EXECUTE grant to ordinary clients.
CREATE FUNCTION vaartiva_activity_visible(a public.collaboration_activities,u uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE member uuid; s public.knowledge_scopes;
BEGIN
 IF a.resource_type='invitation' THEN RETURN EXISTS(SELECT 1 FROM public.workspace_invitations i JOIN public.users x ON lower(x.email)=lower(i.email) AND x.lifecycle_state='ACTIVE' JOIN public.workspaces w ON w.id=i.workspace_id AND w.closed_at IS NULL WHERE i.id=a.resource_id AND x.id=u AND i.status='PENDING' AND i.expires_at>clock_timestamp()); END IF;
 SELECT m.id INTO member FROM public.workspace_members m JOIN public.workspaces w ON w.id=m.workspace_id
 JOIN public.users x ON x.id=m.user_id WHERE m.workspace_id=a.workspace_id AND m.user_id=u
 AND m.removed_at IS NULL AND w.closed_at IS NULL AND x.lifecycle_state='ACTIVE';
 IF member IS NULL THEN RETURN false; END IF;
 IF a.recipient_membership_id IS NOT NULL AND member<>a.recipient_membership_id THEN RETURN false; END IF;
 IF a.meeting_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.meeting_participants p WHERE p.meeting_id=a.meeting_id AND p.workspace_member_id=member) THEN RETURN false; END IF;
 CASE a.resource_type
 WHEN 'task' THEN RETURN EXISTS(SELECT 1 FROM public.workspace_tasks t WHERE t.id=a.resource_id AND t.workspace_id=a.workspace_id AND t.archived_at IS NULL);
 WHEN 'file' THEN RETURN EXISTS(SELECT 1 FROM public.workspace_files f WHERE f.id=a.resource_id AND f.status='READY');
 WHEN 'comment','mention' THEN RETURN EXISTS(SELECT 1 FROM public.file_comments c JOIN public.workspace_files f ON f.id=c.file_id WHERE c.id=a.resource_id AND c.deleted_at IS NULL AND f.status='READY');
 WHEN 'agenda' THEN RETURN EXISTS(SELECT 1 FROM public.agenda_items i WHERE i.id=a.resource_id);
 WHEN 'decision' THEN RETURN EXISTS(SELECT 1 FROM public.meeting_decisions d WHERE d.id=a.resource_id);
 WHEN 'poll' THEN RETURN EXISTS(SELECT 1 FROM public.meeting_polls p WHERE p.id=a.resource_id AND p.status<>'DRAFT');
 WHEN 'invitation' THEN RETURN EXISTS(SELECT 1 FROM public.workspace_invitations i JOIN public.users x ON lower(x.email)=lower(i.email) WHERE i.id=a.resource_id AND x.id=u AND i.status='PENDING' AND i.expires_at>clock_timestamp());
 WHEN 'knowledge' THEN
 SELECT k.* INTO s FROM public.knowledge_documents d JOIN public.knowledge_scopes k ON k.id=d.scope_id WHERE d.id=a.resource_id AND d.deleted_at IS NULL;
 IF NOT FOUND THEN SELECT * INTO s FROM public.knowledge_scopes WHERE id=a.resource_id; END IF;
 IF s.id IS NULL THEN RETURN false; END IF;
 RETURN CASE s.visibility
 WHEN 'PRIVATE' THEN EXISTS(SELECT 1 FROM public.workspace_members m WHERE m.id=s.owner_membership_id AND m.removed_at IS NULL) AND
 (s.owner_membership_id=member OR EXISTS(SELECT 1 FROM public.knowledge_access_grants g WHERE g.scope_id=s.id AND g.membership_id=member))
 WHEN 'ORGANIZATION' THEN true
 WHEN 'MEETING' THEN EXISTS(SELECT 1 FROM public.meeting_participants p WHERE p.meeting_id=s.meeting_id AND p.workspace_member_id=member)
 ELSE false END;
 WHEN 'publication' THEN RETURN false; -- replaced with publication-aware check in its forward migration
 ELSE RETURN true;
 END CASE;
END $$;
CREATE FUNCTION vaartiva_can_read_activity(a uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT COALESCE((SELECT public.vaartiva_activity_visible(x,public.vaartiva_registered_user_id()) FROM public.collaboration_activities x WHERE x.id=a),false)
$$;
REVOKE ALL ON FUNCTION vaartiva_activity_visible(public.collaboration_activities,uuid),vaartiva_can_read_activity(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_can_read_activity(uuid) TO vaartiva_app;
ALTER TABLE collaboration_activities ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_notifications ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON collaboration_activities,user_notifications TO vaartiva_app;
GRANT UPDATE(read_at) ON user_notifications TO vaartiva_app;
CREATE POLICY activity_read ON collaboration_activities FOR SELECT TO vaartiva_app USING(public.vaartiva_can_read_activity(id));
CREATE POLICY notification_read ON user_notifications FOR SELECT TO vaartiva_app USING(recipient_user_id=public.vaartiva_registered_user_id() AND public.vaartiva_can_read_activity(activity_id));
CREATE POLICY notification_update ON user_notifications FOR UPDATE TO vaartiva_app USING(recipient_user_id=public.vaartiva_registered_user_id() AND public.vaartiva_can_read_activity(activity_id)) WITH CHECK(recipient_user_id=public.vaartiva_registered_user_id() AND public.vaartiva_can_read_activity(activity_id));
-- COALESCE in the API and this trigger preserve the first read across devices.
CREATE FUNCTION vaartiva_notification_read_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN NEW.read_at:=COALESCE(OLD.read_at,clock_timestamp()); RETURN NEW; END $$;
REVOKE ALL ON FUNCTION vaartiva_notification_read_guard() FROM PUBLIC;
CREATE TRIGGER notification_read_guard BEFORE UPDATE ON user_notifications FOR EACH ROW EXECUTE FUNCTION vaartiva_notification_read_guard();

CREATE FUNCTION vaartiva_emit_activity(w uuid,m uuid,o uuid,actor uuid,kind text,resource text,r uuid,recipient uuid,k text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 INSERT INTO public.collaboration_activities(workspace_id,meeting_id,occurrence_id,actor_user_id,event_type,resource_type,resource_id,recipient_membership_id,event_key)
 VALUES(w,m,o,actor,kind,resource,r,recipient,k) ON CONFLICT(event_key) DO NOTHING
$$;
REVOKE ALL ON FUNCTION vaartiva_emit_activity(uuid,uuid,uuid,uuid,text,text,uuid,uuid,text) FROM PUBLIC;
-- Each invocation advances at most 100 memberships for one event. Row locking,
-- recipient uniqueness and one transaction provide retry/crash-safe fan-out.
CREATE FUNCTION vaartiva_deliver_activity() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE a public.collaboration_activities; recipient record; scanned integer:=0;
BEGIN
 SELECT * INTO a FROM public.collaboration_activities WHERE delivered_at IS NULL ORDER BY created_at,id FOR UPDATE SKIP LOCKED LIMIT 1;
 IF NOT FOUND THEN RETURN 0; END IF;
 IF a.resource_type='invitation' THEN
 INSERT INTO public.user_notifications(activity_id,recipient_user_id,created_at)
 SELECT a.id,u.id,a.created_at FROM public.workspace_invitations i JOIN public.users u ON lower(u.email)=lower(i.email) WHERE i.id=a.resource_id AND u.id IS DISTINCT FROM a.actor_user_id AND public.vaartiva_activity_visible(a,u.id) ON CONFLICT DO NOTHING;
 UPDATE public.collaboration_activities SET delivered_at=clock_timestamp() WHERE id=a.id; RETURN 1;
 END IF;
 FOR recipient IN SELECT id,user_id FROM public.workspace_members WHERE workspace_id=a.workspace_id
 AND (a.delivery_after IS NULL OR id>a.delivery_after) ORDER BY id LIMIT 100 LOOP
 scanned:=scanned+1;
 IF recipient.user_id IS DISTINCT FROM a.actor_user_id AND public.vaartiva_activity_visible(a,recipient.user_id) THEN
 INSERT INTO public.user_notifications(activity_id,recipient_user_id,created_at) VALUES(a.id,recipient.user_id,a.created_at) ON CONFLICT DO NOTHING;
 END IF;
 a.delivery_after:=recipient.id;
 END LOOP;
 UPDATE public.collaboration_activities SET delivery_after=a.delivery_after,delivered_at=CASE WHEN scanned<100 THEN clock_timestamp() ELSE NULL END WHERE id=a.id;
 RETURN scanned+1;
END $$;
REVOKE ALL ON FUNCTION vaartiva_deliver_activity() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_deliver_activity() TO vaartiva_privacy;

CREATE FUNCTION vaartiva_collaboration_activity_trigger() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE n jsonb:=to_jsonb(NEW); previous jsonb; w uuid; m uuid; o uuid; r uuid; recipient uuid; kind text; resource text; key text; actor uuid:=public.vaartiva_registered_user_id();
BEGIN
 IF TG_OP='UPDATE' THEN previous:=to_jsonb(OLD); END IF;
 w:=(n->>'workspace_id')::uuid; m:=(n->>'meeting_id')::uuid; o:=(n->>'occurrence_id')::uuid; r:=(n->>'id')::uuid;
 key:=TG_TABLE_NAME||':'||COALESCE(r::text,n->>'comment_id')||':'||COALESCE(n->>'revision',n->>'updated_at',n->>'membership_id','1');
 CASE TG_TABLE_NAME
 WHEN 'workspace_tasks' THEN
 resource:='task';
 IF TG_OP='INSERT' OR n->'assignee_membership_id' IS DISTINCT FROM previous->'assignee_membership_id' THEN
 kind:='task.assigned'; recipient:=(n->>'assignee_membership_id')::uuid; IF recipient IS NULL THEN RETURN NEW; END IF;
 ELSIF n->'status' IS DISTINCT FROM previous->'status' THEN kind:='task.status_changed'; recipient:=(n->>'creator_membership_id')::uuid; IF EXISTS(SELECT 1 FROM public.workspace_members wm WHERE wm.id=recipient AND wm.user_id=actor) THEN recipient:=(n->>'assignee_membership_id')::uuid; END IF;
 ELSE RETURN NEW; END IF;
 WHEN 'file_comments' THEN
 IF TG_OP<>'INSERT' THEN RETURN NEW; END IF;
 resource:='comment'; kind:='file.commented';
 SELECT f.workspace_id,f.meeting_id,f.occurrence_id,f.uploader_membership_id INTO w,m,o,recipient FROM public.workspace_files f WHERE f.id=(n->>'file_id')::uuid;
 WHEN 'comment_mentions' THEN
 resource:='mention'; kind:='user.mentioned'; r:=(n->>'comment_id')::uuid; recipient:=(n->>'membership_id')::uuid;
 SELECT f.workspace_id,f.meeting_id,f.occurrence_id INTO w,m,o FROM public.file_comments c JOIN public.workspace_files f ON f.id=c.file_id WHERE c.id=r;
 WHEN 'workspace_files' THEN
 IF n->>'status'<>'READY' OR (TG_OP='UPDATE' AND previous->>'status'='READY') THEN RETURN NEW; END IF;
 resource:='file'; kind:='file.shared';
 WHEN 'meeting_polls' THEN
 IF n->>'status' NOT IN ('OPEN','CLOSED') OR (TG_OP='UPDATE' AND n->'status'=previous->'status') THEN RETURN NEW; END IF;
 resource:='poll'; kind:=CASE WHEN n->>'status'='OPEN' THEN 'poll.opened' ELSE 'poll.closed' END;
 WHEN 'meeting_decisions' THEN resource:='decision'; kind:='decision.changed';
 WHEN 'agenda_items' THEN
 IF TG_OP='UPDATE' AND (n->'title',n->'description',n->'status',n->'estimated_minutes') IS NOT DISTINCT FROM (previous->'title',previous->'description',previous->'status',previous->'estimated_minutes') THEN RETURN NEW; END IF;
 resource:='agenda'; kind:='agenda.changed';
 SELECT a.workspace_id,a.meeting_id,a.occurrence_id INTO w,m,o FROM public.meeting_agendas a WHERE a.id=(n->>'agenda_id')::uuid;
 WHEN 'workspace_members' THEN
 IF TG_OP='UPDATE' AND n->'role'=previous->'role' AND n->'removed_at'=previous->'removed_at' THEN RETURN NEW; END IF;
 resource:='membership'; kind:='workspace.membership_changed';
 WHEN 'meeting_participants' THEN
 recipient:=(n->>'workspace_member_id')::uuid; IF recipient IS NULL THEN RETURN NEW; END IF;
 resource:='meeting'; kind:='meeting.invited'; r:=m; key:=key||':'||recipient::text;
 WHEN 'workspace_invitations' THEN
 IF n->>'status'<>'PENDING' THEN RETURN NEW; END IF;
 SELECT wm.id INTO recipient FROM public.workspace_members wm JOIN public.users u ON u.id=wm.user_id WHERE wm.workspace_id=w AND lower(u.email)=lower(n->>'email') AND wm.removed_at IS NULL;
 resource:='invitation'; kind:='workspace.invited';
 WHEN 'knowledge_access_grants' THEN
 r:=(n->>'scope_id')::uuid; recipient:=(n->>'membership_id')::uuid; resource:='knowledge'; kind:='knowledge.shared';
 SELECT s.workspace_id,s.meeting_id INTO w,m FROM public.knowledge_scopes s WHERE s.id=r;
 key:='knowledge-grant:'||r::text||':'||recipient::text||':'||(n->>'created_at');
 ELSE RETURN NEW;
 END CASE;
 PERFORM public.vaartiva_emit_activity(w,m,o,actor,kind,resource,r,recipient,key);
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION vaartiva_collaboration_activity_trigger() FROM PUBLIC;
CREATE TRIGGER activity_task AFTER INSERT OR UPDATE ON workspace_tasks FOR EACH ROW EXECUTE FUNCTION vaartiva_collaboration_activity_trigger();
CREATE TRIGGER activity_comment AFTER INSERT ON file_comments FOR EACH ROW EXECUTE FUNCTION vaartiva_collaboration_activity_trigger();
CREATE TRIGGER activity_mention AFTER INSERT ON comment_mentions FOR EACH ROW EXECUTE FUNCTION vaartiva_collaboration_activity_trigger();
CREATE TRIGGER activity_file AFTER INSERT OR UPDATE ON workspace_files FOR EACH ROW EXECUTE FUNCTION vaartiva_collaboration_activity_trigger();
CREATE TRIGGER activity_poll AFTER INSERT OR UPDATE ON meeting_polls FOR EACH ROW EXECUTE FUNCTION vaartiva_collaboration_activity_trigger();
CREATE TRIGGER activity_decision AFTER INSERT OR UPDATE ON meeting_decisions FOR EACH ROW EXECUTE FUNCTION vaartiva_collaboration_activity_trigger();
CREATE TRIGGER activity_agenda AFTER INSERT OR UPDATE ON agenda_items FOR EACH ROW EXECUTE FUNCTION vaartiva_collaboration_activity_trigger();
CREATE TRIGGER activity_member AFTER INSERT OR UPDATE ON workspace_members FOR EACH ROW EXECUTE FUNCTION vaartiva_collaboration_activity_trigger();
CREATE TRIGGER activity_meeting_invitation AFTER INSERT ON meeting_participants FOR EACH ROW EXECUTE FUNCTION vaartiva_collaboration_activity_trigger();
CREATE TRIGGER activity_workspace_invitation AFTER INSERT OR UPDATE ON workspace_invitations FOR EACH ROW EXECUTE FUNCTION vaartiva_collaboration_activity_trigger();
CREATE TRIGGER activity_knowledge_shared AFTER INSERT OR UPDATE ON knowledge_access_grants FOR EACH ROW EXECUTE FUNCTION vaartiva_collaboration_activity_trigger();
CREATE FUNCTION vaartiva_notification_account_cleanup() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN IF NEW.lifecycle_state<>'ACTIVE' THEN DELETE FROM public.user_notifications WHERE recipient_user_id=NEW.id; END IF; RETURN NEW; END $$;
REVOKE ALL ON FUNCTION vaartiva_notification_account_cleanup() FROM PUBLIC;
CREATE TRIGGER notification_account_cleanup AFTER UPDATE OF lifecycle_state ON users FOR EACH ROW EXECUTE FUNCTION vaartiva_notification_account_cleanup();
COMMIT;

BEGIN;
CREATE TABLE workspace_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL,
  meeting_id uuid, occurrence_id uuid, creator_membership_id uuid NOT NULL,
  assignee_membership_id uuid, decision_id uuid, agenda_item_id uuid,
  request_id uuid NOT NULL, request_digest varchar(64) NOT NULL,
  title varchar(200) NOT NULL CHECK(length(btrim(title)) BETWEEN 1 AND 200),
  description varchar(2000), status varchar(16) NOT NULL DEFAULT 'TODO'
    CHECK(status IN ('TODO','IN_PROGRESS','DONE','CANCELED')),
  priority varchar(8) NOT NULL DEFAULT 'MEDIUM' CHECK(priority IN ('LOW','MEDIUM','HIGH','URGENT')),
  position integer NOT NULL DEFAULT 0 CHECK(position >= 0), revision integer NOT NULL DEFAULT 1 CHECK(revision > 0),
  due_at timestamptz(6), completed_at timestamptz(6), archived_at timestamptz(6),
  created_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT workspace_tasks_scope_ck CHECK(occurrence_id IS NULL OR meeting_id IS NOT NULL),
  CONSTRAINT workspace_tasks_completion_ck CHECK((status='DONE')=(completed_at IS NOT NULL)),
  CONSTRAINT workspace_tasks_workspace_fk FOREIGN KEY(workspace_id) REFERENCES workspaces(id) ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT workspace_tasks_meeting_fk FOREIGN KEY(workspace_id,meeting_id) REFERENCES meetings(workspace_id,id) ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT workspace_tasks_occurrence_fk FOREIGN KEY(workspace_id,meeting_id,occurrence_id) REFERENCES meeting_occurrences(workspace_id,meeting_id,id) ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT workspace_tasks_creator_fk FOREIGN KEY(workspace_id,creator_membership_id) REFERENCES workspace_members(workspace_id,id) ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT workspace_tasks_assignee_fk FOREIGN KEY(workspace_id,assignee_membership_id) REFERENCES workspace_members(workspace_id,id) ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT workspace_tasks_decision_fk FOREIGN KEY(decision_id) REFERENCES meeting_decisions(id) ON DELETE SET NULL ON UPDATE NO ACTION,
  CONSTRAINT workspace_tasks_agenda_fk FOREIGN KEY(agenda_item_id) REFERENCES agenda_items(id) ON DELETE SET NULL ON UPDATE NO ACTION,
  CONSTRAINT workspace_tasks_request_uq UNIQUE(workspace_id,request_id)
);
CREATE INDEX workspace_tasks_board_idx ON workspace_tasks(workspace_id,meeting_id,occurrence_id,status,position,id);
CREATE INDEX workspace_tasks_assignee_idx ON workspace_tasks(workspace_id,assignee_membership_id,due_at);

-- Durable tasks survive meeting completion. An organization role alone never opens meeting tasks.
CREATE FUNCTION vaartiva_can_read_task_scope(w uuid,m uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT public.vaartiva_active_membership(w) IS NOT NULL
 AND EXISTS(SELECT 1 FROM public.workspaces WHERE id=w AND closed_at IS NULL)
 AND (m IS NULL OR public.vaartiva_meeting_role(m) IN ('HOST','CO_HOST','PARTICIPANT'))
$$;
CREATE FUNCTION vaartiva_can_manage_task_scope(w uuid,m uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT public.vaartiva_can_read_task_scope(w,m) AND
 CASE WHEN m IS NULL THEN public.vaartiva_active_membership(w) IN ('OWNER','ADMIN')
 ELSE public.vaartiva_meeting_role(m) IN ('HOST','CO_HOST') END
$$;
REVOKE ALL ON FUNCTION vaartiva_can_read_task_scope(uuid,uuid),vaartiva_can_manage_task_scope(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_can_read_task_scope(uuid,uuid),vaartiva_can_manage_task_scope(uuid,uuid) TO vaartiva_app;
ALTER TABLE workspace_tasks ENABLE ROW LEVEL SECURITY;
GRANT SELECT,INSERT,UPDATE ON workspace_tasks TO vaartiva_app;
CREATE POLICY workspace_tasks_read ON workspace_tasks FOR SELECT TO vaartiva_app
 USING(public.vaartiva_can_read_task_scope(workspace_id,meeting_id));
CREATE POLICY workspace_tasks_create ON workspace_tasks FOR INSERT TO vaartiva_app
 WITH CHECK(public.vaartiva_can_read_task_scope(workspace_id,meeting_id)
 AND EXISTS(SELECT 1 FROM public.workspace_members wm WHERE wm.id=creator_membership_id AND wm.user_id=public.vaartiva_registered_user_id() AND wm.removed_at IS NULL)
 AND status='TODO' AND revision=1 AND archived_at IS NULL);
CREATE POLICY workspace_tasks_change ON workspace_tasks FOR UPDATE TO vaartiva_app
 USING(public.vaartiva_can_read_task_scope(workspace_id,meeting_id))
 WITH CHECK(public.vaartiva_can_read_task_scope(workspace_id,meeting_id));
CREATE FUNCTION vaartiva_task_integrity() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE manager boolean; actor uuid;
BEGIN
 SELECT wm.id INTO actor FROM public.workspace_members wm WHERE wm.workspace_id=NEW.workspace_id
 AND wm.user_id=public.vaartiva_registered_user_id() AND wm.removed_at IS NULL;
 manager := public.vaartiva_can_manage_task_scope(NEW.workspace_id,NEW.meeting_id);
 IF TG_OP='INSERT' AND NOT manager AND (NEW.assignee_membership_id IS NOT NULL OR NEW.priority<>'MEDIUM') THEN
  RAISE EXCEPTION 'Task management required' USING ERRCODE='42501';
 END IF;
 IF NEW.assignee_membership_id IS NOT NULL AND (TG_OP='INSERT' OR NEW.assignee_membership_id IS DISTINCT FROM OLD.assignee_membership_id) THEN
  IF NOT manager OR NOT EXISTS(SELECT 1 FROM public.workspace_members wm WHERE wm.id=NEW.assignee_membership_id AND wm.workspace_id=NEW.workspace_id AND wm.removed_at IS NULL
   AND (NEW.meeting_id IS NULL OR EXISTS(SELECT 1 FROM public.meeting_participants p WHERE p.meeting_id=NEW.meeting_id AND p.workspace_member_id=wm.id))) THEN
   RAISE EXCEPTION 'Ineligible task assignee' USING ERRCODE='42501';
  END IF;
 END IF;
 IF NEW.decision_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.meeting_decisions d WHERE d.id=NEW.decision_id AND d.workspace_id=NEW.workspace_id AND d.meeting_id=NEW.meeting_id AND d.occurrence_id IS NOT DISTINCT FROM NEW.occurrence_id) THEN
  RAISE EXCEPTION 'Task decision scope mismatch' USING ERRCODE='23514';
 END IF;
 IF NEW.agenda_item_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.agenda_items i JOIN public.meeting_agendas a ON a.id=i.agenda_id WHERE i.id=NEW.agenda_item_id AND a.workspace_id=NEW.workspace_id AND a.meeting_id=NEW.meeting_id AND a.occurrence_id IS NOT DISTINCT FROM NEW.occurrence_id) THEN
  RAISE EXCEPTION 'Task agenda scope mismatch' USING ERRCODE='23514';
 END IF;
 IF TG_OP='UPDATE' THEN
  IF (NEW.workspace_id,NEW.meeting_id,NEW.occurrence_id,NEW.creator_membership_id,NEW.request_id,NEW.request_digest,NEW.created_at) IS DISTINCT FROM
   (OLD.workspace_id,OLD.meeting_id,OLD.occurrence_id,OLD.creator_membership_id,OLD.request_id,OLD.request_digest,OLD.created_at) THEN
   RAISE EXCEPTION 'Task scope is immutable' USING ERRCODE='23514';
  END IF;
  -- ON DELETE SET NULL must also invalidate clients, including archived records.
  IF NEW.revision=OLD.revision AND
   ((OLD.agenda_item_id IS NOT NULL AND NEW.agenda_item_id IS NULL AND NOT EXISTS(SELECT 1 FROM public.agenda_items WHERE id=OLD.agenda_item_id)) OR
    (OLD.decision_id IS NOT NULL AND NEW.decision_id IS NULL AND NOT EXISTS(SELECT 1 FROM public.meeting_decisions WHERE id=OLD.decision_id))) THEN
   NEW.revision:=OLD.revision+1;
   RETURN NEW;
  END IF;
  IF OLD.archived_at IS NOT NULL OR NEW.revision<>OLD.revision+1 THEN
   RAISE EXCEPTION 'Task revision conflict' USING ERRCODE='23514';
  END IF;
  IF NOT manager THEN
   IF (NEW.assignee_membership_id,NEW.priority,NEW.position,NEW.archived_at) IS DISTINCT FROM (OLD.assignee_membership_id,OLD.priority,OLD.position,OLD.archived_at)
   OR ((NEW.title,NEW.description,NEW.due_at,NEW.decision_id,NEW.agenda_item_id) IS DISTINCT FROM (OLD.title,OLD.description,OLD.due_at,OLD.decision_id,OLD.agenda_item_id) AND actor IS DISTINCT FROM OLD.creator_membership_id)
   OR (NEW.status<>OLD.status AND (actor IS DISTINCT FROM OLD.assignee_membership_id OR OLD.status IN ('DONE','CANCELED'))) THEN
    RAISE EXCEPTION 'Task operation denied' USING ERRCODE='42501';
   END IF;
  END IF;
  IF NEW.status<>OLD.status AND NOT ((OLD.status='TODO' AND NEW.status IN ('IN_PROGRESS','DONE','CANCELED')) OR (OLD.status='IN_PROGRESS' AND NEW.status IN ('TODO','DONE','CANCELED')) OR (OLD.status IN ('DONE','CANCELED') AND NEW.status='TODO')) THEN
   RAISE EXCEPTION 'Invalid task transition' USING ERRCODE='23514';
  END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER workspace_tasks_integrity BEFORE INSERT OR UPDATE ON workspace_tasks FOR EACH ROW EXECUTE FUNCTION vaartiva_task_integrity();
CREATE TRIGGER workspace_tasks_updated BEFORE UPDATE ON workspace_tasks FOR EACH ROW EXECUTE FUNCTION set_updated_at();
COMMIT;

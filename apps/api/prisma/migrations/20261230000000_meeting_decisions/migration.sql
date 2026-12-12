BEGIN;
CREATE TABLE meeting_decisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL, meeting_id uuid NOT NULL, occurrence_id uuid,
  creator_membership_id uuid NOT NULL, owner_membership_id uuid, finalized_by_id uuid, agenda_item_id uuid,
  request_id uuid NOT NULL, request_digest varchar(64) NOT NULL,
  title varchar(200) NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 200),
  description varchar(2000), rationale varchar(2000),
  status varchar(12) NOT NULL DEFAULT 'PROPOSED' CHECK (status IN ('PROPOSED','ACCEPTED','REJECTED','DEFERRED','SUPERSEDED')),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  decided_at timestamptz(6), archived_at timestamptz(6),
  created_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT meeting_decisions_finalized_ck CHECK ((decided_at IS NULL) = (finalized_by_id IS NULL)),
  CONSTRAINT meeting_decisions_meeting_fk FOREIGN KEY(workspace_id,meeting_id) REFERENCES meetings(workspace_id,id) ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT meeting_decisions_occurrence_fk FOREIGN KEY(workspace_id,meeting_id,occurrence_id) REFERENCES meeting_occurrences(workspace_id,meeting_id,id) ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT meeting_decisions_creator_fk FOREIGN KEY(workspace_id,creator_membership_id) REFERENCES workspace_members(workspace_id,id) ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT meeting_decisions_owner_fk FOREIGN KEY(workspace_id,owner_membership_id) REFERENCES workspace_members(workspace_id,id) ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT meeting_decisions_finalizer_fk FOREIGN KEY(workspace_id,finalized_by_id) REFERENCES workspace_members(workspace_id,id) ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT meeting_decisions_agenda_fk FOREIGN KEY(agenda_item_id) REFERENCES agenda_items(id) ON DELETE SET NULL ON UPDATE NO ACTION,
  CONSTRAINT meeting_decisions_request_uq UNIQUE(meeting_id,request_id)
);
CREATE INDEX meeting_decisions_list_idx ON meeting_decisions(workspace_id,meeting_id,occurrence_id,created_at DESC,id DESC);
CREATE FUNCTION vaartiva_decision_integrity() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  IF NEW.agenda_item_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.agenda_items i
    JOIN public.meeting_agendas a ON a.id=i.agenda_id WHERE i.id=NEW.agenda_item_id
    AND a.workspace_id=NEW.workspace_id AND a.meeting_id=NEW.meeting_id
    AND a.occurrence_id IS NOT DISTINCT FROM NEW.occurrence_id) THEN
    RAISE EXCEPTION 'Decision agenda scope mismatch' USING ERRCODE='23514';
  END IF;
  IF NEW.owner_membership_id IS NOT NULL AND (TG_OP='INSERT' OR NEW.owner_membership_id IS DISTINCT FROM OLD.owner_membership_id)
    AND NOT EXISTS (SELECT 1 FROM public.workspace_members wm JOIN public.meeting_participants p
      ON p.workspace_member_id=wm.id AND p.meeting_id=NEW.meeting_id
      WHERE wm.id=NEW.owner_membership_id AND wm.workspace_id=NEW.workspace_id AND wm.removed_at IS NULL) THEN
    RAISE EXCEPTION 'Decision owner ineligible' USING ERRCODE='23514';
  END IF;
  IF TG_OP='UPDATE' AND (NEW.workspace_id,NEW.meeting_id,NEW.occurrence_id,NEW.creator_membership_id,NEW.request_id,NEW.request_digest,NEW.created_at)
    IS DISTINCT FROM (OLD.workspace_id,OLD.meeting_id,OLD.occurrence_id,OLD.creator_membership_id,OLD.request_id,OLD.request_digest,OLD.created_at) THEN
    RAISE EXCEPTION 'Decision ownership is immutable' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER meeting_decisions_integrity BEFORE INSERT OR UPDATE ON meeting_decisions FOR EACH ROW EXECUTE FUNCTION vaartiva_decision_integrity();
CREATE TRIGGER meeting_decisions_updated BEFORE UPDATE ON meeting_decisions FOR EACH ROW EXECUTE FUNCTION set_updated_at();
ALTER TABLE meeting_decisions ENABLE ROW LEVEL SECURITY;
GRANT SELECT,INSERT,UPDATE ON meeting_decisions TO vaartiva_app;
CREATE POLICY meeting_decisions_read ON meeting_decisions FOR SELECT TO vaartiva_app USING (
  public.vaartiva_can_read_agenda_scope(meeting_id,occurrence_id));
CREATE POLICY meeting_decisions_create ON meeting_decisions FOR INSERT TO vaartiva_app WITH CHECK (
  public.vaartiva_meeting_role(meeting_id) IN ('HOST','CO_HOST','PARTICIPANT')
  AND EXISTS (SELECT 1 FROM public.meetings m WHERE m.id=meeting_id AND m.status IN ('SCHEDULED','IN_PROGRESS'))
  AND EXISTS (SELECT 1 FROM public.workspace_members wm WHERE wm.id=creator_membership_id AND wm.workspace_id=meeting_decisions.workspace_id
    AND wm.user_id=public.vaartiva_registered_user_id() AND wm.removed_at IS NULL)
  AND status='PROPOSED' AND revision=1 AND finalized_by_id IS NULL AND archived_at IS NULL);
CREATE POLICY meeting_decisions_change ON meeting_decisions FOR UPDATE TO vaartiva_app
  USING (public.vaartiva_can_manage_agenda(meeting_id)) WITH CHECK (public.vaartiva_can_manage_agenda(meeting_id));
COMMIT;

BEGIN;
CREATE FUNCTION vaartiva_document_generation_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  IF (NEW.workspace_id,NEW.meeting_id,NEW.occurrence_id,NEW.document_type) IS DISTINCT FROM
     (OLD.workspace_id,OLD.meeting_id,OLD.occurrence_id,OLD.document_type) THEN
    RAISE EXCEPTION 'Document scope is immutable' USING ERRCODE='23514';
  END IF;
  IF NEW.generation <> OLD.generation AND (NEW.generation <> OLD.generation+1 OR
      NOT COALESCE(public.vaartiva_can_manage_agenda(OLD.meeting_id),false)) THEN
    RAISE EXCEPTION 'Document generation requires current manager authority' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER collaborative_documents_generation_guard BEFORE UPDATE ON collaborative_documents
  FOR EACH ROW EXECUTE FUNCTION vaartiva_document_generation_guard();

CREATE FUNCTION vaartiva_decision_lifecycle_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  -- Referential unlinking is a material change too; it must invalidate an old editor revision.
  IF NEW.revision=OLD.revision AND OLD.agenda_item_id IS NOT NULL AND NEW.agenda_item_id IS NULL
    AND NOT EXISTS (SELECT 1 FROM public.agenda_items WHERE id=OLD.agenda_item_id) THEN
    NEW.revision := OLD.revision+1;
    RETURN NEW;
  END IF;
  IF NEW.revision <> OLD.revision+1 THEN
    RAISE EXCEPTION 'Decision revision must advance once' USING ERRCODE='23514';
  END IF;
  IF OLD.archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'Archived decisions are immutable' USING ERRCODE='23514';
  END IF;
  IF OLD.status IN ('ACCEPTED','REJECTED','SUPERSEDED') AND
    (NEW.title,NEW.description,NEW.rationale,NEW.owner_membership_id,NEW.finalized_by_id,NEW.decided_at)
    IS DISTINCT FROM (OLD.title,OLD.description,OLD.rationale,OLD.owner_membership_id,OLD.finalized_by_id,OLD.decided_at) THEN
    RAISE EXCEPTION 'Final decisions are immutable' USING ERRCODE='23514';
  END IF;
  IF NEW.status <> OLD.status AND NOT (
    (OLD.status='PROPOSED' AND NEW.status IN ('ACCEPTED','REJECTED','DEFERRED')) OR
    (OLD.status='DEFERRED' AND NEW.status IN ('PROPOSED','ACCEPTED','REJECTED')) OR
    (OLD.status IN ('ACCEPTED','REJECTED') AND NEW.status='SUPERSEDED')) THEN
    RAISE EXCEPTION 'Invalid decision transition' USING ERRCODE='23514';
  END IF;
  IF OLD.status NOT IN ('ACCEPTED','REJECTED','SUPERSEDED') AND NEW.status IN ('ACCEPTED','REJECTED') AND
    (NEW.decided_at IS NULL OR NOT EXISTS (SELECT 1 FROM public.workspace_members wm
      WHERE wm.id=NEW.finalized_by_id AND wm.workspace_id=NEW.workspace_id AND wm.removed_at IS NULL
        AND wm.user_id=public.vaartiva_registered_user_id())) THEN
    RAISE EXCEPTION 'Decision finalizer must be the current principal' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER meeting_decisions_lifecycle BEFORE UPDATE ON meeting_decisions
  FOR EACH ROW EXECUTE FUNCTION vaartiva_decision_lifecycle_guard();
COMMIT;

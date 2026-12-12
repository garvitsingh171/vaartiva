CREATE TYPE agenda_item_status AS ENUM ('PENDING', 'IN_PROGRESS', 'COMPLETED', 'SKIPPED');

CREATE TABLE meeting_agendas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  meeting_id uuid NOT NULL,
  occurrence_id uuid,
  revision integer NOT NULL DEFAULT 1,
  created_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT meeting_agendas_revision_ck CHECK (revision > 0),
  CONSTRAINT meeting_agendas_scope_uq UNIQUE (workspace_id, meeting_id, id),
  CONSTRAINT meeting_agendas_meeting_fk FOREIGN KEY (workspace_id, meeting_id)
    REFERENCES meetings(workspace_id, id) ON DELETE RESTRICT,
  CONSTRAINT meeting_agendas_occurrence_fk FOREIGN KEY (workspace_id, meeting_id, occurrence_id)
    REFERENCES meeting_occurrences(workspace_id, meeting_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX meeting_agendas_instant_uq ON meeting_agendas(meeting_id)
  WHERE occurrence_id IS NULL;
CREATE UNIQUE INDEX meeting_agendas_occurrence_uq ON meeting_agendas(occurrence_id)
  WHERE occurrence_id IS NOT NULL;
CREATE INDEX meeting_agendas_scope_idx ON meeting_agendas(workspace_id, meeting_id, occurrence_id);

CREATE TABLE agenda_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  meeting_id uuid NOT NULL,
  agenda_id uuid NOT NULL,
  creator_membership_id uuid NOT NULL,
  title varchar(200) NOT NULL,
  description varchar(2000),
  position integer NOT NULL,
  estimated_minutes integer,
  status agenda_item_status NOT NULL DEFAULT 'PENDING',
  completed_at timestamptz(6),
  created_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT agenda_items_title_ck CHECK (length(btrim(title)) BETWEEN 1 AND 200),
  CONSTRAINT agenda_items_position_ck CHECK (position >= 0),
  CONSTRAINT agenda_items_duration_ck CHECK (estimated_minutes IS NULL OR estimated_minutes BETWEEN 1 AND 1440),
  CONSTRAINT agenda_items_completion_ck CHECK ((status = 'COMPLETED') = (completed_at IS NOT NULL)),
  CONSTRAINT agenda_items_position_uq UNIQUE (agenda_id, position),
  CONSTRAINT agenda_items_agenda_fk FOREIGN KEY (workspace_id, meeting_id, agenda_id)
    REFERENCES meeting_agendas(workspace_id, meeting_id, id) ON DELETE RESTRICT,
  CONSTRAINT agenda_items_creator_fk FOREIGN KEY (workspace_id, creator_membership_id)
    REFERENCES workspace_members(workspace_id, id) ON DELETE RESTRICT
);
CREATE INDEX agenda_items_list_idx ON agenda_items(workspace_id, meeting_id, agenda_id, position);

CREATE TABLE collaborative_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  meeting_id uuid NOT NULL,
  occurrence_id uuid,
  document_type varchar(32) NOT NULL DEFAULT 'MEETING_NOTES',
  created_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT collaborative_documents_type_ck CHECK (document_type = 'MEETING_NOTES'),
  CONSTRAINT collaborative_documents_scope_uq UNIQUE (workspace_id, meeting_id, id),
  CONSTRAINT collaborative_documents_meeting_fk FOREIGN KEY (workspace_id, meeting_id)
    REFERENCES meetings(workspace_id, id) ON DELETE RESTRICT,
  CONSTRAINT collaborative_documents_occurrence_fk FOREIGN KEY (workspace_id, meeting_id, occurrence_id)
    REFERENCES meeting_occurrences(workspace_id, meeting_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX collaborative_documents_instant_uq ON collaborative_documents(meeting_id, document_type)
  WHERE occurrence_id IS NULL;
CREATE UNIQUE INDEX collaborative_documents_occurrence_uq ON collaborative_documents(occurrence_id, document_type)
  WHERE occurrence_id IS NOT NULL;

CREATE TABLE collaborative_document_states (
  document_id uuid PRIMARY KEY,
  state_vector bytea,
  snapshot bytea,
  format_version integer NOT NULL DEFAULT 1,
  revision bigint NOT NULL DEFAULT 0,
  updated_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT collaborative_document_states_revision_ck CHECK (revision >= 0),
  CONSTRAINT collaborative_document_states_version_ck CHECK (format_version = 1),
  CONSTRAINT collaborative_document_state_document_fk FOREIGN KEY (document_id)
    REFERENCES collaborative_documents(id) ON DELETE RESTRICT
);

CREATE TRIGGER meeting_agendas_set_updated_at BEFORE UPDATE ON meeting_agendas
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER agenda_items_set_updated_at BEFORE UPDATE ON agenda_items
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER collaborative_documents_set_updated_at BEFORE UPDATE ON collaborative_documents
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER collaborative_document_states_set_updated_at BEFORE UPDATE ON collaborative_document_states
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE FUNCTION vaartiva_can_read_agenda(p_meeting uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.vaartiva_can_read_meeting(p_meeting)
$$;
CREATE FUNCTION vaartiva_can_manage_agenda(p_meeting uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.vaartiva_meeting_role(p_meeting) IN ('HOST','CO_HOST')
    AND EXISTS (SELECT 1 FROM public.meetings m WHERE m.id=p_meeting
      AND m.status IN ('SCHEDULED','IN_PROGRESS'))
$$;
REVOKE ALL ON FUNCTION vaartiva_can_read_agenda(uuid), vaartiva_can_manage_agenda(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_can_read_agenda(uuid), vaartiva_can_manage_agenda(uuid) TO vaartiva_app;

ALTER TABLE meeting_agendas ENABLE ROW LEVEL SECURITY;
ALTER TABLE agenda_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE collaborative_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE collaborative_document_states ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE ON meeting_agendas TO vaartiva_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON agenda_items TO vaartiva_app;
GRANT SELECT, INSERT, UPDATE ON collaborative_documents TO vaartiva_app;
GRANT SELECT, INSERT, UPDATE ON collaborative_document_states TO vaartiva_app;

CREATE POLICY meeting_agendas_read ON meeting_agendas FOR SELECT TO vaartiva_app
  USING (public.vaartiva_can_read_agenda(meeting_id));
CREATE POLICY meeting_agendas_create ON meeting_agendas FOR INSERT TO vaartiva_app
  WITH CHECK (public.vaartiva_can_read_agenda(meeting_id) AND revision = 1);
CREATE POLICY meeting_agendas_change ON meeting_agendas FOR UPDATE TO vaartiva_app
  USING (public.vaartiva_can_manage_agenda(meeting_id))
  WITH CHECK (public.vaartiva_can_manage_agenda(meeting_id));
CREATE POLICY agenda_items_read ON agenda_items FOR SELECT TO vaartiva_app
  USING (public.vaartiva_can_read_agenda(meeting_id));
CREATE POLICY agenda_items_create ON agenda_items FOR INSERT TO vaartiva_app
  WITH CHECK (public.vaartiva_can_manage_agenda(meeting_id)
    AND EXISTS (SELECT 1 FROM public.workspace_members wm
      WHERE wm.id=agenda_items.creator_membership_id AND wm.workspace_id=agenda_items.workspace_id
        AND wm.user_id=public.vaartiva_registered_user_id() AND wm.removed_at IS NULL));
CREATE POLICY agenda_items_change ON agenda_items FOR UPDATE TO vaartiva_app
  USING (public.vaartiva_can_manage_agenda(meeting_id))
  WITH CHECK (public.vaartiva_can_manage_agenda(meeting_id));
CREATE POLICY agenda_items_remove ON agenda_items FOR DELETE TO vaartiva_app
  USING (public.vaartiva_can_manage_agenda(meeting_id));
CREATE POLICY collaborative_documents_read ON collaborative_documents FOR SELECT TO vaartiva_app
  USING (public.vaartiva_can_read_agenda(meeting_id));
CREATE POLICY collaborative_documents_create ON collaborative_documents FOR INSERT TO vaartiva_app
  WITH CHECK (public.vaartiva_can_read_agenda(meeting_id));
CREATE POLICY collaborative_documents_change ON collaborative_documents FOR UPDATE TO vaartiva_app
  USING (public.vaartiva_can_manage_agenda(meeting_id))
  WITH CHECK (public.vaartiva_can_manage_agenda(meeting_id));
CREATE POLICY collaborative_document_states_access ON collaborative_document_states FOR ALL TO vaartiva_app
  USING (EXISTS (SELECT 1 FROM public.collaborative_documents d
    WHERE d.id=document_id AND public.vaartiva_can_manage_agenda(d.meeting_id)))
  WITH CHECK (EXISTS (SELECT 1 FROM public.collaborative_documents d
    WHERE d.id=document_id AND public.vaartiva_can_manage_agenda(d.meeting_id)));

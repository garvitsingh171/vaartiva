BEGIN;

CREATE FUNCTION vaartiva_live_meeting_admission(p_meeting uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.admission_requests ar
    JOIN public.meetings m ON m.id = ar.meeting_id
    WHERE ar.meeting_id = p_meeting
      AND ar.user_id = public.vaartiva_registered_user_id()
      AND ar.status = 'ADMITTED' AND ar.expires_at > CURRENT_TIMESTAMP
      AND m.status IN ('SCHEDULED', 'IN_PROGRESS')
  ) OR EXISTS (
    SELECT 1 FROM public.guest_identities g
    JOIN public.meetings m ON m.id = g.meeting_id
    WHERE g.id = public.vaartiva_guest_id() AND g.meeting_id = p_meeting
      AND g.status = 'ADMITTED' AND g.expires_at > CURRENT_TIMESTAMP
      AND m.status IN ('SCHEDULED', 'IN_PROGRESS')
  )
$$;

CREATE FUNCTION vaartiva_live_agenda_admission(p_meeting uuid, p_occurrence uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.admission_requests ar
    JOIN public.meetings m ON m.id = ar.meeting_id
    WHERE ar.meeting_id = p_meeting
      AND ar.user_id = public.vaartiva_registered_user_id()
      AND ar.occurrence_id IS NOT DISTINCT FROM p_occurrence
      AND ar.status = 'ADMITTED' AND ar.expires_at > CURRENT_TIMESTAMP
      AND m.status IN ('SCHEDULED', 'IN_PROGRESS')
      AND (p_occurrence IS NULL OR public.vaartiva_occurrence_admission_valid(p_occurrence))
  ) OR EXISTS (
    SELECT 1 FROM public.guest_identities g
    JOIN public.meetings m ON m.id = g.meeting_id
    WHERE g.id = public.vaartiva_guest_id() AND g.meeting_id = p_meeting
      AND g.occurrence_id IS NOT DISTINCT FROM p_occurrence
      AND g.status = 'ADMITTED' AND g.expires_at > CURRENT_TIMESTAMP
      AND m.status IN ('SCHEDULED', 'IN_PROGRESS')
      AND (p_occurrence IS NULL OR public.vaartiva_occurrence_admission_valid(p_occurrence))
  )
$$;

CREATE FUNCTION vaartiva_can_read_agenda_scope(p_meeting uuid, p_occurrence uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.vaartiva_can_read_meeting(p_meeting)
    OR public.vaartiva_live_agenda_admission(p_meeting, p_occurrence)
$$;

REVOKE ALL ON FUNCTION vaartiva_live_meeting_admission(uuid),
  vaartiva_live_agenda_admission(uuid, uuid), vaartiva_can_read_agenda_scope(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_live_meeting_admission(uuid),
  vaartiva_live_agenda_admission(uuid, uuid), vaartiva_can_read_agenda_scope(uuid, uuid) TO vaartiva_app;

DROP POLICY meetings_read ON meetings;
CREATE POLICY meetings_read ON meetings FOR SELECT TO vaartiva_app USING (
  public.vaartiva_can_read_meeting(id) OR public.vaartiva_token_meeting(id)
  OR public.vaartiva_live_meeting_admission(id)
  OR public.vaartiva_join_invitation_matches(id)
  OR (current_setting('vaartiva.purpose',true) = 'meeting_create'
    AND id = public.vaartiva_meeting_scope() AND workspace_id = public.vaartiva_workspace_scope()
    AND status = 'SCHEDULED' AND version = 1 AND started_at IS NULL AND ended_at IS NULL
    AND public.vaartiva_can_create_meeting(workspace_id,created_by_membership_id))
);

DROP POLICY meeting_occurrences_read ON meeting_occurrences;
CREATE POLICY meeting_occurrences_read ON meeting_occurrences FOR SELECT TO vaartiva_app USING (
  public.vaartiva_can_read_meeting(meeting_id)
  OR public.vaartiva_live_agenda_admission(meeting_id, id)
  OR (current_setting('vaartiva.purpose',true)='meeting_create'
    AND workspace_id=public.vaartiva_workspace_scope()
    AND meeting_id=public.vaartiva_meeting_scope())
);

DROP POLICY meeting_agendas_read ON meeting_agendas;
CREATE POLICY meeting_agendas_read ON meeting_agendas FOR SELECT TO vaartiva_app
  USING (public.vaartiva_can_read_agenda_scope(meeting_id, occurrence_id));

DROP POLICY agenda_items_read ON agenda_items;
CREATE POLICY agenda_items_read ON agenda_items FOR SELECT TO vaartiva_app
  USING (EXISTS (SELECT 1 FROM public.meeting_agendas a
    WHERE a.id = agenda_items.agenda_id
      AND public.vaartiva_can_read_agenda_scope(a.meeting_id, a.occurrence_id)));

DROP POLICY collaborative_documents_read ON collaborative_documents;
CREATE POLICY collaborative_documents_read ON collaborative_documents FOR SELECT TO vaartiva_app
  USING (public.vaartiva_can_read_agenda_scope(meeting_id, occurrence_id));
DROP POLICY collaborative_documents_create ON collaborative_documents;
CREATE POLICY collaborative_documents_create ON collaborative_documents FOR INSERT TO vaartiva_app
  WITH CHECK (public.vaartiva_can_read_agenda_scope(meeting_id, occurrence_id));

DROP POLICY collaborative_document_states_read ON collaborative_document_states;
CREATE POLICY collaborative_document_states_read ON collaborative_document_states FOR SELECT TO vaartiva_app
  USING (EXISTS (SELECT 1 FROM public.collaborative_documents d
    WHERE d.id = document_id
      AND public.vaartiva_can_read_agenda_scope(d.meeting_id, d.occurrence_id)));

COMMIT;

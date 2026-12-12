CREATE FUNCTION vaartiva_can_edit_collaborative_document(p_meeting uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.vaartiva_meeting_role(p_meeting) IN ('HOST','CO_HOST','PARTICIPANT')
    AND EXISTS (SELECT 1 FROM public.meetings m WHERE m.id=p_meeting
      AND m.status IN ('IN_PROGRESS','ENDED'))
$$;
REVOKE ALL ON FUNCTION vaartiva_can_edit_collaborative_document(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_can_edit_collaborative_document(uuid) TO vaartiva_app;

DROP POLICY collaborative_documents_change ON collaborative_documents;
CREATE POLICY collaborative_documents_change ON collaborative_documents FOR UPDATE TO vaartiva_app
  USING (public.vaartiva_can_edit_collaborative_document(meeting_id))
  WITH CHECK (public.vaartiva_can_edit_collaborative_document(meeting_id));

DROP POLICY collaborative_document_states_access ON collaborative_document_states;
CREATE POLICY collaborative_document_states_read ON collaborative_document_states FOR SELECT TO vaartiva_app
  USING (EXISTS (SELECT 1 FROM public.collaborative_documents d
    WHERE d.id=document_id AND public.vaartiva_can_read_agenda(d.meeting_id)));
CREATE POLICY collaborative_document_states_create ON collaborative_document_states FOR INSERT TO vaartiva_app
  WITH CHECK (EXISTS (SELECT 1 FROM public.collaborative_documents d
    WHERE d.id=document_id AND public.vaartiva_can_edit_collaborative_document(d.meeting_id)));
CREATE POLICY collaborative_document_states_change ON collaborative_document_states FOR UPDATE TO vaartiva_app
  USING (EXISTS (SELECT 1 FROM public.collaborative_documents d
    WHERE d.id=document_id AND public.vaartiva_can_edit_collaborative_document(d.meeting_id)))
  WITH CHECK (EXISTS (SELECT 1 FROM public.collaborative_documents d
    WHERE d.id=document_id AND public.vaartiva_can_edit_collaborative_document(d.meeting_id)));

BEGIN;
-- Completion explicitly flushes accepted state before ending the scope. Retired edit grants
-- no longer authorize delayed writes into completed meetings or occurrences.
CREATE OR REPLACE FUNCTION vaartiva_can_edit_collaborative_document(p_meeting uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
  SELECT public.vaartiva_meeting_role(p_meeting) IN ('HOST','CO_HOST','PARTICIPANT')
    AND EXISTS (SELECT 1 FROM public.meetings m WHERE m.id=p_meeting AND m.status='IN_PROGRESS')
$$;
COMMIT;

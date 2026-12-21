BEGIN;
CREATE FUNCTION vaartiva_export_private_questions(p_export uuid,p_lease uuid) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE u uuid;n integer;result jsonb;
BEGIN
 SELECT r.user_id INTO u FROM public.data_export_requests r JOIN public.users usr ON usr.id=r.user_id
 WHERE r.id=p_export AND r.status='PROCESSING' AND r.lease_token=p_lease AND r.lease_until>clock_timestamp() AND usr.lifecycle_state='ACTIVE';
 IF u IS NULL THEN RAISE EXCEPTION 'Export lease unavailable' USING ERRCODE='55000';END IF;
 SELECT count(*) INTO n FROM public.private_assistant_messages m JOIN public.private_assistant_conversations c ON c.id=m.conversation_id WHERE c.owner_id=u AND c.deleted_at IS NULL;
 IF n>10000 THEN RAISE EXCEPTION 'Export bound exceeded' USING ERRCODE='54000';END IF;
 SELECT COALESCE(jsonb_agg(jsonb_build_object('id',m.id,'conversationId',c.id,'workspaceId',c.workspace_id,'meetingId',c.meeting_id,'question',m.question,'createdAt',m.created_at) ORDER BY m.created_at,m.id),'[]'::jsonb) INTO result
 FROM public.private_assistant_messages m JOIN public.private_assistant_conversations c ON c.id=m.conversation_id WHERE c.owner_id=u AND c.deleted_at IS NULL;
 -- Generated answers require live source authorization and are never exported by
 -- this maintenance credential. No source body or evidence coordinates escape.
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION vaartiva_export_private_questions(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_export_private_questions(uuid,uuid) TO vaartiva_privacy;
COMMIT;

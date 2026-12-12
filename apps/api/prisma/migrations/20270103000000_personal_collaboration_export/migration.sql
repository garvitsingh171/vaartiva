BEGIN;
-- Personal export covers a requesting account's own collaboration attribution. Shared notes,
-- historical bytes, decision text and other principals remain subject to shared-content review.
CREATE FUNCTION vaartiva_export_collaboration_activity(p_export uuid,p_lease uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v_user uuid; v_decisions jsonb; v_versions jsonb;
BEGIN
  SELECT r.user_id INTO v_user FROM public.data_export_requests r JOIN public.users u ON u.id=r.user_id
    WHERE r.id=p_export AND r.status='PROCESSING' AND r.lease_token=p_lease
      AND r.lease_until>CURRENT_TIMESTAMP AND u.lifecycle_state='ACTIVE';
  IF v_user IS NULL THEN RAISE EXCEPTION 'export lease unavailable' USING ERRCODE='55000'; END IF;
  IF (SELECT count(*) FROM public.document_versions v WHERE v.creator_id=v_user)>10000 OR
    (SELECT count(*) FROM public.meeting_decisions d WHERE EXISTS (SELECT 1 FROM public.workspace_members m
      WHERE m.user_id=v_user AND m.id IN (d.creator_membership_id,d.owner_membership_id,d.finalized_by_id)))>10000 THEN
    RAISE EXCEPTION 'export data exceeds current size limit' USING ERRCODE='54000';
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',v.id,'documentId',v.document_id,'number',v.number,
    'generation',v.generation,'reason',v.reason,'createdAt',v.created_at) ORDER BY v.created_at,v.id),'[]'::jsonb)
    INTO v_versions FROM public.document_versions v WHERE v.creator_id=v_user;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',d.id,'meetingId',d.meeting_id,'occurrenceId',d.occurrence_id,
    'createdByMe',EXISTS(SELECT 1 FROM public.workspace_members m WHERE m.id=d.creator_membership_id AND m.user_id=v_user),
    'ownedByMe',EXISTS(SELECT 1 FROM public.workspace_members m WHERE m.id=d.owner_membership_id AND m.user_id=v_user),
    'finalizedByMe',EXISTS(SELECT 1 FROM public.workspace_members m WHERE m.id=d.finalized_by_id AND m.user_id=v_user),
    'createdAt',d.created_at,'decidedAt',d.decided_at) ORDER BY d.created_at,d.id),'[]'::jsonb)
    INTO v_decisions FROM public.meeting_decisions d WHERE EXISTS(SELECT 1 FROM public.workspace_members m
      WHERE m.user_id=v_user AND m.id IN (d.creator_membership_id,d.owner_membership_id,d.finalized_by_id));
  RETURN jsonb_build_object('noteCheckpoints',v_versions,'decisionAttribution',v_decisions);
END $$;
REVOKE ALL ON FUNCTION vaartiva_export_collaboration_activity(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_export_collaboration_activity(uuid,uuid) TO vaartiva_privacy;
COMMIT;

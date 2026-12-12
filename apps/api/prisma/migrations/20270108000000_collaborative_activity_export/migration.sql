BEGIN;
-- Personal export covers a requesting account's own collaboration attribution. Shared notes,
-- historical bytes, decision text and other principals remain subject to shared-content review.
CREATE OR REPLACE FUNCTION vaartiva_export_collaboration_activity(p_export uuid,p_lease uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v_user uuid; v_decisions jsonb; v_versions jsonb; v_tasks jsonb; v_polls jsonb; v_votes jsonb; v_files jsonb; v_comments jsonb; v_mentions jsonb;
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
  IF (SELECT count(*) FROM public.workspace_tasks t WHERE EXISTS(SELECT 1 FROM public.workspace_members m WHERE m.user_id=v_user AND m.id IN (t.creator_membership_id,t.assignee_membership_id)))>10000 THEN RAISE EXCEPTION 'export data exceeds current size limit' USING ERRCODE='54000'; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',t.id,'workspaceId',t.workspace_id,'meetingId',t.meeting_id,'occurrenceId',t.occurrence_id,'createdAt',t.created_at,'createdByMe',EXISTS(SELECT 1 FROM public.workspace_members m WHERE m.id=t.creator_membership_id AND m.user_id=v_user),'assignedToMe',EXISTS(SELECT 1 FROM public.workspace_members m WHERE m.id=t.assignee_membership_id AND m.user_id=v_user)) ORDER BY t.created_at,t.id),'[]'::jsonb) INTO v_tasks FROM public.workspace_tasks t WHERE EXISTS(SELECT 1 FROM public.workspace_members m WHERE m.user_id=v_user AND m.id IN (t.creator_membership_id,t.assignee_membership_id));
  IF (SELECT count(*) FROM public.meeting_polls p WHERE EXISTS(SELECT 1 FROM public.workspace_members m WHERE m.user_id=v_user AND m.id=p.creator_membership_id))>10000 THEN RAISE EXCEPTION 'export data exceeds current size limit' USING ERRCODE='54000'; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',p.id,'meetingId',p.meeting_id,'occurrenceId',p.occurrence_id,'createdAt',p.created_at) ORDER BY p.created_at,p.id),'[]'::jsonb) INTO v_polls FROM public.meeting_polls p WHERE EXISTS(SELECT 1 FROM public.workspace_members m WHERE m.user_id=v_user AND m.id=p.creator_membership_id);
  IF (SELECT count(*) FROM public.poll_ballots b WHERE EXISTS(SELECT 1 FROM public.workspace_members m WHERE m.user_id=v_user AND m.id=b.voter_membership_id))>10000 THEN RAISE EXCEPTION 'export data exceeds current size limit' USING ERRCODE='54000'; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('pollId',b.poll_id,'submittedAt',b.submitted_at) ORDER BY b.submitted_at,b.id),'[]'::jsonb) INTO v_votes FROM public.poll_ballots b WHERE EXISTS(SELECT 1 FROM public.workspace_members m WHERE m.user_id=v_user AND m.id=b.voter_membership_id);
  IF (SELECT count(*) FROM public.workspace_files f WHERE EXISTS(SELECT 1 FROM public.workspace_members m WHERE m.user_id=v_user AND m.id=f.uploader_membership_id))>10000 THEN RAISE EXCEPTION 'export data exceeds current size limit' USING ERRCODE='54000'; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',f.id,'workspaceId',f.workspace_id,'meetingId',f.meeting_id,'createdAt',f.created_at) ORDER BY f.created_at,f.id),'[]'::jsonb) INTO v_files FROM public.workspace_files f WHERE EXISTS(SELECT 1 FROM public.workspace_members m WHERE m.user_id=v_user AND m.id=f.uploader_membership_id);
  IF (SELECT count(*) FROM public.file_comments c WHERE EXISTS(SELECT 1 FROM public.workspace_members m WHERE m.user_id=v_user AND m.id=c.author_membership_id))>10000 THEN RAISE EXCEPTION 'export data exceeds current size limit' USING ERRCODE='54000'; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',c.id,'fileId',c.file_id,'createdAt',c.created_at) ORDER BY c.created_at,c.id),'[]'::jsonb) INTO v_comments FROM public.file_comments c WHERE EXISTS(SELECT 1 FROM public.workspace_members m WHERE m.user_id=v_user AND m.id=c.author_membership_id);
  IF (SELECT count(*) FROM public.comment_mentions x WHERE EXISTS(SELECT 1 FROM public.workspace_members m WHERE m.user_id=v_user AND m.id=x.membership_id))>10000 THEN RAISE EXCEPTION 'export data exceeds current size limit' USING ERRCODE='54000'; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('commentId',x.comment_id,'createdAt',x.created_at,'seenAt',x.seen_at) ORDER BY x.created_at,x.comment_id),'[]'::jsonb) INTO v_mentions FROM public.comment_mentions x WHERE EXISTS(SELECT 1 FROM public.workspace_members m WHERE m.user_id=v_user AND m.id=x.membership_id);
  RETURN jsonb_build_object('noteCheckpoints',v_versions,'decisionAttribution',v_decisions,'taskAttribution',v_tasks,'createdPolls',v_polls,'pollParticipation',v_votes,'fileUploads',v_files,'authoredFileComments',v_comments,'receivedFileMentions',v_mentions);
END $$;
REVOKE ALL ON FUNCTION vaartiva_export_collaboration_activity(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_export_collaboration_activity(uuid,uuid) TO vaartiva_privacy;
COMMIT;

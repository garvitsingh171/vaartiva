BEGIN;

-- Only personal-workspace meeting metadata has stable account-level authority.
-- Organization history is represented by the user's own membership fields;
-- names and shared meeting data are omitted when permission can change.
CREATE OR REPLACE FUNCTION vaartiva_export_snapshot(p_id uuid, p_lease uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_user uuid; v_result jsonb;
BEGIN
  SELECT r.user_id INTO v_user FROM data_export_requests r JOIN users u ON u.id = r.user_id
    WHERE r.id = p_id AND r.status = 'PROCESSING' AND r.lease_token = p_lease
      AND r.lease_until > CURRENT_TIMESTAMP AND u.lifecycle_state = 'ACTIVE';
  IF v_user IS NULL THEN RAISE EXCEPTION 'export lease unavailable' USING ERRCODE = '55000'; END IF;
  IF (SELECT count(*) FROM workspace_members WHERE user_id = v_user) > 10000
    OR (SELECT count(*) FROM meeting_participants p JOIN workspace_members m
      ON m.id = p.workspace_member_id JOIN workspaces w ON w.id = m.workspace_id
      WHERE m.user_id = v_user AND w.type = 'PERSONAL'::workspace_type) > 10000 THEN
    RAISE EXCEPTION 'export data exceeds current size limit' USING ERRCODE = '54000';
  END IF;
  SELECT jsonb_build_object(
    'account', jsonb_build_object('id',u.id,'email',u.email,'displayName',u.display_name,
      'emailVerified',u.email_verified,'createdAt',u.created_at),
    'preferences',jsonb_build_object('theme',u.theme,'timezone',u.timezone),
    'providers',(SELECT coalesce(jsonb_agg(jsonb_build_object('provider',a.provider_id,
      'connectedAt',a.created_at) ORDER BY a.created_at),'[]'::jsonb)
      FROM auth_accounts a WHERE a.user_id = v_user),
    'memberships',(SELECT coalesce(jsonb_agg(jsonb_build_object('workspaceId',m.workspace_id,
      'workspaceName',CASE WHEN w.type = 'PERSONAL'::workspace_type AND w.closed_at IS NULL
        THEN w.name ELSE NULL END,
      'workspaceType',w.type,'role',m.role,'joinedAt',m.created_at,
      'removedAt',m.removed_at) ORDER BY m.created_at),'[]'::jsonb)
      FROM workspace_members m JOIN workspaces w ON w.id = m.workspace_id
      WHERE m.user_id = v_user),
    'meetings',(SELECT coalesce(jsonb_agg(jsonb_build_object('meetingId',mt.id,
      'workspaceId',mt.workspace_id,'title',mt.title,'status',mt.status,
      'joinedAt',p.created_at,'role',p.role) ORDER BY p.created_at),'[]'::jsonb)
      FROM meeting_participants p JOIN workspace_members m ON m.id = p.workspace_member_id
      JOIN meetings mt ON mt.id = p.meeting_id AND mt.workspace_id = m.workspace_id
      JOIN workspaces w ON w.id = m.workspace_id
      WHERE m.user_id = v_user AND m.removed_at IS NULL
        AND w.type = 'PERSONAL'::workspace_type AND w.closed_at IS NULL),
    'invitations',(SELECT coalesce(jsonb_agg(jsonb_build_object('workspaceId',i.workspace_id,
      'role',i.role,'status',i.status,'createdAt',i.created_at,
      'acceptedAt',i.accepted_at) ORDER BY i.created_at),'[]'::jsonb)
      FROM workspace_invitations i WHERE i.accepted_by_user_id = v_user),
    'privacyRequests',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.id,
      'status',r.status,'requestedAt',r.requested_at,'completedAt',r.completed_at,
      'expiresAt',r.expires_at) ORDER BY r.requested_at),'[]'::jsonb)
      FROM data_export_requests r WHERE r.user_id = v_user),
    'securityActivity',(SELECT coalesce(jsonb_agg(jsonb_build_object('eventType',s.event_type,
      'occurredAt',s.occurred_at,'outcome',s.outcome) ORDER BY s.occurred_at),'[]'::jsonb)
      FROM security_events s WHERE s.actor_user_id = v_user
        AND s.event_type IN ('auth.registration.succeeded','auth.login.succeeded',
          'auth.password.reset.completed','auth.session.revoked','account.profile.updated',
          'account.preferences.updated','account.avatar.updated','account.avatar.removed',
          'privacy.export.requested','privacy.export.completed','privacy.export.failed',
          'privacy.export.downloaded')),
    'avatarObjectKey',u.avatar_object_key
  ) INTO v_result FROM users u WHERE u.id = v_user;
  RETURN v_result;
END;
$$;

COMMIT;

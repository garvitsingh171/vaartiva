BEGIN;

-- Closing a personal workspace must also invalidate previously issued guest
-- tokens and sessions. No cookie or historical guest row grants access after
-- the workspace closure commits.
CREATE OR REPLACE FUNCTION vaartiva_guest_id() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE WHEN current_setting('vaartiva.principal_kind', true) = 'guest'
    AND coalesce(current_setting('vaartiva.user_id', true), '') = ''
    AND coalesce(current_setting('vaartiva.token_hash', true), '') = ''
    AND public.vaartiva_uuid_setting('vaartiva.session_id') IS NOT NULL
    AND public.vaartiva_uuid_setting('vaartiva.guest_id') IS NOT NULL
  THEN (SELECT s.guest_id FROM public.guest_sessions s
    JOIN public.guest_identities g ON g.id = s.guest_id
    JOIN public.workspaces w ON w.id = g.workspace_id
    WHERE s.id = public.vaartiva_uuid_setting('vaartiva.session_id')
      AND s.guest_id = public.vaartiva_uuid_setting('vaartiva.guest_id')
      AND s.revoked_at IS NULL AND s.expires_at > CURRENT_TIMESTAMP
      AND w.closed_at IS NULL LIMIT 1)
  ELSE NULL::uuid END
$$;

CREATE OR REPLACE FUNCTION vaartiva_token_digest() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE WHEN coalesce(current_setting('vaartiva.token_hash', true), '') ~ '^[a-f0-9]{64}$'
    AND ((current_setting('vaartiva.principal_kind', true) = 'token'
      AND coalesce(current_setting('vaartiva.user_id', true), '') = ''
      AND coalesce(current_setting('vaartiva.guest_id', true), '') = ''
      AND (current_setting('vaartiva.purpose', true) = 'workspace_inspect'
        OR (current_setting('vaartiva.purpose', true) IN ('guest_inspect','guest_redeem')
          AND EXISTS (SELECT 1 FROM public.guest_invitations gi
            JOIN public.workspaces w ON w.id = gi.workspace_id
            WHERE gi.token_hash = current_setting('vaartiva.token_hash', true)
              AND w.closed_at IS NULL))
        OR (current_setting('vaartiva.purpose', true) = 'guest_verify'
          AND EXISTS (SELECT 1 FROM public.guest_sessions gs
            JOIN public.guest_identities g ON g.id = gs.guest_id
            JOIN public.workspaces w ON w.id = g.workspace_id
            WHERE gs.token_hash = current_setting('vaartiva.token_hash', true)
              AND w.closed_at IS NULL))))
      OR (public.vaartiva_registered_user_id() IS NOT NULL
        AND current_setting('vaartiva.purpose', true) = 'invitation_accept'))
  THEN current_setting('vaartiva.token_hash', true) ELSE NULL::text END
$$;

CREATE OR REPLACE FUNCTION vaartiva_can_manage_meeting(p_meeting uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.meetings mt
    JOIN public.workspaces w ON w.id = mt.workspace_id AND w.closed_at IS NULL
    JOIN public.workspace_members wm ON wm.workspace_id = mt.workspace_id
      AND wm.user_id = public.vaartiva_registered_user_id() AND wm.removed_at IS NULL
    WHERE mt.id = p_meeting AND (
      mt.created_by_membership_id = wm.id OR EXISTS (
        SELECT 1 FROM public.meeting_participants mp
        WHERE mp.meeting_id = mt.id AND mp.workspace_id = mt.workspace_id
          AND mp.workspace_member_id = wm.id AND mp.role IN ('HOST','CO_HOST')
      ))
  )
$$;

COMMIT;

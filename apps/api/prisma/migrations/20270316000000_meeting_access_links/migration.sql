BEGIN;
CREATE TABLE meeting_access_links (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 workspace_id uuid NOT NULL, meeting_id uuid NOT NULL, issuer_id uuid NOT NULL,
 recipient varchar(254), digest varchar(64) NOT NULL UNIQUE,
 delivery text NOT NULL DEFAULT 'PENDING',
 created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL,
 revoked_at timestamptz,
 CONSTRAINT meeting_access_links_meeting_fk FOREIGN KEY(workspace_id,meeting_id) REFERENCES meetings(workspace_id,id) ON DELETE RESTRICT,
 CONSTRAINT meeting_access_links_issuer_fk FOREIGN KEY(workspace_id,issuer_id) REFERENCES workspace_members(workspace_id,id) ON DELETE RESTRICT,
 CHECK (delivery IN ('PENDING','ACCEPTED','FAILED')),
 CHECK (digest ~ '^[a-f0-9]{64}$' AND (recipient IS NULL OR recipient=lower(trim(recipient)))),
 CHECK (expires_at>created_at AND expires_at<=created_at+interval '24 hours')
);
CREATE INDEX meeting_access_links_list ON meeting_access_links(meeting_id,created_at DESC);
ALTER TABLE meeting_access_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON meeting_access_links FROM PUBLIC,vaartiva_app,vaartiva_auth,vaartiva_privacy;
GRANT SELECT,INSERT,UPDATE(delivery,revoked_at) ON meeting_access_links TO vaartiva_app;
CREATE POLICY meeting_access_links_hosts ON meeting_access_links FOR SELECT TO vaartiva_app
 USING(meeting_id=vaartiva_meeting_scope() AND vaartiva_can_manage_meeting(meeting_id));
CREATE POLICY meeting_access_links_create ON meeting_access_links FOR INSERT TO vaartiva_app
 WITH CHECK(meeting_id=vaartiva_meeting_scope() AND vaartiva_can_manage_meeting(meeting_id)
 AND EXISTS (SELECT FROM workspace_members wm WHERE wm.id=issuer_id AND wm.workspace_id=meeting_access_links.workspace_id AND wm.user_id=vaartiva_registered_user_id() AND wm.removed_at IS NULL) AND revoked_at IS NULL AND delivery='PENDING');
CREATE POLICY meeting_access_links_change ON meeting_access_links FOR UPDATE TO vaartiva_app
 USING(meeting_id=vaartiva_meeting_scope() AND vaartiva_can_manage_meeting(meeting_id) AND revoked_at IS NULL)
 WITH CHECK(meeting_id=vaartiva_meeting_scope() AND vaartiva_can_manage_meeting(meeting_id));

-- Additional links can only resolve to the existing passcode and admission flow.
CREATE OR REPLACE FUNCTION vaartiva_join_invitation_anchor(p_digest text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH links AS (
  SELECT i.meeting_id,i.issuer_id FROM public.meeting_access_links i JOIN public.users u
    ON u.id=public.vaartiva_registered_user_id() AND u.email_verified AND u.lifecycle_state='ACTIVE'
    AND (i.recipient IS NULL OR lower(trim(u.email))=i.recipient)
    WHERE i.digest=p_digest AND i.revoked_at IS NULL AND i.expires_at>statement_timestamp()
  UNION ALL
  SELECT g.meeting_id,g.issued_by_membership_id FROM public.guest_invitations g WHERE g.token_hash=p_digest
    AND g.redeemed_at IS NULL AND g.revoked_at IS NULL AND g.expires_at>statement_timestamp()
 )
 SELECT m.id FROM public.meetings m JOIN public.workspaces w ON w.id=m.workspace_id
 WHERE public.vaartiva_registered_user_id() IS NOT NULL AND p_digest ~ '^[a-f0-9]{64}$'
 AND w.closed_at IS NULL AND m.status IN ('SCHEDULED','IN_PROGRESS') AND
 (m.invitation_token_digest=p_digest OR EXISTS (
  SELECT FROM links l JOIN public.workspace_members wm ON wm.id=l.issuer_id AND wm.workspace_id=m.workspace_id
  AND wm.removed_at IS NULL WHERE l.meeting_id=m.id AND (m.created_by_membership_id=wm.id OR EXISTS (
   SELECT FROM public.meeting_participants p WHERE p.meeting_id=m.id AND p.workspace_member_id=wm.id AND p.role IN ('HOST','CO_HOST')
  ))
 )) LIMIT 1
$$;
CREATE OR REPLACE FUNCTION vaartiva_join_invitation_matches(p_meeting uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT coalesce(current_setting('vaartiva.purpose',true)='meeting_join'
 AND p_meeting=public.vaartiva_meeting_scope()
 AND p_meeting=public.vaartiva_join_invitation_anchor(current_setting('vaartiva.token_hash',true)),false)
$$;
-- Serialize registered and anonymous redemption against the same locks and issuer state.
CREATE FUNCTION vaartiva_lock_join_link(mid uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NOT public.vaartiva_join_invitation_matches(mid) THEN RETURN false; END IF;
 PERFORM 1 FROM public.workspaces WHERE id=(SELECT workspace_id FROM public.meetings WHERE id=mid) FOR UPDATE;
 PERFORM 1 FROM public.meetings WHERE id=mid FOR UPDATE;
 RETURN public.vaartiva_join_invitation_matches(mid);
END $$;
CREATE FUNCTION vaartiva_consume_guest_link(mid uuid,aid uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NOT public.vaartiva_join_invitation_matches(mid) OR NOT EXISTS(
  SELECT FROM public.admission_requests WHERE id=aid AND meeting_id=mid
  AND user_id=public.vaartiva_registered_user_id() AND status IN ('PENDING','ADMITTED') AND expires_at>clock_timestamp()
 ) THEN RETURN false; END IF;
 UPDATE public.guest_invitations SET redeemed_at=clock_timestamp() WHERE meeting_id=mid
 AND token_hash=current_setting('vaartiva.token_hash',true) AND redeemed_at IS NULL AND revoked_at IS NULL AND expires_at>clock_timestamp();
 RETURN FOUND;
END $$;
-- Return no attendee or invitation details to waiting participants.
CREATE FUNCTION vaartiva_waiting_room_state(mid uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT jsonb_build_object('title',m.title,'status',m.status,'moderatorActive', EXISTS (
   SELECT FROM public.meeting_media_sessions s JOIN public.meeting_connections c ON c.session_id=s.id
   JOIN public.meeting_participants p ON p.meeting_id=s.meeting_id AND c.identity='r_'||p.id::text
   JOIN public.workspace_members wm ON wm.id=p.workspace_member_id AND wm.removed_at IS NULL
   WHERE s.meeting_id=m.id AND s.ended_at IS NULL AND p.role IN ('HOST','CO_HOST')
    AND c.status='ACTIVE' AND c.lease_until>statement_timestamp()))
 FROM public.meetings m JOIN public.workspaces w ON w.id=m.workspace_id AND w.closed_at IS NULL
 WHERE m.id=mid AND mid=public.vaartiva_meeting_scope() AND (
 EXISTS (SELECT FROM public.admission_requests a WHERE a.meeting_id=mid AND a.user_id=public.vaartiva_registered_user_id()
  AND a.status IN ('PENDING','ADMITTED') AND a.expires_at>statement_timestamp())
 OR EXISTS(SELECT FROM public.guest_identities g WHERE g.meeting_id=mid AND g.id=public.vaartiva_guest_id()
  AND g.status IN ('PENDING','ADMITTED') AND g.expires_at>statement_timestamp()))
$$;
REVOKE ALL ON FUNCTION vaartiva_lock_join_link(uuid),vaartiva_consume_guest_link(uuid,uuid),vaartiva_waiting_room_state(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_lock_join_link(uuid),vaartiva_consume_guest_link(uuid,uuid),vaartiva_waiting_room_state(uuid) TO vaartiva_app;
COMMIT;

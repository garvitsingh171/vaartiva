BEGIN;

-- Several routines call each other. Install them with their triggers, policies
-- and EXECUTE revocations in one transaction before opening any runtime access.
SET LOCAL check_function_bodies = off;

CREATE FUNCTION public.enforce_personal_workspace_membership() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  workspace_kind workspace_type;
  registered boolean;
BEGIN
  -- A personal owner cannot leave, be reassigned, or move to another workspace.
  -- The existing deferred owner check alone would permit a same-transaction transfer.
  IF TG_OP = 'UPDATE'
    AND EXISTS (
      SELECT 1 FROM workspaces
      WHERE id = OLD.workspace_id AND type = 'PERSONAL'::workspace_type
    )
    AND (
      OLD.user_id IS DISTINCT FROM NEW.user_id
      OR OLD.workspace_id IS DISTINCT FROM NEW.workspace_id
      OR OLD.removed_at IS DISTINCT FROM NEW.removed_at
    ) THEN
    RAISE EXCEPTION 'personal workspace ownership is immutable'
      USING ERRCODE = '23514';
  END IF;

  SELECT type INTO workspace_kind FROM workspaces WHERE id = NEW.workspace_id;
  IF workspace_kind IS DISTINCT FROM 'PERSONAL'::workspace_type OR NEW.removed_at IS NOT NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.role <> 'OWNER'::workspace_role THEN
    RAISE EXCEPTION 'personal workspace membership requires OWNER role'
      USING ERRCODE = '23514';
  END IF;

  SELECT email_verified INTO registered FROM users WHERE id = NEW.user_id FOR UPDATE;
  IF registered IS DISTINCT FROM true
    OR NOT EXISTS (SELECT 1 FROM auth_accounts WHERE user_id = NEW.user_id) THEN
    RAISE EXCEPTION 'personal workspace requires a verified registered owner'
      USING ERRCODE = '23514';
  END IF;

  IF EXISTS (
    SELECT 1 FROM workspace_members
    WHERE workspace_id = NEW.workspace_id AND removed_at IS NULL AND id <> NEW.id
  ) THEN
    RAISE EXCEPTION 'personal workspace has only one active owner'
      USING ERRCODE = '23514';
  END IF;

  IF EXISTS (
    SELECT 1 FROM workspace_members member
    JOIN workspaces workspace ON workspace.id = member.workspace_id
    WHERE member.user_id = NEW.user_id
      AND member.removed_at IS NULL
      AND workspace.type = 'PERSONAL'::workspace_type
      AND member.workspace_id <> NEW.workspace_id
  ) THEN
    RAISE EXCEPTION 'user already owns a personal workspace'
      USING ERRCODE = '23505';
  END IF;

  RETURN NEW;
END;
$$;

CREATE FUNCTION public.guard_guest_identity_transition() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.workspace_id IS DISTINCT FROM NEW.workspace_id OR OLD.meeting_id IS DISTINCT FROM NEW.meeting_id
      OR OLD.invitation_id IS DISTINCT FROM NEW.invitation_id THEN
      RAISE EXCEPTION 'guest identity scope is immutable' USING ERRCODE = '23514';
    END IF;
    IF OLD.status IS DISTINCT FROM NEW.status AND NOT (
      (OLD.status = 'PENDING' AND NEW.status IN ('ADMITTED', 'DENIED', 'REVOKED'))
      OR (OLD.status = 'ADMITTED' AND NEW.status = 'REVOKED')
    ) THEN
      RAISE EXCEPTION 'invalid guest admission transition' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.guard_guest_invitation_transition() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (
    OLD.workspace_id IS DISTINCT FROM NEW.workspace_id OR OLD.meeting_id IS DISTINCT FROM NEW.meeting_id
    OR OLD.issued_by_membership_id IS DISTINCT FROM NEW.issued_by_membership_id
    OR OLD.token_hash IS DISTINCT FROM NEW.token_hash OR OLD.expires_at IS DISTINCT FROM NEW.expires_at
    OR OLD.created_at IS DISTINCT FROM NEW.created_at
  ) THEN
    RAISE EXCEPTION 'guest invitation scope and token are immutable' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' AND (
    (OLD.redeemed_at IS NOT NULL AND OLD.redeemed_at IS DISTINCT FROM NEW.redeemed_at)
    OR (OLD.revoked_at IS NOT NULL AND OLD.revoked_at IS DISTINCT FROM NEW.revoked_at)
  ) THEN
    RAISE EXCEPTION 'guest invitation terminal state is immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.guard_workspace_invitation() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  IF (SELECT type FROM workspaces WHERE id = NEW.workspace_id) <> 'ORGANIZATION'::workspace_type THEN
    RAISE EXCEPTION 'organization invitations require an organization workspace' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' AND (
    OLD.workspace_id IS DISTINCT FROM NEW.workspace_id OR OLD.email IS DISTINCT FROM NEW.email
    OR OLD.role IS DISTINCT FROM NEW.role OR OLD.invited_by_membership_id IS DISTINCT FROM NEW.invited_by_membership_id
    OR OLD.created_at IS DISTINCT FROM NEW.created_at
  ) THEN
    RAISE EXCEPTION 'invitation scope and grant are immutable' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status IS DISTINCT FROM NEW.status AND NOT (
    OLD.status = 'PENDING'::workspace_invitation_status
    AND NEW.status IN ('ACCEPTED'::workspace_invitation_status, 'REVOKED'::workspace_invitation_status, 'EXPIRED'::workspace_invitation_status)
  ) THEN
    RAISE EXCEPTION 'invalid organization invitation transition' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status <> 'PENDING'::workspace_invitation_status
    AND (OLD.token_hash IS DISTINCT FROM NEW.token_hash OR OLD.expires_at IS DISTINCT FROM NEW.expires_at) THEN
    RAISE EXCEPTION 'closed invitation token is immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.lock_workspace_membership_scope() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM 1 FROM workspaces WHERE id = NEW.workspace_id FOR UPDATE;
    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    PERFORM 1 FROM workspaces WHERE id = OLD.workspace_id FOR UPDATE;
    RETURN OLD;
  ELSIF OLD.workspace_id = NEW.workspace_id THEN
    PERFORM 1 FROM workspaces WHERE id = NEW.workspace_id FOR UPDATE;
  ELSIF OLD.workspace_id < NEW.workspace_id THEN
    PERFORM 1 FROM workspaces WHERE id = OLD.workspace_id FOR UPDATE;
    PERFORM 1 FROM workspaces WHERE id = NEW.workspace_id FOR UPDATE;
  ELSE
    PERFORM 1 FROM workspaces WHERE id = NEW.workspace_id FOR UPDATE;
    PERFORM 1 FROM workspaces WHERE id = OLD.workspace_id FOR UPDATE;
  END IF;

  RETURN NEW;
END;
$$;

CREATE FUNCTION public.prevent_access_audit_mutation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'access audit records are append-only' USING ERRCODE = '55000';
END;
$$;

CREATE FUNCTION public.prevent_account_reactivation() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public'
    AS $$
BEGIN
  IF OLD.lifecycle_state <> 'ACTIVE' AND NEW.lifecycle_state = 'ACTIVE' THEN
    RAISE EXCEPTION 'account reactivation requires a separately reviewed workflow' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.prevent_disabled_account_session() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public'
    AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM users WHERE id = NEW.user_id AND lifecycle_state = 'ACTIVE') THEN
    RAISE EXCEPTION 'account is not active' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.prevent_security_event_mutation() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public'
    AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('vaartiva.retention_purge',true) = 'approved' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'security events are append-only' USING ERRCODE = '55000';
END;
$$;

CREATE FUNCTION public.prevent_workspace_membership_delete() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'workspace membership records are retained; set removed_at to revoke access'
    USING ERRCODE = '55000';
END;
$$;

CREATE FUNCTION public.prevent_workspace_type_change() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF OLD.type IS DISTINCT FROM NEW.type THEN
    RAISE EXCEPTION 'workspace type cannot change'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.record_authentication_change() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE v_user_id uuid; v_type text;
BEGIN
  IF TG_TABLE_NAME = 'users' AND TG_OP = 'INSERT' THEN
    v_user_id := NEW.id;
    v_type := 'auth.registration.succeeded';
  ELSIF TG_TABLE_NAME = 'auth_sessions' AND TG_OP = 'INSERT' THEN
    v_user_id := NEW.user_id;
    v_type := 'auth.login.succeeded';
  ELSIF TG_TABLE_NAME = 'auth_sessions' AND TG_OP = 'DELETE' THEN
    v_user_id := OLD.user_id;
    v_type := 'auth.session.revoked';
  ELSIF TG_TABLE_NAME = 'auth_accounts' AND TG_OP = 'UPDATE'
    AND OLD.password IS DISTINCT FROM NEW.password
    AND OLD.password IS NOT NULL AND NEW.password IS NOT NULL THEN
    v_user_id := NEW.user_id;
    v_type := 'auth.password.reset.completed';
  ELSE
    RETURN COALESCE(NEW, OLD);
  END IF;
  INSERT INTO security_events (event_type,actor_type,actor_user_id,target_type,target_id,outcome,request_id)
    VALUES (v_type,'REGISTERED',v_user_id,'ACCOUNT',v_user_id,'SUCCESS',gen_random_uuid());
  RETURN COALESCE(NEW, OLD);
END;
$$;

CREATE FUNCTION public.require_active_meeting_membership() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  membership_removed_at timestamptz;
  membership_id uuid;
BEGIN
  IF TG_TABLE_NAME = 'meetings' THEN
    membership_id := NEW.created_by_membership_id;
  ELSE
    membership_id := NEW.workspace_member_id;
    IF membership_id IS NULL THEN RETURN NEW; END IF;
  END IF;
  SELECT removed_at INTO membership_removed_at FROM workspace_members
    WHERE workspace_id = NEW.workspace_id AND id = membership_id FOR UPDATE;
  IF FOUND AND membership_removed_at IS NOT NULL THEN
    RAISE EXCEPTION 'meeting creator and participants must be active workspace members' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.require_active_workspace_owner() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  affected_workspace_id uuid;
BEGIN
  IF TG_TABLE_NAME = 'workspaces' THEN
    IF TG_OP = 'DELETE' THEN
      affected_workspace_id := OLD.id;
    ELSE
      affected_workspace_id := NEW.id;
    END IF;
  ELSIF TG_OP = 'DELETE' THEN
    affected_workspace_id := OLD.workspace_id;
  ELSE
    affected_workspace_id := NEW.workspace_id;
  END IF;

  IF EXISTS (SELECT 1 FROM workspaces WHERE id = affected_workspace_id)
    AND NOT EXISTS (
      SELECT 1
      FROM workspace_members
      WHERE workspace_id = affected_workspace_id
        AND role = 'OWNER'::workspace_role
        AND removed_at IS NULL
    ) THEN
    RAISE EXCEPTION 'workspace % must have at least one active OWNER', affected_workspace_id
      USING ERRCODE = '23514';
  END IF;

  IF TG_TABLE_NAME = 'workspace_members' AND TG_OP = 'UPDATE' THEN
    IF OLD.workspace_id IS DISTINCT FROM NEW.workspace_id
      AND EXISTS (SELECT 1 FROM workspaces WHERE id = OLD.workspace_id)
      AND NOT EXISTS (
        SELECT 1
        FROM workspace_members
        WHERE workspace_id = OLD.workspace_id
          AND role = 'OWNER'::workspace_role
          AND removed_at IS NULL
      ) THEN
      RAISE EXCEPTION 'workspace % must have at least one active OWNER', OLD.workspace_id
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NULL;
END;
$$;

CREATE FUNCTION public.require_admitted_guest_participant() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  guest_state guest_admission_status;
  guest_expiry timestamptz;
BEGIN
  IF TG_OP = 'UPDATE' AND (
    OLD.workspace_member_id IS DISTINCT FROM NEW.workspace_member_id
    OR OLD.guest_identity_id IS DISTINCT FROM NEW.guest_identity_id
    OR OLD.workspace_id IS DISTINCT FROM NEW.workspace_id
    OR OLD.meeting_id IS DISTINCT FROM NEW.meeting_id
  ) THEN
    RAISE EXCEPTION 'participant identity and scope are immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW.guest_identity_id IS NULL THEN RETURN NEW; END IF;
  SELECT status, expires_at INTO guest_state, guest_expiry FROM guest_identities
    WHERE workspace_id = NEW.workspace_id AND meeting_id = NEW.meeting_id AND id = NEW.guest_identity_id FOR UPDATE;
  IF guest_state IS DISTINCT FROM 'ADMITTED'::guest_admission_status OR guest_expiry <= CURRENT_TIMESTAMP THEN
    RAISE EXCEPTION 'guest participant requires current admission' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.require_admitted_guest_roster() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  IF NEW.status = 'ADMITTED'::guest_admission_status
    AND NOT EXISTS (SELECT 1 FROM meeting_participants WHERE guest_identity_id = NEW.id) THEN
    RAISE EXCEPTION 'admitted guest requires a durable participant' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$;

CREATE FUNCTION public.set_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.updated_at := clock_timestamp();
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.vaartiva_abort_meeting_handoff(p_meeting uuid, p_connection uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE actor record;
BEGIN
  SELECT * INTO actor FROM public.vaartiva_media_credential_state(p_meeting);
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE public.meeting_connections c SET status='ACTIVE',pending_connection_id=NULL,
    revision=c.revision+1,lease_until=CURRENT_TIMESTAMP+interval '30 seconds',updated_at=CURRENT_TIMESTAMP
    WHERE c.session_id=actor.session_id AND c.identity=actor.identity
      AND c.status='TRANSFERRING' AND c.pending_connection_id=p_connection;
  RETURN FOUND;
END;
$$;

CREATE FUNCTION public.vaartiva_accept_account_deletion(p_id uuid, p_receipt_hash text, p_receipt_seconds integer, p_request_id uuid) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $_$
DECLARE v_user uuid; v_avatar text; v_wait timestamptz;
BEGIN
  v_user := vaartiva_registered_user_id();
  IF v_user IS NULL OR p_receipt_hash !~ '^[a-f0-9]{64}$'
    OR p_receipt_seconds NOT BETWEEN 3600 AND 2592000 THEN
    RAISE EXCEPTION 'invalid deletion request' USING ERRCODE = '22023';
  END IF;
  SELECT avatar_object_key INTO v_avatar FROM users
    WHERE id = v_user AND lifecycle_state = 'ACTIVE' FOR UPDATE;
  IF NOT FOUND THEN RETURN 'INELIGIBLE'; END IF;
  -- Lock membership rows so ownership and deletion cannot race an owner change.
  PERFORM 1 FROM workspace_members m JOIN workspaces w ON w.id = m.workspace_id
    WHERE m.user_id = v_user AND m.removed_at IS NULL
    ORDER BY w.id FOR UPDATE OF m;
  IF EXISTS (SELECT 1 FROM workspace_members m JOIN workspaces w ON w.id = m.workspace_id
    WHERE m.user_id = v_user AND m.removed_at IS NULL
      AND m.role = 'OWNER'::workspace_role AND w.type = 'ORGANIZATION'::workspace_type) THEN
    INSERT INTO security_events(event_type,actor_type,actor_user_id,target_type,target_id,
      outcome,reason_code,request_id) VALUES
      ('privacy.deletion.blocked','REGISTERED',v_user,'ACCOUNT',v_user,
       'DENIED','ORGANIZATION_OWNERSHIP',p_request_id);
    RETURN 'BLOCKED';
  END IF;
  IF EXISTS (SELECT 1 FROM account_deletion_requests WHERE user_id = v_user) THEN
    RETURN 'INELIGIBLE';
  END IF;
  SELECT greatest(CURRENT_TIMESTAMP,coalesce(max(lease_until),CURRENT_TIMESTAMP))
    INTO v_wait FROM data_export_requests WHERE user_id = v_user AND status = 'PROCESSING';
  INSERT INTO account_deletion_requests(id,user_id,avatar_object_key,receipt_hash,
    receipt_expires_at,next_attempt_at)
    VALUES (p_id,v_user,v_avatar,p_receipt_hash,
      CURRENT_TIMESTAMP + make_interval(secs => p_receipt_seconds),v_wait);
  UPDATE data_export_requests SET status = 'CANCELLED', lease_token = NULL,
    lease_until = NULL, cleanup_verified_at = NULL
    WHERE user_id = v_user;
  UPDATE workspaces w SET closed_at = CURRENT_TIMESTAMP
    FROM workspace_members m WHERE m.workspace_id = w.id AND m.user_id = v_user
      AND m.role = 'OWNER'::workspace_role AND m.removed_at IS NULL
      AND w.type = 'PERSONAL'::workspace_type AND w.closed_at IS NULL;
  UPDATE users SET lifecycle_state = 'DELETION_PENDING',
    deletion_requested_at = CURRENT_TIMESTAMP WHERE id = v_user;
  DELETE FROM auth_sessions WHERE user_id = v_user;
  INSERT INTO security_events(event_type,actor_type,actor_user_id,target_type,target_id,
    outcome,request_id) VALUES
    ('privacy.deletion.requested','REGISTERED',v_user,'ACCOUNT_DELETION_REQUEST',p_id,
     'SUCCESS',p_request_id),
    ('privacy.deletion.access_revoked','REGISTERED',v_user,'ACCOUNT_DELETION_REQUEST',p_id,
     'SUCCESS',p_request_id);
  RETURN 'ACCEPTED';
END;
$_$;

CREATE FUNCTION public.vaartiva_account_documents_held() RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE uid uuid;
BEGIN
 uid:=public.vaartiva_registered_user_id();
 IF uid IS NULL THEN RAISE EXCEPTION 'Account unavailable' USING ERRCODE='42501'; END IF;
 PERFORM d.id FROM public.knowledge_documents d JOIN public.knowledge_scopes s ON s.id=d.scope_id
 JOIN public.workspace_members m ON m.id=s.owner_membership_id
 WHERE s.visibility='PRIVATE' AND m.user_id=uid AND d.deleted_at IS NULL ORDER BY d.id FOR UPDATE OF d;
 RETURN EXISTS(SELECT 1 FROM public.knowledge_documents d JOIN public.knowledge_scopes s ON s.id=d.scope_id
 JOIN public.workspace_members m ON m.id=s.owner_membership_id WHERE s.visibility='PRIVATE' AND m.user_id=uid
 AND d.deleted_at IS NULL AND public.vaartiva_knowledge_held(d.id));
END $$;

CREATE FUNCTION public.vaartiva_account_knowledge_held() RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 RETURN public.vaartiva_account_documents_held() OR EXISTS(SELECT 1 FROM public.agent_memories m JOIN public.knowledge_scopes s ON s.id=m.scope_id AND s.visibility='PRIVATE' JOIN public.workspace_members member ON member.id=m.owner_membership_id WHERE member.user_id=public.vaartiva_registered_user_id() AND m.cleaned_at IS NULL AND EXISTS(SELECT 1 FROM public.retention_holds h WHERE h.category='AGENT_MEMORY' AND h.resource_id=m.id AND h.released_at IS NULL));
END $$;

CREATE FUNCTION public.vaartiva_action_execution_guard() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.status<>'QUEUED' OR NEW.attempts<>0 OR NEW.generation<>0 OR NEW.result IS NOT NULL OR NEW.dispatched_at IS NOT NULL OR
   NOT EXISTS(SELECT 1 FROM connector_action_proposals p WHERE p.id=NEW.proposal_id AND p.workspace_id=NEW.workspace_id AND p.owner_id=NEW.owner_id
    AND p.status='APPROVED' AND p.digest=NEW.digest AND p.expires_at=NEW.deadline AND p.expires_at>clock_timestamp()) OR
   NOT EXISTS(SELECT 1 FROM access_audits a WHERE a.target_id=NEW.proposal_id AND a.actor_user_id=NEW.owner_id AND a.action='connector.proposal.approved') THEN
    RAISE EXCEPTION 'approved snapshot required' USING ERRCODE='23514';END IF;
 ELSE
  IF OLD.proposal_id IS NOT NULL AND NEW.proposal_id IS NULL THEN NEW.result:=NULL;END IF;
  IF (to_jsonb(NEW)-ARRAY['proposal_id','status','attempts','generation','lease_token','lease_until','next_attempt_at','dispatched_at','completed_at','error_code','result','updated_at']) IS DISTINCT FROM
     (to_jsonb(OLD)-ARRAY['proposal_id','status','attempts','generation','lease_token','lease_until','next_attempt_at','dispatched_at','completed_at','error_code','result','updated_at']) OR
   (NEW.proposal_id IS DISTINCT FROM OLD.proposal_id AND NEW.proposal_id IS NOT NULL) OR
   NEW.attempts<OLD.attempts OR NEW.generation<OLD.generation OR
   (OLD.dispatched_at IS NOT NULL AND NEW.dispatched_at IS DISTINCT FROM OLD.dispatched_at) OR
   (OLD.status IN ('SUCCEEDED','FAILED','CANCELLED') AND
    CASE WHEN OLD.proposal_id IS NOT NULL AND NEW.proposal_id IS NULL THEN
      (to_jsonb(NEW)-ARRAY['proposal_id','result','updated_at']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['proposal_id','result','updated_at'])
    ELSE (to_jsonb(NEW)-ARRAY['updated_at']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['updated_at']) END) THEN
    RAISE EXCEPTION 'immutable execution identity or terminal result' USING ERRCODE='23514';END IF;
 END IF;RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_action_export(rid uuid, lease uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE uid uuid;
BEGIN
 SELECT r.user_id INTO uid FROM data_export_requests r JOIN users u ON u.id=r.user_id
 WHERE r.id=rid AND r.status='PROCESSING' AND r.lease_token=lease AND r.lease_until>clock_timestamp() AND u.lifecycle_state='ACTIVE';
 IF uid IS NULL THEN RAISE EXCEPTION 'export lease unavailable' USING ERRCODE='55000';END IF;
 RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',e.id,'workspaceId',e.workspace_id,'status',e.status,
  'attempts',e.attempts,'simulation',e.simulation,'createdAt',e.created_at,'completedAt',e.completed_at)),'[]'::jsonb)
 FROM connector_action_executions e WHERE e.owner_id=uid AND EXISTS(SELECT 1 FROM workspace_members m JOIN workspaces w ON w.id=m.workspace_id
 WHERE m.workspace_id=e.workspace_id AND m.user_id=uid AND m.removed_at IS NULL AND w.closed_at IS NULL));
END $$;

CREATE FUNCTION public.vaartiva_action_next() RETURNS TABLE(id uuid, workspace_id uuid, owner_id uuid, session_id uuid)
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT e.id,e.workspace_id,e.owner_id,e.session_id FROM connector_action_executions e
 JOIN users u ON u.id=e.owner_id JOIN auth_sessions s ON s.id=e.session_id AND s.user_id=u.id
 WHERE u.lifecycle_state='ACTIVE' AND s.expires_at>clock_timestamp() AND e.deadline>clock_timestamp()
 AND ((e.status IN ('QUEUED','RETRY_SCHEDULED') AND (e.next_attempt_at IS NULL OR e.next_attempt_at<=clock_timestamp()))
 OR (e.status='RUNNING' AND e.lease_until<=clock_timestamp()))
 ORDER BY e.created_at LIMIT 1
$$;

CREATE FUNCTION public.vaartiva_action_revoked() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF TG_TABLE_NAME='integration_connections' THEN
  IF NEW.status='CONNECTED' AND NEW.authorization_revision=OLD.authorization_revision THEN RETURN NEW;END IF;
  UPDATE connector_action_executions e SET status=CASE WHEN e.dispatched_at IS NULL THEN 'CANCELLED' ELSE 'RECONCILIATION_REQUIRED' END,
   generation=e.generation+1,lease_token=NULL,lease_until=NULL,error_code='AUTHORIZATION_CHANGED',updated_at=clock_timestamp()
  FROM connector_action_proposals p WHERE p.id=e.proposal_id AND p.connection_id=NEW.id AND e.status NOT IN ('SUCCEEDED','FAILED','CANCELLED');
 ELSIF TG_TABLE_NAME='connector_action_proposals' THEN
  IF TG_OP='UPDATE' AND NEW.status='APPROVED' THEN RETURN NEW;END IF;
  UPDATE connector_action_executions e SET status=CASE WHEN e.dispatched_at IS NULL THEN 'CANCELLED' ELSE 'RECONCILIATION_REQUIRED' END,
   generation=e.generation+1,lease_token=NULL,lease_until=NULL,error_code='PROPOSAL_REMOVED',updated_at=clock_timestamp()
  WHERE e.proposal_id=OLD.id AND e.status NOT IN ('SUCCEEDED','FAILED','CANCELLED');
 END IF;RETURN COALESCE(NEW,OLD);
END $$;

CREATE FUNCTION public.vaartiva_action_sweep() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE r record;n integer:=0;
BEGIN
 FOR r IN WITH candidates AS (
 SELECT e.id FROM connector_action_executions e WHERE
 (e.status IN ('QUEUED','RETRY_SCHEDULED') AND (e.deadline<=clock_timestamp() OR NOT EXISTS(SELECT 1 FROM auth_sessions s JOIN users u ON u.id=s.user_id WHERE s.id=e.session_id AND s.user_id=e.owner_id AND s.expires_at>clock_timestamp() AND u.lifecycle_state='ACTIVE')))
 OR(e.status='RUNNING' AND e.lease_until<=clock_timestamp() AND(e.dispatched_at IS NOT NULL OR e.deadline<=clock_timestamp()))
 ORDER BY e.created_at LIMIT 1000 FOR UPDATE SKIP LOCKED)
 UPDATE connector_action_executions e SET status=CASE WHEN e.dispatched_at IS NULL THEN 'FAILED' ELSE 'RECONCILIATION_REQUIRED' END,
 generation=e.generation+1,lease_token=NULL,lease_until=NULL,error_code='EXPIRED_OR_UNCERTAIN',updated_at=clock_timestamp()
 FROM candidates c WHERE e.id=c.id RETURNING e.id,e.workspace_id,e.owner_id
 LOOP
  INSERT INTO access_audits(workspace_id,actor_user_id,action,target_type,target_id,request_id)
   VALUES(r.workspace_id,r.owner_id,'action.recovered','connector',r.id,gen_random_uuid());n:=n+1;
 END LOOP;RETURN n;
END $$;

CREATE FUNCTION public.vaartiva_active_membership(p_workspace uuid) RETURNS public.workspace_role
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT m.role FROM public.workspace_members m JOIN public.workspaces w ON w.id = m.workspace_id
  WHERE m.workspace_id = p_workspace AND m.user_id = public.vaartiva_registered_user_id()
    AND m.removed_at IS NULL AND w.closed_at IS NULL LIMIT 1
$$;

CREATE FUNCTION public.vaartiva_active_occurrences(p_meeting uuid) RETURNS TABLE(id uuid)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT ms.occurrence_id FROM public.meeting_media_sessions ms
  WHERE ms.meeting_id=p_meeting AND ms.ended_at IS NULL AND ms.occurrence_id IS NOT NULL
    AND public.vaartiva_can_manage_meeting(p_meeting)
$$;




CREATE FUNCTION public.vaartiva_activity_visible(a public.collaboration_activities, u uuid) RETURNS boolean
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE member uuid; s public.knowledge_scopes;
BEGIN
 IF a.resource_type='invitation' THEN RETURN EXISTS(SELECT 1 FROM public.workspace_invitations i JOIN public.users x ON lower(x.email)=lower(i.email) AND x.lifecycle_state='ACTIVE' JOIN public.workspaces w ON w.id=i.workspace_id AND w.closed_at IS NULL WHERE i.id=a.resource_id AND x.id=u AND i.status='PENDING' AND i.expires_at>clock_timestamp()); END IF;
 SELECT m.id INTO member FROM public.workspace_members m JOIN public.workspaces w ON w.id=m.workspace_id
 JOIN public.users x ON x.id=m.user_id WHERE m.workspace_id=a.workspace_id AND m.user_id=u
 AND m.removed_at IS NULL AND w.closed_at IS NULL AND x.lifecycle_state='ACTIVE';
 IF member IS NULL THEN RETURN false; END IF;
 IF a.recipient_membership_id IS NOT NULL AND member<>a.recipient_membership_id THEN RETURN false; END IF;
 IF a.meeting_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.meeting_participants p WHERE p.meeting_id=a.meeting_id AND p.workspace_member_id=member) THEN RETURN false; END IF;
 CASE a.resource_type
 WHEN 'task' THEN RETURN EXISTS(SELECT 1 FROM public.workspace_tasks t WHERE t.id=a.resource_id AND t.workspace_id=a.workspace_id AND t.archived_at IS NULL);
 WHEN 'file' THEN RETURN EXISTS(SELECT 1 FROM public.workspace_files f WHERE f.id=a.resource_id AND f.status='READY');
 WHEN 'comment','mention' THEN RETURN EXISTS(SELECT 1 FROM public.file_comments c JOIN public.workspace_files f ON f.id=c.file_id WHERE c.id=a.resource_id AND c.deleted_at IS NULL AND f.status='READY');
 WHEN 'agenda' THEN RETURN EXISTS(SELECT 1 FROM public.agenda_items i WHERE i.id=a.resource_id);
 WHEN 'decision' THEN RETURN EXISTS(SELECT 1 FROM public.meeting_decisions d WHERE d.id=a.resource_id);
 WHEN 'poll' THEN RETURN EXISTS(SELECT 1 FROM public.meeting_polls p WHERE p.id=a.resource_id AND p.status<>'DRAFT');
 WHEN 'invitation' THEN RETURN EXISTS(SELECT 1 FROM public.workspace_invitations i JOIN public.users x ON lower(x.email)=lower(i.email) WHERE i.id=a.resource_id AND x.id=u AND i.status='PENDING' AND i.expires_at>clock_timestamp());
 WHEN 'knowledge' THEN
 SELECT k.* INTO s FROM public.knowledge_documents d JOIN public.knowledge_scopes k ON k.id=d.scope_id WHERE d.id=a.resource_id AND d.deleted_at IS NULL AND NOT EXISTS(SELECT 1 FROM public.knowledge_publications p WHERE p.derivative_document_id=d.id AND p.status<>'PUBLISHED');
 IF NOT FOUND THEN SELECT * INTO s FROM public.knowledge_scopes WHERE id=a.resource_id; END IF;
 IF s.id IS NULL THEN RETURN false; END IF;
 RETURN CASE s.visibility
 WHEN 'PRIVATE' THEN EXISTS(SELECT 1 FROM public.workspace_members m WHERE m.id=s.owner_membership_id AND m.removed_at IS NULL) AND
 (s.owner_membership_id=member OR EXISTS(SELECT 1 FROM public.knowledge_access_grants g WHERE g.scope_id=s.id AND g.membership_id=member))
 WHEN 'ORGANIZATION' THEN true
 WHEN 'MEETING' THEN EXISTS(SELECT 1 FROM public.meeting_participants p WHERE p.meeting_id=s.meeting_id AND p.workspace_member_id=member)
 ELSE false END;
 WHEN 'publication' THEN RETURN EXISTS(SELECT 1 FROM public.knowledge_publications p JOIN public.knowledge_scopes scope ON scope.id=p.destination_scope_id WHERE p.id=a.resource_id AND CASE WHEN a.event_type='publication.withdrawn' THEN scope.visibility='ORGANIZATION' OR (scope.visibility='MEETING' AND EXISTS(SELECT 1 FROM public.meeting_participants participant WHERE participant.meeting_id=scope.meeting_id AND participant.workspace_member_id=member)) ELSE public.vaartiva_publication_authorized(p,member) END);
 ELSE RETURN true;
 END CASE;
END $$;

CREATE FUNCTION public.vaartiva_admission_display_name(p_user uuid, p_meeting uuid) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT u.display_name FROM public.users u WHERE u.id=p_user
    AND public.vaartiva_can_manage_meeting(p_meeting)
$$;

CREATE FUNCTION public.vaartiva_admission_meeting_status(p_meeting uuid) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT m.status::text FROM public.meetings m WHERE m.id=p_meeting AND (
    public.vaartiva_can_manage_meeting(p_meeting) OR EXISTS (
      SELECT 1 FROM public.admission_requests a WHERE a.meeting_id=p_meeting
        AND a.user_id=public.vaartiva_registered_user_id()))
$$;

CREATE FUNCTION public.vaartiva_admission_transition_guard() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'PENDING' THEN RAISE EXCEPTION 'Admission must start pending' USING ERRCODE='23514'; END IF;
    RETURN NEW;
  END IF;
  IF (NEW.workspace_id,NEW.meeting_id,NEW.user_id,NEW.expires_at,NEW.created_at)
      IS DISTINCT FROM (OLD.workspace_id,OLD.meeting_id,OLD.user_id,OLD.expires_at,OLD.created_at) THEN
    RAISE EXCEPTION 'Admission identity is immutable' USING ERRCODE='23514';
  END IF;
  IF NOT ((OLD.status='PENDING' AND NEW.status IN ('ADMITTED','DENIED','CANCELLED','EXPIRED'))
    OR (OLD.status='ADMITTED' AND NEW.status IN ('REVOKED','EXPIRED'))) THEN
    RAISE EXCEPTION 'Invalid admission transition' USING ERRCODE='23514';
  END IF;
  IF NEW.status IN ('ADMITTED','DENIED','REVOKED') THEN
    IF NOT public.vaartiva_can_manage_meeting(OLD.meeting_id) OR NEW.decided_by_membership_id IS NULL
      OR NOT EXISTS (SELECT 1 FROM public.workspace_members wm
        WHERE wm.id=NEW.decided_by_membership_id AND wm.workspace_id=OLD.workspace_id
          AND wm.user_id=public.vaartiva_registered_user_id() AND wm.removed_at IS NULL) THEN
      RAISE EXCEPTION 'Host decision required' USING ERRCODE='23514';
    END IF;
    IF NEW.status='ADMITTED' AND (OLD.expires_at <= CURRENT_TIMESTAMP OR NOT EXISTS (
      SELECT 1 FROM public.meetings m WHERE m.id=OLD.meeting_id AND m.status IN ('SCHEDULED','IN_PROGRESS'))) THEN
      RAISE EXCEPTION 'Admission is unavailable' USING ERRCODE='23514';
    END IF;
  ELSIF NEW.status='CANCELLED' AND OLD.user_id <> public.vaartiva_registered_user_id() THEN
    RAISE EXCEPTION 'Only the participant may cancel' USING ERRCODE='23514';
  ELSIF NEW.status='EXPIRED' AND OLD.expires_at > CURRENT_TIMESTAMP AND EXISTS (
    SELECT 1 FROM public.meetings m WHERE m.id=OLD.meeting_id AND m.status IN ('SCHEDULED','IN_PROGRESS')) THEN
    RAISE EXCEPTION 'Admission has not expired' USING ERRCODE='23514';
  END IF;
  NEW.version := OLD.version + 1;
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.vaartiva_agent_access(w uuid, u uuid, s uuid, m uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT public.vaartiva_registered_user_id()=u
 AND EXISTS(SELECT 1 FROM public.auth_sessions a JOIN public.users usr ON usr.id=a.user_id
 WHERE a.id=s AND a.user_id=u AND a.expires_at>clock_timestamp() AND usr.lifecycle_state='ACTIVE')
 AND EXISTS(SELECT 1 FROM public.workspace_members WHERE workspace_id=w AND user_id=u AND removed_at IS NULL)
 AND (m IS NULL OR EXISTS(SELECT 1 FROM public.meetings WHERE id=m AND workspace_id=w AND status<>'CANCELLED'
 AND public.vaartiva_meeting_role(m) IS NOT NULL))
$$;

CREATE FUNCTION public.vaartiva_agent_authority_current(iid uuid, did uuid) RETURNS boolean
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE a public.meeting_agent_instances;d public.agent_delegations;
BEGIN
 IF iid IS NULL THEN RETURN did IS NULL;END IF;
 SELECT * INTO a FROM public.meeting_agent_instances WHERE id=iid;
 IF a.id IS NULL OR a.status<>'AVAILABLE' OR a.owner_id IS DISTINCT FROM public.vaartiva_registered_user_id() OR NOT public.vaartiva_meeting_agent_access(a.workspace_id,a.meeting_id,a.occurrence_id) THEN RETURN false;END IF;
 IF EXISTS(SELECT 1 FROM public.meetings WHERE id=a.meeting_id AND status IN ('ENDED','CANCELLED')) AND a.definition_id<>'meeting-summary' THEN RETURN false;END IF;
 IF EXISTS(SELECT 1 FROM public.meeting_occurrences WHERE id=a.occurrence_id AND status IN ('ENDED','CANCELLED')) AND a.definition_id<>'meeting-summary' THEN RETURN false;END IF;
 IF did IS NULL THEN RETURN true;END IF;
 SELECT * INTO d FROM public.agent_delegations WHERE id=did AND agent_instance_id=iid AND owner_id=a.owner_id;
 RETURN d.id IS NOT NULL AND d.revoked_at IS NULL AND d.effective_at<=clock_timestamp() AND d.expires_at>clock_timestamp() AND d.audience='private';
END $$;

CREATE FUNCTION public.vaartiva_agent_authority_revoked() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF TG_TABLE_NAME='agent_delegations' THEN
  IF NEW.revoked_at IS NULL THEN RETURN NULL;END IF;
 ELSE
  IF NEW.status<>'STOPPED' THEN RETURN NULL;END IF;
 END IF;
 DELETE FROM public.agent_executions WHERE (TG_TABLE_NAME='agent_delegations' AND delegation_id=NEW.id) OR (TG_TABLE_NAME='meeting_agent_instances' AND agent_instance_id=NEW.id);
 UPDATE public.private_assistant_messages SET response=NULL,source_snapshot=NULL,completed_at=NULL WHERE
 (TG_TABLE_NAME='agent_delegations' AND delegation_id=NEW.id) OR (TG_TABLE_NAME='meeting_agent_instances' AND agent_instance_id=NEW.id);
 IF TG_TABLE_NAME='meeting_agent_instances' THEN UPDATE public.meeting_ai_interactions SET status='CANCELLED',audio_state='CANCELLED',response=NULL WHERE agent_instance_id=NEW.id AND status IN ('QUEUED','GENERATING','SPEAKING');END IF;
 RETURN NULL;
END $$;

CREATE FUNCTION public.vaartiva_agent_floor_state(sid uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE a public.meeting_ai_sessions;s public.meeting_media_sessions;r public.meeting_ai_interactions;live boolean;
BEGIN
 SELECT * INTO s FROM public.meeting_media_sessions WHERE id=sid;
 IF s.id IS NULL OR NOT public.vaartiva_meeting_agent_access(s.workspace_id,s.meeting_id,s.occurrence_id) THEN RAISE EXCEPTION 'Unavailable' USING ERRCODE='42501';END IF;
 SELECT * INTO a FROM public.meeting_ai_sessions WHERE session_id=sid;
 SELECT * INTO r FROM public.meeting_ai_interactions WHERE session_id=sid AND generation=a.generation AND status IN ('GENERATING','SPEAKING') AND deadline_at>clock_timestamp() ORDER BY created_at,id LIMIT 1;
 live:=s.ended_at IS NULL AND a.status='CONNECTED' AND a.lease_until>clock_timestamp() AND r.id IS NOT NULL
 AND (r.agent_instance_id IS NULL OR a.floor_request_id=r.id AND a.floor_generation=r.floor_generation AND a.floor_lease_until>clock_timestamp());
 RETURN jsonb_build_object('sessionId',sid,'generation',COALESCE(a.floor_generation,0),'publisherGeneration',COALESCE(a.generation,0),
 'agentInstanceId',CASE WHEN live THEN r.agent_instance_id END,'requestId',CASE WHEN live THEN r.id END,
 'leaseUntil',CASE WHEN live THEN CASE WHEN r.agent_instance_id IS NULL THEN a.lease_until ELSE a.floor_lease_until END END,
 'privateAudioAvailable',false,'transport','shared_public_publisher');
END $$;

CREATE FUNCTION public.vaartiva_agent_invalidate() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF TG_TABLE_NAME='knowledge_documents' THEN
 DELETE FROM public.agent_executions WHERE workspace_id IN (SELECT workspace_id FROM public.knowledge_scopes WHERE id=OLD.scope_id);
 ELSIF TG_TABLE_NAME='knowledge_document_versions' THEN
 DELETE FROM public.agent_executions WHERE workspace_id IN (SELECT s.workspace_id FROM public.knowledge_documents d JOIN public.knowledge_scopes s ON s.id=d.scope_id WHERE d.id=OLD.document_id);
 ELSE
 DELETE FROM public.agent_executions WHERE workspace_id=OLD.workspace_id;
 END IF;
 RETURN NULL;
END $$;

CREATE FUNCTION public.vaartiva_agent_next() RETURNS TABLE(id uuid, requester_id uuid, session_id uuid, workspace_id uuid)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 DELETE FROM public.agent_executions e WHERE NOT EXISTS(
 SELECT 1 FROM public.auth_sessions s JOIN public.users u ON u.id=s.user_id
 JOIN public.workspace_members m ON m.user_id=u.id AND m.workspace_id=e.workspace_id AND m.removed_at IS NULL
 WHERE s.id=e.session_id AND s.user_id=e.requester_id AND s.expires_at>clock_timestamp() AND u.lifecycle_state='ACTIVE');
 UPDATE public.agent_executions e SET status='TIMED_OUT',output=NULL,lease_token=NULL,lease_until=NULL,updated_at=clock_timestamp()
 WHERE e.status IN ('QUEUED','PROCESSING') AND e.deadline<=clock_timestamp();
 UPDATE public.agent_executions e SET status='FAILED',error_code='RETRY_EXHAUSTED',lease_token=NULL,lease_until=NULL,updated_at=clock_timestamp()
 WHERE e.status='PROCESSING' AND e.attempts>=2 AND e.lease_until<clock_timestamp();
 RETURN QUERY SELECT e.id,e.requester_id,e.session_id,e.workspace_id FROM public.agent_executions e
 WHERE (e.status='QUEUED' OR e.status='PROCESSING' AND e.lease_until<clock_timestamp())
 AND e.deadline>clock_timestamp() AND e.attempts<2 ORDER BY e.created_at LIMIT 1;
END $$;

CREATE FUNCTION public.vaartiva_agent_user_invalidate() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF NEW.lifecycle_state<>'ACTIVE' THEN DELETE FROM public.agent_executions WHERE requester_id=OLD.id; END IF;
 RETURN NULL;
END $$;

CREATE FUNCTION public.vaartiva_ai_barge_in(sid uuid, dispatch uuid, gen integer, owner uuid, rid uuid, ident text, participant text, track text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE t public.meeting_audio_tracks;
BEGIN
 IF public.vaartiva_ai_work(sid,dispatch,gen,owner,rid,'check',NULL,'[]',NULL) IS NULL THEN RETURN false;END IF;
 SELECT * INTO t FROM public.meeting_audio_tracks WHERE session_id=sid AND identity=ident AND participant_sid=participant AND track_sid=track AND ended_at IS NULL;
 IF t.id IS NULL OR t.user_id IS NULL OR NOT COALESCE((public.vaartiva_audio_track_gate(t.id)->>'eligible')::boolean,false) THEN RETURN false;END IF;
 UPDATE public.meeting_ai_interactions SET status='CANCELLED',audio_state='CANCELLED',failure_code='INTERRUPTED'
 WHERE id=rid AND session_id=sid AND generation=gen AND status IN ('GENERATING','SPEAKING') AND audio_state='SPEAKING' AND requester_id=t.user_id;
 IF NOT FOUND THEN RETURN false;END IF;
 INSERT INTO public.access_audits(workspace_id,meeting_id,actor_user_id,action,target_type,target_id,request_id)
 VALUES(t.workspace_id,t.meeting_id,t.user_id,'ai.request.interrupted','ai_interaction',rid,rid);
 RETURN true;
END $$;

CREATE FUNCTION public.vaartiva_ai_cancel(sid uuid, rid uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE s public.meeting_media_sessions;r public.meeting_ai_interactions;
BEGIN
 SELECT * INTO s FROM public.meeting_media_sessions WHERE id=sid FOR UPDATE;
 IF s.id IS NULL OR public.vaartiva_meeting_role(s.meeting_id) IS NULL THEN RAISE EXCEPTION 'AI unavailable' USING ERRCODE='42501';END IF;
 SELECT * INTO r FROM public.meeting_ai_interactions WHERE id=rid AND session_id=sid;
 IF r.id IS NULL THEN RETURN false;END IF;
 IF r.requester_id<>public.vaartiva_registered_user_id() AND public.vaartiva_meeting_role(s.meeting_id) NOT IN ('HOST','CO_HOST') THEN RAISE EXCEPTION 'Request unavailable' USING ERRCODE='42501';END IF;
 IF r.status='CANCELLED' THEN RETURN true;END IF;
 IF r.status NOT IN ('QUEUED','GENERATING','SPEAKING') THEN RETURN false;END IF;
 UPDATE public.meeting_ai_interactions SET status='CANCELLED',response=CASE WHEN r.status='SPEAKING' THEN response ELSE NULL END,
 audio_state=CASE WHEN voice_requested THEN 'CANCELLED' ELSE 'NONE' END WHERE id=rid;
 INSERT INTO public.access_audits(workspace_id,meeting_id,actor_user_id,action,target_type,target_id,request_id) VALUES(s.workspace_id,s.meeting_id,public.vaartiva_registered_user_id(),'ai.request.cancelled','ai_interaction',rid,rid);
 RETURN true;
END $$;

CREATE FUNCTION public.vaartiva_ai_capture_barge_in(sid uuid, tid uuid, stream uuid, token uuid, revision integer, activity uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE a public.meeting_ai_sessions;r public.meeting_ai_interactions;t public.meeting_audio_tracks;
BEGIN
 PERFORM id FROM public.meeting_media_sessions WHERE id=sid FOR UPDATE;
 IF NOT public.vaartiva_transcription_host(sid)
 OR NOT EXISTS(SELECT 1 FROM public.meeting_media_sessions WHERE id=sid AND transcription_requested AND transcription_revision=revision)
 THEN RAISE EXCEPTION 'Capture authority changed' USING ERRCODE='42501';END IF;
 SELECT * INTO t FROM public.meeting_audio_tracks WHERE id=tid AND session_id=sid;
 IF t.id IS NULL OR t.user_id IS NULL OR t.ended_at IS NOT NULL OR t.muted
 OR NOT COALESCE((public.vaartiva_audio_track_gate(tid)->>'eligible')::boolean,false)
 OR NOT EXISTS(SELECT 1 FROM public.meeting_transcription_streams s
   WHERE s.id=stream AND s.track_id=tid AND s.lease_token=token AND s.request_revision=revision
   AND s.stopped_at IS NULL AND s.provider_active AND s.lease_until>clock_timestamp()
   AND s.consent_sequence=(public.vaartiva_audio_track_gate(tid)->>'consentRevision')::bigint)
 THEN RETURN NULL;END IF;
 IF activity IS NULL THEN RAISE EXCEPTION 'Activity identity required' USING ERRCODE='22023';END IF;
 -- Reuse the existing audit ledger as a content-free idempotency receipt. Record
 -- even idle observations so a delayed replay cannot cancel a later AI turn.
 IF EXISTS(SELECT 1 FROM public.access_audits WHERE target_type='meeting_media_session' AND target_id=sid AND action='ai.capture.activity' AND request_id=activity)
 OR (SELECT count(*) FROM public.access_audits WHERE target_type='meeting_media_session' AND target_id=sid AND action='ai.capture.activity')>=1200
 THEN RETURN NULL;END IF;
 INSERT INTO public.access_audits(workspace_id,meeting_id,actor_user_id,action,target_type,target_id,request_id)
 VALUES(t.workspace_id,t.meeting_id,t.user_id,'ai.capture.activity','meeting_media_session',sid,activity);
 SELECT * INTO a FROM public.meeting_ai_sessions WHERE session_id=sid;
 SELECT * INTO r FROM public.meeting_ai_interactions WHERE session_id=sid AND generation=a.generation
   AND requester_id=t.user_id AND status IN ('GENERATING','SPEAKING') AND audio_state='SPEAKING';
 IF r.id IS NULL OR NOT public.vaartiva_ai_barge_in(sid,a.dispatch_id,a.generation,a.owner_token,r.id,t.identity,t.participant_sid,t.track_sid)
 THEN RETURN NULL;END IF;
 RETURN jsonb_build_object('requestId',r.id,'generation',a.generation,'dispatchId',a.dispatch_id);
END $$;

CREATE FUNCTION public.vaartiva_ai_clear_incomplete() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF NEW.status IN ('FAILED','CANCELLED') AND NEW.audio_state='NONE' AND NEW.response IS NOT NULL
 AND NOT (NEW.invalidated_at IS NOT NULL AND EXISTS(SELECT 1 FROM public.retention_holds h WHERE h.category='AI_INTERACTION' AND h.resource_id=NEW.id AND h.released_at IS NULL)) THEN
 UPDATE public.meeting_ai_interactions SET response=NULL WHERE id=NEW.id;
 END IF;RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_ai_context_allowed(sid uuid, at_time timestamp with time zone) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT public.vaartiva_transcript_consent_state(sid,at_time) AND EXISTS(
 SELECT 1 FROM public.meeting_media_sessions s JOIN public.knowledge_governance_policies policy ON policy.workspace_id=s.workspace_id
 WHERE s.id=sid AND policy.public_ai_allowed AND policy.transcript_ai_context_allowed
 AND NOT EXISTS(SELECT 1 FROM public.meeting_participants p JOIN public.workspace_members m ON m.id=p.workspace_member_id
 WHERE p.meeting_id=s.meeting_id AND NOT COALESCE((SELECT c.decision='GRANTED' AND c.policy_version=policy.version AND c.decided_at<=at_time
 FROM public.meeting_processing_consents c WHERE c.session_id=sid AND c.user_id=m.user_id AND c.purpose='PUBLIC_AI_CONTEXT' ORDER BY c.sequence DESC LIMIT 1),false)))
$$;

CREATE FUNCTION public.vaartiva_ai_context_policy_guard() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF NEW.transcript_ai_context_allowed AND NOT OLD.transcript_ai_context_allowed AND NEW.version=OLD.version
 THEN RAISE EXCEPTION 'Public transcript context requires new approval' USING ERRCODE='23514';END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_ai_context_revoked() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF NEW.purpose='PUBLIC_AI_CONTEXT' AND NEW.decision<>'GRANTED' THEN
 UPDATE public.meeting_ai_interactions SET invalidated_at=COALESCE(invalidated_at,clock_timestamp()),
 status=CASE WHEN status IN ('QUEUED','GENERATING','SPEAKING') THEN 'FAILED' ELSE status END,
 failure_code='CONTEXT_UNAVAILABLE' WHERE session_id=NEW.session_id AND sources @> '[{"type":"TRANSCRIPT_SEGMENT"}]';
 END IF;RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_ai_context_status(sid uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE result jsonb;p public.knowledge_governance_policies;c public.meeting_processing_consents;
BEGIN
 result:=public.vaartiva_ai_view(sid);
 SELECT * INTO p FROM public.knowledge_governance_policies WHERE workspace_id=(result->>'workspaceId')::uuid;
 SELECT * INTO c FROM public.meeting_processing_consents WHERE session_id=sid AND user_id=public.vaartiva_registered_user_id() AND purpose='PUBLIC_AI_CONTEXT' ORDER BY sequence DESC LIMIT 1;
 RETURN jsonb_build_object('meetingId',result->'meetingId','sessionId',sid,'policyVersion',COALESCE(p.version,'UNAVAILABLE'),
 'notice',COALESCE(p.notice,'Public transcript context is disabled.'),'allowed',COALESCE(p.transcript_ai_context_allowed AND p.public_ai_allowed,false),
 'enabled',COALESCE(p.transcript_ai_context_allowed,false),'canManage',false,
 'decision',CASE WHEN c.policy_version IS DISTINCT FROM p.version THEN 'UNKNOWN' ELSE COALESCE(c.decision,'UNKNOWN') END,'revision',COALESCE(c.sequence,0)::text);
END $$;

CREATE FUNCTION public.vaartiva_ai_end() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF NEW.ended_at IS NOT NULL AND OLD.ended_at IS NULL THEN
 UPDATE public.meeting_ai_sessions SET status='STOPPED',lease_until=clock_timestamp() WHERE session_id=NEW.id;
 UPDATE public.meeting_ai_interactions SET status='CANCELLED',updated_at=clock_timestamp() WHERE session_id=NEW.id AND status IN ('QUEUED','GENERATING');
 END IF; RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_ai_enqueue(sid uuid, rid uuid, question text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE s public.meeting_media_sessions; a public.meeting_ai_sessions; prior public.meeting_ai_interactions; age integer;
BEGIN
 SELECT * INTO s FROM public.meeting_media_sessions WHERE id=sid FOR UPDATE;
 IF s.id IS NULL OR public.vaartiva_meeting_role(s.meeting_id) IS NULL THEN RAISE EXCEPTION 'AI unavailable' USING ERRCODE='42501'; END IF;
 SELECT * INTO prior FROM public.meeting_ai_interactions WHERE id=rid;
 IF FOUND THEN
 IF prior.session_id<>sid OR prior.requester_id<>public.vaartiva_registered_user_id() OR prior.prompt<>question THEN RAISE EXCEPTION 'Request conflict' USING ERRCODE='55000'; END IF;
 RETURN rid;
 END IF;
 SELECT * INTO a FROM public.meeting_ai_sessions WHERE session_id=sid;
 SELECT public_ai_max_age_seconds INTO age FROM public.knowledge_governance_policies WHERE workspace_id=s.workspace_id AND public_ai_allowed AND version=a.policy_version;
 IF s.ended_at IS NOT NULL OR a.status IS DISTINCT FROM 'CONNECTED' OR a.lease_until<=clock_timestamp() OR age IS NULL THEN RAISE EXCEPTION 'AI unavailable' USING ERRCODE='55000'; END IF;
 IF rid IS NULL OR question IS NULL OR octet_length(question)>8000 OR length(btrim(question))=0 OR length(question)>2000 OR question ~ '[\x01-\x08\x0B\x0C\x0E-\x1F\x7F]' THEN RAISE EXCEPTION 'Invalid question' USING ERRCODE='22023'; END IF;
 IF (SELECT count(*) FROM public.meeting_ai_interactions WHERE session_id=sid AND status IN ('QUEUED','GENERATING'))>=4 OR (SELECT count(*) FROM public.meeting_ai_interactions WHERE session_id=sid)>=1200 THEN RAISE EXCEPTION 'AI queue full' USING ERRCODE='54000'; END IF;
 INSERT INTO public.meeting_ai_interactions(id,session_id,requester_id,prompt,status,generation,retain_until) VALUES(rid,sid,public.vaartiva_registered_user_id(),question,'QUEUED',a.generation,clock_timestamp()+make_interval(secs=>age));
 INSERT INTO public.access_audits(workspace_id,meeting_id,actor_user_id,action,target_type,target_id,request_id) VALUES(s.workspace_id,s.meeting_id,public.vaartiva_registered_user_id(),'ai.invoked','ai_interaction',rid,rid);
 RETURN rid;
END $$;

CREATE FUNCTION public.vaartiva_ai_enqueue_voice(sid uuid, rid uuid, q text, voice boolean) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE prior public.meeting_ai_interactions; result uuid;
BEGIN
 PERFORM id FROM public.meeting_media_sessions WHERE id=sid FOR UPDATE;
 SELECT * INTO prior FROM public.meeting_ai_interactions WHERE id=rid;
 IF FOUND AND prior.voice_requested IS DISTINCT FROM voice THEN RAISE EXCEPTION 'Request mode conflict' USING ERRCODE='55000';END IF;
 IF voice IS NULL THEN RAISE EXCEPTION 'Request mode required' USING ERRCODE='22023';END IF;
 IF prior.id IS NULL AND (SELECT count(*) FROM public.meeting_ai_interactions WHERE session_id=sid AND status IN ('QUEUED','GENERATING','SPEAKING'))>=4 THEN RAISE EXCEPTION 'AI queue full' USING ERRCODE='54000';END IF;
 result:=public.vaartiva_ai_enqueue(sid,rid,q);
 IF voice AND NOT EXISTS(SELECT 1 FROM public.meeting_ai_sessions a JOIN public.meeting_media_sessions s ON s.id=a.session_id JOIN public.knowledge_governance_policies p ON p.workspace_id=s.workspace_id WHERE a.session_id=sid AND a.speech_enabled AND p.public_ai_voice_allowed) THEN RAISE EXCEPTION 'Speech disabled' USING ERRCODE='55000';END IF;
 IF prior.id IS NULL THEN UPDATE public.meeting_ai_interactions SET voice_requested=voice WHERE id=rid;END IF;
 RETURN result;
END $$;

CREATE FUNCTION public.vaartiva_ai_facilitation_base_voice_gate(sid uuid, rid uuid, gen integer, dispatch uuid, owner uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT EXISTS(SELECT 1 FROM public.meeting_media_sessions s JOIN public.meeting_ai_sessions a ON a.session_id=s.id JOIN public.meeting_ai_interactions r ON r.session_id=s.id JOIN public.knowledge_governance_policies p ON p.workspace_id=s.workspace_id
 WHERE s.id=sid AND s.ended_at IS NULL AND r.id=rid AND r.generation=gen AND a.generation=gen AND a.dispatch_id=dispatch AND a.owner_token=owner AND a.status='CONNECTED' AND a.lease_until>clock_timestamp() AND a.speech_enabled AND r.voice_requested AND r.status IN ('GENERATING','SPEAKING','COMPLETED') AND r.invalidated_at IS NULL AND r.retain_until>clock_timestamp()
 AND EXISTS(SELECT 1 FROM public.meeting_participants mp JOIN public.workspace_members m ON m.id=mp.workspace_member_id AND m.removed_at IS NULL JOIN public.users u ON u.id=m.user_id AND u.lifecycle_state='ACTIVE' WHERE mp.meeting_id=s.meeting_id AND m.user_id=r.requester_id)
 AND p.public_ai_allowed AND p.public_ai_voice_allowed AND p.version=a.policy_version AND public.vaartiva_meeting_role(s.meeting_id) IN ('HOST','CO_HOST') AND public.vaartiva_ai_refs_current(sid,r.sources)
 AND NOT EXISTS(SELECT 1 FROM (
 SELECT m.user_id,NULL::uuid AS guest_id FROM public.meeting_participants mp JOIN public.workspace_members m ON m.id=mp.workspace_member_id AND m.removed_at IS NULL WHERE mp.meeting_id=s.meeting_id
 UNION SELECT ar.user_id,NULL::uuid FROM public.admission_requests ar WHERE ar.meeting_id=s.meeting_id AND ar.status='ADMITTED' AND ar.expires_at>clock_timestamp() AND ar.occurrence_id IS NOT DISTINCT FROM s.occurrence_id
 UNION SELECT NULL::uuid,g.id FROM public.guest_identities g WHERE g.meeting_id=s.meeting_id AND g.status='ADMITTED' AND g.expires_at>clock_timestamp() AND g.occurrence_id IS NOT DISTINCT FROM s.occurrence_id
 ) audience WHERE NOT COALESCE((SELECT c.decision='GRANTED' AND c.policy_version=p.version FROM public.meeting_processing_consents c WHERE c.session_id=sid AND c.purpose='AI_SPEECH' AND c.user_id IS NOT DISTINCT FROM audience.user_id AND c.guest_id IS NOT DISTINCT FROM audience.guest_id ORDER BY c.sequence DESC LIMIT 1),false)))
$$;

CREATE FUNCTION public.vaartiva_ai_facilitation_base_work(sid uuid, dispatch uuid, gen integer, owner uuid, rid uuid, op text, content text, refs jsonb, usage_data jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE s public.meeting_media_sessions;a public.meeting_ai_sessions;r public.meeting_ai_interactions;voiced boolean;
BEGIN
 SELECT * INTO s FROM public.meeting_media_sessions WHERE id=sid FOR UPDATE;
 SELECT * INTO a FROM public.meeting_ai_sessions WHERE session_id=sid;
 IF s.id IS NULL OR s.ended_at IS NOT NULL OR COALESCE(public.vaartiva_meeting_role(s.meeting_id)::text,'') NOT IN ('HOST','CO_HOST')
 OR a.dispatch_id IS DISTINCT FROM dispatch OR a.generation IS DISTINCT FROM gen OR owner IS NULL
 OR a.owner_token IS DISTINCT FROM owner OR a.status IS DISTINCT FROM 'CONNECTED' OR a.lease_until<=clock_timestamp()
 OR NOT EXISTS(SELECT 1 FROM public.knowledge_governance_policies p WHERE p.workspace_id=s.workspace_id AND p.public_ai_allowed AND p.version=a.policy_version)
 THEN RAISE EXCEPTION 'AI ownership lost' USING ERRCODE='55000'; END IF;
 UPDATE public.meeting_ai_interactions SET status='TIMED_OUT',failure_code='TURN_TIMEOUT',audio_state=CASE WHEN voice_requested THEN 'CANCELLED' ELSE audio_state END
 WHERE session_id=sid AND status IN ('QUEUED','GENERATING','SPEAKING') AND deadline_at<=clock_timestamp();
 IF op='claim' THEN
  IF EXISTS(SELECT 1 FROM public.meeting_ai_interactions WHERE session_id=sid AND status IN ('GENERATING','SPEAKING')) THEN RETURN NULL; END IF;
  SELECT * INTO r FROM public.meeting_ai_interactions WHERE session_id=sid AND status='QUEUED' AND generation=gen AND retain_until>clock_timestamp() ORDER BY created_at,id LIMIT 1;
  IF r.id IS NULL THEN RETURN NULL; END IF;
  UPDATE public.meeting_ai_interactions SET status='GENERATING',execution_stage='CONTEXT' WHERE id=r.id;
  RETURN jsonb_build_object('id',r.id,'prompt',r.prompt,'voiceRequested',r.voice_requested);
 END IF;
 SELECT * INTO r FROM public.meeting_ai_interactions WHERE id=rid AND session_id=sid;
 IF r.id IS NULL OR r.generation<>gen OR r.status NOT IN ('GENERATING','SPEAKING') OR r.retain_until<=clock_timestamp() THEN RETURN NULL; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.meeting_participants p JOIN public.workspace_members m ON m.id=p.workspace_member_id AND m.removed_at IS NULL JOIN public.users u ON u.id=m.user_id AND u.lifecycle_state='ACTIVE' WHERE p.meeting_id=s.meeting_id AND m.user_id=r.requester_id)
 THEN UPDATE public.meeting_ai_interactions SET status='FAILED',failure_code='AUTHORIZATION_CHANGED' WHERE id=rid;RETURN NULL; END IF;
 IF NOT public.vaartiva_ai_refs_current(sid,r.sources) THEN
  UPDATE public.meeting_ai_interactions SET status='FAILED',failure_code='CONTEXT_UNAVAILABLE',invalidated_at=clock_timestamp() WHERE id=rid; RETURN NULL;
 END IF;
 IF r.status='SPEAKING' AND NOT public.vaartiva_ai_voice_gate(sid,rid,gen,dispatch,owner) THEN
 UPDATE public.meeting_ai_interactions SET status='COMPLETED',audio_state='UNAVAILABLE' WHERE id=rid;RETURN NULL;END IF;
 IF op='check' THEN RETURN jsonb_build_object('id',rid,'sources',r.sources); END IF;
 IF r.status='SPEAKING' THEN RETURN NULL; END IF;
 IF op='context' THEN
  IF NOT public.vaartiva_ai_refs_current(sid,refs) THEN UPDATE public.meeting_ai_interactions SET status='FAILED',failure_code='CONTEXT_UNAVAILABLE' WHERE id=rid;RETURN NULL; END IF;
  UPDATE public.meeting_ai_interactions SET sources=refs,context_metadata=COALESCE(usage_data,'{}'::jsonb),execution_stage='LLM' WHERE id=rid;RETURN jsonb_build_object('id',rid);
 ELSIF op='complete' AND content IS NOT NULL AND length(btrim(content))>0 AND octet_length(content)<=32000 THEN
  IF left(content,length(COALESCE(r.response,'')))<>COALESCE(r.response,'') THEN RAISE EXCEPTION 'Final text conflicts with committed output' USING ERRCODE='22023';END IF;
  voiced:=r.voice_requested AND r.audio_state NOT IN ('FAILED','UNAVAILABLE','CANCELLED') AND r.published_characters<length(content) AND public.vaartiva_ai_voice_gate(sid,rid,gen,dispatch,owner);
  UPDATE public.meeting_ai_interactions SET response=content,status=CASE WHEN voiced THEN 'SPEAKING' ELSE 'COMPLETED' END,
   execution_stage=CASE WHEN voiced THEN 'TTS' ELSE 'DONE' END,
   audio_state=CASE WHEN voiced THEN 'READY' WHEN r.audio_state IN ('FAILED','UNAVAILABLE','CANCELLED') THEN r.audio_state WHEN r.published_characters=length(content) AND r.published_characters>0 THEN 'COMPLETED' WHEN voice_requested THEN 'UNAVAILABLE' ELSE 'NONE' END,
   usage=CASE WHEN voiced AND jsonb_array_length(r.stream_segments)=0 THEN COALESCE(usage_data,'{}'::jsonb)||jsonb_build_object('ttsRequestedCharacters',length(content)) ELSE usage_data END WHERE id=rid;
 ELSIF op='fail' THEN
  UPDATE public.meeting_ai_interactions SET status='FAILED',response=NULL,failure_code='GENERATION_FAILED' WHERE id=rid;
 ELSE RAISE EXCEPTION 'Invalid completion' USING ERRCODE='22023'; END IF;
 INSERT INTO public.access_audits(workspace_id,meeting_id,actor_user_id,action,target_type,target_id,request_id,resulting_value)
 VALUES(s.workspace_id,s.meeting_id,public.vaartiva_registered_user_id(),'ai.request.settled','ai_interaction',rid,rid,CASE WHEN op='complete' THEN 'COMPLETED' ELSE 'FAILED' END);
 RETURN jsonb_build_object('id',rid)||CASE WHEN voiced THEN '{"speak":true}'::jsonb ELSE '{}'::jsonb END;
END $$;

CREATE FUNCTION public.vaartiva_ai_failure(sid uuid, dispatch uuid, gen integer, owner uuid, rid uuid, code text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF code NOT IN ('LLM_FIRST_TOKEN_TIMEOUT','LLM_INACTIVITY_TIMEOUT','LLM_TIMEOUT','TTS_FIRST_AUDIO_TIMEOUT','TTS_INACTIVITY_TIMEOUT','AUDIO_TIMEOUT','TURN_TIMEOUT','PROVIDER_RATE_LIMITED','PROVIDER_UNAVAILABLE','INVALID_PROVIDER_RESPONSE','CONTEXT_UNAVAILABLE','EXECUTION_FAILED','HUMAN_TURN','BUDGET_EXHAUSTED') OR code IS NULL
 THEN RAISE EXCEPTION 'Invalid failure code' USING ERRCODE='22023';END IF;
 IF public.vaartiva_ai_work(sid,dispatch,gen,owner,rid,'check',NULL,'[]',NULL) IS NULL THEN RETURN false;END IF;
 UPDATE public.meeting_ai_interactions SET status=CASE WHEN code LIKE '%TIMEOUT' THEN 'TIMED_OUT' ELSE 'FAILED' END,
 response=NULL,failure_code=code WHERE id=rid AND session_id=sid AND status='GENERATING';RETURN FOUND;
END $$;

CREATE FUNCTION public.vaartiva_ai_floor_base_voice_control(sid uuid, rid uuid, gen integer, dispatch uuid, owner uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT EXISTS(SELECT 1 FROM public.meeting_ai_sessions a JOIN public.meeting_media_sessions s ON s.id=a.session_id JOIN public.meeting_ai_interactions r ON r.session_id=a.session_id WHERE a.session_id=sid AND r.id=rid AND r.generation=gen AND a.generation=gen AND a.dispatch_id=dispatch AND a.owner_token=owner AND public.vaartiva_meeting_role(s.meeting_id) IN ('HOST','CO_HOST')) AND NOT EXISTS(SELECT 1 FROM public.meeting_ai_interactions WHERE session_id=sid AND status='SPEAKING' AND id<>rid)
$$;

CREATE FUNCTION public.vaartiva_ai_floor_base_work(sid uuid, dispatch uuid, gen integer, owner uuid, rid uuid, op text, content text, refs jsonb, usage_data jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE a public.meeting_ai_sessions;r public.meeting_ai_interactions;result jsonb;now_time timestamptz:=clock_timestamp();
BEGIN
 PERFORM id FROM public.meeting_media_sessions WHERE id=sid FOR UPDATE;
 SELECT * INTO a FROM public.meeting_ai_sessions WHERE session_id=sid;
 IF a.owner_token IS DISTINCT FROM owner OR a.dispatch_id IS DISTINCT FROM dispatch OR a.generation IS DISTINCT FROM gen OR a.status<>'CONNECTED' OR a.lease_until<=now_time THEN RAISE EXCEPTION 'Ownership lost' USING ERRCODE='55000';END IF;
 IF a.floor_request_id IS NOT NULL THEN
  SELECT * INTO r FROM public.meeting_ai_interactions WHERE id=a.floor_request_id;
  IF r.status NOT IN ('GENERATING','SPEAKING') OR r.id IS NULL OR a.floor_lease_until<=now_time THEN
   UPDATE public.meeting_ai_interactions SET status='CANCELLED',audio_state='CANCELLED',response=NULL WHERE id=a.floor_request_id AND status IN ('GENERATING','SPEAKING');
   UPDATE public.meeting_ai_sessions SET floor_request_id=NULL,floor_lease_until=NULL,floor_release_after=now_time+interval '1 second' WHERE session_id=sid;
   a.floor_release_after:=now_time+interval '1 second';
  ELSIF rid=a.floor_request_id THEN
   UPDATE public.meeting_ai_sessions SET floor_lease_until=least(a.lease_until,r.deadline_at) WHERE session_id=sid;
  END IF;
 END IF;
 IF op='claim' AND a.floor_release_after>now_time THEN RETURN NULL;END IF;
 IF rid IS NOT NULL THEN
  SELECT * INTO r FROM public.meeting_ai_interactions WHERE id=rid AND session_id=sid;
  IF r.agent_instance_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.meeting_agent_instances i WHERE i.id=r.agent_instance_id AND i.status='AVAILABLE' AND i.visibility='PUBLIC') THEN
   UPDATE public.meeting_ai_interactions SET status='CANCELLED',audio_state='CANCELLED',response=NULL WHERE id=rid AND status IN ('QUEUED','GENERATING','SPEAKING');RETURN NULL;
  END IF;
 END IF;
 result:=public.vaartiva_ai_multi_base_work(sid,dispatch,gen,owner,rid,op,content,refs,usage_data);
 IF op='claim' AND result IS NOT NULL THEN
  SELECT * INTO r FROM public.meeting_ai_interactions WHERE id=(result->>'id')::uuid;
  IF r.agent_instance_id IS NOT NULL THEN
   IF NOT EXISTS(SELECT 1 FROM public.meeting_agent_instances WHERE id=r.agent_instance_id AND status='AVAILABLE' AND visibility='PUBLIC') THEN UPDATE public.meeting_ai_interactions SET status='CANCELLED',audio_state='CANCELLED',response=NULL WHERE id=r.id;RETURN NULL;END IF;
   UPDATE public.meeting_ai_sessions SET floor_generation=floor_generation+1,floor_request_id=r.id,floor_lease_until=least(lease_until,r.deadline_at),floor_release_after=NULL WHERE session_id=sid RETURNING * INTO a;
   UPDATE public.meeting_ai_interactions SET floor_generation=a.floor_generation WHERE id=r.id;
   RETURN result||jsonb_build_object('agentInstanceId',r.agent_instance_id,'floorGeneration',a.floor_generation);
  END IF;
 END IF;
 RETURN result;
END $$;

CREATE FUNCTION public.vaartiva_ai_heartbeat(sid uuid, dispatch uuid, gen integer, owner uuid, connected boolean) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE s public.meeting_media_sessions; a public.meeting_ai_sessions;
BEGIN
 SELECT * INTO s FROM public.meeting_media_sessions WHERE id=sid FOR UPDATE;
 SELECT * INTO a FROM public.meeting_ai_sessions WHERE session_id=sid FOR UPDATE;
 IF s.id IS NULL OR s.ended_at IS NOT NULL OR COALESCE(public.vaartiva_meeting_role(s.meeting_id)::text,'') NOT IN ('HOST','CO_HOST')
 OR a.dispatch_id IS DISTINCT FROM dispatch OR a.generation IS DISTINCT FROM gen OR owner IS NULL
 OR NOT EXISTS(SELECT 1 FROM public.knowledge_governance_policies p WHERE p.workspace_id=s.workspace_id AND p.public_ai_allowed AND p.version=a.policy_version AND p.public_ai_provider_id=a.provider_id)
 OR NOT (a.status='REQUESTED' AND NOT connected AND a.owner_token IS NULL AND a.updated_at>clock_timestamp()-interval '15 seconds'
 OR a.status IN ('DISPATCHING','CONNECTED') AND a.owner_token=owner AND a.lease_until>clock_timestamp())
 THEN RAISE EXCEPTION 'AI ownership lost' USING ERRCODE='55000'; END IF;
 UPDATE public.meeting_ai_sessions SET owner_token=owner,status=CASE WHEN connected THEN 'CONNECTED' ELSE 'DISPATCHING' END,lease_until=clock_timestamp()+interval '2 seconds',updated_at=clock_timestamp() WHERE session_id=sid;
 RETURN public.vaartiva_ai_view(sid)||jsonb_build_object('validForMs',2000);
END $$;

CREATE FUNCTION public.vaartiva_ai_history(sid uuid, before_time timestamp with time zone, before_id uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE result jsonb;
BEGIN
 result:=public.vaartiva_ai_history_before_turns(sid,before_time,before_id);
 RETURN COALESCE((SELECT jsonb_agg(value||jsonb_build_object('schemaVersion',1,'sessionId',sid,'meetingId',s.meeting_id,
 'generation',r.generation,'identity','ai_'||sid::text||'_'||r.generation::text,'version',r.state_version::text,
 'updatedAt',r.updated_at,'responseRevision',r.response_revision,'executionStage',r.execution_stage,
 'publishedCharacters',CASE WHEN r.invalidated_at IS NULL AND public.vaartiva_ai_refs_current(sid,r.sources) THEN r.published_characters ELSE 0 END,'context',CASE WHEN r.invalidated_at IS NULL AND public.vaartiva_ai_refs_current(sid,r.sources) THEN r.context_metadata ELSE '{}'::jsonb END,'segments',CASE WHEN r.invalidated_at IS NULL AND public.vaartiva_ai_refs_current(sid,r.sources) THEN r.stream_segments ELSE '[]'::jsonb END,
 'status',CASE WHEN r.status IN ('QUEUED','GENERATING','SPEAKING') AND r.deadline_at<=clock_timestamp() THEN 'TIMED_OUT' ELSE value->>'status' END,
 'failureCode',CASE WHEN r.status IN ('QUEUED','GENERATING','SPEAKING') AND r.deadline_at<=clock_timestamp() THEN 'TURN_TIMEOUT' ELSE value->>'failureCode' END,
 'response',CASE WHEN r.status IN ('QUEUED','GENERATING','SPEAKING') AND r.deadline_at<=clock_timestamp() THEN NULL::jsonb ELSE value->'response' END) ORDER BY n)
 FROM jsonb_array_elements(result) WITH ORDINALITY e(value,n) JOIN public.meeting_ai_interactions r ON r.id=(value->>'id')::uuid JOIN public.meeting_media_sessions s ON s.id=r.session_id),'[]'::jsonb);
END $$;

CREATE FUNCTION public.vaartiva_ai_history_before_turns(sid uuid, before_time timestamp with time zone, before_id uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE result jsonb;
BEGIN
 result:=public.vaartiva_ai_text_history(sid,before_time,before_id);
 RETURN COALESCE((SELECT jsonb_agg(value||jsonb_build_object(
 'voiceRequested',r.voice_requested,
 'response',CASE WHEN value->>'status' IN ('FAILED','CANCELLED') AND r.audio_state='NONE' THEN NULL::jsonb ELSE value->'response' END,
 'status',CASE WHEN r.status='SPEAKING' AND NOT live.allowed THEN 'COMPLETED' ELSE value->>'status' END,
 'audioState',CASE WHEN r.status='SPEAKING' AND NOT live.allowed THEN 'UNAVAILABLE' ELSE r.audio_state END) ORDER BY n)
 FROM jsonb_array_elements(result) WITH ORDINALITY e(value,n)
 JOIN public.meeting_ai_interactions r ON r.id=(value->>'id')::uuid
 CROSS JOIN LATERAL (SELECT EXISTS(SELECT 1 FROM public.meeting_ai_sessions a JOIN public.meeting_media_sessions ms ON ms.id=a.session_id JOIN public.knowledge_governance_policies p ON p.workspace_id=ms.workspace_id WHERE a.session_id=sid AND a.generation=r.generation AND a.status='CONNECTED' AND a.lease_until>clock_timestamp() AND a.speech_enabled AND p.public_ai_allowed AND p.public_ai_voice_allowed AND p.version=a.policy_version) AS allowed) live),'[]'::jsonb);
END $$;

CREATE FUNCTION public.vaartiva_ai_latest(mid uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE sid uuid;
BEGIN
 IF public.vaartiva_meeting_role(mid) IS NULL THEN RAISE EXCEPTION 'AI unavailable' USING ERRCODE='42501'; END IF;
 SELECT id INTO sid FROM public.meeting_media_sessions WHERE meeting_id=mid ORDER BY started_at DESC,id DESC LIMIT 1;
 IF sid IS NULL THEN RETURN NULL; END IF;
 RETURN public.vaartiva_ai_view(sid);
END $$;

CREATE FUNCTION public.vaartiva_ai_multi_base_voice_gate(sid uuid, rid uuid, gen integer, dispatch uuid, owner uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT public.vaartiva_ai_facilitation_base_voice_gate(sid,rid,gen,dispatch,owner) AND public.vaartiva_facilitation_current(sid,rid)
$$;

CREATE FUNCTION public.vaartiva_ai_multi_base_work(sid uuid, dispatch uuid, gen integer, owner uuid, rid uuid, op text, content text, refs jsonb, usage_data jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE result jsonb;r public.meeting_ai_interactions;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.meeting_ai_sessions a JOIN public.meeting_media_sessions s ON s.id=a.session_id WHERE a.session_id=sid AND a.generation=gen AND a.dispatch_id=dispatch AND a.owner_token=owner AND a.status='CONNECTED' AND a.lease_until>clock_timestamp() AND s.ended_at IS NULL AND public.vaartiva_meeting_role(s.meeting_id) IN ('HOST','CO_HOST')) THEN RAISE EXCEPTION 'Ownership lost' USING ERRCODE='55000';END IF;
 IF rid IS NOT NULL AND NOT public.vaartiva_facilitation_current(sid,rid) THEN
  UPDATE public.meeting_ai_interactions SET status='CANCELLED',audio_state='CANCELLED',response=NULL WHERE id=rid AND session_id=sid AND status IN ('QUEUED','GENERATING','SPEAKING');RETURN NULL;
 END IF;
 IF op='claim' AND EXISTS(SELECT 1 FROM public.meeting_ai_interactions WHERE session_id=sid AND status='QUEUED' AND invocation_kind<>'PROACTIVE') THEN
  UPDATE public.meeting_ai_interactions SET status='CANCELLED',audio_state='CANCELLED',response=NULL WHERE session_id=sid AND status='QUEUED' AND invocation_kind='PROACTIVE';
 END IF;
 result:=public.vaartiva_ai_facilitation_base_work(sid,dispatch,gen,owner,rid,op,content,refs,usage_data);
 IF op='claim' AND result IS NOT NULL THEN
  SELECT * INTO r FROM public.meeting_ai_interactions WHERE id=(result->>'id')::uuid;
  IF NOT public.vaartiva_facilitation_current(sid,r.id) THEN UPDATE public.meeting_ai_interactions SET status='CANCELLED',audio_state='CANCELLED',response=NULL WHERE id=r.id;RETURN NULL;END IF;
  IF r.invocation_kind='PROACTIVE' THEN RETURN result||jsonb_build_object('deterministicText',r.prompt,'invocationKind',r.invocation_kind);END IF;
  IF r.invocation_kind='KEYWORD' THEN RETURN result||jsonb_build_object('invocationKind',r.invocation_kind);END IF;
 END IF;
 RETURN result;
END $$;

CREATE FUNCTION public.vaartiva_ai_partial(sid uuid, dispatch uuid, gen integer, owner uuid, rid uuid, revision integer, content text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE current jsonb;r public.meeting_ai_interactions;
BEGIN
 current:=public.vaartiva_ai_work(sid,dispatch,gen,owner,rid,'check',NULL,'[]'::jsonb,NULL);
 IF current IS NULL THEN RETURN false;END IF;
 SELECT * INTO r FROM public.meeting_ai_interactions WHERE id=rid AND session_id=sid;
 IF r.status<>'GENERATING' OR NOT public.vaartiva_ai_refs_current(sid,r.sources) THEN RETURN false;END IF;
 IF revision IS NULL OR revision<1 OR revision>1024 OR content IS NULL OR octet_length(content)>32000 OR length(btrim(content))=0 OR content ~ '[\x01-\x08\x0B\x0C\x0E-\x1F\x7F]' THEN RAISE EXCEPTION 'Invalid response fragment' USING ERRCODE='22023';END IF;
 IF revision=r.response_revision THEN RETURN content IS NOT DISTINCT FROM r.response;END IF;
 IF revision<>r.response_revision+1 OR left(content,length(COALESCE(r.response,'')))<>COALESCE(r.response,'') THEN RETURN false;END IF;
 UPDATE public.meeting_ai_interactions SET response=content,response_revision=revision,updated_at=clock_timestamp() WHERE id=rid;RETURN true;
END $$;

CREATE FUNCTION public.vaartiva_ai_policy_metadata() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF TG_OP='INSERT' THEN
  NEW.revision:=1;
  IF NEW.approval_scope='{}'::jsonb THEN NEW.approval_scope:=public.vaartiva_ai_preferences(NEW); END IF;
 ELSE NEW.revision:=OLD.revision+1;
 END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_ai_preferences(p public.knowledge_governance_policies) RETURNS jsonb
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT jsonb_build_object(
 'publicAiAllowed',p.public_ai_allowed,
 'publicAiVoiceAllowed',p.public_ai_voice_allowed,
 'liveTranscriptionAllowed',p.live_transcription_allowed,
 'selectiveTranscriptionAllowed',p.selective_transcription_allowed,
 'transcriptAiContextAllowed',p.transcript_ai_context_allowed,
 'transcriptIndexingAllowed',p.transcript_indexing_allowed,
 'keywordActivationAllowed',p.keyword_activation_allowed,
 'proactiveFacilitationAllowed',p.proactive_facilitation_allowed,
 'personalMemoryAllowed',p.personal_memory_allowed,
 'organizationMemoryAllowed',p.organization_memory_allowed,
 'publicAiMaxAgeSeconds',p.public_ai_max_age_seconds,
 'transcriptionMaxAgeSeconds',p.transcription_max_age_seconds,
 'transcriptMaxAgeSeconds',p.transcript_max_age_seconds,
 'memoryMaxAgeSeconds',p.memory_max_age_seconds)
$$;

CREATE FUNCTION public.vaartiva_ai_presence(mid uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE sid uuid; a public.meeting_ai_sessions;
BEGIN
 SELECT session_id INTO sid FROM public.vaartiva_media_credential_state(mid);
 IF sid IS NULL THEN RAISE EXCEPTION 'Presence unavailable' USING ERRCODE='42501'; END IF;
 SELECT * INTO a FROM public.meeting_ai_sessions WHERE session_id=sid;
 RETURN jsonb_build_object('identity',CASE WHEN a.session_id IS NULL THEN NULL ELSE 'ai_'||sid::text||'_'||a.generation::text END,
 'connected',COALESCE(a.status='CONNECTED' AND a.lease_until>clock_timestamp(),false));
END $$;

CREATE FUNCTION public.vaartiva_ai_refs_current(sid uuid, refs jsonb) RETURNS boolean
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE ref jsonb;doc uuid;
BEGIN
 IF refs IS NULL OR jsonb_typeof(refs)<>'array' OR jsonb_array_length(refs)>4 THEN RETURN false;END IF;
 FOR ref IN SELECT value FROM jsonb_array_elements(refs) LOOP
  IF ref->>'type'='DOCUMENT_VERSION' THEN doc:=(ref->>'documentId')::uuid;
  ELSIF ref->>'type'='TRANSCRIPT_SEGMENT' THEN
   SELECT t.document_id INTO doc FROM public.transcript_segments t JOIN public.transcript_segment_revisions r ON r.segment_id=t.id
   JOIN public.meeting_media_sessions s ON s.id=t.session_id WHERE t.id=(ref->>'segmentId')::uuid AND t.session_id=sid
   AND t.session_id=(ref->>'sessionId')::uuid AND t.meeting_id=(ref->>'meetingId')::uuid
   AND s.occurrence_id IS NOT DISTINCT FROM (ref->>'occurrenceId')::uuid AND r.revision=(ref->>'revision')::integer AND r.version_id=(ref->'citation'->>'versionId')::uuid;
  ELSE RETURN false;END IF;
  IF doc IS NULL OR NOT public.vaartiva_public_ai_source(sid,doc,(ref->'citation'->>'versionId')::uuid,(ref->'citation'->>'runId')::uuid) THEN RETURN false;END IF;
 END LOOP;RETURN true;
END $$;

CREATE FUNCTION public.vaartiva_ai_removed(sid uuid, gen integer, dispatch uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 PERFORM id FROM public.meeting_media_sessions WHERE id=sid FOR UPDATE;
 IF NOT EXISTS(SELECT 1 FROM public.meeting_media_sessions s WHERE s.id=sid AND public.vaartiva_meeting_role(s.meeting_id) IN ('HOST','CO_HOST')) THEN RAISE EXCEPTION 'Assistant unavailable' USING ERRCODE='42501';END IF;
 UPDATE public.meeting_ai_sessions SET status='STOPPED',updated_at=clock_timestamp() WHERE session_id=sid AND generation=gen AND dispatch_id=dispatch AND status='STOPPING';RETURN FOUND;
END $$;

CREATE FUNCTION public.vaartiva_ai_retention(batch integer) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 UPDATE public.meeting_ai_interactions r SET status='COMPLETED',audio_state='UNAVAILABLE',updated_at=clock_timestamp() WHERE status='SPEAKING' AND NOT EXISTS(SELECT 1 FROM public.meeting_ai_sessions a WHERE a.session_id=r.session_id AND a.generation=r.generation AND a.status='CONNECTED' AND a.lease_until>clock_timestamp());
 RETURN public.vaartiva_ai_text_retention(batch);
END $$;

CREATE FUNCTION public.vaartiva_ai_segment(sid uuid, dispatch uuid, gen integer, owner uuid, rid uuid, seq integer, t0 integer, t1 integer, published boolean) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE r public.meeting_ai_interactions;previous jsonb;entry jsonb;
BEGIN
 IF seq IS NULL OR seq<0 OR seq>=64 OR t0 IS NULL OR t1 IS NULL OR t0<0 OR t1<=t0 OR t1-t0>1000 OR published IS NULL THEN RAISE EXCEPTION 'Invalid stream segment' USING ERRCODE='22023';END IF;
 IF public.vaartiva_ai_work(sid,dispatch,gen,owner,rid,'check',NULL,'[]',NULL) IS NULL THEN RETURN false;END IF;
 SELECT * INTO r FROM public.meeting_ai_interactions WHERE id=rid AND session_id=sid;
 IF NOT public.vaartiva_ai_voice_gate(sid,rid,gen,dispatch,owner) OR r.audio_state IN ('FAILED','UNAVAILABLE','CANCELLED') OR r.response IS NULL OR t1>length(r.response) THEN RETURN false;END IF;
 previous:=r.stream_segments->seq;
 IF previous IS NOT NULL THEN
  IF (previous->>'start')::integer<>t0 OR (previous->>'end')::integer<>t1 THEN RETURN false;END IF;
  IF NOT published OR previous->>'audioState'='PUBLISHED' THEN RETURN true;END IF;
  IF r.published_characters<>t0 OR r.audio_state<>'SPEAKING' THEN RETURN false;END IF;
  UPDATE public.meeting_ai_interactions SET stream_segments=jsonb_set(stream_segments,ARRAY[seq::text,'audioState'],'"PUBLISHED"'),published_characters=t1 WHERE id=rid;
  RETURN true;
 END IF;
 IF published OR seq<>jsonb_array_length(r.stream_segments) OR (seq=0 AND t0<>0) OR (seq>0 AND (r.stream_segments->(seq-1)->>'end')::integer<>t0) THEN RETURN false;END IF;
 entry:=jsonb_build_object('sequence',seq,'start',t0,'end',t1,'audioState','COMMITTED');
 UPDATE public.meeting_ai_interactions SET stream_segments=stream_segments||jsonb_build_array(entry),audio_state='READY' WHERE id=rid;
 RETURN true;
END $$;

CREATE FUNCTION public.vaartiva_ai_set_speech(sid uuid, enabled boolean) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE s public.meeting_media_sessions;
BEGIN
 SELECT * INTO s FROM public.meeting_media_sessions WHERE id=sid FOR UPDATE;
 IF s.id IS NULL OR s.ended_at IS NOT NULL OR COALESCE(public.vaartiva_meeting_role(s.meeting_id)::text,'') NOT IN ('HOST','CO_HOST') THEN RAISE EXCEPTION 'Speech unavailable' USING ERRCODE='42501';END IF;
 IF enabled IS NULL OR enabled AND NOT EXISTS(SELECT 1 FROM public.knowledge_governance_policies WHERE workspace_id=s.workspace_id AND public_ai_voice_allowed) THEN RAISE EXCEPTION 'Speech policy required' USING ERRCODE='55000';END IF;
 UPDATE public.meeting_ai_sessions SET speech_enabled=enabled WHERE session_id=sid;
 INSERT INTO public.access_audits(workspace_id,meeting_id,actor_user_id,action,target_type,target_id,request_id,resulting_value) VALUES(s.workspace_id,s.meeting_id,public.vaartiva_registered_user_id(),'ai.speech.enabled','meeting_media_session',sid,gen_random_uuid(),enabled::text);
 RETURN true;
END $$;

CREATE FUNCTION public.vaartiva_ai_source_deleted() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL THEN
 UPDATE public.meeting_ai_interactions r SET response=CASE WHEN EXISTS(SELECT 1 FROM public.retention_holds h WHERE h.category='AI_INTERACTION' AND h.resource_id=r.id AND h.released_at IS NULL) THEN r.response ELSE NULL END,
 status=CASE WHEN r.status IN ('QUEUED','GENERATING','SPEAKING') THEN 'FAILED' ELSE r.status END,
 invalidated_at=clock_timestamp(),failure_code='CONTEXT_UNAVAILABLE'
 WHERE r.sources @> jsonb_build_array(jsonb_build_object('documentId',NEW.id)) OR EXISTS(
 SELECT 1 FROM jsonb_array_elements(r.sources) ref JOIN public.transcript_segment_revisions tr ON tr.version_id=(ref->'citation'->>'versionId')::uuid
 WHERE ref->>'type'='TRANSCRIPT_SEGMENT' AND tr.document_id=NEW.id);
 END IF;RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_ai_speech_decide(sid uuid, d text, v text, rid uuid, expected bigint) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE s public.meeting_media_sessions;c public.meeting_processing_consents;prior public.meeting_processing_consents;u uuid:=public.vaartiva_registered_user_id();g uuid:=public.vaartiva_guest_id();
BEGIN
 SELECT * INTO s FROM public.meeting_media_sessions WHERE id=sid FOR UPDATE;
 PERFORM public.vaartiva_ai_speech_status(sid);
 IF s.ended_at IS NOT NULL OR d IS NULL OR d NOT IN ('GRANTED','DENIED','WITHDRAWN') OR rid IS NULL OR expected IS NULL OR expected<0 THEN RAISE EXCEPTION 'Invalid speech consent' USING ERRCODE='22023';END IF;
 SELECT * INTO prior FROM public.meeting_processing_consents WHERE session_id=sid AND user_id IS NOT DISTINCT FROM u AND guest_id IS NOT DISTINCT FROM g AND request_id=rid;
 IF FOUND THEN IF (prior.purpose,prior.decision,prior.policy_version) IS DISTINCT FROM('AI_SPEECH',d,v) THEN RAISE EXCEPTION 'Consent conflict' USING ERRCODE='55000';END IF;RETURN public.vaartiva_ai_speech_status(sid);END IF;
 SELECT * INTO c FROM public.meeting_processing_consents WHERE session_id=sid AND purpose='AI_SPEECH' AND user_id IS NOT DISTINCT FROM u AND guest_id IS NOT DISTINCT FROM g ORDER BY sequence DESC LIMIT 1;
 IF COALESCE(c.sequence,0)<>expected THEN RAISE EXCEPTION 'Consent changed' USING ERRCODE='40001';END IF;
 IF d='WITHDRAWN' AND c.decision IS DISTINCT FROM 'GRANTED' THEN RAISE EXCEPTION 'No speech grant' USING ERRCODE='55000';END IF;
 IF d='GRANTED' AND NOT EXISTS(SELECT 1 FROM public.knowledge_governance_policies p WHERE p.workspace_id=s.workspace_id AND p.version=v AND p.public_ai_voice_allowed) THEN RAISE EXCEPTION 'Approved voice policy required' USING ERRCODE='55000';END IF;
 INSERT INTO public.meeting_processing_consents(session_id,user_id,guest_id,purpose,decision,policy_version,request_id) VALUES(sid,u,g,'AI_SPEECH',d,v,rid);
 INSERT INTO public.access_audits(workspace_id,meeting_id,actor_user_id,actor_guest_id,action,target_type,target_id,request_id,resulting_value) VALUES(s.workspace_id,s.meeting_id,u,g,'ai.speech.consent','meeting_media_session',sid,rid,d);
 RETURN public.vaartiva_ai_speech_status(sid);
END $$;

CREATE FUNCTION public.vaartiva_ai_speech_status(sid uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE s public.meeting_media_sessions;c public.meeting_processing_consents;p public.knowledge_governance_policies;
BEGIN
 SELECT * INTO s FROM public.meeting_media_sessions WHERE id=sid;
 IF public.vaartiva_meeting_role(s.meeting_id) IS NULL AND NOT EXISTS(SELECT 1 FROM public.vaartiva_media_credential_state(s.meeting_id) actor WHERE actor.session_id=sid) THEN RAISE EXCEPTION 'Speech unavailable' USING ERRCODE='42501';END IF;
 SELECT * INTO p FROM public.knowledge_governance_policies WHERE workspace_id=s.workspace_id;
 SELECT * INTO c FROM public.meeting_processing_consents WHERE session_id=sid AND purpose='AI_SPEECH' AND user_id IS NOT DISTINCT FROM public.vaartiva_registered_user_id() AND guest_id IS NOT DISTINCT FROM public.vaartiva_guest_id() ORDER BY sequence DESC LIMIT 1;
 RETURN jsonb_build_object('meetingId',s.meeting_id,'sessionId',sid,'policyVersion',COALESCE(p.version,'UNAVAILABLE'),'notice',COALESCE(p.notice,'Public AI speech is disabled.'),'allowed',COALESCE(p.public_ai_voice_allowed,false),'enabled',COALESCE((SELECT speech_enabled FROM public.meeting_ai_sessions WHERE session_id=sid),false),'canManage',COALESCE(public.vaartiva_meeting_role(s.meeting_id)::text,'') IN ('HOST','CO_HOST'),'decision',CASE WHEN c.decision='GRANTED' AND c.policy_version IS DISTINCT FROM p.version THEN 'UNKNOWN' ELSE COALESCE(c.decision,'UNKNOWN') END,'revision',COALESCE(c.sequence,0)::text);
END $$;

CREATE FUNCTION public.vaartiva_ai_text_cancel(sid uuid, rid uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE s public.meeting_media_sessions; changed boolean;
BEGIN
 SELECT * INTO s FROM public.meeting_media_sessions WHERE id=sid FOR UPDATE;
 IF s.id IS NULL OR public.vaartiva_meeting_role(s.meeting_id) IS NULL THEN RAISE EXCEPTION 'AI unavailable' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT 1 FROM public.meeting_ai_interactions WHERE id=rid AND session_id=sid AND requester_id<>public.vaartiva_registered_user_id()) AND public.vaartiva_meeting_role(s.meeting_id) NOT IN ('HOST','CO_HOST') THEN RAISE EXCEPTION 'Request unavailable' USING ERRCODE='42501'; END IF;
 UPDATE public.meeting_ai_interactions SET status='CANCELLED',response=NULL,updated_at=clock_timestamp() WHERE id=rid AND session_id=sid AND status IN ('QUEUED','GENERATING')
 AND (requester_id=public.vaartiva_registered_user_id() OR public.vaartiva_meeting_role(s.meeting_id) IN ('HOST','CO_HOST'));
 changed:=FOUND;
 IF changed THEN INSERT INTO public.access_audits(workspace_id,meeting_id,actor_user_id,action,target_type,target_id,request_id) VALUES(s.workspace_id,s.meeting_id,public.vaartiva_registered_user_id(),'ai.request.cancelled','ai_interaction',rid,rid); END IF;
 RETURN changed;
END $$;

CREATE FUNCTION public.vaartiva_ai_text_history(sid uuid, before_time timestamp with time zone, before_id uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 PERFORM public.vaartiva_ai_view(sid);
 RETURN COALESCE((SELECT jsonb_agg(row_to_json(page)) FROM (
 SELECT id,requester_id AS "requesterId",prompt,
 (requester_id=public.vaartiva_registered_user_id() OR EXISTS(SELECT 1 FROM public.meeting_media_sessions session WHERE session.id=sid AND public.vaartiva_meeting_role(session.meeting_id) IN ('HOST','CO_HOST'))) AS "canCancel",
 CASE WHEN invalidated_at IS NULL AND public.vaartiva_ai_refs_current(sid,sources) THEN response ELSE NULL END AS response,
 CASE WHEN status IN ('QUEUED','GENERATING') AND NOT EXISTS(SELECT 1 FROM public.meeting_ai_sessions a JOIN public.meeting_media_sessions ms ON ms.id=a.session_id JOIN public.knowledge_governance_policies policy ON policy.workspace_id=ms.workspace_id WHERE a.session_id=sid AND a.generation=meeting_ai_interactions.generation AND a.status='CONNECTED' AND a.lease_until>clock_timestamp() AND policy.public_ai_allowed AND policy.version=a.policy_version) THEN 'FAILED' ELSE status END AS status,
 CASE WHEN invalidated_at IS NULL AND public.vaartiva_ai_refs_current(sid,sources) THEN sources ELSE '[]'::jsonb END AS sources,
 usage,CASE WHEN invalidated_at IS NULL AND public.vaartiva_ai_refs_current(sid,sources) THEN failure_code ELSE 'CONTEXT_UNAVAILABLE' END AS "failureCode",created_at AS "createdAt"
 FROM public.meeting_ai_interactions WHERE session_id=sid AND retain_until>clock_timestamp() AND (before_time IS NULL OR (created_at,id)<(before_time,before_id))
 ORDER BY created_at DESC,id DESC LIMIT 50) page),'[]'::jsonb);
END $$;

CREATE FUNCTION public.vaartiva_ai_text_retention(batch integer) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE total integer;
BEGIN
 IF batch IS NULL OR batch NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'Invalid batch' USING ERRCODE='22023'; END IF;
 UPDATE public.meeting_ai_interactions r SET status='FAILED',failure_code='WORKER_LOST',updated_at=clock_timestamp() WHERE status IN ('GENERATING','QUEUED') AND NOT EXISTS(SELECT 1 FROM public.meeting_ai_sessions a WHERE a.session_id=r.session_id AND a.generation=r.generation AND a.status='CONNECTED' AND a.lease_until>clock_timestamp());
 DELETE FROM public.meeting_ai_interactions WHERE id IN (SELECT r.id FROM public.meeting_ai_interactions r WHERE (r.retain_until<=clock_timestamp() OR EXISTS(SELECT 1 FROM public.users u WHERE u.id=r.requester_id AND u.lifecycle_state<>'ACTIVE')) AND NOT EXISTS(SELECT 1 FROM public.retention_holds h WHERE h.category='AI_INTERACTION' AND h.resource_id=r.id AND h.released_at IS NULL) ORDER BY r.created_at,r.id LIMIT batch FOR UPDATE SKIP LOCKED);
 GET DIAGNOSTICS total=ROW_COUNT; RETURN total;
END $$;

CREATE FUNCTION public.vaartiva_ai_text_view(sid uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE s public.meeting_media_sessions; a public.meeting_ai_sessions; p public.knowledge_governance_policies;
BEGIN
 SELECT * INTO s FROM public.meeting_media_sessions WHERE id=sid;
 IF s.id IS NULL OR public.vaartiva_meeting_role(s.meeting_id) IS NULL THEN RAISE EXCEPTION 'AI unavailable' USING ERRCODE='42501'; END IF;
 SELECT * INTO a FROM public.meeting_ai_sessions WHERE session_id=sid;
 SELECT * INTO p FROM public.knowledge_governance_policies WHERE workspace_id=s.workspace_id;
 RETURN jsonb_build_object('sessionId',s.id,'meetingId',s.meeting_id,'occurrenceId',s.occurrence_id,'workspaceId',s.workspace_id,'roomName',s.room_name,
 'startedAt',s.started_at,'ended',s.ended_at IS NOT NULL,'canManage',public.vaartiva_meeting_role(s.meeting_id) IN ('HOST','CO_HOST'),
 'allowed',COALESCE(p.public_ai_allowed,false),'providerId',p.public_ai_provider_id,'policyVersion',p.version,
 'identity',CASE WHEN a.session_id IS NULL THEN NULL ELSE 'ai_'||sid::text||'_'||a.generation::text END,
 'generation',COALESCE(a.generation,0),'dispatchId',a.dispatch_id,
 'state',CASE WHEN s.ended_at IS NOT NULL THEN 'STOPPED' WHEN a.session_id IS NULL THEN 'ABSENT'
 WHEN NOT COALESCE(p.public_ai_allowed,false) OR p.version<>a.policy_version THEN 'UNAVAILABLE'
 WHEN a.status='REQUESTED' AND a.updated_at<=clock_timestamp()-interval '15 seconds' THEN 'UNAVAILABLE' WHEN a.status IN ('DISPATCHING','CONNECTED') AND a.lease_until<=clock_timestamp() THEN 'UNAVAILABLE' WHEN a.status='CONNECTED' AND EXISTS(SELECT 1 FROM public.meeting_ai_interactions r WHERE r.session_id=sid AND r.status='GENERATING') THEN 'PROCESSING' ELSE a.status END);
END $$;

CREATE FUNCTION public.vaartiva_ai_text_work(sid uuid, dispatch uuid, gen integer, owner uuid, rid uuid, op text, content text, refs jsonb, usage_data jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE s public.meeting_media_sessions; a public.meeting_ai_sessions; r public.meeting_ai_interactions;
BEGIN
 SELECT * INTO s FROM public.meeting_media_sessions WHERE id=sid FOR UPDATE;
 SELECT * INTO a FROM public.meeting_ai_sessions WHERE session_id=sid;
 IF s.id IS NULL OR s.ended_at IS NOT NULL OR COALESCE(public.vaartiva_meeting_role(s.meeting_id)::text,'') NOT IN ('HOST','CO_HOST') OR a.dispatch_id IS DISTINCT FROM dispatch OR a.generation IS DISTINCT FROM gen
 OR a.owner_token IS DISTINCT FROM owner OR a.status IS DISTINCT FROM 'CONNECTED' OR a.lease_until<=clock_timestamp()
 OR NOT EXISTS(SELECT 1 FROM public.knowledge_governance_policies p WHERE p.workspace_id=s.workspace_id AND p.public_ai_allowed AND p.version=a.policy_version)
 THEN RAISE EXCEPTION 'AI ownership lost' USING ERRCODE='55000'; END IF;
 IF op='claim' THEN
 IF EXISTS(SELECT 1 FROM public.meeting_ai_interactions WHERE session_id=sid AND status='GENERATING') THEN RETURN NULL; END IF;
 SELECT * INTO r FROM public.meeting_ai_interactions WHERE session_id=sid AND status='QUEUED' AND generation=gen AND retain_until>clock_timestamp() ORDER BY created_at,id LIMIT 1 FOR UPDATE;
 IF r.id IS NULL THEN RETURN NULL; END IF;
 UPDATE public.meeting_ai_interactions SET status='GENERATING',updated_at=clock_timestamp() WHERE id=r.id;
 RETURN jsonb_build_object('id',r.id,'prompt',r.prompt);
 END IF;
 SELECT * INTO r FROM public.meeting_ai_interactions WHERE id=rid AND session_id=sid FOR UPDATE;
 IF r.id IS NULL OR r.generation<>gen OR r.status<>'GENERATING' OR r.retain_until<=clock_timestamp()
 THEN RETURN NULL; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.meeting_participants p JOIN public.workspace_members m ON m.id=p.workspace_member_id AND m.removed_at IS NULL JOIN public.users u ON u.id=m.user_id AND u.lifecycle_state='ACTIVE' WHERE p.meeting_id=s.meeting_id AND m.user_id=r.requester_id) THEN
 UPDATE public.meeting_ai_interactions SET status='FAILED',failure_code='AUTHORIZATION_CHANGED',updated_at=clock_timestamp() WHERE id=rid;RETURN NULL;END IF;
 IF op='check' THEN RETURN jsonb_build_object('id',rid,'sources',r.sources); END IF;
 IF op='context' THEN
 IF NOT public.vaartiva_ai_refs_current(sid,refs) THEN UPDATE public.meeting_ai_interactions SET status='FAILED',failure_code='CONTEXT_UNAVAILABLE',updated_at=clock_timestamp() WHERE id=rid; RETURN NULL; END IF;
 UPDATE public.meeting_ai_interactions SET sources=refs WHERE id=rid; RETURN jsonb_build_object('id',rid); END IF;
 IF op='complete' AND NOT public.vaartiva_ai_refs_current(sid,r.sources) THEN
 UPDATE public.meeting_ai_interactions SET status='FAILED',failure_code='CONTEXT_UNAVAILABLE',updated_at=clock_timestamp() WHERE id=rid;RETURN NULL;END IF;
 IF op='complete' AND content IS NOT NULL AND length(btrim(content))>0 AND octet_length(content)<=32000 THEN
 UPDATE public.meeting_ai_interactions SET response=content,status='COMPLETED',usage=usage_data,updated_at=clock_timestamp() WHERE id=rid;
 ELSIF op='fail' THEN UPDATE public.meeting_ai_interactions SET status='FAILED',failure_code='GENERATION_FAILED',updated_at=clock_timestamp() WHERE id=rid;
 ELSE RAISE EXCEPTION 'Invalid completion' USING ERRCODE='22023'; END IF;
 INSERT INTO public.access_audits(workspace_id,meeting_id,actor_user_id,action,target_type,target_id,request_id,resulting_value) VALUES(s.workspace_id,s.meeting_id,public.vaartiva_registered_user_id(),'ai.request.settled','ai_interaction',rid,rid,CASE WHEN op='complete' THEN 'COMPLETED' ELSE 'FAILED' END);
 RETURN jsonb_build_object('id',rid);
END $$;

CREATE FUNCTION public.vaartiva_ai_transition() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF OLD.status IN ('COMPLETED','CANCELLED','FAILED','TIMED_OUT') AND NEW.status<>OLD.status
 THEN RAISE EXCEPTION 'Terminal AI turn is stable' USING ERRCODE='55000'; END IF;
 IF OLD.status='QUEUED' AND NEW.status NOT IN ('QUEUED','GENERATING','CANCELLED','FAILED','TIMED_OUT')
 OR OLD.status='GENERATING' AND NEW.status NOT IN ('GENERATING','SPEAKING','COMPLETED','CANCELLED','FAILED','TIMED_OUT')
 OR OLD.status='SPEAKING' AND NEW.status NOT IN ('SPEAKING','COMPLETED','CANCELLED','FAILED','TIMED_OUT')
 THEN RAISE EXCEPTION 'Invalid AI turn transition' USING ERRCODE='55000'; END IF;
 NEW.state_version:=OLD.state_version+1;
 NEW.updated_at:=clock_timestamp();
 IF NEW.status IN ('COMPLETED','CANCELLED','FAILED','TIMED_OUT') THEN NEW.execution_stage:='DONE'; END IF;
 IF NEW.status IN ('CANCELLED','FAILED','TIMED_OUT') AND OLD.status IN ('QUEUED','GENERATING') AND NOT (NEW.invalidated_at IS NOT NULL AND EXISTS(SELECT 1 FROM public.retention_holds h WHERE h.category='AI_INTERACTION' AND h.resource_id=NEW.id AND h.released_at IS NULL)) THEN NEW.response:=NULL; END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_ai_view(sid uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE result jsonb;
BEGIN
 result:=public.vaartiva_ai_text_view(sid);
 IF result->>'state' IN ('CONNECTED','PROCESSING') AND EXISTS(SELECT 1 FROM public.meeting_ai_interactions WHERE session_id=sid AND status IN ('GENERATING','SPEAKING') AND audio_state='SPEAKING') THEN result:=jsonb_set(result,'{state}','"SPEAKING"');END IF;
 IF result->>'state'='CONNECTED' AND EXISTS(SELECT 1 FROM public.meeting_ai_interactions WHERE session_id=sid AND status='SPEAKING' AND audio_state='READY') THEN result:=jsonb_set(result,'{state}','"PROCESSING"');END IF;
 RETURN result||jsonb_build_object('speechEnabled',COALESCE((SELECT speech_enabled FROM public.meeting_ai_sessions WHERE session_id=sid),false));
END $$;

CREATE FUNCTION public.vaartiva_ai_voice_audience(sid uuid, rid uuid, gen integer, dispatch uuid, owner uuid, identities text[]) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT public.vaartiva_ai_voice_gate(sid,rid,gen,dispatch,owner)
 AND EXISTS(SELECT 1 FROM public.meeting_ai_interactions WHERE id=rid AND session_id=sid AND (status='SPEAKING' OR status='GENERATING' AND audio_state IN ('READY','SPEAKING') AND jsonb_array_length(stream_segments)>0))
 AND cardinality(identities) BETWEEN 1 AND 200
 AND NOT EXISTS(SELECT 1 FROM unnest(identities) identity WHERE identity IS NULL OR identity NOT IN (
 SELECT 'ai_'||sid::text||'_'||gen::text UNION SELECT 'transcription_'||sid::text
 UNION SELECT 'r_'||mp.id::text FROM public.meeting_participants mp JOIN public.workspace_members m ON m.id=mp.workspace_member_id AND m.removed_at IS NULL JOIN public.users u ON u.id=m.user_id AND u.lifecycle_state='ACTIVE' JOIN public.meeting_media_sessions s ON s.meeting_id=mp.meeting_id WHERE s.id=sid
 UNION SELECT 'a_'||a.id::text FROM public.admission_requests a JOIN public.meeting_media_sessions s ON s.meeting_id=a.meeting_id WHERE s.id=sid AND a.status='ADMITTED' AND a.expires_at>clock_timestamp() AND a.occurrence_id IS NOT DISTINCT FROM s.occurrence_id
 UNION SELECT 'g_'||g.id::text FROM public.guest_identities g JOIN public.meeting_media_sessions s ON s.meeting_id=g.meeting_id WHERE s.id=sid AND g.status='ADMITTED' AND g.expires_at>clock_timestamp() AND g.occurrence_id IS NOT DISTINCT FROM s.occurrence_id))
$$;

CREATE FUNCTION public.vaartiva_ai_voice_control(sid uuid, rid uuid, gen integer, dispatch uuid, owner uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT public.vaartiva_ai_floor_base_voice_control(sid,rid,gen,dispatch,owner) AND EXISTS(
 SELECT 1 FROM public.meeting_ai_interactions r JOIN public.meeting_ai_sessions a ON a.session_id=r.session_id WHERE r.id=rid AND r.session_id=sid AND
 CASE WHEN r.agent_instance_id IS NOT NULL THEN a.floor_request_id=r.id AND a.floor_generation=r.floor_generation
 ELSE a.floor_request_id IS NULL OR a.floor_request_id=r.id END)
$$;

CREATE FUNCTION public.vaartiva_ai_voice_end() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF NEW.ended_at IS NOT NULL THEN UPDATE public.meeting_ai_interactions SET status='CANCELLED',audio_state='CANCELLED' WHERE session_id=NEW.id AND status='SPEAKING';END IF;RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_ai_voice_finish(sid uuid, rid uuid, gen integer, owner uuid, failed boolean) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 PERFORM id FROM public.meeting_media_sessions WHERE id=sid FOR UPDATE;
 IF NOT EXISTS(SELECT 1 FROM public.meeting_ai_sessions a JOIN public.meeting_media_sessions s ON s.id=a.session_id WHERE a.session_id=sid AND a.generation=gen AND a.owner_token=owner AND a.status='CONNECTED' AND a.lease_until>clock_timestamp() AND s.ended_at IS NULL AND public.vaartiva_meeting_role(s.meeting_id) IN ('HOST','CO_HOST')) THEN RETURN false;END IF;
 UPDATE public.meeting_ai_interactions SET
 status=CASE WHEN status='SPEAKING' THEN 'COMPLETED' ELSE status END,
 audio_state=CASE WHEN failed THEN 'FAILED' WHEN status='SPEAKING' THEN 'COMPLETED' ELSE 'READY' END
 WHERE id=rid AND session_id=sid AND generation=gen AND status IN ('SPEAKING','GENERATING');RETURN FOUND;
END $$;

CREATE FUNCTION public.vaartiva_ai_voice_gate(sid uuid, rid uuid, gen integer, dispatch uuid, owner uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT public.vaartiva_ai_multi_base_voice_gate(sid,rid,gen,dispatch,owner) AND EXISTS(
 SELECT 1 FROM public.meeting_ai_interactions r JOIN public.meeting_ai_sessions a ON a.session_id=r.session_id WHERE r.id=rid AND r.session_id=sid AND
 (r.agent_instance_id IS NULL OR (a.floor_request_id=r.id AND a.floor_generation=r.floor_generation AND a.floor_lease_until>clock_timestamp() AND EXISTS(SELECT 1 FROM public.meeting_agent_instances i WHERE i.id=r.agent_instance_id AND i.status='AVAILABLE' AND i.visibility='PUBLIC'))))
$$;

CREATE FUNCTION public.vaartiva_ai_voice_policy_guard() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF NEW.public_ai_voice_allowed AND NOT OLD.public_ai_voice_allowed AND NEW.version=OLD.version THEN RAISE EXCEPTION 'Voice policy requires renewed approval' USING ERRCODE='23514';END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_ai_voice_session_stop() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF NEW.status<>'CONNECTED' OR NEW.generation<>OLD.generation OR NOT NEW.speech_enabled THEN
 UPDATE public.meeting_ai_interactions SET status='COMPLETED',audio_state='CANCELLED',updated_at=clock_timestamp() WHERE session_id=NEW.session_id AND status='SPEAKING';
 END IF;RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_ai_voice_started(sid uuid, rid uuid, gen integer, dispatch uuid, owner uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 PERFORM id FROM public.meeting_media_sessions WHERE id=sid FOR UPDATE;
 IF NOT public.vaartiva_ai_voice_gate(sid,rid,gen,dispatch,owner) THEN RETURN false;END IF;
 UPDATE public.meeting_ai_interactions SET audio_state='SPEAKING' WHERE id=rid AND session_id=sid AND status IN ('GENERATING','SPEAKING') AND audio_state='READY';
 RETURN true;
END $$;

CREATE FUNCTION public.vaartiva_ai_work(sid uuid, dispatch uuid, gen integer, owner uuid, rid uuid, op text, content text, refs jsonb, usage_data jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE result jsonb;r public.meeting_ai_interactions;
BEGIN
 result:=public.vaartiva_ai_floor_base_work(sid,dispatch,gen,owner,rid,op,content,refs,usage_data);
 IF result IS NOT NULL THEN SELECT * INTO r FROM public.meeting_ai_interactions WHERE id=COALESCE((result->>'id')::uuid,rid) AND session_id=sid;
 IF r.agent_instance_id IS NOT NULL THEN RETURN result||jsonb_build_object('agentInstanceId',r.agent_instance_id,'floorGeneration',r.floor_generation);END IF;END IF;
 RETURN result;
END $$;

CREATE FUNCTION public.vaartiva_audio_track_base_gate(tid uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE track public.meeting_audio_tracks; session public.meeting_media_sessions; policy public.knowledge_governance_policies; consent public.meeting_processing_consents;
BEGIN
 SELECT * INTO track FROM public.meeting_audio_tracks WHERE id=tid;
 SELECT * INTO session FROM public.meeting_media_sessions WHERE id=track.session_id;
 IF NOT public.vaartiva_transcription_host(session.id) THEN RAISE EXCEPTION 'Transcription unavailable' USING ERRCODE='42501'; END IF;
 SELECT * INTO policy FROM public.knowledge_governance_policies WHERE workspace_id=session.workspace_id;
 SELECT * INTO consent FROM public.meeting_processing_consents WHERE session_id=session.id AND purpose='LIVE_TRANSCRIPTION'
 AND user_id IS NOT DISTINCT FROM track.user_id AND guest_id IS NOT DISTINCT FROM track.guest_id ORDER BY sequence DESC LIMIT 1;
 RETURN jsonb_build_object('eligible',COALESCE(session.transcription_requested AND policy.live_transcription_allowed
 AND track.ended_at IS NULL AND NOT track.muted AND track.observed_at>clock_timestamp()-interval '2 seconds'
 AND EXISTS(SELECT 1 FROM public.meeting_connections c WHERE c.session_id=session.id AND c.identity=track.identity AND c.status='ACTIVE' AND c.revision=track.connection_revision AND c.lease_until>clock_timestamp())
 AND ((left(track.identity,2)='r_' AND EXISTS(SELECT 1 FROM public.meeting_participants p JOIN public.workspace_members m ON m.id=p.workspace_member_id AND m.removed_at IS NULL JOIN public.users u ON u.id=m.user_id AND u.lifecycle_state='ACTIVE' WHERE p.id::text=substr(track.identity,3) AND p.meeting_id=session.meeting_id AND m.user_id=track.user_id AND p.role IN ('HOST','CO_HOST')))
 OR (left(track.identity,2)='a_' AND EXISTS(SELECT 1 FROM public.admission_requests a JOIN public.users u ON u.id=a.user_id AND u.lifecycle_state='ACTIVE' WHERE a.id::text=substr(track.identity,3) AND a.meeting_id=session.meeting_id AND a.user_id=track.user_id AND a.status='ADMITTED' AND a.expires_at>clock_timestamp() AND a.occurrence_id IS NOT DISTINCT FROM session.occurrence_id))
 OR (left(track.identity,2)='g_' AND EXISTS(SELECT 1 FROM public.guest_identities g WHERE g.id=track.guest_id AND g.meeting_id=session.meeting_id AND g.status='ADMITTED' AND g.expires_at>clock_timestamp() AND g.occurrence_id IS NOT DISTINCT FROM session.occurrence_id)))
 AND consent.decision='GRANTED' AND consent.policy_version=policy.version
 AND (policy.selective_transcription_allowed OR (
  NOT EXISTS(SELECT 1 FROM public.guest_identities g WHERE g.meeting_id=session.meeting_id AND g.status='ADMITTED' AND g.expires_at>clock_timestamp() AND g.occurrence_id IS NOT DISTINCT FROM session.occurrence_id)
  AND NOT EXISTS(SELECT 1 FROM public.admission_requests a WHERE a.meeting_id=session.meeting_id AND a.status='ADMITTED' AND a.expires_at>clock_timestamp() AND a.occurrence_id IS NOT DISTINCT FROM session.occurrence_id AND NOT EXISTS(SELECT 1 FROM public.meeting_participants p JOIN public.workspace_members m ON m.id=p.workspace_member_id AND m.removed_at IS NULL WHERE p.meeting_id=session.meeting_id AND m.user_id=a.user_id))
  AND NOT EXISTS(SELECT 1 FROM public.meeting_participants p JOIN public.workspace_members m ON m.id=p.workspace_member_id JOIN public.users contributor ON contributor.id=m.user_id
   WHERE p.meeting_id=session.meeting_id AND (m.removed_at IS NOT NULL OR contributor.lifecycle_state<>'ACTIVE' OR NOT COALESCE((SELECT c.decision='GRANTED' AND c.policy_version=policy.version FROM public.meeting_processing_consents c WHERE c.session_id=session.id AND c.user_id=m.user_id AND c.purpose='LIVE_TRANSCRIPTION' ORDER BY c.sequence DESC LIMIT 1),false))))),false),
 'consentRevision',COALESCE(consent.sequence,0)::text,'consentState',COALESCE(consent.decision,'UNKNOWN'),'policyVersion',policy.version,'providerId',policy.transcription_provider_id,
 'sessionId',session.id,'meetingId',session.meeting_id,'workspaceId',session.workspace_id,'occurrenceId',session.occurrence_id,
 'identity',track.identity,'participantSid',track.participant_sid,'trackSid',track.track_sid,'trackId',track.id);
END $$;

CREATE FUNCTION public.vaartiva_audio_track_gate(tid uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE track public.meeting_audio_tracks; sess public.meeting_media_sessions; p public.knowledge_governance_policies;
 d public.transcription_deployments; receipt public.meeting_processing_consents; eligible boolean;
BEGIN
 SELECT * INTO track FROM public.meeting_audio_tracks WHERE id=tid;
 SELECT * INTO p FROM public.knowledge_governance_policies WHERE workspace_id=track.workspace_id;
 IF NOT COALESCE(p.approval_scope ? 'managedDeepgram',false) THEN
  RETURN public.vaartiva_pre_managed_audio_track_gate(tid);
 END IF;
 IF NOT public.vaartiva_transcription_host(track.session_id)
 THEN RAISE EXCEPTION 'Transcription unavailable' USING ERRCODE='42501'; END IF;
 SELECT * INTO sess FROM public.meeting_media_sessions WHERE id=track.session_id;
 SELECT * INTO d FROM public.vaartiva_transcription_deployment(track.workspace_id);
 SELECT * INTO receipt FROM public.meeting_processing_consents
 WHERE session_id=sess.id AND user_id=track.user_id AND purpose='LIVE_TRANSCRIPTION' ORDER BY sequence DESC LIMIT 1;
 eligible:=d.id IS NOT NULL AND sess.transcription_requested AND p.live_transcription_allowed
  AND track.ended_at IS NULL AND NOT track.muted AND track.observed_at>clock_timestamp()-interval '2 seconds'
  AND EXISTS(SELECT 1 FROM public.meeting_connections c WHERE c.session_id=sess.id AND c.identity=track.identity
   AND c.status='ACTIVE' AND c.revision=track.connection_revision AND c.lease_until>clock_timestamp())
  AND receipt.decision='GRANTED' AND receipt.policy_version=p.version
  AND EXISTS(SELECT 1 FROM public.vaartiva_managed_capture_audience(sess.id) a WHERE a.identity=track.identity AND a.user_id=track.user_id)
  AND public.vaartiva_managed_room_consents(sess.id,p.version);
 RETURN jsonb_build_object('eligible',COALESCE(eligible,false),'consentRevision',COALESCE(receipt.sequence,0)::text,
  'consentState',COALESCE(receipt.decision,'UNKNOWN'),'policyVersion',p.version,'providerId',p.transcription_provider_id,
  'sessionId',sess.id,'meetingId',sess.meeting_id,'workspaceId',sess.workspace_id,'occurrenceId',sess.occurrence_id,
  'identity',track.identity,'participantSid',track.participant_sid,'trackSid',track.track_sid,'trackId',track.id);
END $$;

CREATE FUNCTION public.vaartiva_ballot_complete() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE n integer; low integer; high integer;
BEGIN
 SELECT count(*) INTO n FROM public.poll_selections WHERE ballot_id=NEW.id;
 SELECT min_selections,max_selections INTO low,high FROM public.meeting_polls WHERE id=NEW.poll_id;
 IF n<low OR n>high THEN RAISE EXCEPTION 'Invalid ballot selection count' USING ERRCODE='23514'; END IF;
 RETURN NULL;
END $$;

CREATE FUNCTION public.vaartiva_ballot_guard() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE p public.meeting_polls;
BEGIN
 -- Meeting lifecycle update waits for accepted ballots; both use meeting -> poll lock order.
 PERFORM m.id FROM public.meetings m JOIN public.meeting_polls q ON q.meeting_id=m.id WHERE q.id=NEW.poll_id FOR SHARE OF m;
 SELECT * INTO p FROM public.meeting_polls WHERE id=NEW.poll_id FOR UPDATE;
 IF p.status<>'OPEN' OR p.closes_at<=clock_timestamp() OR NOT EXISTS(SELECT 1 FROM public.meetings WHERE id=p.meeting_id AND status='IN_PROGRESS')
 OR EXISTS(SELECT 1 FROM public.meeting_occurrences WHERE id=p.occurrence_id AND status IN ('COMPLETED','CANCELLED')) THEN
  RAISE EXCEPTION 'Voting is closed' USING ERRCODE='23514';
 END IF;
 NEW.submitted_at:=clock_timestamp();
 RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_begin_audio_snapshot(s uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE session public.meeting_media_sessions;
BEGIN
 PERFORM id FROM public.meeting_media_sessions WHERE id=s FOR UPDATE;
 IF NOT public.vaartiva_transcription_host(s) THEN RAISE EXCEPTION 'Transcription unavailable' USING ERRCODE='42501'; END IF;
 UPDATE public.meeting_media_sessions SET transcription_observation=transcription_observation+1 WHERE id=s RETURNING * INTO session;
 RETURN jsonb_build_object('roomName',session.room_name,'observation',session.transcription_observation::text);
END $$;

CREATE FUNCTION public.vaartiva_begin_meeting_handoff(p_meeting uuid, p_connection uuid, p_revision bigint) RETURNS TABLE(result text, revision bigint, room_name text, identity text)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE actor record; v_session public.meeting_media_sessions%ROWTYPE; current_connection public.meeting_connections%ROWTYPE;
BEGIN
  SELECT * INTO actor FROM public.vaartiva_media_credential_state(p_meeting);
  IF NOT FOUND THEN RAISE EXCEPTION 'Meeting unavailable' USING ERRCODE='42501'; END IF;
  SELECT * INTO v_session FROM public.meeting_media_sessions s
    WHERE s.id=actor.session_id AND s.ended_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Meeting unavailable' USING ERRCODE='42501'; END IF;
  SELECT * INTO current_connection FROM public.meeting_connections c
    WHERE c.session_id=v_session.id AND c.identity=actor.identity FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Connection unavailable' USING ERRCODE='23505'; END IF;
  IF current_connection.status='ACTIVE' AND current_connection.active_connection_id=p_connection THEN
    RETURN QUERY SELECT 'OWNED'::text,current_connection.revision,actor.room_name,actor.identity;
    RETURN;
  END IF;
  IF current_connection.status='TRANSFERRING' AND current_connection.pending_connection_id=p_connection
    AND current_connection.lease_until>CURRENT_TIMESTAMP THEN
    RAISE EXCEPTION 'Handoff already in progress' USING ERRCODE='23505';
  END IF;
  IF current_connection.status<>'ACTIVE' OR current_connection.revision<>p_revision THEN
    RAISE EXCEPTION 'Handoff conflict' USING ERRCODE='23505';
  END IF;
  UPDATE public.meeting_connections c SET status='TRANSFERRING',pending_connection_id=p_connection,
    revision=c.revision+1,lease_until=CURRENT_TIMESTAMP+interval '30 seconds',updated_at=CURRENT_TIMESTAMP
    WHERE c.session_id=v_session.id AND c.identity=actor.identity RETURNING * INTO current_connection;
  RETURN QUERY SELECT 'TRANSFERRING'::text,current_connection.revision,actor.room_name,actor.identity;
END;
$$;

CREATE FUNCTION public.vaartiva_bump_meeting_version() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  IF ROW(NEW.title,NEW.description,NEW.scheduled_at,NEW.status,NEW.started_at,NEW.ended_at)
    IS DISTINCT FROM
    ROW(OLD.title,OLD.description,OLD.scheduled_at,OLD.status,OLD.started_at,OLD.ended_at) THEN
    NEW.version := OLD.version + 1;
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.vaartiva_call_clock(p_meeting uuid, p_session uuid) RETURNS TABLE(call_started_at timestamp with time zone, present boolean)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT s.call_started_at, s.ended_at IS NULL
    AND s.call_seen_at > CURRENT_TIMESTAMP - interval '30 seconds' AND EXISTS (
    SELECT 1 FROM public.meeting_connections c WHERE c.session_id=s.id
      AND c.status='ACTIVE' AND c.lease_until > CURRENT_TIMESTAMP)
  FROM public.meeting_media_sessions s
  WHERE s.meeting_id=p_meeting AND (p_session=s.id OR (p_session IS NULL AND s.ended_at IS NULL))
    AND (public.vaartiva_can_read_meeting(p_meeting) OR EXISTS (
      SELECT 1 FROM public.vaartiva_media_credential_state(p_meeting) a WHERE a.session_id=s.id))
$$;

CREATE FUNCTION public.vaartiva_can_accept_membership(p_workspace uuid, p_user uuid, p_role public.workspace_role) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT p_user = public.vaartiva_registered_user_id()
    AND current_setting('vaartiva.purpose', true) = 'invitation_accept'
    AND EXISTS (SELECT 1 FROM public.workspace_invitations wi
      JOIN public.users u ON lower(btrim(u.email)) = wi.email
      JOIN public.workspace_members issuer ON issuer.id = wi.invited_by_membership_id
        AND issuer.workspace_id = wi.workspace_id AND issuer.removed_at IS NULL
      WHERE wi.workspace_id = p_workspace AND wi.token_hash = public.vaartiva_token_digest()
        AND wi.status = 'PENDING' AND wi.expires_at > CURRENT_TIMESTAMP
        AND wi.role = p_role AND u.id = p_user AND u.email_verified
        AND (issuer.role = 'OWNER' OR (issuer.role = 'ADMIN' AND wi.role = 'MEMBER')))
$$;

CREATE FUNCTION public.vaartiva_can_allocate_knowledge(w uuid, bytes integer, quota bigint) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT public.vaartiva_active_membership(w) IS NOT NULL AND bytes>0 AND
 (SELECT coalesce(sum(v.size_bytes),0) FROM public.knowledge_document_versions v
 JOIN public.knowledge_documents d ON d.id=v.document_id JOIN public.knowledge_scopes s ON s.id=d.scope_id
 WHERE s.workspace_id=w AND v.cleaned_at IS NULL)+
 (SELECT coalesce(sum(f.size_bytes),0) FROM public.workspace_files f WHERE f.workspace_id=w AND f.status<>'DELETED')+bytes<=quota
$$;

CREATE FUNCTION public.vaartiva_can_allocate_workspace_file(w uuid, bytes integer, quota bigint) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT public.vaartiva_can_allocate_knowledge(w,bytes,quota) AND
 (SELECT count(*)<1000 FROM public.workspace_files WHERE workspace_id=w AND status<>'DELETED')
$$;

CREATE FUNCTION public.vaartiva_can_create_meeting(p_workspace uuid, p_creator uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT EXISTS (SELECT 1 FROM public.workspace_members wm
    JOIN public.workspaces w ON w.id = wm.workspace_id
    WHERE wm.id = p_creator AND wm.workspace_id = p_workspace
      AND wm.user_id = public.vaartiva_registered_user_id()
      AND wm.removed_at IS NULL AND w.closed_at IS NULL
      AND ((w.type = 'PERSONAL' AND wm.role = 'OWNER')
        OR (w.type = 'ORGANIZATION' AND wm.role IN ('OWNER','ADMIN'))))
$$;

CREATE FUNCTION public.vaartiva_can_create_publication(p public.knowledge_publications) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT EXISTS(SELECT 1 FROM public.workspace_members m WHERE m.id=p.creator_membership_id AND m.user_id=public.vaartiva_registered_user_id() AND public.vaartiva_publication_authorized(p,m.id))
$$;

CREATE FUNCTION public.vaartiva_can_edit_collaborative_document(p_meeting uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT public.vaartiva_meeting_role(p_meeting) IN ('HOST','CO_HOST','PARTICIPANT')
    AND EXISTS (SELECT 1 FROM public.meetings m WHERE m.id=p_meeting AND m.status='IN_PROGRESS')
$$;

CREATE FUNCTION public.vaartiva_can_manage_agenda(p_meeting uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT public.vaartiva_meeting_role(p_meeting) IN ('HOST','CO_HOST')
    AND EXISTS (SELECT 1 FROM public.meetings m WHERE m.id=p_meeting
      AND m.status IN ('SCHEDULED','IN_PROGRESS'))
$$;

CREATE FUNCTION public.vaartiva_can_manage_file_comment(c uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT EXISTS(SELECT 1 FROM public.file_comments x JOIN public.workspace_files f ON f.id=x.file_id
 WHERE x.id=c AND public.vaartiva_can_read_workspace_file(f.id) AND x.deleted_at IS NULL
 AND (public.vaartiva_can_manage_task_scope(f.workspace_id,f.meeting_id) OR EXISTS(SELECT 1 FROM public.workspace_members wm WHERE wm.id=x.author_membership_id AND wm.user_id=public.vaartiva_registered_user_id() AND wm.removed_at IS NULL)))
$$;

CREATE FUNCTION public.vaartiva_can_manage_meeting(p_meeting uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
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

CREATE FUNCTION public.vaartiva_can_manage_poll(p uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT EXISTS(SELECT 1 FROM public.meeting_polls q WHERE q.id=p AND public.vaartiva_can_manage_task_scope(q.workspace_id,q.meeting_id))
$$;

CREATE FUNCTION public.vaartiva_can_manage_publication(p uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT EXISTS(SELECT 1 FROM public.knowledge_publications x JOIN public.workspace_members m ON m.workspace_id=x.workspace_id AND m.user_id=public.vaartiva_registered_user_id() AND m.removed_at IS NULL
 WHERE x.id=p AND public.vaartiva_publication_authorized(x,m.id))
$$;

CREATE FUNCTION public.vaartiva_can_manage_task_scope(w uuid, m uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT public.vaartiva_can_read_task_scope(w,m) AND
 CASE WHEN m IS NULL THEN public.vaartiva_active_membership(w) IN ('OWNER','ADMIN')
 ELSE public.vaartiva_meeting_role(m) IN ('HOST','CO_HOST') END
$$;

CREATE FUNCTION public.vaartiva_can_manage_workspace_file(f uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT EXISTS(SELECT 1 FROM public.workspace_files x WHERE x.id=f AND public.vaartiva_can_read_task_scope(x.workspace_id,x.meeting_id)
 AND (public.vaartiva_can_manage_task_scope(x.workspace_id,x.meeting_id) OR EXISTS(SELECT 1 FROM public.workspace_members wm WHERE wm.id=x.uploader_membership_id AND wm.user_id=public.vaartiva_registered_user_id() AND wm.removed_at IS NULL)))
$$;

CREATE FUNCTION public.vaartiva_can_read_activity(a uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT COALESCE((SELECT public.vaartiva_activity_visible(x,public.vaartiva_registered_user_id()) FROM public.collaboration_activities x WHERE x.id=a),false)
$$;

CREATE FUNCTION public.vaartiva_can_read_agenda(p_meeting uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT public.vaartiva_can_read_meeting(p_meeting)
$$;

CREATE FUNCTION public.vaartiva_can_read_agenda_scope(p_meeting uuid, p_occurrence uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT public.vaartiva_can_read_meeting(p_meeting)
    OR public.vaartiva_live_agenda_admission(p_meeting, p_occurrence)
$$;

CREATE FUNCTION public.vaartiva_can_read_meeting(p_meeting uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT public.vaartiva_meeting_role(p_meeting) IS NOT NULL
$$;

CREATE FUNCTION public.vaartiva_can_read_poll(p uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT EXISTS(SELECT 1 FROM public.meeting_polls q WHERE q.id=p AND public.vaartiva_can_read_task_scope(q.workspace_id,q.meeting_id))
$$;

CREATE FUNCTION public.vaartiva_can_read_processing_consent(s uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT public.vaartiva_registered_user_id() IS NOT NULL AND EXISTS(SELECT 1 FROM public.meeting_media_sessions session WHERE session.id=s AND public.vaartiva_meeting_role(session.meeting_id) IS NOT NULL)
$$;

CREATE FUNCTION public.vaartiva_can_read_publication_row(p public.knowledge_publications) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT EXISTS(SELECT 1 FROM public.workspace_members m WHERE m.workspace_id=p.workspace_id AND m.user_id=public.vaartiva_registered_user_id() AND m.removed_at IS NULL AND public.vaartiva_publication_authorized(p,m.id))
$$;

CREATE FUNCTION public.vaartiva_can_read_task_scope(w uuid, m uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT public.vaartiva_active_membership(w) IS NOT NULL
 AND EXISTS(SELECT 1 FROM public.workspaces WHERE id=w AND closed_at IS NULL)
 AND (m IS NULL OR public.vaartiva_meeting_role(m) IN ('HOST','CO_HOST','PARTICIPANT'))
$$;

CREATE FUNCTION public.vaartiva_can_read_workspace_file(f uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT EXISTS(SELECT 1 FROM public.workspace_files x WHERE x.id=f AND x.status='READY' AND public.vaartiva_can_read_task_scope(x.workspace_id,x.meeting_id))
$$;

CREATE FUNCTION public.vaartiva_can_vote_poll(p uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT public.vaartiva_can_read_poll(p) AND EXISTS(SELECT 1 FROM public.meeting_polls q JOIN public.meetings m ON m.id=q.meeting_id
 WHERE q.id=p AND q.status='OPEN' AND m.status='IN_PROGRESS' AND (q.closes_at IS NULL OR q.closes_at>clock_timestamp())
 AND NOT EXISTS(SELECT 1 FROM public.meeting_occurrences o WHERE o.id=q.occurrence_id AND o.status IN ('COMPLETED','CANCELLED'))
 AND NOT EXISTS(SELECT 1 FROM (SELECT a.status,a.expires_at FROM public.admission_requests a WHERE a.meeting_id=q.meeting_id AND a.occurrence_id IS NOT DISTINCT FROM q.occurrence_id AND a.user_id=public.vaartiva_registered_user_id() ORDER BY a.created_at DESC,a.id DESC LIMIT 1) latest WHERE latest.status<>'ADMITTED' OR latest.expires_at<=clock_timestamp()))
$$;

CREATE PROCEDURE public.vaartiva_cancel_scheduled_meeting(IN p_meeting uuid)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  IF NOT public.vaartiva_can_manage_meeting(p_meeting) OR NOT EXISTS (
    SELECT 1 FROM public.meeting_schedules WHERE meeting_id=p_meeting AND cancelled_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Meeting unavailable' USING ERRCODE='42501';
  END IF;
  UPDATE public.meetings SET status='CANCELLED' WHERE id=p_meeting AND status='SCHEDULED';
END;
$$;

CREATE FUNCTION public.vaartiva_caption_finalized() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 DELETE FROM public.meeting_caption_partials WHERE stream_id=NEW.stream_id AND id=NEW.id;RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_caption_partial_retention(batch integer) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE total integer;
BEGIN
 IF batch IS NULL OR batch NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'Invalid batch' USING ERRCODE='22023'; END IF;
 DELETE FROM public.meeting_caption_partials WHERE (stream_id,id) IN (SELECT stream_id,id FROM public.meeting_caption_partials WHERE expires_at<=clock_timestamp() ORDER BY expires_at LIMIT batch FOR UPDATE SKIP LOCKED);
 GET DIAGNOSTICS total=ROW_COUNT;RETURN total;
END $$;

CREATE FUNCTION public.vaartiva_caption_retention(batch integer) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE partial_count integer; final_count integer;
BEGIN
 partial_count:=public.vaartiva_caption_partial_retention(batch);
 DELETE FROM public.meeting_caption_finals WHERE id IN (
  SELECT id FROM public.meeting_caption_finals WHERE expires_at<=clock_timestamp()
  ORDER BY expires_at LIMIT batch FOR UPDATE SKIP LOCKED);
 GET DIAGNOSTICS final_count=ROW_COUNT;
 RETURN partial_count+final_count;
END $$;

CREATE FUNCTION public.vaartiva_caption_stream_stopped() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF NEW.stopped_at IS NOT NULL THEN DELETE FROM public.meeting_caption_partials WHERE stream_id=NEW.id; END IF;RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_capture_retention_restricted() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF NEW.transcription_max_age_seconds IS NOT NULL AND NEW.transcription_max_age_seconds>0 THEN
  UPDATE public.meeting_transcription_streams st SET retention_seconds=LEAST(st.retention_seconds,NEW.transcription_max_age_seconds)
  WHERE st.track_id IN(SELECT id FROM public.meeting_audio_tracks WHERE workspace_id=NEW.workspace_id);
  UPDATE public.meeting_transcript_events e SET retain_until=LEAST(e.retain_until,COALESCE(e.started_at,e.created_at)+make_interval(secs=>NEW.transcription_max_age_seconds))
  WHERE e.track_id IN(SELECT id FROM public.meeting_audio_tracks WHERE workspace_id=NEW.workspace_id);
 END IF; RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_cast_poll_ballot(p uuid, request uuid, choices uuid[]) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE q public.meeting_polls; voter uuid; existing public.poll_ballots; result uuid;
BEGIN
 IF NOT COALESCE(public.vaartiva_can_read_poll(p),false) THEN RAISE EXCEPTION 'Poll unavailable' USING ERRCODE='42501'; END IF;
 PERFORM m.id FROM public.meetings m JOIN public.meeting_polls x ON x.meeting_id=m.id WHERE x.id=p FOR SHARE OF m;
 SELECT * INTO q FROM public.meeting_polls WHERE id=p FOR UPDATE;
 SELECT id INTO voter FROM public.workspace_members WHERE workspace_id=q.workspace_id AND user_id=public.vaartiva_registered_user_id() AND removed_at IS NULL FOR SHARE;
 PERFORM a.id FROM public.admission_requests a WHERE a.meeting_id=q.meeting_id AND a.occurrence_id IS NOT DISTINCT FROM q.occurrence_id AND a.user_id=public.vaartiva_registered_user_id() FOR SHARE;
 IF voter IS NULL THEN RAISE EXCEPTION 'Voter unavailable' USING ERRCODE='42501'; END IF;
 SELECT * INTO existing FROM public.poll_ballots WHERE poll_id=p AND voter_user_id=public.vaartiva_registered_user_id();
 IF FOUND THEN
  IF existing.request_id=request AND (SELECT array_agg(option_id ORDER BY option_id) FROM public.poll_selections WHERE ballot_id=existing.id) = (SELECT array_agg(c ORDER BY c) FROM unnest(choices) c) THEN RETURN existing.id; END IF;
  RAISE EXCEPTION 'Ballot already submitted' USING ERRCODE='23505';
 END IF;
 IF NOT COALESCE(public.vaartiva_can_vote_poll(p),false) THEN RAISE EXCEPTION 'Voter is ineligible' USING ERRCODE='42501'; END IF;
 IF cardinality(choices) NOT BETWEEN q.min_selections AND q.max_selections OR
  (SELECT count(DISTINCT c) FROM unnest(choices) c)<>cardinality(choices) OR
  (SELECT count(*) FROM public.poll_options WHERE poll_id=p AND id=ANY(choices))<>cardinality(choices) THEN
  RAISE EXCEPTION 'Invalid poll selections' USING ERRCODE='23514';
 END IF;
 result:=gen_random_uuid();
 INSERT INTO public.poll_ballots(id,workspace_id,poll_id,voter_membership_id,voter_user_id,request_id) VALUES(result,q.workspace_id,p,voter,public.vaartiva_registered_user_id(),request);
 INSERT INTO public.poll_selections(poll_id,ballot_id,option_id) SELECT p,result,c FROM unnest(choices) c;
 RETURN result;
END $$;

CREATE FUNCTION public.vaartiva_checkpoint_generation() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF NEW.ownership_generation IS DISTINCT FROM OLD.ownership_generation THEN
  IF NEW.ownership_generation<>OLD.ownership_generation+1 OR NEW.attempts<>OLD.attempts+1 OR NEW.status<>'PROCESSING' THEN RAISE EXCEPTION 'Invalid execution generation' USING ERRCODE='55000';END IF;
  NEW.checkpoint:=jsonb_build_object('schemaVersion',1,'stage','ACCEPTED','generation',NEW.ownership_generation);
 END IF;
 IF NEW.status IN ('COMPLETED','FAILED','CANCELLED','TIMED_OUT') THEN NEW.checkpoint:=jsonb_build_object('schemaVersion',1,'stage',CASE WHEN NEW.status='COMPLETED' THEN 'COMPLETED' ELSE 'TERMINAL' END,'generation',NEW.ownership_generation);END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_claim_account_deletion() RETURNS SETOF public.account_deletion_requests
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE v_id uuid;
BEGIN
  SELECT id INTO v_id FROM account_deletion_requests
    WHERE status IN ('IN_PROGRESS','PARTIAL') AND next_attempt_at <= CURRENT_TIMESTAMP
      AND (lease_until IS NULL OR lease_until < CURRENT_TIMESTAMP)
    ORDER BY requested_at,id FOR UPDATE SKIP LOCKED LIMIT 1;
  IF v_id IS NULL THEN RETURN; END IF;
  RETURN QUERY UPDATE account_deletion_requests r SET status = 'IN_PROGRESS',
    attempt_count = attempt_count + 1, lease_token = gen_random_uuid(),
    lease_until = CURRENT_TIMESTAMP + interval '10 minutes', failure_code = NULL
    WHERE r.id = v_id RETURNING r.*;
END;
$$;

CREATE FUNCTION public.vaartiva_claim_embedding() RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE job public.knowledge_embedding_jobs; cfg public.embedding_configurations; chunks jsonb; w uuid; token uuid; request uuid; tokens integer;
BEGIN
 UPDATE public.embedding_usage SET status='UNKNOWN',failure_code='WORKER_LOST',finished_at=clock_timestamp() WHERE status='RESERVED' AND created_at<=clock_timestamp()-interval '2 minutes';
 UPDATE public.knowledge_embedding_jobs SET status='FAILED',failure_code='RETRY_EXHAUSTED',lease_token=NULL,lease_until=NULL WHERE status='PROCESSING' AND lease_until<=clock_timestamp() AND attempts>=3;
 SELECT * INTO job FROM public.knowledge_embedding_jobs WHERE attempts<3 AND next_attempt_at<=clock_timestamp() AND (status='QUEUED' OR (status='PROCESSING' AND lease_until<=clock_timestamp())) ORDER BY next_attempt_at,id FOR UPDATE SKIP LOCKED LIMIT 1;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF NOT public.vaartiva_embedding_eligible(job.run_id,job.configuration_id) THEN UPDATE public.knowledge_embedding_jobs SET status='BLOCKED',failure_code='PROCESSING_NOT_APPROVED',lease_token=NULL,lease_until=NULL WHERE id=job.id; RETURN jsonb_build_object('blocked',true); END IF;
 SELECT s.workspace_id INTO w FROM public.knowledge_ingestion_runs r JOIN public.knowledge_document_versions v ON v.id=r.version_id JOIN public.knowledge_documents d ON d.id=v.document_id JOIN public.knowledge_scopes s ON s.id=d.scope_id WHERE r.id=job.run_id;
 SELECT jsonb_agg(jsonb_build_object('index',x.index,'text',x.text,'contentHash',x.content_hash) ORDER BY x.index),sum(octet_length(x.text))::integer INTO chunks,tokens FROM (
 SELECT k.*,sum(octet_length(k.text)) OVER(ORDER BY k.index) AS cumulative_bytes FROM public.knowledge_chunks k
 WHERE k.run_id=job.run_id AND k.index>=job.next_index ORDER BY k.index LIMIT 16) x WHERE x.cumulative_bytes<=32000;
 IF chunks IS NULL THEN UPDATE public.knowledge_embedding_jobs SET status=CASE WHEN EXISTS(SELECT 1 FROM public.knowledge_chunks WHERE run_id=job.run_id AND index>=job.next_index) THEN 'FAILED' ELSE 'READY' END,failure_code=CASE WHEN EXISTS(SELECT 1 FROM public.knowledge_chunks WHERE run_id=job.run_id AND index>=job.next_index) THEN 'INPUT_LIMIT' ELSE NULL END,lease_token=NULL,lease_until=NULL WHERE id=job.id; RETURN jsonb_build_object('blocked',true); END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(chunks) x WHERE octet_length(x->>'text')>8000) THEN UPDATE public.knowledge_embedding_jobs SET status='FAILED',failure_code='INPUT_LIMIT' WHERE id=job.id; RETURN jsonb_build_object('blocked',true); END IF;
 request:=public.vaartiva_reserve_embedding(w,job.configuration_id,'DOCUMENT',NULL,job.id,jsonb_array_length(chunks),tokens);
 IF request IS NULL THEN UPDATE public.knowledge_embedding_jobs SET status=CASE WHEN (SELECT count(*) FROM public.embedding_usage WHERE status='RESERVED' AND created_at>clock_timestamp()-interval '2 minutes')>=2 THEN 'QUEUED' ELSE 'BUDGET_EXHAUSTED' END,failure_code='RESERVATION_UNAVAILABLE',next_attempt_at=clock_timestamp()+interval '5 seconds' WHERE id=job.id; RETURN jsonb_build_object('blocked',true); END IF;
 SELECT cfgrow.* INTO cfg FROM public.embedding_configurations cfgrow WHERE id=job.configuration_id;
 token:=gen_random_uuid();
 UPDATE public.knowledge_embedding_jobs SET status='PROCESSING',lease_token=token,lease_until=clock_timestamp()+interval '2 minutes',attempts=attempts+1 WHERE id=job.id;
 RETURN jsonb_build_object('id',job.id,'runId',job.run_id,'configuration',job.configuration_id,'leaseToken',token,'requestId',request,'policyVersion',cfg.approved_policy_version,'projectId',cfg.provider_project_id,'approvalExpiresAt',cfg.expires_at,'chunks',chunks);
END $$;

CREATE FUNCTION public.vaartiva_claim_expired_export() RETURNS SETOF public.data_export_requests
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE v_id uuid; v_user uuid; v_status text;
BEGIN
  SELECT r.id,r.user_id,r.status INTO v_id,v_user,v_status FROM data_export_requests r
  WHERE (r.status = 'READY' AND r.expires_at <= CURRENT_TIMESTAMP)
    OR (r.status = 'FAILED' AND r.attempt_count = 3 AND r.next_attempt_at IS NULL)
    OR (r.status = 'PROCESSING' AND r.attempt_count = 3
      AND r.lease_until < CURRENT_TIMESTAMP)
    OR (r.status IN ('EXPIRED','CANCELLED') AND r.cleanup_verified_at IS NULL
      AND (r.lease_until IS NULL OR r.lease_until < CURRENT_TIMESTAMP))
  ORDER BY r.requested_at, r.id FOR UPDATE OF r SKIP LOCKED LIMIT 1;
  IF v_id IS NULL THEN RETURN; END IF;
  RETURN QUERY UPDATE data_export_requests r SET status = CASE
      WHEN status = 'CANCELLED' THEN 'CANCELLED' ELSE 'EXPIRED' END,
    next_attempt_at = NULL,
    failure_code = CASE WHEN status = 'PROCESSING' THEN 'EXPORT_LEASE_EXHAUSTED'
      ELSE failure_code END,
    lease_token = gen_random_uuid(), lease_until = CURRENT_TIMESTAMP + interval '10 minutes'
    WHERE r.id = v_id RETURNING r.*;
  IF v_status = 'PROCESSING' THEN
    INSERT INTO security_events(event_type,actor_type,actor_user_id,target_type,target_id,
      outcome,reason_code,request_id) VALUES
      ('privacy.export.failed','REGISTERED',v_user,'DATA_EXPORT_REQUEST',v_id,
       'FAILURE','EXPORT_LEASE_EXHAUSTED',gen_random_uuid());
  END IF;
END;
$$;

CREATE FUNCTION public.vaartiva_claim_export() RETURNS SETOF public.data_export_requests
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE v_id uuid; v_user uuid; v_attempts integer; v_key text;
BEGIN
  SELECT r.id,r.user_id,r.attempt_count INTO v_id,v_user,v_attempts
  FROM data_export_requests r JOIN users u ON u.id = r.user_id
  WHERE u.lifecycle_state = 'ACTIVE' AND r.attempt_count < 3
    AND (r.status = 'REQUESTED'
      OR (r.status = 'FAILED' AND r.next_attempt_at <= CURRENT_TIMESTAMP)
      OR (r.status = 'PROCESSING' AND r.lease_until < CURRENT_TIMESTAMP))
  ORDER BY r.requested_at, r.id FOR UPDATE OF r SKIP LOCKED LIMIT 1;
  IF v_id IS NULL THEN RETURN; END IF;
  IF v_attempts > 0 THEN
    v_key := 'privacy-exports/' || v_user::text || '/' || v_id::text || '/' || gen_random_uuid()::text || '.zip';
  END IF;
  RETURN QUERY UPDATE data_export_requests r SET status = 'PROCESSING',
    started_at = CURRENT_TIMESTAMP, attempt_count = attempt_count + 1,
    lease_token = gen_random_uuid(), lease_until = CURRENT_TIMESTAMP + interval '10 minutes',
    object_key = coalesce(v_key, r.object_key),
    object_keys = CASE WHEN v_key IS NULL THEN r.object_keys ELSE array_append(r.object_keys,v_key) END,
    failure_code = NULL, next_attempt_at = NULL
    WHERE r.id = v_id RETURNING r.*;
END;
$$;

CREATE FUNCTION public.vaartiva_claim_knowledge_cleanup() RETURNS TABLE(id uuid, lease_token uuid, staging_key text, object_key text, remove_original boolean)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE row public.knowledge_document_versions; token uuid; remove_all boolean;
BEGIN
 SELECT v.* INTO row FROM public.knowledge_document_versions v JOIN public.knowledge_documents d ON d.id=v.document_id
 WHERE v.cleaned_at IS NULL AND v.cleanup_attempts<8 AND v.expires_at+interval '5 minutes'<=clock_timestamp()
 AND v.cleanup_after<=clock_timestamp() AND (v.cleanup_until IS NULL OR v.cleanup_until<=clock_timestamp())
 AND (v.staging_cleaned_at IS NULL OR d.deleted_at IS NOT NULL OR v.status IN ('UPLOAD_PENDING','EXPIRED','REJECTED'))
 AND NOT public.vaartiva_knowledge_held(d.id)
 AND NOT EXISTS(SELECT 1 FROM public.knowledge_ingestion_runs r WHERE r.version_id=v.id AND r.lease_until>clock_timestamp())
 ORDER BY v.cleanup_after,v.id FOR UPDATE OF v SKIP LOCKED LIMIT 1;
 IF NOT FOUND THEN RETURN; END IF;
 remove_all:=row.status IN ('UPLOAD_PENDING','EXPIRED','REJECTED') OR EXISTS(SELECT 1 FROM public.knowledge_documents d WHERE d.id=row.document_id AND d.deleted_at IS NOT NULL);
 token:=gen_random_uuid();
 UPDATE public.knowledge_document_versions SET cleanup_lease=token,cleanup_until=clock_timestamp()+interval '2 minutes',cleanup_attempts=cleanup_attempts+1,status=CASE WHEN status='UPLOAD_PENDING' THEN 'EXPIRED' ELSE status END WHERE knowledge_document_versions.id=row.id;
 RETURN QUERY SELECT row.id,token,row.staging_key::text,row.object_key::text,remove_all;
END $$;

CREATE FUNCTION public.vaartiva_claim_knowledge_ingestion() RETURNS TABLE(id uuid, version_id uuid, lease_token uuid, object_key text, size_bytes integer, sha256 text, content_type text, config jsonb, config_hash text)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE row public.knowledge_ingestion_runs; token uuid;
BEGIN
 UPDATE public.knowledge_ingestion_runs SET status='FAILED',failure_code='RETRY_EXHAUSTED',lease_token=NULL,lease_until=NULL
 WHERE status='PROCESSING' AND lease_until<=clock_timestamp() AND attempts>=3;
 UPDATE public.knowledge_document_versions v SET status='FAILED'
 WHERE v.status='QUARANTINED' AND NOT EXISTS(SELECT 1 FROM public.knowledge_ingestion_runs r WHERE r.version_id=v.id AND r.status IN ('QUEUED','PROCESSING','READY'));
 SELECT r.* INTO row FROM public.knowledge_ingestion_runs r
 JOIN public.knowledge_document_versions v ON v.id=r.version_id JOIN public.knowledge_documents d ON d.id=v.document_id
 JOIN public.knowledge_scopes s ON s.id=d.scope_id JOIN public.workspaces w ON w.id=s.workspace_id
 WHERE d.deleted_at IS NULL AND w.closed_at IS NULL AND v.status IN ('QUARANTINED','READY','FAILED') AND v.cleaned_at IS NULL
 AND r.attempts<3 AND r.next_attempt_at<=clock_timestamp() AND (r.status='QUEUED' OR (r.status='PROCESSING' AND r.lease_until<=clock_timestamp()))
 ORDER BY r.next_attempt_at,r.id FOR UPDATE OF r SKIP LOCKED LIMIT 1;
 IF NOT FOUND THEN RETURN; END IF;
 token:=gen_random_uuid();
 UPDATE public.knowledge_ingestion_runs r SET status='PROCESSING',attempts=r.attempts+1,lease_token=token,lease_until=clock_timestamp()+interval '5 minutes' WHERE r.id=row.id;
 RETURN QUERY SELECT row.id,v.id,token,v.object_key::text,v.size_bytes,v.sha256::text,v.content_type::text,row.config,row.config_hash::text FROM public.knowledge_document_versions v WHERE v.id=row.version_id;
END $$;

CREATE FUNCTION public.vaartiva_claim_media_cleanup() RETURNS TABLE(session_id uuid, meeting_id uuid, workspace_id uuid, room_name text, lease_token uuid, attempt_count integer)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE v_id uuid;
BEGIN
  WITH expired AS (
    SELECT c.session_id FROM public.meeting_media_cleanup c
    WHERE c.status='PROCESSING' AND c.attempt_count>=5
      AND c.lease_until<CURRENT_TIMESTAMP
    ORDER BY c.lease_until,c.session_id
    FOR UPDATE SKIP LOCKED LIMIT 100
  )
  UPDATE public.meeting_media_cleanup c
    SET status='FAILED',lease_token=NULL,lease_until=NULL,
      failure_code='LEASE_EXHAUSTED'
    FROM expired WHERE c.session_id=expired.session_id;

  SELECT c.session_id INTO v_id FROM public.meeting_media_cleanup c
  JOIN public.meeting_media_sessions s ON s.id=c.session_id AND s.ended_at IS NOT NULL
  WHERE c.attempt_count < 5 AND
    ((c.status='PENDING' AND c.next_attempt_at<=CURRENT_TIMESTAMP)
      OR (c.status='PROCESSING' AND c.lease_until<CURRENT_TIMESTAMP))
  ORDER BY c.next_attempt_at,c.session_id FOR UPDATE OF c SKIP LOCKED LIMIT 1;
  IF v_id IS NULL THEN RETURN; END IF;
  RETURN QUERY UPDATE public.meeting_media_cleanup c SET status='PROCESSING',
    attempt_count=c.attempt_count+1,lease_token=gen_random_uuid(),
    lease_until=CURRENT_TIMESTAMP+interval '2 minutes',failure_code=NULL
    WHERE c.session_id=v_id
    RETURNING c.session_id,c.meeting_id,c.workspace_id,c.room_name,c.lease_token,c.attempt_count;
END;
$$;

CREATE FUNCTION public.vaartiva_claim_meeting_connection(p_meeting uuid, p_connection uuid) RETURNS TABLE(result text, revision bigint, room_name text, identity text)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE actor record; v_session public.meeting_media_sessions%ROWTYPE; current_connection public.meeting_connections%ROWTYPE;
BEGIN
  SELECT * INTO actor FROM public.vaartiva_media_credential_state(p_meeting);
  IF NOT FOUND THEN RAISE EXCEPTION 'Meeting unavailable' USING ERRCODE='42501'; END IF;
  SELECT * INTO v_session FROM public.meeting_media_sessions s
    WHERE s.id=actor.session_id AND s.ended_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Meeting unavailable' USING ERRCODE='42501'; END IF;
  SELECT * INTO current_connection FROM public.meeting_connections c
    WHERE c.session_id=v_session.id AND c.identity=actor.identity FOR UPDATE;
  IF NOT FOUND THEN
    INSERT INTO public.meeting_connections(session_id,identity,workspace_id,meeting_id,active_connection_id,lease_until)
      VALUES(v_session.id,actor.identity,v_session.workspace_id,p_meeting,p_connection,CURRENT_TIMESTAMP+interval '30 seconds')
      RETURNING * INTO current_connection;
  ELSIF current_connection.status='TRANSFERRING' AND current_connection.lease_until<CURRENT_TIMESTAMP THEN
    UPDATE public.meeting_connections c SET status='ACTIVE',pending_connection_id=NULL,revision=c.revision+1,
      lease_until=CURRENT_TIMESTAMP+interval '30 seconds',updated_at=CURRENT_TIMESTAMP
      WHERE c.session_id=v_session.id AND c.identity=actor.identity RETURNING * INTO current_connection;
  ELSIF current_connection.status='IDLE' THEN
    UPDATE public.meeting_connections c SET status='ACTIVE',active_connection_id=p_connection,
      pending_connection_id=NULL,revision=c.revision+1,lease_until=CURRENT_TIMESTAMP+interval '30 seconds',
      updated_at=CURRENT_TIMESTAMP WHERE c.session_id=v_session.id AND c.identity=actor.identity
      RETURNING * INTO current_connection;
  ELSIF current_connection.status='ACTIVE' AND current_connection.active_connection_id=p_connection THEN
    UPDATE public.meeting_connections c SET lease_until=CURRENT_TIMESTAMP+interval '30 seconds',updated_at=CURRENT_TIMESTAMP
      WHERE c.session_id=v_session.id AND c.identity=actor.identity RETURNING * INTO current_connection;
  END IF;
  RETURN QUERY SELECT
    CASE WHEN current_connection.status='ACTIVE' AND current_connection.active_connection_id=p_connection
      THEN 'OWNED' ELSE 'CONFLICT' END,
    current_connection.revision, actor.room_name, actor.identity;
END;
$$;

CREATE FUNCTION public.vaartiva_claim_publication(p_quota bigint DEFAULT 104857600) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE row public.knowledge_publications; doc uuid; ver uuid; actor uuid; token uuid; hash text;
BEGIN
 UPDATE public.knowledge_publications SET status='FAILED',failure_code='RETRY_EXHAUSTED',lease_token=NULL,lease_until=NULL WHERE status='PROCESSING' AND lease_until<=clock_timestamp() AND attempts>=3;
 SELECT * INTO row FROM public.knowledge_publications WHERE attempts<3 AND (status='APPROVED' OR (status='PROCESSING' AND lease_until<=clock_timestamp())) ORDER BY created_at,id FOR UPDATE SKIP LOCKED LIMIT 1;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF NOT public.vaartiva_publication_authorized(row,row.creator_membership_id) OR NOT public.vaartiva_publication_authorized(row,row.reviewer_membership_id)
 OR NOT EXISTS(SELECT 1 FROM public.knowledge_documents d JOIN public.knowledge_document_versions v ON v.id=d.active_version_id WHERE d.id=row.source_document_id AND v.id=row.source_head_version_id AND v.published_run_id=row.source_head_run_id) THEN
 UPDATE public.knowledge_publications SET status='FAILED',failure_code='PERMISSION_OR_SOURCE_CHANGED',lease_token=NULL,lease_until=NULL WHERE id=row.id; RETURN jsonb_build_object('blocked',true); END IF;
 hash:=encode(sha256(convert_to(row.sanitized_text,'UTF8')),'hex');
 IF row.derivative_document_id IS NULL THEN
 PERFORM pg_advisory_xact_lock(hashtextextended('file-quota:'||row.workspace_id::text,0));
 IF p_quota IS NULL OR p_quota NOT BETWEEN 1048576 AND 10737418240 OR
 (SELECT COALESCE(sum(size_bytes),0) FROM public.knowledge_document_versions v JOIN public.knowledge_documents d ON d.id=v.document_id JOIN public.knowledge_scopes s ON s.id=d.scope_id WHERE s.workspace_id=row.workspace_id AND v.cleaned_at IS NULL)
 +(SELECT COALESCE(sum(size_bytes),0) FROM public.workspace_files WHERE workspace_id=row.workspace_id AND status<>'DELETED')+octet_length(row.sanitized_text)>p_quota OR
 (SELECT count(*) FROM public.knowledge_documents WHERE scope_id=row.destination_scope_id AND deleted_at IS NULL)>=1000 THEN
 UPDATE public.knowledge_publications SET status='FAILED',failure_code='STORAGE_QUOTA' WHERE id=row.id; RETURN jsonb_build_object('blocked',true); END IF;
 doc:=gen_random_uuid();ver:=gen_random_uuid();
 SELECT user_id INTO actor FROM public.workspace_members WHERE id=row.creator_membership_id;
 INSERT INTO public.knowledge_documents(id,scope_id,title) VALUES(doc,row.destination_scope_id,row.title);
 INSERT INTO public.knowledge_document_versions(id,document_id,number,uploader_user_id,display_name,content_type,size_bytes,sha256,staging_key,object_key,request_id,request_digest,expires_at)
 VALUES(ver,doc,1,actor,'publication.txt','text/plain',octet_length(row.sanitized_text),hash,'knowledge/staging/'||ver::text,'knowledge/verified/'||ver::text,row.id,row.fingerprint,clock_timestamp()+interval '1 minute');
 ELSE doc:=row.derivative_document_id;ver:=row.derivative_version_id; END IF;
 token:=gen_random_uuid();
 UPDATE public.knowledge_publications SET status='PROCESSING',derivative_document_id=doc,derivative_version_id=ver,lease_token=token,lease_until=clock_timestamp()+interval '2 minutes',attempts=attempts+1 WHERE id=row.id;
 RETURN jsonb_build_object('id',row.id,'leaseToken',token,'text',row.sanitized_text,'versionId',ver,'objectKey','knowledge/verified/'||ver::text,'sha256',hash,'sizeBytes',octet_length(row.sanitized_text),'config',row.processing_config,'configHash',row.processing_config_hash);
END $$;

CREATE FUNCTION public.vaartiva_claim_transcription(tid uuid, stream uuid, worker uuid, expected_request integer DEFAULT NULL::integer) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE gate jsonb;
BEGIN
 gate:=public.vaartiva_claim_transcription_base(tid,stream,worker,expected_request);
 PERFORM public.vaartiva_reserve_transcription(stream,gate);
 RETURN public.vaartiva_reserved_transcription(stream,gate);
END $$;

CREATE FUNCTION public.vaartiva_claim_transcription_base(tid uuid, stream uuid, worker uuid, expected_request integer DEFAULT NULL::integer) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE gate jsonb; prior public.meeting_transcription_streams; result public.meeting_transcription_streams; sid uuid;
BEGIN
 SELECT session_id INTO sid FROM public.meeting_audio_tracks WHERE id=tid;
 PERFORM p.workspace_id FROM public.knowledge_governance_policies p JOIN public.meeting_media_sessions s ON s.workspace_id=p.workspace_id WHERE s.id=sid FOR SHARE OF p;
 PERFORM id FROM public.meeting_media_sessions WHERE id=sid FOR UPDATE;
 IF expected_request IS NOT NULL AND expected_request IS DISTINCT FROM (SELECT transcription_revision FROM public.meeting_media_sessions WHERE id=sid) THEN RAISE EXCEPTION 'Capture request changed' USING ERRCODE='40001'; END IF;
 gate:=public.vaartiva_audio_track_gate(tid);
 IF NOT (gate->>'eligible')::boolean THEN RAISE EXCEPTION 'Track ineligible' USING ERRCODE='55000'; END IF;
 IF stream IS NULL OR worker IS NULL THEN RAISE EXCEPTION 'Invalid stream owner' USING ERRCODE='22023'; END IF;
 SELECT * INTO prior FROM public.meeting_transcription_streams WHERE track_id=tid AND stopped_at IS NULL FOR UPDATE;
 IF FOUND AND prior.lease_until<=clock_timestamp() THEN
  UPDATE public.meeting_transcription_streams SET stopped_at=clock_timestamp(),provider_active=false WHERE id=prior.id;
  INSERT INTO public.meeting_transcript_events(id,track_id,stream_id,kind,reason,request_digest,retain_until)
  SELECT gen_random_uuid(),tid,prior.id,'GAP','WORKER_INTERRUPTED',repeat('0',64),clock_timestamp()+make_interval(secs=>prior.retention_seconds)
  ON CONFLICT DO NOTHING;
 ELSIF FOUND THEN
  IF prior.id<>stream OR prior.owner_id<>worker OR prior.consent_sequence<>(gate->>'consentRevision')::bigint OR prior.policy_version<>gate->>'policyVersion' OR prior.request_revision<>(SELECT transcription_revision FROM public.meeting_media_sessions WHERE id=sid)
  THEN RAISE EXCEPTION 'Stream already owned' USING ERRCODE='55000'; END IF;
  result:=prior;
 END IF;
 IF result.id IS NULL THEN
  IF EXISTS(SELECT 1 FROM public.meeting_transcription_streams WHERE id=stream)
  THEN RAISE EXCEPTION 'Stream identity conflict' USING ERRCODE='55000'; END IF;
  IF (SELECT count(*) FROM public.meeting_transcription_streams st JOIN public.meeting_audio_tracks t ON t.id=st.track_id WHERE t.session_id=sid)>=1200
  THEN RAISE EXCEPTION 'Stream capacity reached' USING ERRCODE='54000'; END IF;
  INSERT INTO public.meeting_transcription_streams(id,track_id,owner_id,consent_sequence,policy_version,provider_id,request_revision,retention_seconds,lease_until)
  VALUES(stream,tid,worker,(gate->>'consentRevision')::bigint,gate->>'policyVersion',gate->>'providerId',
  (SELECT transcription_revision FROM public.meeting_media_sessions WHERE id=sid),
  (SELECT transcription_max_age_seconds FROM public.knowledge_governance_policies WHERE workspace_id=(gate->>'workspaceId')::uuid),clock_timestamp()+interval '1 second') RETURNING * INTO result;
 END IF;
 RETURN gate||jsonb_build_object('streamId',result.id,'leaseToken',result.lease_token,'startedAt',result.started_at,'leaseUntil',result.lease_until,'validForMs',GREATEST(0,LEAST(1000,extract(epoch FROM result.lease_until-clock_timestamp())*1000))::integer);
END $$;

CREATE FUNCTION public.vaartiva_claim_workspace_file_cleanup(p_file uuid DEFAULT NULL::uuid) RETURNS TABLE(id uuid, object_key text, lease_token uuid)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE row public.workspace_files; token uuid;
BEGIN
 IF p_file IS NULL THEN
  IF NOT pg_has_role(session_user,'vaartiva_privacy','member') THEN RAISE EXCEPTION 'Cleanup worker required' USING ERRCODE='42501'; END IF;
 ELSE
  IF NOT COALESCE(public.vaartiva_can_manage_workspace_file(p_file),false) THEN RAISE EXCEPTION 'File unavailable' USING ERRCODE='42501'; END IF;
 END IF;
 SELECT f.* INTO row FROM public.workspace_files f WHERE (p_file IS NULL OR f.id=p_file)
 AND (f.status='DELETING' OR (p_file IS NULL AND f.status IN ('PENDING','UPLOADING') AND f.expires_at<=clock_timestamp()))
 AND f.next_attempt_at<=clock_timestamp() AND (f.lease_until IS NULL OR f.lease_until<=clock_timestamp()) AND NOT public.vaartiva_workspace_file_held(f.id)
 ORDER BY f.next_attempt_at,f.id FOR UPDATE SKIP LOCKED LIMIT 1;
 IF NOT FOUND THEN RETURN; END IF;
 token:=gen_random_uuid();
 UPDATE public.workspace_files f SET status='DELETING',lease_token=token,lease_until=clock_timestamp()+interval '2 minutes',cleanup_attempts=cleanup_attempts+1,revision=revision+1 WHERE f.id=row.id;
 RETURN QUERY SELECT row.id,row.object_key::text,token;
END $$;

CREATE FUNCTION public.vaartiva_clear_deleted_reset_tokens() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  DELETE FROM auth_verifications WHERE value = NEW.id::text
    AND identifier LIKE 'reset-password:%';
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.vaartiva_clear_departed_hand() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE v_session uuid; v_identity text; v_changed integer;
BEGIN
  IF OLD.status='ADMITTED' AND NEW.status<>'ADMITTED' THEN
    v_identity:=CASE WHEN TG_TABLE_NAME='guest_identities' THEN 'g_' ELSE 'a_' END||NEW.id::text;
    SELECT s.id INTO v_session FROM public.meeting_media_sessions s
      WHERE s.meeting_id=NEW.meeting_id AND s.occurrence_id IS NOT DISTINCT FROM NEW.occurrence_id
        AND s.ended_at IS NULL FOR UPDATE;
    IF v_session IS NOT NULL THEN
      DELETE FROM public.meeting_hands WHERE session_id=v_session AND identity=v_identity;
      GET DIAGNOSTICS v_changed = ROW_COUNT;
      IF v_changed>0 THEN
        UPDATE public.meeting_media_sessions SET engagement_revision=engagement_revision+1 WHERE id=v_session;
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.vaartiva_close_scope_polls() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF TG_TABLE_NAME='meetings' AND NEW.status::text IN ('ENDED','CANCELLED') AND NEW.status IS DISTINCT FROM OLD.status THEN
  UPDATE public.meeting_polls SET status=CASE WHEN status='OPEN' THEN 'CLOSED' ELSE 'CANCELED' END,closed_at=clock_timestamp(),revision=revision+1 WHERE meeting_id=NEW.id AND status IN ('DRAFT','OPEN');
 ELSIF TG_TABLE_NAME='meeting_occurrences' AND NEW.status::text IN ('COMPLETED','CANCELLED') AND NEW.status IS DISTINCT FROM OLD.status THEN
  UPDATE public.meeting_polls SET status=CASE WHEN status='OPEN' THEN 'CLOSED' ELSE 'CANCELED' END,closed_at=clock_timestamp(),revision=revision+1 WHERE occurrence_id=NEW.id AND status IN ('DRAFT','OPEN');
 END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_collaboration_activity_trigger() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE n jsonb:=to_jsonb(NEW); previous jsonb; w uuid; m uuid; o uuid; r uuid; recipient uuid; kind text; resource text; key text; actor uuid:=public.vaartiva_registered_user_id();
BEGIN
 IF TG_OP='UPDATE' THEN previous:=to_jsonb(OLD); END IF;
 w:=(n->>'workspace_id')::uuid; m:=(n->>'meeting_id')::uuid; o:=(n->>'occurrence_id')::uuid; r:=(n->>'id')::uuid;
 key:=TG_TABLE_NAME||':'||COALESCE(r::text,n->>'comment_id')||':'||COALESCE(n->>'revision',n->>'updated_at',n->>'membership_id','1');
 CASE TG_TABLE_NAME
 WHEN 'workspace_tasks' THEN
 resource:='task';
 IF TG_OP='INSERT' OR n->'assignee_membership_id' IS DISTINCT FROM previous->'assignee_membership_id' THEN
 kind:='task.assigned'; recipient:=(n->>'assignee_membership_id')::uuid; IF recipient IS NULL THEN RETURN NEW; END IF;
 ELSIF n->'status' IS DISTINCT FROM previous->'status' THEN kind:='task.status_changed'; recipient:=(n->>'creator_membership_id')::uuid; IF EXISTS(SELECT 1 FROM public.workspace_members wm WHERE wm.id=recipient AND wm.user_id=actor) THEN recipient:=(n->>'assignee_membership_id')::uuid; END IF;
 ELSE RETURN NEW; END IF;
 WHEN 'file_comments' THEN
 IF TG_OP<>'INSERT' THEN RETURN NEW; END IF;
 resource:='comment'; kind:='file.commented';
 SELECT f.workspace_id,f.meeting_id,f.occurrence_id,f.uploader_membership_id INTO w,m,o,recipient FROM public.workspace_files f WHERE f.id=(n->>'file_id')::uuid;
 WHEN 'comment_mentions' THEN
 resource:='mention'; kind:='user.mentioned'; r:=(n->>'comment_id')::uuid; recipient:=(n->>'membership_id')::uuid;
 SELECT f.workspace_id,f.meeting_id,f.occurrence_id INTO w,m,o FROM public.file_comments c JOIN public.workspace_files f ON f.id=c.file_id WHERE c.id=r;
 WHEN 'workspace_files' THEN
 IF n->>'status'<>'READY' OR (TG_OP='UPDATE' AND previous->>'status'='READY') THEN RETURN NEW; END IF;
 resource:='file'; kind:='file.shared';
 WHEN 'meeting_polls' THEN
 IF n->>'status' NOT IN ('OPEN','CLOSED') OR (TG_OP='UPDATE' AND n->'status'=previous->'status') THEN RETURN NEW; END IF;
 resource:='poll'; kind:=CASE WHEN n->>'status'='OPEN' THEN 'poll.opened' ELSE 'poll.closed' END;
 WHEN 'meeting_decisions' THEN resource:='decision'; kind:='decision.changed';
 WHEN 'agenda_items' THEN
 IF TG_OP='UPDATE' AND (n->'title',n->'description',n->'status',n->'estimated_minutes') IS NOT DISTINCT FROM (previous->'title',previous->'description',previous->'status',previous->'estimated_minutes') THEN RETURN NEW; END IF;
 resource:='agenda'; kind:='agenda.changed';
 SELECT a.workspace_id,a.meeting_id,a.occurrence_id INTO w,m,o FROM public.meeting_agendas a WHERE a.id=(n->>'agenda_id')::uuid;
 WHEN 'workspace_members' THEN
 IF TG_OP='UPDATE' AND n->'role'=previous->'role' AND n->'removed_at'=previous->'removed_at' THEN RETURN NEW; END IF;
 resource:='membership'; kind:='workspace.membership_changed';
 WHEN 'meeting_participants' THEN
 recipient:=(n->>'workspace_member_id')::uuid; IF recipient IS NULL THEN RETURN NEW; END IF;
 resource:='meeting'; kind:='meeting.invited'; r:=m; key:=key||':'||recipient::text;
 WHEN 'workspace_invitations' THEN
 IF n->>'status'<>'PENDING' THEN RETURN NEW; END IF;
 SELECT wm.id INTO recipient FROM public.workspace_members wm JOIN public.users u ON u.id=wm.user_id WHERE wm.workspace_id=w AND lower(u.email)=lower(n->>'email') AND wm.removed_at IS NULL;
 resource:='invitation'; kind:='workspace.invited';
 WHEN 'knowledge_access_grants' THEN
 r:=(n->>'scope_id')::uuid; recipient:=(n->>'membership_id')::uuid; resource:='knowledge'; kind:='knowledge.shared';
 SELECT s.workspace_id,s.meeting_id INTO w,m FROM public.knowledge_scopes s WHERE s.id=r;
 key:='knowledge-grant:'||r::text||':'||recipient::text||':'||(n->>'created_at');
 ELSE RETURN NEW;
 END CASE;
 PERFORM public.vaartiva_emit_activity(w,m,o,actor,kind,resource,r,recipient,key);
 RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_commit_audio_snapshot(s uuid, observation bigint, publications jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE session public.meeting_media_sessions; item jsonb; u uuid; g uuid; c public.meeting_connections; ids uuid[]:='{}'; tid uuid;
BEGIN
 SELECT * INTO session FROM public.meeting_media_sessions WHERE id=s FOR UPDATE;
 IF NOT public.vaartiva_transcription_host(s) THEN RAISE EXCEPTION 'Transcription unavailable' USING ERRCODE='42501'; END IF;
 IF session.transcription_observation<>observation THEN RAISE EXCEPTION 'Observation superseded' USING ERRCODE='40001'; END IF;
 IF jsonb_typeof(publications)<>'array' OR jsonb_array_length(publications)>24 THEN RAISE EXCEPTION 'Invalid publications' USING ERRCODE='22023'; END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(publications) LOOP
  u:=NULL;g:=NULL;
  -- Only microphone audio from the trusted SDK snapshot is admitted. No client
  -- metadata, display names, speaker activity, or diarization establish identity.
  IF item->>'source'<>'MICROPHONE' OR item->>'kind'<>'AUDIO'
  OR length(item->>'participantSid') NOT BETWEEN 1 AND 100 OR length(item->>'trackSid') NOT BETWEEN 1 AND 100
  OR jsonb_typeof(item->'muted')<>'boolean' THEN CONTINUE; END IF;
  SELECT * INTO c FROM public.meeting_connections WHERE session_id=s AND identity=item->>'identity' AND status='ACTIVE' AND lease_until>clock_timestamp();
  IF NOT FOUND THEN CONTINUE; END IF;
  IF c.active_connection_id::text IS DISTINCT FROM item->>'connectionId' OR c.revision::text IS DISTINCT FROM item->>'connectionRevision' THEN CONTINUE; END IF;
  IF left(c.identity,2)='r_' THEN
   SELECT m.user_id INTO u FROM public.meeting_participants p JOIN public.workspace_members m ON m.id=p.workspace_member_id AND m.removed_at IS NULL
   JOIN public.users account ON account.id=m.user_id AND account.lifecycle_state='ACTIVE'
   WHERE p.id::text=substr(c.identity,3) AND p.meeting_id=session.meeting_id AND p.workspace_id=session.workspace_id AND p.role IN ('HOST','CO_HOST');
  ELSIF left(c.identity,2)='a_' THEN
   SELECT a.user_id INTO u FROM public.admission_requests a JOIN public.users account ON account.id=a.user_id AND account.lifecycle_state='ACTIVE'
   WHERE a.id::text=substr(c.identity,3) AND a.meeting_id=session.meeting_id AND a.workspace_id=session.workspace_id AND a.status='ADMITTED' AND a.expires_at>clock_timestamp() AND a.occurrence_id IS NOT DISTINCT FROM session.occurrence_id;
  ELSIF left(c.identity,2)='g_' THEN
   SELECT id INTO g FROM public.guest_identities WHERE id::text=substr(c.identity,3) AND meeting_id=session.meeting_id AND workspace_id=session.workspace_id
   AND status='ADMITTED' AND expires_at>clock_timestamp() AND occurrence_id IS NOT DISTINCT FROM session.occurrence_id;
  END IF;
  IF u IS NULL AND g IS NULL THEN CONTINUE; END IF;
  IF (SELECT count(*) FROM public.meeting_audio_tracks WHERE session_id=s)>=1000 AND NOT EXISTS(SELECT 1 FROM public.meeting_audio_tracks WHERE session_id=s AND participant_sid=item->>'participantSid' AND track_sid=item->>'trackSid')
  THEN RAISE EXCEPTION 'Publication capacity reached' USING ERRCODE='54000'; END IF;
  -- Multiple microphone publications for one identity are uncertain: reject all.
  IF (SELECT count(*) FROM jsonb_array_elements(publications) x WHERE x->>'identity'=c.identity AND x->>'source'='MICROPHONE' AND x->>'kind'='AUDIO')<>1 THEN CONTINUE; END IF;
  INSERT INTO public.meeting_audio_tracks(workspace_id,meeting_id,session_id,identity,user_id,guest_id,participant_sid,track_sid,connection_revision,muted)
  VALUES(session.workspace_id,session.meeting_id,s,c.identity,u,g,item->>'participantSid',item->>'trackSid',c.revision,(item->>'muted')::boolean)
  ON CONFLICT(session_id,participant_sid,track_sid) DO UPDATE SET observed_at=clock_timestamp(),muted=excluded.muted
  WHERE meeting_audio_tracks.ended_at IS NULL AND meeting_audio_tracks.identity=excluded.identity AND meeting_audio_tracks.connection_revision=excluded.connection_revision
  RETURNING id INTO tid;
  IF tid IS NOT NULL THEN ids:=array_append(ids,tid); END IF;
 END LOOP;
 UPDATE public.meeting_audio_tracks SET ended_at=clock_timestamp() WHERE session_id=s AND ended_at IS NULL AND NOT(id=ANY(ids));
 RETURN COALESCE((SELECT jsonb_agg(jsonb_build_object('id',id,'identity',identity,'participantSid',participant_sid,'trackSid',track_sid,'muted',muted)) FROM public.meeting_audio_tracks WHERE id=ANY(ids)),'[]'::jsonb);
END $$;

CREATE FUNCTION public.vaartiva_complete_knowledge_upload(v uuid, c jsonb, h text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE row public.knowledge_document_versions; r uuid;
BEGIN
 SELECT * INTO row FROM public.knowledge_document_versions WHERE id=v;
 IF NOT FOUND OR NOT public.vaartiva_knowledge_document_access(row.document_id,'write') OR row.uploader_user_id<>public.vaartiva_registered_user_id() THEN RAISE EXCEPTION 'Knowledge unavailable' USING ERRCODE='42501'; END IF;
 PERFORM id FROM public.knowledge_documents WHERE id=row.document_id FOR UPDATE;
 SELECT * INTO row FROM public.knowledge_document_versions WHERE id=v FOR UPDATE;
 IF row.status<>'UPLOAD_PENDING' THEN
  SELECT id INTO r FROM public.knowledge_ingestion_runs WHERE version_id=v ORDER BY created_at LIMIT 1;
  IF r IS NOT NULL THEN RETURN r; END IF;
 END IF;
 IF row.status<>'UPLOAD_PENDING' OR row.expires_at<=clock_timestamp() OR row.cleanup_lease IS NOT NULL THEN RAISE EXCEPTION 'Upload unavailable' USING ERRCODE='55000'; END IF;
 UPDATE public.knowledge_document_versions SET status='QUARANTINED' WHERE id=v;
 INSERT INTO public.knowledge_ingestion_runs(version_id,config,config_hash) VALUES(v,c,h) RETURNING id INTO r;
 RETURN r;
END $$;

CREATE FUNCTION public.vaartiva_complete_private_message(eid uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE e public.agent_executions;
BEGIN
 SELECT * INTO e FROM public.agent_executions WHERE id=eid AND status='COMPLETED';
 IF e.id IS NULL OR NOT public.vaartiva_private_assistant_access(e.workspace_id,e.requester_id,e.meeting_id) THEN RETURN false;END IF;
 UPDATE public.private_assistant_messages m SET response=e.output,source_snapshot=e.sources,agent_id=e.agent_id,completed_at=clock_timestamp()
 FROM public.private_assistant_conversations c WHERE m.execution_id=eid AND c.id=m.conversation_id AND c.deleted_at IS NULL
 AND c.owner_id=e.requester_id AND c.workspace_id=e.workspace_id AND c.meeting_id=e.meeting_id AND c.occurrence_id IS NOT DISTINCT FROM e.occurrence_id;
 RETURN FOUND;
END $$;

CREATE FUNCTION public.vaartiva_complete_publication_snapshot(p uuid, token uuid, p_config jsonb, p_config_hash text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE row public.knowledge_publications;
BEGIN
 SELECT * INTO row FROM public.knowledge_publications WHERE id=p FOR UPDATE;
 IF p_config IS DISTINCT FROM row.processing_config OR p_config_hash IS DISTINCT FROM row.processing_config_hash OR row.status<>'PROCESSING' OR row.lease_token IS DISTINCT FROM token OR row.lease_until<=clock_timestamp() OR NOT public.vaartiva_publication_authorized(row,row.creator_membership_id) OR NOT public.vaartiva_publication_authorized(row,row.reviewer_membership_id) THEN RETURN false; END IF;
 UPDATE public.knowledge_document_versions SET status='QUARANTINED' WHERE id=row.derivative_version_id AND status='UPLOAD_PENDING';
 INSERT INTO public.knowledge_ingestion_runs(version_id,config,config_hash) VALUES(row.derivative_version_id,p_config,p_config_hash) ON CONFLICT(version_id,config_hash) DO NOTHING;
 -- Durable ingestion now owns retries; no publication dispatcher lease remains active.
 UPDATE public.knowledge_publications SET lease_token=NULL,lease_until=NULL WHERE id=p;
 RETURN true;
END $$;

CREATE FUNCTION public.vaartiva_complete_transcript(vid uuid, config jsonb, config_hash text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE segment public.transcript_segments; revision public.transcript_segment_revisions; result uuid;
BEGIN
 PERFORM p.workspace_id FROM public.knowledge_governance_policies p JOIN public.transcript_segments s ON s.workspace_id=p.workspace_id JOIN public.transcript_segment_revisions x ON x.segment_id=s.id WHERE x.version_id=vid FOR SHARE OF p;
 SELECT * INTO revision FROM public.transcript_segment_revisions WHERE version_id=vid;
 SELECT * INTO segment FROM public.transcript_segments WHERE id=revision.segment_id;
 PERFORM id FROM public.meeting_media_sessions WHERE id=segment.session_id FOR UPDATE;
 IF NOT FOUND OR COALESCE(public.vaartiva_meeting_role(segment.meeting_id)::text,'') NOT IN ('HOST','CO_HOST') OR NOT public.vaartiva_transcript_version_eligible(vid) OR NOT EXISTS(SELECT 1 FROM public.meeting_knowledge_indexing c WHERE c.session_id=segment.session_id AND c.revision=revision.indexing_revision) THEN RAISE EXCEPTION 'Indexing no longer eligible' USING ERRCODE='55000'; END IF;
 -- The private immutable bytes have been verified by the API; reuse the same
 -- quarantine/job insertion without granting general document writes.
 SELECT id INTO result FROM public.knowledge_ingestion_runs WHERE version_id=vid;
 IF FOUND THEN RETURN result; END IF;
 INSERT INTO public.knowledge_ingestion_runs(version_id,config,config_hash) VALUES(vid,config,config_hash) RETURNING id INTO result;
 UPDATE public.knowledge_document_versions SET status='QUARANTINED' WHERE id=vid AND status='UPLOAD_PENDING';
 RETURN result;
END $$;

CREATE FUNCTION public.vaartiva_connector_account_closed() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF NEW.lifecycle_state <> 'ACTIVE' AND OLD.lifecycle_state='ACTIVE' THEN
  UPDATE integration_connections SET status='REVOKED',authorization_revision=authorization_revision+1,credential=NULL WHERE owner_id=NEW.id AND status <> 'REVOKED';
  UPDATE connector_action_proposals SET status='INVALIDATED',decided_at=clock_timestamp() WHERE owner_id=NEW.id AND status='PENDING';
  DELETE FROM integration_authorization_attempts WHERE owner_id=NEW.id;
 END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_connector_attempt_guard() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF (to_jsonb(NEW)-ARRAY['code_hash','consumed_at','sealed']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['code_hash','consumed_at','sealed'])
 OR OLD.consumed_at IS NOT NULL OR (OLD.code_hash IS NOT NULL AND NEW.code_hash IS DISTINCT FROM OLD.code_hash AND NEW.consumed_at IS NULL) THEN
 RAISE EXCEPTION 'invalid authorization transition' USING ERRCODE='23514';END IF;
 IF NEW.consumed_at IS NOT NULL THEN NEW.sealed='{}'::jsonb;NEW.code_hash=NULL;END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_connector_cleanup_attempts() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE n integer;
BEGIN
 DELETE FROM integration_authorization_attempts WHERE id IN
 (SELECT id FROM integration_authorization_attempts WHERE consumed_at IS NOT NULL OR expires_at<=clock_timestamp() LIMIT 1000);
 GET DIAGNOSTICS n=ROW_COUNT; RETURN n;
END $$;

CREATE FUNCTION public.vaartiva_connector_creation_guard() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF TG_TABLE_NAME='connector_action_proposals' THEN
  IF NEW.status<>'PENDING' OR NEW.decided_at IS NOT NULL THEN RAISE EXCEPTION 'proposals require a later decision' USING ERRCODE='23514';END IF;
  IF NEW.expires_at<=clock_timestamp() OR NEW.expires_at>clock_timestamp()+interval '11 minutes' THEN
    RAISE EXCEPTION 'invalid proposal deadline' USING ERRCODE='23514';END IF;
 ELSE
  IF TG_OP='UPDATE' AND OLD.status='REAUTHORIZATION_REQUIRED' AND NEW.status NOT IN ('REAUTHORIZATION_REQUIRED','REVOKED') THEN
    RAISE EXCEPTION 'reconnect with a new authorization' USING ERRCODE='23514';END IF;
  IF TG_OP='INSERT' AND (NEW.status<>'CONNECTED' OR NEW.credential IS NULL OR NEW.authorization_revision<>1 OR NEW.credential_version<>1) THEN
    RAISE EXCEPTION 'connection requires sealed authorization' USING ERRCODE='23514';END IF;
 END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_connector_execution_current(eid uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT EXISTS(SELECT 1 FROM public.agent_executions e
 WHERE e.id=eid AND e.workspace_id=public.vaartiva_workspace_scope()
 AND e.requester_id=public.vaartiva_registered_user_id()
 AND e.status='COMPLETED' AND e.audience='private' AND e.delegation_id IS NULL
 AND public.vaartiva_active_membership(e.workspace_id) IS NOT NULL
 AND public.vaartiva_agent_authority_current(e.agent_instance_id,e.delegation_id)
 AND (e.meeting_id IS NULL OR public.vaartiva_meeting_agent_access(e.workspace_id,e.meeting_id,e.occurrence_id))
 AND NOT EXISTS(SELECT 1 FROM public.private_assistant_messages m WHERE m.execution_id=e.id
   AND m.keyword_session_id IS NOT NULL AND NOT public.vaartiva_keyword_authorized(m.keyword_session_id,m.keyword_track_id,m.keyword_consent_sequence))
 AND NOT EXISTS(SELECT 1 FROM public.private_assistant_messages m JOIN public.private_assistant_conversations c ON c.id=m.conversation_id
   WHERE m.execution_id=e.id AND c.deleted_at IS NOT NULL)
 AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(e.sources) source WHERE
  NOT EXISTS(SELECT 1 FROM public.knowledge_documents d JOIN public.knowledge_document_versions v ON v.id=d.active_version_id
   WHERE d.id=(source->'evidence'->>'documentId')::uuid
    AND v.id=(source->'evidence'->'citation'->>'versionId')::uuid
    AND v.published_run_id=(source->'evidence'->'citation'->>'runId')::uuid
    AND d.deleted_at IS NULL AND v.status='READY' AND v.scan_status='CLEAN' AND v.cleaned_at IS NULL
    AND public.vaartiva_transcript_provenance(v.id) IS NULL AND public.vaartiva_knowledge_document_access(d.id,'read'))))
$$;

CREATE FUNCTION public.vaartiva_connector_export(rid uuid, lease uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE uid uuid;
BEGIN
 SELECT r.user_id INTO uid FROM data_export_requests r JOIN users u ON u.id=r.user_id
 WHERE r.id=rid AND r.status='PROCESSING' AND r.lease_token=lease AND r.lease_until>clock_timestamp() AND u.lifecycle_state='ACTIVE';
 IF uid IS NULL THEN RAISE EXCEPTION 'export lease unavailable' USING ERRCODE='55000';END IF;
 RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',c.id,'workspaceId',c.workspace_id,'connectorId',c.connector_id,
 'status',c.status,'providerAccount',c.provider_account,'scopes',c.scopes,'createdAt',c.created_at)),'[]'::jsonb)
 FROM integration_connections c WHERE c.owner_id=uid AND EXISTS(SELECT 1 FROM workspace_members m JOIN workspaces w ON w.id=m.workspace_id
 WHERE m.workspace_id=c.workspace_id AND m.user_id=uid AND m.removed_at IS NULL AND w.closed_at IS NULL));
END $$;

CREATE FUNCTION public.vaartiva_connector_guard() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF TG_TABLE_NAME='connector_action_proposals' THEN
  IF (to_jsonb(NEW)-ARRAY['status','decided_at']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['status','decided_at'])
   OR OLD.status <> 'PENDING' OR NEW.status='PENDING' OR NEW.decided_at IS NULL THEN
   RAISE EXCEPTION 'immutable proposal' USING ERRCODE='23514';
  END IF;
 ELSE
  IF (to_jsonb(NEW)-ARRAY['status','authorization_revision','credential','credential_version','expires_at','refresh_lease','refresh_until','provider_revocation']) IS DISTINCT FROM
     (to_jsonb(OLD)-ARRAY['status','authorization_revision','credential','credential_version','expires_at','refresh_lease','refresh_until','provider_revocation'])
   OR NEW.authorization_revision<OLD.authorization_revision OR NEW.authorization_revision>OLD.authorization_revision+1
   OR NEW.credential_version<OLD.credential_version OR NEW.credential_version>OLD.credential_version+1
   OR (OLD.status='REVOKED' AND (NEW.status<>'REVOKED' OR NEW.credential IS NOT NULL))
   OR (OLD.status IS DISTINCT FROM NEW.status AND NEW.authorization_revision<>OLD.authorization_revision+1)
   OR (OLD.credential IS DISTINCT FROM NEW.credential AND NEW.status <> 'REVOKED' AND NEW.credential_version<>OLD.credential_version+1)
   OR (OLD.scopes IS DISTINCT FROM NEW.scopes) THEN
   RAISE EXCEPTION 'invalid connection transition' USING ERRCODE='23514';
  END IF;
 END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_connector_inbox_accept(sid uuid, provider text, delivery text, logical text, etype text, phash text, normalized jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE s connector_sync_scopes; prior connector_webhook_inbox; eid uuid:=gen_random_uuid();
BEGIN
 SELECT * INTO s FROM connector_sync_scopes WHERE id=sid AND connector_id=provider FOR UPDATE;
 IF s.id IS NULL OR NOT EXISTS(SELECT 1 FROM vaartiva_connector_ingress_scope(sid,provider)) THEN RAISE EXCEPTION 'INGRESS_UNAVAILABLE';END IF;
 SELECT * INTO prior FROM connector_webhook_inbox WHERE scope_id=sid AND (delivery_id=delivery OR (logical IS NOT NULL AND logical_id=logical));
 IF prior.id IS NOT NULL THEN
  IF prior.payload_hash<>phash THEN RAISE EXCEPTION 'DELIVERY_CONFLICT';END IF;
  RETURN jsonb_build_object('id',prior.id,'duplicate',true);
 END IF;
 IF (SELECT count(*) FROM connector_webhook_inbox WHERE scope_id=sid)>=1000 THEN RAISE EXCEPTION 'INBOX_CAPACITY';END IF;
 IF (provider='github' AND etype NOT IN ('github.issues','github.installation.revoked')) OR (provider='slack' AND etype<>'slack.app_uninstalled') OR provider NOT IN ('github','slack') OR octet_length(normalized::text)>1024 THEN RAISE EXCEPTION 'EVENT_UNSUPPORTED';END IF;
 INSERT INTO connector_webhook_inbox(id,workspace_id,owner_id,scope_id,delivery_id,logical_id,event_type,payload_hash,metadata)
 VALUES(eid,s.workspace_id,s.owner_id,sid,delivery,logical,etype,phash,normalized);
 INSERT INTO access_audits(workspace_id,actor_user_id,action,target_type,target_id,request_id)
 VALUES(s.workspace_id,s.owner_id,'connector.webhook.accepted','connector',eid,gen_random_uuid());
 RETURN jsonb_build_object('id',eid,'duplicate',false);
END $$;

CREATE FUNCTION public.vaartiva_connector_ingress_scope(sid uuid, provider text) RETURNS TABLE(id uuid, workspace_id uuid, owner_id uuid, connection_id uuid, resource_id text, configuration jsonb, provider_metadata jsonb, authorization_revision integer)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT s.id,s.workspace_id,s.owner_id,s.connection_id,s.resource_id,s.configuration,c.provider_metadata,s.authorization_revision
 FROM connector_sync_scopes s JOIN integration_connections c ON c.id=s.connection_id
 WHERE s.id=sid AND s.connector_id=provider AND c.connector_id=provider AND c.status='CONNECTED' AND c.authorization_revision=s.authorization_revision
 AND s.status<>'CANCELLED' AND EXISTS(SELECT 1 FROM workspace_members m WHERE m.workspace_id=s.workspace_id AND m.user_id=s.owner_id AND m.removed_at IS NULL)
$$;

CREATE FUNCTION public.vaartiva_connector_membership_removed() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF NEW.removed_at IS NOT NULL AND OLD.removed_at IS NULL THEN
  UPDATE integration_connections SET status='REVOKED',authorization_revision=authorization_revision+1,credential=NULL
   WHERE owner_id=NEW.user_id AND workspace_id=NEW.workspace_id AND status <> 'REVOKED';
  UPDATE connector_action_proposals SET status='INVALIDATED',decided_at=clock_timestamp()
   WHERE owner_id=NEW.user_id AND workspace_id=NEW.workspace_id AND status='PENDING';
  DELETE FROM integration_authorization_attempts WHERE owner_id=NEW.user_id AND workspace_id=NEW.workspace_id;
 END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_connector_proposal_current(pid uuid) RETURNS boolean
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE p connector_action_proposals;s jsonb;
BEGIN
 SELECT * INTO p FROM connector_action_proposals WHERE id=pid AND owner_id=vaartiva_registered_user_id() AND workspace_id=vaartiva_workspace_scope() AND vaartiva_active_membership(workspace_id) IS NOT NULL;
 IF p.id IS NULL THEN RETURN false;END IF;
 IF p.execution_id IS NOT NULL THEN RETURN vaartiva_connector_execution_current(p.execution_id);END IF;
 s:=p.envelope->'source';
 IF s->>'kind'='external-artifact' AND NOT EXISTS(SELECT 1 FROM integration_connections c WHERE c.id=p.connection_id AND c.status='CONNECTED' AND c.authorization_revision=(p.envelope->>'authorizationRevision')::integer) THEN RETURN false;END IF;
 IF s->>'kind'='notes' THEN RETURN EXISTS(SELECT 1 FROM document_versions v JOIN collaborative_documents d ON d.id=v.document_id WHERE v.id=(s->>'id')::uuid AND d.workspace_id=p.workspace_id AND v.digest=s->>'revision' AND d.generation=v.generation AND vaartiva_meeting_role(d.meeting_id) IN ('HOST','CO_HOST'));
 ELSIF s->>'kind'='task' THEN RETURN EXISTS(SELECT 1 FROM workspace_tasks t WHERE t.id=(s->>'id')::uuid AND t.workspace_id=p.workspace_id AND t.archived_at IS NULL AND t.revision::text=s->>'revision' AND vaartiva_can_manage_task_scope(t.workspace_id,t.meeting_id));
 ELSIF s->>'kind'='summary' THEN RETURN vaartiva_connector_execution_current((s->>'id')::uuid);
 ELSIF s->>'kind' IN ('drive','external-artifact') THEN RETURN EXISTS(SELECT 1 FROM knowledge_scopes k JOIN workspace_members m ON m.id=k.owner_membership_id WHERE k.id=(s->>'scopeId')::uuid AND k.workspace_id=p.workspace_id AND k.visibility='PRIVATE' AND m.user_id=p.owner_id AND m.removed_at IS NULL AND vaartiva_knowledge_access(k.id,'write'));
 END IF;RETURN false;
END $$;

CREATE FUNCTION public.vaartiva_connector_sync_next() RETURNS TABLE(id uuid, workspace_id uuid, owner_id uuid, session_id uuid, kind text)
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT q.id,q.workspace_id,q.owner_id,a.id,q.kind FROM (
  SELECT e.id,e.workspace_id,e.owner_id,e.received_at AS queued,'inbox'::text AS kind FROM connector_webhook_inbox e WHERE (e.status IN ('QUEUED','RETRY_SCHEDULED') AND coalesce(e.retry_at,clock_timestamp())<=clock_timestamp()) OR (e.status='RUNNING' AND e.lease_until<=clock_timestamp())
  UNION ALL SELECT s.id,s.workspace_id,s.owner_id,s.created_at,'sync' FROM connector_sync_scopes s WHERE (s.status IN ('QUEUED','RETRY_SCHEDULED') AND coalesce(s.retry_at,clock_timestamp())<=clock_timestamp()) OR (s.status='RUNNING' AND s.lease_until<=clock_timestamp())
 ) q JOIN LATERAL(SELECT x.id FROM auth_sessions x JOIN users u ON u.id=x.user_id WHERE x.user_id=q.owner_id AND x.expires_at>clock_timestamp() AND u.lifecycle_state='ACTIVE' ORDER BY x.expires_at DESC LIMIT 1)a ON true
 ORDER BY q.queued LIMIT 1
$$;

CREATE FUNCTION public.vaartiva_connector_sync_revoked() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF NEW.status='CONNECTED' AND NEW.authorization_revision=OLD.authorization_revision THEN RETURN NEW;END IF;
 UPDATE connector_sync_scopes SET status='CANCELLED',cursor=NULL,lease_token=NULL,lease_until=NULL,generation=generation+1,error_code='CONNECTION_CHANGED' WHERE connection_id=NEW.id;
 UPDATE connector_webhook_inbox e SET status='IGNORED',lease_token=NULL,lease_until=NULL,error_code='CONNECTION_CHANGED',processed_at=clock_timestamp()
 FROM connector_sync_scopes s WHERE e.scope_id=s.id AND s.connection_id=NEW.id AND e.status IN ('QUEUED','RUNNING','RETRY_SCHEDULED');
 RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_connector_webhook_denied() RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 INSERT INTO security_events(event_type,actor_type,outcome,reason_code,request_id) VALUES('authorization.denied','SYSTEM','DENIED','CONNECTOR_ACCESS_DENIED',gen_random_uuid())
$$;

CREATE FUNCTION public.vaartiva_consent_immutable() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF current_user<>(SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid='public.meeting_processing_consents'::regclass)
 THEN RAISE EXCEPTION 'Consent ledger is append only' USING ERRCODE='42501'; END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_consume_guest_link(mid uuid, aid uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF NOT public.vaartiva_join_invitation_matches(mid) OR NOT EXISTS(
  SELECT FROM public.admission_requests WHERE id=aid AND meeting_id=mid
  AND user_id=public.vaartiva_registered_user_id() AND status IN ('PENDING','ADMITTED') AND expires_at>clock_timestamp()
 ) THEN RETURN false; END IF;
 UPDATE public.guest_invitations SET redeemed_at=clock_timestamp() WHERE meeting_id=mid
 AND token_hash=current_setting('vaartiva.token_hash',true) AND redeemed_at IS NULL AND revoked_at IS NULL AND expires_at>clock_timestamp();
 RETURN FOUND;
END $$;

CREATE FUNCTION public.vaartiva_consume_privacy_challenge(p_purpose text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE v_user uuid; v_session uuid;
BEGIN
  v_user := vaartiva_registered_user_id();
  v_session := vaartiva_uuid_setting('vaartiva.session_id');
  IF v_user IS NULL OR p_purpose NOT IN ('EXPORT','DELETE') THEN RETURN false; END IF;
  UPDATE privacy_challenges SET consumed_at = CURRENT_TIMESTAMP
  WHERE id = (SELECT id FROM privacy_challenges WHERE user_id = v_user
    AND session_id = v_session AND purpose = p_purpose AND verified_at IS NOT NULL
    AND verified_at > CURRENT_TIMESTAMP - interval '5 minutes'
    AND expires_at > CURRENT_TIMESTAMP AND consumed_at IS NULL
    ORDER BY verified_at DESC LIMIT 1 FOR UPDATE);
  RETURN FOUND;
END;
$$;

CREATE FUNCTION public.vaartiva_decide_processing_consent(s uuid, p text, d text, v text, r uuid, expected bigint) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $_$
DECLARE session public.meeting_media_sessions; prior public.meeting_processing_consents;
 current_decision public.meeting_processing_consents; result uuid;
 u uuid:=public.vaartiva_registered_user_id(); g uuid:=public.vaartiva_guest_id();
BEGIN
 IF s IS NULL OR p IS NULL OR p NOT IN ('LIVE_TRANSCRIPTION','TRANSCRIPT_INDEXING','PUBLIC_AI_CONTEXT','KEYWORD_ACTIVATION','PROACTIVE_FACILITATION')
 OR d IS NULL OR d NOT IN ('GRANTED','DENIED','WITHDRAWN') OR v IS NULL
 OR v!~'^APPROVED-[A-Za-z0-9._-]{1,90}$' OR r IS NULL OR expected IS NULL OR expected<0
 THEN RAISE EXCEPTION 'Invalid consent command' USING ERRCODE='22023'; END IF;
 SELECT * INTO session FROM public.meeting_media_sessions WHERE id=s FOR UPDATE;
 IF NOT FOUND OR session.ended_at IS NOT NULL OR (u IS NULL AND g IS NULL)
 OR (u IS NOT NULL AND public.vaartiva_meeting_role(session.meeting_id) IS NULL
     AND NOT EXISTS(SELECT 1 FROM public.vaartiva_media_credential_state(session.meeting_id) actor WHERE actor.session_id=s))
 OR (g IS NOT NULL AND (p<>'LIVE_TRANSCRIPTION' OR NOT EXISTS(
   SELECT 1 FROM public.vaartiva_media_credential_state(session.meeting_id) actor
   WHERE actor.session_id=s AND actor.identity='g_'||g::text)))
 THEN RAISE EXCEPTION 'Consent unavailable' USING ERRCODE='42501'; END IF;
 SELECT * INTO prior FROM public.meeting_processing_consents
 WHERE session_id=s AND user_id IS NOT DISTINCT FROM u AND guest_id IS NOT DISTINCT FROM g AND request_id=r;
 IF FOUND THEN
  IF (prior.purpose,prior.decision,prior.policy_version) IS DISTINCT FROM(p,d,v)
  THEN RAISE EXCEPTION 'Consent request conflict' USING ERRCODE='55000'; END IF;
  RETURN prior.id;
 END IF;
 SELECT * INTO current_decision FROM public.meeting_processing_consents
 WHERE session_id=s AND user_id IS NOT DISTINCT FROM u AND guest_id IS NOT DISTINCT FROM g AND purpose=p
 ORDER BY sequence DESC LIMIT 1;
 IF COALESCE(current_decision.sequence,0)<>expected
 THEN RAISE EXCEPTION 'Consent revision changed' USING ERRCODE='40001'; END IF;
 IF current_decision.decision=d AND current_decision.policy_version=v THEN RETURN current_decision.id; END IF;
 IF d='WITHDRAWN' AND COALESCE(current_decision.decision,'UNKNOWN')<>'GRANTED'
 THEN RAISE EXCEPTION 'Consent was not granted' USING ERRCODE='55000'; END IF;
 IF d='GRANTED' AND NOT public.vaartiva_processing_policy_allows(session.workspace_id,p,v)
 THEN RAISE EXCEPTION 'Approved policy required' USING ERRCODE='55000'; END IF;
 INSERT INTO public.meeting_processing_consents(session_id,user_id,guest_id,purpose,decision,previous_decision,policy_version,request_id)
 VALUES(s,u,g,p,d,COALESCE(current_decision.decision,'UNKNOWN'),v,r) RETURNING id INTO result;
 IF p IN ('LIVE_TRANSCRIPTION','TRANSCRIPT_INDEXING') THEN UPDATE public.meeting_knowledge_indexing SET revision=revision+1,updated_at=clock_timestamp() WHERE session_id=s;END IF;
 INSERT INTO public.access_audits(workspace_id,meeting_id,actor_user_id,actor_guest_id,action,target_type,target_id,request_id,resulting_value)
 VALUES(session.workspace_id,session.meeting_id,u,g,'knowledge.consent.decided','knowledge',result,r,p||':'||d);
 RETURN result;
END $_$;

CREATE FUNCTION public.vaartiva_decision_integrity() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  IF NEW.agenda_item_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.agenda_items i
    JOIN public.meeting_agendas a ON a.id=i.agenda_id WHERE i.id=NEW.agenda_item_id
    AND a.workspace_id=NEW.workspace_id AND a.meeting_id=NEW.meeting_id
    AND a.occurrence_id IS NOT DISTINCT FROM NEW.occurrence_id) THEN
    RAISE EXCEPTION 'Decision agenda scope mismatch' USING ERRCODE='23514';
  END IF;
  IF NEW.owner_membership_id IS NOT NULL AND (TG_OP='INSERT' OR NEW.owner_membership_id IS DISTINCT FROM OLD.owner_membership_id)
    AND NOT EXISTS (SELECT 1 FROM public.workspace_members wm JOIN public.meeting_participants p
      ON p.workspace_member_id=wm.id AND p.meeting_id=NEW.meeting_id
      WHERE wm.id=NEW.owner_membership_id AND wm.workspace_id=NEW.workspace_id AND wm.removed_at IS NULL) THEN
    RAISE EXCEPTION 'Decision owner ineligible' USING ERRCODE='23514';
  END IF;
  IF TG_OP='UPDATE' AND (NEW.workspace_id,NEW.meeting_id,NEW.occurrence_id,NEW.creator_membership_id,NEW.request_id,NEW.request_digest,NEW.created_at)
    IS DISTINCT FROM (OLD.workspace_id,OLD.meeting_id,OLD.occurrence_id,OLD.creator_membership_id,OLD.request_id,OLD.request_digest,OLD.created_at) THEN
    RAISE EXCEPTION 'Decision ownership is immutable' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_decision_lifecycle_guard() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  -- Referential unlinking is a material change too; it must invalidate an old editor revision.
  IF NEW.revision=OLD.revision AND OLD.agenda_item_id IS NOT NULL AND NEW.agenda_item_id IS NULL
    AND NOT EXISTS (SELECT 1 FROM public.agenda_items WHERE id=OLD.agenda_item_id) THEN
    NEW.revision := OLD.revision+1;
    RETURN NEW;
  END IF;
  IF NEW.revision <> OLD.revision+1 THEN
    RAISE EXCEPTION 'Decision revision must advance once' USING ERRCODE='23514';
  END IF;
  IF OLD.archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'Archived decisions are immutable' USING ERRCODE='23514';
  END IF;
  IF OLD.status IN ('ACCEPTED','REJECTED','SUPERSEDED') AND
    (NEW.title,NEW.description,NEW.rationale,NEW.owner_membership_id,NEW.finalized_by_id,NEW.decided_at)
    IS DISTINCT FROM (OLD.title,OLD.description,OLD.rationale,OLD.owner_membership_id,OLD.finalized_by_id,OLD.decided_at) THEN
    RAISE EXCEPTION 'Final decisions are immutable' USING ERRCODE='23514';
  END IF;
  IF NEW.status <> OLD.status AND NOT (
    (OLD.status='PROPOSED' AND NEW.status IN ('ACCEPTED','REJECTED','DEFERRED')) OR
    (OLD.status='DEFERRED' AND NEW.status IN ('PROPOSED','ACCEPTED','REJECTED')) OR
    (OLD.status IN ('ACCEPTED','REJECTED') AND NEW.status='SUPERSEDED')) THEN
    RAISE EXCEPTION 'Invalid decision transition' USING ERRCODE='23514';
  END IF;
  IF OLD.status NOT IN ('ACCEPTED','REJECTED','SUPERSEDED') AND NEW.status IN ('ACCEPTED','REJECTED') AND
    (NEW.decided_at IS NULL OR NOT EXISTS (SELECT 1 FROM public.workspace_members wm
      WHERE wm.id=NEW.finalized_by_id AND wm.workspace_id=NEW.workspace_id AND wm.removed_at IS NULL
        AND wm.user_id=public.vaartiva_registered_user_id())) THEN
    RAISE EXCEPTION 'Decision finalizer must be the current principal' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_delegation_guard() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE a public.meeting_agent_instances;
BEGIN
 SELECT * INTO a FROM public.meeting_agent_instances WHERE id=NEW.agent_instance_id;
 IF TG_OP='INSERT' AND (a.id IS NULL OR a.owner_id<>NEW.owner_id OR a.workspace_id<>NEW.workspace_id OR a.meeting_id<>NEW.meeting_id OR a.occurrence_id IS DISTINCT FROM NEW.occurrence_id OR a.visibility='PUBLIC' OR a.status<>'AVAILABLE'
 OR NEW.capability IS DISTINCT FROM CASE a.definition_id WHEN 'knowledge-specialist' THEN 'knowledge_retrieval' WHEN 'decision-analyst' THEN 'structured_analysis' WHEN 'meeting-summary' THEN 'draft_summary' END
) THEN RAISE EXCEPTION 'Invalid delegation scope' USING ERRCODE='42501';END IF;
 IF TG_OP='UPDATE' AND OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at THEN RAISE EXCEPTION 'Revocation is final' USING ERRCODE='55000';END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_delete_knowledge_document(d uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF NOT public.vaartiva_knowledge_document_access(d,'manage') THEN RAISE EXCEPTION 'Knowledge unavailable' USING ERRCODE='42501'; END IF;
 IF public.vaartiva_knowledge_held(d) THEN RETURN false; END IF;
 UPDATE public.knowledge_documents SET deleted_at=clock_timestamp(),title='Deleted source' WHERE id=d;
 RETURN true;
END $$;

CREATE FUNCTION public.vaartiva_delete_transcript_capture(sid uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE total integer;
BEGIN
 PERFORM id FROM public.meeting_media_sessions WHERE id=sid FOR UPDATE;
 IF NOT public.vaartiva_transcript_manager(sid) THEN RAISE EXCEPTION 'Transcript unavailable' USING ERRCODE='42501'; END IF;
 UPDATE public.meeting_media_sessions SET transcription_requested=false,transcription_revision=transcription_revision+1 WHERE id=sid;
 UPDATE public.meeting_transcription_streams SET stopped_at=COALESCE(stopped_at,clock_timestamp()),provider_active=false WHERE track_id IN(SELECT id FROM public.meeting_audio_tracks WHERE session_id=sid);
 UPDATE public.meeting_transcript_events SET deleted_at=clock_timestamp() WHERE deleted_at IS NULL AND track_id IN(SELECT id FROM public.meeting_audio_tracks WHERE session_id=sid);
 GET DIAGNOSTICS total=ROW_COUNT;
 INSERT INTO public.access_audits(workspace_id,meeting_id,actor_user_id,action,target_type,target_id,request_id)
 SELECT workspace_id,meeting_id,public.vaartiva_registered_user_id(),'transcription.deleted','meeting_media_session',id,gen_random_uuid() FROM public.meeting_media_sessions WHERE id=sid;
 RETURN total;
END $$;

CREATE FUNCTION public.vaartiva_deletion_access(op uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT EXISTS(SELECT 1 FROM public.knowledge_deletion_operations operation WHERE operation.id=op AND
 (operation.document_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.knowledge_documents d WHERE d.id=operation.document_id AND public.vaartiva_knowledge_access(d.scope_id,'manage')) OR operation.memory_id IS NOT NULL AND public.vaartiva_memory_access(operation.memory_id,'manage')))
$$;

CREATE FUNCTION public.vaartiva_deletion_cleanup(p_id uuid, p_lease uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE v_user uuid; v_avatar text; v_exports jsonb;
BEGIN
  SELECT user_id,avatar_object_key INTO v_user,v_avatar FROM account_deletion_requests
    WHERE id = p_id AND lease_token = p_lease AND lease_until > CURRENT_TIMESTAMP
      AND status = 'IN_PROGRESS';
  IF v_user IS NULL THEN RAISE EXCEPTION 'deletion lease unavailable' USING ERRCODE = '55000'; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'keys',object_keys)),'[]'::jsonb)
    INTO v_exports FROM data_export_requests WHERE user_id = v_user;
  RETURN jsonb_build_object('avatar',v_avatar,'exports',v_exports);
END;
$$;

CREATE FUNCTION public.vaartiva_deletion_progress(op uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE operation public.knowledge_deletion_operations; remaining integer; held boolean; failed boolean; processing boolean;
BEGIN
 SELECT * INTO operation FROM public.knowledge_deletion_operations WHERE id=op;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF operation.completed_at IS NOT NULL THEN RETURN jsonb_build_object('id',op,'resourceType',CASE WHEN operation.document_id IS NOT NULL THEN 'DOCUMENT' ELSE 'MEMORY' END,'status','COMPLETED','accessRemoved',true,'completedAt',operation.completed_at); END IF;
 IF operation.memory_id IS NOT NULL THEN
 SELECT CASE WHEN m.cleaned_at IS NULL THEN 1 ELSE 0 END,EXISTS(SELECT 1 FROM public.retention_holds h WHERE h.category='AGENT_MEMORY' AND h.resource_id=m.id AND h.released_at IS NULL) INTO remaining,held FROM public.agent_memories m WHERE m.id=operation.memory_id;
 failed:=false; processing:=false;
 ELSE
 WITH RECURSIVE dependencies(id) AS (SELECT operation.document_id UNION SELECT p.derivative_document_id FROM public.knowledge_publications p JOIN dependencies d ON p.source_document_id=d.id WHERE p.derivative_document_id IS NOT NULL), pending AS (
 SELECT v.id,public.vaartiva_knowledge_held(d.id) AS held,v.cleanup_attempts>=8 AS failed,v.cleanup_until>clock_timestamp() AS processing FROM dependencies d JOIN public.knowledge_document_versions v ON v.document_id=d.id WHERE v.cleaned_at IS NULL
 UNION ALL SELECT m.id,EXISTS(SELECT 1 FROM public.retention_holds h WHERE h.category='AGENT_MEMORY' AND h.resource_id=m.id AND h.released_at IS NULL),false,false FROM public.agent_memories m WHERE m.cleaned_at IS NULL AND EXISTS(SELECT 1 FROM public.agent_memory_sources s JOIN dependencies d ON d.id=s.document_id WHERE s.memory_id=m.id)
 ) SELECT count(*)::integer,COALESCE(bool_or(pending.held),false),COALESCE(bool_or(pending.failed),false),COALESCE(bool_or(pending.processing),false) INTO remaining,held,failed,processing FROM pending;
 END IF;
 RETURN jsonb_build_object('id',op,'resourceType',CASE WHEN operation.document_id IS NOT NULL THEN 'DOCUMENT' ELSE 'MEMORY' END,'status',CASE WHEN held THEN 'RETENTION_RESTRICTED' WHEN failed THEN 'FAILED' WHEN processing THEN 'PROCESSING' ELSE 'PENDING' END,'accessRemoved',true,'remainingItems',remaining,'cleanupVerified',remaining=0,'requestedAt',operation.requested_at,'effectiveAt',operation.effective_at);
END $$;

CREATE FUNCTION public.vaartiva_deletion_receipt_status(p_hash text) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT status FROM account_deletion_requests WHERE receipt_hash = p_hash
    AND receipt_expires_at > CURRENT_TIMESTAMP
$$;

CREATE FUNCTION public.vaartiva_deliver_activity() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE a public.collaboration_activities; recipient record; scanned integer:=0;
BEGIN
 SELECT * INTO a FROM public.collaboration_activities WHERE delivered_at IS NULL ORDER BY created_at,id FOR UPDATE SKIP LOCKED LIMIT 1;
 IF NOT FOUND THEN RETURN 0; END IF;
 IF a.resource_type='invitation' THEN
 INSERT INTO public.user_notifications(activity_id,recipient_user_id,created_at)
 SELECT a.id,u.id,a.created_at FROM public.workspace_invitations i JOIN public.users u ON lower(u.email)=lower(i.email) WHERE i.id=a.resource_id AND u.id IS DISTINCT FROM a.actor_user_id AND public.vaartiva_activity_visible(a,u.id) ON CONFLICT DO NOTHING;
 UPDATE public.collaboration_activities SET delivered_at=clock_timestamp() WHERE id=a.id; RETURN 1;
 END IF;
 FOR recipient IN SELECT id,user_id FROM public.workspace_members WHERE workspace_id=a.workspace_id
 AND (a.delivery_after IS NULL OR id>a.delivery_after) ORDER BY id LIMIT 100 LOOP
 scanned:=scanned+1;
 IF recipient.user_id IS DISTINCT FROM a.actor_user_id AND public.vaartiva_activity_visible(a,recipient.user_id) THEN
 INSERT INTO public.user_notifications(activity_id,recipient_user_id,created_at) VALUES(a.id,recipient.user_id,a.created_at) ON CONFLICT DO NOTHING;
 END IF;
 a.delivery_after:=recipient.id;
 END LOOP;
 UPDATE public.collaboration_activities SET delivery_after=a.delivery_after,delivered_at=CASE WHEN scanned<100 THEN clock_timestamp() ELSE NULL END WHERE id=a.id;
 RETURN scanned+1;
END $$;

CREATE FUNCTION public.vaartiva_document_generation_guard() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  IF (NEW.workspace_id,NEW.meeting_id,NEW.occurrence_id,NEW.document_type) IS DISTINCT FROM
     (OLD.workspace_id,OLD.meeting_id,OLD.occurrence_id,OLD.document_type) THEN
    RAISE EXCEPTION 'Document scope is immutable' USING ERRCODE='23514';
  END IF;
  IF NEW.generation <> OLD.generation AND (NEW.generation <> OLD.generation+1 OR
      NOT COALESCE(public.vaartiva_can_manage_agenda(OLD.meeting_id),false)) THEN
    RAISE EXCEPTION 'Document generation requires current manager authority' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_drive_connection_revoked() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF NEW.status='CONNECTED' AND NEW.authorization_revision=OLD.authorization_revision THEN RETURN NEW;END IF;
 UPDATE knowledge_ingestion_runs r SET status='CANCELLED',failure_code='CONNECTION_CHANGED',lease_token=NULL,lease_until=NULL
 FROM knowledge_document_versions v JOIN connector_document_imports i ON i.document_id=v.document_id
 WHERE r.version_id=v.id AND i.connection_id=NEW.id AND r.status IN ('QUEUED','PROCESSING','RETRY_SCHEDULED');
 RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_drive_scope_deleted() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 DELETE FROM connector_action_proposals WHERE execution_id IS NULL AND envelope->'source'->>'kind' IN ('drive','external-artifact') AND envelope->'source'->>'scopeId'=OLD.id::text;
 RETURN OLD;
END $$;

CREATE FUNCTION public.vaartiva_embedding_eligible(r uuid, c text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT public.vaartiva_embedding_source_eligible(r,c) AND NOT EXISTS(
 SELECT 1 FROM public.knowledge_ingestion_runs run JOIN public.knowledge_document_versions v ON v.id=run.version_id
 JOIN public.knowledge_publications p ON p.derivative_document_id=v.document_id WHERE run.id=r AND p.status<>'PUBLISHED')
$$;

CREATE FUNCTION public.vaartiva_embedding_ingestion_trigger() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF NEW.status='READY' AND OLD.status<>'READY' THEN
 INSERT INTO public.knowledge_embedding_jobs(run_id,configuration_id) SELECT NEW.id,a.configuration_id FROM public.embedding_processing_approvals a WHERE a.version_id=NEW.version_id AND a.revoked_at IS NULL ON CONFLICT DO NOTHING;
 END IF; RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_embedding_processing_notice(w uuid, c text) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT jsonb_build_object('configuration',cfg.id,'provider',cfg.provider,'policyVersion',cfg.approved_policy_version,'notice',cfg.processing_notice,'region',cfg.processing_region,'expiresAt',cfg.expires_at,'model',cfg.model,'queryApproved',public.vaartiva_query_embedding_policy(w,c) IS NOT NULL)
 FROM public.embedding_configurations cfg JOIN public.embedding_workspace_policies p ON p.configuration_id=cfg.id AND p.workspace_id=w
 WHERE cfg.id=c AND cfg.enabled AND public.vaartiva_embedding_workspace_authorized(c,w,false) AND public.vaartiva_active_membership(w) IS NOT NULL
$$;

CREATE FUNCTION public.vaartiva_embedding_request_eligible(request uuid, token uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT EXISTS(SELECT 1 FROM public.embedding_usage u JOIN public.knowledge_embedding_jobs j ON j.id=u.job_id
 JOIN public.embedding_configurations cfg ON cfg.id=u.configuration_id WHERE u.id=request AND u.status='RESERVED'
 AND (u.policy_version=cfg.approved_policy_version OR u.policy_version IS NULL AND cfg.processing_region IS NULL) AND j.lease_token=token AND j.lease_until>clock_timestamp() AND j.status='PROCESSING' AND public.vaartiva_embedding_eligible(j.run_id,j.configuration_id))
$$;

CREATE FUNCTION public.vaartiva_embedding_run_cleanup() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF NEW.status IN ('CANCELLED','REJECTED') THEN
 UPDATE public.knowledge_embedding_jobs SET status='CANCELLED',lease_token=NULL,lease_until=NULL WHERE run_id=NEW.id;
 DELETE FROM public.knowledge_embeddings WHERE run_id=NEW.id;
 END IF; RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_embedding_source_eligible(r uuid, c text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT EXISTS(SELECT 1 FROM public.knowledge_ingestion_runs x
 JOIN public.knowledge_document_versions v ON v.id=x.version_id AND v.status='READY' AND v.scan_status='CLEAN' AND v.cleaned_at IS NULL AND v.published_run_id=x.id
 JOIN public.knowledge_documents d ON d.id=v.document_id AND d.deleted_at IS NULL AND d.active_version_id=v.id
 JOIN public.knowledge_scopes s ON s.id=d.scope_id AND s.visibility<>'MEETING'
 JOIN public.workspaces w ON w.id=s.workspace_id AND w.closed_at IS NULL
 JOIN public.embedding_processing_approvals a ON a.version_id=v.id AND a.configuration_id=c AND a.revoked_at IS NULL
 JOIN public.workspace_members m ON m.id=a.approved_by_membership_id AND m.workspace_id=s.workspace_id AND m.removed_at IS NULL
 JOIN public.users u ON u.id=m.user_id AND u.lifecycle_state='ACTIVE'
 JOIN public.embedding_configurations cfg ON cfg.id=c AND cfg.enabled AND cfg.approved_policy_version=a.policy_version
 WHERE x.id=r AND x.status='READY' AND public.vaartiva_embedding_workspace_authorized(c,s.workspace_id,false)
 AND CASE s.visibility WHEN 'PRIVATE' THEN s.owner_membership_id=m.id WHEN 'ORGANIZATION' THEN m.role IN ('OWNER','ADMIN') ELSE false END)
$$;

CREATE FUNCTION public.vaartiva_embedding_workspace_authorized(c text, w uuid, for_query boolean) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT EXISTS(SELECT 1 FROM public.embedding_configurations cfg
 JOIN public.embedding_workspace_policies p ON p.configuration_id=cfg.id AND p.workspace_id=w
 JOIN public.workspaces ws ON ws.id=p.workspace_id AND ws.closed_at IS NULL
 WHERE cfg.id=c AND cfg.enabled AND (cfg.expires_at IS NULL OR cfg.expires_at>statement_timestamp())
 AND p.revoked_at IS NULL AND (NOT for_query OR p.queries_allowed)
 AND (cfg.processing_region IS NULL AND p.policy_version IS NULL
      OR p.policy_version=cfg.approved_policy_version))
$$;

CREATE FUNCTION public.vaartiva_emit_activity(w uuid, m uuid, o uuid, actor uuid, kind text, resource text, r uuid, recipient uuid, k text) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 INSERT INTO public.collaboration_activities(workspace_id,meeting_id,occurrence_id,actor_user_id,event_type,resource_type,resource_id,recipient_membership_id,event_key)
 VALUES(w,m,o,actor,kind,resource,r,recipient,k) ON CONFLICT(event_key) DO NOTHING
$$;

CREATE FUNCTION public.vaartiva_end_media_session(p_meeting uuid) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE v_meeting public.meetings%ROWTYPE; v_session uuid; v_occurrence uuid; v_future boolean;
BEGIN
  SELECT * INTO v_meeting FROM public.meetings WHERE id=p_meeting FOR UPDATE;
  IF NOT FOUND OR NOT public.vaartiva_can_manage_meeting(p_meeting) THEN
    RAISE EXCEPTION 'Meeting unavailable' USING ERRCODE='42501';
  END IF;
  IF v_meeting.status<>'IN_PROGRESS' THEN RAISE EXCEPTION 'Meeting is not active' USING ERRCODE='23514'; END IF;
  UPDATE public.meeting_media_sessions SET ended_at=CURRENT_TIMESTAMP
    WHERE meeting_id=p_meeting AND ended_at IS NULL
    RETURNING id,occurrence_id INTO v_session,v_occurrence;
  IF v_session IS NULL THEN RAISE EXCEPTION 'Media session unavailable' USING ERRCODE='23514'; END IF;
  IF v_occurrence IS NOT NULL THEN
    UPDATE public.meeting_occurrences SET status='COMPLETED' WHERE id=v_occurrence;
    SELECT EXISTS(SELECT 1 FROM public.meeting_occurrences o
      JOIN public.meeting_schedules s ON s.id=o.schedule_id
      WHERE o.meeting_id=p_meeting AND o.status='SCHEDULED'
        AND s.cancelled_at IS NULL) INTO v_future;
    IF v_future THEN
      UPDATE public.meetings SET status='SCHEDULED',started_at=NULL,ended_at=NULL,
        scheduled_at=(SELECT min(o.starts_at) FROM public.meeting_occurrences o
          WHERE o.meeting_id=p_meeting AND o.status='SCHEDULED') WHERE id=p_meeting;
    ELSE
      UPDATE public.meetings SET status='ENDED',ended_at=CURRENT_TIMESTAMP WHERE id=p_meeting;
    END IF;
  ELSE
    UPDATE public.meetings SET status='ENDED',ended_at=CURRENT_TIMESTAMP WHERE id=p_meeting;
  END IF;
  RETURN v_session;
END;
$$;

CREATE FUNCTION public.vaartiva_end_meeting_hands() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  IF OLD.ended_at IS NULL AND NEW.ended_at IS NOT NULL THEN
    DELETE FROM public.meeting_hands WHERE session_id=NEW.id;
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.vaartiva_enqueue_keyword(sid uuid, rid uuid, track uuid, consent bigint, q text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE u uuid:=public.vaartiva_registered_user_id();prior public.meeting_ai_interactions;
BEGIN
 PERFORM id FROM public.meeting_media_sessions WHERE id=sid FOR UPDATE;
 SELECT * INTO prior FROM public.meeting_ai_interactions WHERE id=rid;
 IF prior.id IS NOT NULL THEN
  IF prior.session_id<>sid OR prior.requester_id<>u OR prior.prompt<>q OR prior.source_track_id IS DISTINCT FROM track OR prior.consent_sequence IS DISTINCT FROM consent OR prior.invocation_kind<>'KEYWORD' THEN RAISE EXCEPTION 'Activation conflict' USING ERRCODE='55000';END IF;
  RETURN rid;
 END IF;
 IF NOT public.vaartiva_lock_keyword_budget(sid,rid,'public',NULL) THEN RAISE EXCEPTION 'Activation cooldown' USING ERRCODE='54000';END IF;
 IF EXISTS(SELECT 1 FROM public.meeting_ai_interactions WHERE session_id=sid AND requester_id=u AND invocation_kind='KEYWORD' AND created_at>clock_timestamp()-interval '10 seconds') THEN RAISE EXCEPTION 'Activation cooldown' USING ERRCODE='54000';END IF;
 PERFORM public.vaartiva_ai_enqueue_voice(sid,rid,q,false);
 UPDATE public.meeting_ai_interactions SET invocation_kind='KEYWORD',invocation_key='keyword:'||rid::text,source_track_id=track,consent_sequence=consent WHERE id=rid;
 IF NOT public.vaartiva_facilitation_current(sid,rid) THEN RAISE EXCEPTION 'Activation unavailable' USING ERRCODE='55000';END IF;
 RETURN rid;
END $$;

CREATE FUNCTION public.vaartiva_enqueue_proactive(sid uuid, rid uuid, suggestion uuid) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE s public.meeting_media_sessions;a public.meeting_ai_sessions;f public.facilitator_suggestions;q text;k text;
BEGIN
 SELECT * INTO s FROM public.meeting_media_sessions WHERE id=sid FOR UPDATE;
 IF s.id IS NULL OR COALESCE(public.vaartiva_meeting_role(s.meeting_id)::text,'') NOT IN ('HOST','CO_HOST') THEN RAISE EXCEPTION 'Unavailable' USING ERRCODE='42501';END IF;
 SELECT * INTO a FROM public.meeting_ai_sessions WHERE session_id=sid;
 IF NOT COALESCE(a.proactive_enabled,false) OR a.last_proactive_at>clock_timestamp()-interval '60 seconds' OR EXISTS(SELECT 1 FROM public.meeting_ai_interactions WHERE session_id=sid AND status IN ('QUEUED','GENERATING','SPEAKING')) THEN RETURN NULL;END IF;
 SELECT * INTO f FROM public.facilitator_suggestions WHERE id=suggestion AND recipient_id=public.vaartiva_registered_user_id() AND meeting_id=s.meeting_id AND occurrence_id IS NOT DISTINCT FROM s.occurrence_id;
 IF f.id IS NULL THEN RETURN NULL;END IF;
 k:='proactive:'||sid::text||':'||f.source_kind||':'||f.source_id::text||':'||f.source_revision::text;
 IF EXISTS(SELECT 1 FROM public.meeting_ai_interactions WHERE invocation_key=k) THEN RETURN NULL;END IF;
 q:=CASE WHEN f.source_kind='agenda' THEN 'An agenda item is in progress. Please review the current item before moving on.' ELSE 'A proposed or deferred decision awaits review. Please review the decision register; it is not a confirmed decision.' END;
 IF NOT EXISTS(SELECT 1 FROM public.knowledge_governance_policies WHERE workspace_id=s.workspace_id AND proactive_facilitation_allowed AND version=a.policy_version) OR EXISTS(SELECT 1 FROM public.guest_identities WHERE meeting_id=s.meeting_id AND status='ADMITTED' AND expires_at>clock_timestamp() AND occurrence_id IS NOT DISTINCT FROM s.occurrence_id) THEN RETURN NULL;END IF;
 IF EXISTS(SELECT 1 FROM (
 SELECT m.user_id FROM public.meeting_participants p JOIN public.workspace_members m ON m.id=p.workspace_member_id AND m.removed_at IS NULL WHERE p.meeting_id=s.meeting_id
 UNION SELECT ar.user_id FROM public.admission_requests ar WHERE ar.meeting_id=s.meeting_id AND ar.status='ADMITTED' AND ar.expires_at>clock_timestamp() AND ar.occurrence_id IS NOT DISTINCT FROM s.occurrence_id
 ) audience WHERE NOT public.vaartiva_facilitation_granted(sid,audience.user_id,'PROACTIVE_FACILITATION')) THEN RETURN NULL;END IF;
 IF public.vaartiva_proactive_turn_ms(sid)<=0 THEN RETURN NULL;END IF;
 PERFORM public.vaartiva_ai_enqueue_voice(sid,rid,q,true);
 UPDATE public.meeting_ai_interactions SET invocation_kind='PROACTIVE',invocation_key=k,source_suggestion_id=suggestion WHERE id=rid;
 IF NOT public.vaartiva_facilitation_current(sid,rid) THEN DELETE FROM public.meeting_ai_interactions WHERE id=rid;RETURN NULL;END IF;
 UPDATE public.meeting_ai_sessions SET last_proactive_at=clock_timestamp() WHERE session_id=sid;
 RETURN rid;
END $$;

CREATE FUNCTION public.vaartiva_export_authored_meeting_chat(p_export uuid, p_lease uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE v_user uuid; v_count integer; v_messages jsonb;
BEGIN
  SELECT r.user_id INTO v_user FROM public.data_export_requests r
    JOIN public.users u ON u.id=r.user_id
    WHERE r.id=p_export AND r.status='PROCESSING' AND r.lease_token=p_lease
      AND r.lease_until>CURRENT_TIMESTAMP AND u.lifecycle_state='ACTIVE';
  IF v_user IS NULL THEN RAISE EXCEPTION 'export lease unavailable' USING ERRCODE='55000'; END IF;
  WITH own_identity AS (
    SELECT 'a_'||a.id::text AS identity FROM public.admission_requests a WHERE a.user_id=v_user
    UNION ALL
    SELECT 'r_'||mp.id::text FROM public.meeting_participants mp
      JOIN public.workspace_members wm ON wm.id=mp.workspace_member_id WHERE wm.user_id=v_user
  ) SELECT count(*) INTO v_count FROM public.meeting_chat_messages c
    JOIN own_identity i ON i.identity=c.author_identity;
  IF v_count>10000 THEN RAISE EXCEPTION 'export data exceeds current size limit' USING ERRCODE='54000'; END IF;
  WITH own_identity AS (
    SELECT 'a_'||a.id::text AS identity FROM public.admission_requests a WHERE a.user_id=v_user
    UNION ALL
    SELECT 'r_'||mp.id::text FROM public.meeting_participants mp
      JOIN public.workspace_members wm ON wm.id=mp.workspace_member_id WHERE wm.user_id=v_user
  ) SELECT coalesce(jsonb_agg(jsonb_build_object('id',c.id,'meetingId',c.meeting_id,
      'sessionId',c.session_id,'body',c.body,'createdAt',c.created_at)
      ORDER BY c.created_at,c.id),'[]'::jsonb) INTO v_messages
    FROM public.meeting_chat_messages c JOIN own_identity i ON i.identity=c.author_identity;
  RETURN v_messages;
END;
$$;

CREATE FUNCTION public.vaartiva_export_collaboration_activity(p_export uuid, p_lease uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE result jsonb; uid uuid; memories jsonb; consents jsonb;
BEGIN
 result:=public.vaartiva_export_collaboration_before_memory(p_export,p_lease);
 SELECT user_id INTO uid FROM public.data_export_requests WHERE id=p_export;
 IF (SELECT count(*) FROM public.agent_memories memory JOIN public.workspace_members member ON member.id=memory.owner_membership_id JOIN public.knowledge_scopes scope ON scope.id=memory.scope_id WHERE member.user_id=uid AND scope.visibility='PRIVATE' AND memory.cleaned_at IS NULL)>1000 OR (SELECT count(*) FROM public.meeting_processing_consents WHERE user_id=uid)>10000 THEN RAISE EXCEPTION 'Export exceeds memory limit' USING ERRCODE='54000'; END IF;
 SELECT COALESCE(jsonb_agg(jsonb_build_object('id',memory.id,'content',memory.content,'purpose',memory.purpose,'origin',memory.origin,'revision',memory.revision,'expiresAt',memory.expires_at) ORDER BY memory.created_at,memory.id),'[]'::jsonb) INTO memories FROM public.agent_memories memory JOIN public.workspace_members member ON member.id=memory.owner_membership_id AND member.removed_at IS NULL JOIN public.knowledge_scopes scope ON scope.id=memory.scope_id AND scope.visibility='PRIVATE' JOIN public.knowledge_governance_policies policy ON policy.workspace_id=memory.workspace_id AND policy.version=memory.policy_version AND policy.personal_memory_allowed JOIN public.agent_memory_preferences pref ON pref.membership_id=member.id AND pref.enabled AND pref.policy_version=policy.version WHERE member.user_id=uid AND memory.deleted_at IS NULL AND memory.revoked_at IS NULL AND memory.cleaned_at IS NULL AND memory.expires_at>clock_timestamp() AND NOT EXISTS(SELECT 1 FROM public.agent_memory_sources src JOIN public.knowledge_documents d ON d.id=src.document_id WHERE src.memory_id=memory.id AND d.deleted_at IS NOT NULL);
 SELECT COALESCE(jsonb_agg(jsonb_build_object('id',id,'sessionId',session_id,'purpose',purpose,'decision',decision,'policyVersion',policy_version,'decidedAt',decided_at) ORDER BY sequence),'[]'::jsonb) INTO consents FROM public.meeting_processing_consents WHERE user_id=uid;
 IF octet_length(memories::text)+octet_length(consents::text)>8388608 THEN RAISE EXCEPTION 'Export exceeds memory limit' USING ERRCODE='54000'; END IF;
 RETURN result||jsonb_build_object('personalMemory',memories,'myProcessingConsents',consents);
END $$;

CREATE FUNCTION public.vaartiva_export_collaboration_activity_before_knowledge(p_export uuid, p_lease uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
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

CREATE FUNCTION public.vaartiva_export_collaboration_before_memory(p_export uuid, p_lease uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE result jsonb; uid uuid; knowledge jsonb;
BEGIN
 result:=public.vaartiva_export_collaboration_activity_before_knowledge(p_export,p_lease);
 SELECT user_id INTO uid FROM public.data_export_requests WHERE id=p_export;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',d.id,'title',d.title,'createdAt',d.created_at,
  'versions',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',v.id,'number',v.number,'displayName',v.display_name,
  'createdAt',v.created_at,'blocks',r.blocks) ORDER BY v.number),'[]'::jsonb)
  FROM public.knowledge_document_versions v LEFT JOIN public.knowledge_ingestion_runs r ON r.id=v.published_run_id
  WHERE v.document_id=d.id AND v.cleaned_at IS NULL)) ORDER BY d.created_at,d.id),'[]'::jsonb)
 INTO knowledge FROM public.knowledge_documents d JOIN public.knowledge_scopes s ON s.id=d.scope_id
 JOIN public.workspace_members m ON m.id=s.owner_membership_id
 WHERE m.user_id=uid AND s.visibility='PRIVATE' AND d.deleted_at IS NULL;
 IF octet_length(knowledge::text)>8388608 THEN RAISE EXCEPTION 'Export exceeds knowledge limit' USING ERRCODE='54000'; END IF;
 RETURN result||jsonb_build_object('privateKnowledge',knowledge);
END $$;

CREATE FUNCTION public.vaartiva_export_private_questions(p_export uuid, p_lease uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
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

CREATE FUNCTION public.vaartiva_export_snapshot(p_id uuid, p_lease uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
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

CREATE FUNCTION public.vaartiva_facilitation_current(sid uuid, rid uuid) RETURNS boolean
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE r public.meeting_ai_interactions;s public.meeting_media_sessions;a public.meeting_ai_sessions;f public.facilitator_suggestions;t public.meeting_audio_tracks;
BEGIN
 SELECT * INTO r FROM public.meeting_ai_interactions WHERE id=rid AND session_id=sid;
 IF r.id IS NULL THEN RETURN false;END IF;IF r.invocation_kind='EXPLICIT' THEN RETURN true;END IF;
 SELECT * INTO s FROM public.meeting_media_sessions WHERE id=sid;
 SELECT * INTO a FROM public.meeting_ai_sessions WHERE session_id=sid;
 IF s.ended_at IS NOT NULL OR a.policy_version IS DISTINCT FROM (SELECT version FROM public.knowledge_governance_policies WHERE workspace_id=s.workspace_id) THEN RETURN false;END IF;
 IF r.invocation_kind='KEYWORD' THEN
  SELECT * INTO t FROM public.meeting_audio_tracks WHERE id=r.source_track_id AND session_id=sid AND user_id=r.requester_id AND ended_at IS NULL AND NOT muted AND observed_at>clock_timestamp()-interval '3 seconds';
  RETURN COALESCE(a.keyword_enabled,false) AND t.id IS NOT NULL AND public.vaartiva_facilitation_granted(sid,r.requester_id,'KEYWORD_ACTIVATION')
   AND r.consent_sequence=(SELECT sequence FROM public.meeting_processing_consents WHERE session_id=sid AND user_id=r.requester_id AND purpose='KEYWORD_ACTIVATION' ORDER BY sequence DESC LIMIT 1)
   AND EXISTS(SELECT 1 FROM public.meeting_connections c WHERE c.session_id=sid AND c.identity=t.identity AND c.revision=t.connection_revision AND c.status='ACTIVE' AND c.lease_until>clock_timestamp());
 END IF;
 IF public.vaartiva_proactive_turn_ms(sid)<=0 THEN RETURN false;END IF;
 IF EXISTS(SELECT 1 FROM public.meeting_ai_interactions WHERE session_id=sid AND status='QUEUED' AND invocation_kind<>'PROACTIVE') THEN RETURN false;END IF;
 IF NOT COALESCE(a.proactive_enabled,false) OR NOT EXISTS(SELECT 1 FROM public.meetings WHERE id=s.meeting_id AND status='IN_PROGRESS') THEN RETURN false;END IF;
 IF EXISTS(SELECT 1 FROM public.guest_identities WHERE meeting_id=s.meeting_id AND status='ADMITTED' AND expires_at>clock_timestamp() AND occurrence_id IS NOT DISTINCT FROM s.occurrence_id) THEN RETURN false;END IF;
 IF EXISTS(SELECT 1 FROM (
  SELECT m.user_id FROM public.meeting_participants p JOIN public.workspace_members m ON m.id=p.workspace_member_id AND m.removed_at IS NULL WHERE p.meeting_id=s.meeting_id
  UNION SELECT ar.user_id FROM public.admission_requests ar WHERE ar.meeting_id=s.meeting_id AND ar.status='ADMITTED' AND ar.expires_at>clock_timestamp() AND ar.occurrence_id IS NOT DISTINCT FROM s.occurrence_id
 ) audience WHERE NOT public.vaartiva_facilitation_granted(sid,audience.user_id,'PROACTIVE_FACILITATION')) THEN RETURN false;END IF;
 SELECT * INTO f FROM public.facilitator_suggestions WHERE id=r.source_suggestion_id AND meeting_id=s.meeting_id AND occurrence_id IS NOT DISTINCT FROM s.occurrence_id AND status='AVAILABLE' AND expires_at>clock_timestamp();
 IF f.id IS NULL THEN RETURN false;END IF;
 IF f.source_kind='agenda' THEN RETURN EXISTS(SELECT 1 FROM public.agenda_items i JOIN public.meeting_agendas g ON g.id=i.agenda_id WHERE i.id=f.source_id AND i.meeting_id=s.meeting_id AND g.occurrence_id IS NOT DISTINCT FROM s.occurrence_id AND g.revision=f.source_revision AND date_trunc('milliseconds',i.updated_at)=f.source_updated_at AND i.status='IN_PROGRESS');END IF;
 RETURN EXISTS(SELECT 1 FROM public.meeting_decisions d WHERE d.id=f.source_id AND d.meeting_id=s.meeting_id AND d.occurrence_id IS NOT DISTINCT FROM s.occurrence_id AND d.revision=f.source_revision AND date_trunc('milliseconds',d.updated_at)=f.source_updated_at AND d.status IN ('PROPOSED','DEFERRED') AND d.archived_at IS NULL);
END $$;

CREATE FUNCTION public.vaartiva_facilitation_granted(sid uuid, u uuid, p text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT COALESCE((SELECT c.decision='GRANTED' AND c.policy_version=k.version AND public.vaartiva_processing_policy_allows(s.workspace_id,p,k.version)
 FROM public.meeting_media_sessions s JOIN public.knowledge_governance_policies k ON k.workspace_id=s.workspace_id
 JOIN public.meeting_processing_consents c ON c.session_id=s.id AND c.user_id=u AND c.purpose=p
 WHERE s.id=sid AND s.ended_at IS NULL ORDER BY c.sequence DESC LIMIT 1),false)
$$;

CREATE FUNCTION public.vaartiva_facilitation_observer_allowed(sid uuid) RETURNS boolean
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE s public.meeting_media_sessions;
BEGIN
 SELECT * INTO s FROM public.meeting_media_sessions WHERE id=sid;
 IF s.id IS NULL OR s.ended_at IS NOT NULL OR NOT public.vaartiva_transcription_host(sid) THEN RETURN false;END IF;
 IF NOT EXISTS(SELECT 1 FROM public.meeting_ai_sessions a JOIN public.knowledge_governance_policies k ON k.workspace_id=s.workspace_id WHERE a.session_id=sid AND a.proactive_enabled AND k.proactive_facilitation_allowed AND k.version=a.policy_version) THEN RETURN false;END IF;
 IF EXISTS(SELECT 1 FROM public.guest_identities WHERE meeting_id=s.meeting_id AND status='ADMITTED' AND expires_at>clock_timestamp() AND occurrence_id IS NOT DISTINCT FROM s.occurrence_id) THEN RETURN false;END IF;
 RETURN NOT EXISTS(SELECT 1 FROM (
  SELECT m.user_id FROM public.meeting_participants p JOIN public.workspace_members m ON m.id=p.workspace_member_id AND m.removed_at IS NULL WHERE p.meeting_id=s.meeting_id
  UNION SELECT ar.user_id FROM public.admission_requests ar WHERE ar.meeting_id=s.meeting_id AND ar.status='ADMITTED' AND ar.expires_at>clock_timestamp() AND ar.occurrence_id IS NOT DISTINCT FROM s.occurrence_id
 ) audience WHERE NOT public.vaartiva_facilitation_granted(sid,audience.user_id,'PROACTIVE_FACILITATION'));
END $$;

CREATE FUNCTION public.vaartiva_facilitation_policy_guard() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF NEW.version=OLD.version AND (
  NEW.keyword_activation_allowed AND NOT OLD.keyword_activation_allowed
  OR NEW.proactive_facilitation_allowed AND NOT OLD.proactive_facilitation_allowed
 ) THEN
  RAISE EXCEPTION 'New purpose policy requires new version' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_facilitation_revoked() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF NEW.decision<>'GRANTED' AND NEW.purpose IN ('PROACTIVE_FACILITATION','KEYWORD_ACTIVATION') THEN
 IF NEW.purpose='KEYWORD_ACTIVATION' THEN DELETE FROM public.agent_executions e WHERE e.id IN(SELECT m.execution_id FROM public.private_assistant_messages m JOIN public.private_assistant_conversations c ON c.id=m.conversation_id WHERE m.keyword_session_id=NEW.session_id AND c.owner_id=NEW.user_id);END IF;
 UPDATE public.meeting_ai_interactions SET status='CANCELLED',audio_state='CANCELLED',response=NULL WHERE session_id=NEW.session_id AND status IN ('QUEUED','GENERATING','SPEAKING') AND ((NEW.purpose='PROACTIVE_FACILITATION' AND invocation_kind='PROACTIVE') OR (NEW.purpose='KEYWORD_ACTIVATION' AND invocation_kind='KEYWORD' AND requester_id=NEW.user_id));
 END IF;RETURN NULL;
END $$;

CREATE FUNCTION public.vaartiva_facilitation_status(sid uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE v jsonb;a public.meeting_ai_sessions;k public.knowledge_governance_policies;s public.meeting_media_sessions;u uuid:=public.vaartiva_registered_user_id();
BEGIN
 v:=public.vaartiva_ai_view(sid);SELECT * INTO s FROM public.meeting_media_sessions WHERE id=sid;
 SELECT * INTO a FROM public.meeting_ai_sessions WHERE session_id=sid;SELECT * INTO k FROM public.knowledge_governance_policies WHERE workspace_id=s.workspace_id;
 RETURN jsonb_build_object('sessionId',sid,'meetingId',s.meeting_id,'workspaceId',s.workspace_id,'policyVersion',k.version,'notice',k.notice,
 'keywordPhrases',k.keyword_phrases,'revision',COALESCE(a.facilitation_revision,1),'proactiveEnabled',COALESCE(a.proactive_enabled,false),'keywordEnabled',COALESCE(a.keyword_enabled,false),
 'proactiveAllowed',COALESCE(k.proactive_facilitation_allowed,false),'keywordAllowed',COALESCE(k.keyword_activation_allowed,false),
 'canManage',COALESCE(public.vaartiva_meeting_role(s.meeting_id)::text IN ('HOST','CO_HOST'),false),'ended',s.ended_at IS NOT NULL,
 'consents',(SELECT COALESCE(jsonb_object_agg(p,jsonb_build_object('decision',COALESCE(c.decision,'UNKNOWN'),'revision',COALESCE(c.sequence,0)::text)),'{}') FROM unnest(ARRAY['PROACTIVE_FACILITATION','KEYWORD_ACTIVATION']) p LEFT JOIN LATERAL(SELECT decision,sequence FROM public.meeting_processing_consents WHERE session_id=sid AND user_id=u AND purpose=p ORDER BY sequence DESC LIMIT 1)c ON true));
END $$;

CREATE FUNCTION public.vaartiva_fail_account_deletion(p_id uuid, p_lease uuid, p_code text, p_request_id uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $_$
DECLARE v_user uuid; v_attempt integer;
BEGIN
  IF p_code !~ '^[A-Z][A-Z0-9_]{0,63}$' THEN RETURN false; END IF;
  UPDATE account_deletion_requests SET status = 'PARTIAL', failure_code = p_code,
    lease_token = NULL, lease_until = NULL,
    next_attempt_at = CURRENT_TIMESTAMP + make_interval(secs => least(3600,60 * (attempt_count + 1)))
    WHERE id = p_id AND lease_token = p_lease
    RETURNING user_id,attempt_count INTO v_user,v_attempt;
  IF v_user IS NULL THEN RETURN false; END IF;
  INSERT INTO security_events(event_type,actor_type,actor_user_id,target_type,target_id,
    outcome,reason_code,request_id) VALUES
    ('privacy.deletion.partial','REGISTERED',v_user,'ACCOUNT_DELETION_REQUEST',p_id,
     'FAILURE',p_code,p_request_id);
  RETURN true;
END;
$_$;

CREATE FUNCTION public.vaartiva_fail_export(p_id uuid, p_lease uuid, p_code text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $_$
DECLARE v_user uuid;
BEGIN
  IF p_code !~ '^[A-Z][A-Z0-9_]{0,63}$' THEN
    RAISE EXCEPTION 'invalid export failure code' USING ERRCODE = '22023';
  END IF;
  UPDATE data_export_requests r SET status = 'FAILED', failure_code = p_code,
    lease_token = NULL, lease_until = NULL,
    next_attempt_at = CASE WHEN attempt_count < 3 THEN
      CURRENT_TIMESTAMP + make_interval(secs => attempt_count * 60) ELSE NULL END
  WHERE r.id = p_id AND r.status = 'PROCESSING' AND r.lease_token = p_lease
    RETURNING r.user_id INTO v_user;
  IF v_user IS NULL THEN RETURN false; END IF;
  INSERT INTO security_events(event_type,actor_type,actor_user_id,target_type,target_id,outcome,reason_code,request_id)
    VALUES ('privacy.export.failed','REGISTERED',v_user,'DATA_EXPORT_REQUEST',p_id,'FAILURE',p_code,gen_random_uuid());
  RETURN true;
END;
$_$;

CREATE FUNCTION public.vaartiva_fail_export_cleanup(p_id uuid, p_lease uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  UPDATE data_export_requests SET lease_token = NULL,
    lease_until = CURRENT_TIMESTAMP + interval '5 minutes',
    failure_code = 'STORAGE_DELETE_FAILED'
    WHERE id = p_id AND lease_token = p_lease AND status IN ('EXPIRED','CANCELLED');
  RETURN FOUND;
END;
$$;

CREATE FUNCTION public.vaartiva_fail_knowledge_ingestion(r uuid, token uuid, code text, terminal boolean, malicious boolean) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE row public.knowledge_ingestion_runs; d uuid;
BEGIN
 SELECT v.document_id INTO d FROM public.knowledge_ingestion_runs x JOIN public.knowledge_document_versions v ON v.id=x.version_id WHERE x.id=r;
 PERFORM id FROM public.knowledge_documents WHERE id=d FOR UPDATE;
 SELECT * INTO row FROM public.knowledge_ingestion_runs WHERE id=r AND status='PROCESSING' AND lease_token=token AND lease_until>clock_timestamp() FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 IF code NOT IN ('SCANNER_UNAVAILABLE','SCANNER_TIMEOUT','SCANNER_INDETERMINATE','MALWARE','UNSUPPORTED_FORMAT','INVALID_FORMAT','ENCRYPTED_FILE','EXTRACTION_TIMEOUT','EXTRACTION_LIMIT','EMPTY_DOCUMENT','STORAGE_FAILURE','WORKER_FAILURE','INVALID_RESULT') THEN code:='WORKER_FAILURE'; END IF;
 UPDATE public.knowledge_ingestion_runs SET status=CASE WHEN malicious OR terminal THEN 'REJECTED' WHEN row.attempts>=3 THEN 'FAILED' ELSE 'QUEUED' END,
 failure_code=code,lease_token=NULL,lease_until=NULL,next_attempt_at=clock_timestamp()+make_interval(secs=>LEAST(300,5*power(2,row.attempts)::integer)) WHERE id=r;
 UPDATE public.knowledge_document_versions SET status=CASE WHEN malicious THEN 'REJECTED' WHEN published_run_id IS NOT NULL THEN 'READY' WHEN terminal THEN 'REJECTED' WHEN row.attempts>=3 THEN 'FAILED' ELSE 'QUARANTINED' END,
 scan_status=CASE WHEN malicious THEN 'INFECTED' ELSE scan_status END WHERE id=row.version_id;
 IF malicious THEN
 UPDATE public.knowledge_documents SET active_version_id=(SELECT v.id FROM public.knowledge_document_versions v
 WHERE v.document_id=d AND v.status='READY' ORDER BY v.number DESC LIMIT 1)
 WHERE id=d AND active_version_id=row.version_id;
 END IF;
 INSERT INTO public.access_audits(workspace_id,meeting_id,actor_user_id,action,target_type,target_id,request_id,resulting_value)
 SELECT s.workspace_id,s.meeting_id,v.uploader_user_id,'knowledge.processing.failed','knowledge_version',v.id,r,code
 FROM public.knowledge_document_versions v JOIN public.knowledge_documents d ON d.id=v.document_id JOIN public.knowledge_scopes s ON s.id=d.scope_id WHERE v.id=row.version_id;
 RETURN true;
END $$;

CREATE FUNCTION public.vaartiva_fail_media_cleanup(p_session uuid, p_lease uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  UPDATE public.meeting_media_cleanup SET
    status=CASE WHEN attempt_count>=5 THEN 'FAILED' ELSE 'PENDING' END,
    next_attempt_at=CURRENT_TIMESTAMP+(interval '1 minute' * power(2,least(attempt_count,5))),
    lease_token=NULL,lease_until=NULL,failure_code='PROVIDER_CLEANUP_FAILED'
    WHERE session_id=p_session AND lease_token=p_lease AND status='PROCESSING';
  RETURN FOUND;
END;
$$;

CREATE FUNCTION public.vaartiva_fail_publication_snapshot(p uuid, token uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN UPDATE public.knowledge_publications SET failure_code='STORAGE_FAILURE' WHERE id=p AND status='PROCESSING' AND lease_token=token AND lease_until>clock_timestamp(); RETURN FOUND; END $$;

CREATE FUNCTION public.vaartiva_file_hold_guard() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF NEW.category='WORKSPACE_FILE' AND NEW.released_at IS NULL THEN
  PERFORM id FROM public.workspace_files WHERE id=NEW.resource_id FOR UPDATE;
  IF EXISTS(SELECT 1 FROM public.workspace_files WHERE id=NEW.resource_id AND (status='DELETED' OR lease_until>clock_timestamp())) THEN
   RAISE EXCEPTION 'File cleanup is already active or complete' USING ERRCODE='23514';
  END IF;
 END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_file_mention_members(f uuid, p_ids uuid[], p_query text, p_offset integer) RETURNS TABLE(id uuid, name text)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT wm.id,u.display_name::text FROM public.workspace_files x
 JOIN public.workspace_members wm ON wm.workspace_id=x.workspace_id AND wm.removed_at IS NULL
 JOIN public.users u ON u.id=wm.user_id AND u.lifecycle_state='ACTIVE'
 WHERE x.id=f AND public.vaartiva_can_read_workspace_file(f)
 AND (x.meeting_id IS NULL OR EXISTS(SELECT 1 FROM public.meeting_participants p WHERE p.meeting_id=x.meeting_id AND p.workspace_member_id=wm.id))
 AND CASE WHEN p_ids IS NOT NULL THEN cardinality(p_ids) BETWEEN 1 AND 10 AND wm.id=ANY(p_ids)
 ELSE length(btrim(p_query)) BETWEEN 2 AND 100 AND position(lower(btrim(p_query)) IN lower(u.display_name))>0 END
 ORDER BY wm.id LIMIT 21 OFFSET LEAST(10000,GREATEST(0,p_offset))
$$;

CREATE FUNCTION public.vaartiva_finish_account_deletion(p_id uuid, p_lease uuid, p_request_id uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE v_user uuid;
BEGIN
  SELECT user_id INTO v_user FROM account_deletion_requests WHERE id = p_id
    AND lease_token = p_lease AND lease_until > CURRENT_TIMESTAMP AND status = 'IN_PROGRESS'
    FOR UPDATE;
  IF v_user IS NULL THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM auth_accounts WHERE user_id = v_user)
    OR EXISTS (SELECT 1 FROM auth_sessions WHERE user_id = v_user)
    OR EXISTS (SELECT 1 FROM workspace_members m JOIN workspaces w ON w.id = m.workspace_id
      WHERE m.user_id = v_user AND m.removed_at IS NULL AND w.type = 'ORGANIZATION'::workspace_type)
    OR EXISTS (SELECT 1 FROM data_export_requests WHERE user_id = v_user
      AND status <> 'CANCELLED') THEN RETURN false; END IF;
  UPDATE data_export_requests SET cleanup_verified_at = CURRENT_TIMESTAMP,
    lease_token = NULL, lease_until = NULL WHERE user_id = v_user;
  UPDATE users SET lifecycle_state = 'DELETED' WHERE id = v_user;
  UPDATE account_deletion_requests SET status = 'COMPLETED',
    completed_at = CURRENT_TIMESTAMP, lease_token = NULL, lease_until = NULL,
    failure_code = NULL WHERE id = p_id;
  INSERT INTO security_events(event_type,actor_type,actor_user_id,target_type,target_id,
    outcome,request_id) VALUES
    ('privacy.deletion.completed','REGISTERED',v_user,'ACCOUNT_DELETION_REQUEST',p_id,
     'SUCCESS',p_request_id);
  RETURN true;
END;
$$;

CREATE FUNCTION public.vaartiva_finish_embedding(request uuid, token uuid, result jsonb, reported integer, code text, retryable boolean) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE usage public.embedding_usage; job public.knowledge_embedding_jobs; item jsonb; count integer:=0; max_index integer; cost bigint;
BEGIN
 SELECT * INTO usage FROM public.embedding_usage WHERE id=request FOR UPDATE;
 IF usage.id IS NULL OR usage.operation<>'DOCUMENT' THEN RETURN false; END IF;
 IF usage.status<>'RESERVED' THEN RETURN usage.status='SUCCEEDED'; END IF;
 SELECT * INTO job FROM public.knowledge_embedding_jobs WHERE id=usage.job_id FOR UPDATE;
 IF result IS NOT NULL AND reported BETWEEN 1 AND usage.reserved_tokens THEN
 cost:=ceil(reported::numeric*usage.micro_usd_per_million_tokens/1000000)::bigint;
 UPDATE public.embedding_usage SET status='SUCCEEDED',reported_tokens=reported,estimated_micro_usd=cost,finished_at=clock_timestamp() WHERE id=request;
 ELSE
 UPDATE public.embedding_usage SET status=CASE WHEN code IN ('PROCESSING_NOT_APPROVED','PROCESSING_DISABLED','INVALID_CONFIGURATION','WORKER_CAPACITY') THEN 'CANCELLED' ELSE 'UNKNOWN' END,failure_code=left(COALESCE(code,'INVALID_RESULT'),40),finished_at=clock_timestamp() WHERE id=request;
 END IF;
 IF job.lease_token IS DISTINCT FROM token OR job.status<>'PROCESSING' THEN RETURN false; END IF;
 IF NOT public.vaartiva_embedding_eligible(job.run_id,job.configuration_id)
 OR job.lease_until<=clock_timestamp()
 OR NOT EXISTS(SELECT 1 FROM public.embedding_configurations cfg WHERE cfg.id=usage.configuration_id
   AND (usage.policy_version=cfg.approved_policy_version OR usage.policy_version IS NULL AND cfg.processing_region IS NULL))
 THEN
 UPDATE public.knowledge_embedding_jobs SET status='CANCELLED',lease_token=NULL,lease_until=NULL WHERE id=job.id; RETURN false; END IF;
 IF result IS NOT NULL AND (reported IS NULL OR reported NOT BETWEEN 1 AND usage.reserved_tokens) THEN RAISE EXCEPTION 'Invalid usage' USING ERRCODE='23514'; END IF;
 IF result IS NULL THEN
 UPDATE public.knowledge_embedding_jobs SET status=CASE WHEN retryable AND attempts<3 THEN 'QUEUED' ELSE 'FAILED' END,failure_code=left(COALESCE(code,'PROVIDER_FAILURE'),40),lease_token=NULL,lease_until=NULL,next_attempt_at=clock_timestamp()+make_interval(secs=>10*power(2,attempts)::integer+(random()*5)::integer) WHERE id=job.id; RETURN false;
 END IF;
 IF jsonb_typeof(result)<>'array' OR jsonb_array_length(result)<>usage.item_count THEN RAISE EXCEPTION 'Invalid embeddings' USING ERRCODE='23514'; END IF;
 FOR item IN SELECT x FROM jsonb_array_elements(result) x LOOP
 IF jsonb_array_length(item->'vector')<>1536 OR NOT EXISTS(SELECT 1 FROM public.knowledge_chunks k WHERE k.run_id=job.run_id AND k.index=(item->>'index')::integer AND k.content_hash=item->>'contentHash' AND k.index>=job.next_index) THEN RAISE EXCEPTION 'Invalid embedding provenance' USING ERRCODE='23514'; END IF;
 INSERT INTO public.knowledge_embeddings(run_id,chunk_index,configuration_id,content_hash,embedding,usage_id) VALUES(job.run_id,(item->>'index')::integer,job.configuration_id,item->>'contentHash',(item->'vector')::text::vector,request) ON CONFLICT DO NOTHING;
 count:=count+1;max_index:=GREATEST(COALESCE(max_index,0),(item->>'index')::integer);
 END LOOP;
 UPDATE public.knowledge_embedding_jobs SET next_index=max_index+1,status=CASE WHEN EXISTS(SELECT 1 FROM public.knowledge_chunks WHERE run_id=job.run_id AND index>max_index) THEN 'QUEUED' ELSE 'READY' END,attempts=0,lease_token=NULL,lease_until=NULL,failure_code=NULL,next_attempt_at=clock_timestamp() WHERE id=job.id;
 RETURN true;
END $$;

CREATE FUNCTION public.vaartiva_finish_export(p_id uuid, p_lease uuid, p_size integer, p_checksum text, p_ttl_seconds integer) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $_$
DECLARE v_user uuid;
BEGIN
  IF p_size NOT BETWEEN 1 AND 20971520 OR p_checksum !~ '^[a-f0-9]{64}$'
    OR p_ttl_seconds NOT BETWEEN 60 AND 86400 THEN
    RAISE EXCEPTION 'invalid export artifact metadata' USING ERRCODE = '22023';
  END IF;
  UPDATE data_export_requests r SET status = 'READY', completed_at = CURRENT_TIMESTAMP,
    expires_at = CURRENT_TIMESTAMP + make_interval(secs => p_ttl_seconds),
    artifact_size = p_size, checksum = p_checksum, lease_token = NULL, lease_until = NULL
  FROM users u WHERE r.id = p_id AND r.user_id = u.id AND u.lifecycle_state = 'ACTIVE'
    AND r.status = 'PROCESSING' AND r.lease_token = p_lease
    AND r.lease_until > CURRENT_TIMESTAMP RETURNING r.user_id INTO v_user;
  IF v_user IS NULL THEN RETURN false; END IF;
  INSERT INTO security_events(event_type,actor_type,actor_user_id,target_type,target_id,outcome,request_id)
    VALUES ('privacy.export.completed','REGISTERED',v_user,'DATA_EXPORT_REQUEST',p_id,'SUCCESS',gen_random_uuid());
  RETURN true;
END;
$_$;

CREATE FUNCTION public.vaartiva_finish_export_cleanup(p_id uuid, p_lease uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  UPDATE data_export_requests SET cleanup_verified_at = CURRENT_TIMESTAMP,
    lease_token = NULL, lease_until = NULL, failure_code = NULL
    WHERE id = p_id AND lease_token = p_lease AND status IN ('EXPIRED','CANCELLED');
  RETURN FOUND;
END;
$$;

CREATE FUNCTION public.vaartiva_finish_knowledge_cleanup(v uuid, token uuid, remove_original boolean, success boolean) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 UPDATE public.knowledge_document_versions SET cleanup_lease=NULL,cleanup_until=NULL,
 display_name=CASE WHEN success AND remove_original AND EXISTS(SELECT 1 FROM public.knowledge_documents d WHERE d.id=knowledge_document_versions.document_id AND d.deleted_at IS NOT NULL) THEN 'Deleted source' ELSE display_name END,
 staging_cleaned_at=CASE WHEN success THEN clock_timestamp() ELSE staging_cleaned_at END,
 cleaned_at=CASE WHEN success AND remove_original THEN clock_timestamp() ELSE cleaned_at END,
 cleanup_after=clock_timestamp()+make_interval(secs=>LEAST(3600,10*power(2,LEAST(cleanup_attempts,8))::integer))
 WHERE id=v AND cleanup_lease=token AND cleanup_until>clock_timestamp();
 RETURN FOUND;
END $$;

CREATE FUNCTION public.vaartiva_finish_media_cleanup(p_session uuid, p_lease uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  UPDATE public.meeting_media_cleanup SET status='DONE',lease_token=NULL,lease_until=NULL,
    completed_at=CURRENT_TIMESTAMP,failure_code=NULL
    WHERE session_id=p_session AND lease_token=p_lease AND status='PROCESSING';
  RETURN FOUND;
END;
$$;

CREATE FUNCTION public.vaartiva_finish_meeting_handoff(p_meeting uuid, p_connection uuid) RETURNS bigint
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE actor record; current_connection public.meeting_connections%ROWTYPE;
BEGIN
  SELECT * INTO actor FROM public.vaartiva_media_credential_state(p_meeting);
  IF NOT FOUND THEN RAISE EXCEPTION 'Meeting unavailable' USING ERRCODE='42501'; END IF;
  SELECT * INTO current_connection FROM public.meeting_connections c
    WHERE c.session_id=actor.session_id AND c.identity=actor.identity FOR UPDATE;
  IF current_connection.status='ACTIVE' AND current_connection.active_connection_id=p_connection THEN
    RETURN current_connection.revision;
  END IF;
  IF current_connection.status<>'TRANSFERRING' OR current_connection.pending_connection_id<>p_connection
    OR current_connection.lease_until<CURRENT_TIMESTAMP THEN
    RAISE EXCEPTION 'Handoff conflict' USING ERRCODE='23505';
  END IF;
  UPDATE public.meeting_connections c SET status='ACTIVE',active_connection_id=p_connection,
    pending_connection_id=NULL,revision=c.revision+1,lease_until=CURRENT_TIMESTAMP+interval '30 seconds',
    updated_at=CURRENT_TIMESTAMP WHERE c.session_id=actor.session_id AND c.identity=actor.identity
    RETURNING * INTO current_connection;
  RETURN current_connection.revision;
END;
$$;

CREATE FUNCTION public.vaartiva_finish_note_projection(vid uuid, hash text, projection text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF vid IS NULL OR hash IS NULL OR projection IS NULL OR length(projection)>100000 THEN RAISE EXCEPTION 'Invalid projection'; END IF;
 UPDATE public.document_versions SET search_text=projection WHERE id=vid AND search_text IS NULL AND digest=hash;
 RETURN FOUND;
END $$;

CREATE FUNCTION public.vaartiva_finish_query_embedding(request uuid, reported integer, code text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE usage public.embedding_usage;
BEGIN
 SELECT * INTO usage FROM public.embedding_usage WHERE id=request AND user_id=public.vaartiva_registered_user_id() AND operation='QUERY' FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 IF usage.status<>'RESERVED' THEN RETURN usage.status='SUCCEEDED'; END IF;
 IF reported IS NOT NULL AND reported NOT BETWEEN 1 AND usage.reserved_tokens THEN RAISE EXCEPTION 'Invalid usage' USING ERRCODE='23514'; END IF;
 UPDATE public.embedding_usage SET status=CASE WHEN reported IS NOT NULL THEN 'SUCCEEDED' WHEN code IN ('PROCESSING_NOT_APPROVED','PROCESSING_DISABLED','INVALID_CONFIGURATION','WORKER_CAPACITY') THEN 'CANCELLED' ELSE 'UNKNOWN' END,
 reported_tokens=reported,estimated_micro_usd=CASE WHEN reported IS NULL THEN NULL ELSE ceil(reported::numeric*micro_usd_per_million_tokens/1000000)::bigint END,
 failure_code=left(code,40),finished_at=clock_timestamp() WHERE id=request;
 RETURN true;
END $$;

CREATE FUNCTION public.vaartiva_finish_workspace_file_cleanup(p_file uuid, p_lease uuid, success boolean) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE row public.workspace_files;
BEGIN
 IF NOT pg_has_role(session_user,'vaartiva_privacy','member') AND NOT COALESCE(public.vaartiva_can_manage_workspace_file(p_file),false) THEN RAISE EXCEPTION 'File unavailable' USING ERRCODE='42501'; END IF;
 SELECT * INTO row FROM public.workspace_files WHERE id=p_file AND status='DELETING' AND lease_token=p_lease AND lease_until>clock_timestamp() FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 UPDATE public.workspace_files SET status=CASE WHEN success THEN 'DELETED' ELSE 'DELETING' END,deleted_at=CASE WHEN success THEN clock_timestamp() ELSE NULL END,
 lease_token=NULL,lease_until=NULL,next_attempt_at=clock_timestamp()+interval '1 second'*LEAST(600,10*GREATEST(1,row.cleanup_attempts)),revision=revision+1 WHERE id=p_file;
 INSERT INTO public.security_events(event_type,actor_type,target_type,target_id,outcome,reason_code,request_id)
 VALUES('file.cleanup.finished','SYSTEM','WORKSPACE_FILE',p_file,CASE WHEN success THEN 'SUCCESS' ELSE 'FAILURE' END,CASE WHEN success THEN NULL ELSE 'STORAGE_RETRY' END,gen_random_uuid());
 RETURN true;
END $$;

CREATE FUNCTION public.vaartiva_get_deletion_progress(op uuid, w uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN IF NOT public.vaartiva_deletion_access(op) OR NOT EXISTS(SELECT 1 FROM public.knowledge_deletion_operations WHERE id=op AND workspace_id=w) THEN RAISE EXCEPTION 'Deletion unavailable' USING ERRCODE='42501'; END IF; RETURN public.vaartiva_deletion_progress(op); END $$;

CREATE FUNCTION public.vaartiva_get_knowledge_session(w uuid, m uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE result jsonb;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.meetings meeting WHERE meeting.id=m AND meeting.workspace_id=w) OR public.vaartiva_meeting_role(m) IS NULL THEN RAISE EXCEPTION 'Knowledge unavailable' USING ERRCODE='42501'; END IF;
 SELECT jsonb_build_object('id',s.id,'occurrenceId',s.occurrence_id,'endedAt',s.ended_at) INTO result FROM public.meeting_media_sessions s WHERE s.workspace_id=w AND s.meeting_id=m ORDER BY s.started_at DESC,s.id DESC LIMIT 1;
 RETURN result;
END $$;

CREATE FUNCTION public.vaartiva_governance_version_guard() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF NEW.version=OLD.version AND (
 (NEW.notice,NEW.approval_reference,NEW.transcript_max_age_seconds,NEW.memory_max_age_seconds,NEW.transcription_provider_id,NEW.transcription_max_age_seconds)
 IS DISTINCT FROM (OLD.notice,OLD.approval_reference,OLD.transcript_max_age_seconds,OLD.memory_max_age_seconds,OLD.transcription_provider_id,OLD.transcription_max_age_seconds)
 OR NEW.transcript_indexing_allowed AND NOT OLD.transcript_indexing_allowed
 OR NEW.personal_memory_allowed AND NOT OLD.personal_memory_allowed
 OR NEW.organization_memory_allowed AND NOT OLD.organization_memory_allowed
 OR NEW.live_transcription_allowed AND NOT OLD.live_transcription_allowed
 OR NEW.selective_transcription_allowed AND NOT OLD.selective_transcription_allowed)
 THEN RAISE EXCEPTION 'Material policy changes require a new approved version' USING ERRCODE='23514'; END IF;
 NEW.updated_at:=clock_timestamp(); RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_guest_id() RETURNS uuid
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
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

CREATE FUNCTION public.vaartiva_guest_issuer_authorized() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT current_setting('vaartiva.purpose', true) = 'guest_redeem'
    AND public.vaartiva_token_digest() IS NOT NULL
    AND EXISTS (SELECT 1 FROM public.guest_invitations gi
      JOIN public.meetings mt ON mt.id = gi.meeting_id AND mt.workspace_id = gi.workspace_id
      JOIN public.workspace_members wm ON wm.id = gi.issued_by_membership_id
        AND wm.workspace_id = gi.workspace_id AND wm.removed_at IS NULL
      WHERE gi.token_hash = public.vaartiva_token_digest()
        AND (mt.created_by_membership_id = wm.id OR EXISTS (
          SELECT 1 FROM public.meeting_participants mp
          WHERE mp.meeting_id = mt.id AND mp.workspace_id = mt.workspace_id
            AND mp.workspace_member_id = wm.id AND mp.role IN ('HOST','CO_HOST'))))
$$;

CREATE FUNCTION public.vaartiva_has_schedule(p_meeting uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT EXISTS (SELECT 1 FROM public.meeting_schedules WHERE meeting_id=p_meeting)
$$;

CREATE FUNCTION public.vaartiva_heartbeat_meeting_connection(p_meeting uuid, p_connection uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE actor record;
BEGIN
  SELECT * INTO actor FROM public.vaartiva_media_credential_state(p_meeting);
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE public.meeting_connections c SET lease_until=CURRENT_TIMESTAMP+interval '30 seconds',updated_at=CURRENT_TIMESTAMP
    WHERE c.session_id=actor.session_id AND c.identity=actor.identity AND c.status='ACTIVE'
      AND c.active_connection_id=p_connection;
  RETURN FOUND;
END;
$$;

CREATE FUNCTION public.vaartiva_import_document_current(did uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT NOT EXISTS(SELECT 1 FROM connector_document_imports i WHERE i.document_id=did) OR EXISTS(SELECT 1 FROM connector_document_imports i JOIN integration_connections c ON c.id=i.connection_id WHERE i.document_id=did AND i.owner_id=vaartiva_registered_user_id() AND c.status='CONNECTED' AND c.authorization_revision=i.authorization_revision)
$$;

CREATE FUNCTION public.vaartiva_import_document_deleted() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL THEN
 DELETE FROM connector_action_proposals p USING connector_document_imports i WHERE i.document_id=NEW.id AND p.execution_id IS NULL AND p.connection_id=i.connection_id AND p.envelope->'source'->>'id'=i.external_id AND p.envelope->'source'->>'scopeId'=i.scope_id::text;
 END IF;RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_import_job_permitted(jid uuid, lease uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT EXISTS(SELECT 1 FROM knowledge_ingestion_runs r JOIN knowledge_document_versions v ON v.id=r.version_id WHERE r.id=jid AND r.lease_token=lease AND NOT EXISTS(SELECT 1 FROM connector_document_imports i JOIN integration_connections c ON c.id=i.connection_id WHERE i.document_id=v.document_id AND (c.status<>'CONNECTED' OR c.authorization_revision<>i.authorization_revision)))
$$;

CREATE FUNCTION public.vaartiva_import_proposals_deleted() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 DELETE FROM connector_action_proposals WHERE execution_id IS NULL AND connection_id=OLD.connection_id AND envelope->'source'->>'kind' IN ('drive','external-artifact') AND envelope->'source'->>'id'=OLD.external_id AND envelope->'source'->>'scopeId'=OLD.scope_id::text;
 RETURN OLD;
END $$;

CREATE FUNCTION public.vaartiva_invitation_issuer(p_membership uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT public.vaartiva_registered_user_id() IS NOT NULL
    AND current_setting('vaartiva.purpose', true) = 'invitation_accept'
    AND EXISTS (SELECT 1 FROM public.workspace_invitations wi
      JOIN public.users u ON lower(btrim(u.email)) = wi.email
      WHERE wi.invited_by_membership_id = p_membership
        AND wi.token_hash = public.vaartiva_token_digest()
        AND u.id = public.vaartiva_registered_user_id() AND u.email_verified)
$$;

CREATE FUNCTION public.vaartiva_invitation_recipient(p_invitation uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT public.vaartiva_registered_user_id() IS NOT NULL
    AND current_setting('vaartiva.purpose', true) = 'invitation_accept'
    AND EXISTS (SELECT 1 FROM public.workspace_invitations wi
      JOIN public.users u ON lower(btrim(u.email)) = wi.email
      JOIN public.workspace_members issuer ON issuer.id = wi.invited_by_membership_id
        AND issuer.workspace_id = wi.workspace_id AND issuer.removed_at IS NULL
      WHERE wi.id = p_invitation AND wi.token_hash = public.vaartiva_token_digest()
        AND u.id = public.vaartiva_registered_user_id() AND u.email_verified
        AND (issuer.role = 'OWNER' OR (issuer.role = 'ADMIN' AND wi.role = 'MEMBER')))
$$;

CREATE FUNCTION public.vaartiva_issue_privacy_challenge(p_purpose text, p_hash text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $_$
DECLARE v_user uuid; v_session uuid;
BEGIN
  v_user := vaartiva_registered_user_id();
  v_session := vaartiva_uuid_setting('vaartiva.session_id');
  IF v_user IS NULL OR p_purpose NOT IN ('EXPORT','DELETE')
    OR p_hash !~ '^[a-f0-9]{64}$' THEN RETURN false; END IF;
  PERFORM 1 FROM users WHERE id = v_user AND lifecycle_state = 'ACTIVE' FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM privacy_challenges WHERE user_id = v_user
    AND purpose = p_purpose AND created_at > CURRENT_TIMESTAMP - interval '1 minute')
    OR (SELECT count(*) FROM privacy_challenges WHERE user_id = v_user
      AND purpose = p_purpose AND created_at > CURRENT_TIMESTAMP - interval '1 day') >= 20 THEN
    RETURN false;
  END IF;
  INSERT INTO privacy_challenges(user_id,session_id,purpose,token_hash)
    VALUES (v_user,v_session,p_purpose,p_hash);
  RETURN true;
END;
$_$;

CREATE FUNCTION public.vaartiva_join_invitation_anchor(p_digest text) RETURNS uuid
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $_$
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
$_$;

CREATE FUNCTION public.vaartiva_join_invitation_details(p_meeting uuid) RETURNS TABLE(id uuid, workspace_id uuid, title text, public_meeting_id character varying, requires_passcode boolean, passcode_hash text, status public.meeting_status)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT m.id,m.workspace_id,m.title,m.public_meeting_id,m.requires_passcode,m.passcode_hash,m.status
  FROM public.meetings m WHERE m.id=p_meeting AND public.vaartiva_join_invitation_matches(m.id)
$$;

CREATE FUNCTION public.vaartiva_join_invitation_matches(p_meeting uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT coalesce(current_setting('vaartiva.purpose',true)='meeting_join'
 AND p_meeting=public.vaartiva_meeting_scope()
 AND p_meeting=public.vaartiva_join_invitation_anchor(current_setting('vaartiva.token_hash',true)),false)
$$;

CREATE FUNCTION public.vaartiva_joinable_occurrence(p_meeting uuid) RETURNS uuid
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT o.id FROM public.meeting_occurrences o
  JOIN public.meeting_schedules s ON s.id=o.schedule_id
  JOIN public.meetings m ON m.id=o.meeting_id
  WHERE o.meeting_id=p_meeting AND s.cancelled_at IS NULL
    AND o.status='SCHEDULED' AND m.status IN ('SCHEDULED','IN_PROGRESS')
    AND o.starts_at <= CURRENT_TIMESTAMP + interval '30 minutes'
    AND (o.ends_at > CURRENT_TIMESTAMP OR EXISTS (
      SELECT 1 FROM public.meeting_media_sessions ms WHERE ms.occurrence_id=o.id AND ms.ended_at IS NULL))
  ORDER BY o.starts_at,o.id LIMIT 1
$$;

CREATE FUNCTION public.vaartiva_keyword_authorized(sid uuid, track uuid, consent bigint) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT public.vaartiva_keyword_track_allowed(sid,track,public.vaartiva_registered_user_id(),consent)
$$;

CREATE FUNCTION public.vaartiva_keyword_phrase_policy_guard() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF NEW.keyword_phrases IS DISTINCT FROM OLD.keyword_phrases AND NEW.version=OLD.version THEN RAISE EXCEPTION 'Phrase changes require a new purpose policy version' USING ERRCODE='23514';END IF;RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_keyword_track_allowed(sid uuid, track uuid, u uuid, consent bigint) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT EXISTS(SELECT 1 FROM public.meeting_audio_tracks t JOIN public.meeting_ai_sessions a ON a.session_id=t.session_id
 JOIN public.meeting_connections c ON c.session_id=t.session_id AND c.identity=t.identity
 WHERE t.id=track AND t.session_id=sid AND t.user_id=u AND t.ended_at IS NULL AND NOT t.muted
 AND t.observed_at>clock_timestamp()-interval '3 seconds' AND c.status='ACTIVE' AND c.revision=t.connection_revision AND c.lease_until>clock_timestamp()
 AND a.keyword_enabled AND public.vaartiva_facilitation_granted(sid,u,'KEYWORD_ACTIVATION')
 AND consent=(SELECT sequence FROM public.meeting_processing_consents WHERE session_id=sid AND user_id=u AND purpose='KEYWORD_ACTIVATION' ORDER BY sequence DESC LIMIT 1))
$$;

CREATE FUNCTION public.vaartiva_knowledge_access(s uuid, operation text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT operation IN ('read','write','manage') AND EXISTS(
 SELECT 1 FROM public.knowledge_scopes k
 JOIN public.workspaces w ON w.id=k.workspace_id AND w.closed_at IS NULL
 JOIN public.workspace_members m ON m.workspace_id=k.workspace_id AND m.user_id=public.vaartiva_registered_user_id() AND m.removed_at IS NULL
 JOIN public.workspace_members owner ON owner.id=k.owner_membership_id
 WHERE k.id=s AND CASE k.visibility
 WHEN 'PRIVATE' THEN owner.removed_at IS NULL AND (m.id=k.owner_membership_id OR (operation<>'manage' AND EXISTS(
  SELECT 1 FROM public.knowledge_access_grants g WHERE g.scope_id=k.id AND g.membership_id=m.id AND (g.permission='WRITE' OR operation='read'))))
 WHEN 'ORGANIZATION' THEN w.type='ORGANIZATION' AND (operation<>'manage' OR m.role IN ('OWNER','ADMIN'))
 WHEN 'MEETING' THEN public.vaartiva_meeting_role(k.meeting_id) IS NOT NULL AND (operation<>'manage' OR public.vaartiva_meeting_role(k.meeting_id) IN ('HOST','CO_HOST'))
 ELSE false END)
$$;

CREATE FUNCTION public.vaartiva_knowledge_account_lifecycle() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF NEW.lifecycle_state='DELETION_PENDING' AND OLD.lifecycle_state='ACTIVE' THEN
  UPDATE public.knowledge_documents d SET deleted_at=clock_timestamp(),title='Deleted source'
  FROM public.knowledge_scopes s JOIN public.workspace_members m ON m.id=s.owner_membership_id
  WHERE d.scope_id=s.id AND s.visibility='PRIVATE' AND m.user_id=NEW.id AND d.deleted_at IS NULL;
 ELSIF NEW.lifecycle_state='DELETED' AND OLD.lifecycle_state<>'DELETED' THEN
  IF EXISTS(SELECT 1 FROM public.knowledge_document_versions v JOIN public.knowledge_documents d ON d.id=v.document_id
   JOIN public.knowledge_scopes s ON s.id=d.scope_id JOIN public.workspace_members m ON m.id=s.owner_membership_id
   WHERE s.visibility='PRIVATE' AND m.user_id=NEW.id AND v.cleaned_at IS NULL) THEN
   RAISE EXCEPTION 'Knowledge cleanup incomplete' USING ERRCODE='55000';
  END IF;
 END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_knowledge_delete_guard() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN
  IF OLD.deleted_at IS NOT NULL OR NEW.deleted_at IS NULL OR public.vaartiva_knowledge_held(OLD.id) THEN RAISE EXCEPTION 'Knowledge deletion unavailable' USING ERRCODE='23514'; END IF;
  DELETE FROM public.knowledge_chunks WHERE run_id IN (SELECT r.id FROM public.knowledge_ingestion_runs r JOIN public.knowledge_document_versions v ON v.id=r.version_id WHERE v.document_id=OLD.id);
  UPDATE public.knowledge_ingestion_runs SET status='CANCELLED',blocks=NULL,result_hash=NULL,lease_token=NULL,lease_until=NULL WHERE version_id IN(SELECT id FROM public.knowledge_document_versions WHERE document_id=OLD.id);
 END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_knowledge_document_access(d uuid, operation text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT EXISTS(SELECT 1 FROM public.knowledge_documents x WHERE x.id=d AND x.deleted_at IS NULL AND public.vaartiva_knowledge_access(x.scope_id,operation)
 AND NOT EXISTS(SELECT 1 FROM public.knowledge_publications p WHERE p.derivative_document_id=x.id AND (p.status<>'PUBLISHED' OR operation='write')))
 AND public.vaartiva_import_document_current(d) AND public.vaartiva_transcript_document_eligible(d)
 AND (operation<>'write' OR NOT EXISTS(SELECT 1 FROM public.transcript_segments WHERE document_id=d))
$$;

CREATE FUNCTION public.vaartiva_knowledge_held(d uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT EXISTS(SELECT 1 FROM public.retention_holds WHERE category='KNOWLEDGE_DOCUMENT' AND resource_id=d AND released_at IS NULL)
$$;

CREATE FUNCTION public.vaartiva_knowledge_hold_guard() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF NEW.category='KNOWLEDGE_DOCUMENT' AND NEW.released_at IS NULL THEN
  PERFORM id FROM public.knowledge_documents WHERE id=NEW.resource_id FOR UPDATE;
  IF EXISTS(SELECT 1 FROM public.knowledge_documents WHERE id=NEW.resource_id AND deleted_at IS NOT NULL) OR
   EXISTS(SELECT 1 FROM public.knowledge_document_versions WHERE document_id=NEW.resource_id AND (cleaned_at IS NOT NULL OR cleanup_until>clock_timestamp())) THEN
   RAISE EXCEPTION 'Knowledge cleanup active or complete' USING ERRCODE='23514';
  END IF;
 END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_knowledge_presentation(d uuid) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT CASE WHEN NOT public.vaartiva_knowledge_document_access(d,'read') THEN NULL WHEN EXISTS(SELECT 1 FROM public.knowledge_publications p WHERE p.derivative_document_id=d AND p.status='PUBLISHED') THEN 'PUBLISHED_DERIVATIVE' ELSE 'ORIGINAL' END
$$;

CREATE FUNCTION public.vaartiva_knowledge_run_access(r uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT EXISTS(SELECT 1 FROM public.knowledge_ingestion_runs x WHERE x.id=r AND public.vaartiva_knowledge_version_access(x.version_id))
$$;

CREATE FUNCTION public.vaartiva_knowledge_version_access(v uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT public.vaartiva_transcript_version_eligible(v) AND EXISTS(SELECT 1 FROM public.knowledge_document_versions x WHERE x.id=v AND public.vaartiva_knowledge_document_access(x.document_id,'read'))
$$;

CREATE FUNCTION public.vaartiva_knowledge_version_guard() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE n integer;
BEGIN
 IF TG_OP='INSERT' THEN
  SELECT next_number INTO n FROM public.knowledge_documents WHERE id=NEW.document_id AND deleted_at IS NULL FOR UPDATE;
  IF n IS NULL OR NEW.number<>n THEN RAISE EXCEPTION 'Version allocation conflict' USING ERRCODE='23514'; END IF;
  UPDATE public.knowledge_documents SET next_number=n+1,updated_at=clock_timestamp() WHERE id=NEW.document_id;
  RETURN NEW;
 END IF;
 IF (NEW.id,NEW.document_id,NEW.number,NEW.uploader_user_id,NEW.content_type,NEW.size_bytes,NEW.sha256,NEW.staging_key,NEW.object_key,NEW.request_id,NEW.request_digest,NEW.expires_at,NEW.created_at) IS DISTINCT FROM
 (OLD.id,OLD.document_id,OLD.number,OLD.uploader_user_id,OLD.content_type,OLD.size_bytes,OLD.sha256,OLD.staging_key,OLD.object_key,OLD.request_id,OLD.request_digest,OLD.expires_at,OLD.created_at) THEN
 RAISE EXCEPTION 'Knowledge content identity is immutable' USING ERRCODE='23514'; END IF;
 IF NEW.display_name IS DISTINCT FROM OLD.display_name AND NOT (NEW.cleaned_at IS NOT NULL AND EXISTS(SELECT 1 FROM public.knowledge_documents d WHERE d.id=NEW.document_id AND d.deleted_at IS NOT NULL)) THEN
 RAISE EXCEPTION 'Knowledge filename is immutable until deletion' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_live_agenda_admission(p_meeting uuid, p_occurrence uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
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

CREATE FUNCTION public.vaartiva_live_meeting_admission(p_meeting uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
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

CREATE FUNCTION public.vaartiva_local_ai_authorization(w uuid) RETURNS integer
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 PERFORM public.vaartiva_workspace_ai_member(w,false);
 RETURN (SELECT max_age_seconds FROM public.ai_deployment_authorizations WHERE id='local-synthetic' AND revoked_at IS NULL);
END $$;

CREATE FUNCTION public.vaartiva_local_deepgram_meeting(approval jsonb, mid uuid) RETURNS boolean
    LANGUAGE sql STABLE
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT COALESCE(approval->'revoked'='false'::jsonb AND approval->>'meetingId'=mid::text
  AND EXISTS(SELECT 1 FROM public.meetings m WHERE m.id=mid AND m.status IN ('SCHEDULED','IN_PROGRESS'))
  AND NOT EXISTS(SELECT 1 FROM public.meeting_schedules WHERE meeting_id=mid AND recurrence IS NOT NULL)
  AND approval->'membershipIds'=(
    SELECT CASE WHEN count(*)=2 AND count(u.id)=2
     THEN jsonb_agg(p.workspace_member_id::text ORDER BY p.workspace_member_id::text) END
    FROM public.meeting_participants p
    LEFT JOIN public.workspace_members m ON m.workspace_id=p.workspace_id AND m.id=p.workspace_member_id AND m.removed_at IS NULL
    LEFT JOIN public.users u ON u.id=m.user_id AND u.lifecycle_state='ACTIVE' AND u.email_verified
    WHERE p.meeting_id=mid
  ),false)
$$;

CREATE FUNCTION public.vaartiva_lock_join_link(mid uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF NOT public.vaartiva_join_invitation_matches(mid) THEN RETURN false; END IF;
 PERFORM 1 FROM public.workspaces WHERE id=(SELECT workspace_id FROM public.meetings WHERE id=mid) FOR UPDATE;
 PERFORM 1 FROM public.meetings WHERE id=mid FOR UPDATE;
 RETURN public.vaartiva_join_invitation_matches(mid);
END $$;

CREATE FUNCTION public.vaartiva_lock_keyword_budget(sid uuid, rid uuid, destination text, conversation uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE s public.meeting_media_sessions;u uuid:=public.vaartiva_registered_user_id();
BEGIN
 SELECT * INTO s FROM public.meeting_media_sessions WHERE id=sid FOR UPDATE;
 IF s.id IS NULL OR s.ended_at IS NOT NULL OR u IS NULL OR public.vaartiva_meeting_role(s.meeting_id) IS NULL OR destination NOT IN ('public','private') THEN RETURN false;END IF;
 IF destination='private' AND NOT EXISTS(SELECT 1 FROM public.private_assistant_conversations WHERE id=conversation AND owner_id=u AND workspace_id=s.workspace_id AND meeting_id=s.meeting_id AND occurrence_id IS NOT DISTINCT FROM s.occurrence_id AND deleted_at IS NULL) THEN RETURN false;END IF;
 IF destination='public' AND EXISTS(SELECT 1 FROM public.meeting_ai_interactions WHERE id=rid AND session_id=sid AND requester_id=u AND invocation_kind='KEYWORD') THEN RETURN true;END IF;
 IF destination='private' AND EXISTS(SELECT 1 FROM public.private_assistant_messages m WHERE m.id=rid AND m.conversation_id=conversation AND m.keyword_session_id=sid) THEN RETURN true;END IF;
 IF EXISTS(SELECT 1 FROM public.meeting_ai_interactions WHERE id=rid AND requester_id=u) OR EXISTS(SELECT 1 FROM public.private_assistant_messages m JOIN public.private_assistant_conversations c ON c.id=m.conversation_id WHERE m.id=rid AND c.owner_id=u AND m.keyword_session_id=sid) THEN RETURN false;END IF;
 RETURN NOT EXISTS(SELECT 1 FROM public.meeting_ai_interactions WHERE session_id=sid AND requester_id=u AND invocation_kind='KEYWORD' AND created_at>clock_timestamp()-interval '10 seconds')
 AND NOT EXISTS(SELECT 1 FROM public.private_assistant_messages m JOIN public.private_assistant_conversations c ON c.id=m.conversation_id WHERE c.owner_id=u AND m.keyword_session_id=sid AND m.created_at>clock_timestamp()-interval '10 seconds');
END $$;

CREATE FUNCTION public.vaartiva_lock_media_meeting(p_meeting uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  IF public.vaartiva_registered_user_id() IS NULL AND public.vaartiva_guest_id() IS NULL THEN RETURN false; END IF;
  PERFORM 1 FROM public.meetings WHERE id=p_meeting FOR SHARE;
  RETURN FOUND;
END;
$$;

CREATE FUNCTION public.vaartiva_lock_meeting(p_meeting uuid) RETURNS TABLE(id uuid, "workspaceId" uuid, status text, "creatorId" uuid, title text)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE v_workspace uuid;
BEGIN
  SELECT m.workspace_id INTO v_workspace FROM public.meetings m WHERE m.id = p_meeting;
  IF v_workspace IS NULL OR NOT (
    public.vaartiva_can_manage_meeting(p_meeting)
    OR (current_setting('vaartiva.purpose', true) = 'guest_redeem'
      AND public.vaartiva_token_meeting(p_meeting))
  ) THEN RETURN; END IF;
  PERFORM 1 FROM public.workspaces w WHERE w.id = v_workspace FOR UPDATE;
  RETURN QUERY SELECT m.id, m.workspace_id, m.status::text,
    m.created_by_membership_id, m.title FROM public.meetings m
    WHERE m.id = p_meeting AND m.workspace_id = v_workspace FOR UPDATE;
END;
$$;

CREATE FUNCTION public.vaartiva_lock_poll_scope(p_meeting uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_workspace uuid;
BEGIN
  IF public.vaartiva_meeting_scope() IS DISTINCT FROM p_meeting
     OR NOT public.vaartiva_can_read_meeting(p_meeting) THEN
    RETURN false;
  END IF;

  SELECT m.workspace_id INTO v_workspace FROM public.meetings m WHERE m.id = p_meeting;
  PERFORM 1 FROM public.workspaces w WHERE w.id = v_workspace FOR KEY SHARE;
  IF NOT FOUND THEN RETURN false; END IF;

  PERFORM 1 FROM public.meetings m
    WHERE m.id = p_meeting AND m.workspace_id = v_workspace FOR SHARE;
  RETURN FOUND AND public.vaartiva_can_read_meeting(p_meeting);
END;
$$;

CREATE FUNCTION public.vaartiva_lock_workspace(p_workspace uuid) RETURNS TABLE(id uuid, name text, type text)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  IF public.vaartiva_active_membership(p_workspace) IS NULL AND NOT (
    public.vaartiva_registered_user_id() IS NOT NULL
    AND current_setting('vaartiva.purpose', true) = 'invitation_accept'
    AND EXISTS (SELECT 1 FROM public.workspace_invitations wi
      WHERE wi.workspace_id = p_workspace AND wi.token_hash = public.vaartiva_token_digest())
  ) THEN RETURN; END IF;
  RETURN QUERY SELECT w.id, w.name, w.type::text FROM public.workspaces w
    WHERE w.id = p_workspace FOR UPDATE;
END;
$$;

CREATE FUNCTION public.vaartiva_managed_capture_audience(s uuid) RETURNS TABLE(identity text, user_id uuid)
    LANGUAGE sql STABLE
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT c.identity,u.id
 FROM public.meeting_media_sessions sess JOIN public.meeting_connections c ON c.session_id=sess.id
 LEFT JOIN public.meeting_participants p ON 'r_'||p.id::text=c.identity AND p.meeting_id=sess.meeting_id
  AND p.workspace_id=sess.workspace_id AND p.role IN ('HOST','CO_HOST')
 LEFT JOIN public.admission_requests a ON 'a_'||a.id::text=c.identity AND a.workspace_id=sess.workspace_id
  AND a.meeting_id=sess.meeting_id AND a.occurrence_id IS NOT DISTINCT FROM sess.occurrence_id
  AND a.status='ADMITTED' AND a.expires_at>statement_timestamp()
 LEFT JOIN public.workspace_members m ON m.workspace_id=sess.workspace_id AND m.removed_at IS NULL
  AND (m.id=p.workspace_member_id OR m.user_id=a.user_id)
 LEFT JOIN public.users u ON u.id=m.user_id AND u.email_verified AND u.lifecycle_state='ACTIVE'
 WHERE sess.id=s AND sess.ended_at IS NULL AND c.status IN ('ACTIVE','TRANSFERRING')
  AND c.lease_until>statement_timestamp()
$$;

CREATE FUNCTION public.vaartiva_managed_room_consents(s uuid, v text) RETURNS boolean
    LANGUAGE sql STABLE
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT NOT EXISTS(SELECT 1 FROM public.meeting_media_sessions ms JOIN public.guest_identities g
   ON g.workspace_id=ms.workspace_id AND g.meeting_id=ms.meeting_id AND g.occurrence_id IS NOT DISTINCT FROM ms.occurrence_id
   WHERE ms.id=s AND g.status='ADMITTED' AND g.expires_at>statement_timestamp())
 AND NOT EXISTS(SELECT 1 FROM public.vaartiva_managed_capture_audience(s) a
   WHERE a.user_id IS NULL OR NOT COALESCE((SELECT c.decision='GRANTED' AND c.policy_version=v
    FROM public.meeting_processing_consents c WHERE c.session_id=s AND c.user_id=a.user_id
    AND c.purpose='LIVE_TRANSCRIPTION' ORDER BY c.sequence DESC LIMIT 1),false))
$$;

CREATE FUNCTION public.vaartiva_managed_transcription_mode(w uuid) RETURNS text
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 PERFORM public.vaartiva_workspace_ai_member(w,false);
 RETURN (public.vaartiva_transcription_deployment(w)).mode;
END $$;

CREATE FUNCTION public.vaartiva_measure_assistant_speech(sid uuid, dispatch uuid, gen integer, owner uuid, rid uuid, part integer, characters integer) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF part IS NULL OR part NOT BETWEEN 0 AND 63 OR characters IS NULL OR characters NOT BETWEEN 1 AND 4000
 OR public.vaartiva_ai_work(sid,dispatch,gen,owner,rid,'check',NULL,'[]',NULL) IS NULL
 OR NOT EXISTS(SELECT 1 FROM public.meeting_ai_interactions r WHERE r.id=rid AND r.session_id=sid
             AND r.stream_segments->part->>'audioState'='PUBLISHED')
 THEN RETURN false; END IF;
 UPDATE public.assistant_provider_reservations e SET status='MEASURED',speech_characters=characters,
  charged_micro_usd=ceil(characters::bigint*d.speech_rate/1000000.0),settled_at=clock_timestamp()
 FROM public.assistant_provider_deployments d WHERE e.request_id=rid AND e.segment=part AND e.deployment_id=d.id
 AND e.status='RESERVED' AND e.expires_at>clock_timestamp() AND characters<=e.speech_characters;
 RETURN FOUND;
END $$;

CREATE FUNCTION public.vaartiva_media_credential_state(p_meeting uuid) RETURNS TABLE(session_id uuid, room_name text, workspace_id uuid, identity text, meeting_role text, admission_expiry timestamp with time zone)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE v_user uuid; v_guest uuid; v_role public.meeting_participant_role; v_roster uuid;
BEGIN
  v_user := public.vaartiva_registered_user_id();
  v_guest := public.vaartiva_guest_id();
  IF v_user IS NULL AND v_guest IS NULL THEN RETURN; END IF;
  IF v_user IS NOT NULL THEN
    v_role := public.vaartiva_meeting_role(p_meeting);
    IF v_role IN ('HOST','CO_HOST') THEN
      SELECT mp.id INTO v_roster FROM public.meeting_participants mp
      JOIN public.workspace_members wm ON wm.id=mp.workspace_member_id AND wm.workspace_id=mp.workspace_id
      WHERE mp.meeting_id=p_meeting AND wm.user_id=v_user AND wm.removed_at IS NULL LIMIT 1;
      IF v_roster IS NOT NULL THEN
        RETURN QUERY SELECT ms.id,ms.room_name,ms.workspace_id,'r_'||v_roster::text,v_role::text,NULL::timestamptz
          FROM public.meeting_media_sessions ms JOIN public.meetings m ON m.id=ms.meeting_id
          JOIN public.workspaces w ON w.id=m.workspace_id
          WHERE ms.meeting_id=p_meeting AND ms.ended_at IS NULL AND m.status='IN_PROGRESS' AND w.closed_at IS NULL;
      END IF;
      RETURN;
    END IF;
    RETURN QUERY SELECT ms.id,ms.room_name,ms.workspace_id,'a_'||a.id::text,'PARTICIPANT'::text,a.expires_at
      FROM public.admission_requests a JOIN public.meeting_media_sessions ms ON ms.meeting_id=a.meeting_id
      JOIN public.meetings m ON m.id=ms.meeting_id JOIN public.workspaces w ON w.id=m.workspace_id
      WHERE a.meeting_id=p_meeting AND a.user_id=v_user AND a.status='ADMITTED' AND a.expires_at>CURRENT_TIMESTAMP
        AND a.occurrence_id IS NOT DISTINCT FROM ms.occurrence_id
        AND ms.ended_at IS NULL AND m.status='IN_PROGRESS' AND w.closed_at IS NULL
      ORDER BY a.created_at DESC LIMIT 1;
  ELSE
    RETURN QUERY SELECT ms.id,ms.room_name,ms.workspace_id,'g_'||g.id::text,'PARTICIPANT'::text,g.expires_at
      FROM public.guest_identities g JOIN public.meeting_media_sessions ms ON ms.meeting_id=g.meeting_id
      JOIN public.meetings m ON m.id=ms.meeting_id JOIN public.workspaces w ON w.id=m.workspace_id
      WHERE g.id=v_guest AND g.meeting_id=p_meeting AND g.status='ADMITTED' AND g.expires_at>CURRENT_TIMESTAMP
        AND g.occurrence_id IS NOT DISTINCT FROM ms.occurrence_id
        AND ms.ended_at IS NULL AND m.status='IN_PROGRESS' AND w.closed_at IS NULL;
  END IF;
END;
$$;

CREATE FUNCTION public.vaartiva_meeting_agent_access(w uuid, m uuid, o uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT public.vaartiva_registered_user_id() IS NOT NULL AND public.vaartiva_active_membership(w) IS NOT NULL
 AND public.vaartiva_meeting_role(m) IS NOT NULL AND EXISTS(SELECT 1 FROM public.meetings WHERE id=m AND workspace_id=w AND status<>'CANCELLED')
 AND (o IS NULL OR EXISTS(SELECT 1 FROM public.meeting_occurrences WHERE id=o AND meeting_id=m AND workspace_id=w))
$$;

CREATE FUNCTION public.vaartiva_meeting_agent_activity(iid uuid) RETURNS text
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE a public.meeting_agent_instances;result text;
BEGIN
 SELECT * INTO a FROM public.meeting_agent_instances WHERE id=iid AND visibility='PUBLIC';
 IF a.id IS NULL OR NOT public.vaartiva_meeting_agent_access(a.workspace_id,a.meeting_id,a.occurrence_id) THEN RAISE EXCEPTION 'Unavailable' USING ERRCODE='42501';END IF;
 SELECT r.status INTO result FROM public.meeting_ai_interactions r JOIN public.meeting_media_sessions s ON s.id=r.session_id JOIN public.meeting_ai_sessions ai ON ai.session_id=s.id
 WHERE r.agent_instance_id=iid AND s.ended_at IS NULL AND ai.status='CONNECTED' AND ai.lease_until>clock_timestamp() AND r.generation=ai.generation AND r.deadline_at>clock_timestamp() AND r.status IN ('GENERATING','SPEAKING') ORDER BY r.created_at LIMIT 1;
 RETURN result;
END $$;

CREATE FUNCTION public.vaartiva_meeting_agent_deleted() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 UPDATE public.meeting_ai_interactions SET status='CANCELLED',audio_state='CANCELLED',response=NULL WHERE agent_instance_id=OLD.id AND status IN ('QUEUED','GENERATING','SPEAKING');
 RETURN OLD;
END $$;

CREATE FUNCTION public.vaartiva_meeting_chat(p_meeting uuid, p_before bigint, p_after bigint, p_limit integer) RETURNS TABLE(id uuid, author_identity text, body character varying, sequence bigint, created_at timestamp with time zone)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  IF p_after IS NOT NULL THEN
    RETURN QUERY SELECT c.id,c.author_identity,c.body,c.sequence,c.created_at
      FROM public.vaartiva_media_credential_state(p_meeting) actor
      JOIN public.meeting_chat_messages c ON c.session_id=actor.session_id
      WHERE c.sequence>p_after ORDER BY c.sequence ASC LIMIT LEAST(GREATEST(p_limit,1),50);
  ELSE
    RETURN QUERY SELECT c.id,c.author_identity,c.body,c.sequence,c.created_at
      FROM public.vaartiva_media_credential_state(p_meeting) actor
      JOIN public.meeting_chat_messages c ON c.session_id=actor.session_id
      WHERE p_before IS NULL OR c.sequence<p_before
      ORDER BY c.sequence DESC LIMIT LEAST(GREATEST(p_limit,1),50);
  END IF;
END;
$$;

CREATE FUNCTION public.vaartiva_meeting_connection_owned(p_meeting uuid, p_connection uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT EXISTS (SELECT 1 FROM public.vaartiva_media_credential_state(p_meeting) actor
    JOIN public.meeting_connections c ON c.session_id=actor.session_id AND c.identity=actor.identity
    WHERE c.status='ACTIVE' AND c.active_connection_id=p_connection)
$$;

CREATE FUNCTION public.vaartiva_meeting_engagement_participants(p_meeting uuid) RETURNS TABLE(identity text, display_name text, meeting_role text)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  WITH actor AS (SELECT * FROM public.vaartiva_media_credential_state(p_meeting))
  SELECT 'r_'||mp.id::text, COALESCE(NULLIF(u.display_name,''),'Participant'), mp.role::text
    FROM actor JOIN public.meeting_participants mp ON mp.meeting_id=p_meeting
    JOIN public.workspace_members wm ON wm.id=mp.workspace_member_id AND wm.removed_at IS NULL
    JOIN public.users u ON u.id=wm.user_id
    WHERE mp.role IN ('HOST','CO_HOST')
  UNION ALL
  SELECT 'a_'||a.id::text, COALESCE(NULLIF(u.display_name,''),'Participant'), 'PARTICIPANT'
    FROM actor JOIN public.meeting_media_sessions ms ON ms.id=actor.session_id
    JOIN public.admission_requests a ON a.meeting_id=p_meeting
      AND a.occurrence_id IS NOT DISTINCT FROM ms.occurrence_id
    JOIN public.users u ON u.id=a.user_id
    WHERE a.status='ADMITTED' AND a.expires_at>CURRENT_TIMESTAMP
      AND NOT EXISTS (SELECT 1 FROM public.meeting_participants mp
        JOIN public.workspace_members wm ON wm.id=mp.workspace_member_id AND wm.removed_at IS NULL
        WHERE mp.meeting_id=p_meeting AND wm.user_id=a.user_id AND mp.role IN ('HOST','CO_HOST'))
  UNION ALL
  SELECT 'g_'||g.id::text, COALESCE(NULLIF(g.display_name,''),'Guest'), 'GUEST'
    FROM actor JOIN public.meeting_media_sessions ms ON ms.id=actor.session_id
    JOIN public.guest_identities g ON g.meeting_id=p_meeting
      AND g.occurrence_id IS NOT DISTINCT FROM ms.occurrence_id
    WHERE g.status='ADMITTED' AND g.expires_at>CURRENT_TIMESTAMP
$$;

CREATE FUNCTION public.vaartiva_meeting_hands(p_meeting uuid) RETURNS TABLE(identity text, raised_at timestamp with time zone, hand_order bigint, revision bigint)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT h.identity,h.raised_at,h.hand_order,s.engagement_revision
  FROM public.vaartiva_media_credential_state(p_meeting) actor
  JOIN public.meeting_media_sessions s ON s.id=actor.session_id AND s.ended_at IS NULL
  JOIN public.meeting_hands h ON h.session_id=s.id
  WHERE (left(h.identity,2)='r_' AND EXISTS (
      SELECT 1 FROM public.meeting_participants mp JOIN public.workspace_members wm
        ON wm.id=mp.workspace_member_id AND wm.removed_at IS NULL
      WHERE mp.id::text=substr(h.identity,3) AND mp.meeting_id=p_meeting
        AND mp.role IN ('HOST','CO_HOST')
    )) OR (left(h.identity,2)='a_' AND EXISTS (
      SELECT 1 FROM public.admission_requests a
      WHERE a.id::text=substr(h.identity,3) AND a.meeting_id=p_meeting
        AND a.status='ADMITTED' AND a.expires_at>CURRENT_TIMESTAMP
        AND a.occurrence_id IS NOT DISTINCT FROM s.occurrence_id
    )) OR (left(h.identity,2)='g_' AND EXISTS (
      SELECT 1 FROM public.guest_identities g
      WHERE g.id::text=substr(h.identity,3) AND g.meeting_id=p_meeting
        AND g.status='ADMITTED' AND g.expires_at>CURRENT_TIMESTAMP
        AND g.occurrence_id IS NOT DISTINCT FROM s.occurrence_id
    ))
  ORDER BY h.hand_order
$$;

CREATE FUNCTION public.vaartiva_meeting_role(p_meeting uuid) RETURNS public.meeting_participant_role
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT CASE WHEN mt.created_by_membership_id = wm.id THEN 'HOST'::public.meeting_participant_role
    ELSE (SELECT mp.role FROM public.meeting_participants mp
      WHERE mp.workspace_id = mt.workspace_id AND mp.meeting_id = mt.id
        AND mp.workspace_member_id = wm.id LIMIT 1) END
  FROM public.meetings mt
  JOIN public.workspaces w ON w.id = mt.workspace_id AND w.closed_at IS NULL
  JOIN public.workspace_members wm ON wm.workspace_id = mt.workspace_id
    AND wm.user_id = public.vaartiva_registered_user_id() AND wm.removed_at IS NULL
  WHERE mt.id = p_meeting LIMIT 1
$$;

CREATE FUNCTION public.vaartiva_meeting_scope() RETURNS uuid
    LANGUAGE sql STABLE
    SET search_path TO 'pg_catalog', 'public'
    AS $$
  SELECT public.vaartiva_uuid_setting('vaartiva.meeting_id')
$$;

CREATE FUNCTION public.vaartiva_memory_access(mid uuid, operation text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT operation IN ('read','manage') AND EXISTS(
 SELECT 1 FROM public.agent_memories m JOIN public.knowledge_scopes s ON s.id=m.scope_id
 JOIN public.workspaces w ON w.id=m.workspace_id AND w.closed_at IS NULL
 JOIN public.workspace_members member ON member.workspace_id=m.workspace_id AND member.user_id=public.vaartiva_registered_user_id() AND member.removed_at IS NULL
 WHERE m.id=mid AND (s.visibility='PRIVATE' AND s.owner_membership_id=m.owner_membership_id AND member.id=m.owner_membership_id
 OR s.visibility='ORGANIZATION' AND w.type='ORGANIZATION' AND (operation='read' OR member.role IN ('OWNER','ADMIN')))
 AND (operation='manage' OR (
 m.deleted_at IS NULL AND m.revoked_at IS NULL AND m.cleaned_at IS NULL AND m.expires_at>clock_timestamp()
 AND EXISTS(SELECT 1 FROM public.knowledge_governance_policies p WHERE p.workspace_id=m.workspace_id AND p.version=m.policy_version
 AND CASE s.visibility WHEN 'PRIVATE' THEN p.personal_memory_allowed AND EXISTS(SELECT 1 FROM public.agent_memory_preferences pref WHERE pref.membership_id=member.id AND pref.enabled AND pref.policy_version=p.version) WHEN 'ORGANIZATION' THEN p.organization_memory_allowed ELSE false END)
 AND NOT EXISTS(SELECT 1 FROM public.agent_memory_sources src
 LEFT JOIN public.knowledge_document_versions v ON v.id=src.version_id AND v.document_id=src.document_id
 LEFT JOIN public.knowledge_ingestion_runs r ON r.id=src.run_id AND r.version_id=v.id
 WHERE src.memory_id=m.id AND (v.id IS NULL OR v.status<>'READY' OR v.scan_status<>'CLEAN' OR v.cleaned_at IS NOT NULL OR r.status IS DISTINCT FROM 'READY' OR NOT public.vaartiva_knowledge_document_access(src.document_id,'read'))))))
$$;

CREATE FUNCTION public.vaartiva_memory_cleanup(batch integer) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE row public.agent_memories; total integer:=0;
BEGIN
 IF batch IS NULL OR batch NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'Invalid batch'; END IF;
 FOR row IN SELECT m.* FROM public.agent_memories m WHERE m.cleaned_at IS NULL
 AND (m.deleted_at IS NOT NULL OR m.revoked_at IS NOT NULL OR m.expires_at<=clock_timestamp()
 OR EXISTS(SELECT 1 FROM public.workspace_members member JOIN public.users u ON u.id=member.user_id JOIN public.knowledge_scopes scope ON scope.id=m.scope_id AND scope.visibility='PRIVATE' WHERE member.id=m.owner_membership_id AND (u.lifecycle_state<>'ACTIVE' OR member.removed_at IS NOT NULL))
 OR EXISTS(SELECT 1 FROM public.workspaces w WHERE w.id=m.workspace_id AND w.closed_at IS NOT NULL))
 AND NOT EXISTS(SELECT 1 FROM public.retention_holds h WHERE h.category='AGENT_MEMORY' AND h.resource_id=m.id AND h.released_at IS NULL)
 ORDER BY m.expires_at,m.id FOR UPDATE SKIP LOCKED LIMIT batch LOOP
 UPDATE public.agent_memories SET content=NULL,revoked_at=COALESCE(revoked_at,clock_timestamp()),cleaned_at=clock_timestamp(),updated_at=clock_timestamp() WHERE id=row.id;
 DELETE FROM public.agent_memory_sources WHERE memory_id=row.id;
 total:=total+1;
 END LOOP;
 RETURN total;
END $$;

CREATE FUNCTION public.vaartiva_memory_source_changed() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF NEW.active_version_id IS DISTINCT FROM OLD.active_version_id THEN UPDATE public.agent_memories SET revoked_at=COALESCE(revoked_at,clock_timestamp()) WHERE cleaned_at IS NULL AND id IN(SELECT memory_id FROM public.agent_memory_sources WHERE document_id=NEW.id AND version_id IS DISTINCT FROM NEW.active_version_id); END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_mention_scope_guard() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.file_comments c
 CROSS JOIN LATERAL public.vaartiva_file_mention_members(c.file_id,ARRAY[NEW.membership_id],NULL,0) eligible
 WHERE c.id=NEW.comment_id AND eligible.id=NEW.membership_id) THEN
  RAISE EXCEPTION 'Mention recipient has no file access' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_missing_note_projection() RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT jsonb_build_object('id',v.id,'digest',v.digest,'snapshot',encode(v.snapshot,'base64')) FROM public.document_versions v JOIN public.collaborative_documents d ON d.id=v.document_id JOIN public.workspaces w ON w.id=d.workspace_id AND w.closed_at IS NULL WHERE v.search_text IS NULL AND d.document_type='MEETING_NOTES' AND octet_length(v.snapshot)<=5242880 ORDER BY v.created_at,v.id LIMIT 1
$$;

CREATE FUNCTION public.vaartiva_named_poll_ballots(p uuid, p_offset integer) RETURNS TABLE(membership_id uuid, name text, submitted_at timestamp with time zone, option_ids uuid[])
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT b.voter_membership_id,u.display_name::text,b.submitted_at,
 ARRAY(SELECT s.option_id FROM public.poll_selections s WHERE s.ballot_id=b.id ORDER BY s.option_id)
 FROM public.meeting_polls q JOIN public.poll_ballots b ON b.poll_id=q.id
 JOIN public.users u ON u.id=b.voter_user_id
 WHERE q.id=p AND NOT q.anonymous AND q.status='CLOSED' AND public.vaartiva_can_read_poll(p)
 AND (q.result_visibility='AFTER_CLOSE' OR public.vaartiva_can_manage_poll(p))
 ORDER BY b.submitted_at,b.id LIMIT 51 OFFSET LEAST(10000,GREATEST(0,p_offset))
$$;

CREATE FUNCTION public.vaartiva_next_occurrence_preview(p_meeting uuid) RETURNS TABLE(occurrence_id uuid, starts_at timestamp with time zone, ends_at timestamp with time zone, timezone text)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT o.id,o.starts_at,o.ends_at,s.timezone::text FROM public.meeting_occurrences o
  JOIN public.meeting_schedules s ON s.id=o.schedule_id
  WHERE o.meeting_id=p_meeting AND o.status='SCHEDULED' AND s.cancelled_at IS NULL
    AND (o.ends_at>CURRENT_TIMESTAMP OR EXISTS (SELECT 1 FROM public.meeting_media_sessions ms
      WHERE ms.occurrence_id=o.id AND ms.ended_at IS NULL))
    AND (public.vaartiva_can_read_meeting(p_meeting)
      OR public.vaartiva_join_invitation_matches(p_meeting)
      OR public.vaartiva_token_meeting(p_meeting))
  ORDER BY o.starts_at,o.id LIMIT 1
$$;

CREATE FUNCTION public.vaartiva_notes_search_immutable() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF NEW.search_text IS DISTINCT FROM OLD.search_text AND NOT(OLD.search_text IS NULL AND NEW.search_text IS NOT NULL AND current_user=(SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid='public.document_versions'::regclass)) THEN RAISE EXCEPTION 'Notes search projection is immutable' USING ERRCODE='23514'; END IF;RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_notification_account_cleanup() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN IF NEW.lifecycle_state<>'ACTIVE' THEN DELETE FROM public.user_notifications WHERE recipient_user_id=NEW.id; END IF; RETURN NEW; END $$;

CREATE FUNCTION public.vaartiva_notification_read_guard() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN NEW.read_at:=COALESCE(OLD.read_at,clock_timestamp()); RETURN NEW; END $$;

CREATE FUNCTION public.vaartiva_observe_call(p_meeting uuid, p_session uuid, p_connection uuid, p_created timestamp with time zone) RETURNS timestamp with time zone
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE observed timestamptz := clock_timestamp(); origin timestamptz;
BEGIN
  IF NOT public.vaartiva_meeting_connection_owned(p_meeting,p_connection) THEN RETURN NULL; END IF;
  -- Same room always preserves its start, even after a long network interruption.
  -- Bridge a short room recreation during reconnect (three 30-second leases).
  UPDATE public.meeting_media_sessions s SET
    call_started_at = CASE
      WHEN s.call_started_at IS NULL THEN least(p_created,observed)
      WHEN p_created IS NULL OR p_created <= s.room_created_at
        OR p_created <= s.call_seen_at + interval '90 seconds' THEN s.call_started_at
      ELSE least(p_created,observed) END,
    room_created_at = CASE WHEN p_created IS NULL THEN s.room_created_at
      ELSE greatest(s.room_created_at,least(p_created,observed)) END,
    call_seen_at = greatest(s.call_seen_at,observed)
  WHERE s.id=p_session AND s.meeting_id=p_meeting AND s.ended_at IS NULL
    AND (p_created IS NOT NULL OR s.call_seen_at >= observed - interval '90 seconds')
    AND EXISTS (SELECT 1 FROM public.vaartiva_media_credential_state(p_meeting) a WHERE a.session_id=s.id)
  RETURNING call_started_at INTO origin;
  RETURN origin;
END;
$$;

CREATE FUNCTION public.vaartiva_occurrence_admission_valid(p_occurrence uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT EXISTS (SELECT 1 FROM public.meeting_occurrences o
    JOIN public.meeting_schedules s ON s.id=o.schedule_id
    WHERE o.id=p_occurrence AND o.status='SCHEDULED'
      AND ((s.cancelled_at IS NULL AND o.ends_at>CURRENT_TIMESTAMP)
        OR EXISTS (SELECT 1 FROM public.meeting_media_sessions ms
          WHERE ms.occurrence_id=o.id AND ms.ended_at IS NULL)))
$$;

CREATE FUNCTION public.vaartiva_openai_approval(sid uuid, deployment uuid) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT jsonb_build_object('projectId',d.project_id,'model',d.model,'maxInputBytes',d.max_input_bytes,
  'maxOutputTokens',d.max_output_tokens,'proactive',
  p.proactive_facilitation_allowed AND p.approval_scope->'proactiveFacilitationAllowed'='true'::jsonb,
  'speechModel',
  CASE WHEN g.speech_allowed AND p.public_ai_voice_allowed AND p.approval_scope->'publicAiVoiceAllowed'='true'::jsonb
   THEN d.speech_model ELSE NULL END)
 FROM public.meeting_media_sessions s
 JOIN public.knowledge_governance_policies p ON p.workspace_id=s.workspace_id
 JOIN public.assistant_provider_grants g ON g.workspace_id=s.workspace_id AND (g.meeting_id IS NULL OR g.meeting_id=s.meeting_id)
 JOIN public.assistant_provider_deployments d ON d.id=g.deployment_id
 WHERE s.id=sid AND s.ended_at IS NULL AND public.vaartiva_meeting_role(s.meeting_id) IS NOT NULL
 AND p.public_ai_allowed AND p.public_ai_provider_id='openai'
 AND p.approval_reference=g.policy_reference AND p.approval_scope->'publicAiAllowed'='true'::jsonb
 AND d.id=deployment AND d.revoked_at IS NULL AND g.revoked_at IS NULL
 AND d.expires_at>statement_timestamp()
$$;

CREATE FUNCTION public.vaartiva_owns_ballot(b uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT EXISTS(SELECT 1 FROM public.poll_ballots v JOIN public.workspace_members wm ON wm.id=v.voter_membership_id
 WHERE v.id=b AND v.voter_user_id=public.vaartiva_registered_user_id() AND public.vaartiva_can_read_poll(v.poll_id))
$$;

CREATE FUNCTION public.vaartiva_poll_integrity() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE n integer; expired boolean; lifecycle_closed boolean;
BEGIN
 IF TG_TABLE_NAME='poll_options' THEN
  IF NOT EXISTS(SELECT 1 FROM public.meeting_polls WHERE id=COALESCE(NEW.poll_id,OLD.poll_id) AND status='DRAFT' FOR UPDATE) THEN
   RAISE EXCEPTION 'Poll options frozen' USING ERRCODE='23514';
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
 END IF;
 IF TG_OP='UPDATE' THEN
  IF (NEW.workspace_id,NEW.meeting_id,NEW.occurrence_id,NEW.creator_membership_id,NEW.request_id,NEW.request_digest,NEW.created_at) IS DISTINCT FROM
   (OLD.workspace_id,OLD.meeting_id,OLD.occurrence_id,OLD.creator_membership_id,OLD.request_id,OLD.request_digest,OLD.created_at) OR NEW.revision<>OLD.revision+1 OR OLD.status IN ('CLOSED','CANCELED') THEN
   RAISE EXCEPTION 'Poll scope or revision conflict' USING ERRCODE='23514';
  END IF;
  expired:= OLD.status='OPEN' AND (OLD.closes_at<=clock_timestamp() OR NOT EXISTS(SELECT 1 FROM public.meetings m WHERE m.id=OLD.meeting_id AND m.status='IN_PROGRESS')
    OR EXISTS(SELECT 1 FROM public.meeting_occurrences o WHERE o.id=OLD.occurrence_id AND o.status IN ('COMPLETED','CANCELLED')));
  lifecycle_closed:=pg_trigger_depth()>1 AND OLD.status='DRAFT' AND NEW.status='CANCELED' AND
   (NOT EXISTS(SELECT 1 FROM public.meetings m WHERE m.id=OLD.meeting_id AND m.status IN ('SCHEDULED','IN_PROGRESS')) OR
    EXISTS(SELECT 1 FROM public.meeting_occurrences o WHERE o.id=OLD.occurrence_id AND o.status IN ('COMPLETED','CANCELLED')));
  IF NOT COALESCE(public.vaartiva_can_manage_poll(OLD.id),false) AND NOT (expired AND NEW.status='CLOSED') AND NOT lifecycle_closed THEN
   RAISE EXCEPTION 'Poll management denied' USING ERRCODE='42501';
  END IF;
  IF OLD.status<>'DRAFT' AND (NEW.question,NEW.description,NEW.selection_mode,NEW.anonymous,NEW.result_visibility,NEW.min_selections,NEW.max_selections,NEW.closes_at,NEW.opened_at) IS DISTINCT FROM
   (OLD.question,OLD.description,OLD.selection_mode,OLD.anonymous,OLD.result_visibility,OLD.min_selections,OLD.max_selections,OLD.closes_at,OLD.opened_at) THEN
   RAISE EXCEPTION 'Open poll is immutable' USING ERRCODE='23514';
  END IF;
  IF NEW.status<>OLD.status AND NOT ((OLD.status='DRAFT' AND NEW.status IN ('OPEN','CANCELED')) OR (OLD.status='OPEN' AND NEW.status IN ('CLOSED','CANCELED'))) THEN
   RAISE EXCEPTION 'Invalid poll transition' USING ERRCODE='23514';
  END IF;
 END IF;
 IF NEW.status='OPEN' THEN
  SELECT count(*) INTO n FROM public.poll_options WHERE poll_id=NEW.id;
  IF n NOT BETWEEN 2 AND 10 OR NEW.max_selections>n OR NEW.closes_at<=clock_timestamp() OR NOT EXISTS(SELECT 1 FROM public.meetings m WHERE m.id=NEW.meeting_id AND m.status='IN_PROGRESS') THEN
   RAISE EXCEPTION 'Poll cannot open' USING ERRCODE='23514';
  END IF;
 END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_poll_results(p uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE q public.meeting_polls; ballots integer; selections integer; options jsonb;
BEGIN
 SELECT * INTO q FROM public.meeting_polls WHERE id=p;
 IF NOT FOUND OR NOT COALESCE(public.vaartiva_can_read_poll(p),false) OR q.status<>'CLOSED' OR
  (q.result_visibility='HOST_ONLY' AND NOT COALESCE(public.vaartiva_can_manage_poll(p),false)) THEN RETURN NULL; END IF;
 SELECT count(*) INTO ballots FROM public.poll_ballots WHERE poll_id=p;
 SELECT count(*) INTO selections FROM public.poll_selections WHERE poll_id=p;
 SELECT jsonb_agg(jsonb_build_object('optionId',o.id,'count',(SELECT count(*) FROM public.poll_selections s WHERE s.option_id=o.id)) ORDER BY o.position) INTO options FROM public.poll_options o WHERE o.poll_id=p;
 RETURN jsonb_build_object('ballotCount',ballots,'selectionCount',selections,'options',options);
END $$;

CREATE FUNCTION public.vaartiva_pre_managed_audio_track_gate(tid uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE gate jsonb; policy public.knowledge_governance_policies;
BEGIN
 gate:=public.vaartiva_audio_track_base_gate(tid);
 IF gate->'eligible'='true'::jsonb THEN
  SELECT * INTO policy FROM public.knowledge_governance_policies WHERE workspace_id=(gate->>'workspaceId')::uuid;
  IF policy.approval_scope ? 'localDeepgram' AND (
   policy.selective_transcription_allowed OR policy.transcription_provider_id IS DISTINCT FROM 'deepgram'
   OR NOT public.vaartiva_local_deepgram_meeting(policy.approval_scope->'localDeepgram',(gate->>'meetingId')::uuid)
   OR NOT EXISTS(SELECT 1 FROM public.meeting_audio_tracks t JOIN public.workspace_members m
     ON m.workspace_id=t.workspace_id AND m.user_id=t.user_id AND m.removed_at IS NULL
     WHERE t.id=tid AND policy.approval_scope->'localDeepgram'->'membershipIds' ? m.id::text)
  ) THEN
   gate:=jsonb_set(gate,'{eligible}','false'::jsonb);
  END IF;
 END IF;
 RETURN gate;
END $$;

CREATE FUNCTION public.vaartiva_pre_managed_save_workspace_ai(w uuid, expected integer, changes jsonb, confirmed boolean, local_ready boolean) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $_$
DECLARE p public.knowledge_governance_policies; next jsonb; previous jsonb; scope jsonb; k text; member uuid; previous_version text;
 age integer; material boolean:=false; request uuid:=COALESCE(public.vaartiva_uuid_setting('vaartiva.request_id'),gen_random_uuid());
BEGIN
 -- Serialize local approval revocation/ceiling changes before taking workspace
 -- locks. Deployment tooling uses the same grant -> workspace -> session order.
 member:=public.vaartiva_workspace_ai_member(w,true);
 PERFORM id FROM public.ai_deployment_authorizations WHERE id='local-synthetic' FOR SHARE;
 -- Same order as membership mutations. Lock current media sessions before policy:
 -- processing commits lock a media session and then share-lock its policy.
 PERFORM id FROM public.workspaces WHERE id=w FOR UPDATE;
 member:=public.vaartiva_workspace_ai_member(w,true);
 PERFORM id FROM public.meeting_media_sessions WHERE workspace_id=w AND ended_at IS NULL ORDER BY id FOR UPDATE;
 SELECT * INTO p FROM public.knowledge_governance_policies WHERE workspace_id=w FOR UPDATE;
 previous_version:=p.version;
 IF expected IS NULL OR expected<0 OR expected<>COALESCE(p.revision,0) THEN RAISE EXCEPTION 'AI settings changed' USING ERRCODE='40001'; END IF;
 IF confirmed IS DISTINCT FROM true OR jsonb_typeof(changes) IS DISTINCT FROM 'object' OR changes='{}'::jsonb
 THEN RAISE EXCEPTION 'Confirmed settings required' USING ERRCODE='22023'; END IF;
 IF p.workspace_id IS NULL THEN
  SELECT max_age_seconds INTO age FROM public.ai_deployment_authorizations WHERE id='local-synthetic' AND revoked_at IS NULL;
  IF local_ready IS DISTINCT FROM true OR age IS NULL THEN RAISE EXCEPTION 'Operator approval required' USING ERRCODE='55000'; END IF;
  p.workspace_id:=w;p.version:='APPROVED-local-'||gen_random_uuid()::text;
  p.approval_reference:='local-synthetic:'||public.vaartiva_registered_user_id()::text||':'||request::text;
  p.notice:='Synthetic local testing only. Deterministic test replies are not generative AI. Test voice is silent. Use synthetic content only. Meeting host activation and separate participant consent remain required. No real audio or external-provider processing is authorized.';
  p.public_ai_provider_id:='mock-local';p.public_ai_max_age_seconds:=age;
  p.public_ai_allowed:=false;p.public_ai_voice_allowed:=false;p.live_transcription_allowed:=false;p.selective_transcription_allowed:=false;
  p.transcript_ai_context_allowed:=false;p.transcript_indexing_allowed:=false;p.keyword_activation_allowed:=false;p.proactive_facilitation_allowed:=false;
  p.personal_memory_allowed:=false;p.organization_memory_allowed:=false;
  p.approval_scope:=public.vaartiva_ai_preferences(p)||jsonb_build_object('publicAiAllowed',true,'publicAiVoiceAllowed',true,'publicAiMaxAgeSeconds',age);
 END IF;
 previous:=public.vaartiva_ai_preferences(p);next:=previous||changes;scope:=p.approval_scope;
 FOR k IN SELECT jsonb_object_keys(changes) LOOP
  IF NOT previous ? k THEN RAISE EXCEPTION 'Unsupported setting' USING ERRCODE='22023'; END IF;
  IF k = ANY(ARRAY['publicAiAllowed','publicAiVoiceAllowed','liveTranscriptionAllowed','selectiveTranscriptionAllowed','transcriptAiContextAllowed','transcriptIndexingAllowed','keywordActivationAllowed','proactiveFacilitationAllowed','personalMemoryAllowed','organizationMemoryAllowed']) THEN
   IF jsonb_typeof(changes->k) IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'Boolean required' USING ERRCODE='22023'; END IF;
   IF (changes->>k)::boolean AND NOT COALESCE((scope->>k)::boolean,false) THEN RAISE EXCEPTION 'Operator approval required' USING ERRCODE='55000'; END IF;
   IF (changes->>k)::boolean AND NOT (previous->>k)::boolean THEN material:=true; END IF;
  ELSE
   IF changes->k IS DISTINCT FROM previous->k AND (jsonb_typeof(changes->k) IS DISTINCT FROM 'number'
    OR (changes->>k)!~'^[1-9][0-9]{0,8}$' OR (changes->>k)::integer>COALESCE((scope->>k)::integer,0))
   THEN RAISE EXCEPTION 'Retention outside approved scope' USING ERRCODE='22023'; END IF;
   IF changes->k IS DISTINCT FROM previous->k THEN material:=true; END IF;
  END IF;
 END LOOP;
 IF (next->>'publicAiAllowed')::boolean AND (next->>'publicAiMaxAgeSeconds') IS NULL
 OR (next->>'liveTranscriptionAllowed')::boolean AND (next->>'transcriptionMaxAgeSeconds') IS NULL
 THEN RAISE EXCEPTION 'Approved retention required' USING ERRCODE='22023'; END IF;
 -- Local authorization cannot be repurposed to add mock approval to an existing
 -- operator policy, change its provider/notice, or approve any external purpose.
 IF p.public_ai_provider_id='mock-local' AND ((next->>'publicAiAllowed')::boolean AND NOT (previous->>'publicAiAllowed')::boolean
 OR (next->>'publicAiVoiceAllowed')::boolean AND NOT (previous->>'publicAiVoiceAllowed')::boolean) THEN
  IF local_ready IS DISTINCT FROM true OR NOT EXISTS(SELECT 1 FROM public.ai_deployment_authorizations WHERE id='local-synthetic' AND revoked_at IS NULL)
  THEN RAISE EXCEPTION 'Local deployment authorization required' USING ERRCODE='55000'; END IF;
 END IF;
 IF p.revision IS NOT NULL AND next=previous THEN RETURN p.revision; END IF;
 IF p.revision IS NULL THEN
  INSERT INTO public.knowledge_governance_policies(workspace_id,version,approval_reference,notice,public_ai_provider_id,approval_scope,public_ai_allowed,public_ai_voice_allowed,live_transcription_allowed,selective_transcription_allowed,transcript_ai_context_allowed,transcript_indexing_allowed,keyword_activation_allowed,proactive_facilitation_allowed,personal_memory_allowed,organization_memory_allowed,public_ai_max_age_seconds,transcription_max_age_seconds,transcript_max_age_seconds,memory_max_age_seconds)
  VALUES(w,p.version,p.approval_reference,p.notice,p.public_ai_provider_id,p.approval_scope,(next->>'publicAiAllowed')::boolean,(next->>'publicAiVoiceAllowed')::boolean,(next->>'liveTranscriptionAllowed')::boolean,(next->>'selectiveTranscriptionAllowed')::boolean,(next->>'transcriptAiContextAllowed')::boolean,(next->>'transcriptIndexingAllowed')::boolean,(next->>'keywordActivationAllowed')::boolean,(next->>'proactiveFacilitationAllowed')::boolean,(next->>'personalMemoryAllowed')::boolean,(next->>'organizationMemoryAllowed')::boolean,(next->>'publicAiMaxAgeSeconds')::integer,(next->>'transcriptionMaxAgeSeconds')::integer,(next->>'transcriptMaxAgeSeconds')::integer,(next->>'memoryMaxAgeSeconds')::integer) RETURNING * INTO p;
 ELSE
  IF material THEN p.version:='APPROVED-ws-'||gen_random_uuid()::text; END IF;
 UPDATE public.knowledge_governance_policies SET
 public_ai_allowed=(next->>'publicAiAllowed')::boolean,
 public_ai_voice_allowed=(next->>'publicAiVoiceAllowed')::boolean,
 live_transcription_allowed=(next->>'liveTranscriptionAllowed')::boolean,
 selective_transcription_allowed=(next->>'selectiveTranscriptionAllowed')::boolean,
 transcript_ai_context_allowed=(next->>'transcriptAiContextAllowed')::boolean,
 transcript_indexing_allowed=(next->>'transcriptIndexingAllowed')::boolean,
 keyword_activation_allowed=(next->>'keywordActivationAllowed')::boolean,
 proactive_facilitation_allowed=(next->>'proactiveFacilitationAllowed')::boolean,
 personal_memory_allowed=(next->>'personalMemoryAllowed')::boolean,
 organization_memory_allowed=(next->>'organizationMemoryAllowed')::boolean,
 public_ai_max_age_seconds=(next->>'publicAiMaxAgeSeconds')::integer,
 transcription_max_age_seconds=(next->>'transcriptionMaxAgeSeconds')::integer,
 transcript_max_age_seconds=(next->>'transcriptMaxAgeSeconds')::integer,
 memory_max_age_seconds=(next->>'memoryMaxAgeSeconds')::integer,version=p.version WHERE workspace_id=w RETURNING * INTO p;
 END IF;
 INSERT INTO public.access_audits(workspace_id,actor_user_id,actor_membership_id,action,target_type,target_id,previous_value,resulting_value,request_id)
 VALUES(w,public.vaartiva_registered_user_id(),member,'workspace.ai.updated','knowledge_governance_policy',w,
 jsonb_build_object('revision',expected,'version',previous_version,'preferences',previous)::text,
 jsonb_build_object('revision',p.revision,'version',p.version,'preferences',public.vaartiva_ai_preferences(p))::text,request);
 RETURN p.revision;
END $_$;

CREATE FUNCTION public.vaartiva_pre_managed_set_transcription(s uuid, expected integer, enabled boolean) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE revision integer; permitted boolean;
BEGIN
 -- Authenticate the host and take the existing session lock first. Raising
 -- below rolls back both the request and its audit entry.
 revision:=public.vaartiva_set_transcription_base(s,expected,enabled);
 IF enabled THEN
  SELECT NOT (p.approval_scope ? 'localDeepgram')
    OR public.vaartiva_local_deepgram_meeting(p.approval_scope->'localDeepgram',m.meeting_id)
  INTO permitted FROM public.meeting_media_sessions m
  JOIN public.knowledge_governance_policies p ON p.workspace_id=m.workspace_id WHERE m.id=s;
  IF permitted IS DISTINCT FROM true THEN
   RAISE EXCEPTION 'This meeting is outside the local Deepgram approval' USING ERRCODE='55000';
  END IF;
 END IF;
 RETURN revision;
END $$;

CREATE FUNCTION public.vaartiva_pre_managed_transcription_status(mid uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE status jsonb; approval jsonb; in_scope boolean;
BEGIN
 status:=public.vaartiva_transcription_base_status(mid);
 SELECT p.approval_scope->'localDeepgram' INTO approval
 FROM public.meeting_media_sessions s JOIN public.knowledge_governance_policies p ON p.workspace_id=s.workspace_id
 WHERE s.id=(status->>'sessionId')::uuid;
 IF approval IS NOT NULL THEN
  in_scope:=public.vaartiva_registered_user_id() IS NOT NULL AND public.vaartiva_local_deepgram_meeting(approval,mid);
  status:=jsonb_set(status,'{policy,allowed}',to_jsonb(in_scope AND status->'policy'->'allowed'='true'::jsonb));
  IF in_scope THEN status:=jsonb_set(status,'{policy,notice}',approval->'notice'); END IF;
 END IF;
 RETURN status;
END $$;

CREATE FUNCTION public.vaartiva_prepare_account_deletion(p_id uuid, p_lease uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE v_user uuid;
BEGIN
  SELECT user_id INTO v_user FROM account_deletion_requests WHERE id = p_id
    AND lease_token = p_lease AND lease_until > CURRENT_TIMESTAMP AND status = 'IN_PROGRESS';
  IF v_user IS NULL THEN RETURN false; END IF;
  UPDATE workspace_invitations i SET status = 'REVOKED'::workspace_invitation_status,
    revoked_at = CURRENT_TIMESTAMP, revoked_by_membership_id = i.invited_by_membership_id
    WHERE i.status = 'PENDING'::workspace_invitation_status AND EXISTS
      (SELECT 1 FROM workspace_members m WHERE m.id = i.invited_by_membership_id
        AND m.user_id = v_user);
  UPDATE guest_invitations g SET revoked_at = CURRENT_TIMESTAMP
    WHERE revoked_at IS NULL AND redeemed_at IS NULL AND EXISTS (SELECT 1 FROM workspace_members m
      WHERE m.id = g.issued_by_membership_id AND m.user_id = v_user);
  UPDATE workspace_members m SET removed_at = CURRENT_TIMESTAMP
    FROM workspaces w WHERE m.workspace_id = w.id AND m.user_id = v_user
      AND m.removed_at IS NULL AND w.type = 'ORGANIZATION'::workspace_type
      AND m.role <> 'OWNER'::workspace_role;
  DELETE FROM auth_accounts WHERE user_id = v_user;
  DELETE FROM auth_sessions WHERE user_id = v_user;
  UPDATE users SET auth_image = NULL, avatar_object_key = NULL,
    display_name = 'Deleted account', email = 'deleted+' || id::text || '@vaartiva.invalid',
    theme = 'SYSTEM'::theme_preference, timezone = 'UTC'
    WHERE id = v_user AND lifecycle_state = 'DELETION_PENDING';
  RETURN true;
END;
$$;

CREATE FUNCTION public.vaartiva_prepare_transcript(w uuid, mid uuid, sid uuid, expected integer, segment uuid, rev integer, speaker uuid, t0 timestamp with time zone, t1 timestamp with time zone, hash text, bytes integer, request_hash text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $_$
DECLARE session public.meeting_media_sessions; config public.meeting_knowledge_indexing; policy public.knowledge_governance_policies; member uuid; scope uuid; prior public.transcript_segments; old_revision public.transcript_segment_revisions; doc uuid; vid uuid; number integer; segment_id uuid;
BEGIN
 IF expected IS NULL OR segment IS NULL OR rev IS NULL OR rev NOT BETWEEN 1 AND 100 OR speaker IS NULL OR t0 IS NULL OR t1 IS NULL OR t1<=t0 OR t1>clock_timestamp()+interval '5 seconds' OR t1>t0+interval '30 minutes' OR hash IS NULL OR hash!~'^[a-f0-9]{64}$' OR request_hash IS NULL OR request_hash!~'^[a-f0-9]{64}$' OR bytes IS NULL OR bytes NOT BETWEEN 1 AND 8000 THEN RAISE EXCEPTION 'Invalid finalized segment' USING ERRCODE='22023'; END IF;
 -- Lock order: policy, session, indexing, source document, version. The same
 -- session lock orders consent and roster/admission changes with finalization.
 SELECT * INTO policy FROM public.knowledge_governance_policies WHERE workspace_id=w FOR SHARE;
 SELECT * INTO session FROM public.meeting_media_sessions WHERE id=sid AND meeting_id=mid AND workspace_id=w FOR UPDATE;
 IF NOT FOUND OR session.ended_at IS NOT NULL OR COALESCE(public.vaartiva_meeting_role(mid)::text,'') NOT IN ('HOST','CO_HOST') THEN RAISE EXCEPTION 'Transcript unavailable' USING ERRCODE='42501'; END IF;
 SELECT * INTO config FROM public.meeting_knowledge_indexing WHERE session_id=sid FOR UPDATE;
 IF config.revision IS DISTINCT FROM expected OR NOT public.vaartiva_transcript_consent_state(sid,t0) OR t1>=t0+make_interval(secs=>policy.transcript_max_age_seconds) OR NOT EXISTS(SELECT 1 FROM public.meeting_participants p JOIN public.workspace_members m ON m.id=p.workspace_member_id AND m.removed_at IS NULL WHERE p.meeting_id=mid AND m.id=speaker) THEN RAISE EXCEPTION 'Indexing no longer eligible' USING ERRCODE='55000'; END IF;
 SELECT id INTO member FROM public.workspace_members WHERE workspace_id=w AND user_id=public.vaartiva_registered_user_id() AND removed_at IS NULL;
 SELECT * INTO prior FROM public.transcript_segments WHERE session_id=sid AND segment_key=segment FOR UPDATE;
 IF FOUND THEN
 IF prior.speaker_membership_id<>speaker THEN RAISE EXCEPTION 'Segment identity conflict' USING ERRCODE='55000'; END IF;
 SELECT * INTO old_revision FROM public.transcript_segment_revisions x WHERE x.segment_id=prior.id AND x.revision=rev;
 IF FOUND THEN
 IF old_revision.request_digest<>request_hash OR EXISTS(SELECT 1 FROM public.knowledge_documents WHERE id=prior.document_id AND deleted_at IS NOT NULL) THEN RAISE EXCEPTION 'Segment revision conflict' USING ERRCODE='55000'; END IF;
 RETURN jsonb_build_object('documentId',prior.document_id,'versionId',old_revision.version_id,'segmentId',prior.id);
 END IF;
 IF rev<=prior.latest_revision OR EXISTS(SELECT 1 FROM public.knowledge_documents WHERE id=prior.document_id AND deleted_at IS NOT NULL) THEN RAISE EXCEPTION 'Segment revision conflict' USING ERRCODE='55000'; END IF;
 IF EXISTS(SELECT 1 FROM public.transcript_segment_revisions x WHERE x.segment_id=prior.id AND (x.started_at<>t0 OR x.ended_at<>t1)) THEN RAISE EXCEPTION 'Correction timestamps are immutable' USING ERRCODE='55000'; END IF;
 doc:=prior.document_id;segment_id:=prior.id;
 ELSE
 IF (SELECT count(*) FROM public.transcript_segments WHERE session_id=sid)>=1000 THEN RAISE EXCEPTION 'Session segment capacity' USING ERRCODE='55000'; END IF;
 scope:=config.scope_id;
 IF scope IS NULL THEN
 INSERT INTO public.knowledge_scopes(workspace_id,owner_membership_id,visibility,meeting_id) VALUES(w,member,'MEETING',mid) RETURNING id INTO scope;
 UPDATE public.meeting_knowledge_indexing SET scope_id=scope WHERE session_id=sid;
 END IF;
 INSERT INTO public.knowledge_documents(scope_id,title) VALUES(scope,'Transcript segment') RETURNING id INTO doc;
 INSERT INTO public.transcript_segments(workspace_id,meeting_id,session_id,segment_key,speaker_membership_id,document_id,latest_revision) VALUES(w,mid,sid,segment,speaker,doc,rev) RETURNING id INTO segment_id;
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('file-quota:'||w::text,0));
 IF NOT public.vaartiva_can_allocate_knowledge(w,bytes,COALESCE(NULLIF(current_setting('vaartiva.transcript_quota',true),''),'104857600')::bigint) THEN RAISE EXCEPTION 'Storage quota' USING ERRCODE='55000'; END IF;
 SELECT next_number INTO number FROM public.knowledge_documents WHERE id=doc FOR UPDATE;
 IF number>100 THEN RAISE EXCEPTION 'Version capacity' USING ERRCODE='55000'; END IF;
 vid:=gen_random_uuid();
 INSERT INTO public.knowledge_document_versions(id,document_id,number,uploader_user_id,display_name,content_type,size_bytes,sha256,staging_key,object_key,request_id,request_digest,expires_at)
 VALUES(vid,doc,number,public.vaartiva_registered_user_id(),'transcript.txt','text/plain',bytes,hash,'knowledge/staging/'||vid::text,'knowledge/verified/'||vid::text,vid,request_hash,clock_timestamp()+interval '5 minutes');
 INSERT INTO public.transcript_segment_revisions(segment_id,document_id,revision,version_id,policy_version,indexing_revision,started_at,ended_at,retain_until,request_digest) VALUES(segment_id,doc,rev,vid,policy.version,expected,t0,t1,t0+make_interval(secs=>policy.transcript_max_age_seconds),request_hash);
 UPDATE public.transcript_segments SET latest_revision=rev WHERE id=segment_id;
 RETURN jsonb_build_object('documentId',doc,'versionId',vid,'segmentId',segment_id);
END $_$;

CREATE FUNCTION public.vaartiva_prepare_workspace_invitation(p_workspace uuid, p_email text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $_$
DECLARE
  actor_role public.workspace_role;
BEGIN
  IF p_email IS NULL OR length(p_email) > 254
    OR p_email <> lower(btrim(p_email))
    OR p_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' THEN
    RAISE EXCEPTION 'invitation target unavailable' USING ERRCODE = '42501';
  END IF;

  -- Membership changes and invitation issuance take this same workspace lock.
  -- Recheck the current role after acquiring it so a completed demotion wins.
  PERFORM 1 FROM public.workspaces w
    WHERE w.id = p_workspace AND w.type = 'ORGANIZATION' FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invitation target unavailable' USING ERRCODE = '42501';
  END IF;
  SELECT wm.role INTO actor_role FROM public.workspace_members wm
    WHERE wm.workspace_id = p_workspace
      AND wm.user_id = public.vaartiva_registered_user_id()
      AND wm.removed_at IS NULL LIMIT 1;
  IF actor_role IS NULL OR actor_role NOT IN ('OWNER', 'ADMIN') THEN
    RAISE EXCEPTION 'invitation target unavailable' USING ERRCODE = '42501';
  END IF;

  UPDATE public.workspace_invitations wi SET status = 'EXPIRED'
    WHERE wi.workspace_id = p_workspace AND wi.email = p_email
      AND wi.status = 'PENDING' AND wi.expires_at <= statement_timestamp();

  RETURN EXISTS (
    SELECT 1 FROM public.workspace_invitations wi
      WHERE wi.workspace_id = p_workspace AND wi.email = p_email AND wi.status = 'PENDING'
  );
END;
$_$;

CREATE FUNCTION public.vaartiva_private_assistant_access(w uuid, u uuid, m uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT public.vaartiva_registered_user_id()=u AND public.vaartiva_active_membership(w) IS NOT NULL
 AND EXISTS(SELECT 1 FROM public.meetings WHERE id=m AND workspace_id=w AND status<>'CANCELLED' AND public.vaartiva_meeting_role(m) IS NOT NULL)
$$;

CREATE FUNCTION public.vaartiva_private_conversation_purge() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF TG_OP='DELETE' OR (NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL) THEN
  DELETE FROM public.agent_executions e WHERE e.id IN(SELECT m.execution_id FROM public.private_assistant_messages m WHERE m.conversation_id=OLD.id);
  DELETE FROM public.private_assistant_messages WHERE conversation_id=OLD.id;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD;END IF;
 IF OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS NULL THEN RAISE EXCEPTION 'Deleted conversation' USING ERRCODE='55000';END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_private_keyword_revoked() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF NEW.purpose='KEYWORD_ACTIVATION' AND NEW.decision<>'GRANTED' THEN
 UPDATE public.private_assistant_messages m SET response=NULL,source_snapshot=NULL,completed_at=NULL
 FROM public.private_assistant_conversations c WHERE c.id=m.conversation_id AND c.owner_id=NEW.user_id AND m.keyword_session_id=NEW.session_id;
 END IF;RETURN NULL;
END $$;

CREATE FUNCTION public.vaartiva_private_sources_invalidate() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE w uuid;
BEGIN
 IF TG_TABLE_NAME='knowledge_documents' THEN SELECT workspace_id INTO w FROM public.knowledge_scopes WHERE id=OLD.scope_id;
 ELSIF TG_TABLE_NAME='knowledge_document_versions' THEN SELECT s.workspace_id INTO w FROM public.knowledge_documents d JOIN public.knowledge_scopes s ON s.id=d.scope_id WHERE d.id=OLD.document_id;
 ELSE w:=OLD.workspace_id;END IF;
 UPDATE public.private_assistant_messages m SET response=NULL,source_snapshot=NULL,completed_at=NULL
 FROM public.private_assistant_conversations c WHERE c.id=m.conversation_id AND c.workspace_id=w;
 RETURN NULL;
END $$;

CREATE FUNCTION public.vaartiva_private_user_closed() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF NEW.lifecycle_state<>'ACTIVE' THEN UPDATE public.private_assistant_conversations SET deleted_at=clock_timestamp() WHERE owner_id=OLD.id AND deleted_at IS NULL;END IF;RETURN NULL;
END $$;

CREATE FUNCTION public.vaartiva_proactive_turn_ms(sid uuid) RETURNS integer
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE a public.meeting_ai_sessions;entry jsonb;seen uuid[]:='{}';tid uuid;
BEGIN
 IF NOT public.vaartiva_facilitation_observer_allowed(sid) THEN RETURN 0;END IF;
 SELECT * INTO a FROM public.meeting_ai_sessions WHERE session_id=sid;
 IF a.human_speaking OR a.turn_clear_until IS NULL OR a.turn_clear_until<=clock_timestamp() THEN RETURN 0;END IF;
 FOR entry IN SELECT value FROM jsonb_array_elements(a.turn_leases) LOOP
  tid:=(entry->>'trackId')::uuid;seen:=array_append(seen,tid);
  IF NOT COALESCE((public.vaartiva_audio_track_gate(tid)->>'eligible')::boolean,false) OR NOT EXISTS(SELECT 1 FROM public.meeting_transcription_streams st WHERE st.id=(entry->>'streamId')::uuid AND st.track_id=tid AND st.lease_token=(entry->>'leaseToken')::uuid AND st.provider_active AND st.stopped_at IS NULL AND st.lease_until>clock_timestamp() AND st.request_revision=(SELECT transcription_revision FROM public.meeting_media_sessions WHERE id=sid) AND st.consent_sequence=(public.vaartiva_audio_track_gate(tid)->>'consentRevision')::bigint) THEN RETURN 0;END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM public.meeting_audio_tracks WHERE session_id=sid AND ended_at IS NULL AND NOT muted AND NOT(id=ANY(seen))) THEN RETURN 0;END IF;
 RETURN greatest(0,least(1000,floor(extract(epoch FROM a.turn_clear_until-clock_timestamp())*1000)::integer));
END $$;

CREATE FUNCTION public.vaartiva_processing_policy_allows(w uuid, p text, v text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT EXISTS(SELECT 1 FROM public.knowledge_governance_policies policy WHERE policy.workspace_id=w AND policy.version=v
 AND CASE WHEN p='LIVE_TRANSCRIPTION' THEN policy.live_transcription_allowed OR policy.transcript_indexing_allowed
 WHEN p='TRANSCRIPT_INDEXING' THEN policy.transcript_indexing_allowed
 WHEN p='PUBLIC_AI_CONTEXT' THEN policy.transcript_ai_context_allowed AND policy.public_ai_allowed
 WHEN p='KEYWORD_ACTIVATION' THEN policy.keyword_activation_allowed
 WHEN p='PROACTIVE_FACILITATION' THEN policy.proactive_facilitation_allowed ELSE false END)
$$;

CREATE FUNCTION public.vaartiva_productivity_source_deleted() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 DELETE FROM connector_action_proposals WHERE execution_id IS NULL AND envelope->'source'->>'kind'=CASE TG_TABLE_NAME WHEN 'document_versions' THEN 'notes' WHEN 'workspace_tasks' THEN 'task' ELSE 'summary' END AND envelope->'source'->>'id'=OLD.id::text;
 RETURN OLD;
END $$;

CREATE FUNCTION public.vaartiva_proposal_created_at() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN NEW.created_at:=(NEW.envelope->>'createdAt')::timestamptz;RETURN NEW;END $$;

CREATE FUNCTION public.vaartiva_public_ai_policy_guard() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF NEW.version=OLD.version AND (NEW.public_ai_allowed AND NOT OLD.public_ai_allowed OR
 (NEW.public_ai_provider_id,NEW.public_ai_max_age_seconds) IS DISTINCT FROM(OLD.public_ai_provider_id,OLD.public_ai_max_age_seconds))
 THEN RAISE EXCEPTION 'AI policy change requires a new approved version' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_public_ai_published_source(sid uuid, doc uuid, ver uuid, run uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT EXISTS(SELECT 1 FROM public.meeting_media_sessions session
 JOIN public.knowledge_scopes scope ON scope.workspace_id=session.workspace_id AND scope.meeting_id=session.meeting_id AND scope.visibility='MEETING'
 JOIN public.knowledge_documents d ON d.scope_id=scope.id AND d.id=doc AND d.deleted_at IS NULL AND d.active_version_id=ver
 JOIN public.knowledge_document_versions v ON v.id=ver AND v.published_run_id=run AND v.status='READY' AND v.scan_status='CLEAN' AND v.cleaned_at IS NULL
 JOIN public.knowledge_ingestion_runs r ON r.id=run AND r.status='READY'
 JOIN public.knowledge_publications p ON p.derivative_document_id=d.id AND p.status='PUBLISHED'
 WHERE session.id=sid AND public.vaartiva_meeting_role(session.meeting_id) IS NOT NULL
 AND NOT EXISTS(SELECT 1 FROM public.guest_identities g WHERE g.meeting_id=session.meeting_id AND g.status='ADMITTED' AND g.expires_at>clock_timestamp() AND g.occurrence_id IS NOT DISTINCT FROM session.occurrence_id)
 AND NOT EXISTS(SELECT 1 FROM public.admission_requests a WHERE a.meeting_id=session.meeting_id AND a.status='ADMITTED' AND a.expires_at>clock_timestamp() AND a.occurrence_id IS NOT DISTINCT FROM session.occurrence_id AND NOT EXISTS(SELECT 1 FROM public.meeting_participants mp JOIN public.workspace_members m ON m.id=mp.workspace_member_id AND m.removed_at IS NULL WHERE mp.meeting_id=session.meeting_id AND m.user_id=a.user_id)))
$$;

CREATE FUNCTION public.vaartiva_public_ai_source(sid uuid, doc uuid, ver uuid, run uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT public.vaartiva_public_ai_published_source(sid,doc,ver,run) OR EXISTS(
 SELECT 1 FROM public.transcript_segments t JOIN public.transcript_segment_revisions r ON r.segment_id=t.id
 JOIN public.meeting_media_sessions s ON s.id=t.session_id
 JOIN public.knowledge_documents d ON d.id=t.document_id AND d.active_version_id=r.version_id AND d.deleted_at IS NULL
 JOIN public.knowledge_document_versions v ON v.id=r.version_id AND v.status='READY' AND v.scan_status='CLEAN' AND v.cleaned_at IS NULL
 JOIN public.knowledge_ingestion_runs k ON k.id=v.published_run_id AND k.status='READY'
 WHERE t.session_id=sid AND t.meeting_id=s.meeting_id AND t.workspace_id=s.workspace_id AND d.id=doc AND v.id=ver AND k.id=run
 AND public.vaartiva_meeting_role(t.meeting_id) IS NOT NULL AND r.invalidated_at IS NULL AND r.retain_until>clock_timestamp()
 AND public.vaartiva_ai_context_allowed(sid,r.started_at) AND public.vaartiva_transcript_version_eligible(ver))
$$;

CREATE FUNCTION public.vaartiva_public_ai_validate_refs(sid uuid, refs jsonb) RETURNS boolean
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 PERFORM public.vaartiva_ai_view(sid);
 RETURN public.vaartiva_ai_refs_current(sid,refs);
END $$;

CREATE FUNCTION public.vaartiva_public_request_agent(sid uuid, rid uuid) RETURNS uuid
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE result uuid;s public.meeting_media_sessions;
BEGIN
 SELECT * INTO s FROM public.meeting_media_sessions WHERE id=sid;
 IF s.id IS NULL OR COALESCE(public.vaartiva_meeting_role(s.meeting_id)::text,'') NOT IN ('HOST','CO_HOST') THEN RAISE EXCEPTION 'Unavailable' USING ERRCODE='42501';END IF;
 SELECT agent_instance_id INTO result FROM public.meeting_ai_interactions WHERE id=rid AND session_id=sid;RETURN result;
END $$;

CREATE FUNCTION public.vaartiva_publication_authorized(p public.knowledge_publications, m uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT EXISTS(SELECT 1 FROM public.knowledge_documents d JOIN public.knowledge_scopes s ON s.id=d.scope_id
 JOIN public.knowledge_scopes destination ON destination.id=p.destination_scope_id AND destination.workspace_id=s.workspace_id AND destination.visibility<>'PRIVATE'
 JOIN public.knowledge_document_versions v ON v.id=p.source_version_id AND v.document_id=d.id AND v.status='READY' AND v.scan_status='CLEAN' AND v.cleaned_at IS NULL
 JOIN public.knowledge_ingestion_runs r ON r.id=p.source_run_id AND r.version_id=v.id AND r.status='READY'
 WHERE d.id=p.source_document_id AND d.deleted_at IS NULL AND s.workspace_id=p.workspace_id
 AND public.vaartiva_scope_manager(s.id,m) AND public.vaartiva_scope_manager(destination.id,m))
$$;

CREATE FUNCTION public.vaartiva_publication_derivative_deleted() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL THEN
 UPDATE public.knowledge_publications SET status='WITHDRAWN',withdrawn_at=clock_timestamp(),sanitized_text='',redactions='[]'::jsonb,lease_token=NULL,lease_until=NULL WHERE derivative_document_id=NEW.id AND status<>'WITHDRAWN';
 END IF; RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_publication_document_visible(d uuid, operation text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT NOT EXISTS(SELECT 1 FROM public.knowledge_publications p WHERE p.derivative_document_id=d AND (p.status<>'PUBLISHED' OR operation='write'))
$$;

CREATE FUNCTION public.vaartiva_publication_guard() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF (NEW.workspace_id,NEW.source_document_id,NEW.source_version_id,NEW.source_run_id,NEW.source_head_version_id,NEW.source_head_run_id,NEW.destination_scope_id,NEW.creator_membership_id,NEW.request_id,NEW.title,NEW.fingerprint,NEW.processing_config,NEW.processing_config_hash,NEW.created_at) IS DISTINCT FROM
 (OLD.workspace_id,OLD.source_document_id,OLD.source_version_id,OLD.source_run_id,OLD.source_head_version_id,OLD.source_head_run_id,OLD.destination_scope_id,OLD.creator_membership_id,OLD.request_id,OLD.title,OLD.fingerprint,OLD.processing_config,OLD.processing_config_hash,OLD.created_at) THEN RAISE EXCEPTION 'Publication revision is immutable' USING ERRCODE='23514'; END IF;
 IF (NEW.sanitized_text,NEW.redactions) IS DISTINCT FROM (OLD.sanitized_text,OLD.redactions) AND NOT (NEW.status='WITHDRAWN' AND NEW.sanitized_text='' AND NEW.redactions='[]'::jsonb) THEN RAISE EXCEPTION 'Publication content is immutable' USING ERRCODE='23514'; END IF;
 IF OLD.status='WITHDRAWN' AND NEW IS DISTINCT FROM OLD THEN RAISE EXCEPTION 'Withdrawal is final' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_publication_hold_released() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF NEW.category='KNOWLEDGE_DOCUMENT' AND OLD.released_at IS NULL AND NEW.released_at IS NOT NULL
 AND NOT public.vaartiva_knowledge_held(NEW.resource_id) AND EXISTS(
 SELECT 1 FROM public.knowledge_publications p WHERE p.derivative_document_id=NEW.resource_id AND p.status='WITHDRAWN') THEN
 UPDATE public.knowledge_documents SET deleted_at=clock_timestamp(),title='Withdrawn publication' WHERE id=NEW.resource_id AND deleted_at IS NULL;
 END IF; RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_publication_ready() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE row public.knowledge_publications; destination public.knowledge_scopes; actor uuid;
BEGIN
 SELECT * INTO row FROM public.knowledge_publications WHERE derivative_document_id=NEW.id FOR UPDATE;
 IF NOT FOUND OR row.status<>'PROCESSING' OR NEW.active_version_id IS DISTINCT FROM row.derivative_version_id THEN RETURN NEW; END IF;
 IF NOT public.vaartiva_publication_authorized(row,row.creator_membership_id) OR NOT public.vaartiva_publication_authorized(row,row.reviewer_membership_id) OR NOT EXISTS(SELECT 1 FROM public.knowledge_documents d JOIN public.knowledge_document_versions v ON v.id=d.active_version_id WHERE d.id=row.source_document_id AND v.id=row.source_head_version_id AND v.published_run_id=row.source_head_run_id) THEN UPDATE public.knowledge_publications SET status='FAILED',failure_code='PERMISSION_CHANGED' WHERE id=row.id; RETURN NEW; END IF;
 UPDATE public.knowledge_publications SET status='PUBLISHED',published_at=clock_timestamp(),lease_token=NULL,lease_until=NULL WHERE id=row.id;
 SELECT * INTO destination FROM public.knowledge_scopes WHERE id=row.destination_scope_id;
 SELECT user_id INTO actor FROM public.workspace_members WHERE id=row.creator_membership_id;
 PERFORM public.vaartiva_emit_activity(row.workspace_id,destination.meeting_id,NULL,actor,'knowledge.published','knowledge',NEW.id,NULL,'publication:'||row.id::text||':PUBLISHED');
 INSERT INTO public.access_audits(workspace_id,actor_user_id,action,target_type,target_id,request_id,resulting_value) VALUES(row.workspace_id,actor,'publication.activated','knowledge_publication',row.id,row.id,row.fingerprint);
 RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_publication_source_deleted() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE p public.knowledge_publications;
BEGIN
 IF NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL THEN
 FOR p IN SELECT * FROM public.knowledge_publications WHERE source_document_id=NEW.id AND status<>'WITHDRAWN' LOOP
 UPDATE public.knowledge_publications SET status='WITHDRAWN',withdrawn_at=clock_timestamp(),sanitized_text='',redactions='[]'::jsonb,lease_token=NULL,lease_until=NULL WHERE id=p.id;
 IF p.derivative_document_id IS NOT NULL AND NOT public.vaartiva_knowledge_held(p.derivative_document_id) THEN UPDATE public.knowledge_documents SET deleted_at=clock_timestamp(),title='Withdrawn publication' WHERE id=p.derivative_document_id AND deleted_at IS NULL; END IF;
 END LOOP;
 END IF; RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_publication_version_failed() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN IF NEW.status IN ('FAILED','REJECTED') THEN UPDATE public.knowledge_publications SET status='FAILED',failure_code='INGESTION_FAILED',lease_token=NULL,lease_until=NULL WHERE derivative_version_id=NEW.id AND status='PROCESSING'; END IF; RETURN NEW; END $$;

CREATE FUNCTION public.vaartiva_publication_withdrawal_cleanup() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF NEW.status='WITHDRAWN' AND OLD.status<>'WITHDRAWN' AND NEW.derivative_document_id IS NOT NULL THEN
 UPDATE public.knowledge_embedding_jobs SET status='CANCELLED',lease_token=NULL,lease_until=NULL
 WHERE run_id IN(SELECT r.id FROM public.knowledge_ingestion_runs r JOIN public.knowledge_document_versions v ON v.id=r.version_id WHERE v.document_id=NEW.derivative_document_id);
 -- Retention holds keep derived bytes restricted; unheld data follows normal cleanup.
 IF NOT public.vaartiva_knowledge_held(NEW.derivative_document_id) THEN
 DELETE FROM public.knowledge_embeddings WHERE run_id IN(SELECT r.id FROM public.knowledge_ingestion_runs r JOIN public.knowledge_document_versions v ON v.id=r.version_id WHERE v.document_id=NEW.derivative_document_id);
 END IF;
 END IF; RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_publish_before_transcript(r uuid, token uuid, p_blocks jsonb, p_chunks jsonb, p_hash text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE row public.knowledge_ingestion_runs; v public.knowledge_document_versions; d public.knowledge_documents;
BEGIN
 SELECT x.* INTO v FROM public.knowledge_document_versions x JOIN public.knowledge_ingestion_runs y ON y.version_id=x.id WHERE y.id=r;
 SELECT * INTO d FROM public.knowledge_documents WHERE id=v.document_id FOR UPDATE;
 SELECT * INTO row FROM public.knowledge_ingestion_runs WHERE id=r FOR UPDATE;
 IF row.status='READY' AND row.result_hash=p_hash AND d.deleted_at IS NULL THEN RETURN true; END IF;
 IF row.status<>'PROCESSING' OR row.lease_token IS DISTINCT FROM token OR row.lease_until<=clock_timestamp() OR d.deleted_at IS NOT NULL OR v.cleaned_at IS NOT NULL OR
 NOT EXISTS(SELECT 1 FROM public.knowledge_scopes s JOIN public.workspaces w ON w.id=s.workspace_id WHERE s.id=d.scope_id AND w.closed_at IS NULL) THEN RETURN false; END IF;
 IF jsonb_typeof(p_blocks)<>'array' OR jsonb_array_length(p_blocks) NOT BETWEEN 1 AND 10000 OR jsonb_typeof(p_chunks)<>'array' OR jsonb_array_length(p_chunks) NOT BETWEEN 1 AND 10000 OR octet_length(p_blocks::text)+octet_length(p_chunks::text)>16777216 THEN RAISE EXCEPTION 'Invalid processing output' USING ERRCODE='23514'; END IF;
 INSERT INTO public.knowledge_chunks(run_id,index,text,content_hash,spans)
 SELECT r,(x->>'index')::integer,x->>'text',x->>'contentHash',x->'spans' FROM jsonb_array_elements(p_chunks) x;
 UPDATE public.knowledge_ingestion_runs SET status='READY',blocks=p_blocks,result_hash=p_hash,completed_at=clock_timestamp(),lease_token=NULL,lease_until=NULL,failure_code=NULL WHERE id=r;
 UPDATE public.knowledge_document_versions SET status='READY',scan_status='CLEAN',published_run_id=r WHERE id=v.id;
 -- Highest successfully processed version wins; failed/new pending versions keep old content.
 UPDATE public.knowledge_documents SET active_version_id=v.id WHERE id=d.id AND (active_version_id IS NULL OR v.number>(SELECT number FROM public.knowledge_document_versions WHERE id=active_version_id));
 INSERT INTO public.access_audits(workspace_id,meeting_id,actor_user_id,action,target_type,target_id,request_id,resulting_value)
 SELECT s.workspace_id,s.meeting_id,v.uploader_user_id,'knowledge.version.published','knowledge_version',v.id,r,'READY' FROM public.knowledge_scopes s WHERE s.id=d.scope_id;
 RETURN true;
END $$;

CREATE FUNCTION public.vaartiva_publish_knowledge(r uuid, token uuid, blocks jsonb, chunks jsonb, hash text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE revision public.transcript_segment_revisions; sid uuid;
BEGIN
 PERFORM p.workspace_id FROM public.knowledge_governance_policies p JOIN public.transcript_segments s ON s.workspace_id=p.workspace_id JOIN public.transcript_segment_revisions x ON x.segment_id=s.id JOIN public.knowledge_ingestion_runs run ON run.version_id=x.version_id WHERE run.id=r FOR SHARE OF p;
 SELECT x.* INTO revision FROM public.transcript_segment_revisions x JOIN public.knowledge_ingestion_runs run ON run.version_id=x.version_id WHERE run.id=r;
 IF FOUND THEN
 SELECT session_id INTO sid FROM public.transcript_segments WHERE id=revision.segment_id;
 PERFORM id FROM public.meeting_media_sessions WHERE id=sid FOR UPDATE;
 IF NOT public.vaartiva_transcript_version_eligible(revision.version_id) OR NOT EXISTS(SELECT 1 FROM public.meeting_knowledge_indexing c WHERE c.session_id=sid AND c.revision=revision.indexing_revision) THEN
 UPDATE public.knowledge_ingestion_runs SET status='CANCELLED',lease_token=NULL,lease_until=NULL WHERE id=r AND lease_token=token;
 RETURN false;
 END IF;
 END IF;
 RETURN public.vaartiva_publish_before_transcript(r,token,blocks,chunks,hash);
END $$;

CREATE FUNCTION public.vaartiva_published_document_guard() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF NEW.title IS DISTINCT FROM OLD.title AND NEW.deleted_at IS NULL AND EXISTS(SELECT 1 FROM public.knowledge_publications WHERE derivative_document_id=OLD.id) THEN
 RAISE EXCEPTION 'Published title requires a new reviewed publication' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_purge_stopped_caption_finals() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF NEW.stopped_at IS NOT NULL THEN
  DELETE FROM public.meeting_caption_finals WHERE stream_id=NEW.id;
 END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_query_embedding_policy(w uuid, c text) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT cfg.approved_policy_version::text FROM public.embedding_configurations cfg
 JOIN public.embedding_workspace_policies p ON p.configuration_id=cfg.id AND p.workspace_id=w AND p.queries_allowed
 JOIN public.embedding_query_approvals a ON a.configuration_id=cfg.id AND a.workspace_id=w AND a.user_id=public.vaartiva_registered_user_id() AND a.revoked_at IS NULL AND a.policy_version=cfg.approved_policy_version
 WHERE cfg.id=c AND cfg.enabled AND public.vaartiva_embedding_workspace_authorized(c,w,true) AND public.vaartiva_active_membership(w) IS NOT NULL
$$;

CREATE FUNCTION public.vaartiva_read_captions(sid uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF EXISTS(SELECT FROM public.meeting_media_sessions s
  JOIN public.knowledge_governance_policies p ON p.workspace_id=s.workspace_id
  WHERE s.id=sid AND p.approval_scope ? 'managedDeepgram')
 THEN RAISE EXCEPTION 'Use the scoped live caption window' USING ERRCODE='42501'; END IF;
 RETURN public.vaartiva_read_captions_base(sid);
END $$;

CREATE FUNCTION public.vaartiva_read_captions_base(sid uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.meeting_media_sessions s WHERE s.id=sid AND public.vaartiva_meeting_role(s.meeting_id) IS NOT NULL)
 THEN RAISE EXCEPTION 'Caption unavailable' USING ERRCODE='42501'; END IF;
 RETURN COALESCE((SELECT jsonb_agg(row_to_json(page)) FROM (
 SELECT c.id,c.revision,c.body AS text,c.started_at AS "startedAt",c.ended_at AS "endedAt",c.expires_at AS "expiresAt",c.stream_id AS "streamId",t.identity
 FROM public.meeting_caption_partials c JOIN public.meeting_transcription_streams st ON st.id=c.stream_id JOIN public.meeting_audio_tracks t ON t.id=st.track_id
 JOIN public.meeting_media_sessions s ON s.id=t.session_id
 WHERE t.session_id=sid AND c.expires_at>clock_timestamp() AND st.stopped_at IS NULL AND st.provider_active AND st.lease_until>clock_timestamp()
 AND st.request_revision=s.transcription_revision AND s.ended_at IS NULL AND s.transcription_requested
 AND NOT EXISTS(SELECT 1 FROM public.meeting_transcript_events e WHERE e.id=c.id)
 AND t.ended_at IS NULL AND NOT t.muted
 AND EXISTS(SELECT 1 FROM public.knowledge_governance_policies p WHERE p.workspace_id=s.workspace_id AND p.live_transcription_allowed AND p.version=st.policy_version)
 AND EXISTS(SELECT 1 FROM public.meeting_processing_consents c WHERE c.sequence=st.consent_sequence AND c.decision='GRANTED'
 AND NOT EXISTS(SELECT 1 FROM public.meeting_processing_consents n WHERE n.session_id=c.session_id AND n.purpose=c.purpose AND n.user_id IS NOT DISTINCT FROM c.user_id AND n.guest_id IS NOT DISTINCT FROM c.guest_id AND n.sequence>c.sequence))
 ORDER BY c.started_at,c.id LIMIT 96) page),'[]'::jsonb);
END $$;

CREATE FUNCTION public.vaartiva_read_live_captions(sid uuid, mid uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE s public.meeting_media_sessions; p public.knowledge_governance_policies; actor uuid;
 history boolean; partials jsonb; finals jsonb;
BEGIN
 SELECT * INTO s FROM public.meeting_media_sessions WHERE id=sid AND meeting_id=mid;
 IF NOT FOUND THEN RAISE EXCEPTION 'Captions unavailable' USING ERRCODE='42501'; END IF;
 SELECT * INTO p FROM public.knowledge_governance_policies WHERE workspace_id=s.workspace_id;
 history:=public.vaartiva_meeting_role(mid) IS NOT NULL;
 IF NOT COALESCE(p.approval_scope ? 'managedDeepgram',false) THEN
  RETURN jsonb_build_object('partials',public.vaartiva_read_captions(sid),'historyAvailable',true);
 END IF;
 actor:=public.vaartiva_registered_user_id();
 IF actor IS NULL OR NOT (history OR EXISTS(
  SELECT 1 FROM public.vaartiva_media_credential_state(mid) m
  JOIN public.vaartiva_managed_capture_audience(sid) a USING(identity)
  WHERE m.session_id=sid AND a.user_id=actor))
 THEN RAISE EXCEPTION 'Captions unavailable' USING ERRCODE='42501'; END IF;
 IF s.ended_at IS NOT NULL OR NOT s.transcription_requested OR NOT p.live_transcription_allowed
  OR (public.vaartiva_transcription_deployment(s.workspace_id)).id IS NULL
  OR NOT EXISTS(SELECT 1 FROM public.vaartiva_managed_capture_audience(sid) a WHERE a.user_id=actor)
  OR NOT public.vaartiva_managed_room_consents(sid,p.version)
 THEN RETURN jsonb_build_object('partials','[]'::jsonb,'finals','[]'::jsonb,'historyAvailable',history); END IF;
 WITH eligible AS MATERIALIZED (
  SELECT st.id,t.id AS track_id,t.identity FROM public.meeting_transcription_streams st
  JOIN public.meeting_audio_tracks t ON t.id=st.track_id
  JOIN public.meeting_connections c ON c.session_id=sid AND c.identity=t.identity AND c.revision=t.connection_revision
  WHERE t.session_id=sid AND t.ended_at IS NULL AND NOT t.muted AND t.observed_at>clock_timestamp()-interval '2 seconds'
   AND c.status='ACTIVE' AND c.lease_until>clock_timestamp() AND st.stopped_at IS NULL AND st.provider_active
   AND st.lease_until>clock_timestamp() AND st.policy_version=p.version AND st.request_revision=s.transcription_revision
 )
 SELECT COALESCE((SELECT jsonb_agg(row_to_json(x)) FROM (
   SELECT c.id,c.revision,c.body AS text,c.started_at AS "startedAt",c.ended_at AS "endedAt",
    c.expires_at AS "expiresAt",c.stream_id AS "streamId",e.identity
   FROM public.meeting_caption_partials c JOIN eligible e ON e.id=c.stream_id
   WHERE c.expires_at>clock_timestamp()
    AND c.started_at+make_interval(secs=>p.transcription_max_age_seconds)>clock_timestamp()
    AND NOT EXISTS(SELECT FROM public.meeting_caption_finals f WHERE f.id=c.id)
    AND NOT EXISTS(SELECT FROM public.meeting_transcript_events f WHERE f.id=c.id)
   ORDER BY c.started_at,c.id LIMIT 96) x),'[]'::jsonb),
  COALESCE((SELECT jsonb_agg(row_to_json(x)) FROM (
   SELECT f.id,'FINAL' AS kind,f.started_at AS "startedAt",f.ended_at AS "endedAt",f.body AS text,f.language,
    NULL::text AS reason,e.id AS "streamId",e.track_id AS "trackId",e.identity,f.ended_at AS "createdAt"
   FROM (
    SELECT c.id,c.stream_id,c.started_at,c.ended_at,c.body,c.language FROM public.meeting_caption_finals c
     WHERE c.expires_at>clock_timestamp()
    UNION ALL
    SELECT c.id,c.stream_id,c.started_at,c.ended_at,c.body,c.language FROM public.meeting_transcript_events c
     WHERE c.kind='FINAL' AND c.deleted_at IS NULL AND c.retain_until>clock_timestamp()
      AND c.ended_at>clock_timestamp()-interval '12 seconds'
   ) f JOIN eligible e ON e.id=f.stream_id ORDER BY f.ended_at DESC,f.id DESC LIMIT 50) x),'[]'::jsonb)
 INTO partials,finals;
 RETURN jsonb_build_object('partials',partials,'finals',finals,'historyAvailable',history);
END $$;

CREATE FUNCTION public.vaartiva_read_transcript_events(sid uuid, before_time timestamp with time zone, before_id uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE mid uuid;
BEGIN
 SELECT meeting_id INTO mid FROM public.meeting_media_sessions WHERE id=sid;
 IF public.vaartiva_meeting_role(mid) IS NULL THEN RAISE EXCEPTION 'Transcript unavailable' USING ERRCODE='42501'; END IF;
 RETURN COALESCE((SELECT jsonb_agg(row_to_json(page)) FROM (
 SELECT e.id,e.kind,e.started_at AS "startedAt",e.ended_at AS "endedAt",e.body AS text,e.language,e.confidence,e.reason,e.stream_id AS "streamId",e.track_id AS "trackId",t.identity,e.created_at AS "createdAt",
 CASE WHEN e.kind='FINAL' THEN 'WORKER_DELIVERY_PLUS_SAMPLES' ELSE 'UNKNOWN' END AS "timingBasis",NULL::integer AS "timingUncertaintyMs"
 FROM public.meeting_transcript_events e JOIN public.meeting_audio_tracks t ON t.id=e.track_id
 WHERE t.session_id=sid AND e.deleted_at IS NULL AND e.retain_until>clock_timestamp()
 AND (before_time IS NULL OR (e.created_at,e.id)<(before_time,before_id))
 ORDER BY e.created_at DESC,e.id DESC LIMIT 50) page),'[]'::jsonb);
END $$;

CREATE FUNCTION public.vaartiva_reconcile_knowledge_deletions(batch integer) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE operation public.knowledge_deletion_operations; total integer:=0;
BEGIN
 IF batch IS NULL OR batch NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'Invalid batch'; END IF;
 FOR operation IN SELECT * FROM public.knowledge_deletion_operations WHERE completed_at IS NULL ORDER BY requested_at,id FOR UPDATE SKIP LOCKED LIMIT batch LOOP
 IF (public.vaartiva_deletion_progress(operation.id)->>'cleanupVerified')::boolean THEN
 UPDATE public.knowledge_deletion_operations SET completed_at=clock_timestamp() WHERE id=operation.id;
 total:=total+1;
 END IF;
 END LOOP;
 RETURN total;
END $$;

CREATE FUNCTION public.vaartiva_record_knowledge_deletion() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE w uuid; actor uuid;
BEGIN
 IF OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN
 SELECT workspace_id INTO w FROM public.knowledge_scopes WHERE id=NEW.scope_id;
 SELECT id INTO actor FROM public.workspace_members WHERE workspace_id=w AND user_id=public.vaartiva_registered_user_id() AND removed_at IS NULL;
 INSERT INTO public.knowledge_deletion_operations(workspace_id,document_id,requested_by_membership_id,reason) VALUES(w,NEW.id,actor,CASE WHEN actor IS NULL THEN 'SOURCE_LIFECYCLE' ELSE 'USER_REQUEST' END) ON CONFLICT(document_id) DO NOTHING;
 UPDATE public.agent_memories SET revoked_at=COALESCE(revoked_at,clock_timestamp()),updated_at=clock_timestamp() WHERE id IN (SELECT memory_id FROM public.agent_memory_sources WHERE document_id=NEW.id) AND cleaned_at IS NULL;
 END IF; RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_record_meeting_lifecycle() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE v_type text; v_source uuid; v_version integer; v_session uuid; v_occurrence uuid;
  v_previous text; v_result text; v_workspace uuid; v_meeting uuid;
  v_user uuid; v_request uuid;
BEGIN
  v_workspace := NEW.workspace_id;
  IF TG_TABLE_NAME='meetings' THEN
    v_meeting := NEW.id;
  ELSE
    v_meeting := NEW.meeting_id;
  END IF;
  v_user := nullif(current_setting('vaartiva.user_id',true),'')::uuid;
  v_request := nullif(current_setting('vaartiva.request_id',true),'')::uuid;
  IF TG_TABLE_NAME='meetings' THEN
    v_source := NEW.id; v_version := NEW.version;
    IF TG_OP='INSERT' THEN
      v_type := 'meeting.created'; v_result := NEW.status::text;
    ELSIF NEW.status IS DISTINCT FROM OLD.status THEN
      v_type := 'meeting.status.changed'; v_previous := OLD.status::text; v_result := NEW.status::text;
    ELSIF NEW.scheduled_at IS DISTINCT FROM OLD.scheduled_at THEN
      v_type := 'meeting.rescheduled';
    END IF;
  ELSIF TG_TABLE_NAME='meeting_schedules' THEN
    v_source := NEW.id; v_version := NEW.version;
    IF TG_OP='INSERT' THEN
      v_type := 'meeting.schedule.created';
    ELSIF NEW.version <> OLD.version THEN
      v_type := 'meeting.schedule.changed';
      v_previous := CASE WHEN OLD.cancelled_at IS NULL THEN 'ACTIVE' ELSE 'CANCELLED' END;
      v_result := CASE WHEN NEW.cancelled_at IS NULL THEN 'ACTIVE' ELSE 'CANCELLED' END;
    END IF;
  ELSIF TG_TABLE_NAME='meeting_occurrences' THEN
    v_source := NEW.id; v_version := NEW.version; v_occurrence := NEW.id;
    IF TG_OP='UPDATE' AND NEW.version <> OLD.version THEN
      v_type := 'meeting.occurrence.changed'; v_previous := OLD.status; v_result := NEW.status;
    END IF;
  ELSIF TG_TABLE_NAME='meeting_media_sessions' THEN
    v_source := NEW.id; v_session := NEW.id;
    IF TG_OP='INSERT' THEN
      v_type := 'meeting.session.started'; v_version := 1; v_result := 'IN_PROGRESS';
    ELSIF OLD.ended_at IS NULL AND NEW.ended_at IS NOT NULL THEN
      v_type := 'meeting.session.ended'; v_version := 2;
      v_previous := 'IN_PROGRESS'; v_result := 'ENDED';
      INSERT INTO public.meeting_media_cleanup(session_id,workspace_id,meeting_id,room_name)
        VALUES(NEW.id,NEW.workspace_id,NEW.meeting_id,NEW.room_name);
    END IF;
  END IF;
  IF v_type IS NOT NULL THEN
    INSERT INTO public.meeting_lifecycle_events(workspace_id,meeting_id,session_id,occurrence_id,
      source_id,source_version,event_type,previous_status,resulting_status,
      actor_user_id,actor_type,request_id)
    VALUES(v_workspace,v_meeting,v_session,v_occurrence,v_source,v_version,v_type,v_previous,v_result,
      v_user,CASE WHEN v_user IS NULL THEN 'SYSTEM' ELSE 'REGISTERED' END,v_request);
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.vaartiva_record_processing_consent(s uuid, p text, d text, v text, r uuid) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE expected bigint:=0;
BEGIN
 IF d<>'GRANTED' THEN
 SELECT sequence INTO expected FROM public.meeting_processing_consents
 WHERE session_id=s AND user_id=public.vaartiva_registered_user_id() AND purpose=p ORDER BY sequence DESC LIMIT 1;
 END IF;
 RETURN public.vaartiva_decide_processing_consent(s,p,d,v,r,COALESCE(expected,0));
END $$;

CREATE FUNCTION public.vaartiva_record_turn_observation(sid uuid, revision integer, leases jsonb, speaking boolean, observed_ms bigint) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE entry jsonb;tid uuid;seen uuid[]:='{}';until_time timestamptz:=to_timestamp(observed_ms/1000.0)+interval '1 second';
BEGIN
 PERFORM id FROM public.meeting_media_sessions WHERE id=sid FOR UPDATE;
 IF NOT public.vaartiva_facilitation_observer_allowed(sid) OR speaking IS NULL OR observed_ms IS NULL OR until_time<=clock_timestamp() OR until_time>clock_timestamp()+interval '1 second'
 OR NOT EXISTS(SELECT 1 FROM public.meeting_media_sessions WHERE id=sid AND transcription_requested AND transcription_revision=revision)
 THEN RETURN false;END IF;
 IF leases IS NULL OR jsonb_typeof(leases)<>'array' OR jsonb_array_length(leases)>24 THEN RETURN false;END IF;
 FOR entry IN SELECT value FROM jsonb_array_elements(leases) LOOP
  tid:=(entry->>'trackId')::uuid;
  IF tid=ANY(seen) OR NOT COALESCE((public.vaartiva_audio_track_gate(tid)->>'eligible')::boolean,false)
  OR NOT EXISTS(SELECT 1 FROM public.meeting_transcription_streams st JOIN public.meeting_audio_tracks t ON t.id=st.track_id WHERE st.id=(entry->>'streamId')::uuid AND st.lease_token=(entry->>'leaseToken')::uuid AND st.track_id=tid AND t.session_id=sid AND st.request_revision=revision AND st.provider_active AND st.stopped_at IS NULL AND st.lease_until>clock_timestamp() AND st.consent_sequence=(public.vaartiva_audio_track_gate(tid)->>'consentRevision')::bigint)
  THEN RETURN false;END IF;
  seen:=array_append(seen,tid);
 END LOOP;
 -- Silence is usable only with complete, currently authorized track coverage.
 IF NOT speaking AND EXISTS(SELECT 1 FROM public.meeting_audio_tracks WHERE session_id=sid AND ended_at IS NULL AND NOT muted AND NOT(id=ANY(seen))) THEN RETURN false;END IF;
 IF speaking AND cardinality(seen)=0 THEN RETURN false;END IF;
 UPDATE public.meeting_ai_sessions SET human_speaking=speaking,turn_clear_until=until_time,turn_leases=leases WHERE session_id=sid;
 IF speaking THEN UPDATE public.meeting_ai_interactions SET status='CANCELLED',audio_state='CANCELLED',response=NULL,failure_code='INTERRUPTED' WHERE session_id=sid AND invocation_kind='PROACTIVE' AND status IN ('QUEUED','GENERATING','SPEAKING');END IF;
 RETURN true;
END $$;

CREATE FUNCTION public.vaartiva_registered_user_id() RETURNS uuid
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT CASE WHEN current_setting('vaartiva.principal_kind', true) = 'registered'
    AND coalesce(current_setting('vaartiva.guest_id', true), '') = ''
    AND public.vaartiva_uuid_setting('vaartiva.session_id') IS NOT NULL
    AND public.vaartiva_uuid_setting('vaartiva.user_id') IS NOT NULL
  THEN (SELECT s.user_id FROM public.auth_sessions s JOIN public.users u ON u.id = s.user_id
    WHERE s.id = public.vaartiva_uuid_setting('vaartiva.session_id')
      AND s.user_id = public.vaartiva_uuid_setting('vaartiva.user_id')
      AND s.expires_at > CURRENT_TIMESTAMP AND u.lifecycle_state = 'ACTIVE' LIMIT 1)
  ELSE NULL::uuid END
$$;

CREATE FUNCTION public.vaartiva_release_meeting_connection(p_meeting uuid, p_connection uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE actor record;
BEGIN
  SELECT * INTO actor FROM public.vaartiva_media_credential_state(p_meeting);
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE public.meeting_connections c SET active_connection_id=NULL,status='IDLE',
    revision=c.revision+1,updated_at=CURRENT_TIMESTAMP
    WHERE c.session_id=actor.session_id AND c.identity=actor.identity AND c.status='ACTIVE'
      AND c.active_connection_id=p_connection;
  RETURN FOUND;
END;
$$;

CREATE FUNCTION public.vaartiva_renew_transcription(stream uuid, token uuid, audio_start timestamp with time zone, audio_end timestamp with time zone, active boolean, expected_request integer DEFAULT NULL::integer) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 RETURN public.vaartiva_reserved_transcription(stream,
  public.vaartiva_renew_transcription_base(stream,token,audio_start,audio_end,active,expected_request));
END $$;

CREATE FUNCTION public.vaartiva_renew_transcription_base(stream uuid, token uuid, audio_start timestamp with time zone, audio_end timestamp with time zone, active boolean, expected_request integer DEFAULT NULL::integer) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE st public.meeting_transcription_streams; gate jsonb; sid uuid;
BEGIN
 SELECT t.session_id INTO sid FROM public.meeting_transcription_streams s JOIN public.meeting_audio_tracks t ON t.id=s.track_id WHERE s.id=stream;
 PERFORM p.workspace_id FROM public.knowledge_governance_policies p JOIN public.meeting_media_sessions s ON s.workspace_id=p.workspace_id WHERE s.id=sid FOR SHARE OF p;
 PERFORM id FROM public.meeting_media_sessions WHERE id=sid FOR UPDATE;
 SELECT * INTO st FROM public.meeting_transcription_streams WHERE id=stream AND lease_token=token FOR UPDATE;
 IF NOT FOUND OR st.stopped_at IS NOT NULL OR st.lease_until<=clock_timestamp() OR st.started_at<clock_timestamp()-interval '10 minutes'
 THEN RAISE EXCEPTION 'Stream lease expired' USING ERRCODE='55000'; END IF;
 IF st.request_revision IS DISTINCT FROM (SELECT transcription_revision FROM public.meeting_media_sessions WHERE id=sid)
 OR expected_request IS NOT NULL AND st.request_revision<>expected_request THEN RAISE EXCEPTION 'Capture request changed' USING ERRCODE='40001'; END IF;
 gate:=public.vaartiva_audio_track_gate(st.track_id);
 IF NOT (gate->>'eligible')::boolean OR st.consent_sequence<>(gate->>'consentRevision')::bigint OR st.policy_version<>gate->>'policyVersion' OR st.provider_id<>gate->>'providerId'
 THEN RAISE EXCEPTION 'Stream no longer authorized' USING ERRCODE='55000'; END IF;
 IF (audio_start IS NULL)<>(audio_end IS NULL) OR (audio_start IS NOT NULL AND (
  audio_start<st.started_at OR audio_end<=audio_start OR audio_end>st.lease_until OR audio_end>clock_timestamp()+interval '100 milliseconds'
  OR st.audio_started_at IS NOT NULL AND (audio_start<>st.audio_started_at OR audio_end<st.audio_through)))
 THEN RAISE EXCEPTION 'Invalid audio interval' USING ERRCODE='22023'; END IF;
 UPDATE public.meeting_transcription_streams SET lease_until=clock_timestamp()+interval '1 second',audio_started_at=COALESCE(audio_start,audio_started_at),audio_through=COALESCE(audio_end,audio_through),provider_active=COALESCE(active,false) WHERE id=stream RETURNING * INTO st;
 RETURN gate||jsonb_build_object('streamId',st.id,'leaseToken',st.lease_token,'startedAt',st.started_at,'leaseUntil',st.lease_until,'validForMs',1000);
END $$;

CREATE FUNCTION public.vaartiva_request_agent_speech(sid uuid, iid uuid, suggestion uuid, rid uuid) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE a public.meeting_agent_instances;s public.meeting_media_sessions;f public.facilitator_suggestions;prior public.meeting_ai_interactions;q text;k text;
BEGIN
 SELECT * INTO s FROM public.meeting_media_sessions WHERE id=sid FOR UPDATE;
 IF s.id IS NULL OR s.ended_at IS NOT NULL OR COALESCE(public.vaartiva_meeting_role(s.meeting_id)::text,'') NOT IN ('HOST','CO_HOST') THEN RAISE EXCEPTION 'Unavailable' USING ERRCODE='42501';END IF;
 SELECT * INTO a FROM public.meeting_agent_instances WHERE id=iid AND workspace_id=s.workspace_id AND meeting_id=s.meeting_id AND occurrence_id IS NOT DISTINCT FROM s.occurrence_id AND visibility='PUBLIC' AND status='AVAILABLE';
 IF a.id IS NULL THEN RETURN NULL;END IF;
 SELECT * INTO prior FROM public.meeting_ai_interactions WHERE id=rid;
 IF prior.id IS NOT NULL THEN
 IF prior.session_id<>sid OR prior.agent_instance_id IS DISTINCT FROM iid OR prior.source_suggestion_id IS DISTINCT FROM suggestion OR prior.requester_id<>public.vaartiva_registered_user_id() THEN RAISE EXCEPTION 'Request conflict' USING ERRCODE='55000';END IF;RETURN rid;END IF;
 SELECT * INTO f FROM public.facilitator_suggestions WHERE id=suggestion AND recipient_id=public.vaartiva_registered_user_id() AND meeting_id=s.meeting_id AND occurrence_id IS NOT DISTINCT FROM s.occurrence_id AND status='AVAILABLE' AND expires_at>clock_timestamp();
 IF f.id IS NULL OR (a.definition_id='agenda-facilitator') IS DISTINCT FROM (f.source_kind='agenda') THEN RETURN NULL;END IF;
 IF EXISTS(SELECT 1 FROM public.meeting_ai_interactions WHERE session_id=sid AND agent_instance_id=iid AND created_at>clock_timestamp()-interval '60 seconds') THEN RETURN NULL;END IF;
 k:='agent-rule:'||sid::text||':'||f.source_kind||':'||f.source_id::text||':'||f.source_revision::text;
 IF EXISTS(SELECT 1 FROM public.meeting_ai_interactions WHERE invocation_key=k) THEN RETURN NULL;END IF;
 q:=CASE WHEN f.source_kind='agenda' THEN 'An agenda item is in progress. Please review the current item before moving on.' ELSE 'A proposed or deferred decision awaits review. Please review the decision register; it is not a confirmed decision.' END;
 PERFORM public.vaartiva_ai_enqueue_voice(sid,rid,q,true);
 UPDATE public.meeting_ai_interactions SET agent_instance_id=iid,source_suggestion_id=suggestion,invocation_kind='PROACTIVE',invocation_key=k WHERE id=rid;
 IF NOT public.vaartiva_facilitation_current(sid,rid) THEN RAISE EXCEPTION 'Ineligible speech' USING ERRCODE='55000';END IF;
 RETURN rid;
END $$;

CREATE FUNCTION public.vaartiva_request_ai(sid uuid, rid uuid, enabled boolean) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE a public.meeting_ai_sessions;result jsonb;
BEGIN
 PERFORM id FROM public.meeting_media_sessions WHERE id=sid FOR UPDATE;
 SELECT * INTO a FROM public.meeting_ai_sessions WHERE session_id=sid;
 IF enabled AND a.status='STOPPING' THEN RAISE EXCEPTION 'Media removal is pending' USING ERRCODE='55000';END IF;
 result:=public.vaartiva_request_ai_before_voice(sid,rid,enabled);
 IF NOT enabled AND a.owner_token IS NOT NULL AND a.status IN ('CONNECTED','DISPATCHING','STOPPING') THEN UPDATE public.meeting_ai_sessions SET status='STOPPING' WHERE session_id=sid;END IF;
 RETURN public.vaartiva_ai_view(sid);
END $$;

CREATE FUNCTION public.vaartiva_request_ai_before_voice(sid uuid, rid uuid, enabled boolean) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE s public.meeting_media_sessions; a public.meeting_ai_sessions; p public.knowledge_governance_policies;
BEGIN
 SELECT * INTO s FROM public.meeting_media_sessions WHERE id=sid FOR UPDATE;
 IF s.id IS NULL OR COALESCE(public.vaartiva_meeting_role(s.meeting_id)::text,'') NOT IN ('HOST','CO_HOST') THEN RAISE EXCEPTION 'AI unavailable' USING ERRCODE='42501'; END IF;
 IF rid IS NULL OR enabled IS NULL THEN RAISE EXCEPTION 'Invalid request' USING ERRCODE='22023'; END IF;
 SELECT * INTO a FROM public.meeting_ai_sessions WHERE session_id=sid;
 IF NOT enabled THEN
 UPDATE public.meeting_ai_sessions SET status='STOPPED',lease_until=clock_timestamp(),updated_at=clock_timestamp() WHERE session_id=sid;
 UPDATE public.meeting_ai_interactions SET status='CANCELLED',updated_at=clock_timestamp() WHERE session_id=sid AND status IN ('QUEUED','GENERATING');
 ELSE
 SELECT * INTO p FROM public.knowledge_governance_policies WHERE workspace_id=s.workspace_id;
 IF s.ended_at IS NOT NULL OR NOT COALESCE(p.public_ai_allowed,false) THEN RAISE EXCEPTION 'Approved AI policy required' USING ERRCODE='55000'; END IF;
 IF a.request_id=rid OR a.status='REQUESTED' AND a.updated_at>clock_timestamp()-interval '15 seconds' OR a.status IN ('DISPATCHING','CONNECTED') AND a.lease_until>clock_timestamp() THEN RETURN public.vaartiva_ai_view(sid); END IF;
 UPDATE public.meeting_ai_interactions SET status='FAILED',failure_code='SESSION_REPLACED',updated_at=clock_timestamp() WHERE session_id=sid AND status IN ('QUEUED','GENERATING');
 INSERT INTO public.meeting_ai_sessions(session_id,generation,dispatch_id,request_id,status,policy_version,provider_id)
 VALUES(sid,COALESCE(a.generation,0)+1,gen_random_uuid(),rid,'REQUESTED',p.version,p.public_ai_provider_id)
 ON CONFLICT(session_id) DO UPDATE SET generation=EXCLUDED.generation,dispatch_id=EXCLUDED.dispatch_id,request_id=EXCLUDED.request_id,status='REQUESTED',policy_version=EXCLUDED.policy_version,provider_id=EXCLUDED.provider_id,owner_token=NULL,lease_until=NULL,updated_at=clock_timestamp();
 END IF;
 INSERT INTO public.access_audits(workspace_id,meeting_id,actor_user_id,action,target_type,target_id,request_id,resulting_value)
 VALUES(s.workspace_id,s.meeting_id,public.vaartiva_registered_user_id(),'ai.participation.requested','meeting_media_session',sid,rid,CASE WHEN enabled THEN 'REQUESTED' ELSE 'STOPPED' END);
 RETURN public.vaartiva_ai_view(sid);
END $$;

CREATE FUNCTION public.vaartiva_request_knowledge_deletion(did uuid) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE doc public.knowledge_documents; result uuid;
BEGIN
 SELECT * INTO doc FROM public.knowledge_documents WHERE id=did FOR UPDATE;
 IF NOT FOUND OR NOT public.vaartiva_knowledge_access(doc.scope_id,'manage') THEN RAISE EXCEPTION 'Knowledge unavailable' USING ERRCODE='42501'; END IF;
 IF doc.deleted_at IS NULL THEN
 IF NOT public.vaartiva_delete_knowledge_document(did) THEN RETURN NULL; END IF;
 END IF;
 SELECT id INTO result FROM public.knowledge_deletion_operations WHERE document_id=did;
 RETURN result;
END $$;

CREATE FUNCTION public.vaartiva_request_memory_deletion(mid uuid) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE memory public.agent_memories; actor uuid; result uuid;
BEGIN
 SELECT * INTO memory FROM public.agent_memories WHERE id=mid FOR UPDATE;
 IF NOT FOUND OR NOT public.vaartiva_memory_access(mid,'manage') THEN RAISE EXCEPTION 'Memory unavailable' USING ERRCODE='42501'; END IF;
 SELECT id INTO actor FROM public.workspace_members WHERE workspace_id=memory.workspace_id AND user_id=public.vaartiva_registered_user_id() AND removed_at IS NULL;
 UPDATE public.agent_memories SET deleted_at=COALESCE(deleted_at,clock_timestamp()),revoked_at=COALESCE(revoked_at,clock_timestamp()),updated_at=clock_timestamp() WHERE id=mid;
 INSERT INTO public.knowledge_deletion_operations(workspace_id,memory_id,requested_by_membership_id,reason) VALUES(memory.workspace_id,mid,actor,'USER_REQUEST') ON CONFLICT(memory_id) DO NOTHING;
 SELECT id INTO result FROM public.knowledge_deletion_operations WHERE memory_id=mid;
 INSERT INTO public.access_audits(workspace_id,actor_user_id,action,target_type,target_id,request_id,resulting_value) VALUES(memory.workspace_id,public.vaartiva_registered_user_id(),'memory.deletion.requested','knowledge',mid,gen_random_uuid(),'ACCESS_REMOVED');
 RETURN result;
END $$;

CREATE FUNCTION public.vaartiva_require_occurrence_scope() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  IF public.vaartiva_has_schedule(NEW.meeting_id) <> (NEW.occurrence_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Occurrence scope is required for scheduled meetings' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.vaartiva_reserve_assistant_speech(sid uuid, dispatch uuid, gen integer, owner uuid, rid uuid, deployment uuid, part integer) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE s public.meeting_media_sessions;r public.meeting_ai_interactions;entry jsonb;characters integer;
BEGIN
 IF part IS NULL OR part NOT BETWEEN 0 AND 63
 OR public.vaartiva_ai_work(sid,dispatch,gen,owner,rid,'check',NULL,'[]',NULL) IS NULL
 OR NOT public.vaartiva_ai_voice_gate(sid,rid,gen,dispatch,owner)
 THEN RETURN 'DENIED'; END IF;
 SELECT * INTO s FROM public.meeting_media_sessions WHERE id=sid;
 SELECT * INTO r FROM public.meeting_ai_interactions WHERE id=rid AND session_id=sid;
 IF r.invocation_kind='PROACTIVE' THEN
  IF public.vaartiva_openai_approval(sid,deployment)->'proactive' IS DISTINCT FROM 'true'::jsonb
  THEN RETURN 'DENIED'; END IF;
 ELSIF r.invocation_kind<>'EXPLICIT' OR NOT EXISTS(SELECT 1 FROM public.assistant_provider_reservations e
  WHERE e.request_id=rid AND e.deployment_id=deployment AND e.segment=-1 AND e.status='RESERVED')
 THEN RETURN 'DENIED'; END IF;
 entry:=r.stream_segments->part;
 IF entry->>'audioState' IS DISTINCT FROM 'COMMITTED' THEN RETURN 'DENIED'; END IF;
 characters:=octet_length(substring(r.response FROM (entry->>'start')::integer+1
  FOR (entry->>'end')::integer-(entry->>'start')::integer));
 IF characters IS NULL OR characters NOT BETWEEN 1 AND 4000 THEN RETURN 'DENIED'; END IF;
 RETURN public.vaartiva_reserve_assistant_spend(s,r,deployment,part,characters);
END $$;

CREATE FUNCTION public.vaartiva_reserve_assistant_spend(s public.meeting_media_sessions, r public.meeting_ai_interactions, deployment uuid, part integer, characters integer) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE d public.assistant_provider_deployments;g public.assistant_provider_grants;
 account_key varchar(64);cost integer;deployment_spend bigint;workspace_spend bigint;
 meeting_spend bigint;user_spend bigint;deployment_count bigint;workspace_count bigint; approval jsonb;
BEGIN
 SELECT * INTO d FROM public.assistant_provider_deployments WHERE id=deployment FOR UPDATE;
 approval:=public.vaartiva_openai_approval(s.id,deployment);
 IF d.id IS NULL OR approval IS NULL OR (part>=0 AND approval->>'speechModel' IS NULL)
 OR r.deadline_at<=clock_timestamp() OR d.expires_at<=clock_timestamp() THEN RETURN 'DENIED'; END IF;
 SELECT * INTO g FROM public.assistant_provider_grants
 WHERE deployment_id=d.id AND workspace_id=s.workspace_id AND (meeting_id IS NULL OR meeting_id=s.meeting_id);
 IF EXISTS(SELECT 1 FROM public.assistant_provider_reservations WHERE request_id=r.id AND segment=part)
 THEN RETURN 'ALREADY_RESERVED'; END IF;
 UPDATE public.assistant_provider_reservations SET status='EXPIRED',settled_at=clock_timestamp()
 WHERE deployment_id=d.id AND status='RESERVED' AND expires_at<=clock_timestamp();
 account_key:=encode(sha256(convert_to(d.id::text||':'||r.requester_id::text,'UTF8')),'hex');
 cost:=CASE WHEN part=-1 THEN
  ceil(((d.max_input_bytes+1024)::bigint*d.input_rate+d.max_output_tokens::bigint*d.output_rate)/1000000.0)
  ELSE ceil(characters::bigint*d.speech_rate/1000000.0) END;
 SELECT count(*),count(*) FILTER(WHERE e.workspace_id=s.workspace_id),COALESCE(sum(charged_micro_usd),0),
  COALESCE(sum(charged_micro_usd) FILTER(WHERE e.workspace_id=s.workspace_id),0),
  COALESCE(sum(charged_micro_usd) FILTER(WHERE e.meeting_id=s.meeting_id),0),
  COALESCE(sum(charged_micro_usd) FILTER(WHERE e.workspace_id=s.workspace_id AND e.requester_key=account_key),0)
 INTO deployment_count,workspace_count,deployment_spend,workspace_spend,meeting_spend,user_spend
 FROM public.assistant_provider_reservations e WHERE deployment_id=d.id;
 IF deployment_count>=d.max_requests OR workspace_count>=g.max_requests
 OR deployment_spend+cost>d.budget_micro_usd OR workspace_spend+cost>g.budget_micro_usd
 OR meeting_spend+cost>g.meeting_micro_usd OR user_spend+cost>g.user_micro_usd
 THEN RETURN 'BUDGET_EXHAUSTED'; END IF;
 INSERT INTO public.assistant_provider_reservations
  (request_id,segment,deployment_id,workspace_id,meeting_id,requester_key,
   reserved_micro_usd,charged_micro_usd,speech_characters,status,expires_at)
 VALUES(r.id,part,d.id,s.workspace_id,s.meeting_id,account_key,
  cost,cost,characters,'RESERVED',LEAST(r.deadline_at,d.expires_at));
 RETURN 'RESERVED';
END $$;

CREATE FUNCTION public.vaartiva_reserve_embedding(w uuid, c text, op text, actor uuid, j uuid, items integer, tokens integer) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE cfg public.embedding_configurations; policy public.embedding_workspace_policies; cost bigint; request uuid; global_day bigint; global_month bigint; tenant_day bigint; tenant_month bigint;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('embedding-budget:'||c,0));
 SELECT * INTO cfg FROM public.embedding_configurations WHERE id=c AND enabled FOR SHARE;
 SELECT * INTO policy FROM public.embedding_workspace_policies WHERE workspace_id=w AND configuration_id=c FOR SHARE;
 IF cfg.id IS NULL OR NOT public.vaartiva_embedding_workspace_authorized(c,w,op='QUERY')
 OR (op='DOCUMENT' AND NOT EXISTS(SELECT 1 FROM public.knowledge_embedding_jobs ej WHERE ej.id=j AND ej.configuration_id=c AND public.vaartiva_embedding_eligible(ej.run_id,c)))
 OR policy.workspace_id IS NULL OR items NOT BETWEEN 1 AND 16 OR tokens NOT BETWEEN 1 AND 32000 OR op NOT IN ('DOCUMENT','QUERY') THEN RETURN NULL; END IF;
 IF (SELECT count(*) FROM public.embedding_usage WHERE configuration_id=c AND status='RESERVED' AND created_at>clock_timestamp()-interval '2 minutes')>=2 THEN RETURN NULL; END IF;
 cost:=ceil(tokens::numeric*cfg.micro_usd_per_million_tokens/1000000)::bigint;
 SELECT COALESCE(sum(CASE WHEN created_at>=date_trunc('day',clock_timestamp(),'UTC') THEN COALESCE(estimated_micro_usd,reserved_micro_usd) ELSE 0 END),0),
 COALESCE(sum(COALESCE(estimated_micro_usd,reserved_micro_usd)),0),
 COALESCE(sum(CASE WHEN workspace_id=w AND created_at>=date_trunc('day',clock_timestamp(),'UTC') THEN COALESCE(estimated_micro_usd,reserved_micro_usd) ELSE 0 END),0),
 COALESCE(sum(CASE WHEN workspace_id=w THEN COALESCE(estimated_micro_usd,reserved_micro_usd) ELSE 0 END),0)
 INTO global_day,global_month,tenant_day,tenant_month FROM public.embedding_usage WHERE configuration_id=c AND created_at>=date_trunc('month',clock_timestamp(),'UTC') AND status<>'CANCELLED';
 IF global_day+cost>cfg.daily_micro_usd OR global_month+cost>cfg.monthly_micro_usd OR tenant_day+cost>policy.daily_micro_usd OR tenant_month+cost>policy.monthly_micro_usd THEN RETURN NULL; END IF;
 INSERT INTO public.embedding_usage(workspace_id,configuration_id,job_id,operation,user_id,item_count,reserved_tokens,pricing_version,pricing_effective_at,pricing_reference,micro_usd_per_million_tokens,reserved_micro_usd,policy_version)
 VALUES(w,c,j,op,actor,items,tokens,cfg.pricing_version,cfg.pricing_effective_at,cfg.pricing_reference,cfg.micro_usd_per_million_tokens,cost,cfg.approved_policy_version) RETURNING id INTO request;
 RETURN request;
END $$;

CREATE FUNCTION public.vaartiva_reserve_facilitation_check(sid uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE s public.meeting_media_sessions;
BEGIN
 SELECT * INTO s FROM public.meeting_media_sessions WHERE id=sid;
 IF s.id IS NULL OR s.ended_at IS NOT NULL OR COALESCE(public.vaartiva_meeting_role(s.meeting_id)::text,'') NOT IN ('HOST','CO_HOST') THEN RETURN false;END IF;
 IF EXISTS(SELECT 1 FROM public.guest_identities WHERE meeting_id=s.meeting_id AND status='ADMITTED' AND expires_at>clock_timestamp() AND occurrence_id IS NOT DISTINCT FROM s.occurrence_id) THEN RETURN false;END IF;
 IF EXISTS(SELECT 1 FROM (
  SELECT m.user_id FROM public.meeting_participants p JOIN public.workspace_members m ON m.id=p.workspace_member_id AND m.removed_at IS NULL WHERE p.meeting_id=s.meeting_id
  UNION SELECT ar.user_id FROM public.admission_requests ar WHERE ar.meeting_id=s.meeting_id AND ar.status='ADMITTED' AND ar.expires_at>clock_timestamp() AND ar.occurrence_id IS NOT DISTINCT FROM s.occurrence_id
 ) audience WHERE NOT public.vaartiva_facilitation_granted(sid,audience.user_id,'PROACTIVE_FACILITATION')) THEN RETURN false;END IF;
 IF public.vaartiva_proactive_turn_ms(sid)<=0 THEN RETURN false;END IF;
 UPDATE public.meeting_ai_sessions a SET facilitation_check_at=clock_timestamp()
 WHERE session_id=sid AND proactive_enabled AND speech_enabled AND status='CONNECTED' AND lease_until>clock_timestamp()
 AND (facilitation_check_at IS NULL OR facilitation_check_at<clock_timestamp()-interval '5 seconds')
 AND (last_proactive_at IS NULL OR last_proactive_at<clock_timestamp()-interval '60 seconds')
 AND EXISTS(SELECT 1 FROM public.knowledge_governance_policies k WHERE k.workspace_id=s.workspace_id AND k.proactive_facilitation_allowed AND k.public_ai_voice_allowed AND k.version=a.policy_version)
 AND NOT EXISTS(SELECT 1 FROM public.meeting_ai_interactions WHERE session_id=sid AND status IN ('QUEUED','GENERATING','SPEAKING'));
 RETURN FOUND;
END $$;

CREATE FUNCTION public.vaartiva_reserve_openai_turn(sid uuid, dispatch uuid, gen integer, owner uuid, rid uuid, deployment uuid) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE s public.meeting_media_sessions;a public.meeting_ai_sessions;r public.meeting_ai_interactions;
BEGIN
 IF public.vaartiva_ai_work(sid,dispatch,gen,owner,rid,'check',NULL,'[]',NULL) IS NULL THEN RETURN 'DENIED'; END IF;
 SELECT * INTO a FROM public.meeting_ai_sessions WHERE session_id=sid;
 SELECT * INTO s FROM public.meeting_media_sessions WHERE id=sid;
 SELECT * INTO r FROM public.meeting_ai_interactions WHERE id=rid AND session_id=sid;
 IF r.status<>'GENERATING' OR r.execution_stage<>'LLM' OR a.provider_id<>'openai'
 OR r.invocation_kind<>'EXPLICIT' OR r.agent_instance_id IS NOT NULL
 OR EXISTS (SELECT 1 FROM jsonb_array_elements(r.sources) e WHERE e->>'type' IS DISTINCT FROM 'DOCUMENT_VERSION')
 THEN RETURN 'DENIED'; END IF;
 RETURN public.vaartiva_reserve_assistant_spend(s,r,deployment,-1,NULL);
END $$;

CREATE FUNCTION public.vaartiva_reserve_query_embedding(w uuid, c text, tokens integer) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF public.vaartiva_query_embedding_policy(w,c) IS NULL OR tokens NOT BETWEEN 1 AND 8000 THEN RETURN NULL; END IF;
 RETURN public.vaartiva_reserve_embedding(w,c,'QUERY',public.vaartiva_registered_user_id(),NULL,1,tokens);
END $$;

CREATE FUNCTION public.vaartiva_reserve_transcription(stream uuid, gate jsonb) RETURNS void
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE d public.transcription_deployments; w uuid:=(gate->>'workspaceId')::uuid; s uuid:=(gate->>'sessionId')::uuid;
 today date:=(clock_timestamp() AT TIME ZONE 'UTC')::date; price integer;
 global_cost bigint; local_cost bigint; total integer; workspace_total integer; meeting_total integer; meetings integer;
BEGIN
 IF EXISTS(SELECT 1 FROM public.transcription_reservations r WHERE r.stream_id=stream)
 OR NOT EXISTS(SELECT 1 FROM public.knowledge_governance_policies p WHERE p.workspace_id=w AND p.approval_scope ? 'managedDeepgram')
 THEN RETURN; END IF;
 PERFORM pg_advisory_xact_lock(hashtext('vaartiva.transcription.reserve'));
 SELECT * INTO d FROM public.vaartiva_transcription_deployment(w);
 IF d.id IS NULL THEN RAISE EXCEPTION 'Transcription approval inactive' USING ERRCODE='55000'; END IF;
 price:=ceil(d.reservation_seconds::numeric*d.rate_micro_usd/60)::integer;
 SELECT COALESCE(sum(r.cost_micro_usd),0),COALESCE(sum(r.cost_micro_usd) FILTER(WHERE r.workspace_id=w),0)
 INTO global_cost,local_cost FROM public.transcription_reservations r WHERE r.reserved_on=today;
 IF global_cost+price>d.daily_micro_usd OR local_cost+price>d.workspace_daily_micro_usd
 OR COALESCE((SELECT sum(r.audio_ms) FROM public.transcription_reservations r
      WHERE r.session_id=s AND r.deployment_id=d.id),0)+d.reservation_seconds*1000>d.max_meeting_audio_seconds*1000
 OR (d.mode='synthetic' AND COALESCE((SELECT sum(r.audio_ms) FROM public.transcription_reservations r
      WHERE r.deployment_id=d.id),0)+d.reservation_seconds*1000>d.synthetic_audio_seconds*1000)
 THEN RAISE EXCEPTION 'Transcription usage budget exhausted' USING ERRCODE='VTD01'; END IF;
 SELECT count(*),count(*) FILTER(WHERE r.workspace_id=w),count(*) FILTER(WHERE r.session_id=s),count(DISTINCT r.session_id)
 INTO total,workspace_total,meeting_total,meetings
 FROM public.transcription_reservations r JOIN public.meeting_transcription_streams st ON st.id=r.stream_id
 JOIN public.meeting_media_sessions sess ON sess.id=r.session_id
 WHERE r.deployment_id=d.id AND st.stopped_at IS NULL AND st.lease_until>clock_timestamp() AND sess.ended_at IS NULL;
 IF total>=d.max_streams OR workspace_total>=d.max_workspace_streams OR meeting_total>=d.max_meeting_streams
 OR (meeting_total=0 AND meetings>=d.max_meetings)
 THEN RAISE EXCEPTION 'Transcription capacity reached' USING ERRCODE='54000'; END IF;
 INSERT INTO public.transcription_reservations VALUES(stream,d.id,w,s,today,d.reservation_seconds*1000,price);
END $$;

CREATE FUNCTION public.vaartiva_reserved_transcription(stream uuid, gate jsonb) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE reservation public.transcription_reservations; deadline timestamptz;
BEGIN
 SELECT * INTO reservation FROM public.transcription_reservations r WHERE r.stream_id=stream;
 IF NOT FOUND THEN RETURN gate; END IF;
 UPDATE public.meeting_transcription_streams st SET lease_until=LEAST(st.lease_until,
  st.started_at+make_interval(secs=>reservation.audio_ms/1000),
  ((reservation.reserved_on+1)::timestamp AT TIME ZONE 'UTC'),
  (SELECT expires_at FROM public.transcription_deployments WHERE id=reservation.deployment_id))
 WHERE st.id=stream RETURNING lease_until INTO deadline;
 IF deadline<=clock_timestamp() THEN RAISE EXCEPTION 'Transcription reservation expired' USING ERRCODE='55000'; END IF;
 RETURN gate||jsonb_build_object('leaseUntil',deadline,'audioBudgetMs',reservation.audio_ms,
  'validForMs',GREATEST(0,LEAST(1000,floor(extract(epoch FROM deadline-clock_timestamp())*1000)))::integer);
END $$;

CREATE FUNCTION public.vaartiva_retention_execute(p_category text, p_version text, p_limit integer) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE v_days integer; v_cutoff timestamptz; v_count integer;
BEGIN
  IF p_limit NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'invalid retention batch' USING ERRCODE = '22023'; END IF;
  SELECT retention_days INTO v_days FROM retention_policies
    WHERE category = p_category AND policy_version = p_version AND status = 'APPROVED';
  IF v_days IS NULL THEN RAISE EXCEPTION 'approved retention policy required' USING ERRCODE = '42501'; END IF;
  v_cutoff := CURRENT_TIMESTAMP - make_interval(days => v_days);
  IF p_category = 'AUTH_SESSION' THEN
    DELETE FROM auth_sessions WHERE id IN (SELECT s.id FROM auth_sessions s
      WHERE s.expires_at <= v_cutoff AND NOT EXISTS (SELECT 1 FROM retention_holds h
        WHERE h.category = p_category AND h.resource_id = s.id AND h.released_at IS NULL)
        AND NOT EXISTS (SELECT 1 FROM privacy_challenges c WHERE c.session_id = s.id)
      ORDER BY s.expires_at,s.id FOR UPDATE SKIP LOCKED LIMIT p_limit);
    GET DIAGNOSTICS v_count = ROW_COUNT;
  ELSIF p_category = 'AUTH_VERIFICATION' THEN
    DELETE FROM auth_verifications WHERE id IN (SELECT v.id FROM auth_verifications v
      WHERE v.expires_at <= v_cutoff AND NOT EXISTS (SELECT 1 FROM retention_holds h
        WHERE h.category = p_category AND h.resource_id = v.id AND h.released_at IS NULL)
      ORDER BY v.expires_at,v.id FOR UPDATE SKIP LOCKED LIMIT p_limit);
    GET DIAGNOSTICS v_count = ROW_COUNT;
  ELSIF p_category = 'PRIVACY_CHALLENGE' THEN
    DELETE FROM privacy_challenges WHERE id IN (SELECT c.id FROM privacy_challenges c
      WHERE c.expires_at <= v_cutoff AND NOT EXISTS (SELECT 1 FROM retention_holds h
        WHERE h.category = p_category AND h.resource_id = c.id AND h.released_at IS NULL)
      ORDER BY c.expires_at,c.id FOR UPDATE SKIP LOCKED LIMIT p_limit);
    GET DIAGNOSTICS v_count = ROW_COUNT;
  ELSIF p_category = 'SECURITY_EVENT' THEN
    PERFORM set_config('vaartiva.retention_purge','approved',true);
    DELETE FROM security_events WHERE id IN (SELECT e.id FROM security_events e
      WHERE e.occurred_at <= v_cutoff AND NOT EXISTS (SELECT 1 FROM retention_holds h
        WHERE h.category = p_category AND h.resource_id = e.id AND h.released_at IS NULL)
      ORDER BY e.occurred_at,e.id FOR UPDATE SKIP LOCKED LIMIT p_limit);
    GET DIAGNOSTICS v_count = ROW_COUNT;
    PERFORM set_config('vaartiva.retention_purge','',true);
  ELSIF p_category = 'DOCUMENT_VERSION' THEN
    DELETE FROM document_versions WHERE id IN (SELECT v.id FROM document_versions v WHERE v.created_at <= v_cutoff
      AND NOT EXISTS (SELECT 1 FROM retention_holds h WHERE h.category=p_category AND h.resource_id=v.id AND h.released_at IS NULL)
      AND v.number < (SELECT max(latest.number) FROM document_versions latest WHERE latest.document_id=v.document_id)
      AND NOT (v.reason='PRE_RESTORE' AND EXISTS (SELECT 1 FROM collaborative_documents d WHERE d.id=v.document_id AND d.generation=v.generation+1))
      ORDER BY v.created_at,v.id FOR UPDATE SKIP LOCKED LIMIT p_limit);
    GET DIAGNOSTICS v_count = ROW_COUNT;
  ELSE
    RAISE EXCEPTION 'unsupported retention category' USING ERRCODE = '22023';
  END IF;
  INSERT INTO retention_runs(category,policy_version,deleted_count)
    VALUES (p_category,p_version,v_count);
  INSERT INTO security_events(event_type,actor_type,outcome,request_id)
    VALUES ('privacy.retention.completed','SYSTEM','SUCCESS',gen_random_uuid());
  RETURN v_count;
END;
$$;

CREATE FUNCTION public.vaartiva_retention_preview(p_category text, p_version text) RETURNS bigint
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE v_days integer; v_count bigint; v_cutoff timestamptz;
BEGIN
  SELECT retention_days INTO v_days FROM retention_policies
    WHERE category = p_category AND policy_version = p_version;
  IF v_days IS NULL THEN RAISE EXCEPTION 'retention policy unavailable' USING ERRCODE = '22023'; END IF;
  v_cutoff := CURRENT_TIMESTAMP - make_interval(days => v_days);
  IF p_category = 'AUTH_SESSION' THEN
    SELECT count(*) INTO v_count FROM auth_sessions s WHERE s.expires_at <= v_cutoff
      AND NOT EXISTS (SELECT 1 FROM retention_holds h WHERE h.category = p_category
        AND h.resource_id = s.id AND h.released_at IS NULL)
      AND NOT EXISTS (SELECT 1 FROM privacy_challenges c WHERE c.session_id = s.id);
  ELSIF p_category = 'AUTH_VERIFICATION' THEN
    SELECT count(*) INTO v_count FROM auth_verifications v WHERE v.expires_at <= v_cutoff
      AND NOT EXISTS (SELECT 1 FROM retention_holds h WHERE h.category = p_category
        AND h.resource_id = v.id AND h.released_at IS NULL);
  ELSIF p_category = 'PRIVACY_CHALLENGE' THEN
    SELECT count(*) INTO v_count FROM privacy_challenges c WHERE c.expires_at <= v_cutoff
      AND NOT EXISTS (SELECT 1 FROM retention_holds h WHERE h.category = p_category
        AND h.resource_id = c.id AND h.released_at IS NULL);
  ELSIF p_category = 'SECURITY_EVENT' THEN
    SELECT count(*) INTO v_count FROM security_events e WHERE e.occurred_at <= v_cutoff
      AND NOT EXISTS (SELECT 1 FROM retention_holds h WHERE h.category = p_category
        AND h.resource_id = e.id AND h.released_at IS NULL);
  ELSIF p_category = 'DOCUMENT_VERSION' THEN
    SELECT count(*) INTO v_count FROM document_versions v WHERE v.created_at <= v_cutoff
      AND NOT EXISTS (SELECT 1 FROM retention_holds h WHERE h.category=p_category AND h.resource_id=v.id AND h.released_at IS NULL)
      AND v.number < (SELECT max(latest.number) FROM document_versions latest WHERE latest.document_id=v.document_id)
      AND NOT (v.reason='PRE_RESTORE' AND EXISTS (SELECT 1 FROM collaborative_documents d WHERE d.id=v.document_id AND d.generation=v.generation+1));
  END IF;
  RETURN v_count;
END;
$$;

CREATE FUNCTION public.vaartiva_retry_failed_media_cleanup(p_session uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  UPDATE public.meeting_media_cleanup SET status='PENDING',attempt_count=0,
    next_attempt_at=CURRENT_TIMESTAMP,failure_code=NULL
    WHERE session_id=p_session AND status='FAILED';
  RETURN FOUND;
END;
$$;

CREATE FUNCTION public.vaartiva_retry_knowledge(v uuid, c jsonb, h text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM public.knowledge_publications p JOIN public.knowledge_document_versions ver ON ver.document_id=p.derivative_document_id WHERE ver.id=v) THEN
 RAISE EXCEPTION 'Publication processing requires a new reviewed revision' USING ERRCODE='42501'; END IF;
 RETURN public.vaartiva_retry_source_knowledge(v,c,h);
END $$;

CREATE FUNCTION public.vaartiva_retry_knowledge_deletion(op uuid, w uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE did uuid;
BEGIN
 IF NOT public.vaartiva_deletion_access(op) OR NOT EXISTS(SELECT 1 FROM public.knowledge_deletion_operations WHERE id=op AND workspace_id=w AND completed_at IS NULL) THEN RAISE EXCEPTION 'Deletion unavailable' USING ERRCODE='42501'; END IF;
 SELECT document_id INTO did FROM public.knowledge_deletion_operations WHERE id=op;
 WITH RECURSIVE dependencies(id) AS (SELECT did UNION SELECT p.derivative_document_id FROM public.knowledge_publications p JOIN dependencies d ON p.source_document_id=d.id WHERE p.derivative_document_id IS NOT NULL)
 UPDATE public.knowledge_document_versions SET cleanup_attempts=0,cleanup_after=clock_timestamp() WHERE document_id IN(SELECT id FROM dependencies) AND cleaned_at IS NULL AND cleanup_attempts>=8 AND (cleanup_until IS NULL OR cleanup_until<=clock_timestamp());
 RETURN true;
END $$;

CREATE FUNCTION public.vaartiva_retry_source_knowledge(v uuid, c jsonb, h text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE row public.knowledge_document_versions; r uuid;
BEGIN
 SELECT * INTO row FROM public.knowledge_document_versions WHERE id=v;
 IF NOT FOUND OR NOT public.vaartiva_knowledge_document_access(row.document_id,'manage') THEN RAISE EXCEPTION 'Knowledge unavailable' USING ERRCODE='42501'; END IF;
 PERFORM id FROM public.knowledge_documents WHERE id=row.document_id FOR UPDATE;
 SELECT * INTO row FROM public.knowledge_document_versions WHERE id=v FOR UPDATE;
 IF row.status NOT IN ('FAILED','READY') OR row.cleaned_at IS NOT NULL THEN RAISE EXCEPTION 'Retry unavailable' USING ERRCODE='55000'; END IF;
 IF EXISTS(SELECT 1 FROM public.knowledge_ingestion_runs WHERE version_id=v AND status IN ('QUEUED','PROCESSING')) THEN RAISE EXCEPTION 'Processing active' USING ERRCODE='55000'; END IF;
 INSERT INTO public.knowledge_ingestion_runs(version_id,config,config_hash) VALUES(v,c,h)
 ON CONFLICT(version_id,config_hash) DO UPDATE SET status='QUEUED',attempts=0,failure_code=NULL,next_attempt_at=clock_timestamp()
 WHERE knowledge_ingestion_runs.status='FAILED' RETURNING id INTO r;
 IF r IS NULL THEN SELECT id INTO r FROM public.knowledge_ingestion_runs WHERE version_id=v AND config_hash=h AND status='READY'; END IF;
 IF r IS NULL THEN RAISE EXCEPTION 'Retry unavailable' USING ERRCODE='55000'; END IF;
 RETURN r;
END $$;

CREATE FUNCTION public.vaartiva_save_memory(mid uuid, sid uuid, expected integer, body text, cat text, purpose text, pversion text, expiry timestamp with time zone, sources jsonb, digest text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE scope public.knowledge_scopes; member public.workspace_members; policy public.knowledge_governance_policies; prior public.agent_memories; src jsonb; source_doc public.knowledge_documents; source_version public.knowledge_document_versions; source_run public.knowledge_ingestion_runs; block_text text;
BEGIN
 IF mid IS NULL OR sid IS NULL OR expected IS NULL OR expected<0 OR body IS NULL OR cat IS NULL OR purpose IS NULL OR pversion IS NULL OR expiry IS NULL OR sources IS NULL OR digest IS NULL THEN RAISE EXCEPTION 'Invalid memory command' USING ERRCODE='22023'; END IF;
 SELECT * INTO scope FROM public.knowledge_scopes WHERE id=sid;
 SELECT * INTO policy FROM public.knowledge_governance_policies WHERE workspace_id=scope.workspace_id FOR SHARE;
 SELECT m.* INTO member FROM public.workspace_members m JOIN public.workspaces w ON w.id=m.workspace_id AND w.closed_at IS NULL WHERE m.workspace_id=scope.workspace_id AND m.user_id=public.vaartiva_registered_user_id() AND m.removed_at IS NULL;
 IF member.id IS NULL OR scope.visibility NOT IN ('PRIVATE','ORGANIZATION') OR (scope.visibility='PRIVATE' AND scope.owner_membership_id<>member.id) OR (scope.visibility='ORGANIZATION' AND (member.role NOT IN ('OWNER','ADMIN') OR NOT public.vaartiva_knowledge_access(sid,'manage'))) THEN RAISE EXCEPTION 'Memory unavailable' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('memory-policy:'||member.id::text,0));
 IF policy.workspace_id IS NULL OR policy.version<>pversion OR policy.memory_max_age_seconds IS NULL OR expiry<=clock_timestamp() OR expiry>clock_timestamp()+make_interval(secs=>policy.memory_max_age_seconds) OR
 (scope.visibility='PRIVATE' AND (NOT policy.personal_memory_allowed OR purpose<>'PERSONAL_ASSISTANCE' OR NOT EXISTS(SELECT 1 FROM public.agent_memory_preferences p WHERE p.membership_id=member.id AND p.enabled AND p.policy_version=pversion))) OR
 (scope.visibility='ORGANIZATION' AND (NOT policy.organization_memory_allowed OR purpose<>'ORGANIZATION_ASSISTANCE' OR cat<>'APPROVED_CONTEXT')) THEN RAISE EXCEPTION 'Memory policy restricted' USING ERRCODE='55000'; END IF;
 IF length(btrim(body)) NOT BETWEEN 1 AND 2000 OR cat NOT IN ('PREFERENCE','APPROVED_CONTEXT') OR jsonb_typeof(sources)<>'array' OR jsonb_array_length(sources)>10 THEN RAISE EXCEPTION 'Invalid memory' USING ERRCODE='22023'; END IF;
 -- Serialize per-source deletions and validate exact provenance before committing.
 FOR src IN SELECT value FROM jsonb_array_elements(sources) ORDER BY value->>'documentId' LOOP
  SELECT * INTO source_doc FROM public.knowledge_documents WHERE id=(src->>'documentId')::uuid FOR SHARE;
  SELECT * INTO source_version FROM public.knowledge_document_versions WHERE id=(src->>'versionId')::uuid AND document_id=source_doc.id;
  SELECT * INTO source_run FROM public.knowledge_ingestion_runs WHERE id=(src->>'runId')::uuid AND version_id=source_version.id;
  block_text:=source_run.blocks->((src->>'block')::integer)->>'text';
  IF source_doc.id IS NULL OR source_doc.scope_id<>sid OR source_doc.deleted_at IS NOT NULL OR NOT public.vaartiva_knowledge_document_access(source_doc.id,'read') OR source_version.status IS DISTINCT FROM 'READY' OR source_version.scan_status IS DISTINCT FROM 'CLEAN' OR source_version.cleaned_at IS NOT NULL OR source_run.status IS DISTINCT FROM 'READY' OR block_text IS NULL OR (src->>'start')::integer<0 OR (src->>'end')::integer>length(block_text) OR (src->>'end')::integer<=(src->>'start')::integer THEN RAISE EXCEPTION 'Memory source unavailable' USING ERRCODE='42501'; END IF;
 END LOOP;
 PERFORM pg_advisory_xact_lock(hashtextextended('memory-capacity:'||sid::text,0));
 SELECT * INTO prior FROM public.agent_memories WHERE id=mid FOR UPDATE;
 IF FOUND THEN
  IF prior.scope_id<>sid OR NOT public.vaartiva_memory_access(mid,'manage') OR prior.deleted_at IS NOT NULL OR prior.revoked_at IS NOT NULL OR prior.cleaned_at IS NOT NULL THEN RAISE EXCEPTION 'Memory unavailable' USING ERRCODE='42501'; END IF;
  IF expected=0 AND prior.request_digest=digest THEN RETURN prior.id; END IF;
  IF prior.revision<>expected THEN RAISE EXCEPTION 'Memory changed' USING ERRCODE='40001'; END IF;
  UPDATE public.agent_memories SET content=body,category=cat,purpose=vaartiva_save_memory.purpose,policy_version=pversion,expires_at=expiry,request_digest=digest,revision=revision+1,updated_at=clock_timestamp(),origin=CASE WHEN jsonb_array_length(sources)=0 THEN 'USER_SUPPLIED' ELSE 'SOURCE_APPROVED' END WHERE id=mid;
  DELETE FROM public.agent_memory_sources WHERE memory_id=mid;
 ELSE
  IF expected<>0 OR (SELECT count(*) FROM public.agent_memories WHERE scope_id=sid AND deleted_at IS NULL AND revoked_at IS NULL AND expires_at>clock_timestamp())>=1000 THEN RAISE EXCEPTION 'Memory capacity or revision conflict' USING ERRCODE='55000'; END IF;
  INSERT INTO public.agent_memories(id,workspace_id,scope_id,owner_membership_id,category,purpose,content,origin,policy_version,request_digest,expires_at) VALUES(mid,scope.workspace_id,sid,member.id,cat,purpose,body,CASE WHEN jsonb_array_length(sources)=0 THEN 'USER_SUPPLIED' ELSE 'SOURCE_APPROVED' END,pversion,digest,expiry);
 END IF;
 FOR src IN SELECT value FROM jsonb_array_elements(sources) LOOP
  INSERT INTO public.agent_memory_sources(memory_id,document_id,version_id,run_id,block,start_offset,end_offset) VALUES(mid,(src->>'documentId')::uuid,(src->>'versionId')::uuid,(src->>'runId')::uuid,(src->>'block')::integer,(src->>'start')::integer,(src->>'end')::integer) ON CONFLICT DO NOTHING;
 END LOOP;
 INSERT INTO public.access_audits(workspace_id,actor_user_id,action,target_type,target_id,request_id,resulting_value) VALUES(scope.workspace_id,public.vaartiva_registered_user_id(),CASE WHEN expected=0 THEN 'memory.created' ELSE 'memory.updated' END,'knowledge',mid,gen_random_uuid(),'APPROVED');
 RETURN mid;
END $$;

CREATE FUNCTION public.vaartiva_save_workspace_ai(w uuid, expected integer, changes jsonb, confirmed boolean, local_ready boolean) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE p public.knowledge_governance_policies; member uuid; save boolean; next_revision integer; ordinary jsonb;
BEGIN
 member:=public.vaartiva_workspace_ai_member(w,true);
 IF changes IS NULL OR jsonb_typeof(changes)<>'object' OR changes='{}'::jsonb OR confirmed IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'Confirmed settings required' USING ERRCODE='22023'; END IF;
 ordinary:=changes-'savedTranscriptionAllowed';
 IF ordinary<>'{}'::jsonb THEN
  next_revision:=public.vaartiva_pre_managed_save_workspace_ai(w,expected,ordinary,confirmed,local_ready);
 ELSE
  PERFORM id FROM public.workspaces WHERE id=w FOR UPDATE;
  member:=public.vaartiva_workspace_ai_member(w,true);
  next_revision:=expected;
 END IF;
 SELECT * INTO p FROM public.knowledge_governance_policies WHERE workspace_id=w FOR UPDATE;
 IF next_revision IS DISTINCT FROM COALESCE(p.revision,0)
 THEN RAISE EXCEPTION 'AI settings changed' USING ERRCODE='40001'; END IF;
 IF changes->'liveTranscriptionAllowed'='true'::jsonb AND p.approval_scope ? 'managedDeepgram'
  AND (public.vaartiva_transcription_deployment(w)).id IS NULL
 THEN RAISE EXCEPTION 'Active deployment approval required' USING ERRCODE='55000'; END IF;
 IF NOT changes ? 'savedTranscriptionAllowed' THEN RETURN next_revision; END IF;
 IF jsonb_typeof(changes->'savedTranscriptionAllowed') IS DISTINCT FROM 'boolean'
 THEN RAISE EXCEPTION 'Boolean required' USING ERRCODE='22023'; END IF;
 save:=(changes->>'savedTranscriptionAllowed')::boolean;
 IF save AND (NOT p.live_transcription_allowed OR (public.vaartiva_transcription_deployment(w)).id IS NULL
  OR p.approval_scope->'managedDeepgram'->'allowSavedTranscripts' IS DISTINCT FROM 'true'::jsonb)
 THEN RAISE EXCEPTION 'Saved transcript approval and live transcription required' USING ERRCODE='55000'; END IF;
 IF save IS NOT DISTINCT FROM COALESCE(p.saved_transcription_allowed,false) THEN RETURN next_revision; END IF;
 UPDATE public.knowledge_governance_policies SET saved_transcription_allowed=save,
  version='APPROVED-ws-'||gen_random_uuid()::text WHERE workspace_id=w RETURNING revision INTO next_revision;
 INSERT INTO public.access_audits(workspace_id,actor_user_id,actor_membership_id,action,target_type,target_id,
  previous_value,resulting_value,request_id)
 VALUES(w,public.vaartiva_registered_user_id(),member,'workspace.ai.updated','knowledge_governance_policy',w,
  jsonb_build_object('revision',p.revision,'version',p.version,
   'preferences',jsonb_build_object('savedTranscriptionAllowed',p.saved_transcription_allowed))::text,
  (SELECT jsonb_build_object('revision',next_revision,'version',version,
   'preferences',jsonb_build_object('savedTranscriptionAllowed',save))::text
   FROM public.knowledge_governance_policies WHERE workspace_id=w),
  COALESCE(public.vaartiva_uuid_setting('vaartiva.request_id'),gen_random_uuid()));
 RETURN next_revision;
END $$;

CREATE FUNCTION public.vaartiva_schedule_version_bump() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.version := OLD.version + 1;
  NEW.updated_at := CURRENT_TIMESTAMP;
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.vaartiva_scope_manager(s uuid, m uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT EXISTS(SELECT 1 FROM public.knowledge_scopes k JOIN public.workspace_members member ON member.id=m AND member.workspace_id=k.workspace_id AND member.removed_at IS NULL
 JOIN public.workspaces w ON w.id=k.workspace_id AND w.closed_at IS NULL JOIN public.users u ON u.id=member.user_id AND u.lifecycle_state='ACTIVE'
 WHERE k.id=s AND CASE k.visibility WHEN 'PRIVATE' THEN k.owner_membership_id=m WHEN 'ORGANIZATION' THEN member.role IN ('OWNER','ADMIN')
 WHEN 'MEETING' THEN EXISTS(SELECT 1 FROM public.meeting_participants p WHERE p.meeting_id=k.meeting_id AND p.workspace_member_id=m AND p.role IN ('HOST','CO_HOST')) ELSE false END)
$$;

CREATE FUNCTION public.vaartiva_send_meeting_chat(p_meeting uuid, p_request uuid, p_body text) RETURNS TABLE(id uuid, author_identity text, body character varying, sequence bigint, created_at timestamp with time zone)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE actor record; v_session public.meeting_media_sessions%ROWTYPE; v_existing public.meeting_chat_messages%ROWTYPE;
BEGIN
  IF length(btrim(p_body)) NOT BETWEEN 1 AND 2000 THEN
    RAISE EXCEPTION 'Invalid message' USING ERRCODE='22023';
  END IF;
  SELECT * INTO actor FROM public.vaartiva_media_credential_state(p_meeting);
  IF NOT FOUND THEN RAISE EXCEPTION 'Meeting unavailable' USING ERRCODE='42501'; END IF;
  SELECT * INTO v_session FROM public.meeting_media_sessions s
    WHERE s.id=actor.session_id AND s.ended_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Meeting unavailable' USING ERRCODE='42501'; END IF;
  SELECT * INTO v_existing FROM public.meeting_chat_messages c
    WHERE c.session_id=v_session.id AND c.author_identity=actor.identity AND c.request_id=p_request;
  IF FOUND THEN
    IF v_existing.body<>p_body THEN RAISE EXCEPTION 'Request conflict' USING ERRCODE='23505'; END IF;
    RETURN QUERY SELECT v_existing.id,v_existing.author_identity,v_existing.body,v_existing.sequence,v_existing.created_at;
    RETURN;
  END IF;
  UPDATE public.meeting_media_sessions SET engagement_revision=engagement_revision+1
    WHERE meeting_media_sessions.id=v_session.id RETURNING engagement_revision INTO v_session.engagement_revision;
  RETURN QUERY INSERT INTO public.meeting_chat_messages(session_id,workspace_id,meeting_id,author_identity,request_id,sequence,body)
    VALUES(v_session.id,v_session.workspace_id,p_meeting,actor.identity,p_request,v_session.engagement_revision,p_body)
    RETURNING meeting_chat_messages.id,meeting_chat_messages.author_identity,
      meeting_chat_messages.body,meeting_chat_messages.sequence,meeting_chat_messages.created_at;
END;
$$;

CREATE FUNCTION public.vaartiva_session_overview(p_meeting uuid, p_session uuid, p_occurrence uuid) RETURNS TABLE(session_id uuid, occurrence_id uuid, started_at timestamp with time zone, ended_at timestamp with time zone, connection_count integer, roster_workspace uuid)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT ms.id, ms.occurrence_id, ms.started_at, ms.ended_at,
    CASE WHEN public.vaartiva_can_manage_meeting(p_meeting) THEN
      (SELECT count(*)::integer FROM public.meeting_connections c WHERE c.session_id=ms.id)
    END,
    CASE WHEN public.vaartiva_meeting_role(p_meeting) IN ('HOST','CO_HOST','PARTICIPANT')
      THEN ms.workspace_id END
  FROM public.meeting_media_sessions ms
  WHERE ms.meeting_id=p_meeting
    AND (p_session IS NULL OR ms.id=p_session)
    AND (p_occurrence IS NULL OR ms.occurrence_id=p_occurrence)
    AND (public.vaartiva_can_read_meeting(p_meeting) OR EXISTS (
      SELECT 1 FROM public.vaartiva_media_credential_state(p_meeting) a WHERE a.session_id=ms.id))
  ORDER BY ms.started_at DESC, ms.id DESC LIMIT 1
$$;

CREATE FUNCTION public.vaartiva_set_embedding_approval(v uuid, c text, policy text, approve boolean) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE s public.knowledge_scopes; member uuid; revised boolean;
BEGIN
 SELECT scope.* INTO s FROM public.knowledge_document_versions ver JOIN public.knowledge_documents d ON d.id=ver.document_id JOIN public.knowledge_scopes scope ON scope.id=d.scope_id
 WHERE ver.id=v AND d.deleted_at IS NULL AND public.vaartiva_knowledge_access(scope.id,'manage');
 SELECT m.id INTO member FROM public.workspace_members m WHERE m.workspace_id=s.workspace_id AND m.user_id=public.vaartiva_registered_user_id() AND m.removed_at IS NULL;
 IF member IS NULL OR s.visibility='MEETING' THEN RAISE EXCEPTION 'Processing unavailable' USING ERRCODE='42501'; END IF;
 PERFORM id FROM public.knowledge_document_versions WHERE id=v FOR UPDATE;
 IF approve THEN
 IF NOT EXISTS(SELECT 1 FROM public.embedding_configurations cfg JOIN public.embedding_workspace_policies p ON p.configuration_id=cfg.id AND p.workspace_id=s.workspace_id WHERE cfg.id=c AND cfg.enabled AND cfg.approved_policy_version=policy AND public.vaartiva_embedding_workspace_authorized(c,s.workspace_id,false)) THEN RAISE EXCEPTION 'Processing unavailable' USING ERRCODE='55000'; END IF;
 SELECT EXISTS(SELECT 1 FROM public.embedding_processing_approvals a WHERE a.version_id=v AND a.configuration_id=c AND a.policy_version<>policy) INTO revised;
 IF revised THEN
  DELETE FROM public.knowledge_embeddings e USING public.knowledge_ingestion_runs run
  WHERE e.run_id=run.id AND run.version_id=v AND e.configuration_id=c;
 END IF;
 INSERT INTO public.embedding_processing_approvals(version_id,configuration_id,approved_by_membership_id,policy_version) VALUES(v,c,member,policy)
 ON CONFLICT(version_id,configuration_id) DO UPDATE SET revoked_at=NULL,policy_version=EXCLUDED.policy_version,approved_by_membership_id=member,created_at=clock_timestamp();
 INSERT INTO public.knowledge_embedding_jobs(run_id,configuration_id) SELECT x.id,c FROM public.knowledge_ingestion_runs x WHERE x.version_id=v AND x.status='READY'
 ON CONFLICT(run_id,configuration_id) DO UPDATE SET status='QUEUED',next_index=CASE WHEN revised OR knowledge_embedding_jobs.status='CANCELLED' THEN 0 ELSE knowledge_embedding_jobs.next_index END,attempts=0,lease_token=NULL,lease_until=NULL,next_attempt_at=clock_timestamp() WHERE revised OR knowledge_embedding_jobs.status IN ('BLOCKED','BUDGET_EXHAUSTED','FAILED','CANCELLED');
 ELSE
 UPDATE public.embedding_processing_approvals SET revoked_at=clock_timestamp() WHERE version_id=v AND configuration_id=c;
 UPDATE public.knowledge_embedding_jobs SET status='CANCELLED',lease_token=NULL,lease_until=NULL WHERE configuration_id=c AND run_id IN(SELECT id FROM public.knowledge_ingestion_runs WHERE version_id=v);
 DELETE FROM public.knowledge_embeddings WHERE configuration_id=c AND run_id IN(SELECT id FROM public.knowledge_ingestion_runs WHERE version_id=v);
 END IF;
 INSERT INTO public.access_audits(workspace_id,actor_user_id,actor_membership_id,action,target_type,target_id,request_id,resulting_value)
 VALUES(s.workspace_id,public.vaartiva_registered_user_id(),member,'knowledge.processing.approval_changed','knowledge_version',v,COALESCE(NULLIF(current_setting('vaartiva.request_id',true),'')::uuid,gen_random_uuid()),CASE WHEN approve THEN policy ELSE 'WITHDRAWN' END);
 RETURN true;
END $$;

CREATE FUNCTION public.vaartiva_set_facilitation(sid uuid, rev integer, proactive boolean, keyword boolean) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE s public.meeting_media_sessions;a public.meeting_ai_sessions;k public.knowledge_governance_policies;
BEGIN
 SELECT * INTO s FROM public.meeting_media_sessions WHERE id=sid FOR UPDATE;
 IF s.id IS NULL OR s.ended_at IS NOT NULL OR COALESCE(public.vaartiva_meeting_role(s.meeting_id)::text,'') NOT IN ('HOST','CO_HOST') THEN RAISE EXCEPTION 'Unavailable' USING ERRCODE='42501';END IF;
 SELECT * INTO a FROM public.meeting_ai_sessions WHERE session_id=sid FOR UPDATE;
 SELECT * INTO k FROM public.knowledge_governance_policies WHERE workspace_id=s.workspace_id;
 IF a.session_id IS NULL OR a.facilitation_revision IS DISTINCT FROM rev OR proactive IS NULL OR keyword IS NULL OR (proactive AND NOT k.proactive_facilitation_allowed) OR (keyword AND NOT k.keyword_activation_allowed) THEN RAISE EXCEPTION 'Policy or revision changed' USING ERRCODE='55000';END IF;
 UPDATE public.meeting_ai_sessions SET proactive_enabled=proactive,keyword_enabled=keyword,facilitation_revision=facilitation_revision+1 WHERE session_id=sid;
 UPDATE public.meeting_ai_interactions SET status='CANCELLED',audio_state=CASE WHEN voice_requested THEN 'CANCELLED' ELSE 'NONE' END,response=NULL WHERE session_id=sid AND status IN ('QUEUED','GENERATING','SPEAKING') AND ((invocation_kind='PROACTIVE' AND NOT proactive) OR (invocation_kind='KEYWORD' AND NOT keyword));
 RETURN public.vaartiva_facilitation_status(sid);
END $$;

CREATE FUNCTION public.vaartiva_set_knowledge_indexing(s uuid, expected integer, enabled boolean) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE session public.meeting_media_sessions; current_revision integer;
BEGIN
 IF s IS NULL OR expected IS NULL OR expected<0 OR enabled IS NULL THEN RAISE EXCEPTION 'Invalid indexing command' USING ERRCODE='22023'; END IF;
 SELECT * INTO session FROM public.meeting_media_sessions WHERE id=s FOR UPDATE;
 IF NOT FOUND OR session.ended_at IS NOT NULL OR COALESCE(public.vaartiva_meeting_role(session.meeting_id)::text,'') NOT IN ('HOST','CO_HOST') THEN RAISE EXCEPTION 'Knowledge unavailable' USING ERRCODE='42501'; END IF;
 IF enabled AND NOT EXISTS(SELECT 1 FROM public.knowledge_governance_policies p WHERE p.workspace_id=session.workspace_id AND p.transcript_indexing_allowed AND p.transcript_max_age_seconds>0) THEN RAISE EXCEPTION 'Approved policy required' USING ERRCODE='55000'; END IF;
 SELECT revision INTO current_revision FROM public.meeting_knowledge_indexing WHERE session_id=s;
 IF COALESCE(current_revision,0)<>expected THEN RAISE EXCEPTION 'Indexing changed' USING ERRCODE='40001'; END IF;
 INSERT INTO public.meeting_knowledge_indexing(session_id,workspace_id,meeting_id,requested) VALUES(s,session.workspace_id,session.meeting_id,enabled)
 ON CONFLICT(session_id) DO UPDATE SET requested=enabled,revision=meeting_knowledge_indexing.revision+1,updated_at=clock_timestamp();
 INSERT INTO public.access_audits(workspace_id,meeting_id,actor_user_id,action,target_type,target_id,request_id,resulting_value)
 VALUES(session.workspace_id,session.meeting_id,public.vaartiva_registered_user_id(),'knowledge.indexing.requested','knowledge',s,gen_random_uuid(),CASE WHEN enabled THEN 'REQUESTED' ELSE 'DISABLED' END);
 RETURN true;
END $$;

CREATE FUNCTION public.vaartiva_set_meeting_hand(p_meeting uuid, p_target text, p_raised boolean) RETURNS bigint
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE actor record; v_session public.meeting_media_sessions%ROWTYPE; v_changed integer;
BEGIN
  SELECT * INTO actor FROM public.vaartiva_media_credential_state(p_meeting);
  IF NOT FOUND THEN RAISE EXCEPTION 'Meeting unavailable' USING ERRCODE='42501'; END IF;
  SELECT * INTO v_session FROM public.meeting_media_sessions s
    WHERE s.id=actor.session_id AND s.ended_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Meeting unavailable' USING ERRCODE='42501'; END IF;
  IF p_target IS NULL THEN p_target:=actor.identity; END IF;
  IF p_target<>actor.identity AND (p_raised OR actor.meeting_role NOT IN ('HOST','CO_HOST')) THEN
    RAISE EXCEPTION 'Hand operation forbidden' USING ERRCODE='42501';
  END IF;
  IF NOT (
    (left(p_target,2)='r_' AND EXISTS (
      SELECT 1 FROM public.meeting_participants mp JOIN public.workspace_members wm
        ON wm.id=mp.workspace_member_id AND wm.removed_at IS NULL
      WHERE mp.id::text=substr(p_target,3) AND mp.meeting_id=p_meeting
        AND mp.role IN ('HOST','CO_HOST')
    )) OR
    (left(p_target,2)='a_' AND EXISTS (
      SELECT 1 FROM public.admission_requests a
      WHERE a.id::text=substr(p_target,3) AND a.meeting_id=p_meeting
        AND a.status='ADMITTED' AND a.expires_at>CURRENT_TIMESTAMP
        AND a.occurrence_id IS NOT DISTINCT FROM v_session.occurrence_id
    )) OR
    (left(p_target,2)='g_' AND EXISTS (
      SELECT 1 FROM public.guest_identities g
      WHERE g.id::text=substr(p_target,3) AND g.meeting_id=p_meeting
        AND g.status='ADMITTED' AND g.expires_at>CURRENT_TIMESTAMP
        AND g.occurrence_id IS NOT DISTINCT FROM v_session.occurrence_id
    ))
  ) THEN RAISE EXCEPTION 'Target unavailable' USING ERRCODE='42501'; END IF;
  IF p_raised THEN
    INSERT INTO public.meeting_hands(session_id,identity,workspace_id,meeting_id)
      VALUES(v_session.id,p_target,v_session.workspace_id,p_meeting)
      ON CONFLICT (session_id,identity) DO NOTHING;
  ELSE
    DELETE FROM public.meeting_hands WHERE session_id=v_session.id AND identity=p_target;
  END IF;
  GET DIAGNOSTICS v_changed = ROW_COUNT;
  IF v_changed>0 THEN
    UPDATE public.meeting_media_sessions SET engagement_revision=engagement_revision+1
      WHERE id=v_session.id RETURNING engagement_revision INTO v_session.engagement_revision;
  END IF;
  RETURN v_session.engagement_revision;
END;
$$;

CREATE FUNCTION public.vaartiva_set_memory_preference(w uuid, v text, expected integer, allowed boolean) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE member uuid; policy public.knowledge_governance_policies; prior public.agent_memory_preferences;
BEGIN
 IF w IS NULL OR v IS NULL OR expected IS NULL OR expected<0 OR allowed IS NULL THEN RAISE EXCEPTION 'Invalid preference' USING ERRCODE='22023'; END IF;
 SELECT * INTO policy FROM public.knowledge_governance_policies WHERE workspace_id=w FOR SHARE;
 SELECT m.id INTO member FROM public.workspace_members m JOIN public.workspaces workspace ON workspace.id=m.workspace_id AND workspace.closed_at IS NULL WHERE m.workspace_id=w AND m.user_id=public.vaartiva_registered_user_id() AND m.removed_at IS NULL;
 IF member IS NULL THEN RAISE EXCEPTION 'Memory unavailable' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('memory-policy:'||member::text,0));
 IF allowed AND (policy.workspace_id IS NULL OR policy.version<>v OR NOT policy.personal_memory_allowed OR policy.memory_max_age_seconds IS NULL) THEN RAISE EXCEPTION 'Approved memory policy required' USING ERRCODE='55000'; END IF;
 SELECT * INTO prior FROM public.agent_memory_preferences WHERE membership_id=member;
 IF COALESCE(prior.revision,0)<>expected THEN RAISE EXCEPTION 'Preference changed' USING ERRCODE='40001'; END IF;
 INSERT INTO public.agent_memory_preferences(membership_id,workspace_id,enabled,policy_version) VALUES(member,w,allowed,v)
 ON CONFLICT(membership_id) DO UPDATE SET enabled=allowed,policy_version=v,revision=agent_memory_preferences.revision+1,updated_at=clock_timestamp();
 IF NOT allowed THEN UPDATE public.agent_memories SET revoked_at=COALESCE(revoked_at,clock_timestamp()) WHERE owner_membership_id=member AND scope_id IN (SELECT id FROM public.knowledge_scopes WHERE visibility='PRIVATE') AND deleted_at IS NULL; END IF;
 INSERT INTO public.access_audits(workspace_id,actor_user_id,action,target_type,target_id,request_id,resulting_value) VALUES(w,public.vaartiva_registered_user_id(),'memory.preference.changed','knowledge',member,gen_random_uuid(),CASE WHEN allowed THEN 'ENABLED' ELSE 'WITHDRAWN' END);
 RETURN true;
END $$;

CREATE FUNCTION public.vaartiva_set_query_embedding_approval(w uuid, c text, policy text, approve boolean) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE actor uuid:=public.vaartiva_registered_user_id();
BEGIN
 IF actor IS NULL OR public.vaartiva_active_membership(w) IS NULL THEN RAISE EXCEPTION 'Processing unavailable' USING ERRCODE='42501'; END IF;
 IF approve THEN
 IF NOT EXISTS(SELECT 1 FROM public.embedding_configurations cfg JOIN public.embedding_workspace_policies p ON p.configuration_id=cfg.id AND p.workspace_id=w AND p.queries_allowed WHERE cfg.id=c AND cfg.enabled AND cfg.approved_policy_version=policy AND public.vaartiva_embedding_workspace_authorized(c,w,true)) THEN RAISE EXCEPTION 'Processing unavailable' USING ERRCODE='55000'; END IF;
 INSERT INTO public.embedding_query_approvals(user_id,workspace_id,configuration_id,policy_version) VALUES(actor,w,c,policy)
 ON CONFLICT(user_id,workspace_id,configuration_id) DO UPDATE SET revoked_at=NULL,policy_version=policy,created_at=clock_timestamp();
 ELSE UPDATE public.embedding_query_approvals SET revoked_at=clock_timestamp() WHERE user_id=actor AND workspace_id=w AND configuration_id=c; END IF;
 INSERT INTO public.access_audits(workspace_id,actor_user_id,action,target_type,target_id,request_id,resulting_value)
 VALUES(w,actor,'knowledge.query_processing.approval_changed','account',actor,COALESCE(NULLIF(current_setting('vaartiva.request_id',true),'')::uuid,gen_random_uuid()),CASE WHEN approve THEN policy ELSE 'WITHDRAWN' END);
 RETURN true;
END $$;

CREATE FUNCTION public.vaartiva_set_transcription(s uuid, expected integer, enabled boolean) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE revision integer; p public.knowledge_governance_policies;
BEGIN
 revision:=public.vaartiva_pre_managed_set_transcription(s,expected,enabled);
 IF enabled THEN
  SELECT policy.* INTO p FROM public.knowledge_governance_policies policy
  JOIN public.meeting_media_sessions m ON m.workspace_id=policy.workspace_id WHERE m.id=s;
  IF p.approval_scope ? 'managedDeepgram' AND (public.vaartiva_transcription_deployment(p.workspace_id)).id IS NULL
  THEN RAISE EXCEPTION 'Active deployment approval required' USING ERRCODE='55000'; END IF;
 END IF;
 RETURN revision;
END $$;

CREATE FUNCTION public.vaartiva_set_transcription_base(s uuid, expected integer, enabled boolean) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE result integer;
BEGIN
 PERFORM id FROM public.meeting_media_sessions WHERE id=s FOR UPDATE;
 IF NOT public.vaartiva_transcription_host(s) THEN RAISE EXCEPTION 'Transcription unavailable' USING ERRCODE='42501'; END IF;
 IF expected IS NULL OR enabled IS NULL OR NOT EXISTS(SELECT 1 FROM public.meeting_media_sessions WHERE id=s AND transcription_revision=expected)
 THEN RAISE EXCEPTION 'Transcription changed' USING ERRCODE='40001'; END IF;
 IF enabled AND NOT EXISTS(SELECT 1 FROM public.knowledge_governance_policies p JOIN public.meeting_media_sessions session ON session.workspace_id=p.workspace_id WHERE session.id=s AND p.live_transcription_allowed)
 THEN RAISE EXCEPTION 'Approved capture policy required' USING ERRCODE='55000'; END IF;
 UPDATE public.meeting_media_sessions SET transcription_requested=enabled,transcription_revision=transcription_revision+1 WHERE id=s RETURNING transcription_revision INTO result;
 INSERT INTO public.access_audits(workspace_id,meeting_id,actor_user_id,action,target_type,target_id,request_id,resulting_value)
 SELECT workspace_id,meeting_id,public.vaartiva_registered_user_id(),'transcription.requested','meeting_media_session',id,gen_random_uuid(),CASE WHEN enabled THEN 'REQUESTED' ELSE 'DISABLED' END FROM public.meeting_media_sessions WHERE id=s;
 RETURN result;
END $$;

CREATE FUNCTION public.vaartiva_settle_openai_turn() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $_$
DECLARE d public.assistant_provider_deployments; e public.assistant_provider_reservations;
 input_count integer; output_count integer;
BEGIN
 IF NEW.status NOT IN ('COMPLETED','FAILED','CANCELLED','TIMED_OUT') THEN RETURN NEW; END IF;
 UPDATE public.assistant_provider_reservations SET status='UNCERTAIN',settled_at=clock_timestamp()
 WHERE request_id=NEW.id AND segment>=0 AND status='RESERVED';
 SELECT * INTO e FROM public.assistant_provider_reservations
 WHERE request_id=NEW.id AND segment=-1 AND status='RESERVED' FOR UPDATE;
 IF e.request_id IS NULL THEN RETURN NEW; END IF;
 SELECT * INTO d FROM public.assistant_provider_deployments WHERE id=e.deployment_id;
 IF NEW.status='COMPLETED' AND clock_timestamp()<e.expires_at
 AND NEW.usage->>'inputTokens' ~ '^[0-9]{1,6}$' AND NEW.usage->>'outputTokens' ~ '^[0-9]{1,6}$'
 THEN
  input_count:=(NEW.usage->>'inputTokens')::integer;
  output_count:=(NEW.usage->>'outputTokens')::integer;
 END IF;
 IF input_count BETWEEN 1 AND d.max_input_bytes+1024 AND output_count BETWEEN 1 AND d.max_output_tokens THEN
  UPDATE public.assistant_provider_reservations SET status='MEASURED',input_tokens=input_count,output_tokens=output_count,
   charged_micro_usd=ceil((input_count::bigint*d.input_rate+output_count::bigint*d.output_rate)/1000000.0),
   settled_at=clock_timestamp() WHERE request_id=e.request_id AND segment=-1;
 ELSE
  UPDATE public.assistant_provider_reservations SET status='UNCERTAIN',settled_at=clock_timestamp()
  WHERE request_id=e.request_id AND segment=-1;
 END IF;
 RETURN NEW;
END $_$;

CREATE FUNCTION public.vaartiva_start_media_session(p_meeting uuid) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE v_meeting public.meetings%ROWTYPE; v_session uuid; v_occurrence uuid;
BEGIN
  SELECT * INTO v_meeting FROM public.meetings WHERE id=p_meeting FOR UPDATE;
  IF NOT FOUND OR NOT public.vaartiva_can_manage_meeting(p_meeting) THEN
    RAISE EXCEPTION 'Meeting unavailable' USING ERRCODE='42501';
  END IF;
  IF v_meeting.status='IN_PROGRESS' THEN
    SELECT id INTO v_session FROM public.meeting_media_sessions
      WHERE meeting_id=p_meeting AND ended_at IS NULL ORDER BY started_at DESC LIMIT 1;
    IF v_session IS NULL THEN RAISE EXCEPTION 'Media session unavailable' USING ERRCODE='23514'; END IF;
    RETURN v_session;
  END IF;
  IF v_meeting.status<>'SCHEDULED' THEN RAISE EXCEPTION 'Meeting cannot start' USING ERRCODE='23514'; END IF;
  IF public.vaartiva_has_schedule(p_meeting) THEN
    v_occurrence := public.vaartiva_joinable_occurrence(p_meeting);
    IF v_occurrence IS NULL THEN RAISE EXCEPTION 'Occurrence unavailable' USING ERRCODE='23514'; END IF;
  END IF;
  INSERT INTO public.meeting_media_sessions(workspace_id,meeting_id,occurrence_id,room_name)
    VALUES(v_meeting.workspace_id,p_meeting,v_occurrence,'vaartiva_'||gen_random_uuid()::text)
    RETURNING id INTO v_session;
  UPDATE public.meetings SET status='IN_PROGRESS',started_at=CURRENT_TIMESTAMP WHERE id=p_meeting;
  RETURN v_session;
END;
$$;

CREATE FUNCTION public.vaartiva_stop_meeting_transcription() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF NEW.ended_at IS NOT NULL AND OLD.ended_at IS NULL THEN
  INSERT INTO public.meeting_transcript_events(id,track_id,stream_id,kind,reason,request_digest,retain_until)
  SELECT gen_random_uuid(),st.track_id,st.id,'GAP','MEETING_ENDED',repeat('0',64),clock_timestamp()+make_interval(secs=>st.retention_seconds)
  FROM public.meeting_transcription_streams st JOIN public.meeting_audio_tracks t ON t.id=st.track_id WHERE t.session_id=NEW.id AND st.stopped_at IS NULL ON CONFLICT DO NOTHING;
  UPDATE public.meeting_audio_tracks SET ended_at=COALESCE(ended_at,clock_timestamp()) WHERE session_id=NEW.id;
  UPDATE public.meeting_transcription_streams SET stopped_at=COALESCE(stopped_at,clock_timestamp()),provider_active=false WHERE track_id IN(SELECT id FROM public.meeting_audio_tracks WHERE session_id=NEW.id);
 END IF; RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_store_caption(stream uuid, token uuid, event uuid, rev integer, content text, t0 timestamp with time zone, t1 timestamp with time zone, expected integer) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE st public.meeting_transcription_streams; gate jsonb; sid uuid;
BEGIN
 SELECT t.session_id INTO sid FROM public.meeting_transcription_streams s JOIN public.meeting_audio_tracks t ON t.id=s.track_id WHERE s.id=stream;
 PERFORM id FROM public.meeting_media_sessions WHERE id=sid FOR UPDATE;
 SELECT * INTO st FROM public.meeting_transcription_streams WHERE id=stream AND lease_token=token;
 IF NOT FOUND OR NOT public.vaartiva_transcription_host(sid) THEN RAISE EXCEPTION 'Caption unavailable' USING ERRCODE='42501'; END IF;
 gate:=public.vaartiva_audio_track_gate(st.track_id);
 IF NOT COALESCE((gate->>'eligible')::boolean,false) OR st.stopped_at IS NOT NULL OR NOT st.provider_active
 OR st.lease_until<=clock_timestamp() OR st.consent_sequence<>(gate->>'consentRevision')::bigint
 OR st.request_revision<>expected OR st.request_revision<>(SELECT transcription_revision FROM public.meeting_media_sessions WHERE id=sid)
 OR st.policy_version<>gate->>'policyVersion' OR t0 IS NULL OR t1 IS NULL OR t0<st.audio_started_at OR t1>st.audio_through OR st.audio_started_at IS NULL
 THEN RAISE EXCEPTION 'Caption authority changed' USING ERRCODE='55000'; END IF;
 IF event IS NULL OR rev IS NULL OR rev<1 OR content IS NULL OR length(btrim(content))=0 OR octet_length(content)>8000
 OR content ~ '[\x01-\x08\x0B\x0C\x0E-\x1F\x7F]' OR t1<=t0 THEN RAISE EXCEPTION 'Invalid caption' USING ERRCODE='22023'; END IF;
 DELETE FROM public.meeting_caption_partials WHERE (stream_id,id) IN (SELECT stream_id,id FROM public.meeting_caption_partials WHERE expires_at<=clock_timestamp() ORDER BY expires_at LIMIT 1000);
 IF EXISTS(SELECT 1 FROM public.meeting_transcript_events WHERE id=event) THEN RETURN false; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.meeting_caption_partials WHERE stream_id=stream AND id=event)
 AND (SELECT count(*) FROM public.meeting_caption_partials WHERE stream_id=stream)>=4 THEN RAISE EXCEPTION 'Caption capacity' USING ERRCODE='54000'; END IF;
 INSERT INTO public.meeting_caption_partials VALUES(stream,event,rev,content,t0,t1,clock_timestamp()+interval '3 seconds')
 ON CONFLICT(stream_id,id) DO UPDATE SET revision=EXCLUDED.revision,body=EXCLUDED.body,ended_at=EXCLUDED.ended_at,expires_at=EXCLUDED.expires_at
 WHERE meeting_caption_partials.revision<EXCLUDED.revision;
 RETURN FOUND;
END $$;

CREATE FUNCTION public.vaartiva_store_transcript_event(tid uuid, stream uuid, token uuid, event uuid, k text, t0 timestamp with time zone, t1 timestamp with time zone, content text, lang text, why text, hash text, expected_request integer DEFAULT NULL::integer) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $_$
DECLARE t public.meeting_audio_tracks; p public.knowledge_governance_policies; prior public.meeting_caption_finals; expires timestamptz;
BEGIN
 SELECT * INTO t FROM public.meeting_audio_tracks WHERE id=tid;
 SELECT * INTO p FROM public.knowledge_governance_policies WHERE workspace_id=t.workspace_id FOR SHARE;
 IF k IS DISTINCT FROM 'FINAL' OR NOT COALESCE(p.approval_scope ? 'managedDeepgram',false) OR p.saved_transcription_allowed
 THEN RETURN public.vaartiva_store_transcript_event_base(tid,stream,token,event,k,t0,t1,content,lang,why,hash,expected_request); END IF;
 IF NOT public.vaartiva_transcription_host(t.session_id) OR NOT EXISTS(
  SELECT 1 FROM public.meeting_transcription_streams WHERE id=stream AND track_id=tid AND lease_token=token)
 THEN RAISE EXCEPTION 'Caption unavailable' USING ERRCODE='42501'; END IF;
 IF event IS NULL OR hash IS NULL OR hash!~'^[a-f0-9]{64}$' OR lang IS NOT NULL AND lang!~'^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8}){0,3}$'
  OR length(lang)>35 OR expected_request IS NULL OR t1 IS NULL
 THEN RAISE EXCEPTION 'Invalid final caption' USING ERRCODE='22023'; END IF;
 PERFORM id FROM public.meeting_media_sessions WHERE id=t.session_id FOR UPDATE;
 SELECT * INTO prior FROM public.meeting_caption_finals WHERE id=event;
 IF FOUND THEN
  IF prior.stream_id<>stream OR prior.request_digest<>hash THEN
   RAISE EXCEPTION 'Final caption conflict' USING ERRCODE='55000';
  END IF;
  RETURN event;
 END IF;
 expires:=LEAST(t1+interval '12 seconds',t0+make_interval(secs=>p.transcription_max_age_seconds));
 IF expires<=clock_timestamp() THEN
  RAISE EXCEPTION 'Final caption expired' USING ERRCODE='55000';
 END IF;
 PERFORM public.vaartiva_store_caption(stream,token,event,2147483647,content,t0,t1,expected_request);
 DELETE FROM public.meeting_caption_partials WHERE stream_id=stream AND id=event;
 DELETE FROM public.meeting_caption_finals WHERE id IN (
  SELECT id FROM public.meeting_caption_finals WHERE expires_at<=clock_timestamp()
  ORDER BY expires_at LIMIT 1000 FOR UPDATE SKIP LOCKED);
 INSERT INTO public.meeting_caption_finals VALUES(event,stream,content,t0,t1,lang,hash,expires);
 RETURN event;
END $_$;

CREATE FUNCTION public.vaartiva_store_transcript_event(tid uuid, stream uuid, token uuid, event uuid, k text, t0 timestamp with time zone, t1 timestamp with time zone, content text, lang text, why text, hash text, expected_request integer, score double precision) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE result uuid;
BEGIN
 IF score IS NOT NULL AND (k<>'FINAL' OR NOT(score>=0 AND score<=1))
 THEN RAISE EXCEPTION 'Invalid confidence' USING ERRCODE='22023'; END IF;
 result:=public.vaartiva_store_transcript_event(tid,stream,token,event,k,t0,t1,content,lang,why,hash,expected_request);
 UPDATE public.meeting_transcript_events SET confidence=score WHERE id=result AND confidence IS DISTINCT FROM score;
 RETURN result;
END $$;

CREATE FUNCTION public.vaartiva_store_transcript_event_base(tid uuid, stream uuid, token uuid, event uuid, k text, t0 timestamp with time zone, t1 timestamp with time zone, content text, lang text, why text, hash text, expected_request integer DEFAULT NULL::integer) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $_$
DECLARE track public.meeting_audio_tracks; st public.meeting_transcription_streams; gate jsonb; prior public.meeting_transcript_events; lifetime integer;
BEGIN
 SELECT * INTO track FROM public.meeting_audio_tracks WHERE id=tid;
 PERFORM workspace_id FROM public.knowledge_governance_policies WHERE workspace_id=track.workspace_id FOR SHARE;
 PERFORM id FROM public.meeting_media_sessions WHERE id=track.session_id FOR UPDATE;
 IF NOT public.vaartiva_transcription_host(track.session_id) THEN RAISE EXCEPTION 'Transcript unavailable' USING ERRCODE='42501'; END IF;
 IF event IS NULL OR k IS NULL OR k NOT IN ('FINAL','GAP') OR hash IS NULL OR hash!~'^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'Invalid event' USING ERRCODE='22023'; END IF;
 IF (t0 IS NULL)<>(t1 IS NULL) OR t0 IS NOT NULL AND (t0<(SELECT started_at FROM public.meeting_media_sessions WHERE id=track.session_id) OR t1>clock_timestamp()+interval '100 milliseconds')
 THEN RAISE EXCEPTION 'Invalid meeting interval' USING ERRCODE='22023'; END IF;
 SELECT * INTO st FROM public.meeting_transcription_streams WHERE id=stream AND track_id=tid AND lease_token=token;
 IF stream IS NOT NULL AND NOT FOUND THEN RAISE EXCEPTION 'Stream unavailable' USING ERRCODE='42501'; END IF;
 SELECT * INTO prior FROM public.meeting_transcript_events WHERE id=event;
 IF FOUND THEN
  IF prior.track_id<>tid OR prior.stream_id IS DISTINCT FROM stream OR prior.request_digest<>hash OR prior.deleted_at IS NOT NULL
  THEN RAISE EXCEPTION 'Event conflict' USING ERRCODE='55000'; END IF;
  RETURN prior.id;
 END IF;
 IF (SELECT count(*) FROM public.meeting_transcript_events e JOIN public.meeting_audio_tracks t ON t.id=e.track_id WHERE t.session_id=track.session_id)>=1200 THEN RAISE EXCEPTION 'Event capacity reached' USING ERRCODE='54000'; END IF;
 IF k='FINAL' THEN
  gate:=public.vaartiva_audio_track_gate(tid);
  IF NOT COALESCE((gate->>'eligible')::boolean,false) OR st.id IS NULL OR st.stopped_at IS NOT NULL OR st.lease_until<=clock_timestamp()
   OR NOT st.provider_active OR st.consent_sequence<>(gate->>'consentRevision')::bigint OR st.policy_version<>gate->>'policyVersion'
   OR st.request_revision IS DISTINCT FROM (SELECT transcription_revision FROM public.meeting_media_sessions WHERE id=track.session_id)
   OR expected_request IS NOT NULL AND st.request_revision<>expected_request
   OR t0 IS NULL OR t1 IS NULL OR st.audio_started_at IS NULL OR t0<st.audio_started_at OR t1>st.audio_through
   OR content IS NULL OR lang IS NOT NULL AND (length(lang)>35 OR lang!~'^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*$')
  THEN RAISE EXCEPTION 'Final segment not authorized' USING ERRCODE='55000'; END IF;
 ELSIF stream IS NOT NULL THEN
  SELECT * INTO prior FROM public.meeting_transcript_events WHERE stream_id=stream AND reason=why AND kind='GAP';
  IF FOUND THEN RETURN prior.id; END IF;
 END IF;
 lifetime:=st.retention_seconds;
 IF lifetime IS NULL THEN SELECT transcription_max_age_seconds INTO lifetime FROM public.knowledge_governance_policies WHERE workspace_id=track.workspace_id AND live_transcription_allowed; END IF;
 IF lifetime IS NULL THEN RAISE EXCEPTION 'Approved retention required' USING ERRCODE='55000'; END IF;
 INSERT INTO public.meeting_transcript_events(id,track_id,stream_id,kind,started_at,ended_at,body,language,reason,request_digest,retain_until)
 VALUES(event,tid,stream,k,t0,t1,content,lang,why,hash,COALESCE(t0,clock_timestamp())+make_interval(secs=>lifetime));
 IF k='GAP' AND stream IS NOT NULL THEN
  UPDATE public.meeting_transcription_streams SET stopped_at=COALESCE(stopped_at,clock_timestamp()),provider_active=false WHERE id=stream AND lease_token=token;
 END IF;
 RETURN event;
END $_$;

CREATE FUNCTION public.vaartiva_sync_scope_identity() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF (NEW.id,NEW.workspace_id,NEW.owner_id,NEW.connection_id,NEW.connector_id,NEW.connector_version,NEW.resource_type,NEW.resource_id,NEW.authorization_revision,NEW.configuration) IS DISTINCT FROM (OLD.id,OLD.workspace_id,OLD.owner_id,OLD.connection_id,OLD.connector_id,OLD.connector_version,OLD.resource_type,OLD.resource_id,OLD.authorization_revision,OLD.configuration) THEN RAISE EXCEPTION 'SYNC_IDENTITY_IMMUTABLE';END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_task_integrity() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE manager boolean; actor uuid;
BEGIN
 SELECT wm.id INTO actor FROM public.workspace_members wm WHERE wm.workspace_id=NEW.workspace_id
 AND wm.user_id=public.vaartiva_registered_user_id() AND wm.removed_at IS NULL;
 manager := public.vaartiva_can_manage_task_scope(NEW.workspace_id,NEW.meeting_id);
 IF TG_OP='INSERT' AND NOT manager AND (NEW.assignee_membership_id IS NOT NULL OR NEW.priority<>'MEDIUM') THEN
  RAISE EXCEPTION 'Task management required' USING ERRCODE='42501';
 END IF;
 IF NEW.assignee_membership_id IS NOT NULL AND (TG_OP='INSERT' OR NEW.assignee_membership_id IS DISTINCT FROM OLD.assignee_membership_id) THEN
  IF NOT manager OR NOT EXISTS(SELECT 1 FROM public.workspace_members wm WHERE wm.id=NEW.assignee_membership_id AND wm.workspace_id=NEW.workspace_id AND wm.removed_at IS NULL
   AND (NEW.meeting_id IS NULL OR EXISTS(SELECT 1 FROM public.meeting_participants p WHERE p.meeting_id=NEW.meeting_id AND p.workspace_member_id=wm.id))) THEN
   RAISE EXCEPTION 'Ineligible task assignee' USING ERRCODE='42501';
  END IF;
 END IF;
 IF NEW.decision_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.meeting_decisions d WHERE d.id=NEW.decision_id AND d.workspace_id=NEW.workspace_id AND d.meeting_id=NEW.meeting_id AND d.occurrence_id IS NOT DISTINCT FROM NEW.occurrence_id) THEN
  RAISE EXCEPTION 'Task decision scope mismatch' USING ERRCODE='23514';
 END IF;
 IF NEW.agenda_item_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.agenda_items i JOIN public.meeting_agendas a ON a.id=i.agenda_id WHERE i.id=NEW.agenda_item_id AND a.workspace_id=NEW.workspace_id AND a.meeting_id=NEW.meeting_id AND a.occurrence_id IS NOT DISTINCT FROM NEW.occurrence_id) THEN
  RAISE EXCEPTION 'Task agenda scope mismatch' USING ERRCODE='23514';
 END IF;
 IF TG_OP='UPDATE' THEN
  IF (NEW.workspace_id,NEW.meeting_id,NEW.occurrence_id,NEW.creator_membership_id,NEW.request_id,NEW.request_digest,NEW.created_at) IS DISTINCT FROM
   (OLD.workspace_id,OLD.meeting_id,OLD.occurrence_id,OLD.creator_membership_id,OLD.request_id,OLD.request_digest,OLD.created_at) THEN
   RAISE EXCEPTION 'Task scope is immutable' USING ERRCODE='23514';
  END IF;
  -- ON DELETE SET NULL must also invalidate clients, including archived records.
  IF NEW.revision=OLD.revision AND
   ((OLD.agenda_item_id IS NOT NULL AND NEW.agenda_item_id IS NULL AND NOT EXISTS(SELECT 1 FROM public.agenda_items WHERE id=OLD.agenda_item_id)) OR
    (OLD.decision_id IS NOT NULL AND NEW.decision_id IS NULL AND NOT EXISTS(SELECT 1 FROM public.meeting_decisions WHERE id=OLD.decision_id))) THEN
   NEW.revision:=OLD.revision+1;
   RETURN NEW;
  END IF;
  IF OLD.archived_at IS NOT NULL OR NEW.revision<>OLD.revision+1 THEN
   RAISE EXCEPTION 'Task revision conflict' USING ERRCODE='23514';
  END IF;
  IF NOT manager THEN
   IF (NEW.assignee_membership_id,NEW.priority,NEW.position,NEW.archived_at) IS DISTINCT FROM (OLD.assignee_membership_id,OLD.priority,OLD.position,OLD.archived_at)
   OR ((NEW.title,NEW.description,NEW.due_at,NEW.decision_id,NEW.agenda_item_id) IS DISTINCT FROM (OLD.title,OLD.description,OLD.due_at,OLD.decision_id,OLD.agenda_item_id) AND actor IS DISTINCT FROM OLD.creator_membership_id)
   OR (NEW.status<>OLD.status AND (actor IS DISTINCT FROM OLD.assignee_membership_id OR OLD.status IN ('DONE','CANCELED'))) THEN
    RAISE EXCEPTION 'Task operation denied' USING ERRCODE='42501';
   END IF;
  END IF;
  IF NEW.status<>OLD.status AND NOT ((OLD.status='TODO' AND NEW.status IN ('IN_PROGRESS','DONE','CANCELED')) OR (OLD.status='IN_PROGRESS' AND NEW.status IN ('TODO','DONE','CANCELED')) OR (OLD.status IN ('DONE','CANCELED') AND NEW.status='TODO')) THEN
   RAISE EXCEPTION 'Invalid task transition' USING ERRCODE='23514';
  END IF;
 END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_token_digest() RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $_$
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
$_$;

CREATE FUNCTION public.vaartiva_token_guest(p_guest uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT public.vaartiva_token_digest() IS NOT NULL AND (
    (current_setting('vaartiva.purpose', true) = 'guest_redeem'
      AND EXISTS (SELECT 1 FROM public.guest_identities g
        JOIN public.guest_invitations gi ON gi.id = g.invitation_id
        WHERE g.id = p_guest AND gi.token_hash = public.vaartiva_token_digest()
          AND gi.redeemed_at IS NULL AND gi.revoked_at IS NULL
          AND gi.expires_at > CURRENT_TIMESTAMP))
    OR (current_setting('vaartiva.purpose', true) = 'guest_verify'
      AND EXISTS (SELECT 1 FROM public.guest_sessions gs
        WHERE gs.guest_id = p_guest AND gs.token_hash = public.vaartiva_token_digest()))
  )
$$;

CREATE FUNCTION public.vaartiva_token_meeting(p_meeting uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT public.vaartiva_token_digest() IS NOT NULL AND (
    (current_setting('vaartiva.purpose', true) IN ('guest_inspect','guest_redeem')
      AND EXISTS (SELECT 1 FROM public.guest_invitations gi
        WHERE gi.meeting_id = p_meeting AND gi.token_hash = public.vaartiva_token_digest()))
    OR (current_setting('vaartiva.purpose', true) = 'guest_verify'
      AND EXISTS (SELECT 1 FROM public.guest_sessions gs
        JOIN public.guest_identities g ON g.id = gs.guest_id
        WHERE g.meeting_id = p_meeting AND gs.token_hash = public.vaartiva_token_digest()))
  )
$$;

CREATE FUNCTION public.vaartiva_token_workspace(p_workspace uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT public.vaartiva_token_digest() IS NOT NULL AND (
    (current_setting('vaartiva.purpose', true) IN ('workspace_inspect','invitation_accept')
      AND EXISTS (SELECT 1 FROM public.workspace_invitations wi
        WHERE wi.workspace_id = p_workspace AND wi.token_hash = public.vaartiva_token_digest()))
    OR (current_setting('vaartiva.purpose', true) IN ('guest_inspect','guest_redeem')
      AND EXISTS (SELECT 1 FROM public.guest_invitations gi
        WHERE gi.workspace_id = p_workspace AND gi.token_hash = public.vaartiva_token_digest()))
    OR (current_setting('vaartiva.purpose', true) = 'guest_verify'
      AND EXISTS (SELECT 1 FROM public.guest_sessions gs
        JOIN public.guest_identities g ON g.id = gs.guest_id
        WHERE g.workspace_id = p_workspace AND gs.token_hash = public.vaartiva_token_digest()))
  )
$$;

CREATE FUNCTION public.vaartiva_transcript_consent_state(sid uuid, at_time timestamp with time zone) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT EXISTS(SELECT 1 FROM public.meeting_media_sessions session
 JOIN public.workspaces w ON w.id=session.workspace_id AND w.closed_at IS NULL
 JOIN public.knowledge_governance_policies policy ON policy.workspace_id=w.id AND policy.transcript_indexing_allowed AND policy.transcript_max_age_seconds>0
 JOIN public.meeting_knowledge_indexing config ON config.session_id=session.id AND config.requested
 WHERE session.id=sid AND at_time>=session.started_at
 AND EXISTS(SELECT 1 FROM public.meeting_participants p JOIN public.workspace_members m ON m.id=p.workspace_member_id AND m.removed_at IS NULL JOIN public.users u ON u.id=m.user_id AND u.lifecycle_state='ACTIVE' WHERE p.meeting_id=session.meeting_id)
 AND NOT EXISTS(SELECT 1 FROM public.guest_identities g WHERE g.meeting_id=session.meeting_id AND g.status='ADMITTED' AND g.expires_at>clock_timestamp() AND g.occurrence_id IS NOT DISTINCT FROM session.occurrence_id)
 AND NOT EXISTS(SELECT 1 FROM public.admission_requests a WHERE a.meeting_id=session.meeting_id AND a.status='ADMITTED' AND a.expires_at>clock_timestamp() AND a.occurrence_id IS NOT DISTINCT FROM session.occurrence_id AND NOT EXISTS(SELECT 1 FROM public.meeting_participants p JOIN public.workspace_members m ON m.id=p.workspace_member_id AND m.removed_at IS NULL WHERE p.meeting_id=session.meeting_id AND m.user_id=a.user_id))
 AND NOT EXISTS(SELECT 1 FROM public.meeting_participants p
 LEFT JOIN public.workspace_members m ON m.id=p.workspace_member_id
 LEFT JOIN public.users u ON u.id=m.user_id
 WHERE p.meeting_id=session.meeting_id AND (m.id IS NULL OR m.removed_at IS NOT NULL OR u.lifecycle_state<>'ACTIVE' OR EXISTS(
 SELECT 1 FROM (VALUES('LIVE_TRANSCRIPTION'),('TRANSCRIPT_INDEXING')) purpose(name)
 WHERE NOT COALESCE((SELECT c.decision='GRANTED' AND c.policy_version=policy.version AND c.decided_at<=at_time FROM public.meeting_processing_consents c WHERE c.session_id=sid AND c.user_id=m.user_id AND c.purpose=purpose.name ORDER BY c.sequence DESC LIMIT 1),false)))))
$$;

CREATE FUNCTION public.vaartiva_transcript_document_eligible(did uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT NOT EXISTS(SELECT 1 FROM public.transcript_segments WHERE document_id=did) OR EXISTS(
 SELECT 1 FROM public.transcript_segments s JOIN public.knowledge_documents d ON d.id=s.document_id
 JOIN public.transcript_segment_revisions r ON r.segment_id=s.id AND r.version_id=COALESCE(d.active_version_id,(SELECT version_id FROM public.transcript_segment_revisions x WHERE x.segment_id=s.id ORDER BY revision DESC LIMIT 1))
 WHERE s.document_id=did AND public.vaartiva_transcript_version_eligible(r.version_id))
$$;

CREATE FUNCTION public.vaartiva_transcript_gate(w uuid, mid uuid, sid uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE session public.meeting_media_sessions; config public.meeting_knowledge_indexing;
BEGIN
 SELECT * INTO session FROM public.meeting_media_sessions WHERE id=sid AND meeting_id=mid AND workspace_id=w;
 IF NOT FOUND OR public.vaartiva_meeting_role(mid) IS NULL THEN RAISE EXCEPTION 'Transcript unavailable' USING ERRCODE='42501'; END IF;
 SELECT * INTO config FROM public.meeting_knowledge_indexing WHERE session_id=sid;
 RETURN jsonb_build_object('eligible',session.ended_at IS NULL AND public.vaartiva_transcript_consent_state(sid,clock_timestamp()),'revision',COALESCE(config.revision,0),'scopeId',config.scope_id,'occurrenceId',session.occurrence_id);
END $$;

CREATE FUNCTION public.vaartiva_transcript_invalidate() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE sid uuid;
BEGIN
 IF TG_TABLE_NAME='meeting_processing_consents' THEN
  IF NEW.decision='GRANTED' OR NEW.purpose NOT IN ('LIVE_TRANSCRIPTION','TRANSCRIPT_INDEXING') THEN RETURN NEW;END IF;
  sid:=NEW.session_id;
 ELSE
  IF NEW.requested OR NOT OLD.requested THEN RETURN NEW;END IF;sid:=NEW.session_id;
 END IF;
 UPDATE public.transcript_segment_revisions SET invalidated_at=COALESCE(invalidated_at,clock_timestamp()) WHERE segment_id IN(SELECT id FROM public.transcript_segments WHERE session_id=sid);
 RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_transcript_job_permitted(job uuid, token uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE revision public.transcript_segment_revisions;sid uuid;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.knowledge_ingestion_runs WHERE id=job AND lease_token=token AND status='PROCESSING' AND lease_until>clock_timestamp()) THEN RETURN false; END IF;
 SELECT r.* INTO revision FROM public.transcript_segment_revisions r JOIN public.knowledge_ingestion_runs run ON run.version_id=r.version_id WHERE run.id=job;
 IF NOT FOUND THEN RETURN true; END IF;
 SELECT session_id INTO sid FROM public.transcript_segments WHERE id=revision.segment_id;
 IF NOT public.vaartiva_transcript_version_eligible(revision.version_id) OR NOT EXISTS(SELECT 1 FROM public.meeting_knowledge_indexing c WHERE c.session_id=sid AND c.revision=revision.indexing_revision) THEN
 UPDATE public.knowledge_ingestion_runs SET status='CANCELLED',lease_token=NULL,lease_until=NULL WHERE id=job AND lease_token=token;
 RETURN false;
 END IF;RETURN true;
END $$;

CREATE FUNCTION public.vaartiva_transcript_manager(sid uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT EXISTS(SELECT 1 FROM public.meeting_media_sessions s WHERE s.id=sid AND COALESCE(public.vaartiva_meeting_role(s.meeting_id)::text,'') IN ('HOST','CO_HOST'))
$$;

CREATE FUNCTION public.vaartiva_transcript_participant_lock() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE mid uuid;
BEGIN
 IF TG_OP='DELETE' THEN mid:=OLD.meeting_id; ELSE mid:=NEW.meeting_id; END IF;
 PERFORM id FROM public.meeting_media_sessions WHERE meeting_id=mid AND ended_at IS NULL ORDER BY id FOR UPDATE;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_transcript_policy_changed() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF NEW.version IS DISTINCT FROM OLD.version OR NOT NEW.transcript_indexing_allowed THEN
 UPDATE public.transcript_segment_revisions SET invalidated_at=COALESCE(invalidated_at,clock_timestamp()) WHERE segment_id IN(SELECT id FROM public.transcript_segments WHERE workspace_id=NEW.workspace_id);
 END IF;RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_transcript_provenance(vid uuid) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT jsonb_build_object('speakerMembershipId',s.speaker_membership_id,'segmentId',s.id,'sessionId',s.session_id,'meetingId',s.meeting_id,'occurrenceId',session.occurrence_id,'revision',r.revision,'startedAt',r.started_at,'endedAt',r.ended_at)
 FROM public.transcript_segment_revisions r JOIN public.transcript_segments s ON s.id=r.segment_id JOIN public.meeting_media_sessions session ON session.id=s.session_id
 WHERE r.version_id=vid AND public.vaartiva_knowledge_document_access(s.document_id,'read') AND public.vaartiva_transcript_version_eligible(vid)
$$;

CREATE FUNCTION public.vaartiva_transcript_publication_guard() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN IF EXISTS(SELECT 1 FROM public.transcript_segments WHERE document_id=NEW.source_document_id) THEN RAISE EXCEPTION 'Transcript publication requires separate disclosure approval' USING ERRCODE='42501'; END IF;RETURN NEW;END $$;

CREATE FUNCTION public.vaartiva_transcript_reconcile(batch integer) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE row record; total integer:=0;
BEGIN
 IF batch IS NULL OR batch NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'Invalid batch'; END IF;
 FOR row IN SELECT s.document_id FROM public.transcript_segments s JOIN public.knowledge_documents d ON d.id=s.document_id WHERE d.deleted_at IS NULL AND NOT public.vaartiva_transcript_document_eligible(d.id) AND NOT public.vaartiva_knowledge_held(d.id) ORDER BY s.id LIMIT batch FOR UPDATE OF d SKIP LOCKED LOOP
 UPDATE public.knowledge_documents SET deleted_at=clock_timestamp(),title='Deleted transcript' WHERE id=row.document_id;
 total:=total+1;
 END LOOP;
 RETURN total;
END $$;

CREATE FUNCTION public.vaartiva_transcript_session_matches(sid uuid, mid uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT public.vaartiva_meeting_role(mid) IS NOT NULL AND EXISTS(SELECT 1 FROM public.meeting_media_sessions WHERE id=sid AND meeting_id=mid)
$$;

CREATE FUNCTION public.vaartiva_transcript_version_eligible(vid uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT NOT EXISTS(SELECT 1 FROM public.transcript_segment_revisions r WHERE r.version_id=vid) OR EXISTS(
 SELECT 1 FROM public.transcript_segment_revisions r JOIN public.transcript_segments s ON s.id=r.segment_id
 JOIN public.knowledge_governance_policies p ON p.workspace_id=s.workspace_id AND p.version=r.policy_version
 JOIN public.knowledge_documents d ON d.id=s.document_id AND d.deleted_at IS NULL
 WHERE r.version_id=vid AND r.invalidated_at IS NULL AND r.retain_until>clock_timestamp() AND public.vaartiva_transcript_consent_state(s.session_id,r.started_at))
$$;

CREATE FUNCTION public.vaartiva_transcription_base_status(mid uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE session public.meeting_media_sessions; policy public.knowledge_governance_policies; consent public.meeting_processing_consents; u uuid:=public.vaartiva_registered_user_id();g uuid:=public.vaartiva_guest_id(); active_count integer;
BEGIN
 IF (SELECT count(*) FROM public.vaartiva_media_credential_state(mid))<>1 THEN RAISE EXCEPTION 'Current meeting context is ambiguous or unavailable' USING ERRCODE='42501'; END IF;
 SELECT s.* INTO session FROM public.vaartiva_media_credential_state(mid) actor JOIN public.meeting_media_sessions s ON s.id=actor.session_id;
 IF NOT FOUND OR NOT (
  u IS NOT NULL AND public.vaartiva_meeting_role(mid) IS NOT NULL OR
  EXISTS(SELECT 1 FROM public.vaartiva_media_credential_state(mid) actor WHERE actor.session_id=session.id))
 THEN RAISE EXCEPTION 'Transcription unavailable' USING ERRCODE='42501'; END IF;
 SELECT * INTO policy FROM public.knowledge_governance_policies WHERE workspace_id=session.workspace_id;
 SELECT * INTO consent FROM public.meeting_processing_consents WHERE session_id=session.id AND purpose='LIVE_TRANSCRIPTION' AND user_id IS NOT DISTINCT FROM u AND guest_id IS NOT DISTINCT FROM g ORDER BY sequence DESC LIMIT 1;
 SELECT count(*) INTO active_count FROM public.meeting_transcription_streams st JOIN public.meeting_audio_tracks t ON t.id=st.track_id
 WHERE t.session_id=session.id AND t.ended_at IS NULL AND NOT t.muted AND st.stopped_at IS NULL AND st.provider_active AND st.lease_until>clock_timestamp() AND st.policy_version=policy.version
 AND st.request_revision=session.transcription_revision
 AND EXISTS(SELECT 1 FROM public.meeting_processing_consents c WHERE c.sequence=st.consent_sequence AND c.decision='GRANTED' AND NOT EXISTS(SELECT 1 FROM public.meeting_processing_consents newer WHERE newer.session_id=c.session_id AND newer.purpose=c.purpose AND newer.user_id IS NOT DISTINCT FROM c.user_id AND newer.guest_id IS NOT DISTINCT FROM c.guest_id AND newer.sequence>c.sequence));
 RETURN jsonb_build_object('sessionId',session.id,'occurrenceId',session.occurrence_id,'requested',session.transcription_requested,'revision',session.transcription_revision,
 'canManage',COALESCE(public.vaartiva_meeting_role(mid)::text,'') IN ('HOST','CO_HOST'),
 'myDecision',COALESCE(CASE WHEN consent.policy_version=policy.version OR consent.decision<>'GRANTED' THEN consent.decision ELSE 'UNKNOWN' END,'UNKNOWN'),
 'consentRevision',COALESCE(consent.sequence,0)::text,'activeStreams',active_count,
 'policy',CASE WHEN policy.workspace_id IS NULL THEN NULL ELSE jsonb_build_object('version',policy.version,'notice',policy.notice,'allowed',policy.live_transcription_allowed,'selective',policy.selective_transcription_allowed,'providerId',policy.transcription_provider_id,'maxAgeSeconds',policy.transcription_max_age_seconds) END);
END $$;

CREATE FUNCTION public.vaartiva_transcription_context(sid uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE session public.meeting_media_sessions;
BEGIN
 SELECT * INTO session FROM public.meeting_media_sessions WHERE id=sid;
 IF NOT public.vaartiva_transcription_host(sid) THEN RAISE EXCEPTION 'Transcription unavailable' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('workspaceId',session.workspace_id,'meetingId',session.meeting_id,'sessionId',session.id,'roomName',session.room_name,'requested',session.transcription_requested,'revision',session.transcription_revision);
END $$;

CREATE FUNCTION public.vaartiva_transcription_deployment(w uuid) RETURNS public.transcription_deployments
    LANGUAGE sql STABLE
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT d FROM public.knowledge_governance_policies p
 JOIN public.transcription_deployments d ON d.id::text=p.approval_scope->'managedDeepgram'->>'deploymentId'
 WHERE p.workspace_id=w AND p.transcription_provider_id='deepgram' AND NOT p.selective_transcription_allowed
  AND p.approval_scope->'managedDeepgram'->'revoked'='false'::jsonb
  AND p.approval_scope->'liveTranscriptionAllowed'='true'::jsonb
  AND p.transcription_max_age_seconds BETWEEN 1 AND d.retention_seconds
  AND d.revoked_at IS NULL AND d.expires_at>statement_timestamp()
$$;

CREATE FUNCTION public.vaartiva_transcription_host(s uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT EXISTS(SELECT 1 FROM public.meeting_media_sessions session JOIN public.meetings m ON m.id=session.meeting_id
 JOIN public.workspaces w ON w.id=m.workspace_id AND w.closed_at IS NULL WHERE session.id=s AND session.ended_at IS NULL
 AND m.status='IN_PROGRESS' AND COALESCE(public.vaartiva_meeting_role(m.id)::text,'') IN ('HOST','CO_HOST'))
$$;

CREATE FUNCTION public.vaartiva_transcription_retention(batch integer) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE total integer; st record;
BEGIN
 IF batch IS NULL OR batch NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'Invalid batch' USING ERRCODE='22023'; END IF;
 -- Recovery also runs when a crashed worker never returns to reclaim its track.
 -- Unknown interruption boundaries are NULL, never fabricated from persistence time.
 FOR st IN SELECT s.id,s.track_id,s.retention_seconds FROM public.meeting_transcription_streams s
 WHERE s.stopped_at IS NULL AND s.lease_until<=clock_timestamp() ORDER BY s.lease_until,s.id FOR UPDATE SKIP LOCKED LIMIT batch LOOP
  UPDATE public.meeting_transcription_streams SET stopped_at=clock_timestamp(),provider_active=false WHERE id=st.id;
  INSERT INTO public.meeting_transcript_events(id,track_id,stream_id,kind,reason,request_digest,retain_until)
  VALUES(gen_random_uuid(),st.track_id,st.id,'GAP','WORKER_INTERRUPTED',repeat('0',64),clock_timestamp()+make_interval(secs=>st.retention_seconds)) ON CONFLICT DO NOTHING;
 END LOOP;
 DELETE FROM public.meeting_transcript_events WHERE id IN (
  SELECT e.id FROM public.meeting_transcript_events e WHERE (e.retain_until<=clock_timestamp() OR e.deleted_at IS NOT NULL)
  AND NOT EXISTS(SELECT 1 FROM public.retention_holds h WHERE h.category='TRANSCRIPT_CAPTURE' AND h.resource_id=e.id AND h.released_at IS NULL)
  ORDER BY e.retain_until,e.id FOR UPDATE SKIP LOCKED LIMIT batch);
 GET DIAGNOSTICS total=ROW_COUNT;
 IF total>0 THEN INSERT INTO public.retention_runs(category,policy_version,deleted_count) VALUES('TRANSCRIPT_CAPTURE','CAPTURE_POLICY_SNAPSHOT',total); END IF;
 RETURN total;
END $$;

CREATE FUNCTION public.vaartiva_transcription_status(mid uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE status jsonb; p public.knowledge_governance_policies; mode text; sid uuid; ready boolean; interruption text;
BEGIN
 status:=public.vaartiva_pre_managed_transcription_status(mid);
 SELECT policy.* INTO p FROM public.meeting_media_sessions s
 JOIN public.knowledge_governance_policies policy ON policy.workspace_id=s.workspace_id
 WHERE s.id=(status->>'sessionId')::uuid;
 IF NOT COALESCE(p.approval_scope ? 'managedDeepgram',false) THEN RETURN status; END IF;
 mode:=(public.vaartiva_transcription_deployment(p.workspace_id)).mode;
 sid:=(status->>'sessionId')::uuid;
 ready:=public.vaartiva_managed_room_consents(sid,p.version);
 status:=jsonb_set(status,'{policy,allowed}',to_jsonb(mode IS NOT NULL AND p.live_transcription_allowed));
 status:=jsonb_set(status,'{policy,notice}',to_jsonb(
  (p.approval_scope->'managedDeepgram'->>'notice') ||
  CASE WHEN p.saved_transcription_allowed
   THEN ' Finalized transcripts are saved for up to '||p.transcription_max_age_seconds||' seconds and are available to authorized meeting roles.'
   ELSE ' Captions are temporary and finalized text is not saved as a meeting transcript.' END));
 IF mode IS NULL OR NOT ready THEN
  status:=jsonb_set(status,'{activeStreams}','0'::jsonb);
 END IF;
 SELECT CASE WHEN e.reason='CAPACITY_LIMIT' THEN 'CAPACITY_LIMIT' ELSE 'TEMPORARILY_INTERRUPTED' END
 INTO interruption FROM public.meeting_transcript_events e JOIN public.meeting_audio_tracks t ON t.id=e.track_id
 WHERE t.session_id=sid AND e.kind='GAP' AND e.deleted_at IS NULL AND e.retain_until>clock_timestamp()
  AND e.reason IN ('CAPACITY_LIMIT','STT_PROVIDER_FAILURE','WORKER_INTERRUPTED','BACKPRESSURE')
  AND e.created_at>clock_timestamp()-interval '20 seconds' ORDER BY e.created_at DESC LIMIT 1;
 RETURN status||jsonb_build_object('managed',true,'managedMode',mode,'roomConsentReady',ready,'interruption',interruption);
END $$;

CREATE FUNCTION public.vaartiva_transcription_stream_matches(sid uuid, tid uuid, stream uuid, token uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT public.vaartiva_transcription_host(sid) AND EXISTS(SELECT 1 FROM public.meeting_transcription_streams s JOIN public.meeting_audio_tracks t ON t.id=s.track_id WHERE s.id=stream AND t.id=tid AND t.session_id=sid AND s.lease_token=token)
$$;

CREATE FUNCTION public.vaartiva_transition_publication(p uuid, expected text, decision text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE row public.knowledge_publications; member uuid; destination public.knowledge_scopes; event text;
BEGIN
 SELECT * INTO row FROM public.knowledge_publications WHERE id=p;
 -- Derivative-before-publication lock order also used by ingestion finalization.
 IF row.derivative_document_id IS NOT NULL THEN PERFORM id FROM public.knowledge_documents WHERE id=row.derivative_document_id FOR UPDATE; END IF;
 SELECT * INTO row FROM public.knowledge_publications WHERE id=p FOR UPDATE;
 SELECT m.id INTO member FROM public.workspace_members m WHERE m.workspace_id=row.workspace_id AND m.user_id=public.vaartiva_registered_user_id() AND m.removed_at IS NULL;
 IF row.id IS NULL OR member IS NULL OR NOT public.vaartiva_publication_authorized(row,member) THEN RAISE EXCEPTION 'Publication unavailable' USING ERRCODE='42501'; END IF;
 IF row.fingerprint<>expected THEN RAISE EXCEPTION 'Preview changed' USING ERRCODE='55000'; END IF;
 IF decision='WITHDRAWN' AND row.status='WITHDRAWN' THEN RETURN true; END IF;
 IF decision='IN_REVIEW' AND row.status='DRAFT' THEN event:='publication.review_requested';
 ELSIF decision IN ('APPROVED','REJECTED') AND row.status='IN_REVIEW' THEN
 IF NOT EXISTS(SELECT 1 FROM public.knowledge_documents d JOIN public.knowledge_document_versions v ON v.id=d.active_version_id WHERE d.id=row.source_document_id AND v.id=row.source_head_version_id AND v.published_run_id=row.source_head_run_id) THEN RAISE EXCEPTION 'Source changed during review' USING ERRCODE='55000'; END IF;
 event:=CASE decision WHEN 'APPROVED' THEN 'publication.approved' ELSE 'publication.rejected' END;
 ELSIF decision='WITHDRAWN' AND row.status NOT IN ('WITHDRAWN') THEN event:='publication.withdrawn';
 ELSE RAISE EXCEPTION 'Publication transition unavailable' USING ERRCODE='55000'; END IF;
 UPDATE public.knowledge_publications SET status=decision,
 reviewer_membership_id=CASE WHEN decision IN ('APPROVED','REJECTED') THEN member ELSE reviewer_membership_id END,
 reviewed_at=CASE WHEN decision IN ('APPROVED','REJECTED') THEN clock_timestamp() ELSE reviewed_at END,
 approved_fingerprint=CASE WHEN decision='APPROVED' THEN fingerprint ELSE approved_fingerprint END,
 withdrawn_at=CASE WHEN decision='WITHDRAWN' THEN clock_timestamp() ELSE withdrawn_at END,
 sanitized_text=CASE WHEN decision='WITHDRAWN' THEN '' ELSE sanitized_text END,redactions=CASE WHEN decision='WITHDRAWN' THEN '[]'::jsonb ELSE redactions END,
 lease_token=CASE WHEN decision='WITHDRAWN' THEN NULL ELSE lease_token END,lease_until=CASE WHEN decision='WITHDRAWN' THEN NULL ELSE lease_until END WHERE id=p;
 IF decision='WITHDRAWN' AND row.derivative_document_id IS NOT NULL AND NOT public.vaartiva_knowledge_held(row.derivative_document_id) THEN
 UPDATE public.knowledge_documents SET deleted_at=clock_timestamp(),title='Withdrawn publication' WHERE id=row.derivative_document_id AND deleted_at IS NULL;
 END IF;
 SELECT * INTO destination FROM public.knowledge_scopes WHERE id=row.destination_scope_id;
 PERFORM public.vaartiva_emit_activity(row.workspace_id,destination.meeting_id,NULL,public.vaartiva_registered_user_id(),event,'publication',p,CASE WHEN decision IN ('WITHDRAWN','IN_REVIEW') THEN NULL ELSE row.creator_membership_id END,'publication:'||p::text||':'||decision);
 INSERT INTO public.access_audits(workspace_id,actor_user_id,actor_membership_id,action,target_type,target_id,request_id,resulting_value)
 VALUES(row.workspace_id,public.vaartiva_registered_user_id(),member,event,'knowledge_publication',p,COALESCE(NULLIF(current_setting('vaartiva.request_id',true),'')::uuid,gen_random_uuid()),row.fingerprint);
 RETURN true;
END $$;

CREATE FUNCTION public.vaartiva_uuid_setting(p_name text) RETURNS uuid
    LANGUAGE plpgsql STABLE
    SET search_path TO 'pg_catalog', 'public'
    AS $_$
DECLARE v text;
BEGIN
  v := current_setting(p_name, true);
  IF v ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RETURN v::uuid;
  END IF;
  RETURN NULL;
END;
$_$;

CREATE FUNCTION public.vaartiva_verify_media_cleanup(p_session uuid, p_lease uuid) RETURNS boolean
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT EXISTS(SELECT 1 FROM public.meeting_media_cleanup c
    JOIN public.meeting_media_sessions s ON s.id=c.session_id
    WHERE c.session_id=p_session AND c.lease_token=p_lease
      AND c.status='PROCESSING' AND c.lease_until>CURRENT_TIMESTAMP
      AND s.ended_at IS NOT NULL AND s.room_name=c.room_name
      AND NOT EXISTS(SELECT 1 FROM public.meeting_media_sessions active
        WHERE active.room_name=c.room_name AND active.ended_at IS NULL))
$$;

CREATE FUNCTION public.vaartiva_verify_privacy_challenge(p_purpose text, p_hash text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $_$
DECLARE v_user uuid; v_session uuid;
BEGIN
  v_user := vaartiva_registered_user_id();
  v_session := vaartiva_uuid_setting('vaartiva.session_id');
  IF v_user IS NULL OR p_purpose NOT IN ('EXPORT','DELETE')
    OR p_hash !~ '^[a-f0-9]{64}$' THEN RETURN false; END IF;
  UPDATE privacy_challenges SET verified_at = CURRENT_TIMESTAMP
  WHERE id = (SELECT id FROM privacy_challenges WHERE user_id = v_user
    AND session_id = v_session AND purpose = p_purpose AND token_hash = p_hash
    AND expires_at > CURRENT_TIMESTAMP AND verified_at IS NULL AND consumed_at IS NULL
    ORDER BY created_at DESC LIMIT 1 FOR UPDATE);
  RETURN FOUND;
END;
$_$;

CREATE FUNCTION public.vaartiva_waiting_room_state(mid uuid) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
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

CREATE FUNCTION public.vaartiva_withdraw_pending_guest() RETURNS boolean
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  WITH withdrawn AS (
    UPDATE public.guest_identities
       SET status = 'REVOKED', revoked_at = CURRENT_TIMESTAMP
     WHERE id = public.vaartiva_guest_id()
       AND workspace_id = public.vaartiva_workspace_scope()
       AND meeting_id = public.vaartiva_meeting_scope()
       AND status = 'PENDING' AND expires_at > CURRENT_TIMESTAMP
    RETURNING id
  )
  SELECT EXISTS (SELECT 1 FROM withdrawn)
$$;

CREATE FUNCTION public.vaartiva_workspace_ai_history(w uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 PERFORM public.vaartiva_workspace_ai_member(w,true);
 RETURN jsonb_build_object('changes',COALESCE((SELECT jsonb_agg(page.entry ORDER BY page.occurred_at DESC,page.id DESC) FROM (
 SELECT a.id,a.occurred_at,jsonb_build_object('id',a.id,'actorUserId',a.actor_user_id,'occurredAt',a.occurred_at,
 'revision',(a.resulting_value::jsonb->>'revision')::integer,'version',a.resulting_value::jsonb->>'version',
 'changedFields',COALESCE((SELECT jsonb_agg(k ORDER BY k) FROM jsonb_object_keys(a.resulting_value::jsonb->'preferences') k
 WHERE a.previous_value::jsonb->'preferences'->k IS DISTINCT FROM a.resulting_value::jsonb->'preferences'->k),'[]'::jsonb)) AS entry
 FROM public.access_audits a WHERE a.workspace_id=w AND a.action='workspace.ai.updated' ORDER BY a.occurred_at DESC,a.id DESC LIMIT 20) page),'[]'::jsonb));
END $$;

CREATE FUNCTION public.vaartiva_workspace_ai_member(w uuid, manage boolean) RETURNS uuid
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE member uuid;
BEGIN
 SELECT m.id INTO member FROM public.workspace_members m JOIN public.workspaces s ON s.id=m.workspace_id AND s.closed_at IS NULL
 WHERE m.workspace_id=w AND public.vaartiva_workspace_scope()=w AND m.user_id=public.vaartiva_registered_user_id() AND m.removed_at IS NULL
 AND (s.type='ORGANIZATION' OR s.type='PERSONAL' AND m.role='OWNER') AND (NOT manage OR m.role='OWNER');
 IF member IS NULL THEN RAISE EXCEPTION 'Workspace settings unavailable' USING ERRCODE='42501'; END IF;
 RETURN member;
END $$;

CREATE FUNCTION public.vaartiva_workspace_ai_restrict() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF NEW.memory_max_age_seconds IS NOT NULL THEN
  UPDATE public.agent_memories SET expires_at=LEAST(expires_at,created_at+make_interval(secs=>NEW.memory_max_age_seconds)) WHERE workspace_id=NEW.workspace_id;
 END IF;
 IF NEW.transcript_max_age_seconds IS NOT NULL THEN
  UPDATE public.transcript_segment_revisions r SET retain_until=LEAST(r.retain_until,r.started_at+make_interval(secs=>NEW.transcript_max_age_seconds))
  WHERE r.segment_id IN(SELECT id FROM public.transcript_segments WHERE workspace_id=NEW.workspace_id);
 END IF;
 IF NEW.public_ai_max_age_seconds IS NOT NULL THEN
  UPDATE public.meeting_ai_interactions r SET retain_until=LEAST(r.retain_until,r.created_at+make_interval(secs=>NEW.public_ai_max_age_seconds))
  WHERE r.session_id IN(SELECT id FROM public.meeting_media_sessions WHERE workspace_id=NEW.workspace_id);
 END IF;
 IF NEW.version IS DISTINCT FROM OLD.version OR OLD.public_ai_allowed AND NOT NEW.public_ai_allowed
 OR OLD.transcript_ai_context_allowed AND NOT NEW.transcript_ai_context_allowed
 OR OLD.public_ai_voice_allowed AND NOT NEW.public_ai_voice_allowed
 OR OLD.keyword_activation_allowed AND NOT NEW.keyword_activation_allowed
 OR OLD.proactive_facilitation_allowed AND NOT NEW.proactive_facilitation_allowed THEN
  UPDATE public.meeting_ai_interactions r SET status='CANCELLED',
  response=CASE WHEN EXISTS(SELECT 1 FROM public.retention_holds h WHERE h.category='AI_INTERACTION' AND h.resource_id=r.id AND h.released_at IS NULL) THEN r.response ELSE NULL END,
  stream_segments=CASE WHEN EXISTS(SELECT 1 FROM public.retention_holds h WHERE h.category='AI_INTERACTION' AND h.resource_id=r.id AND h.released_at IS NULL) THEN r.stream_segments ELSE '[]'::jsonb END,
  audio_state=CASE WHEN r.voice_requested THEN 'CANCELLED' ELSE 'NONE' END,
  invalidated_at=COALESCE(r.invalidated_at,clock_timestamp()),updated_at=clock_timestamp()
  WHERE r.session_id IN(SELECT id FROM public.meeting_media_sessions WHERE workspace_id=NEW.workspace_id) AND r.status IN('QUEUED','GENERATING','SPEAKING')
  AND (NEW.version IS DISTINCT FROM OLD.version OR OLD.public_ai_allowed AND NOT NEW.public_ai_allowed
  OR OLD.transcript_ai_context_allowed AND NOT NEW.transcript_ai_context_allowed
  OR OLD.public_ai_voice_allowed AND NOT NEW.public_ai_voice_allowed AND r.voice_requested
  OR OLD.keyword_activation_allowed AND NOT NEW.keyword_activation_allowed AND r.invocation_kind='KEYWORD'
  OR OLD.proactive_facilitation_allowed AND NOT NEW.proactive_facilitation_allowed AND r.invocation_kind='PROACTIVE');
 END IF;
 -- Policy gates fence future permits/renewals. Do not claim that RTC sockets or
 -- already sent audio disappear synchronously with this database transaction.
 IF NOT NEW.public_ai_voice_allowed THEN
  UPDATE public.meeting_ai_sessions SET speech_enabled=false WHERE session_id IN(SELECT id FROM public.meeting_media_sessions WHERE workspace_id=NEW.workspace_id);
 END IF;
 IF NOT NEW.live_transcription_allowed THEN
  UPDATE public.meeting_media_sessions SET transcription_requested=false,transcription_revision=transcription_revision+1
  WHERE workspace_id=NEW.workspace_id AND transcription_requested;
 END IF;
 IF NOT NEW.keyword_activation_allowed OR NOT NEW.proactive_facilitation_allowed THEN
  UPDATE public.meeting_ai_sessions SET keyword_enabled=keyword_enabled AND NEW.keyword_activation_allowed,
  proactive_enabled=proactive_enabled AND NEW.proactive_facilitation_allowed,facilitation_revision=facilitation_revision+1
  WHERE session_id IN(SELECT id FROM public.meeting_media_sessions WHERE workspace_id=NEW.workspace_id)
  AND (keyword_enabled AND NOT NEW.keyword_activation_allowed OR proactive_enabled AND NOT NEW.proactive_facilitation_allowed);
 END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_workspace_file_guard() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 IF TG_TABLE_NAME='workspace_files' THEN
  IF (NEW.workspace_id,NEW.meeting_id,NEW.occurrence_id,NEW.uploader_membership_id,NEW.object_key,NEW.size_bytes,NEW.content_type,NEW.sha256,NEW.request_id,NEW.request_digest,NEW.expires_at,NEW.created_at) IS DISTINCT FROM
   (OLD.workspace_id,OLD.meeting_id,OLD.occurrence_id,OLD.uploader_membership_id,OLD.object_key,OLD.size_bytes,OLD.content_type,OLD.sha256,OLD.request_id,OLD.request_digest,OLD.expires_at,OLD.created_at) OR NEW.revision<>OLD.revision+1 THEN
   RAISE EXCEPTION 'File ownership and upload declaration are immutable' USING ERRCODE='23514';
  END IF;
  IF NEW.status<>OLD.status AND NOT ((OLD.status='PENDING' AND NEW.status IN ('UPLOADING','DELETING')) OR (OLD.status='UPLOADING' AND NEW.status IN ('READY','DELETING')) OR (OLD.status='READY' AND NEW.status='DELETING') OR (OLD.status='DELETING' AND NEW.status='DELETED')) THEN
   RAISE EXCEPTION 'Invalid file lifecycle' USING ERRCODE='23514';
  END IF;
  IF OLD.status='DELETED' OR (NEW.status='DELETING' AND public.vaartiva_workspace_file_held(NEW.id)) THEN
   RAISE EXCEPTION 'File deletion is held or complete' USING ERRCODE='23514';
  END IF;
 ELSIF TG_TABLE_NAME='file_comments' THEN
  IF (NEW.workspace_id,NEW.file_id,NEW.author_membership_id,NEW.request_id,NEW.request_digest,NEW.created_at) IS DISTINCT FROM
   (OLD.workspace_id,OLD.file_id,OLD.author_membership_id,OLD.request_id,OLD.request_digest,OLD.created_at) OR NEW.revision<>OLD.revision+1 OR OLD.deleted_at IS NOT NULL THEN
   RAISE EXCEPTION 'Invalid comment update' USING ERRCODE='23514';
  END IF;
 END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION public.vaartiva_workspace_file_held(f uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
 SELECT EXISTS(SELECT 1 FROM public.retention_holds WHERE category='WORKSPACE_FILE' AND resource_id=f AND released_at IS NULL)
$$;

CREATE FUNCTION public.vaartiva_workspace_has_members(p_workspace uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT current_setting('vaartiva.purpose', true) = 'workspace_create'
    AND p_workspace = public.vaartiva_workspace_scope()
    AND EXISTS (SELECT 1 FROM public.workspace_members WHERE workspace_id = p_workspace)
$$;

CREATE FUNCTION public.vaartiva_workspace_openai_readiness(w uuid, deployment uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
 PERFORM public.vaartiva_workspace_ai_member(w,false);
 RETURN (
  SELECT jsonb_build_object('model',d.model,'proactive',
   p.approval_scope->'proactiveFacilitationAllowed'='true'::jsonb,'speechModel',
   CASE WHEN g.speech_allowed AND p.approval_scope->'publicAiVoiceAllowed'='true'::jsonb
    THEN d.speech_model ELSE NULL END)
  FROM public.assistant_provider_deployments d
  JOIN public.assistant_provider_grants g ON g.deployment_id=d.id
  JOIN public.knowledge_governance_policies p ON p.workspace_id=g.workspace_id
  WHERE d.id=deployment AND g.workspace_id=w AND d.revoked_at IS NULL
  AND g.revoked_at IS NULL AND d.expires_at>statement_timestamp()
  AND p.approval_reference=g.policy_reference AND p.public_ai_provider_id='openai'
  AND p.approval_scope->'publicAiAllowed'='true'::jsonb
 );
END $$;

CREATE FUNCTION public.vaartiva_workspace_scope() RETURNS uuid
    LANGUAGE sql STABLE
    SET search_path TO 'pg_catalog', 'public'
    AS $$
  SELECT public.vaartiva_uuid_setting('vaartiva.workspace_id')
$$;

CREATE TRIGGER access_audits_append_only BEFORE DELETE OR UPDATE ON public.access_audits FOR EACH ROW EXECUTE FUNCTION public.prevent_access_audit_mutation();

CREATE TRIGGER account_deletion_requests_set_updated_at BEFORE UPDATE ON public.account_deletion_requests FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER action_connection_revoked AFTER UPDATE OF status, authorization_revision ON public.integration_connections FOR EACH ROW EXECUTE FUNCTION public.vaartiva_action_revoked();

CREATE TRIGGER action_execution_guard BEFORE INSERT OR UPDATE ON public.connector_action_executions FOR EACH ROW EXECUTE FUNCTION public.vaartiva_action_execution_guard();

CREATE TRIGGER action_proposal_deleted BEFORE DELETE ON public.connector_action_proposals FOR EACH ROW EXECUTE FUNCTION public.vaartiva_action_revoked();

CREATE TRIGGER action_proposal_invalidated AFTER UPDATE OF status ON public.connector_action_proposals FOR EACH ROW EXECUTE FUNCTION public.vaartiva_action_revoked();

CREATE TRIGGER activity_agenda AFTER INSERT OR UPDATE ON public.agenda_items FOR EACH ROW EXECUTE FUNCTION public.vaartiva_collaboration_activity_trigger();

CREATE TRIGGER activity_comment AFTER INSERT ON public.file_comments FOR EACH ROW EXECUTE FUNCTION public.vaartiva_collaboration_activity_trigger();

CREATE TRIGGER activity_decision AFTER INSERT OR UPDATE ON public.meeting_decisions FOR EACH ROW EXECUTE FUNCTION public.vaartiva_collaboration_activity_trigger();

CREATE TRIGGER activity_file AFTER INSERT OR UPDATE ON public.workspace_files FOR EACH ROW EXECUTE FUNCTION public.vaartiva_collaboration_activity_trigger();

CREATE TRIGGER activity_knowledge_shared AFTER INSERT OR UPDATE ON public.knowledge_access_grants FOR EACH ROW EXECUTE FUNCTION public.vaartiva_collaboration_activity_trigger();

CREATE TRIGGER activity_meeting_invitation AFTER INSERT ON public.meeting_participants FOR EACH ROW EXECUTE FUNCTION public.vaartiva_collaboration_activity_trigger();

CREATE TRIGGER activity_member AFTER INSERT OR UPDATE ON public.workspace_members FOR EACH ROW EXECUTE FUNCTION public.vaartiva_collaboration_activity_trigger();

CREATE TRIGGER activity_mention AFTER INSERT ON public.comment_mentions FOR EACH ROW EXECUTE FUNCTION public.vaartiva_collaboration_activity_trigger();

CREATE TRIGGER activity_poll AFTER INSERT OR UPDATE ON public.meeting_polls FOR EACH ROW EXECUTE FUNCTION public.vaartiva_collaboration_activity_trigger();

CREATE TRIGGER activity_task AFTER INSERT OR UPDATE ON public.workspace_tasks FOR EACH ROW EXECUTE FUNCTION public.vaartiva_collaboration_activity_trigger();

CREATE TRIGGER activity_workspace_invitation AFTER INSERT OR UPDATE ON public.workspace_invitations FOR EACH ROW EXECUTE FUNCTION public.vaartiva_collaboration_activity_trigger();

CREATE TRIGGER admission_requests_occurrence_scope BEFORE INSERT OR UPDATE OF occurrence_id ON public.admission_requests FOR EACH ROW EXECUTE FUNCTION public.vaartiva_require_occurrence_scope();

CREATE TRIGGER admission_requests_set_updated_at BEFORE UPDATE ON public.admission_requests FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER admission_requests_transition_guard BEFORE INSERT OR UPDATE ON public.admission_requests FOR EACH ROW EXECUTE FUNCTION public.vaartiva_admission_transition_guard();

CREATE TRIGGER agenda_items_set_updated_at BEFORE UPDATE ON public.agenda_items FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER agent_document_invalidate AFTER DELETE OR UPDATE ON public.knowledge_documents FOR EACH ROW EXECUTE FUNCTION public.vaartiva_agent_invalidate();

CREATE TRIGGER agent_grant_invalidate AFTER DELETE OR UPDATE ON public.knowledge_access_grants FOR EACH ROW EXECUTE FUNCTION public.vaartiva_agent_invalidate();

CREATE TRIGGER agent_meeting_invalidate AFTER DELETE OR UPDATE ON public.meetings FOR EACH ROW EXECUTE FUNCTION public.vaartiva_agent_invalidate();

CREATE TRIGGER agent_membership_invalidate AFTER DELETE OR UPDATE ON public.workspace_members FOR EACH ROW EXECUTE FUNCTION public.vaartiva_agent_invalidate();

CREATE TRIGGER agent_scope_invalidate AFTER DELETE OR UPDATE ON public.knowledge_scopes FOR EACH ROW EXECUTE FUNCTION public.vaartiva_agent_invalidate();

CREATE TRIGGER agent_user_invalidate AFTER UPDATE OF lifecycle_state ON public.users FOR EACH ROW EXECUTE FUNCTION public.vaartiva_agent_user_invalidate();

CREATE TRIGGER agent_version_invalidate AFTER DELETE OR UPDATE ON public.knowledge_document_versions FOR EACH ROW EXECUTE FUNCTION public.vaartiva_agent_invalidate();

CREATE TRIGGER ai_clear_incomplete AFTER UPDATE OF status ON public.meeting_ai_interactions FOR EACH ROW EXECUTE FUNCTION public.vaartiva_ai_clear_incomplete();

CREATE TRIGGER ai_context_policy_guard BEFORE UPDATE ON public.knowledge_governance_policies FOR EACH ROW EXECUTE FUNCTION public.vaartiva_ai_context_policy_guard();

CREATE TRIGGER ai_context_revoked AFTER INSERT ON public.meeting_processing_consents FOR EACH ROW EXECUTE FUNCTION public.vaartiva_ai_context_revoked();

CREATE TRIGGER ai_policy_metadata BEFORE INSERT OR UPDATE ON public.knowledge_governance_policies FOR EACH ROW EXECUTE FUNCTION public.vaartiva_ai_policy_metadata();

CREATE TRIGGER ai_source_deleted AFTER UPDATE OF deleted_at ON public.knowledge_documents FOR EACH ROW EXECUTE FUNCTION public.vaartiva_ai_source_deleted();

CREATE TRIGGER ai_turn_transition BEFORE UPDATE ON public.meeting_ai_interactions FOR EACH ROW EXECUTE FUNCTION public.vaartiva_ai_transition();

CREATE TRIGGER ai_voice_end AFTER UPDATE OF ended_at ON public.meeting_media_sessions FOR EACH ROW EXECUTE FUNCTION public.vaartiva_ai_voice_end();

CREATE TRIGGER ai_voice_policy_guard BEFORE UPDATE ON public.knowledge_governance_policies FOR EACH ROW EXECUTE FUNCTION public.vaartiva_ai_voice_policy_guard();

CREATE TRIGGER ai_voice_session_stop AFTER UPDATE ON public.meeting_ai_sessions FOR EACH ROW EXECUTE FUNCTION public.vaartiva_ai_voice_session_stop();

CREATE TRIGGER assistant_provider_settle AFTER UPDATE OF status ON public.meeting_ai_interactions FOR EACH ROW WHEN (((old.status)::text IS DISTINCT FROM (new.status)::text)) EXECUTE FUNCTION public.vaartiva_settle_openai_turn();

CREATE TRIGGER auth_accounts_password_audit AFTER UPDATE OF password ON public.auth_accounts FOR EACH ROW EXECUTE FUNCTION public.record_authentication_change();

CREATE TRIGGER auth_accounts_set_updated_at BEFORE UPDATE ON public.auth_accounts FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER auth_sessions_active_account BEFORE INSERT OR UPDATE OF user_id ON public.auth_sessions FOR EACH ROW EXECUTE FUNCTION public.prevent_disabled_account_session();

CREATE TRIGGER auth_sessions_create_audit AFTER INSERT ON public.auth_sessions FOR EACH ROW EXECUTE FUNCTION public.record_authentication_change();

CREATE TRIGGER auth_sessions_revoke_audit AFTER DELETE ON public.auth_sessions FOR EACH ROW EXECUTE FUNCTION public.record_authentication_change();

CREATE TRIGGER auth_sessions_set_updated_at BEFORE UPDATE ON public.auth_sessions FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER auth_verifications_set_updated_at BEFORE UPDATE ON public.auth_verifications FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER caption_finalized AFTER INSERT ON public.meeting_transcript_events FOR EACH ROW EXECUTE FUNCTION public.vaartiva_caption_finalized();

CREATE TRIGGER caption_stream_stopped AFTER UPDATE OF stopped_at ON public.meeting_transcription_streams FOR EACH ROW EXECUTE FUNCTION public.vaartiva_caption_stream_stopped();

CREATE TRIGGER capture_retention_restricted AFTER UPDATE OF transcription_max_age_seconds ON public.knowledge_governance_policies FOR EACH ROW EXECUTE FUNCTION public.vaartiva_capture_retention_restricted();

CREATE TRIGGER checkpoint_generation BEFORE UPDATE ON public.agent_executions FOR EACH ROW EXECUTE FUNCTION public.vaartiva_checkpoint_generation();

CREATE TRIGGER collaborative_document_states_set_updated_at BEFORE UPDATE ON public.collaborative_document_states FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER collaborative_documents_generation_guard BEFORE UPDATE ON public.collaborative_documents FOR EACH ROW EXECUTE FUNCTION public.vaartiva_document_generation_guard();

CREATE TRIGGER collaborative_documents_set_updated_at BEFORE UPDATE ON public.collaborative_documents FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER comment_mentions_scope BEFORE INSERT ON public.comment_mentions FOR EACH ROW EXECUTE FUNCTION public.vaartiva_mention_scope_guard();

CREATE TRIGGER connector_account_closed AFTER UPDATE OF lifecycle_state ON public.users FOR EACH ROW EXECUTE FUNCTION public.vaartiva_connector_account_closed();

CREATE TRIGGER connector_attempt_guard BEFORE UPDATE ON public.integration_authorization_attempts FOR EACH ROW EXECUTE FUNCTION public.vaartiva_connector_attempt_guard();

CREATE TRIGGER connector_connection_creation BEFORE INSERT OR UPDATE ON public.integration_connections FOR EACH ROW EXECUTE FUNCTION public.vaartiva_connector_creation_guard();

CREATE TRIGGER connector_connection_guard BEFORE UPDATE ON public.integration_connections FOR EACH ROW EXECUTE FUNCTION public.vaartiva_connector_guard();

CREATE TRIGGER connector_membership_removed AFTER UPDATE OF removed_at ON public.workspace_members FOR EACH ROW EXECUTE FUNCTION public.vaartiva_connector_membership_removed();

CREATE TRIGGER connector_proposal_created_at BEFORE INSERT ON public.connector_action_proposals FOR EACH ROW EXECUTE FUNCTION public.vaartiva_proposal_created_at();

CREATE TRIGGER connector_proposal_creation BEFORE INSERT ON public.connector_action_proposals FOR EACH ROW EXECUTE FUNCTION public.vaartiva_connector_creation_guard();

CREATE TRIGGER connector_proposal_guard BEFORE UPDATE ON public.connector_action_proposals FOR EACH ROW EXECUTE FUNCTION public.vaartiva_connector_guard();

CREATE TRIGGER connector_sync_revoked AFTER UPDATE OF status, authorization_revision ON public.integration_connections FOR EACH ROW EXECUTE FUNCTION public.vaartiva_connector_sync_revoked();

CREATE TRIGGER data_export_requests_set_updated_at BEFORE UPDATE ON public.data_export_requests FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER delegation_guard BEFORE INSERT OR UPDATE ON public.agent_delegations FOR EACH ROW EXECUTE FUNCTION public.vaartiva_delegation_guard();

CREATE TRIGGER delegation_revoked AFTER UPDATE ON public.agent_delegations FOR EACH ROW EXECUTE FUNCTION public.vaartiva_agent_authority_revoked();

CREATE TRIGGER drive_import_connection_revoked AFTER UPDATE OF status, authorization_revision ON public.integration_connections FOR EACH ROW EXECUTE FUNCTION public.vaartiva_drive_connection_revoked();

CREATE TRIGGER embedding_ingestion AFTER UPDATE OF status ON public.knowledge_ingestion_runs FOR EACH ROW EXECUTE FUNCTION public.vaartiva_embedding_ingestion_trigger();

CREATE TRIGGER embedding_run_cleanup AFTER UPDATE OF status ON public.knowledge_ingestion_runs FOR EACH ROW EXECUTE FUNCTION public.vaartiva_embedding_run_cleanup();

CREATE TRIGGER facilitation_policy_guard BEFORE UPDATE ON public.knowledge_governance_policies FOR EACH ROW EXECUTE FUNCTION public.vaartiva_facilitation_policy_guard();

CREATE TRIGGER facilitation_revoked AFTER INSERT ON public.meeting_processing_consents FOR EACH ROW EXECUTE FUNCTION public.vaartiva_facilitation_revoked();

CREATE TRIGGER file_comments_guard BEFORE UPDATE ON public.file_comments FOR EACH ROW EXECUTE FUNCTION public.vaartiva_workspace_file_guard();

CREATE TRIGGER file_comments_updated BEFORE UPDATE ON public.file_comments FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER governance_version_guard BEFORE UPDATE ON public.knowledge_governance_policies FOR EACH ROW EXECUTE FUNCTION public.vaartiva_governance_version_guard();

CREATE TRIGGER guest_identities_occurrence_scope BEFORE INSERT OR UPDATE OF occurrence_id ON public.guest_identities FOR EACH ROW EXECUTE FUNCTION public.vaartiva_require_occurrence_scope();

CREATE CONSTRAINT TRIGGER guest_identities_require_roster AFTER INSERT OR UPDATE ON public.guest_identities DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.require_admitted_guest_roster();

CREATE TRIGGER guest_identities_set_updated_at BEFORE UPDATE ON public.guest_identities FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER guest_identities_transition_guard BEFORE INSERT OR UPDATE ON public.guest_identities FOR EACH ROW EXECUTE FUNCTION public.guard_guest_identity_transition();

CREATE TRIGGER guest_invitations_set_updated_at BEFORE UPDATE ON public.guest_invitations FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER guest_invitations_transition_guard BEFORE INSERT OR UPDATE ON public.guest_invitations FOR EACH ROW EXECUTE FUNCTION public.guard_guest_invitation_transition();

CREATE TRIGGER import_document_deletion AFTER UPDATE OF deleted_at ON public.knowledge_documents FOR EACH ROW EXECUTE FUNCTION public.vaartiva_import_document_deleted();

CREATE TRIGGER import_proposal_cleanup BEFORE DELETE ON public.connector_document_imports FOR EACH ROW EXECUTE FUNCTION public.vaartiva_import_proposals_deleted();

CREATE TRIGGER instance_stopped AFTER UPDATE OF status ON public.meeting_agent_instances FOR EACH ROW EXECUTE FUNCTION public.vaartiva_agent_authority_revoked();

CREATE TRIGGER keyword_phrase_policy_guard BEFORE UPDATE ON public.knowledge_governance_policies FOR EACH ROW EXECUTE FUNCTION public.vaartiva_keyword_phrase_policy_guard();

CREATE TRIGGER knowledge_account_lifecycle BEFORE UPDATE ON public.users FOR EACH ROW EXECUTE FUNCTION public.vaartiva_knowledge_account_lifecycle();

CREATE TRIGGER knowledge_delete_guard BEFORE UPDATE ON public.knowledge_documents FOR EACH ROW EXECUTE FUNCTION public.vaartiva_knowledge_delete_guard();

CREATE TRIGGER knowledge_documents_updated BEFORE UPDATE ON public.knowledge_documents FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER knowledge_hold_guard BEFORE INSERT OR UPDATE ON public.retention_holds FOR EACH ROW EXECUTE FUNCTION public.vaartiva_knowledge_hold_guard();

CREATE TRIGGER knowledge_publication_guard BEFORE UPDATE ON public.knowledge_publications FOR EACH ROW EXECUTE FUNCTION public.vaartiva_publication_guard();

CREATE TRIGGER knowledge_version_guard BEFORE INSERT OR UPDATE ON public.knowledge_document_versions FOR EACH ROW EXECUTE FUNCTION public.vaartiva_knowledge_version_guard();

CREATE TRIGGER meeting_admission_hand_departure AFTER UPDATE OF status ON public.admission_requests FOR EACH ROW EXECUTE FUNCTION public.vaartiva_clear_departed_hand();

CREATE TRIGGER meeting_agendas_set_updated_at BEFORE UPDATE ON public.meeting_agendas FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER meeting_agent_deleted BEFORE DELETE ON public.meeting_agent_instances FOR EACH ROW EXECUTE FUNCTION public.vaartiva_meeting_agent_deleted();

CREATE TRIGGER meeting_ai_end AFTER UPDATE OF ended_at ON public.meeting_media_sessions FOR EACH ROW EXECUTE FUNCTION public.vaartiva_ai_end();

CREATE TRIGGER meeting_decisions_integrity BEFORE INSERT OR UPDATE ON public.meeting_decisions FOR EACH ROW EXECUTE FUNCTION public.vaartiva_decision_integrity();

CREATE TRIGGER meeting_decisions_lifecycle BEFORE UPDATE ON public.meeting_decisions FOR EACH ROW EXECUTE FUNCTION public.vaartiva_decision_lifecycle_guard();

CREATE TRIGGER meeting_decisions_updated BEFORE UPDATE ON public.meeting_decisions FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER meeting_guest_hand_departure AFTER UPDATE OF status ON public.guest_identities FOR EACH ROW EXECUTE FUNCTION public.vaartiva_clear_departed_hand();

CREATE TRIGGER meeting_hands_end AFTER UPDATE OF ended_at ON public.meeting_media_sessions FOR EACH ROW EXECUTE FUNCTION public.vaartiva_end_meeting_hands();

CREATE TRIGGER meeting_lifecycle_record AFTER INSERT OR UPDATE ON public.meetings FOR EACH ROW EXECUTE FUNCTION public.vaartiva_record_meeting_lifecycle();

CREATE TRIGGER meeting_media_lifecycle_record AFTER INSERT OR UPDATE OF ended_at ON public.meeting_media_sessions FOR EACH ROW EXECUTE FUNCTION public.vaartiva_record_meeting_lifecycle();

CREATE TRIGGER meeting_media_sessions_occurrence_scope BEFORE INSERT OR UPDATE OF occurrence_id ON public.meeting_media_sessions FOR EACH ROW EXECUTE FUNCTION public.vaartiva_require_occurrence_scope();

CREATE TRIGGER meeting_occurrence_lifecycle_record AFTER UPDATE ON public.meeting_occurrences FOR EACH ROW EXECUTE FUNCTION public.vaartiva_record_meeting_lifecycle();

CREATE TRIGGER meeting_occurrences_version_bump BEFORE UPDATE ON public.meeting_occurrences FOR EACH ROW EXECUTE FUNCTION public.vaartiva_schedule_version_bump();

CREATE TRIGGER meeting_participants_guest_guard BEFORE INSERT OR UPDATE OF workspace_id, meeting_id, workspace_member_id, guest_identity_id, role ON public.meeting_participants FOR EACH ROW EXECUTE FUNCTION public.require_admitted_guest_participant();

CREATE TRIGGER meeting_participants_must_be_active_member BEFORE INSERT OR UPDATE OF workspace_id, workspace_member_id ON public.meeting_participants FOR EACH ROW EXECUTE FUNCTION public.require_active_meeting_membership();

CREATE TRIGGER meeting_participants_set_updated_at BEFORE UPDATE ON public.meeting_participants FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER meeting_polls_integrity BEFORE UPDATE ON public.meeting_polls FOR EACH ROW EXECUTE FUNCTION public.vaartiva_poll_integrity();

CREATE TRIGGER meeting_polls_updated BEFORE UPDATE ON public.meeting_polls FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER meeting_schedule_lifecycle_record AFTER INSERT OR UPDATE ON public.meeting_schedules FOR EACH ROW EXECUTE FUNCTION public.vaartiva_record_meeting_lifecycle();

CREATE TRIGGER meeting_schedules_version_bump BEFORE UPDATE ON public.meeting_schedules FOR EACH ROW EXECUTE FUNCTION public.vaartiva_schedule_version_bump();

CREATE TRIGGER meeting_transcription_end AFTER UPDATE OF ended_at ON public.meeting_media_sessions FOR EACH ROW EXECUTE FUNCTION public.vaartiva_stop_meeting_transcription();

CREATE TRIGGER meetings_bump_version BEFORE UPDATE ON public.meetings FOR EACH ROW EXECUTE FUNCTION public.vaartiva_bump_meeting_version();

CREATE TRIGGER meetings_close_polls AFTER UPDATE ON public.meetings FOR EACH ROW EXECUTE FUNCTION public.vaartiva_close_scope_polls();

CREATE TRIGGER meetings_creator_must_be_active_member BEFORE INSERT OR UPDATE OF workspace_id, created_by_membership_id ON public.meetings FOR EACH ROW EXECUTE FUNCTION public.require_active_meeting_membership();

CREATE TRIGGER meetings_set_updated_at BEFORE UPDATE ON public.meetings FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER memory_source_changed AFTER UPDATE OF active_version_id ON public.knowledge_documents FOR EACH ROW EXECUTE FUNCTION public.vaartiva_memory_source_changed();

CREATE TRIGGER notes_search_immutable BEFORE UPDATE ON public.document_versions FOR EACH ROW EXECUTE FUNCTION public.vaartiva_notes_search_immutable();

CREATE TRIGGER notification_account_cleanup AFTER UPDATE OF lifecycle_state ON public.users FOR EACH ROW EXECUTE FUNCTION public.vaartiva_notification_account_cleanup();

CREATE TRIGGER notification_read_guard BEFORE UPDATE ON public.user_notifications FOR EACH ROW EXECUTE FUNCTION public.vaartiva_notification_read_guard();

CREATE TRIGGER occurrences_close_polls AFTER UPDATE ON public.meeting_occurrences FOR EACH ROW EXECUTE FUNCTION public.vaartiva_close_scope_polls();

CREATE CONSTRAINT TRIGGER poll_ballots_complete AFTER INSERT ON public.poll_ballots DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.vaartiva_ballot_complete();

CREATE TRIGGER poll_ballots_guard BEFORE INSERT ON public.poll_ballots FOR EACH ROW EXECUTE FUNCTION public.vaartiva_ballot_guard();

CREATE TRIGGER poll_options_integrity BEFORE INSERT OR DELETE ON public.poll_options FOR EACH ROW EXECUTE FUNCTION public.vaartiva_poll_integrity();

CREATE TRIGGER private_conversation_purge BEFORE DELETE OR UPDATE OF deleted_at ON public.private_assistant_conversations FOR EACH ROW EXECUTE FUNCTION public.vaartiva_private_conversation_purge();

CREATE TRIGGER private_document_invalidate AFTER DELETE OR UPDATE ON public.knowledge_documents FOR EACH ROW EXECUTE FUNCTION public.vaartiva_private_sources_invalidate();

CREATE TRIGGER private_grant_invalidate AFTER DELETE OR UPDATE ON public.knowledge_access_grants FOR EACH ROW EXECUTE FUNCTION public.vaartiva_private_sources_invalidate();

CREATE TRIGGER private_keyword_revoked AFTER INSERT ON public.meeting_processing_consents FOR EACH ROW EXECUTE FUNCTION public.vaartiva_private_keyword_revoked();

CREATE TRIGGER private_meeting_invalidate AFTER DELETE OR UPDATE ON public.meetings FOR EACH ROW EXECUTE FUNCTION public.vaartiva_private_sources_invalidate();

CREATE TRIGGER private_membership_invalidate AFTER DELETE OR UPDATE ON public.workspace_members FOR EACH ROW EXECUTE FUNCTION public.vaartiva_private_sources_invalidate();

CREATE TRIGGER private_scope_invalidate AFTER DELETE OR UPDATE ON public.knowledge_scopes FOR EACH ROW EXECUTE FUNCTION public.vaartiva_private_sources_invalidate();

CREATE TRIGGER private_user_closed AFTER UPDATE OF lifecycle_state ON public.users FOR EACH ROW EXECUTE FUNCTION public.vaartiva_private_user_closed();

CREATE TRIGGER private_version_invalidate AFTER DELETE OR UPDATE ON public.knowledge_document_versions FOR EACH ROW EXECUTE FUNCTION public.vaartiva_private_sources_invalidate();

CREATE TRIGGER processing_consent_immutable BEFORE DELETE OR UPDATE ON public.meeting_processing_consents FOR EACH ROW EXECUTE FUNCTION public.vaartiva_consent_immutable();

CREATE TRIGGER productivity_drive_scope_deleted BEFORE DELETE ON public.knowledge_scopes FOR EACH ROW EXECUTE FUNCTION public.vaartiva_drive_scope_deleted();

CREATE TRIGGER productivity_notes_deleted BEFORE DELETE ON public.document_versions FOR EACH ROW EXECUTE FUNCTION public.vaartiva_productivity_source_deleted();

CREATE TRIGGER productivity_summary_deleted BEFORE DELETE ON public.agent_executions FOR EACH ROW EXECUTE FUNCTION public.vaartiva_productivity_source_deleted();

CREATE TRIGGER productivity_task_deleted BEFORE DELETE ON public.workspace_tasks FOR EACH ROW EXECUTE FUNCTION public.vaartiva_productivity_source_deleted();

CREATE TRIGGER public_ai_policy_guard BEFORE UPDATE ON public.knowledge_governance_policies FOR EACH ROW EXECUTE FUNCTION public.vaartiva_public_ai_policy_guard();

CREATE TRIGGER publication_derivative_deleted AFTER UPDATE OF deleted_at ON public.knowledge_documents FOR EACH ROW EXECUTE FUNCTION public.vaartiva_publication_derivative_deleted();

CREATE TRIGGER publication_hold_released AFTER UPDATE OF released_at ON public.retention_holds FOR EACH ROW EXECUTE FUNCTION public.vaartiva_publication_hold_released();

CREATE TRIGGER publication_ready AFTER UPDATE OF active_version_id ON public.knowledge_documents FOR EACH ROW EXECUTE FUNCTION public.vaartiva_publication_ready();

CREATE TRIGGER publication_source_deleted AFTER UPDATE OF deleted_at ON public.knowledge_documents FOR EACH ROW EXECUTE FUNCTION public.vaartiva_publication_source_deleted();

CREATE TRIGGER publication_version_failed AFTER UPDATE OF status ON public.knowledge_document_versions FOR EACH ROW EXECUTE FUNCTION public.vaartiva_publication_version_failed();

CREATE TRIGGER publication_withdrawal_cleanup AFTER UPDATE OF status ON public.knowledge_publications FOR EACH ROW EXECUTE FUNCTION public.vaartiva_publication_withdrawal_cleanup();

CREATE TRIGGER published_document_guard BEFORE UPDATE ON public.knowledge_documents FOR EACH ROW EXECUTE FUNCTION public.vaartiva_published_document_guard();

CREATE TRIGGER purge_stopped_caption_finals AFTER UPDATE OF stopped_at ON public.meeting_transcription_streams FOR EACH ROW EXECUTE FUNCTION public.vaartiva_purge_stopped_caption_finals();

CREATE TRIGGER record_knowledge_deletion AFTER UPDATE OF deleted_at ON public.knowledge_documents FOR EACH ROW EXECUTE FUNCTION public.vaartiva_record_knowledge_deletion();

CREATE TRIGGER retention_file_hold_guard BEFORE INSERT OR UPDATE ON public.retention_holds FOR EACH ROW EXECUTE FUNCTION public.vaartiva_file_hold_guard();

CREATE TRIGGER security_events_append_only BEFORE DELETE OR UPDATE ON public.security_events FOR EACH ROW EXECUTE FUNCTION public.prevent_security_event_mutation();

CREATE TRIGGER sync_scope_identity BEFORE UPDATE ON public.connector_sync_scopes FOR EACH ROW EXECUTE FUNCTION public.vaartiva_sync_scope_identity();

CREATE TRIGGER transcript_admission_lock BEFORE INSERT OR UPDATE ON public.admission_requests FOR EACH ROW EXECUTE FUNCTION public.vaartiva_transcript_participant_lock();

CREATE TRIGGER transcript_consent_invalidated AFTER INSERT ON public.meeting_processing_consents FOR EACH ROW EXECUTE FUNCTION public.vaartiva_transcript_invalidate();

CREATE TRIGGER transcript_guest_lock BEFORE INSERT OR UPDATE ON public.guest_identities FOR EACH ROW EXECUTE FUNCTION public.vaartiva_transcript_participant_lock();

CREATE TRIGGER transcript_indexing_invalidated AFTER UPDATE OF requested ON public.meeting_knowledge_indexing FOR EACH ROW EXECUTE FUNCTION public.vaartiva_transcript_invalidate();

CREATE TRIGGER transcript_policy_changed AFTER UPDATE ON public.knowledge_governance_policies FOR EACH ROW EXECUTE FUNCTION public.vaartiva_transcript_policy_changed();

CREATE TRIGGER transcript_publication_guard BEFORE INSERT ON public.knowledge_publications FOR EACH ROW EXECUTE FUNCTION public.vaartiva_transcript_publication_guard();

CREATE TRIGGER transcript_roster_lock BEFORE INSERT OR DELETE OR UPDATE ON public.meeting_participants FOR EACH ROW EXECUTE FUNCTION public.vaartiva_transcript_participant_lock();

CREATE TRIGGER users_clear_deleted_reset_tokens AFTER UPDATE OF lifecycle_state ON public.users FOR EACH ROW WHEN (((old.lifecycle_state IS DISTINCT FROM new.lifecycle_state) AND (new.lifecycle_state = 'DELETED'::text))) EXECUTE FUNCTION public.vaartiva_clear_deleted_reset_tokens();

CREATE TRIGGER users_no_implicit_reactivation BEFORE UPDATE OF lifecycle_state ON public.users FOR EACH ROW EXECUTE FUNCTION public.prevent_account_reactivation();

CREATE TRIGGER users_registration_audit AFTER INSERT ON public.users FOR EACH ROW EXECUTE FUNCTION public.record_authentication_change();

CREATE TRIGGER users_set_updated_at BEFORE UPDATE ON public.users FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER workspace_ai_restrict AFTER UPDATE ON public.knowledge_governance_policies FOR EACH ROW EXECUTE FUNCTION public.vaartiva_workspace_ai_restrict();

CREATE TRIGGER workspace_files_guard BEFORE UPDATE ON public.workspace_files FOR EACH ROW EXECUTE FUNCTION public.vaartiva_workspace_file_guard();

CREATE TRIGGER workspace_files_updated BEFORE UPDATE ON public.workspace_files FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER workspace_invitations_guard BEFORE INSERT OR UPDATE ON public.workspace_invitations FOR EACH ROW EXECUTE FUNCTION public.guard_workspace_invitation();

CREATE TRIGGER workspace_invitations_set_updated_at BEFORE UPDATE ON public.workspace_invitations FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER workspace_members_lock_scope BEFORE INSERT OR DELETE OR UPDATE ON public.workspace_members FOR EACH ROW EXECUTE FUNCTION public.lock_workspace_membership_scope();

CREATE TRIGGER workspace_members_no_delete BEFORE DELETE ON public.workspace_members FOR EACH ROW EXECUTE FUNCTION public.prevent_workspace_membership_delete();

CREATE TRIGGER workspace_members_personal_guard BEFORE INSERT OR UPDATE OF workspace_id, user_id, role, removed_at ON public.workspace_members FOR EACH ROW EXECUTE FUNCTION public.enforce_personal_workspace_membership();

CREATE CONSTRAINT TRIGGER workspace_members_require_active_owner AFTER INSERT OR DELETE OR UPDATE ON public.workspace_members DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.require_active_workspace_owner();

CREATE TRIGGER workspace_members_set_updated_at BEFORE UPDATE ON public.workspace_members FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER workspace_tasks_integrity BEFORE INSERT OR UPDATE ON public.workspace_tasks FOR EACH ROW EXECUTE FUNCTION public.vaartiva_task_integrity();

CREATE TRIGGER workspace_tasks_updated BEFORE UPDATE ON public.workspace_tasks FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE CONSTRAINT TRIGGER workspaces_require_active_owner AFTER INSERT OR DELETE OR UPDATE ON public.workspaces DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.require_active_workspace_owner();

CREATE TRIGGER workspaces_set_updated_at BEFORE UPDATE ON public.workspaces FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER workspaces_type_immutable BEFORE UPDATE OF type ON public.workspaces FOR EACH ROW EXECUTE FUNCTION public.prevent_workspace_type_change();

ALTER TABLE public.access_audits ENABLE ROW LEVEL SECURITY;

CREATE POLICY access_audits_create ON public.access_audits FOR INSERT TO vaartiva_app WITH CHECK ((((actor_user_id = public.vaartiva_registered_user_id()) AND (public.vaartiva_active_membership(workspace_id) IS NOT NULL)) OR ((actor_guest_id = public.vaartiva_guest_id()) AND (meeting_id = public.vaartiva_meeting_scope()) AND (workspace_id = public.vaartiva_workspace_scope())) OR ((actor_guest_id IS NOT NULL) AND public.vaartiva_token_guest(actor_guest_id) AND (EXISTS ( SELECT 1
   FROM public.guest_identities g
  WHERE ((g.id = access_audits.actor_guest_id) AND (g.meeting_id = g.meeting_id) AND (g.workspace_id = g.workspace_id)))))));

CREATE POLICY access_audits_read ON public.access_audits FOR SELECT TO vaartiva_app USING ((((actor_user_id = public.vaartiva_registered_user_id()) AND (public.vaartiva_active_membership(workspace_id) IS NOT NULL)) OR ((actor_guest_id = public.vaartiva_guest_id()) AND (meeting_id = public.vaartiva_meeting_scope())) OR ((actor_guest_id IS NOT NULL) AND public.vaartiva_token_guest(actor_guest_id))));

ALTER TABLE public.account_deletion_requests ENABLE ROW LEVEL SECURITY;

CREATE POLICY action_execution_owner ON public.connector_action_executions TO vaartiva_app USING (((owner_id = public.vaartiva_registered_user_id()) AND (workspace_id = public.vaartiva_workspace_scope()) AND (public.vaartiva_active_membership(workspace_id) IS NOT NULL))) WITH CHECK (((owner_id = public.vaartiva_registered_user_id()) AND (workspace_id = public.vaartiva_workspace_scope()) AND (public.vaartiva_active_membership(workspace_id) IS NOT NULL)));

CREATE POLICY activity_read ON public.collaboration_activities FOR SELECT TO vaartiva_app USING (public.vaartiva_can_read_activity(id));

ALTER TABLE public.admission_requests ENABLE ROW LEVEL SECURITY;

CREATE POLICY admission_requests_audit ON public.access_audits FOR INSERT TO vaartiva_app WITH CHECK (((actor_user_id = public.vaartiva_registered_user_id()) AND (actor_guest_id IS NULL) AND (action = ANY (ARRAY['admission.requested'::text, 'admission.cancelled'::text, 'admission.expired'::text])) AND (target_type = 'admission_request'::text) AND (meeting_id IS NOT NULL) AND (EXISTS ( SELECT 1
   FROM public.admission_requests a
  WHERE ((a.id = access_audits.target_id) AND (a.user_id = access_audits.actor_user_id) AND (a.meeting_id = access_audits.meeting_id) AND (a.workspace_id = access_audits.workspace_id))))));

CREATE POLICY admission_requests_audit_read ON public.access_audits FOR SELECT TO vaartiva_app USING (((actor_user_id = public.vaartiva_registered_user_id()) AND (action ~~ 'admission.%'::text) AND (target_type = 'admission_request'::text) AND (meeting_id IS NOT NULL) AND (EXISTS ( SELECT 1
   FROM public.admission_requests a
  WHERE ((a.id = access_audits.target_id) AND (a.user_id = access_audits.actor_user_id) AND (a.meeting_id = access_audits.meeting_id) AND (a.workspace_id = access_audits.workspace_id))))));

CREATE POLICY admission_requests_change ON public.admission_requests FOR UPDATE TO vaartiva_app USING ((public.vaartiva_can_manage_meeting(meeting_id) OR ((user_id = public.vaartiva_registered_user_id()) AND (status = ANY (ARRAY['PENDING'::public.guest_admission_status, 'ADMITTED'::public.guest_admission_status]))))) WITH CHECK ((public.vaartiva_can_manage_meeting(meeting_id) OR ((user_id = public.vaartiva_registered_user_id()) AND (status = ANY (ARRAY['CANCELLED'::public.guest_admission_status, 'EXPIRED'::public.guest_admission_status])))));

CREATE POLICY admission_requests_create ON public.admission_requests FOR INSERT TO vaartiva_app WITH CHECK (((status = 'PENDING'::public.guest_admission_status) AND (user_id = public.vaartiva_registered_user_id()) AND public.vaartiva_join_invitation_matches(meeting_id) AND (expires_at > CURRENT_TIMESTAMP) AND (decided_at IS NULL) AND (decided_by_membership_id IS NULL) AND (NOT (occurrence_id IS DISTINCT FROM public.vaartiva_joinable_occurrence(meeting_id))) AND ((NOT public.vaartiva_has_schedule(meeting_id)) OR (occurrence_id IS NOT NULL))));

CREATE POLICY admission_requests_read ON public.admission_requests FOR SELECT TO vaartiva_app USING (((user_id = public.vaartiva_registered_user_id()) OR public.vaartiva_can_manage_meeting(meeting_id)));

ALTER TABLE public.agenda_items ENABLE ROW LEVEL SECURITY;

CREATE POLICY agenda_items_change ON public.agenda_items FOR UPDATE TO vaartiva_app USING (public.vaartiva_can_manage_agenda(meeting_id)) WITH CHECK (public.vaartiva_can_manage_agenda(meeting_id));

CREATE POLICY agenda_items_create ON public.agenda_items FOR INSERT TO vaartiva_app WITH CHECK ((public.vaartiva_can_manage_agenda(meeting_id) AND (EXISTS ( SELECT 1
   FROM public.workspace_members wm
  WHERE ((wm.id = agenda_items.creator_membership_id) AND (wm.workspace_id = agenda_items.workspace_id) AND (wm.user_id = public.vaartiva_registered_user_id()) AND (wm.removed_at IS NULL))))));

CREATE POLICY agenda_items_read ON public.agenda_items FOR SELECT TO vaartiva_app USING ((EXISTS ( SELECT 1
   FROM public.meeting_agendas a
  WHERE ((a.id = agenda_items.agenda_id) AND public.vaartiva_can_read_agenda_scope(a.meeting_id, a.occurrence_id)))));

CREATE POLICY agenda_items_remove ON public.agenda_items FOR DELETE TO vaartiva_app USING (public.vaartiva_can_manage_agenda(meeting_id));

ALTER TABLE public.agent_delegations ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.agent_executions ENABLE ROW LEVEL SECURITY;

CREATE POLICY agent_executions_owner ON public.agent_executions TO vaartiva_app USING (public.vaartiva_agent_access(workspace_id, requester_id, session_id, meeting_id)) WITH CHECK (public.vaartiva_agent_access(workspace_id, requester_id, session_id, meeting_id));

ALTER TABLE public.agent_memories ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.agent_memory_preferences ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.agent_memory_sources ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.ai_deployment_authorizations ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.assistant_provider_deployments ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.assistant_provider_grants ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.assistant_provider_reservations ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.collaboration_activities ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.collaborative_document_states ENABLE ROW LEVEL SECURITY;

CREATE POLICY collaborative_document_states_change ON public.collaborative_document_states FOR UPDATE TO vaartiva_app USING ((EXISTS ( SELECT 1
   FROM public.collaborative_documents d
  WHERE ((d.id = collaborative_document_states.document_id) AND public.vaartiva_can_edit_collaborative_document(d.meeting_id))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.collaborative_documents d
  WHERE ((d.id = collaborative_document_states.document_id) AND public.vaartiva_can_edit_collaborative_document(d.meeting_id)))));

CREATE POLICY collaborative_document_states_create ON public.collaborative_document_states FOR INSERT TO vaartiva_app WITH CHECK ((EXISTS ( SELECT 1
   FROM public.collaborative_documents d
  WHERE ((d.id = collaborative_document_states.document_id) AND public.vaartiva_can_edit_collaborative_document(d.meeting_id)))));

CREATE POLICY collaborative_document_states_read ON public.collaborative_document_states FOR SELECT TO vaartiva_app USING ((EXISTS ( SELECT 1
   FROM public.collaborative_documents d
  WHERE ((d.id = collaborative_document_states.document_id) AND public.vaartiva_can_read_agenda_scope(d.meeting_id, d.occurrence_id)))));

ALTER TABLE public.collaborative_documents ENABLE ROW LEVEL SECURITY;

CREATE POLICY collaborative_documents_change ON public.collaborative_documents FOR UPDATE TO vaartiva_app USING (public.vaartiva_can_edit_collaborative_document(meeting_id)) WITH CHECK (public.vaartiva_can_edit_collaborative_document(meeting_id));

CREATE POLICY collaborative_documents_create ON public.collaborative_documents FOR INSERT TO vaartiva_app WITH CHECK (public.vaartiva_can_read_agenda_scope(meeting_id, occurrence_id));

CREATE POLICY collaborative_documents_read ON public.collaborative_documents FOR SELECT TO vaartiva_app USING (public.vaartiva_can_read_agenda_scope(meeting_id, occurrence_id));

ALTER TABLE public.comment_mentions ENABLE ROW LEVEL SECURITY;

CREATE POLICY comment_mentions_create ON public.comment_mentions FOR INSERT TO vaartiva_app WITH CHECK (public.vaartiva_can_manage_file_comment(comment_id));

CREATE POLICY comment_mentions_read ON public.comment_mentions FOR SELECT TO vaartiva_app USING ((EXISTS ( SELECT 1
   FROM public.file_comments c
  WHERE ((c.id = comment_mentions.comment_id) AND (c.deleted_at IS NULL) AND public.vaartiva_can_read_workspace_file(c.file_id)))));

CREATE POLICY comment_mentions_remove ON public.comment_mentions FOR DELETE TO vaartiva_app USING (public.vaartiva_can_manage_file_comment(comment_id));

CREATE POLICY comment_mentions_seen ON public.comment_mentions FOR UPDATE TO vaartiva_app USING ((EXISTS ( SELECT 1
   FROM public.workspace_members wm
  WHERE ((wm.id = comment_mentions.membership_id) AND (wm.user_id = public.vaartiva_registered_user_id()) AND (wm.removed_at IS NULL))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.workspace_members wm
  WHERE ((wm.id = comment_mentions.membership_id) AND (wm.user_id = public.vaartiva_registered_user_id()) AND (wm.removed_at IS NULL)))));

ALTER TABLE public.connector_action_executions ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.connector_action_proposals ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.connector_document_imports ENABLE ROW LEVEL SECURITY;

CREATE POLICY connector_import_owner ON public.connector_document_imports TO vaartiva_app USING (((owner_id = public.vaartiva_registered_user_id()) AND (workspace_id = public.vaartiva_workspace_scope()) AND (public.vaartiva_active_membership(workspace_id) IS NOT NULL))) WITH CHECK (((owner_id = public.vaartiva_registered_user_id()) AND (workspace_id = public.vaartiva_workspace_scope()) AND (EXISTS ( SELECT 1
   FROM (public.knowledge_documents d
     JOIN public.knowledge_scopes k ON ((k.id = d.scope_id)))
  WHERE ((d.id = connector_document_imports.document_id) AND (k.id = connector_document_imports.scope_id) AND (k.workspace_id = connector_document_imports.workspace_id) AND ((k.visibility)::text = 'PRIVATE'::text) AND public.vaartiva_knowledge_access(k.id, 'write'::text))))));

CREATE POLICY connector_owner ON public.connector_action_proposals TO vaartiva_app USING (((owner_id = public.vaartiva_registered_user_id()) AND (workspace_id = public.vaartiva_workspace_scope()) AND (public.vaartiva_active_membership(workspace_id) IS NOT NULL))) WITH CHECK (((owner_id = public.vaartiva_registered_user_id()) AND (workspace_id = public.vaartiva_workspace_scope()) AND (public.vaartiva_active_membership(workspace_id) IS NOT NULL)));

CREATE POLICY connector_owner ON public.integration_authorization_attempts TO vaartiva_app USING (((owner_id = public.vaartiva_registered_user_id()) AND (session_id = public.vaartiva_uuid_setting('vaartiva.session_id'::text)) AND (workspace_id = public.vaartiva_workspace_scope()) AND (public.vaartiva_active_membership(workspace_id) IS NOT NULL))) WITH CHECK (((owner_id = public.vaartiva_registered_user_id()) AND (workspace_id = public.vaartiva_workspace_scope()) AND (public.vaartiva_active_membership(workspace_id) IS NOT NULL)));

CREATE POLICY connector_owner ON public.integration_connections TO vaartiva_app USING (((owner_id = public.vaartiva_registered_user_id()) AND (workspace_id = public.vaartiva_workspace_scope()) AND (public.vaartiva_active_membership(workspace_id) IS NOT NULL))) WITH CHECK (((owner_id = public.vaartiva_registered_user_id()) AND (workspace_id = public.vaartiva_workspace_scope()) AND (public.vaartiva_active_membership(workspace_id) IS NOT NULL)));

ALTER TABLE public.connector_sync_records ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.connector_sync_scopes ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.connector_webhook_inbox ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.data_export_requests ENABLE ROW LEVEL SECURITY;

CREATE POLICY data_export_requests_create ON public.data_export_requests FOR INSERT TO vaartiva_app WITH CHECK (((user_id = public.vaartiva_registered_user_id()) AND (status = 'REQUESTED'::text) AND (attempt_count = 0) AND (started_at IS NULL) AND (completed_at IS NULL) AND (expires_at IS NULL) AND (artifact_size IS NULL) AND (checksum IS NULL) AND (lease_token IS NULL) AND (lease_until IS NULL) AND (cleanup_verified_at IS NULL) AND (failure_code IS NULL) AND (object_keys = ARRAY[object_key])));

CREATE POLICY data_export_requests_read ON public.data_export_requests FOR SELECT TO vaartiva_app USING ((user_id = public.vaartiva_registered_user_id()));

CREATE POLICY delegation_owner ON public.agent_delegations TO vaartiva_app USING (((owner_id = public.vaartiva_registered_user_id()) AND public.vaartiva_meeting_agent_access(workspace_id, meeting_id, occurrence_id))) WITH CHECK (((owner_id = public.vaartiva_registered_user_id()) AND public.vaartiva_meeting_agent_access(workspace_id, meeting_id, occurrence_id) AND (EXISTS ( SELECT 1
   FROM public.meeting_agent_instances a
  WHERE ((a.id = agent_delegations.agent_instance_id) AND (a.owner_id = a.owner_id) AND (a.workspace_id = a.workspace_id) AND (a.meeting_id = a.meeting_id) AND (NOT (a.occurrence_id IS DISTINCT FROM a.occurrence_id)) AND (a.visibility <> 'PUBLIC'::text) AND (a.status = 'AVAILABLE'::text))))));

CREATE POLICY deletion_operation_read ON public.knowledge_deletion_operations FOR SELECT TO vaartiva_app USING (public.vaartiva_deletion_access(id));

ALTER TABLE public.document_recoveries ENABLE ROW LEVEL SECURITY;

CREATE POLICY document_recoveries_create ON public.document_recoveries FOR INSERT TO vaartiva_app WITH CHECK ((EXISTS ( SELECT 1
   FROM public.collaborative_documents d
  WHERE ((d.id = document_recoveries.document_id) AND public.vaartiva_can_manage_agenda(d.meeting_id)))));

CREATE POLICY document_recoveries_read ON public.document_recoveries FOR SELECT TO vaartiva_app USING ((EXISTS ( SELECT 1
   FROM public.collaborative_documents d
  WHERE ((d.id = document_recoveries.document_id) AND (public.vaartiva_meeting_role(d.meeting_id) = ANY (ARRAY['HOST'::public.meeting_participant_role, 'CO_HOST'::public.meeting_participant_role]))))));

ALTER TABLE public.document_versions ENABLE ROW LEVEL SECURITY;

CREATE POLICY document_versions_create ON public.document_versions FOR INSERT TO vaartiva_app WITH CHECK ((EXISTS ( SELECT 1
   FROM public.collaborative_documents d
  WHERE ((d.id = document_versions.document_id) AND public.vaartiva_can_edit_collaborative_document(d.meeting_id)))));

CREATE POLICY document_versions_read ON public.document_versions FOR SELECT TO vaartiva_app USING ((EXISTS ( SELECT 1
   FROM public.collaborative_documents d
  WHERE ((d.id = document_versions.document_id) AND (public.vaartiva_meeting_role(d.meeting_id) = ANY (ARRAY['HOST'::public.meeting_participant_role, 'CO_HOST'::public.meeting_participant_role, 'PARTICIPANT'::public.meeting_participant_role]))))));

CREATE POLICY embedding_approval_read ON public.embedding_processing_approvals FOR SELECT TO vaartiva_app USING (public.vaartiva_knowledge_version_access(version_id));

CREATE POLICY embedding_config_read ON public.embedding_configurations FOR SELECT TO vaartiva_app USING ((enabled AND (public.vaartiva_registered_user_id() IS NOT NULL)));

ALTER TABLE public.embedding_configurations ENABLE ROW LEVEL SECURITY;

CREATE POLICY embedding_job_read ON public.knowledge_embedding_jobs FOR SELECT TO vaartiva_app USING (public.vaartiva_knowledge_run_access(run_id));

ALTER TABLE public.embedding_processing_approvals ENABLE ROW LEVEL SECURITY;

CREATE POLICY embedding_query_approval_read ON public.embedding_query_approvals FOR SELECT TO vaartiva_app USING (((user_id = public.vaartiva_registered_user_id()) AND (public.vaartiva_active_membership(workspace_id) IS NOT NULL)));

ALTER TABLE public.embedding_query_approvals ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.embedding_usage ENABLE ROW LEVEL SECURITY;

CREATE POLICY embedding_usage_read ON public.embedding_usage FOR SELECT TO vaartiva_app USING ((public.vaartiva_active_membership(workspace_id) = ANY (ARRAY['OWNER'::public.workspace_role, 'ADMIN'::public.workspace_role])));

CREATE POLICY embedding_vector_read ON public.knowledge_embeddings FOR SELECT TO vaartiva_app USING ((public.vaartiva_knowledge_run_access(run_id) AND public.vaartiva_embedding_eligible(run_id, (configuration_id)::text)));

ALTER TABLE public.embedding_workspace_policies ENABLE ROW LEVEL SECURITY;

CREATE POLICY embedding_workspace_read ON public.embedding_workspace_policies FOR SELECT TO vaartiva_app USING ((public.vaartiva_active_membership(workspace_id) = ANY (ARRAY['OWNER'::public.workspace_role, 'ADMIN'::public.workspace_role])));

CREATE POLICY facilitator_recipient ON public.facilitator_suggestions TO vaartiva_app USING (public.vaartiva_private_assistant_access(workspace_id, recipient_id, meeting_id)) WITH CHECK (public.vaartiva_private_assistant_access(workspace_id, recipient_id, meeting_id));

ALTER TABLE public.facilitator_suggestions ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.file_comments ENABLE ROW LEVEL SECURITY;

CREATE POLICY file_comments_change ON public.file_comments FOR UPDATE TO vaartiva_app USING (public.vaartiva_can_manage_file_comment(id)) WITH CHECK (public.vaartiva_can_read_workspace_file(file_id));

CREATE POLICY file_comments_create ON public.file_comments FOR INSERT TO vaartiva_app WITH CHECK ((public.vaartiva_can_read_workspace_file(file_id) AND (revision = 1) AND (deleted_at IS NULL) AND (EXISTS ( SELECT 1
   FROM public.workspace_members wm
  WHERE ((wm.id = file_comments.author_membership_id) AND (wm.user_id = public.vaartiva_registered_user_id()) AND (wm.removed_at IS NULL))))));

CREATE POLICY file_comments_read ON public.file_comments FOR SELECT TO vaartiva_app USING (public.vaartiva_can_read_workspace_file(file_id));

CREATE POLICY governance_policy_read ON public.knowledge_governance_policies FOR SELECT TO vaartiva_app USING ((EXISTS ( SELECT 1
   FROM (public.workspace_members m
     JOIN public.workspaces w ON ((w.id = m.workspace_id)))
  WHERE ((m.workspace_id = knowledge_governance_policies.workspace_id) AND (m.user_id = public.vaartiva_registered_user_id()) AND (m.removed_at IS NULL) AND (w.closed_at IS NULL)))));

ALTER TABLE public.guest_identities ENABLE ROW LEVEL SECURITY;

CREATE POLICY guest_identities_change ON public.guest_identities FOR UPDATE TO vaartiva_app USING (public.vaartiva_can_manage_meeting(meeting_id)) WITH CHECK (public.vaartiva_can_manage_meeting(meeting_id));

CREATE POLICY guest_identities_create ON public.guest_identities FOR INSERT TO vaartiva_app WITH CHECK (((current_setting('vaartiva.purpose'::text, true) = 'guest_redeem'::text) AND (status = 'PENDING'::public.guest_admission_status) AND (expires_at > CURRENT_TIMESTAMP) AND public.vaartiva_guest_issuer_authorized() AND (NOT (occurrence_id IS DISTINCT FROM public.vaartiva_joinable_occurrence(meeting_id))) AND ((NOT public.vaartiva_has_schedule(meeting_id)) OR (occurrence_id IS NOT NULL)) AND (EXISTS ( SELECT 1
   FROM public.guest_invitations gi
  WHERE ((gi.id = guest_identities.invitation_id) AND (gi.workspace_id = guest_identities.workspace_id) AND (gi.meeting_id = guest_identities.meeting_id) AND (gi.token_hash = public.vaartiva_token_digest()) AND (gi.redeemed_at IS NULL) AND (gi.revoked_at IS NULL) AND (gi.expires_at > CURRENT_TIMESTAMP))))));

CREATE POLICY guest_identities_read ON public.guest_identities FOR SELECT TO vaartiva_app USING ((public.vaartiva_can_manage_meeting(meeting_id) OR ((id = public.vaartiva_guest_id()) AND (meeting_id = public.vaartiva_meeting_scope()) AND (workspace_id = public.vaartiva_workspace_scope())) OR public.vaartiva_token_guest(id) OR ((current_setting('vaartiva.purpose'::text, true) = 'guest_redeem'::text) AND ((id)::text = current_setting('vaartiva.bootstrap_guest_id'::text, true)) AND (EXISTS ( SELECT 1
   FROM public.guest_invitations gi
  WHERE ((gi.id = guest_identities.invitation_id) AND (gi.token_hash = public.vaartiva_token_digest())))))));

ALTER TABLE public.guest_invitations ENABLE ROW LEVEL SECURITY;

CREATE POLICY guest_invitations_change ON public.guest_invitations FOR UPDATE TO vaartiva_app USING ((public.vaartiva_can_manage_meeting(meeting_id) OR ((current_setting('vaartiva.purpose'::text, true) = 'guest_redeem'::text) AND (token_hash = public.vaartiva_token_digest())))) WITH CHECK ((public.vaartiva_can_manage_meeting(meeting_id) OR ((current_setting('vaartiva.purpose'::text, true) = 'guest_redeem'::text) AND (token_hash = public.vaartiva_token_digest()) AND (redeemed_at IS NOT NULL) AND (revoked_at IS NULL) AND (EXISTS ( SELECT 1
   FROM (public.guest_identities g
     JOIN public.guest_sessions s ON ((s.guest_id = g.id)))
  WHERE ((g.invitation_id = guest_invitations.id) AND (s.revoked_at IS NULL)))))));

CREATE POLICY guest_invitations_create ON public.guest_invitations FOR INSERT TO vaartiva_app WITH CHECK (((redeemed_at IS NULL) AND (revoked_at IS NULL) AND public.vaartiva_can_manage_meeting(meeting_id) AND (EXISTS ( SELECT 1
   FROM public.workspace_members actor
  WHERE ((actor.id = guest_invitations.issued_by_membership_id) AND (actor.workspace_id = actor.workspace_id) AND (actor.user_id = public.vaartiva_registered_user_id()) AND (actor.removed_at IS NULL))))));

CREATE POLICY guest_invitations_read ON public.guest_invitations FOR SELECT TO vaartiva_app USING ((public.vaartiva_can_manage_meeting(meeting_id) OR (token_hash = public.vaartiva_token_digest())));

ALTER TABLE public.guest_sessions ENABLE ROW LEVEL SECURITY;

CREATE POLICY guest_sessions_create ON public.guest_sessions FOR INSERT TO vaartiva_app WITH CHECK (((current_setting('vaartiva.purpose'::text, true) = 'guest_redeem'::text) AND public.vaartiva_token_guest(guest_id) AND (expires_at > CURRENT_TIMESTAMP) AND (revoked_at IS NULL)));

CREATE POLICY guest_sessions_read ON public.guest_sessions FOR SELECT TO vaartiva_app USING ((((current_setting('vaartiva.purpose'::text, true) = 'guest_verify'::text) AND (token_hash = public.vaartiva_token_digest())) OR ((guest_id = public.vaartiva_guest_id()) AND ((id)::text = current_setting('vaartiva.session_id'::text, true))) OR public.vaartiva_token_guest(guest_id)));

CREATE POLICY guest_sessions_revoke ON public.guest_sessions FOR UPDATE TO vaartiva_app USING (((guest_id = public.vaartiva_guest_id()) AND ((id)::text = current_setting('vaartiva.session_id'::text, true)) AND (revoked_at IS NULL) AND (expires_at > CURRENT_TIMESTAMP))) WITH CHECK (((guest_id = public.vaartiva_guest_id()) AND ((id)::text = current_setting('vaartiva.session_id'::text, true)) AND (revoked_at IS NOT NULL)));

CREATE POLICY indexing_read ON public.meeting_knowledge_indexing FOR SELECT TO vaartiva_app USING ((public.vaartiva_meeting_role(meeting_id) IS NOT NULL));

ALTER TABLE public.integration_authorization_attempts ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.integration_connections ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.knowledge_access_grants ENABLE ROW LEVEL SECURITY;

CREATE POLICY knowledge_chunk_read ON public.knowledge_chunks FOR SELECT TO vaartiva_app USING ((public.vaartiva_knowledge_run_access(run_id) AND (EXISTS ( SELECT 1
   FROM public.knowledge_ingestion_runs r
  WHERE ((r.id = knowledge_chunks.run_id) AND ((r.status)::text = 'READY'::text))))));

ALTER TABLE public.knowledge_chunks ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.knowledge_deletion_operations ENABLE ROW LEVEL SECURITY;

CREATE POLICY knowledge_document_change ON public.knowledge_documents FOR UPDATE TO vaartiva_app USING (public.vaartiva_knowledge_document_access(id, 'manage'::text)) WITH CHECK (public.vaartiva_knowledge_access(scope_id, 'manage'::text));

CREATE POLICY knowledge_document_create ON public.knowledge_documents FOR INSERT TO vaartiva_app WITH CHECK ((public.vaartiva_knowledge_access(scope_id, 'write'::text) AND (deleted_at IS NULL) AND (active_version_id IS NULL) AND (next_number = 1)));

CREATE POLICY knowledge_document_read ON public.knowledge_documents FOR SELECT TO vaartiva_app USING (((deleted_at IS NULL) AND public.vaartiva_knowledge_access(scope_id, 'read'::text) AND public.vaartiva_publication_document_visible(id, 'read'::text) AND public.vaartiva_transcript_document_eligible(id) AND public.vaartiva_import_document_current(id)));

ALTER TABLE public.knowledge_document_versions ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.knowledge_documents ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.knowledge_embedding_jobs ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.knowledge_embeddings ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.knowledge_governance_policies ENABLE ROW LEVEL SECURITY;

CREATE POLICY knowledge_grant_change ON public.knowledge_access_grants FOR UPDATE TO vaartiva_app USING (public.vaartiva_knowledge_access(scope_id, 'manage'::text)) WITH CHECK (public.vaartiva_knowledge_access(scope_id, 'manage'::text));

CREATE POLICY knowledge_grant_create ON public.knowledge_access_grants FOR INSERT TO vaartiva_app WITH CHECK ((public.vaartiva_knowledge_access(scope_id, 'manage'::text) AND (EXISTS ( SELECT 1
   FROM public.knowledge_scopes s
  WHERE ((s.id = knowledge_access_grants.scope_id) AND ((s.visibility)::text = 'PRIVATE'::text)))) AND (EXISTS ( SELECT 1
   FROM public.workspace_members m
  WHERE ((m.id = knowledge_access_grants.membership_id) AND (m.removed_at IS NULL))))));

CREATE POLICY knowledge_grant_delete ON public.knowledge_access_grants FOR DELETE TO vaartiva_app USING (public.vaartiva_knowledge_access(scope_id, 'manage'::text));

CREATE POLICY knowledge_grant_read ON public.knowledge_access_grants FOR SELECT TO vaartiva_app USING ((public.vaartiva_knowledge_access(scope_id, 'manage'::text) OR (membership_id IN ( SELECT workspace_members.id
   FROM public.workspace_members
  WHERE ((workspace_members.user_id = public.vaartiva_registered_user_id()) AND (workspace_members.removed_at IS NULL))))));

ALTER TABLE public.knowledge_ingestion_runs ENABLE ROW LEVEL SECURITY;

CREATE POLICY knowledge_publication_create ON public.knowledge_publications FOR INSERT TO vaartiva_app WITH CHECK ((((status)::text = 'DRAFT'::text) AND (derivative_document_id IS NULL) AND (derivative_version_id IS NULL) AND (reviewer_membership_id IS NULL) AND (approved_fingerprint IS NULL) AND (reviewed_at IS NULL) AND (published_at IS NULL) AND (withdrawn_at IS NULL) AND (lease_token IS NULL) AND (lease_until IS NULL) AND (attempts = 0) AND (failure_code IS NULL) AND public.vaartiva_can_create_publication(knowledge_publications.*)));

CREATE POLICY knowledge_publication_read ON public.knowledge_publications FOR SELECT TO vaartiva_app USING (public.vaartiva_can_read_publication_row(knowledge_publications.*));

ALTER TABLE public.knowledge_publications ENABLE ROW LEVEL SECURITY;

CREATE POLICY knowledge_run_read ON public.knowledge_ingestion_runs FOR SELECT TO vaartiva_app USING (public.vaartiva_knowledge_version_access(version_id));

CREATE POLICY knowledge_scope_create ON public.knowledge_scopes FOR INSERT TO vaartiva_app WITH CHECK ((EXISTS ( SELECT 1
   FROM (public.workspace_members m
     JOIN public.workspaces w ON ((w.id = m.workspace_id)))
  WHERE ((m.id = knowledge_scopes.owner_membership_id) AND (m.workspace_id = knowledge_scopes.workspace_id) AND (m.user_id = public.vaartiva_registered_user_id()) AND (m.removed_at IS NULL) AND (w.closed_at IS NULL) AND (((knowledge_scopes.visibility)::text = 'PRIVATE'::text) OR (((knowledge_scopes.visibility)::text = 'ORGANIZATION'::text) AND (w.type = 'ORGANIZATION'::public.workspace_type) AND (m.role = ANY (ARRAY['OWNER'::public.workspace_role, 'ADMIN'::public.workspace_role]))) OR (((knowledge_scopes.visibility)::text = 'MEETING'::text) AND (public.vaartiva_meeting_role(knowledge_scopes.meeting_id) = ANY (ARRAY['HOST'::public.meeting_participant_role, 'CO_HOST'::public.meeting_participant_role]))))))));

CREATE POLICY knowledge_scope_read ON public.knowledge_scopes FOR SELECT TO vaartiva_app USING ((public.vaartiva_knowledge_access(id, 'read'::text) OR (((visibility)::text = 'PRIVATE'::text) AND (EXISTS ( SELECT 1
   FROM (public.workspace_members m
     JOIN public.workspaces w ON ((w.id = m.workspace_id)))
  WHERE ((m.id = knowledge_scopes.owner_membership_id) AND (m.user_id = public.vaartiva_registered_user_id()) AND (m.removed_at IS NULL) AND (w.closed_at IS NULL))))) OR (((visibility)::text = 'ORGANIZATION'::text) AND public.vaartiva_can_read_task_scope(workspace_id, NULL::uuid)) OR (((visibility)::text = 'MEETING'::text) AND public.vaartiva_can_read_task_scope(workspace_id, meeting_id))));

ALTER TABLE public.knowledge_scopes ENABLE ROW LEVEL SECURITY;

CREATE POLICY knowledge_version_create ON public.knowledge_document_versions FOR INSERT TO vaartiva_app WITH CHECK ((public.vaartiva_knowledge_document_access(document_id, 'write'::text) AND (uploader_user_id = public.vaartiva_registered_user_id()) AND ((status)::text = 'UPLOAD_PENDING'::text) AND ((scan_status)::text = 'PENDING'::text) AND (published_run_id IS NULL) AND (cleaned_at IS NULL) AND (staging_cleaned_at IS NULL) AND (cleanup_lease IS NULL) AND (cleanup_until IS NULL) AND (cleanup_attempts = 0)));

CREATE POLICY knowledge_version_read ON public.knowledge_document_versions FOR SELECT TO vaartiva_app USING ((public.vaartiva_knowledge_document_access(document_id, 'read'::text) AND public.vaartiva_transcript_version_eligible(id)));

CREATE POLICY media_token_audit_insert ON public.access_audits FOR INSERT TO vaartiva_app WITH CHECK (((action = 'media.token.issued'::text) AND (target_type = 'meeting_media_session'::text) AND (meeting_id IS NOT NULL) AND (((actor_user_id = public.vaartiva_registered_user_id()) AND (actor_guest_id IS NULL)) OR ((actor_guest_id = public.vaartiva_guest_id()) AND (actor_user_id IS NULL))) AND (EXISTS ( SELECT 1
   FROM public.vaartiva_media_credential_state(access_audits.meeting_id) s(session_id, room_name, workspace_id, identity, meeting_role, admission_expiry)
  WHERE ((s.session_id = access_audits.target_id) AND (s.workspace_id = access_audits.workspace_id))))));

CREATE POLICY media_token_audit_read ON public.access_audits FOR SELECT TO vaartiva_app USING (((action = 'media.token.issued'::text) AND (target_type = 'meeting_media_session'::text) AND (meeting_id IS NOT NULL) AND (((actor_user_id = public.vaartiva_registered_user_id()) AND (actor_guest_id IS NULL)) OR ((actor_guest_id = public.vaartiva_guest_id()) AND (actor_user_id IS NULL))) AND (EXISTS ( SELECT 1
   FROM public.vaartiva_media_credential_state(access_audits.meeting_id) s(session_id, room_name, workspace_id, identity, meeting_role, admission_expiry)
  WHERE ((s.session_id = access_audits.target_id) AND (s.workspace_id = access_audits.workspace_id))))));

ALTER TABLE public.meeting_access_links ENABLE ROW LEVEL SECURITY;

CREATE POLICY meeting_access_links_change ON public.meeting_access_links FOR UPDATE TO vaartiva_app USING (((meeting_id = public.vaartiva_meeting_scope()) AND public.vaartiva_can_manage_meeting(meeting_id) AND (revoked_at IS NULL))) WITH CHECK (((meeting_id = public.vaartiva_meeting_scope()) AND public.vaartiva_can_manage_meeting(meeting_id)));

CREATE POLICY meeting_access_links_create ON public.meeting_access_links FOR INSERT TO vaartiva_app WITH CHECK (((meeting_id = public.vaartiva_meeting_scope()) AND public.vaartiva_can_manage_meeting(meeting_id) AND (EXISTS ( SELECT
   FROM public.workspace_members wm
  WHERE ((wm.id = meeting_access_links.issuer_id) AND (wm.workspace_id = meeting_access_links.workspace_id) AND (wm.user_id = public.vaartiva_registered_user_id()) AND (wm.removed_at IS NULL)))) AND (revoked_at IS NULL) AND (delivery = 'PENDING'::text)));

CREATE POLICY meeting_access_links_hosts ON public.meeting_access_links FOR SELECT TO vaartiva_app USING (((meeting_id = public.vaartiva_meeting_scope()) AND public.vaartiva_can_manage_meeting(meeting_id)));

ALTER TABLE public.meeting_agendas ENABLE ROW LEVEL SECURITY;

CREATE POLICY meeting_agendas_change ON public.meeting_agendas FOR UPDATE TO vaartiva_app USING (public.vaartiva_can_manage_agenda(meeting_id)) WITH CHECK (public.vaartiva_can_manage_agenda(meeting_id));

CREATE POLICY meeting_agendas_create ON public.meeting_agendas FOR INSERT TO vaartiva_app WITH CHECK ((public.vaartiva_can_read_agenda(meeting_id) AND (revision = 1)));

CREATE POLICY meeting_agendas_read ON public.meeting_agendas FOR SELECT TO vaartiva_app USING (public.vaartiva_can_read_agenda_scope(meeting_id, occurrence_id));

CREATE POLICY meeting_agent_insert ON public.meeting_agent_instances FOR INSERT TO vaartiva_app WITH CHECK ((public.vaartiva_meeting_agent_access(workspace_id, meeting_id, occurrence_id) AND (owner_id = public.vaartiva_registered_user_id()) AND ((visibility <> 'PUBLIC'::text) OR ((public.vaartiva_meeting_role(meeting_id))::text = ANY (ARRAY['HOST'::text, 'CO_HOST'::text])))));

ALTER TABLE public.meeting_agent_instances ENABLE ROW LEVEL SECURITY;

CREATE POLICY meeting_agent_read ON public.meeting_agent_instances FOR SELECT TO vaartiva_app USING ((public.vaartiva_meeting_agent_access(workspace_id, meeting_id, occurrence_id) AND ((visibility = 'PUBLIC'::text) OR (owner_id = public.vaartiva_registered_user_id()))));

CREATE POLICY meeting_agent_update ON public.meeting_agent_instances FOR UPDATE TO vaartiva_app USING ((public.vaartiva_meeting_agent_access(workspace_id, meeting_id, occurrence_id) AND (((visibility = 'PUBLIC'::text) AND ((public.vaartiva_meeting_role(meeting_id))::text = ANY (ARRAY['HOST'::text, 'CO_HOST'::text]))) OR ((visibility <> 'PUBLIC'::text) AND (owner_id = public.vaartiva_registered_user_id()))))) WITH CHECK (public.vaartiva_meeting_agent_access(workspace_id, meeting_id, occurrence_id));

ALTER TABLE public.meeting_ai_interactions ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.meeting_ai_sessions ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.meeting_audio_tracks ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.meeting_caption_finals ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.meeting_caption_partials ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.meeting_chat_messages ENABLE ROW LEVEL SECURITY;

CREATE POLICY meeting_connection_audit_insert ON public.access_audits FOR INSERT TO vaartiva_app WITH CHECK (((action = ANY (ARRAY['media.connection.conflict'::text, 'media.connection.transferred'::text])) AND (target_type = 'meeting_media_session'::text) AND (meeting_id IS NOT NULL) AND (((actor_user_id = public.vaartiva_registered_user_id()) AND (actor_guest_id IS NULL)) OR ((actor_guest_id = public.vaartiva_guest_id()) AND (actor_user_id IS NULL))) AND (EXISTS ( SELECT 1
   FROM public.vaartiva_media_credential_state(access_audits.meeting_id) s(session_id, room_name, workspace_id, identity, meeting_role, admission_expiry)
  WHERE ((s.session_id = access_audits.target_id) AND (s.workspace_id = access_audits.workspace_id))))));

CREATE POLICY meeting_connection_audit_read ON public.access_audits FOR SELECT TO vaartiva_app USING (((action = ANY (ARRAY['media.connection.conflict'::text, 'media.connection.transferred'::text])) AND (target_type = 'meeting_media_session'::text) AND (meeting_id IS NOT NULL) AND (((actor_user_id = public.vaartiva_registered_user_id()) AND (actor_guest_id IS NULL)) OR ((actor_guest_id = public.vaartiva_guest_id()) AND (actor_user_id IS NULL))) AND (EXISTS ( SELECT 1
   FROM public.vaartiva_media_credential_state(access_audits.meeting_id) s(session_id, room_name, workspace_id, identity, meeting_role, admission_expiry)
  WHERE ((s.session_id = access_audits.target_id) AND (s.workspace_id = access_audits.workspace_id))))));

ALTER TABLE public.meeting_connections ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.meeting_decisions ENABLE ROW LEVEL SECURITY;

CREATE POLICY meeting_decisions_change ON public.meeting_decisions FOR UPDATE TO vaartiva_app USING (public.vaartiva_can_manage_agenda(meeting_id)) WITH CHECK (public.vaartiva_can_manage_agenda(meeting_id));

CREATE POLICY meeting_decisions_create ON public.meeting_decisions FOR INSERT TO vaartiva_app WITH CHECK (((public.vaartiva_meeting_role(meeting_id) = ANY (ARRAY['HOST'::public.meeting_participant_role, 'CO_HOST'::public.meeting_participant_role, 'PARTICIPANT'::public.meeting_participant_role])) AND (EXISTS ( SELECT 1
   FROM public.meetings m
  WHERE ((m.id = meeting_decisions.meeting_id) AND (m.status = ANY (ARRAY['SCHEDULED'::public.meeting_status, 'IN_PROGRESS'::public.meeting_status]))))) AND (EXISTS ( SELECT 1
   FROM public.workspace_members wm
  WHERE ((wm.id = meeting_decisions.creator_membership_id) AND (wm.workspace_id = meeting_decisions.workspace_id) AND (wm.user_id = public.vaartiva_registered_user_id()) AND (wm.removed_at IS NULL)))) AND ((status)::text = 'PROPOSED'::text) AND (revision = 1) AND (finalized_by_id IS NULL) AND (archived_at IS NULL)));

CREATE POLICY meeting_decisions_read ON public.meeting_decisions FOR SELECT TO vaartiva_app USING (public.vaartiva_can_read_agenda_scope(meeting_id, occurrence_id));

ALTER TABLE public.meeting_hands ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.meeting_knowledge_indexing ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.meeting_lifecycle_events ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.meeting_media_cleanup ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.meeting_media_sessions ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.meeting_occurrences ENABLE ROW LEVEL SECURITY;

CREATE POLICY meeting_occurrences_change ON public.meeting_occurrences FOR UPDATE TO vaartiva_app USING (public.vaartiva_can_manage_meeting(meeting_id)) WITH CHECK (public.vaartiva_can_manage_meeting(meeting_id));

CREATE POLICY meeting_occurrences_create ON public.meeting_occurrences FOR INSERT TO vaartiva_app WITH CHECK (((version = 1) AND ((status)::text = 'SCHEDULED'::text) AND (cancelled_at IS NULL) AND (overridden_at IS NULL) AND (meeting_id = public.vaartiva_meeting_scope()) AND (((current_setting('vaartiva.purpose'::text, true) = 'meeting_create'::text) AND (workspace_id = public.vaartiva_workspace_scope())) OR public.vaartiva_can_manage_meeting(meeting_id)) AND (EXISTS ( SELECT 1
   FROM public.meeting_schedules s
  WHERE ((s.id = meeting_occurrences.schedule_id) AND (s.meeting_id = meeting_occurrences.meeting_id) AND (s.workspace_id = meeting_occurrences.workspace_id))))));

CREATE POLICY meeting_occurrences_read ON public.meeting_occurrences FOR SELECT TO vaartiva_app USING ((public.vaartiva_can_read_meeting(meeting_id) OR public.vaartiva_live_agenda_admission(meeting_id, id) OR ((current_setting('vaartiva.purpose'::text, true) = 'meeting_create'::text) AND (workspace_id = public.vaartiva_workspace_scope()) AND (meeting_id = public.vaartiva_meeting_scope()))));

ALTER TABLE public.meeting_participants ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.meeting_polls ENABLE ROW LEVEL SECURITY;

CREATE POLICY meeting_polls_change ON public.meeting_polls FOR UPDATE TO vaartiva_app USING (public.vaartiva_can_read_task_scope(workspace_id, meeting_id)) WITH CHECK (public.vaartiva_can_read_task_scope(workspace_id, meeting_id));

CREATE POLICY meeting_polls_create ON public.meeting_polls FOR INSERT TO vaartiva_app WITH CHECK ((public.vaartiva_can_manage_task_scope(workspace_id, meeting_id) AND ((status)::text = 'DRAFT'::text) AND (revision = 1) AND (EXISTS ( SELECT 1
   FROM public.workspace_members wm
  WHERE ((wm.id = meeting_polls.creator_membership_id) AND (wm.user_id = public.vaartiva_registered_user_id()) AND (wm.removed_at IS NULL))))));

CREATE POLICY meeting_polls_read ON public.meeting_polls FOR SELECT TO vaartiva_app USING (public.vaartiva_can_read_task_scope(workspace_id, meeting_id));

ALTER TABLE public.meeting_processing_consents ENABLE ROW LEVEL SECURITY;

CREATE POLICY meeting_schedule_audit_insert ON public.access_audits FOR INSERT TO vaartiva_app WITH CHECK (((action = ANY (ARRAY['meeting.schedule.updated'::text, 'meeting.schedule.cancelled'::text, 'meeting.occurrence.updated'::text, 'meeting.occurrence.cancelled'::text])) AND (actor_user_id = public.vaartiva_registered_user_id()) AND (actor_guest_id IS NULL) AND public.vaartiva_can_manage_meeting(meeting_id) AND (EXISTS ( SELECT 1
   FROM public.meetings m
  WHERE ((m.id = access_audits.meeting_id) AND (m.workspace_id = access_audits.workspace_id)))) AND (((target_type = 'meeting_schedule'::text) AND (EXISTS ( SELECT 1
   FROM public.meeting_schedules s
  WHERE ((s.id = access_audits.target_id) AND (s.meeting_id = access_audits.meeting_id) AND (s.workspace_id = access_audits.workspace_id))))) OR ((target_type = 'meeting_occurrence'::text) AND (EXISTS ( SELECT 1
   FROM public.meeting_occurrences o
  WHERE ((o.id = access_audits.target_id) AND (o.meeting_id = access_audits.meeting_id) AND (o.workspace_id = access_audits.workspace_id))))))));

CREATE POLICY meeting_schedule_audit_read ON public.access_audits FOR SELECT TO vaartiva_app USING (((action = ANY (ARRAY['meeting.schedule.updated'::text, 'meeting.schedule.cancelled'::text, 'meeting.occurrence.updated'::text, 'meeting.occurrence.cancelled'::text])) AND public.vaartiva_can_read_meeting(meeting_id) AND (EXISTS ( SELECT 1
   FROM public.meetings m
  WHERE ((m.id = access_audits.meeting_id) AND (m.workspace_id = access_audits.workspace_id))))));

ALTER TABLE public.meeting_schedules ENABLE ROW LEVEL SECURITY;

CREATE POLICY meeting_schedules_change ON public.meeting_schedules FOR UPDATE TO vaartiva_app USING (public.vaartiva_can_manage_meeting(meeting_id)) WITH CHECK (public.vaartiva_can_manage_meeting(meeting_id));

CREATE POLICY meeting_schedules_create ON public.meeting_schedules FOR INSERT TO vaartiva_app WITH CHECK (((version = 1) AND (cancelled_at IS NULL) AND (workspace_id = public.vaartiva_workspace_scope()) AND (meeting_id = public.vaartiva_meeting_scope()) AND (current_setting('vaartiva.purpose'::text, true) = 'meeting_create'::text) AND (EXISTS ( SELECT 1
   FROM public.meetings m
  WHERE ((m.id = meeting_schedules.meeting_id) AND (m.workspace_id = meeting_schedules.workspace_id) AND public.vaartiva_can_create_meeting(m.workspace_id, m.created_by_membership_id))))));

CREATE POLICY meeting_schedules_read ON public.meeting_schedules FOR SELECT TO vaartiva_app USING ((public.vaartiva_can_read_meeting(meeting_id) OR ((current_setting('vaartiva.purpose'::text, true) = 'meeting_create'::text) AND (workspace_id = public.vaartiva_workspace_scope()) AND (meeting_id = public.vaartiva_meeting_scope()))));

ALTER TABLE public.meeting_transcript_events ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.meeting_transcription_streams ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.meetings ENABLE ROW LEVEL SECURITY;

CREATE POLICY meetings_create ON public.meetings FOR INSERT TO vaartiva_app WITH CHECK (((current_setting('vaartiva.purpose'::text, true) = 'meeting_create'::text) AND (id = public.vaartiva_meeting_scope()) AND (workspace_id = public.vaartiva_workspace_scope()) AND (status = 'SCHEDULED'::public.meeting_status) AND (version = 1) AND (started_at IS NULL) AND (ended_at IS NULL) AND (public_meeting_id IS NOT NULL) AND (invitation_token_digest IS NOT NULL) AND public.vaartiva_can_create_meeting(workspace_id, created_by_membership_id)));

CREATE POLICY meetings_read ON public.meetings FOR SELECT TO vaartiva_app USING ((public.vaartiva_can_read_meeting(id) OR public.vaartiva_token_meeting(id) OR public.vaartiva_live_meeting_admission(id) OR public.vaartiva_join_invitation_matches(id) OR ((current_setting('vaartiva.purpose'::text, true) = 'meeting_create'::text) AND (id = public.vaartiva_meeting_scope()) AND (workspace_id = public.vaartiva_workspace_scope()) AND (status = 'SCHEDULED'::public.meeting_status) AND (version = 1) AND (started_at IS NULL) AND (ended_at IS NULL) AND public.vaartiva_can_create_meeting(workspace_id, created_by_membership_id))));

CREATE POLICY meetings_update_metadata ON public.meetings FOR UPDATE TO vaartiva_app USING (((status = 'SCHEDULED'::public.meeting_status) AND public.vaartiva_can_manage_meeting(id))) WITH CHECK (((status = 'SCHEDULED'::public.meeting_status) AND public.vaartiva_can_manage_meeting(id)));

CREATE POLICY members_change ON public.workspace_members FOR UPDATE TO vaartiva_app USING (((removed_at IS NULL) AND (role <> 'OWNER'::public.workspace_role) AND (user_id <> public.vaartiva_registered_user_id()) AND (EXISTS ( SELECT 1
   FROM public.workspaces w
  WHERE ((w.id = workspace_members.workspace_id) AND (w.type = 'ORGANIZATION'::public.workspace_type)))) AND ((public.vaartiva_active_membership(workspace_id) = 'OWNER'::public.workspace_role) OR ((public.vaartiva_active_membership(workspace_id) = 'ADMIN'::public.workspace_role) AND (role = 'MEMBER'::public.workspace_role))))) WITH CHECK (((role <> 'OWNER'::public.workspace_role) AND (user_id <> public.vaartiva_registered_user_id()) AND ((public.vaartiva_active_membership(workspace_id) = 'OWNER'::public.workspace_role) OR ((public.vaartiva_active_membership(workspace_id) = 'ADMIN'::public.workspace_role) AND (role = 'MEMBER'::public.workspace_role)))));

CREATE POLICY members_create ON public.workspace_members FOR INSERT TO vaartiva_app WITH CHECK (((removed_at IS NULL) AND (((user_id = public.vaartiva_registered_user_id()) AND (role = 'OWNER'::public.workspace_role) AND (current_setting('vaartiva.purpose'::text, true) = 'workspace_create'::text) AND (workspace_id = public.vaartiva_workspace_scope()) AND (NOT public.vaartiva_workspace_has_members(workspace_id))) OR public.vaartiva_can_accept_membership(workspace_id, user_id, role))));

CREATE POLICY members_read ON public.workspace_members FOR SELECT TO vaartiva_app USING (((user_id = public.vaartiva_registered_user_id()) OR ((public.vaartiva_active_membership(workspace_id) IS NOT NULL) AND (EXISTS ( SELECT 1
   FROM public.workspaces w
  WHERE ((w.id = workspace_members.workspace_id) AND (w.type = 'ORGANIZATION'::public.workspace_type))))) OR public.vaartiva_invitation_issuer(id)));

CREATE POLICY memory_preference_read ON public.agent_memory_preferences FOR SELECT TO vaartiva_app USING ((EXISTS ( SELECT 1
   FROM public.workspace_members m
  WHERE ((m.id = agent_memory_preferences.membership_id) AND (m.user_id = public.vaartiva_registered_user_id()) AND (m.removed_at IS NULL)))));

CREATE POLICY memory_read ON public.agent_memories FOR SELECT TO vaartiva_app USING (public.vaartiva_memory_access(id, 'read'::text));

CREATE POLICY memory_source_read ON public.agent_memory_sources FOR SELECT TO vaartiva_app USING (public.vaartiva_memory_access(memory_id, 'read'::text));

CREATE POLICY notification_read ON public.user_notifications FOR SELECT TO vaartiva_app USING (((recipient_user_id = public.vaartiva_registered_user_id()) AND public.vaartiva_can_read_activity(activity_id)));

CREATE POLICY notification_update ON public.user_notifications FOR UPDATE TO vaartiva_app USING (((recipient_user_id = public.vaartiva_registered_user_id()) AND public.vaartiva_can_read_activity(activity_id))) WITH CHECK (((recipient_user_id = public.vaartiva_registered_user_id()) AND public.vaartiva_can_read_activity(activity_id)));

CREATE POLICY participants_create ON public.meeting_participants FOR INSERT TO vaartiva_app WITH CHECK (((public.vaartiva_can_manage_meeting(meeting_id) AND (guest_identity_id IS NOT NULL) AND (workspace_member_id IS NULL) AND (role = 'PARTICIPANT'::public.meeting_participant_role) AND (EXISTS ( SELECT 1
   FROM public.guest_identities g
  WHERE ((g.id = meeting_participants.guest_identity_id) AND (g.meeting_id = g.meeting_id) AND (g.workspace_id = g.workspace_id) AND (g.status = 'ADMITTED'::public.guest_admission_status) AND (g.expires_at > CURRENT_TIMESTAMP))))) OR ((current_setting('vaartiva.purpose'::text, true) = 'meeting_create'::text) AND (workspace_id = public.vaartiva_workspace_scope()) AND (meeting_id = public.vaartiva_meeting_scope()) AND (guest_identity_id IS NULL) AND (role = 'HOST'::public.meeting_participant_role) AND public.vaartiva_can_create_meeting(workspace_id, workspace_member_id) AND (EXISTS ( SELECT 1
   FROM public.meetings mt
  WHERE ((mt.id = meeting_participants.meeting_id) AND (mt.workspace_id = mt.workspace_id) AND (mt.created_by_membership_id = meeting_participants.workspace_member_id)))))));

CREATE POLICY participants_read ON public.meeting_participants FOR SELECT TO vaartiva_app USING (public.vaartiva_can_manage_meeting(meeting_id));

ALTER TABLE public.poll_ballots ENABLE ROW LEVEL SECURITY;

CREATE POLICY poll_ballots_create ON public.poll_ballots FOR INSERT TO vaartiva_app WITH CHECK ((public.vaartiva_can_read_poll(poll_id) AND (EXISTS ( SELECT 1
   FROM public.workspace_members wm
  WHERE ((wm.id = poll_ballots.voter_membership_id) AND (wm.user_id = public.vaartiva_registered_user_id()) AND (wm.removed_at IS NULL))))));

CREATE POLICY poll_ballots_read ON public.poll_ballots FOR SELECT TO vaartiva_app USING (public.vaartiva_owns_ballot(id));

ALTER TABLE public.poll_options ENABLE ROW LEVEL SECURITY;

CREATE POLICY poll_options_create ON public.poll_options FOR INSERT TO vaartiva_app WITH CHECK (public.vaartiva_can_manage_poll(poll_id));

CREATE POLICY poll_options_delete ON public.poll_options FOR DELETE TO vaartiva_app USING (public.vaartiva_can_manage_poll(poll_id));

CREATE POLICY poll_options_read ON public.poll_options FOR SELECT TO vaartiva_app USING (public.vaartiva_can_read_poll(poll_id));

ALTER TABLE public.poll_selections ENABLE ROW LEVEL SECURITY;

CREATE POLICY poll_selections_create ON public.poll_selections FOR INSERT TO vaartiva_app WITH CHECK (public.vaartiva_owns_ballot(ballot_id));

CREATE POLICY poll_selections_read ON public.poll_selections FOR SELECT TO vaartiva_app USING (public.vaartiva_owns_ballot(ballot_id));

ALTER TABLE public.privacy_challenges ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.private_assistant_conversations ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.private_assistant_messages ENABLE ROW LEVEL SECURITY;

CREATE POLICY private_conversation_owner ON public.private_assistant_conversations TO vaartiva_app USING (public.vaartiva_private_assistant_access(workspace_id, owner_id, meeting_id)) WITH CHECK (public.vaartiva_private_assistant_access(workspace_id, owner_id, meeting_id));

CREATE POLICY private_message_insert ON public.private_assistant_messages FOR INSERT TO vaartiva_app WITH CHECK ((EXISTS ( SELECT 1
   FROM (public.private_assistant_conversations c
     JOIN public.agent_executions e ON ((e.id = private_assistant_messages.execution_id)))
  WHERE ((c.id = private_assistant_messages.conversation_id) AND (c.deleted_at IS NULL) AND (e.requester_id = c.owner_id) AND (e.workspace_id = c.workspace_id) AND (e.meeting_id = c.meeting_id) AND (NOT (e.occurrence_id IS DISTINCT FROM c.occurrence_id)) AND (e.audience = 'private'::text) AND (NOT (e.agent_instance_id IS DISTINCT FROM private_assistant_messages.agent_instance_id)) AND (NOT (e.delegation_id IS DISTINCT FROM private_assistant_messages.delegation_id)) AND (e.destination = private_assistant_messages.destination)))));

CREATE POLICY private_message_read ON public.private_assistant_messages FOR SELECT TO vaartiva_app USING ((EXISTS ( SELECT 1
   FROM public.private_assistant_conversations c
  WHERE ((c.id = private_assistant_messages.conversation_id) AND (c.deleted_at IS NULL)))));

CREATE POLICY processing_consent_guest_read ON public.meeting_processing_consents FOR SELECT TO vaartiva_app USING ((guest_id = public.vaartiva_guest_id()));

CREATE POLICY processing_consent_read ON public.meeting_processing_consents FOR SELECT TO vaartiva_app USING (((user_id = public.vaartiva_registered_user_id()) AND public.vaartiva_can_read_processing_consent(session_id)));

ALTER TABLE public.retention_holds ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.retention_policies ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.retention_runs ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.security_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY security_events_auth_failure ON public.security_events FOR INSERT TO vaartiva_auth WITH CHECK (((event_type = 'auth.login.failed'::text) AND (actor_type = 'ANONYMOUS'::text) AND (actor_user_id IS NULL) AND (outcome = 'FAILURE'::text) AND (target_type IS NULL) AND (target_id IS NULL)));

CREATE POLICY security_events_create ON public.security_events FOR INSERT TO vaartiva_app WITH CHECK (((actor_type = 'REGISTERED'::text) AND (actor_user_id = public.vaartiva_registered_user_id())));

CREATE POLICY security_events_read ON public.security_events FOR SELECT TO vaartiva_app USING (((actor_type = 'REGISTERED'::text) AND (actor_user_id = public.vaartiva_registered_user_id())));

CREATE POLICY sync_record_owner ON public.connector_sync_records TO vaartiva_app USING (((owner_id = public.vaartiva_registered_user_id()) AND (workspace_id = public.vaartiva_workspace_scope()) AND (public.vaartiva_active_membership(workspace_id) IS NOT NULL))) WITH CHECK (((owner_id = public.vaartiva_registered_user_id()) AND (workspace_id = public.vaartiva_workspace_scope()) AND (public.vaartiva_active_membership(workspace_id) IS NOT NULL)));

CREATE POLICY sync_scope_owner ON public.connector_sync_scopes TO vaartiva_app USING (((owner_id = public.vaartiva_registered_user_id()) AND (workspace_id = public.vaartiva_workspace_scope()) AND (public.vaartiva_active_membership(workspace_id) IS NOT NULL))) WITH CHECK (((owner_id = public.vaartiva_registered_user_id()) AND (workspace_id = public.vaartiva_workspace_scope()) AND (public.vaartiva_active_membership(workspace_id) IS NOT NULL)));

CREATE POLICY transcript_revision_read ON public.transcript_segment_revisions FOR SELECT TO vaartiva_app USING ((public.vaartiva_knowledge_document_access(document_id, 'read'::text) AND public.vaartiva_transcript_version_eligible(version_id)));

CREATE POLICY transcript_segment_read ON public.transcript_segments FOR SELECT TO vaartiva_app USING (public.vaartiva_knowledge_document_access(document_id, 'read'::text));

ALTER TABLE public.transcript_segment_revisions ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.transcript_segments ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.transcription_deployments ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.transcription_reservations ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.user_notifications ENABLE ROW LEVEL SECURITY;

CREATE POLICY webhook_inbox_owner ON public.connector_webhook_inbox TO vaartiva_app USING (((owner_id = public.vaartiva_registered_user_id()) AND (workspace_id = public.vaartiva_workspace_scope()) AND (public.vaartiva_active_membership(workspace_id) IS NOT NULL)));

ALTER TABLE public.workspace_files ENABLE ROW LEVEL SECURITY;

CREATE POLICY workspace_files_change ON public.workspace_files FOR UPDATE TO vaartiva_app USING (public.vaartiva_can_manage_workspace_file(id)) WITH CHECK (public.vaartiva_can_manage_workspace_file(id));

CREATE POLICY workspace_files_create ON public.workspace_files FOR INSERT TO vaartiva_app WITH CHECK ((public.vaartiva_can_read_task_scope(workspace_id, meeting_id) AND ((status)::text = 'PENDING'::text) AND (revision = 1) AND (finalized_at IS NULL) AND (deleted_at IS NULL) AND (EXISTS ( SELECT 1
   FROM public.workspace_members wm
  WHERE ((wm.id = workspace_files.uploader_membership_id) AND (wm.user_id = public.vaartiva_registered_user_id()) AND (wm.removed_at IS NULL))))));

CREATE POLICY workspace_files_read ON public.workspace_files FOR SELECT TO vaartiva_app USING (public.vaartiva_can_read_task_scope(workspace_id, meeting_id));

ALTER TABLE public.workspace_invitations ENABLE ROW LEVEL SECURITY;

CREATE POLICY workspace_invitations_change ON public.workspace_invitations FOR UPDATE TO vaartiva_app USING (((public.vaartiva_active_membership(workspace_id) = 'OWNER'::public.workspace_role) OR ((public.vaartiva_active_membership(workspace_id) = 'ADMIN'::public.workspace_role) AND (role = 'MEMBER'::public.workspace_role)) OR ((current_setting('vaartiva.purpose'::text, true) = 'invitation_accept'::text) AND (token_hash = public.vaartiva_token_digest()) AND (status = 'PENDING'::public.workspace_invitation_status) AND (expires_at > CURRENT_TIMESTAMP) AND public.vaartiva_invitation_recipient(id)))) WITH CHECK (((public.vaartiva_active_membership(workspace_id) = 'OWNER'::public.workspace_role) OR ((public.vaartiva_active_membership(workspace_id) = 'ADMIN'::public.workspace_role) AND (role = 'MEMBER'::public.workspace_role)) OR ((current_setting('vaartiva.purpose'::text, true) = 'invitation_accept'::text) AND (token_hash = public.vaartiva_token_digest()) AND (status = 'ACCEPTED'::public.workspace_invitation_status) AND (accepted_by_user_id = public.vaartiva_registered_user_id()) AND public.vaartiva_invitation_recipient(id))));

CREATE POLICY workspace_invitations_create ON public.workspace_invitations FOR INSERT TO vaartiva_app WITH CHECK (((status = 'PENDING'::public.workspace_invitation_status) AND (accepted_at IS NULL) AND (accepted_by_user_id IS NULL) AND (revoked_at IS NULL) AND (revoked_by_membership_id IS NULL) AND ((public.vaartiva_active_membership(workspace_id) = 'OWNER'::public.workspace_role) OR ((public.vaartiva_active_membership(workspace_id) = 'ADMIN'::public.workspace_role) AND (role = 'MEMBER'::public.workspace_role))) AND (EXISTS ( SELECT 1
   FROM public.workspace_members actor
  WHERE ((actor.id = workspace_invitations.invited_by_membership_id) AND (actor.workspace_id = actor.workspace_id) AND (actor.user_id = public.vaartiva_registered_user_id()) AND (actor.removed_at IS NULL))))));

CREATE POLICY workspace_invitations_read ON public.workspace_invitations FOR SELECT TO vaartiva_app USING (((public.vaartiva_active_membership(workspace_id) = 'OWNER'::public.workspace_role) OR ((public.vaartiva_active_membership(workspace_id) = 'ADMIN'::public.workspace_role) AND (role = 'MEMBER'::public.workspace_role)) OR (token_hash = public.vaartiva_token_digest())));

ALTER TABLE public.workspace_members ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.workspace_tasks ENABLE ROW LEVEL SECURITY;

CREATE POLICY workspace_tasks_change ON public.workspace_tasks FOR UPDATE TO vaartiva_app USING (public.vaartiva_can_read_task_scope(workspace_id, meeting_id)) WITH CHECK (public.vaartiva_can_read_task_scope(workspace_id, meeting_id));

CREATE POLICY workspace_tasks_create ON public.workspace_tasks FOR INSERT TO vaartiva_app WITH CHECK ((public.vaartiva_can_read_task_scope(workspace_id, meeting_id) AND (EXISTS ( SELECT 1
   FROM public.workspace_members wm
  WHERE ((wm.id = workspace_tasks.creator_membership_id) AND (wm.user_id = public.vaartiva_registered_user_id()) AND (wm.removed_at IS NULL)))) AND ((status)::text = 'TODO'::text) AND (revision = 1) AND (archived_at IS NULL)));

CREATE POLICY workspace_tasks_read ON public.workspace_tasks FOR SELECT TO vaartiva_app USING (public.vaartiva_can_read_task_scope(workspace_id, meeting_id));

ALTER TABLE public.workspaces ENABLE ROW LEVEL SECURITY;

CREATE POLICY workspaces_create ON public.workspaces FOR INSERT TO vaartiva_app WITH CHECK (((public.vaartiva_registered_user_id() IS NOT NULL) AND (current_setting('vaartiva.purpose'::text, true) = 'workspace_create'::text) AND (id = public.vaartiva_workspace_scope()) AND (EXISTS ( SELECT 1
   FROM public.users u
  WHERE ((u.id = public.vaartiva_registered_user_id()) AND u.email_verified AND (EXISTS ( SELECT 1
           FROM public.auth_accounts a
          WHERE (a.user_id = u.id))))))));

CREATE POLICY workspaces_read ON public.workspaces FOR SELECT TO vaartiva_app USING (((public.vaartiva_active_membership(id) = 'OWNER'::public.workspace_role) OR ((type = 'ORGANIZATION'::public.workspace_type) AND (public.vaartiva_active_membership(id) IS NOT NULL)) OR ((public.vaartiva_registered_user_id() IS NOT NULL) AND (current_setting('vaartiva.purpose'::text, true) = 'workspace_create'::text) AND (id = public.vaartiva_workspace_scope())) OR public.vaartiva_token_workspace(id)));

CREATE POLICY workspaces_rename ON public.workspaces FOR UPDATE TO vaartiva_app USING (((public.vaartiva_active_membership(id) = 'OWNER'::public.workspace_role) OR ((type = 'ORGANIZATION'::public.workspace_type) AND (public.vaartiva_active_membership(id) = 'ADMIN'::public.workspace_role)))) WITH CHECK (((public.vaartiva_active_membership(id) = 'OWNER'::public.workspace_role) OR ((type = 'ORGANIZATION'::public.workspace_type) AND (public.vaartiva_active_membership(id) = 'ADMIN'::public.workspace_role))));

GRANT USAGE ON SCHEMA public TO vaartiva_app;
GRANT USAGE ON SCHEMA public TO vaartiva_auth;
GRANT USAGE ON SCHEMA public TO vaartiva_privacy;
GRANT USAGE ON SCHEMA public TO vaartiva_meeting_worker;

GRANT ALL ON TYPE public.guest_admission_status TO vaartiva_app;
GRANT ALL ON TYPE public.guest_admission_status TO vaartiva_auth;

GRANT ALL ON TYPE public.invitation_delivery_status TO vaartiva_app;
GRANT ALL ON TYPE public.invitation_delivery_status TO vaartiva_auth;

GRANT ALL ON TYPE public.meeting_participant_role TO vaartiva_app;
GRANT ALL ON TYPE public.meeting_participant_role TO vaartiva_auth;

GRANT ALL ON TYPE public.meeting_status TO vaartiva_app;
GRANT ALL ON TYPE public.meeting_status TO vaartiva_auth;

GRANT ALL ON TYPE public.theme_preference TO vaartiva_app;
GRANT ALL ON TYPE public.theme_preference TO vaartiva_auth;

GRANT ALL ON TYPE public.workspace_invitation_status TO vaartiva_app;
GRANT ALL ON TYPE public.workspace_invitation_status TO vaartiva_auth;

GRANT ALL ON TYPE public.workspace_role TO vaartiva_app;
GRANT ALL ON TYPE public.workspace_role TO vaartiva_auth;

GRANT ALL ON TYPE public.workspace_type TO vaartiva_app;
GRANT ALL ON TYPE public.workspace_type TO vaartiva_auth;

REVOKE ALL ON FUNCTION public.enforce_personal_workspace_membership() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.guard_workspace_invitation() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.lock_workspace_membership_scope() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.record_authentication_change() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.require_active_meeting_membership() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.require_active_workspace_owner() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.require_admitted_guest_participant() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.require_admitted_guest_roster() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_abort_meeting_handoff(p_meeting uuid, p_connection uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_abort_meeting_handoff(p_meeting uuid, p_connection uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_accept_account_deletion(p_id uuid, p_receipt_hash text, p_receipt_seconds integer, p_request_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_accept_account_deletion(p_id uuid, p_receipt_hash text, p_receipt_seconds integer, p_request_id uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_account_documents_held() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_account_knowledge_held() FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_account_knowledge_held() TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_action_export(rid uuid, lease uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_action_export(rid uuid, lease uuid) TO vaartiva_privacy;

REVOKE ALL ON FUNCTION public.vaartiva_action_next() FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_action_next() TO vaartiva_privacy;

REVOKE ALL ON FUNCTION public.vaartiva_action_revoked() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_action_sweep() FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_action_sweep() TO vaartiva_privacy;

REVOKE ALL ON FUNCTION public.vaartiva_active_membership(p_workspace uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_active_membership(p_workspace uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_active_occurrences(p_meeting uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_active_occurrences(p_meeting uuid) TO vaartiva_app;

GRANT SELECT ON TABLE public.collaboration_activities TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_activity_visible(a public.collaboration_activities, u uuid) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_admission_display_name(p_user uuid, p_meeting uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_admission_display_name(p_user uuid, p_meeting uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_admission_meeting_status(p_meeting uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_admission_meeting_status(p_meeting uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_agent_access(w uuid, u uuid, s uuid, m uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_agent_access(w uuid, u uuid, s uuid, m uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_agent_authority_current(iid uuid, did uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_agent_authority_current(iid uuid, did uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_agent_authority_revoked() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_agent_floor_state(sid uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_agent_floor_state(sid uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_agent_invalidate() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_agent_next() FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_agent_next() TO vaartiva_privacy;

REVOKE ALL ON FUNCTION public.vaartiva_agent_user_invalidate() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_ai_barge_in(sid uuid, dispatch uuid, gen integer, owner uuid, rid uuid, ident text, participant text, track text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_ai_barge_in(sid uuid, dispatch uuid, gen integer, owner uuid, rid uuid, ident text, participant text, track text) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_ai_cancel(sid uuid, rid uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_ai_cancel(sid uuid, rid uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_ai_capture_barge_in(sid uuid, tid uuid, stream uuid, token uuid, revision integer, activity uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_ai_capture_barge_in(sid uuid, tid uuid, stream uuid, token uuid, revision integer, activity uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_ai_clear_incomplete() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_ai_context_allowed(sid uuid, at_time timestamp with time zone) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_ai_context_policy_guard() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_ai_context_revoked() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_ai_context_status(sid uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_ai_context_status(sid uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_ai_end() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_ai_enqueue(sid uuid, rid uuid, question text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_ai_enqueue(sid uuid, rid uuid, question text) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_ai_enqueue_voice(sid uuid, rid uuid, q text, voice boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_ai_enqueue_voice(sid uuid, rid uuid, q text, voice boolean) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_ai_facilitation_base_voice_gate(sid uuid, rid uuid, gen integer, dispatch uuid, owner uuid) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_ai_facilitation_base_work(sid uuid, dispatch uuid, gen integer, owner uuid, rid uuid, op text, content text, refs jsonb, usage_data jsonb) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_ai_failure(sid uuid, dispatch uuid, gen integer, owner uuid, rid uuid, code text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_ai_failure(sid uuid, dispatch uuid, gen integer, owner uuid, rid uuid, code text) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_ai_floor_base_voice_control(sid uuid, rid uuid, gen integer, dispatch uuid, owner uuid) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_ai_floor_base_work(sid uuid, dispatch uuid, gen integer, owner uuid, rid uuid, op text, content text, refs jsonb, usage_data jsonb) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_ai_heartbeat(sid uuid, dispatch uuid, gen integer, owner uuid, connected boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_ai_heartbeat(sid uuid, dispatch uuid, gen integer, owner uuid, connected boolean) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_ai_history(sid uuid, before_time timestamp with time zone, before_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_ai_history(sid uuid, before_time timestamp with time zone, before_id uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_ai_history_before_turns(sid uuid, before_time timestamp with time zone, before_id uuid) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_ai_latest(mid uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_ai_latest(mid uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_ai_multi_base_voice_gate(sid uuid, rid uuid, gen integer, dispatch uuid, owner uuid) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_ai_multi_base_work(sid uuid, dispatch uuid, gen integer, owner uuid, rid uuid, op text, content text, refs jsonb, usage_data jsonb) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_ai_partial(sid uuid, dispatch uuid, gen integer, owner uuid, rid uuid, revision integer, content text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_ai_partial(sid uuid, dispatch uuid, gen integer, owner uuid, rid uuid, revision integer, content text) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_ai_policy_metadata() FROM PUBLIC;

GRANT SELECT ON TABLE public.knowledge_governance_policies TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_ai_preferences(p public.knowledge_governance_policies) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_ai_presence(mid uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_ai_presence(mid uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_ai_refs_current(sid uuid, refs jsonb) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_ai_removed(sid uuid, gen integer, dispatch uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_ai_removed(sid uuid, gen integer, dispatch uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_ai_retention(batch integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_ai_retention(batch integer) TO vaartiva_privacy;

REVOKE ALL ON FUNCTION public.vaartiva_ai_segment(sid uuid, dispatch uuid, gen integer, owner uuid, rid uuid, seq integer, t0 integer, t1 integer, published boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_ai_segment(sid uuid, dispatch uuid, gen integer, owner uuid, rid uuid, seq integer, t0 integer, t1 integer, published boolean) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_ai_set_speech(sid uuid, enabled boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_ai_set_speech(sid uuid, enabled boolean) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_ai_source_deleted() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_ai_speech_decide(sid uuid, d text, v text, rid uuid, expected bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_ai_speech_decide(sid uuid, d text, v text, rid uuid, expected bigint) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_ai_speech_status(sid uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_ai_speech_status(sid uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_ai_text_cancel(sid uuid, rid uuid) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_ai_text_history(sid uuid, before_time timestamp with time zone, before_id uuid) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_ai_text_retention(batch integer) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_ai_text_view(sid uuid) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_ai_text_work(sid uuid, dispatch uuid, gen integer, owner uuid, rid uuid, op text, content text, refs jsonb, usage_data jsonb) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_ai_transition() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_ai_view(sid uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_ai_view(sid uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_ai_voice_audience(sid uuid, rid uuid, gen integer, dispatch uuid, owner uuid, identities text[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_ai_voice_audience(sid uuid, rid uuid, gen integer, dispatch uuid, owner uuid, identities text[]) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_ai_voice_control(sid uuid, rid uuid, gen integer, dispatch uuid, owner uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_ai_voice_control(sid uuid, rid uuid, gen integer, dispatch uuid, owner uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_ai_voice_end() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_ai_voice_finish(sid uuid, rid uuid, gen integer, owner uuid, failed boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_ai_voice_finish(sid uuid, rid uuid, gen integer, owner uuid, failed boolean) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_ai_voice_gate(sid uuid, rid uuid, gen integer, dispatch uuid, owner uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_ai_voice_gate(sid uuid, rid uuid, gen integer, dispatch uuid, owner uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_ai_voice_policy_guard() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_ai_voice_session_stop() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_ai_voice_started(sid uuid, rid uuid, gen integer, dispatch uuid, owner uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_ai_voice_started(sid uuid, rid uuid, gen integer, dispatch uuid, owner uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_ai_work(sid uuid, dispatch uuid, gen integer, owner uuid, rid uuid, op text, content text, refs jsonb, usage_data jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_ai_work(sid uuid, dispatch uuid, gen integer, owner uuid, rid uuid, op text, content text, refs jsonb, usage_data jsonb) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_audio_track_base_gate(tid uuid) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_audio_track_gate(tid uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_audio_track_gate(tid uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_ballot_complete() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_begin_audio_snapshot(s uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_begin_audio_snapshot(s uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_begin_meeting_handoff(p_meeting uuid, p_connection uuid, p_revision bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_begin_meeting_handoff(p_meeting uuid, p_connection uuid, p_revision bigint) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_call_clock(p_meeting uuid, p_session uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_call_clock(p_meeting uuid, p_session uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_can_accept_membership(p_workspace uuid, p_user uuid, p_role public.workspace_role) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_can_accept_membership(p_workspace uuid, p_user uuid, p_role public.workspace_role) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_can_allocate_knowledge(w uuid, bytes integer, quota bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_can_allocate_knowledge(w uuid, bytes integer, quota bigint) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_can_allocate_workspace_file(w uuid, bytes integer, quota bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_can_allocate_workspace_file(w uuid, bytes integer, quota bigint) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_can_create_meeting(p_workspace uuid, p_creator uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_can_create_meeting(p_workspace uuid, p_creator uuid) TO vaartiva_app;

GRANT SELECT,INSERT ON TABLE public.knowledge_publications TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_can_create_publication(p public.knowledge_publications) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_can_create_publication(p public.knowledge_publications) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_can_edit_collaborative_document(p_meeting uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_can_edit_collaborative_document(p_meeting uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_can_manage_agenda(p_meeting uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_can_manage_agenda(p_meeting uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_can_manage_file_comment(c uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_can_manage_file_comment(c uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_can_manage_meeting(p_meeting uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_can_manage_meeting(p_meeting uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_can_manage_poll(p uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_can_manage_poll(p uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_can_manage_publication(p uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_can_manage_publication(p uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_can_manage_task_scope(w uuid, m uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_can_manage_task_scope(w uuid, m uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_can_manage_workspace_file(f uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_can_manage_workspace_file(f uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_can_read_activity(a uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_can_read_activity(a uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_can_read_agenda(p_meeting uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_can_read_agenda(p_meeting uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_can_read_agenda_scope(p_meeting uuid, p_occurrence uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_can_read_agenda_scope(p_meeting uuid, p_occurrence uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_can_read_meeting(p_meeting uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_can_read_meeting(p_meeting uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_can_read_poll(p uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_can_read_poll(p uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_can_read_processing_consent(s uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_can_read_processing_consent(s uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_can_read_publication_row(p public.knowledge_publications) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_can_read_publication_row(p public.knowledge_publications) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_can_read_task_scope(w uuid, m uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_can_read_task_scope(w uuid, m uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_can_read_workspace_file(f uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_can_read_workspace_file(f uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_can_vote_poll(p uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_can_vote_poll(p uuid) TO vaartiva_app;

REVOKE ALL ON PROCEDURE public.vaartiva_cancel_scheduled_meeting(IN p_meeting uuid) FROM PUBLIC;
GRANT ALL ON PROCEDURE public.vaartiva_cancel_scheduled_meeting(IN p_meeting uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_caption_finalized() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_caption_partial_retention(batch integer) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_caption_retention(batch integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_caption_retention(batch integer) TO vaartiva_privacy;

REVOKE ALL ON FUNCTION public.vaartiva_caption_stream_stopped() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_capture_retention_restricted() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_cast_poll_ballot(p uuid, request uuid, choices uuid[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_cast_poll_ballot(p uuid, request uuid, choices uuid[]) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_checkpoint_generation() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_claim_account_deletion() FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_claim_account_deletion() TO vaartiva_privacy;

REVOKE ALL ON FUNCTION public.vaartiva_claim_embedding() FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_claim_embedding() TO vaartiva_privacy;

GRANT SELECT ON TABLE public.data_export_requests TO vaartiva_app;

GRANT INSERT(id) ON TABLE public.data_export_requests TO vaartiva_app;

GRANT INSERT(user_id) ON TABLE public.data_export_requests TO vaartiva_app;

GRANT INSERT(object_key) ON TABLE public.data_export_requests TO vaartiva_app;

GRANT INSERT(object_keys) ON TABLE public.data_export_requests TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_claim_expired_export() FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_claim_expired_export() TO vaartiva_privacy;

REVOKE ALL ON FUNCTION public.vaartiva_claim_export() FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_claim_export() TO vaartiva_privacy;

REVOKE ALL ON FUNCTION public.vaartiva_claim_knowledge_cleanup() FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_claim_knowledge_cleanup() TO vaartiva_privacy;

REVOKE ALL ON FUNCTION public.vaartiva_claim_knowledge_ingestion() FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_claim_knowledge_ingestion() TO vaartiva_privacy;

REVOKE ALL ON FUNCTION public.vaartiva_claim_media_cleanup() FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_claim_media_cleanup() TO vaartiva_meeting_worker;

REVOKE ALL ON FUNCTION public.vaartiva_claim_meeting_connection(p_meeting uuid, p_connection uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_claim_meeting_connection(p_meeting uuid, p_connection uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_claim_publication(p_quota bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_claim_publication(p_quota bigint) TO vaartiva_privacy;

REVOKE ALL ON FUNCTION public.vaartiva_claim_transcription(tid uuid, stream uuid, worker uuid, expected_request integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_claim_transcription(tid uuid, stream uuid, worker uuid, expected_request integer) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_claim_transcription_base(tid uuid, stream uuid, worker uuid, expected_request integer) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_claim_workspace_file_cleanup(p_file uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_claim_workspace_file_cleanup(p_file uuid) TO vaartiva_app;
GRANT ALL ON FUNCTION public.vaartiva_claim_workspace_file_cleanup(p_file uuid) TO vaartiva_privacy;

REVOKE ALL ON FUNCTION public.vaartiva_clear_deleted_reset_tokens() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_close_scope_polls() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_collaboration_activity_trigger() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_commit_audio_snapshot(s uuid, observation bigint, publications jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_commit_audio_snapshot(s uuid, observation bigint, publications jsonb) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_complete_knowledge_upload(v uuid, c jsonb, h text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_complete_knowledge_upload(v uuid, c jsonb, h text) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_complete_private_message(eid uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_complete_private_message(eid uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_complete_publication_snapshot(p uuid, token uuid, p_config jsonb, p_config_hash text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_complete_publication_snapshot(p uuid, token uuid, p_config jsonb, p_config_hash text) TO vaartiva_privacy;

REVOKE ALL ON FUNCTION public.vaartiva_complete_transcript(vid uuid, config jsonb, config_hash text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_complete_transcript(vid uuid, config jsonb, config_hash text) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_connector_account_closed() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_connector_cleanup_attempts() FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_connector_cleanup_attempts() TO vaartiva_privacy;

REVOKE ALL ON FUNCTION public.vaartiva_connector_execution_current(eid uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_connector_execution_current(eid uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_connector_export(rid uuid, lease uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_connector_export(rid uuid, lease uuid) TO vaartiva_privacy;

REVOKE ALL ON FUNCTION public.vaartiva_connector_inbox_accept(sid uuid, provider text, delivery text, logical text, etype text, phash text, normalized jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_connector_inbox_accept(sid uuid, provider text, delivery text, logical text, etype text, phash text, normalized jsonb) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_connector_ingress_scope(sid uuid, provider text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_connector_ingress_scope(sid uuid, provider text) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_connector_membership_removed() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_connector_proposal_current(pid uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_connector_proposal_current(pid uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_connector_sync_next() FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_connector_sync_next() TO vaartiva_privacy;

REVOKE ALL ON FUNCTION public.vaartiva_connector_sync_revoked() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_connector_webhook_denied() FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_connector_webhook_denied() TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_consent_immutable() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_consume_guest_link(mid uuid, aid uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_consume_guest_link(mid uuid, aid uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_consume_privacy_challenge(p_purpose text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_consume_privacy_challenge(p_purpose text) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_decide_processing_consent(s uuid, p text, d text, v text, r uuid, expected bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_decide_processing_consent(s uuid, p text, d text, v text, r uuid, expected bigint) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_delegation_guard() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_delete_knowledge_document(d uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_delete_knowledge_document(d uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_delete_transcript_capture(sid uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_delete_transcript_capture(sid uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_deletion_access(op uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_deletion_access(op uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_deletion_cleanup(p_id uuid, p_lease uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_deletion_cleanup(p_id uuid, p_lease uuid) TO vaartiva_privacy;

REVOKE ALL ON FUNCTION public.vaartiva_deletion_progress(op uuid) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_deletion_receipt_status(p_hash text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_deletion_receipt_status(p_hash text) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_deliver_activity() FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_deliver_activity() TO vaartiva_privacy;

REVOKE ALL ON FUNCTION public.vaartiva_drive_connection_revoked() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_drive_scope_deleted() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_embedding_eligible(r uuid, c text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_embedding_eligible(r uuid, c text) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_embedding_ingestion_trigger() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_embedding_processing_notice(w uuid, c text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_embedding_processing_notice(w uuid, c text) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_embedding_request_eligible(request uuid, token uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_embedding_request_eligible(request uuid, token uuid) TO vaartiva_privacy;

REVOKE ALL ON FUNCTION public.vaartiva_embedding_run_cleanup() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_embedding_source_eligible(r uuid, c text) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_embedding_workspace_authorized(c text, w uuid, for_query boolean) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_emit_activity(w uuid, m uuid, o uuid, actor uuid, kind text, resource text, r uuid, recipient uuid, k text) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_end_media_session(p_meeting uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_end_media_session(p_meeting uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_enqueue_keyword(sid uuid, rid uuid, track uuid, consent bigint, q text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_enqueue_keyword(sid uuid, rid uuid, track uuid, consent bigint, q text) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_enqueue_proactive(sid uuid, rid uuid, suggestion uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_enqueue_proactive(sid uuid, rid uuid, suggestion uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_export_authored_meeting_chat(p_export uuid, p_lease uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_export_authored_meeting_chat(p_export uuid, p_lease uuid) TO vaartiva_privacy;

REVOKE ALL ON FUNCTION public.vaartiva_export_collaboration_activity(p_export uuid, p_lease uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_export_collaboration_activity(p_export uuid, p_lease uuid) TO vaartiva_privacy;

REVOKE ALL ON FUNCTION public.vaartiva_export_collaboration_activity_before_knowledge(p_export uuid, p_lease uuid) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_export_collaboration_before_memory(p_export uuid, p_lease uuid) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_export_private_questions(p_export uuid, p_lease uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_export_private_questions(p_export uuid, p_lease uuid) TO vaartiva_privacy;

REVOKE ALL ON FUNCTION public.vaartiva_export_snapshot(p_id uuid, p_lease uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_export_snapshot(p_id uuid, p_lease uuid) TO vaartiva_privacy;

REVOKE ALL ON FUNCTION public.vaartiva_facilitation_current(sid uuid, rid uuid) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_facilitation_granted(sid uuid, u uuid, p text) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_facilitation_observer_allowed(sid uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_facilitation_observer_allowed(sid uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_facilitation_policy_guard() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_facilitation_revoked() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_facilitation_status(sid uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_facilitation_status(sid uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_fail_account_deletion(p_id uuid, p_lease uuid, p_code text, p_request_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_fail_account_deletion(p_id uuid, p_lease uuid, p_code text, p_request_id uuid) TO vaartiva_privacy;

REVOKE ALL ON FUNCTION public.vaartiva_fail_export(p_id uuid, p_lease uuid, p_code text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_fail_export(p_id uuid, p_lease uuid, p_code text) TO vaartiva_privacy;

REVOKE ALL ON FUNCTION public.vaartiva_fail_export_cleanup(p_id uuid, p_lease uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_fail_export_cleanup(p_id uuid, p_lease uuid) TO vaartiva_privacy;

REVOKE ALL ON FUNCTION public.vaartiva_fail_knowledge_ingestion(r uuid, token uuid, code text, terminal boolean, malicious boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_fail_knowledge_ingestion(r uuid, token uuid, code text, terminal boolean, malicious boolean) TO vaartiva_privacy;

REVOKE ALL ON FUNCTION public.vaartiva_fail_media_cleanup(p_session uuid, p_lease uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_fail_media_cleanup(p_session uuid, p_lease uuid) TO vaartiva_meeting_worker;

REVOKE ALL ON FUNCTION public.vaartiva_fail_publication_snapshot(p uuid, token uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_fail_publication_snapshot(p uuid, token uuid) TO vaartiva_privacy;

REVOKE ALL ON FUNCTION public.vaartiva_file_hold_guard() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_file_mention_members(f uuid, p_ids uuid[], p_query text, p_offset integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_file_mention_members(f uuid, p_ids uuid[], p_query text, p_offset integer) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_finish_account_deletion(p_id uuid, p_lease uuid, p_request_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_finish_account_deletion(p_id uuid, p_lease uuid, p_request_id uuid) TO vaartiva_privacy;

REVOKE ALL ON FUNCTION public.vaartiva_finish_embedding(request uuid, token uuid, result jsonb, reported integer, code text, retryable boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_finish_embedding(request uuid, token uuid, result jsonb, reported integer, code text, retryable boolean) TO vaartiva_privacy;

REVOKE ALL ON FUNCTION public.vaartiva_finish_export(p_id uuid, p_lease uuid, p_size integer, p_checksum text, p_ttl_seconds integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_finish_export(p_id uuid, p_lease uuid, p_size integer, p_checksum text, p_ttl_seconds integer) TO vaartiva_privacy;

REVOKE ALL ON FUNCTION public.vaartiva_finish_export_cleanup(p_id uuid, p_lease uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_finish_export_cleanup(p_id uuid, p_lease uuid) TO vaartiva_privacy;

REVOKE ALL ON FUNCTION public.vaartiva_finish_knowledge_cleanup(v uuid, token uuid, remove_original boolean, success boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_finish_knowledge_cleanup(v uuid, token uuid, remove_original boolean, success boolean) TO vaartiva_privacy;

REVOKE ALL ON FUNCTION public.vaartiva_finish_media_cleanup(p_session uuid, p_lease uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_finish_media_cleanup(p_session uuid, p_lease uuid) TO vaartiva_meeting_worker;

REVOKE ALL ON FUNCTION public.vaartiva_finish_meeting_handoff(p_meeting uuid, p_connection uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_finish_meeting_handoff(p_meeting uuid, p_connection uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_finish_note_projection(vid uuid, hash text, projection text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_finish_note_projection(vid uuid, hash text, projection text) TO vaartiva_privacy;

REVOKE ALL ON FUNCTION public.vaartiva_finish_query_embedding(request uuid, reported integer, code text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_finish_query_embedding(request uuid, reported integer, code text) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_finish_workspace_file_cleanup(p_file uuid, p_lease uuid, success boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_finish_workspace_file_cleanup(p_file uuid, p_lease uuid, success boolean) TO vaartiva_app;
GRANT ALL ON FUNCTION public.vaartiva_finish_workspace_file_cleanup(p_file uuid, p_lease uuid, success boolean) TO vaartiva_privacy;

REVOKE ALL ON FUNCTION public.vaartiva_get_deletion_progress(op uuid, w uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_get_deletion_progress(op uuid, w uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_get_knowledge_session(w uuid, m uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_get_knowledge_session(w uuid, m uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_governance_version_guard() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_guest_id() FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_guest_id() TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_guest_issuer_authorized() FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_guest_issuer_authorized() TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_has_schedule(p_meeting uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_has_schedule(p_meeting uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_heartbeat_meeting_connection(p_meeting uuid, p_connection uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_heartbeat_meeting_connection(p_meeting uuid, p_connection uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_import_document_current(did uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_import_document_current(did uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_import_document_deleted() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_import_job_permitted(jid uuid, lease uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_import_job_permitted(jid uuid, lease uuid) TO vaartiva_privacy;

REVOKE ALL ON FUNCTION public.vaartiva_import_proposals_deleted() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_invitation_issuer(p_membership uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_invitation_issuer(p_membership uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_invitation_recipient(p_invitation uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_invitation_recipient(p_invitation uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_issue_privacy_challenge(p_purpose text, p_hash text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_issue_privacy_challenge(p_purpose text, p_hash text) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_join_invitation_anchor(p_digest text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_join_invitation_anchor(p_digest text) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_join_invitation_details(p_meeting uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_join_invitation_details(p_meeting uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_join_invitation_matches(p_meeting uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_join_invitation_matches(p_meeting uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_joinable_occurrence(p_meeting uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_joinable_occurrence(p_meeting uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_keyword_authorized(sid uuid, track uuid, consent bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_keyword_authorized(sid uuid, track uuid, consent bigint) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_keyword_phrase_policy_guard() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_keyword_track_allowed(sid uuid, track uuid, u uuid, consent bigint) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_knowledge_access(s uuid, operation text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_knowledge_access(s uuid, operation text) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_knowledge_account_lifecycle() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_knowledge_delete_guard() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_knowledge_document_access(d uuid, operation text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_knowledge_document_access(d uuid, operation text) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_knowledge_held(d uuid) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_knowledge_hold_guard() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_knowledge_presentation(d uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_knowledge_presentation(d uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_knowledge_run_access(r uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_knowledge_run_access(r uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_knowledge_version_access(v uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_knowledge_version_access(v uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_knowledge_version_guard() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_live_agenda_admission(p_meeting uuid, p_occurrence uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_live_agenda_admission(p_meeting uuid, p_occurrence uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_live_meeting_admission(p_meeting uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_live_meeting_admission(p_meeting uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_local_ai_authorization(w uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_local_ai_authorization(w uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_local_deepgram_meeting(approval jsonb, mid uuid) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_lock_join_link(mid uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_lock_join_link(mid uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_lock_keyword_budget(sid uuid, rid uuid, destination text, conversation uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_lock_keyword_budget(sid uuid, rid uuid, destination text, conversation uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_lock_media_meeting(p_meeting uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_lock_media_meeting(p_meeting uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_lock_meeting(p_meeting uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_lock_meeting(p_meeting uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_lock_poll_scope(p_meeting uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_lock_poll_scope(p_meeting uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_lock_workspace(p_workspace uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_lock_workspace(p_workspace uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_managed_capture_audience(s uuid) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_managed_room_consents(s uuid, v text) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_managed_transcription_mode(w uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_managed_transcription_mode(w uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_measure_assistant_speech(sid uuid, dispatch uuid, gen integer, owner uuid, rid uuid, part integer, characters integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_measure_assistant_speech(sid uuid, dispatch uuid, gen integer, owner uuid, rid uuid, part integer, characters integer) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_media_credential_state(p_meeting uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_media_credential_state(p_meeting uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_meeting_agent_access(w uuid, m uuid, o uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_meeting_agent_access(w uuid, m uuid, o uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_meeting_agent_activity(iid uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_meeting_agent_activity(iid uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_meeting_agent_deleted() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_meeting_chat(p_meeting uuid, p_before bigint, p_after bigint, p_limit integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_meeting_chat(p_meeting uuid, p_before bigint, p_after bigint, p_limit integer) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_meeting_connection_owned(p_meeting uuid, p_connection uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_meeting_connection_owned(p_meeting uuid, p_connection uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_meeting_engagement_participants(p_meeting uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_meeting_engagement_participants(p_meeting uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_meeting_hands(p_meeting uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_meeting_hands(p_meeting uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_meeting_role(p_meeting uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_meeting_role(p_meeting uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_meeting_scope() FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_meeting_scope() TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_memory_access(mid uuid, operation text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_memory_access(mid uuid, operation text) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_memory_cleanup(batch integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_memory_cleanup(batch integer) TO vaartiva_privacy;

REVOKE ALL ON FUNCTION public.vaartiva_memory_source_changed() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_missing_note_projection() FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_missing_note_projection() TO vaartiva_privacy;

REVOKE ALL ON FUNCTION public.vaartiva_named_poll_ballots(p uuid, p_offset integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_named_poll_ballots(p uuid, p_offset integer) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_next_occurrence_preview(p_meeting uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_next_occurrence_preview(p_meeting uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_notes_search_immutable() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_notification_account_cleanup() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_notification_read_guard() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_observe_call(p_meeting uuid, p_session uuid, p_connection uuid, p_created timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_observe_call(p_meeting uuid, p_session uuid, p_connection uuid, p_created timestamp with time zone) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_occurrence_admission_valid(p_occurrence uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_occurrence_admission_valid(p_occurrence uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_openai_approval(sid uuid, deployment uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_openai_approval(sid uuid, deployment uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_owns_ballot(b uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_owns_ballot(b uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_poll_results(p uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_poll_results(p uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_pre_managed_audio_track_gate(tid uuid) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_pre_managed_save_workspace_ai(w uuid, expected integer, changes jsonb, confirmed boolean, local_ready boolean) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_pre_managed_set_transcription(s uuid, expected integer, enabled boolean) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_pre_managed_transcription_status(mid uuid) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_prepare_account_deletion(p_id uuid, p_lease uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_prepare_account_deletion(p_id uuid, p_lease uuid) TO vaartiva_privacy;

REVOKE ALL ON FUNCTION public.vaartiva_prepare_transcript(w uuid, mid uuid, sid uuid, expected integer, segment uuid, rev integer, speaker uuid, t0 timestamp with time zone, t1 timestamp with time zone, hash text, bytes integer, request_hash text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_prepare_transcript(w uuid, mid uuid, sid uuid, expected integer, segment uuid, rev integer, speaker uuid, t0 timestamp with time zone, t1 timestamp with time zone, hash text, bytes integer, request_hash text) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_prepare_workspace_invitation(p_workspace uuid, p_email text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_prepare_workspace_invitation(p_workspace uuid, p_email text) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_private_assistant_access(w uuid, u uuid, m uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_private_assistant_access(w uuid, u uuid, m uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_private_conversation_purge() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_private_keyword_revoked() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_private_sources_invalidate() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_private_user_closed() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_proactive_turn_ms(sid uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_proactive_turn_ms(sid uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_processing_policy_allows(w uuid, p text, v text) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_productivity_source_deleted() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_proposal_created_at() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_public_ai_policy_guard() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_public_ai_published_source(sid uuid, doc uuid, ver uuid, run uuid) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_public_ai_source(sid uuid, doc uuid, ver uuid, run uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_public_ai_source(sid uuid, doc uuid, ver uuid, run uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_public_ai_validate_refs(sid uuid, refs jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_public_ai_validate_refs(sid uuid, refs jsonb) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_public_request_agent(sid uuid, rid uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_public_request_agent(sid uuid, rid uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_publication_authorized(p public.knowledge_publications, m uuid) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_publication_derivative_deleted() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_publication_document_visible(d uuid, operation text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_publication_document_visible(d uuid, operation text) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_publication_guard() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_publication_hold_released() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_publication_ready() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_publication_source_deleted() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_publication_version_failed() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_publication_withdrawal_cleanup() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_publish_before_transcript(r uuid, token uuid, p_blocks jsonb, p_chunks jsonb, p_hash text) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_publish_knowledge(r uuid, token uuid, blocks jsonb, chunks jsonb, hash text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_publish_knowledge(r uuid, token uuid, blocks jsonb, chunks jsonb, hash text) TO vaartiva_privacy;

REVOKE ALL ON FUNCTION public.vaartiva_published_document_guard() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_purge_stopped_caption_finals() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_query_embedding_policy(w uuid, c text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_query_embedding_policy(w uuid, c text) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_read_captions(sid uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_read_captions(sid uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_read_captions_base(sid uuid) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_read_live_captions(sid uuid, mid uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_read_live_captions(sid uuid, mid uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_read_transcript_events(sid uuid, before_time timestamp with time zone, before_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_read_transcript_events(sid uuid, before_time timestamp with time zone, before_id uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_reconcile_knowledge_deletions(batch integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_reconcile_knowledge_deletions(batch integer) TO vaartiva_privacy;

REVOKE ALL ON FUNCTION public.vaartiva_record_knowledge_deletion() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_record_meeting_lifecycle() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_record_processing_consent(s uuid, p text, d text, v text, r uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_record_processing_consent(s uuid, p text, d text, v text, r uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_record_turn_observation(sid uuid, revision integer, leases jsonb, speaking boolean, observed_ms bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_record_turn_observation(sid uuid, revision integer, leases jsonb, speaking boolean, observed_ms bigint) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_registered_user_id() FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_registered_user_id() TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_release_meeting_connection(p_meeting uuid, p_connection uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_release_meeting_connection(p_meeting uuid, p_connection uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_renew_transcription(stream uuid, token uuid, audio_start timestamp with time zone, audio_end timestamp with time zone, active boolean, expected_request integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_renew_transcription(stream uuid, token uuid, audio_start timestamp with time zone, audio_end timestamp with time zone, active boolean, expected_request integer) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_renew_transcription_base(stream uuid, token uuid, audio_start timestamp with time zone, audio_end timestamp with time zone, active boolean, expected_request integer) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_request_agent_speech(sid uuid, iid uuid, suggestion uuid, rid uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_request_agent_speech(sid uuid, iid uuid, suggestion uuid, rid uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_request_ai(sid uuid, rid uuid, enabled boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_request_ai(sid uuid, rid uuid, enabled boolean) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_request_ai_before_voice(sid uuid, rid uuid, enabled boolean) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_request_knowledge_deletion(did uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_request_knowledge_deletion(did uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_request_memory_deletion(mid uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_request_memory_deletion(mid uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_reserve_assistant_speech(sid uuid, dispatch uuid, gen integer, owner uuid, rid uuid, deployment uuid, part integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_reserve_assistant_speech(sid uuid, dispatch uuid, gen integer, owner uuid, rid uuid, deployment uuid, part integer) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_reserve_assistant_spend(s public.meeting_media_sessions, r public.meeting_ai_interactions, deployment uuid, part integer, characters integer) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_reserve_embedding(w uuid, c text, op text, actor uuid, j uuid, items integer, tokens integer) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_reserve_facilitation_check(sid uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_reserve_facilitation_check(sid uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_reserve_openai_turn(sid uuid, dispatch uuid, gen integer, owner uuid, rid uuid, deployment uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_reserve_openai_turn(sid uuid, dispatch uuid, gen integer, owner uuid, rid uuid, deployment uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_reserve_query_embedding(w uuid, c text, tokens integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_reserve_query_embedding(w uuid, c text, tokens integer) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_reserve_transcription(stream uuid, gate jsonb) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_reserved_transcription(stream uuid, gate jsonb) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_retention_execute(p_category text, p_version text, p_limit integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_retention_execute(p_category text, p_version text, p_limit integer) TO vaartiva_privacy;

REVOKE ALL ON FUNCTION public.vaartiva_retention_preview(p_category text, p_version text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_retention_preview(p_category text, p_version text) TO vaartiva_privacy;

REVOKE ALL ON FUNCTION public.vaartiva_retry_failed_media_cleanup(p_session uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_retry_failed_media_cleanup(p_session uuid) TO vaartiva_meeting_worker;

REVOKE ALL ON FUNCTION public.vaartiva_retry_knowledge(v uuid, c jsonb, h text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_retry_knowledge(v uuid, c jsonb, h text) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_retry_knowledge_deletion(op uuid, w uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_retry_knowledge_deletion(op uuid, w uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_retry_source_knowledge(v uuid, c jsonb, h text) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_save_memory(mid uuid, sid uuid, expected integer, body text, cat text, purpose text, pversion text, expiry timestamp with time zone, sources jsonb, digest text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_save_memory(mid uuid, sid uuid, expected integer, body text, cat text, purpose text, pversion text, expiry timestamp with time zone, sources jsonb, digest text) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_save_workspace_ai(w uuid, expected integer, changes jsonb, confirmed boolean, local_ready boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_save_workspace_ai(w uuid, expected integer, changes jsonb, confirmed boolean, local_ready boolean) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_scope_manager(s uuid, m uuid) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_send_meeting_chat(p_meeting uuid, p_request uuid, p_body text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_send_meeting_chat(p_meeting uuid, p_request uuid, p_body text) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_session_overview(p_meeting uuid, p_session uuid, p_occurrence uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_session_overview(p_meeting uuid, p_session uuid, p_occurrence uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_set_embedding_approval(v uuid, c text, policy text, approve boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_set_embedding_approval(v uuid, c text, policy text, approve boolean) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_set_facilitation(sid uuid, rev integer, proactive boolean, keyword boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_set_facilitation(sid uuid, rev integer, proactive boolean, keyword boolean) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_set_knowledge_indexing(s uuid, expected integer, enabled boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_set_knowledge_indexing(s uuid, expected integer, enabled boolean) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_set_meeting_hand(p_meeting uuid, p_target text, p_raised boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_set_meeting_hand(p_meeting uuid, p_target text, p_raised boolean) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_set_memory_preference(w uuid, v text, expected integer, allowed boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_set_memory_preference(w uuid, v text, expected integer, allowed boolean) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_set_query_embedding_approval(w uuid, c text, policy text, approve boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_set_query_embedding_approval(w uuid, c text, policy text, approve boolean) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_set_transcription(s uuid, expected integer, enabled boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_set_transcription(s uuid, expected integer, enabled boolean) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_set_transcription_base(s uuid, expected integer, enabled boolean) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_settle_openai_turn() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_start_media_session(p_meeting uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_start_media_session(p_meeting uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_stop_meeting_transcription() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_store_caption(stream uuid, token uuid, event uuid, rev integer, content text, t0 timestamp with time zone, t1 timestamp with time zone, expected integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_store_caption(stream uuid, token uuid, event uuid, rev integer, content text, t0 timestamp with time zone, t1 timestamp with time zone, expected integer) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_store_transcript_event(tid uuid, stream uuid, token uuid, event uuid, k text, t0 timestamp with time zone, t1 timestamp with time zone, content text, lang text, why text, hash text, expected_request integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_store_transcript_event(tid uuid, stream uuid, token uuid, event uuid, k text, t0 timestamp with time zone, t1 timestamp with time zone, content text, lang text, why text, hash text, expected_request integer) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_store_transcript_event(tid uuid, stream uuid, token uuid, event uuid, k text, t0 timestamp with time zone, t1 timestamp with time zone, content text, lang text, why text, hash text, expected_request integer, score double precision) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_store_transcript_event(tid uuid, stream uuid, token uuid, event uuid, k text, t0 timestamp with time zone, t1 timestamp with time zone, content text, lang text, why text, hash text, expected_request integer, score double precision) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_store_transcript_event_base(tid uuid, stream uuid, token uuid, event uuid, k text, t0 timestamp with time zone, t1 timestamp with time zone, content text, lang text, why text, hash text, expected_request integer) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_sync_scope_identity() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_token_digest() FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_token_digest() TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_token_guest(p_guest uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_token_guest(p_guest uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_token_meeting(p_meeting uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_token_meeting(p_meeting uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_token_workspace(p_workspace uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_token_workspace(p_workspace uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_transcript_consent_state(sid uuid, at_time timestamp with time zone) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_transcript_document_eligible(did uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_transcript_document_eligible(did uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_transcript_gate(w uuid, mid uuid, sid uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_transcript_gate(w uuid, mid uuid, sid uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_transcript_invalidate() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_transcript_job_permitted(job uuid, token uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_transcript_job_permitted(job uuid, token uuid) TO vaartiva_privacy;

REVOKE ALL ON FUNCTION public.vaartiva_transcript_manager(sid uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_transcript_manager(sid uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_transcript_participant_lock() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_transcript_policy_changed() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_transcript_provenance(vid uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_transcript_provenance(vid uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_transcript_publication_guard() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_transcript_reconcile(batch integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_transcript_reconcile(batch integer) TO vaartiva_privacy;

REVOKE ALL ON FUNCTION public.vaartiva_transcript_session_matches(sid uuid, mid uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_transcript_session_matches(sid uuid, mid uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_transcript_version_eligible(vid uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_transcript_version_eligible(vid uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_transcription_base_status(mid uuid) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_transcription_context(sid uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_transcription_context(sid uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_transcription_deployment(w uuid) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_transcription_host(s uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_transcription_host(s uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_transcription_retention(batch integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_transcription_retention(batch integer) TO vaartiva_privacy;

REVOKE ALL ON FUNCTION public.vaartiva_transcription_status(mid uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_transcription_status(mid uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_transcription_stream_matches(sid uuid, tid uuid, stream uuid, token uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_transcription_stream_matches(sid uuid, tid uuid, stream uuid, token uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_transition_publication(p uuid, expected text, decision text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_transition_publication(p uuid, expected text, decision text) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_uuid_setting(p_name text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_uuid_setting(p_name text) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_verify_media_cleanup(p_session uuid, p_lease uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_verify_media_cleanup(p_session uuid, p_lease uuid) TO vaartiva_meeting_worker;

REVOKE ALL ON FUNCTION public.vaartiva_verify_privacy_challenge(p_purpose text, p_hash text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_verify_privacy_challenge(p_purpose text, p_hash text) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_waiting_room_state(mid uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_waiting_room_state(mid uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_withdraw_pending_guest() FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_withdraw_pending_guest() TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_workspace_ai_history(w uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_workspace_ai_history(w uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_workspace_ai_member(w uuid, manage boolean) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_workspace_ai_restrict() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.vaartiva_workspace_file_held(f uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_workspace_file_held(f uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_workspace_has_members(p_workspace uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_workspace_has_members(p_workspace uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_workspace_openai_readiness(w uuid, deployment uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_workspace_openai_readiness(w uuid, deployment uuid) TO vaartiva_app;

REVOKE ALL ON FUNCTION public.vaartiva_workspace_scope() FROM PUBLIC;
GRANT ALL ON FUNCTION public.vaartiva_workspace_scope() TO vaartiva_app;

GRANT SELECT,INSERT ON TABLE public.access_audits TO vaartiva_app;

GRANT SELECT ON TABLE public.admission_requests TO vaartiva_app;

GRANT INSERT(id) ON TABLE public.admission_requests TO vaartiva_app;

GRANT INSERT(workspace_id) ON TABLE public.admission_requests TO vaartiva_app;

GRANT INSERT(meeting_id) ON TABLE public.admission_requests TO vaartiva_app;

GRANT INSERT(user_id) ON TABLE public.admission_requests TO vaartiva_app;

GRANT INSERT(status),UPDATE(status) ON TABLE public.admission_requests TO vaartiva_app;

GRANT INSERT(version) ON TABLE public.admission_requests TO vaartiva_app;

GRANT INSERT(expires_at) ON TABLE public.admission_requests TO vaartiva_app;

GRANT UPDATE(decided_at) ON TABLE public.admission_requests TO vaartiva_app;

GRANT UPDATE(decided_by_membership_id) ON TABLE public.admission_requests TO vaartiva_app;

GRANT INSERT(created_at) ON TABLE public.admission_requests TO vaartiva_app;

GRANT INSERT(updated_at) ON TABLE public.admission_requests TO vaartiva_app;

GRANT INSERT(occurrence_id) ON TABLE public.admission_requests TO vaartiva_app;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.agenda_items TO vaartiva_app;

GRANT SELECT,INSERT ON TABLE public.agent_delegations TO vaartiva_app;

GRANT UPDATE(revoked_at) ON TABLE public.agent_delegations TO vaartiva_app;

GRANT SELECT,INSERT,UPDATE ON TABLE public.agent_executions TO vaartiva_app;

GRANT SELECT ON TABLE public.agent_memories TO vaartiva_app;

GRANT SELECT ON TABLE public.agent_memory_preferences TO vaartiva_app;

GRANT SELECT ON TABLE public.agent_memory_sources TO vaartiva_app;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.auth_accounts TO vaartiva_auth;

GRANT SELECT(user_id) ON TABLE public.auth_accounts TO vaartiva_app;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.auth_rate_limits TO vaartiva_auth;
GRANT SELECT,INSERT,UPDATE ON TABLE public.auth_rate_limits TO vaartiva_app;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.auth_sessions TO vaartiva_auth;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.auth_verifications TO vaartiva_auth;

GRANT SELECT,INSERT,UPDATE ON TABLE public.collaborative_document_states TO vaartiva_app;

GRANT SELECT,INSERT,UPDATE ON TABLE public.collaborative_documents TO vaartiva_app;

GRANT SELECT,INSERT,DELETE ON TABLE public.comment_mentions TO vaartiva_app;

GRANT UPDATE(seen_at) ON TABLE public.comment_mentions TO vaartiva_app;

GRANT SELECT,INSERT ON TABLE public.connector_action_executions TO vaartiva_app;

GRANT UPDATE(status) ON TABLE public.connector_action_executions TO vaartiva_app;

GRANT UPDATE(attempts) ON TABLE public.connector_action_executions TO vaartiva_app;

GRANT UPDATE(generation) ON TABLE public.connector_action_executions TO vaartiva_app;

GRANT UPDATE(lease_token) ON TABLE public.connector_action_executions TO vaartiva_app;

GRANT UPDATE(lease_until) ON TABLE public.connector_action_executions TO vaartiva_app;

GRANT UPDATE(next_attempt_at) ON TABLE public.connector_action_executions TO vaartiva_app;

GRANT UPDATE(dispatched_at) ON TABLE public.connector_action_executions TO vaartiva_app;

GRANT UPDATE(completed_at) ON TABLE public.connector_action_executions TO vaartiva_app;

GRANT UPDATE(error_code) ON TABLE public.connector_action_executions TO vaartiva_app;

GRANT UPDATE(result) ON TABLE public.connector_action_executions TO vaartiva_app;

GRANT UPDATE(updated_at) ON TABLE public.connector_action_executions TO vaartiva_app;

GRANT SELECT,INSERT ON TABLE public.connector_action_proposals TO vaartiva_app;

GRANT UPDATE(status) ON TABLE public.connector_action_proposals TO vaartiva_app;

GRANT UPDATE(decided_at) ON TABLE public.connector_action_proposals TO vaartiva_app;

GRANT SELECT,INSERT ON TABLE public.connector_document_imports TO vaartiva_app;

GRANT SELECT,INSERT,UPDATE ON TABLE public.connector_sync_records TO vaartiva_app;

GRANT SELECT,INSERT,UPDATE ON TABLE public.connector_sync_scopes TO vaartiva_app;

GRANT SELECT,UPDATE ON TABLE public.connector_webhook_inbox TO vaartiva_app;

GRANT SELECT,INSERT ON TABLE public.document_recoveries TO vaartiva_app;

GRANT SELECT,INSERT ON TABLE public.document_versions TO vaartiva_app;

GRANT SELECT ON TABLE public.embedding_configurations TO vaartiva_app;

GRANT SELECT ON TABLE public.embedding_processing_approvals TO vaartiva_app;

GRANT SELECT ON TABLE public.embedding_query_approvals TO vaartiva_app;

GRANT SELECT ON TABLE public.embedding_usage TO vaartiva_app;

GRANT SELECT ON TABLE public.embedding_workspace_policies TO vaartiva_app;

GRANT SELECT,INSERT ON TABLE public.facilitator_suggestions TO vaartiva_app;

GRANT UPDATE(status) ON TABLE public.facilitator_suggestions TO vaartiva_app;

GRANT UPDATE(updated_at) ON TABLE public.facilitator_suggestions TO vaartiva_app;

GRANT SELECT,INSERT,UPDATE ON TABLE public.file_comments TO vaartiva_app;

GRANT SELECT,INSERT ON TABLE public.guest_identities TO vaartiva_app;

GRANT UPDATE(status) ON TABLE public.guest_identities TO vaartiva_app;

GRANT UPDATE(admitted_at) ON TABLE public.guest_identities TO vaartiva_app;

GRANT UPDATE(admitted_by_membership_id) ON TABLE public.guest_identities TO vaartiva_app;

GRANT UPDATE(denied_at) ON TABLE public.guest_identities TO vaartiva_app;

GRANT UPDATE(revoked_at) ON TABLE public.guest_identities TO vaartiva_app;

GRANT INSERT(occurrence_id) ON TABLE public.guest_identities TO vaartiva_app;

GRANT SELECT,INSERT ON TABLE public.guest_invitations TO vaartiva_app;

GRANT UPDATE(redeemed_at) ON TABLE public.guest_invitations TO vaartiva_app;

GRANT UPDATE(revoked_at) ON TABLE public.guest_invitations TO vaartiva_app;

GRANT SELECT,INSERT ON TABLE public.guest_sessions TO vaartiva_app;

GRANT UPDATE(revoked_at) ON TABLE public.guest_sessions TO vaartiva_app;

GRANT SELECT,INSERT ON TABLE public.integration_authorization_attempts TO vaartiva_app;

GRANT UPDATE(sealed) ON TABLE public.integration_authorization_attempts TO vaartiva_app;

GRANT UPDATE(consumed_at) ON TABLE public.integration_authorization_attempts TO vaartiva_app;

GRANT UPDATE(code_hash) ON TABLE public.integration_authorization_attempts TO vaartiva_app;

GRANT SELECT,INSERT ON TABLE public.integration_connections TO vaartiva_app;

GRANT UPDATE(status) ON TABLE public.integration_connections TO vaartiva_app;

GRANT UPDATE(authorization_revision) ON TABLE public.integration_connections TO vaartiva_app;

GRANT UPDATE(credential) ON TABLE public.integration_connections TO vaartiva_app;

GRANT UPDATE(credential_version) ON TABLE public.integration_connections TO vaartiva_app;

GRANT UPDATE(expires_at) ON TABLE public.integration_connections TO vaartiva_app;

GRANT UPDATE(refresh_lease) ON TABLE public.integration_connections TO vaartiva_app;

GRANT UPDATE(refresh_until) ON TABLE public.integration_connections TO vaartiva_app;

GRANT UPDATE(provider_revocation) ON TABLE public.integration_connections TO vaartiva_app;

GRANT SELECT,INSERT,DELETE ON TABLE public.knowledge_access_grants TO vaartiva_app;

GRANT UPDATE(permission) ON TABLE public.knowledge_access_grants TO vaartiva_app;

GRANT SELECT ON TABLE public.knowledge_chunks TO vaartiva_app;

GRANT SELECT ON TABLE public.knowledge_deletion_operations TO vaartiva_app;

GRANT SELECT,INSERT ON TABLE public.knowledge_document_versions TO vaartiva_app;

GRANT SELECT,INSERT ON TABLE public.knowledge_documents TO vaartiva_app;

GRANT UPDATE(title) ON TABLE public.knowledge_documents TO vaartiva_app;

GRANT UPDATE(deleted_at) ON TABLE public.knowledge_documents TO vaartiva_app;

GRANT SELECT ON TABLE public.knowledge_embedding_jobs TO vaartiva_app;

GRANT SELECT ON TABLE public.knowledge_embeddings TO vaartiva_app;

GRANT SELECT ON TABLE public.knowledge_ingestion_runs TO vaartiva_app;

GRANT SELECT,INSERT ON TABLE public.knowledge_scopes TO vaartiva_app;

GRANT SELECT,INSERT ON TABLE public.meeting_access_links TO vaartiva_app;

GRANT UPDATE(delivery) ON TABLE public.meeting_access_links TO vaartiva_app;

GRANT UPDATE(revoked_at) ON TABLE public.meeting_access_links TO vaartiva_app;

GRANT SELECT,INSERT,UPDATE ON TABLE public.meeting_agendas TO vaartiva_app;

GRANT SELECT,INSERT ON TABLE public.meeting_agent_instances TO vaartiva_app;

GRANT UPDATE(status) ON TABLE public.meeting_agent_instances TO vaartiva_app;

GRANT UPDATE(revision) ON TABLE public.meeting_agent_instances TO vaartiva_app;

GRANT UPDATE(updated_at) ON TABLE public.meeting_agent_instances TO vaartiva_app;

GRANT SELECT,INSERT,UPDATE ON TABLE public.meeting_decisions TO vaartiva_app;

GRANT SELECT ON TABLE public.meeting_knowledge_indexing TO vaartiva_app;

GRANT SELECT,INSERT ON TABLE public.meeting_occurrences TO vaartiva_app;

GRANT UPDATE(starts_at) ON TABLE public.meeting_occurrences TO vaartiva_app;

GRANT UPDATE(ends_at) ON TABLE public.meeting_occurrences TO vaartiva_app;

GRANT UPDATE(status) ON TABLE public.meeting_occurrences TO vaartiva_app;

GRANT UPDATE(overridden_at) ON TABLE public.meeting_occurrences TO vaartiva_app;

GRANT UPDATE(cancelled_at) ON TABLE public.meeting_occurrences TO vaartiva_app;

GRANT SELECT,INSERT ON TABLE public.meeting_participants TO vaartiva_app;

GRANT SELECT,INSERT,UPDATE ON TABLE public.meeting_polls TO vaartiva_app;

GRANT SELECT ON TABLE public.meeting_processing_consents TO vaartiva_app;

GRANT SELECT,INSERT ON TABLE public.meeting_schedules TO vaartiva_app;

GRANT UPDATE(local_date) ON TABLE public.meeting_schedules TO vaartiva_app;

GRANT UPDATE(local_time) ON TABLE public.meeting_schedules TO vaartiva_app;

GRANT UPDATE(timezone) ON TABLE public.meeting_schedules TO vaartiva_app;

GRANT UPDATE(disambiguation) ON TABLE public.meeting_schedules TO vaartiva_app;

GRANT UPDATE(duration_minutes) ON TABLE public.meeting_schedules TO vaartiva_app;

GRANT UPDATE(recurrence) ON TABLE public.meeting_schedules TO vaartiva_app;

GRANT UPDATE(cancelled_at) ON TABLE public.meeting_schedules TO vaartiva_app;

GRANT SELECT(id),INSERT(id) ON TABLE public.meetings TO vaartiva_app;

GRANT SELECT(workspace_id),INSERT(workspace_id) ON TABLE public.meetings TO vaartiva_app;

GRANT SELECT(created_by_membership_id),INSERT(created_by_membership_id) ON TABLE public.meetings TO vaartiva_app;

GRANT SELECT(title),INSERT(title),UPDATE(title) ON TABLE public.meetings TO vaartiva_app;

GRANT SELECT(description),INSERT(description),UPDATE(description) ON TABLE public.meetings TO vaartiva_app;

GRANT SELECT(status) ON TABLE public.meetings TO vaartiva_app;

GRANT SELECT(scheduled_at),INSERT(scheduled_at),UPDATE(scheduled_at) ON TABLE public.meetings TO vaartiva_app;

GRANT SELECT(started_at) ON TABLE public.meetings TO vaartiva_app;

GRANT SELECT(ended_at) ON TABLE public.meetings TO vaartiva_app;

GRANT SELECT(created_at) ON TABLE public.meetings TO vaartiva_app;

GRANT SELECT(updated_at) ON TABLE public.meetings TO vaartiva_app;

GRANT SELECT(version) ON TABLE public.meetings TO vaartiva_app;

GRANT SELECT(public_meeting_id),INSERT(public_meeting_id) ON TABLE public.meetings TO vaartiva_app;

GRANT INSERT(invitation_token_digest) ON TABLE public.meetings TO vaartiva_app;

GRANT SELECT(requires_passcode),INSERT(requires_passcode) ON TABLE public.meetings TO vaartiva_app;

GRANT INSERT(passcode_hash) ON TABLE public.meetings TO vaartiva_app;

GRANT SELECT ON TABLE public.poll_ballots TO vaartiva_app;

GRANT SELECT,INSERT,DELETE ON TABLE public.poll_options TO vaartiva_app;

GRANT SELECT ON TABLE public.poll_selections TO vaartiva_app;

GRANT SELECT,INSERT ON TABLE public.private_assistant_conversations TO vaartiva_app;

GRANT UPDATE(deleted_at) ON TABLE public.private_assistant_conversations TO vaartiva_app;

GRANT UPDATE(updated_at) ON TABLE public.private_assistant_conversations TO vaartiva_app;

GRANT SELECT ON TABLE public.private_assistant_messages TO vaartiva_app;

GRANT INSERT(conversation_id) ON TABLE public.private_assistant_messages TO vaartiva_app;

GRANT INSERT(id) ON TABLE public.private_assistant_messages TO vaartiva_app;

GRANT INSERT(request_digest) ON TABLE public.private_assistant_messages TO vaartiva_app;

GRANT INSERT(question) ON TABLE public.private_assistant_messages TO vaartiva_app;

GRANT INSERT(execution_id) ON TABLE public.private_assistant_messages TO vaartiva_app;

GRANT INSERT(created_at) ON TABLE public.private_assistant_messages TO vaartiva_app;

GRANT INSERT(keyword_session_id) ON TABLE public.private_assistant_messages TO vaartiva_app;

GRANT INSERT(keyword_track_id) ON TABLE public.private_assistant_messages TO vaartiva_app;

GRANT INSERT(keyword_consent_sequence) ON TABLE public.private_assistant_messages TO vaartiva_app;

GRANT INSERT(agent_instance_id) ON TABLE public.private_assistant_messages TO vaartiva_app;

GRANT INSERT(delegation_id) ON TABLE public.private_assistant_messages TO vaartiva_app;

GRANT INSERT(destination) ON TABLE public.private_assistant_messages TO vaartiva_app;

GRANT SELECT,INSERT ON TABLE public.security_events TO vaartiva_app;
GRANT INSERT ON TABLE public.security_events TO vaartiva_auth;

GRANT SELECT ON TABLE public.transcript_segment_revisions TO vaartiva_app;

GRANT SELECT ON TABLE public.transcript_segments TO vaartiva_app;

GRANT SELECT ON TABLE public.user_notifications TO vaartiva_app;

GRANT UPDATE(read_at) ON TABLE public.user_notifications TO vaartiva_app;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.users TO vaartiva_auth;

GRANT SELECT(id) ON TABLE public.users TO vaartiva_app;

GRANT SELECT(email) ON TABLE public.users TO vaartiva_app;

GRANT SELECT(display_name),UPDATE(display_name) ON TABLE public.users TO vaartiva_app;

GRANT SELECT(created_at) ON TABLE public.users TO vaartiva_app;

GRANT SELECT(updated_at) ON TABLE public.users TO vaartiva_app;

GRANT SELECT(email_verified) ON TABLE public.users TO vaartiva_app;

GRANT SELECT(avatar_object_key),UPDATE(avatar_object_key) ON TABLE public.users TO vaartiva_app;

GRANT SELECT(theme),UPDATE(theme) ON TABLE public.users TO vaartiva_app;

GRANT SELECT(timezone),UPDATE(timezone) ON TABLE public.users TO vaartiva_app;

GRANT SELECT(lifecycle_state) ON TABLE public.users TO vaartiva_app;

GRANT SELECT(deletion_requested_at) ON TABLE public.users TO vaartiva_app;

GRANT SELECT,INSERT,UPDATE ON TABLE public.workspace_files TO vaartiva_app;

GRANT SELECT,INSERT ON TABLE public.workspace_invitations TO vaartiva_app;

GRANT UPDATE(token_hash) ON TABLE public.workspace_invitations TO vaartiva_app;

GRANT UPDATE(status) ON TABLE public.workspace_invitations TO vaartiva_app;

GRANT UPDATE(delivery_status) ON TABLE public.workspace_invitations TO vaartiva_app;

GRANT UPDATE(expires_at) ON TABLE public.workspace_invitations TO vaartiva_app;

GRANT UPDATE(last_issued_at) ON TABLE public.workspace_invitations TO vaartiva_app;

GRANT UPDATE(accepted_at) ON TABLE public.workspace_invitations TO vaartiva_app;

GRANT UPDATE(accepted_by_user_id) ON TABLE public.workspace_invitations TO vaartiva_app;

GRANT UPDATE(revoked_at) ON TABLE public.workspace_invitations TO vaartiva_app;

GRANT UPDATE(revoked_by_membership_id) ON TABLE public.workspace_invitations TO vaartiva_app;

GRANT SELECT,INSERT ON TABLE public.workspace_members TO vaartiva_app;

GRANT UPDATE(role) ON TABLE public.workspace_members TO vaartiva_app;

GRANT UPDATE(removed_at) ON TABLE public.workspace_members TO vaartiva_app;

GRANT SELECT,INSERT,UPDATE ON TABLE public.workspace_tasks TO vaartiva_app;

GRANT SELECT,INSERT ON TABLE public.workspaces TO vaartiva_app;

GRANT UPDATE(name) ON TABLE public.workspaces TO vaartiva_app;

COMMIT;

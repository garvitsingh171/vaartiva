BEGIN;

CREATE TYPE workspace_invitation_status AS ENUM ('PENDING', 'ACCEPTED', 'REVOKED', 'EXPIRED');
CREATE TYPE invitation_delivery_status AS ENUM ('PENDING', 'SENT', 'FAILED');

CREATE TABLE workspace_invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  email text NOT NULL,
  role workspace_role NOT NULL,
  token_hash text NOT NULL,
  status workspace_invitation_status NOT NULL DEFAULT 'PENDING',
  delivery_status invitation_delivery_status NOT NULL DEFAULT 'PENDING',
  invited_by_membership_id uuid NOT NULL,
  expires_at timestamptz(6) NOT NULL,
  last_issued_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  accepted_at timestamptz(6),
  accepted_by_user_id uuid,
  revoked_at timestamptz(6),
  revoked_by_membership_id uuid,
  created_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT workspace_invitations_workspace_fk FOREIGN KEY (workspace_id)
    REFERENCES workspaces(id) ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT workspace_invitations_issuer_fk FOREIGN KEY (workspace_id, invited_by_membership_id)
    REFERENCES workspace_members(workspace_id, id) ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT workspace_invitations_recipient_fk FOREIGN KEY (accepted_by_user_id)
    REFERENCES users(id) ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT workspace_invitations_revoker_fk FOREIGN KEY (workspace_id, revoked_by_membership_id)
    REFERENCES workspace_members(workspace_id, id) ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT workspace_invitations_role_allowed CHECK (role IN ('ADMIN'::workspace_role, 'MEMBER'::workspace_role)),
  CONSTRAINT workspace_invitations_email_normalized CHECK (
    email = lower(btrim(email)) AND email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
  ),
  CONSTRAINT workspace_invitations_expiry_valid CHECK (expires_at > created_at AND expires_at > last_issued_at),
  CONSTRAINT workspace_invitations_state_valid CHECK (
    (status = 'ACCEPTED' AND accepted_at IS NOT NULL AND accepted_by_user_id IS NOT NULL
      AND revoked_at IS NULL AND revoked_by_membership_id IS NULL)
    OR (status = 'REVOKED' AND revoked_at IS NOT NULL AND revoked_by_membership_id IS NOT NULL
      AND accepted_at IS NULL AND accepted_by_user_id IS NULL)
    OR (status IN ('PENDING', 'EXPIRED') AND accepted_at IS NULL AND accepted_by_user_id IS NULL
      AND revoked_at IS NULL AND revoked_by_membership_id IS NULL)
  )
);
CREATE UNIQUE INDEX workspace_invitations_token_hash_uq ON workspace_invitations(token_hash);
CREATE UNIQUE INDEX workspace_invitations_one_pending_email_uq
  ON workspace_invitations(workspace_id, email) WHERE status = 'PENDING'::workspace_invitation_status;
CREATE INDEX workspace_invitations_list_idx ON workspace_invitations(workspace_id, created_at DESC, id);

CREATE FUNCTION guard_workspace_invitation()
RETURNS trigger LANGUAGE plpgsql AS $$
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
CREATE TRIGGER workspace_invitations_guard
  BEFORE INSERT OR UPDATE ON workspace_invitations
  FOR EACH ROW EXECUTE FUNCTION guard_workspace_invitation();
CREATE TRIGGER workspace_invitations_set_updated_at
  BEFORE UPDATE ON workspace_invitations
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE access_audits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  meeting_id uuid,
  actor_user_id uuid,
  actor_guest_id uuid,
  actor_membership_id uuid,
  action text NOT NULL,
  target_type text NOT NULL,
  target_id uuid NOT NULL,
  previous_value text,
  resulting_value text,
  request_id uuid NOT NULL,
  occurred_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT access_audits_workspace_fk FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT access_audits_one_actor CHECK (num_nonnulls(actor_user_id, actor_guest_id) = 1),
  CONSTRAINT access_audits_action_not_blank CHECK (length(btrim(action)) > 0 AND length(btrim(target_type)) > 0)
);
CREATE INDEX access_audits_workspace_time_idx ON access_audits(workspace_id, occurred_at DESC);
CREATE FUNCTION prevent_access_audit_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'access audit records are append-only' USING ERRCODE = '55000';
END;
$$;
CREATE TRIGGER access_audits_append_only
  BEFORE UPDATE OR DELETE ON access_audits
  FOR EACH ROW EXECUTE FUNCTION prevent_access_audit_mutation();

COMMIT;

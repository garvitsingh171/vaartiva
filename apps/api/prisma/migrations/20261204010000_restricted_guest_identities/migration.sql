BEGIN;

CREATE TYPE guest_admission_status AS ENUM ('PENDING', 'ADMITTED', 'DENIED', 'REVOKED');

CREATE TABLE guest_invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  meeting_id uuid NOT NULL,
  issued_by_membership_id uuid NOT NULL,
  token_hash text NOT NULL,
  expires_at timestamptz(6) NOT NULL,
  redeemed_at timestamptz(6),
  revoked_at timestamptz(6),
  created_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT guest_invitations_workspace_fk FOREIGN KEY (workspace_id)
    REFERENCES workspaces(id) ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT guest_invitations_meeting_fk FOREIGN KEY (workspace_id, meeting_id)
    REFERENCES meetings(workspace_id, id) ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT guest_invitations_issuer_fk FOREIGN KEY (workspace_id, issued_by_membership_id)
    REFERENCES workspace_members(workspace_id, id) ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT guest_invitations_scope_id_uq UNIQUE (workspace_id, meeting_id, id),
  CONSTRAINT guest_invitations_expiry_valid CHECK (expires_at > created_at),
  CONSTRAINT guest_invitations_lifecycle_valid CHECK (redeemed_at IS NULL OR revoked_at IS NULL)
);
CREATE UNIQUE INDEX guest_invitations_token_hash_uq ON guest_invitations(token_hash);
CREATE INDEX guest_invitations_meeting_list_idx ON guest_invitations(workspace_id, meeting_id, created_at DESC);
CREATE INDEX guest_invitations_issuer_fk_idx ON guest_invitations(workspace_id, issued_by_membership_id);
CREATE FUNCTION guard_guest_invitation_transition()
RETURNS trigger LANGUAGE plpgsql AS $$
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
CREATE TRIGGER guest_invitations_transition_guard BEFORE INSERT OR UPDATE ON guest_invitations
  FOR EACH ROW EXECUTE FUNCTION guard_guest_invitation_transition();
CREATE TRIGGER guest_invitations_set_updated_at BEFORE UPDATE ON guest_invitations
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE guest_identities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  meeting_id uuid NOT NULL,
  invitation_id uuid NOT NULL,
  display_name text NOT NULL,
  status guest_admission_status NOT NULL DEFAULT 'PENDING',
  expires_at timestamptz(6) NOT NULL,
  admitted_at timestamptz(6),
  admitted_by_membership_id uuid,
  denied_at timestamptz(6),
  revoked_at timestamptz(6),
  created_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT guest_identities_workspace_fk FOREIGN KEY (workspace_id)
    REFERENCES workspaces(id) ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT guest_identities_meeting_fk FOREIGN KEY (workspace_id, meeting_id)
    REFERENCES meetings(workspace_id, id) ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT guest_identities_invitation_fk FOREIGN KEY (workspace_id, meeting_id, invitation_id)
    REFERENCES guest_invitations(workspace_id, meeting_id, id) ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT guest_identities_admitter_fk FOREIGN KEY (workspace_id, admitted_by_membership_id)
    REFERENCES workspace_members(workspace_id, id) ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT guest_identities_scope_id_uq UNIQUE (workspace_id, meeting_id, id),
  CONSTRAINT guest_identities_scope_invitation_uq UNIQUE (workspace_id, meeting_id, invitation_id),
  CONSTRAINT guest_identities_name_valid CHECK (length(btrim(display_name)) BETWEEN 1 AND 100),
  CONSTRAINT guest_identities_expiry_valid CHECK (expires_at > created_at),
  CONSTRAINT guest_identities_state_valid CHECK (
    (status = 'PENDING' AND admitted_at IS NULL AND admitted_by_membership_id IS NULL AND denied_at IS NULL AND revoked_at IS NULL)
    OR (status = 'ADMITTED' AND admitted_at IS NOT NULL AND admitted_by_membership_id IS NOT NULL AND denied_at IS NULL AND revoked_at IS NULL)
    OR (status = 'DENIED' AND denied_at IS NOT NULL AND admitted_at IS NULL AND admitted_by_membership_id IS NULL AND revoked_at IS NULL)
    OR (status = 'REVOKED' AND revoked_at IS NOT NULL AND denied_at IS NULL)
  )
);
CREATE UNIQUE INDEX guest_identities_invitation_uq ON guest_identities(invitation_id);
CREATE INDEX guest_identities_meeting_status_idx ON guest_identities(workspace_id, meeting_id, status);
CREATE TRIGGER guest_identities_set_updated_at BEFORE UPDATE ON guest_identities
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE FUNCTION guard_guest_identity_transition()
RETURNS trigger LANGUAGE plpgsql AS $$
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
CREATE TRIGGER guest_identities_transition_guard BEFORE INSERT OR UPDATE ON guest_identities
  FOR EACH ROW EXECUTE FUNCTION guard_guest_identity_transition();

CREATE TABLE guest_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  guest_id uuid NOT NULL,
  token_hash text NOT NULL,
  expires_at timestamptz(6) NOT NULL,
  revoked_at timestamptz(6),
  created_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT guest_sessions_guest_fk FOREIGN KEY (guest_id)
    REFERENCES guest_identities(id) ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT guest_sessions_expiry_valid CHECK (expires_at > created_at)
);
CREATE UNIQUE INDEX guest_sessions_token_hash_uq ON guest_sessions(token_hash);
CREATE INDEX guest_sessions_guest_idx ON guest_sessions(guest_id);

-- Existing registered roster records retain their membership FK and unique key.
ALTER TABLE meeting_participants ALTER COLUMN workspace_member_id DROP NOT NULL;
ALTER TABLE meeting_participants ADD COLUMN guest_identity_id uuid;
ALTER TABLE meeting_participants ADD CONSTRAINT meeting_participants_one_identity
  CHECK (num_nonnulls(workspace_member_id, guest_identity_id) = 1);
ALTER TABLE meeting_participants ADD CONSTRAINT meeting_participants_guest_role
  CHECK (guest_identity_id IS NULL OR role = 'PARTICIPANT'::meeting_participant_role);
ALTER TABLE meeting_participants ADD CONSTRAINT meeting_participants_guest_fk
  FOREIGN KEY (workspace_id, meeting_id, guest_identity_id)
  REFERENCES guest_identities(workspace_id, meeting_id, id) ON DELETE RESTRICT ON UPDATE NO ACTION;
CREATE UNIQUE INDEX meeting_participants_meeting_guest_uq
  ON meeting_participants(workspace_id, meeting_id, guest_identity_id);

CREATE OR REPLACE FUNCTION require_active_meeting_membership()
RETURNS trigger LANGUAGE plpgsql AS $$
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

CREATE FUNCTION require_admitted_guest_participant()
RETURNS trigger LANGUAGE plpgsql AS $$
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
CREATE TRIGGER meeting_participants_guest_guard
  BEFORE INSERT OR UPDATE OF workspace_id, meeting_id, workspace_member_id, guest_identity_id, role
  ON meeting_participants FOR EACH ROW EXECUTE FUNCTION require_admitted_guest_participant();

CREATE FUNCTION require_admitted_guest_roster()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'ADMITTED'::guest_admission_status
    AND NOT EXISTS (SELECT 1 FROM meeting_participants WHERE guest_identity_id = NEW.id) THEN
    RAISE EXCEPTION 'admitted guest requires a durable participant' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER guest_identities_require_roster
  AFTER INSERT OR UPDATE ON guest_identities DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION require_admitted_guest_roster();

COMMIT;

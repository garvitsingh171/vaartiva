BEGIN;

-- Vaartiva core PostgreSQL schema.
-- This migration is intentionally forward-only: production recovery uses backups and reviewed
-- forward migrations rather than an automatic destructive rollback.

CREATE EXTENSION vector;

CREATE TYPE workspace_role AS ENUM ('OWNER', 'ADMIN', 'MEMBER');
CREATE TYPE meeting_status AS ENUM ('SCHEDULED', 'IN_PROGRESS', 'ENDED', 'CANCELLED');
CREATE TYPE meeting_participant_role AS ENUM ('HOST', 'CO_HOST', 'PARTICIPANT');

CREATE FUNCTION set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := clock_timestamp();
  RETURN NEW;
END;
$$;

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL,
  display_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT users_email_not_blank CHECK (length(btrim(email)) > 0),
  CONSTRAINT users_display_name_not_blank CHECK (length(btrim(display_name)) > 0)
);

CREATE UNIQUE INDEX users_email_normalized_uq ON users (lower(btrim(email)));

CREATE TABLE workspaces (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT workspaces_name_not_blank CHECK (length(btrim(name)) > 0)
);

CREATE TABLE workspace_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  role workspace_role NOT NULL,
  removed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT workspace_members_removed_at_valid
    CHECK (removed_at IS NULL OR removed_at >= created_at),
  CONSTRAINT workspace_members_workspace_fk
    FOREIGN KEY (workspace_id) REFERENCES workspaces (id) ON DELETE RESTRICT,
  CONSTRAINT workspace_members_user_fk
    FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT,
  CONSTRAINT workspace_members_workspace_id_id_uq UNIQUE (workspace_id, id)
);

CREATE UNIQUE INDEX workspace_members_one_active_user_uq
  ON workspace_members (workspace_id, user_id)
  WHERE removed_at IS NULL;
CREATE INDEX workspace_members_user_fk_idx ON workspace_members (user_id);
CREATE INDEX workspace_members_active_by_user_idx
  ON workspace_members (user_id, workspace_id)
  WHERE removed_at IS NULL;

CREATE TABLE meetings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  created_by_membership_id uuid NOT NULL,
  title text NOT NULL,
  description text,
  status meeting_status NOT NULL DEFAULT 'SCHEDULED',
  scheduled_at timestamptz,
  started_at timestamptz,
  ended_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT meetings_title_not_blank CHECK (length(btrim(title)) > 0),
  CONSTRAINT meetings_lifecycle_timestamps_valid CHECK (
    (status = 'SCHEDULED'::meeting_status AND started_at IS NULL AND ended_at IS NULL)
    OR (status = 'IN_PROGRESS'::meeting_status AND started_at IS NOT NULL AND ended_at IS NULL)
    OR (status = 'ENDED'::meeting_status AND started_at IS NOT NULL AND ended_at IS NOT NULL)
    OR (status = 'CANCELLED'::meeting_status AND started_at IS NULL AND ended_at IS NULL)
  ),
  CONSTRAINT meetings_end_not_before_start CHECK (
    ended_at IS NULL OR (started_at IS NOT NULL AND ended_at >= started_at)
  ),
  CONSTRAINT meetings_workspace_fk
    FOREIGN KEY (workspace_id) REFERENCES workspaces (id) ON DELETE RESTRICT,
  CONSTRAINT meetings_creator_membership_fk
    FOREIGN KEY (workspace_id, created_by_membership_id)
    REFERENCES workspace_members (workspace_id, id) ON DELETE RESTRICT,
  CONSTRAINT meetings_workspace_id_id_uq UNIQUE (workspace_id, id)
);

CREATE INDEX meetings_creator_membership_fk_idx
  ON meetings (workspace_id, created_by_membership_id);
CREATE INDEX meetings_workspace_status_created_idx
  ON meetings (workspace_id, status, created_at DESC);
CREATE INDEX meetings_scheduled_workspace_idx
  ON meetings (workspace_id, scheduled_at)
  WHERE status = 'SCHEDULED'::meeting_status AND scheduled_at IS NOT NULL;

CREATE TABLE meeting_participants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  meeting_id uuid NOT NULL,
  workspace_member_id uuid NOT NULL,
  role meeting_participant_role NOT NULL,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT meeting_participants_meeting_fk
    FOREIGN KEY (workspace_id, meeting_id)
    REFERENCES meetings (workspace_id, id) ON DELETE RESTRICT,
  CONSTRAINT meeting_participants_membership_fk
    FOREIGN KEY (workspace_id, workspace_member_id)
    REFERENCES workspace_members (workspace_id, id) ON DELETE RESTRICT,
  CONSTRAINT meeting_participants_meeting_member_uq
    UNIQUE (workspace_id, meeting_id, workspace_member_id)
);

CREATE INDEX meeting_participants_membership_fk_idx
  ON meeting_participants (workspace_id, workspace_member_id);

CREATE TRIGGER users_set_updated_at
BEFORE UPDATE ON users
FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER workspaces_set_updated_at
BEFORE UPDATE ON workspaces
FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER workspace_members_set_updated_at
BEFORE UPDATE ON workspace_members
FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER meetings_set_updated_at
BEFORE UPDATE ON meetings
FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER meeting_participants_set_updated_at
BEFORE UPDATE ON meeting_participants
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE FUNCTION lock_workspace_membership_scope()
RETURNS trigger
LANGUAGE plpgsql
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

CREATE TRIGGER workspace_members_lock_scope
BEFORE INSERT OR UPDATE OR DELETE ON workspace_members
FOR EACH ROW EXECUTE FUNCTION lock_workspace_membership_scope();

CREATE FUNCTION require_active_workspace_owner()
RETURNS trigger
LANGUAGE plpgsql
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

CREATE CONSTRAINT TRIGGER workspaces_require_active_owner
AFTER INSERT OR UPDATE OR DELETE ON workspaces
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION require_active_workspace_owner();
CREATE CONSTRAINT TRIGGER workspace_members_require_active_owner
AFTER INSERT OR UPDATE OR DELETE ON workspace_members
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION require_active_workspace_owner();

CREATE FUNCTION prevent_workspace_membership_delete()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'workspace membership records are retained; set removed_at to revoke access'
    USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER workspace_members_no_delete
BEFORE DELETE ON workspace_members
FOR EACH ROW EXECUTE FUNCTION prevent_workspace_membership_delete();

CREATE FUNCTION require_active_meeting_membership()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  membership_removed_at timestamptz;
  membership_id uuid;
BEGIN
  IF TG_TABLE_NAME = 'meetings' THEN
    membership_id := NEW.created_by_membership_id;
  ELSE
    membership_id := NEW.workspace_member_id;
  END IF;

  SELECT removed_at
    INTO membership_removed_at
  FROM workspace_members
  WHERE workspace_id = NEW.workspace_id
    AND id = membership_id
  FOR UPDATE;

  IF FOUND AND membership_removed_at IS NOT NULL THEN
    RAISE EXCEPTION 'meeting creator and participants must be active workspace members'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER meetings_creator_must_be_active_member
BEFORE INSERT OR UPDATE OF workspace_id, created_by_membership_id ON meetings
FOR EACH ROW EXECUTE FUNCTION require_active_meeting_membership();
CREATE TRIGGER meeting_participants_must_be_active_member
BEFORE INSERT OR UPDATE OF workspace_id, workspace_member_id ON meeting_participants
FOR EACH ROW EXECUTE FUNCTION require_active_meeting_membership();

COMMIT;

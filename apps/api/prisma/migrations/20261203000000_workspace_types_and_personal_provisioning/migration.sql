BEGIN;

-- Existing workspaces are shared tenants. Never convert one into a user's personal workspace.
CREATE TYPE workspace_type AS ENUM ('PERSONAL', 'ORGANIZATION');
ALTER TABLE workspaces
  ADD COLUMN type workspace_type NOT NULL DEFAULT 'ORGANIZATION';

-- Workspace classification is set at creation. No API or direct writer may reclassify records.
CREATE FUNCTION prevent_workspace_type_change()
RETURNS trigger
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

CREATE TRIGGER workspaces_type_immutable
BEFORE UPDATE OF type ON workspaces
FOR EACH ROW EXECUTE FUNCTION prevent_workspace_type_change();

-- The existing membership trigger locks the workspace row before this trigger runs.
-- Locking the User row serializes simultaneous personal-workspace claims across
-- different workspace rows and across API replicas.
CREATE FUNCTION enforce_personal_workspace_membership()
RETURNS trigger
LANGUAGE plpgsql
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

CREATE TRIGGER workspace_members_personal_guard
BEFORE INSERT OR UPDATE OF workspace_id, user_id, role, removed_at ON workspace_members
FOR EACH ROW EXECUTE FUNCTION enforce_personal_workspace_membership();

COMMIT;

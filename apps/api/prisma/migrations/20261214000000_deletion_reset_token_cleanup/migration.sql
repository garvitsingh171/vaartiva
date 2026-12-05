BEGIN;

-- Better Auth 1.7.29 stores password-reset verification rows with the user UUID
-- in value and a reset-password: token identifier. Delete only this exact
-- account's reset rows after credential cleanup is verified.
CREATE FUNCTION vaartiva_clear_deleted_reset_tokens() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  DELETE FROM auth_verifications WHERE value = NEW.id::text
    AND identifier LIKE 'reset-password:%';
  RETURN NEW;
END;
$$;
CREATE TRIGGER users_clear_deleted_reset_tokens
  AFTER UPDATE OF lifecycle_state ON users FOR EACH ROW
  WHEN (OLD.lifecycle_state IS DISTINCT FROM NEW.lifecycle_state
    AND NEW.lifecycle_state = 'DELETED')
  EXECUTE FUNCTION vaartiva_clear_deleted_reset_tokens();
REVOKE ALL ON FUNCTION vaartiva_clear_deleted_reset_tokens() FROM PUBLIC;

COMMIT;

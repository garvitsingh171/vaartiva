BEGIN;

CREATE INDEX privacy_challenges_user_rate_idx
  ON privacy_challenges(user_id,purpose,created_at DESC);

-- Rate-limit by account and purpose, so starting new sessions cannot bypass
-- the mail budget. Existing codes remain single-use and session-bound.
CREATE OR REPLACE FUNCTION vaartiva_issue_privacy_challenge(p_purpose text, p_hash text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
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
$$;

COMMIT;

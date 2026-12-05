BEGIN;

CREATE TABLE privacy_challenges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  session_id uuid NOT NULL REFERENCES auth_sessions(id) ON DELETE CASCADE,
  purpose text NOT NULL CHECK (purpose IN ('EXPORT','DELETE')),
  token_hash text NOT NULL CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  created_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at timestamptz(6) NOT NULL DEFAULT (CURRENT_TIMESTAMP + interval '10 minutes'),
  verified_at timestamptz(6),
  consumed_at timestamptz(6)
);
CREATE INDEX privacy_challenges_session_idx ON privacy_challenges(session_id,purpose,created_at DESC);
CREATE INDEX privacy_challenges_expiry_idx ON privacy_challenges(expires_at);
ALTER TABLE privacy_challenges ENABLE ROW LEVEL SECURITY;

-- No table privileges for either runtime role. Only fixed-purpose functions can
-- inspect token digests or change verification state.
CREATE FUNCTION vaartiva_issue_privacy_challenge(p_purpose text, p_hash text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_user uuid; v_session uuid;
BEGIN
  v_user := vaartiva_registered_user_id();
  v_session := vaartiva_uuid_setting('vaartiva.session_id');
  IF v_user IS NULL OR p_purpose NOT IN ('EXPORT','DELETE')
    OR p_hash !~ '^[a-f0-9]{64}$' THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM privacy_challenges WHERE session_id = v_session
    AND purpose = p_purpose AND created_at > CURRENT_TIMESTAMP - interval '1 minute') THEN
    RETURN false;
  END IF;
  INSERT INTO privacy_challenges(user_id,session_id,purpose,token_hash)
    VALUES (v_user,v_session,p_purpose,p_hash);
  RETURN true;
END;
$$;

CREATE FUNCTION vaartiva_verify_privacy_challenge(p_purpose text, p_hash text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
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
$$;

CREATE FUNCTION vaartiva_consume_privacy_challenge(p_purpose text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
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

REVOKE ALL ON FUNCTION vaartiva_issue_privacy_challenge(text,text),
  vaartiva_verify_privacy_challenge(text,text),
  vaartiva_consume_privacy_challenge(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_issue_privacy_challenge(text,text),
  vaartiva_verify_privacy_challenge(text,text),
  vaartiva_consume_privacy_challenge(text) TO vaartiva_app;

COMMIT;

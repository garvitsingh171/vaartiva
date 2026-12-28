BEGIN;
-- Revocation narrows approved scope and must remain possible without replacing
-- unrelated consent versions. Enabling either purpose still requires a new version.
-- Keep the independent phrase/notice/retention guards in force.
CREATE OR REPLACE FUNCTION vaartiva_facilitation_policy_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.version=OLD.version AND (
  NEW.keyword_activation_allowed AND NOT OLD.keyword_activation_allowed
  OR NEW.proactive_facilitation_allowed AND NOT OLD.proactive_facilitation_allowed
 ) THEN
  RAISE EXCEPTION 'New purpose policy requires new version' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
COMMIT;

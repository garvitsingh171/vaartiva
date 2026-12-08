BEGIN;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='vaartiva_meeting_worker'
      AND NOT rolcanlogin AND NOT rolsuper AND NOT rolbypassrls) THEN
    RAISE EXCEPTION 'provision vaartiva_meeting_worker before lifecycle migration';
  END IF;
END $$;

ALTER TABLE meeting_media_sessions ADD CONSTRAINT meeting_media_sessions_scope_uq
  UNIQUE(workspace_id,meeting_id,id);

CREATE TABLE meeting_lifecycle_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  meeting_id uuid NOT NULL,
  session_id uuid,
  occurrence_id uuid,
  source_id uuid NOT NULL,
  source_version integer NOT NULL CHECK (source_version > 0),
  event_type text NOT NULL CHECK (event_type IN
    ('meeting.created','meeting.rescheduled','meeting.status.changed',
     'meeting.schedule.created','meeting.schedule.changed','meeting.occurrence.changed',
     'meeting.session.started','meeting.session.ended')),
  previous_status text,
  resulting_status text,
  actor_user_id uuid,
  actor_type text NOT NULL CHECK (actor_type IN ('REGISTERED','SYSTEM')),
  request_id uuid,
  occurred_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  recorded_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT meeting_lifecycle_events_meeting_fk FOREIGN KEY(workspace_id,meeting_id)
    REFERENCES meetings(workspace_id,id) ON DELETE RESTRICT,
  CONSTRAINT meeting_lifecycle_events_session_fk FOREIGN KEY(workspace_id,meeting_id,session_id)
    REFERENCES meeting_media_sessions(workspace_id,meeting_id,id) ON DELETE RESTRICT,
  CONSTRAINT meeting_lifecycle_events_occurrence_fk FOREIGN KEY(workspace_id,meeting_id,occurrence_id)
    REFERENCES meeting_occurrences(workspace_id,meeting_id,id) ON DELETE RESTRICT,
  CONSTRAINT meeting_lifecycle_events_actor_check CHECK
    ((actor_type='REGISTERED' AND actor_user_id IS NOT NULL)
      OR (actor_type='SYSTEM' AND actor_user_id IS NULL)),
  CONSTRAINT meeting_lifecycle_events_source_check CHECK
    (session_id IS NULL OR occurrence_id IS NULL),
  CONSTRAINT meeting_lifecycle_events_idempotency_uq UNIQUE(source_id,source_version,event_type)
);
CREATE INDEX meeting_lifecycle_events_history_idx
  ON meeting_lifecycle_events(workspace_id,meeting_id,occurred_at,id);
ALTER TABLE meeting_lifecycle_events ENABLE ROW LEVEL SECURITY;
-- The trigger owner alone writes ledger rows. The business role has no direct grants.

CREATE TABLE meeting_media_cleanup (
  session_id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  meeting_id uuid NOT NULL,
  room_name text NOT NULL,
  status text NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','PROCESSING','DONE','FAILED')),
  attempt_count integer NOT NULL DEFAULT 0 CHECK(attempt_count BETWEEN 0 AND 5),
  next_attempt_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  lease_token uuid,
  lease_until timestamptz(6),
  completed_at timestamptz(6),
  failure_code text CHECK(failure_code IS NULL OR failure_code ~ '^[A-Z][A-Z0-9_]{0,63}$'),
  CONSTRAINT meeting_media_cleanup_session_fk FOREIGN KEY(workspace_id,meeting_id,session_id)
    REFERENCES meeting_media_sessions(workspace_id,meeting_id,id) ON DELETE RESTRICT,
  CONSTRAINT meeting_media_cleanup_scope_uq UNIQUE(workspace_id,meeting_id,session_id),
  CONSTRAINT meeting_media_cleanup_lease_check CHECK
    ((status='PROCESSING') = (lease_token IS NOT NULL AND lease_until IS NOT NULL))
);
CREATE INDEX meeting_media_cleanup_claim_idx
  ON meeting_media_cleanup(status,next_attempt_at,session_id) WHERE status IN ('PENDING','PROCESSING');
ALTER TABLE meeting_media_cleanup ENABLE ROW LEVEL SECURITY;
-- Existing ended sessions need resource reconciliation, but no fictional lifecycle history.
INSERT INTO meeting_media_cleanup(session_id,workspace_id,meeting_id,room_name)
SELECT id,workspace_id,meeting_id,room_name FROM meeting_media_sessions
WHERE ended_at IS NOT NULL;

CREATE FUNCTION vaartiva_record_meeting_lifecycle() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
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
CREATE TRIGGER meeting_lifecycle_record AFTER INSERT OR UPDATE ON meetings
  FOR EACH ROW EXECUTE FUNCTION vaartiva_record_meeting_lifecycle();
CREATE TRIGGER meeting_schedule_lifecycle_record AFTER INSERT OR UPDATE ON meeting_schedules
  FOR EACH ROW EXECUTE FUNCTION vaartiva_record_meeting_lifecycle();
CREATE TRIGGER meeting_occurrence_lifecycle_record AFTER UPDATE ON meeting_occurrences
  FOR EACH ROW EXECUTE FUNCTION vaartiva_record_meeting_lifecycle();
CREATE TRIGGER meeting_media_lifecycle_record AFTER INSERT OR UPDATE OF ended_at ON meeting_media_sessions
  FOR EACH ROW EXECUTE FUNCTION vaartiva_record_meeting_lifecycle();

CREATE FUNCTION vaartiva_claim_media_cleanup()
RETURNS TABLE(session_id uuid,meeting_id uuid,workspace_id uuid,room_name text,lease_token uuid,attempt_count integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v_id uuid;
BEGIN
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
CREATE FUNCTION vaartiva_verify_media_cleanup(p_session uuid,p_lease uuid) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
  SELECT EXISTS(SELECT 1 FROM public.meeting_media_cleanup c
    JOIN public.meeting_media_sessions s ON s.id=c.session_id
    WHERE c.session_id=p_session AND c.lease_token=p_lease
      AND c.status='PROCESSING' AND c.lease_until>CURRENT_TIMESTAMP
      AND s.ended_at IS NOT NULL AND s.room_name=c.room_name
      AND NOT EXISTS(SELECT 1 FROM public.meeting_media_sessions active
        WHERE active.room_name=c.room_name AND active.ended_at IS NULL))
$$;
CREATE FUNCTION vaartiva_finish_media_cleanup(p_session uuid,p_lease uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  UPDATE public.meeting_media_cleanup SET status='DONE',lease_token=NULL,lease_until=NULL,
    completed_at=CURRENT_TIMESTAMP,failure_code=NULL
    WHERE session_id=p_session AND lease_token=p_lease AND status='PROCESSING';
  RETURN FOUND;
END;
$$;
CREATE FUNCTION vaartiva_fail_media_cleanup(p_session uuid,p_lease uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  UPDATE public.meeting_media_cleanup SET
    status=CASE WHEN attempt_count>=5 THEN 'FAILED' ELSE 'PENDING' END,
    next_attempt_at=CURRENT_TIMESTAMP+(interval '1 minute' * power(2,least(attempt_count,5))),
    lease_token=NULL,lease_until=NULL,failure_code='PROVIDER_CLEANUP_FAILED'
    WHERE session_id=p_session AND lease_token=p_lease AND status='PROCESSING';
  RETURN FOUND;
END;
$$;
CREATE FUNCTION vaartiva_retry_failed_media_cleanup(p_session uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  UPDATE public.meeting_media_cleanup SET status='PENDING',attempt_count=0,
    next_attempt_at=CURRENT_TIMESTAMP,failure_code=NULL
    WHERE session_id=p_session AND status='FAILED';
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION vaartiva_record_meeting_lifecycle(),vaartiva_claim_media_cleanup(),
  vaartiva_verify_media_cleanup(uuid,uuid),vaartiva_finish_media_cleanup(uuid,uuid),
  vaartiva_fail_media_cleanup(uuid,uuid),vaartiva_retry_failed_media_cleanup(uuid) FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO vaartiva_meeting_worker;
GRANT EXECUTE ON FUNCTION vaartiva_claim_media_cleanup(),vaartiva_verify_media_cleanup(uuid,uuid),
  vaartiva_finish_media_cleanup(uuid,uuid),vaartiva_fail_media_cleanup(uuid,uuid),
  vaartiva_retry_failed_media_cleanup(uuid) TO vaartiva_meeting_worker;

COMMIT;

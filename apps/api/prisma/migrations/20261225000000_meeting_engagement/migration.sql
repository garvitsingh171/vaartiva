BEGIN;

ALTER TABLE meeting_media_sessions ADD COLUMN engagement_revision bigint NOT NULL DEFAULT 0;

CREATE TABLE meeting_hands (
  session_id uuid NOT NULL,
  identity text NOT NULL,
  workspace_id uuid NOT NULL,
  meeting_id uuid NOT NULL,
  raised_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  hand_order bigserial NOT NULL,
  PRIMARY KEY (session_id, identity),
  CONSTRAINT meeting_hands_order_uq UNIQUE (hand_order),
  CONSTRAINT meeting_hands_session_fk FOREIGN KEY (workspace_id, meeting_id, session_id)
    REFERENCES meeting_media_sessions(workspace_id, meeting_id, id) ON DELETE RESTRICT
);
CREATE INDEX meeting_hands_queue_idx ON meeting_hands(session_id, hand_order);
ALTER TABLE meeting_hands ENABLE ROW LEVEL SECURITY;

CREATE TABLE meeting_chat_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  meeting_id uuid NOT NULL,
  author_identity text NOT NULL,
  request_id uuid NOT NULL,
  sequence bigint NOT NULL,
  body varchar(2000) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT meeting_chat_session_fk FOREIGN KEY (workspace_id, meeting_id, session_id)
    REFERENCES meeting_media_sessions(workspace_id, meeting_id, id) ON DELETE RESTRICT,
  CONSTRAINT meeting_chat_idempotency_uq UNIQUE (session_id, author_identity, request_id),
  CONSTRAINT meeting_chat_sequence_uq UNIQUE (session_id, sequence),
  CONSTRAINT meeting_chat_nonblank CHECK (length(btrim(body)) BETWEEN 1 AND 2000)
);
CREATE INDEX meeting_chat_page_idx ON meeting_chat_messages(session_id, sequence DESC);
CREATE INDEX meeting_chat_author_idx ON meeting_chat_messages(author_identity,created_at,id);
ALTER TABLE meeting_chat_messages ENABLE ROW LEVEL SECURITY;

CREATE TABLE meeting_connections (
  session_id uuid NOT NULL,
  identity text NOT NULL,
  workspace_id uuid NOT NULL,
  meeting_id uuid NOT NULL,
  active_connection_id uuid,
  pending_connection_id uuid,
  revision bigint NOT NULL DEFAULT 1,
  status text NOT NULL DEFAULT 'ACTIVE',
  lease_until timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (session_id, identity),
  CONSTRAINT meeting_connections_status_ck CHECK (status IN ('ACTIVE','TRANSFERRING','IDLE')),
  CONSTRAINT meeting_connections_session_fk FOREIGN KEY (workspace_id,meeting_id,session_id)
    REFERENCES meeting_media_sessions(workspace_id,meeting_id,id) ON DELETE RESTRICT
);
CREATE INDEX meeting_connections_lease_idx ON meeting_connections(lease_until);
ALTER TABLE meeting_connections ENABLE ROW LEVEL SECURITY;

CREATE POLICY meeting_connection_audit_insert ON access_audits FOR INSERT TO vaartiva_app WITH CHECK (
  action IN ('media.connection.conflict','media.connection.transferred')
  AND target_type='meeting_media_session' AND meeting_id IS NOT NULL
  AND ((actor_user_id=public.vaartiva_registered_user_id() AND actor_guest_id IS NULL)
    OR (actor_guest_id=public.vaartiva_guest_id() AND actor_user_id IS NULL))
  AND EXISTS (SELECT 1 FROM public.vaartiva_media_credential_state(access_audits.meeting_id) s
    WHERE s.session_id=access_audits.target_id AND s.workspace_id=access_audits.workspace_id)
);
CREATE POLICY meeting_connection_audit_read ON access_audits FOR SELECT TO vaartiva_app USING (
  action IN ('media.connection.conflict','media.connection.transferred')
  AND target_type='meeting_media_session' AND meeting_id IS NOT NULL
  AND ((actor_user_id=public.vaartiva_registered_user_id() AND actor_guest_id IS NULL)
    OR (actor_guest_id=public.vaartiva_guest_id() AND actor_user_id IS NULL))
  AND EXISTS (SELECT 1 FROM public.vaartiva_media_credential_state(access_audits.meeting_id) s
    WHERE s.session_id=access_audits.target_id AND s.workspace_id=access_audits.workspace_id)
);

CREATE FUNCTION vaartiva_claim_meeting_connection(p_meeting uuid,p_connection uuid)
RETURNS TABLE(result text,revision bigint,room_name text,identity text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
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

CREATE FUNCTION vaartiva_meeting_connection_owned(p_meeting uuid,p_connection uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.vaartiva_media_credential_state(p_meeting) actor
    JOIN public.meeting_connections c ON c.session_id=actor.session_id AND c.identity=actor.identity
    WHERE c.status='ACTIVE' AND c.active_connection_id=p_connection)
$$;

CREATE FUNCTION vaartiva_heartbeat_meeting_connection(p_meeting uuid,p_connection uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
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

CREATE FUNCTION vaartiva_release_meeting_connection(p_meeting uuid,p_connection uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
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

CREATE FUNCTION vaartiva_begin_meeting_handoff(p_meeting uuid,p_connection uuid,p_revision bigint)
RETURNS TABLE(result text,revision bigint,room_name text,identity text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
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

CREATE FUNCTION vaartiva_finish_meeting_handoff(p_meeting uuid,p_connection uuid)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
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

CREATE FUNCTION vaartiva_abort_meeting_handoff(p_meeting uuid,p_connection uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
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

-- Only these context-checked functions expose engagement data to the business role.
-- Neither table has a direct grant to the API, auth, or privacy login groups.
CREATE FUNCTION vaartiva_meeting_hands(p_meeting uuid)
RETURNS TABLE(identity text, raised_at timestamptz, hand_order bigint, revision bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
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

CREATE FUNCTION vaartiva_set_meeting_hand(p_meeting uuid,p_target text,p_raised boolean)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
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

CREATE FUNCTION vaartiva_end_meeting_hands() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  IF OLD.ended_at IS NULL AND NEW.ended_at IS NOT NULL THEN
    DELETE FROM public.meeting_hands WHERE session_id=NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER meeting_hands_end AFTER UPDATE OF ended_at ON meeting_media_sessions
  FOR EACH ROW EXECUTE FUNCTION vaartiva_end_meeting_hands();

CREATE FUNCTION vaartiva_clear_departed_hand() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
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
CREATE TRIGGER meeting_admission_hand_departure AFTER UPDATE OF status ON admission_requests
  FOR EACH ROW EXECUTE FUNCTION vaartiva_clear_departed_hand();
CREATE TRIGGER meeting_guest_hand_departure AFTER UPDATE OF status ON guest_identities
  FOR EACH ROW EXECUTE FUNCTION vaartiva_clear_departed_hand();

CREATE FUNCTION vaartiva_meeting_engagement_participants(p_meeting uuid)
RETURNS TABLE(identity text,display_name text,meeting_role text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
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

CREATE FUNCTION vaartiva_meeting_chat(p_meeting uuid,p_before bigint,p_after bigint,p_limit integer)
RETURNS TABLE(id uuid,author_identity text,body varchar,sequence bigint,created_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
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

CREATE FUNCTION vaartiva_send_meeting_chat(p_meeting uuid,p_request uuid,p_body text)
RETURNS TABLE(id uuid,author_identity text,body varchar,sequence bigint,created_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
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

REVOKE ALL ON FUNCTION vaartiva_meeting_engagement_participants(uuid),vaartiva_meeting_hands(uuid),vaartiva_set_meeting_hand(uuid,text,boolean),
  vaartiva_meeting_chat(uuid,bigint,bigint,integer),vaartiva_send_meeting_chat(uuid,uuid,text),
  vaartiva_claim_meeting_connection(uuid,uuid),vaartiva_meeting_connection_owned(uuid,uuid),
  vaartiva_heartbeat_meeting_connection(uuid,uuid),vaartiva_release_meeting_connection(uuid,uuid),
  vaartiva_begin_meeting_handoff(uuid,uuid,bigint),vaartiva_finish_meeting_handoff(uuid,uuid),
  vaartiva_abort_meeting_handoff(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_meeting_engagement_participants(uuid),vaartiva_meeting_hands(uuid),vaartiva_set_meeting_hand(uuid,text,boolean),
  vaartiva_meeting_chat(uuid,bigint,bigint,integer),vaartiva_send_meeting_chat(uuid,uuid,text),
  vaartiva_claim_meeting_connection(uuid,uuid),vaartiva_meeting_connection_owned(uuid,uuid),
  vaartiva_heartbeat_meeting_connection(uuid,uuid),vaartiva_release_meeting_connection(uuid,uuid),
  vaartiva_begin_meeting_handoff(uuid,uuid,bigint),vaartiva_finish_meeting_handoff(uuid,uuid),
  vaartiva_abort_meeting_handoff(uuid,uuid) TO vaartiva_app;

-- The existing privacy export lease remains authoritative. Only messages authored
-- by the account are exported; another participant's shared transcript is excluded.
CREATE FUNCTION vaartiva_export_authored_meeting_chat(p_export uuid,p_lease uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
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
REVOKE ALL ON FUNCTION vaartiva_export_authored_meeting_chat(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_export_authored_meeting_chat(uuid,uuid) TO vaartiva_privacy;

COMMIT;

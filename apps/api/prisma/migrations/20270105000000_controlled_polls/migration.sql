BEGIN;
CREATE TABLE meeting_polls (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),workspace_id uuid NOT NULL,meeting_id uuid NOT NULL,occurrence_id uuid,
 creator_membership_id uuid NOT NULL,request_id uuid NOT NULL,request_digest varchar(64) NOT NULL,
 question varchar(200) NOT NULL CHECK(length(btrim(question)) BETWEEN 1 AND 200),description varchar(2000),
 selection_mode varchar(8) NOT NULL CHECK(selection_mode IN ('SINGLE','MULTIPLE')),anonymous boolean NOT NULL DEFAULT true,
 result_visibility varchar(16) NOT NULL DEFAULT 'AFTER_CLOSE' CHECK(result_visibility IN ('AFTER_CLOSE','HOST_ONLY')),
 min_selections integer NOT NULL DEFAULT 1,max_selections integer NOT NULL DEFAULT 1,
 status varchar(12) NOT NULL DEFAULT 'DRAFT' CHECK(status IN ('DRAFT','OPEN','CLOSED','CANCELED')),
 closes_at timestamptz(6),opened_at timestamptz(6),closed_at timestamptz(6),revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 created_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,updated_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT meeting_polls_limits_ck CHECK(min_selections BETWEEN 1 AND 10 AND max_selections BETWEEN min_selections AND 10 AND (selection_mode<>'SINGLE' OR (min_selections=1 AND max_selections=1))),
 CONSTRAINT meeting_polls_meeting_fk FOREIGN KEY(workspace_id,meeting_id) REFERENCES meetings(workspace_id,id) ON DELETE RESTRICT ON UPDATE NO ACTION,
 CONSTRAINT meeting_polls_occurrence_fk FOREIGN KEY(workspace_id,meeting_id,occurrence_id) REFERENCES meeting_occurrences(workspace_id,meeting_id,id) ON DELETE RESTRICT ON UPDATE NO ACTION,
 CONSTRAINT meeting_polls_creator_fk FOREIGN KEY(workspace_id,creator_membership_id) REFERENCES workspace_members(workspace_id,id) ON DELETE RESTRICT ON UPDATE NO ACTION,
 CONSTRAINT meeting_polls_request_uq UNIQUE(meeting_id,request_id),CONSTRAINT meeting_polls_workspace_uq UNIQUE(workspace_id,id)
);
CREATE INDEX meeting_polls_list_idx ON meeting_polls(workspace_id,meeting_id,occurrence_id,created_at,id);
CREATE TABLE poll_options (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),poll_id uuid NOT NULL,label varchar(200) NOT NULL CHECK(length(btrim(label)) BETWEEN 1 AND 200),
 position integer NOT NULL CHECK(position BETWEEN 0 AND 9),
 CONSTRAINT poll_options_poll_fk FOREIGN KEY(poll_id) REFERENCES meeting_polls(id) ON DELETE RESTRICT ON UPDATE NO ACTION,
 CONSTRAINT poll_options_scope_uq UNIQUE(poll_id,id),CONSTRAINT poll_options_position_uq UNIQUE(poll_id,position)
);
CREATE TABLE poll_ballots (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),workspace_id uuid NOT NULL,poll_id uuid NOT NULL,voter_membership_id uuid NOT NULL,voter_user_id uuid NOT NULL,request_id uuid NOT NULL,
 submitted_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT poll_ballots_poll_fk FOREIGN KEY(workspace_id,poll_id) REFERENCES meeting_polls(workspace_id,id) ON DELETE RESTRICT ON UPDATE NO ACTION,
 CONSTRAINT poll_ballots_voter_fk FOREIGN KEY(workspace_id,voter_membership_id) REFERENCES workspace_members(workspace_id,id) ON DELETE RESTRICT ON UPDATE NO ACTION,
 CONSTRAINT poll_ballots_user_fk FOREIGN KEY(voter_user_id) REFERENCES users(id) ON DELETE RESTRICT ON UPDATE NO ACTION,
 CONSTRAINT poll_ballots_voter_uq UNIQUE(poll_id,voter_user_id),CONSTRAINT poll_ballots_scope_uq UNIQUE(poll_id,id)
);
CREATE TABLE poll_selections (
 poll_id uuid NOT NULL,ballot_id uuid NOT NULL,option_id uuid NOT NULL,
 PRIMARY KEY(ballot_id,option_id),
 CONSTRAINT poll_selections_ballot_fk FOREIGN KEY(poll_id,ballot_id) REFERENCES poll_ballots(poll_id,id) ON DELETE RESTRICT ON UPDATE NO ACTION,
 CONSTRAINT poll_selections_option_fk FOREIGN KEY(poll_id,option_id) REFERENCES poll_options(poll_id,id) ON DELETE RESTRICT ON UPDATE NO ACTION
);
CREATE FUNCTION vaartiva_can_read_poll(p uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.meeting_polls q WHERE q.id=p AND public.vaartiva_can_read_task_scope(q.workspace_id,q.meeting_id))
$$;
CREATE FUNCTION vaartiva_can_manage_poll(p uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.meeting_polls q WHERE q.id=p AND public.vaartiva_can_manage_task_scope(q.workspace_id,q.meeting_id))
$$;
CREATE FUNCTION vaartiva_can_vote_poll(p uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT public.vaartiva_can_read_poll(p) AND EXISTS(SELECT 1 FROM public.meeting_polls q JOIN public.meetings m ON m.id=q.meeting_id
 WHERE q.id=p AND q.status='OPEN' AND m.status='IN_PROGRESS' AND (q.closes_at IS NULL OR q.closes_at>clock_timestamp())
 AND NOT EXISTS(SELECT 1 FROM public.meeting_occurrences o WHERE o.id=q.occurrence_id AND o.status IN ('COMPLETED','CANCELLED'))
 AND NOT EXISTS(SELECT 1 FROM (SELECT a.status,a.expires_at FROM public.admission_requests a WHERE a.meeting_id=q.meeting_id AND a.occurrence_id IS NOT DISTINCT FROM q.occurrence_id AND a.user_id=public.vaartiva_registered_user_id() ORDER BY a.created_at DESC,a.id DESC LIMIT 1) latest WHERE latest.status<>'ADMITTED' OR latest.expires_at<=clock_timestamp()))
$$;
REVOKE ALL ON FUNCTION vaartiva_can_vote_poll(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_can_vote_poll(uuid) TO vaartiva_app;
CREATE FUNCTION vaartiva_owns_ballot(b uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.poll_ballots v JOIN public.workspace_members wm ON wm.id=v.voter_membership_id
 WHERE v.id=b AND v.voter_user_id=public.vaartiva_registered_user_id() AND public.vaartiva_can_read_poll(v.poll_id))
$$;
REVOKE ALL ON FUNCTION vaartiva_can_read_poll(uuid),vaartiva_can_manage_poll(uuid),vaartiva_owns_ballot(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_can_read_poll(uuid),vaartiva_can_manage_poll(uuid),vaartiva_owns_ballot(uuid) TO vaartiva_app;
ALTER TABLE meeting_polls ENABLE ROW LEVEL SECURITY;
ALTER TABLE poll_options ENABLE ROW LEVEL SECURITY;
ALTER TABLE poll_ballots ENABLE ROW LEVEL SECURITY;
ALTER TABLE poll_selections ENABLE ROW LEVEL SECURITY;
GRANT SELECT,INSERT,UPDATE ON meeting_polls TO vaartiva_app;
GRANT SELECT,INSERT,DELETE ON poll_options TO vaartiva_app;
GRANT SELECT ON poll_ballots,poll_selections TO vaartiva_app;
CREATE POLICY meeting_polls_read ON meeting_polls FOR SELECT TO vaartiva_app USING(public.vaartiva_can_read_task_scope(workspace_id,meeting_id));
CREATE POLICY meeting_polls_create ON meeting_polls FOR INSERT TO vaartiva_app WITH CHECK(public.vaartiva_can_manage_task_scope(workspace_id,meeting_id) AND status='DRAFT' AND revision=1
 AND EXISTS(SELECT 1 FROM public.workspace_members wm WHERE wm.id=creator_membership_id AND wm.user_id=public.vaartiva_registered_user_id() AND wm.removed_at IS NULL));
-- Readers may materialize an expired poll's CLOSED state, guarded below against all other changes.
CREATE POLICY meeting_polls_change ON meeting_polls FOR UPDATE TO vaartiva_app USING(public.vaartiva_can_read_task_scope(workspace_id,meeting_id)) WITH CHECK(public.vaartiva_can_read_task_scope(workspace_id,meeting_id));
CREATE POLICY poll_options_read ON poll_options FOR SELECT TO vaartiva_app USING(public.vaartiva_can_read_poll(poll_id));
CREATE POLICY poll_options_create ON poll_options FOR INSERT TO vaartiva_app WITH CHECK(public.vaartiva_can_manage_poll(poll_id));
CREATE POLICY poll_options_delete ON poll_options FOR DELETE TO vaartiva_app USING(public.vaartiva_can_manage_poll(poll_id));
CREATE POLICY poll_ballots_read ON poll_ballots FOR SELECT TO vaartiva_app USING(public.vaartiva_owns_ballot(id));
CREATE POLICY poll_ballots_create ON poll_ballots FOR INSERT TO vaartiva_app WITH CHECK(public.vaartiva_can_read_poll(poll_id) AND EXISTS(SELECT 1 FROM public.workspace_members wm WHERE wm.id=voter_membership_id AND wm.user_id=public.vaartiva_registered_user_id() AND wm.removed_at IS NULL));
CREATE POLICY poll_selections_read ON poll_selections FOR SELECT TO vaartiva_app USING(public.vaartiva_owns_ballot(ballot_id));
CREATE POLICY poll_selections_create ON poll_selections FOR INSERT TO vaartiva_app WITH CHECK(public.vaartiva_owns_ballot(ballot_id));

CREATE FUNCTION vaartiva_poll_integrity() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE n integer; expired boolean; lifecycle_closed boolean;
BEGIN
 IF TG_TABLE_NAME='poll_options' THEN
  IF NOT EXISTS(SELECT 1 FROM public.meeting_polls WHERE id=COALESCE(NEW.poll_id,OLD.poll_id) AND status='DRAFT' FOR UPDATE) THEN
   RAISE EXCEPTION 'Poll options frozen' USING ERRCODE='23514';
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
 END IF;
 IF TG_OP='UPDATE' THEN
  IF (NEW.workspace_id,NEW.meeting_id,NEW.occurrence_id,NEW.creator_membership_id,NEW.request_id,NEW.request_digest,NEW.created_at) IS DISTINCT FROM
   (OLD.workspace_id,OLD.meeting_id,OLD.occurrence_id,OLD.creator_membership_id,OLD.request_id,OLD.request_digest,OLD.created_at) OR NEW.revision<>OLD.revision+1 OR OLD.status IN ('CLOSED','CANCELED') THEN
   RAISE EXCEPTION 'Poll scope or revision conflict' USING ERRCODE='23514';
  END IF;
  expired:= OLD.status='OPEN' AND (OLD.closes_at<=clock_timestamp() OR NOT EXISTS(SELECT 1 FROM public.meetings m WHERE m.id=OLD.meeting_id AND m.status='IN_PROGRESS')
    OR EXISTS(SELECT 1 FROM public.meeting_occurrences o WHERE o.id=OLD.occurrence_id AND o.status IN ('COMPLETED','CANCELLED')));
  lifecycle_closed:=pg_trigger_depth()>1 AND OLD.status='DRAFT' AND NEW.status='CANCELED' AND
   (NOT EXISTS(SELECT 1 FROM public.meetings m WHERE m.id=OLD.meeting_id AND m.status IN ('SCHEDULED','IN_PROGRESS')) OR
    EXISTS(SELECT 1 FROM public.meeting_occurrences o WHERE o.id=OLD.occurrence_id AND o.status IN ('COMPLETED','CANCELLED')));
  IF NOT COALESCE(public.vaartiva_can_manage_poll(OLD.id),false) AND NOT (expired AND NEW.status='CLOSED') AND NOT lifecycle_closed THEN
   RAISE EXCEPTION 'Poll management denied' USING ERRCODE='42501';
  END IF;
  IF OLD.status<>'DRAFT' AND (NEW.question,NEW.description,NEW.selection_mode,NEW.anonymous,NEW.result_visibility,NEW.min_selections,NEW.max_selections,NEW.closes_at,NEW.opened_at) IS DISTINCT FROM
   (OLD.question,OLD.description,OLD.selection_mode,OLD.anonymous,OLD.result_visibility,OLD.min_selections,OLD.max_selections,OLD.closes_at,OLD.opened_at) THEN
   RAISE EXCEPTION 'Open poll is immutable' USING ERRCODE='23514';
  END IF;
  IF NEW.status<>OLD.status AND NOT ((OLD.status='DRAFT' AND NEW.status IN ('OPEN','CANCELED')) OR (OLD.status='OPEN' AND NEW.status IN ('CLOSED','CANCELED'))) THEN
   RAISE EXCEPTION 'Invalid poll transition' USING ERRCODE='23514';
  END IF;
 END IF;
 IF NEW.status='OPEN' THEN
  SELECT count(*) INTO n FROM public.poll_options WHERE poll_id=NEW.id;
  IF n NOT BETWEEN 2 AND 10 OR NEW.max_selections>n OR NEW.closes_at<=clock_timestamp() OR NOT EXISTS(SELECT 1 FROM public.meetings m WHERE m.id=NEW.meeting_id AND m.status='IN_PROGRESS') THEN
   RAISE EXCEPTION 'Poll cannot open' USING ERRCODE='23514';
  END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER meeting_polls_integrity BEFORE UPDATE ON meeting_polls FOR EACH ROW EXECUTE FUNCTION vaartiva_poll_integrity();
CREATE TRIGGER poll_options_integrity BEFORE INSERT OR DELETE ON poll_options FOR EACH ROW EXECUTE FUNCTION vaartiva_poll_integrity();
CREATE TRIGGER meeting_polls_updated BEFORE UPDATE ON meeting_polls FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE FUNCTION vaartiva_ballot_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE p public.meeting_polls;
BEGIN
 -- Meeting lifecycle update waits for accepted ballots; both use meeting -> poll lock order.
 PERFORM m.id FROM public.meetings m JOIN public.meeting_polls q ON q.meeting_id=m.id WHERE q.id=NEW.poll_id FOR SHARE OF m;
 SELECT * INTO p FROM public.meeting_polls WHERE id=NEW.poll_id FOR UPDATE;
 IF p.status<>'OPEN' OR p.closes_at<=clock_timestamp() OR NOT EXISTS(SELECT 1 FROM public.meetings WHERE id=p.meeting_id AND status='IN_PROGRESS')
 OR EXISTS(SELECT 1 FROM public.meeting_occurrences WHERE id=p.occurrence_id AND status IN ('COMPLETED','CANCELLED')) THEN
  RAISE EXCEPTION 'Voting is closed' USING ERRCODE='23514';
 END IF;
 NEW.submitted_at:=clock_timestamp();
 RETURN NEW;
END $$;
CREATE TRIGGER poll_ballots_guard BEFORE INSERT ON poll_ballots FOR EACH ROW EXECUTE FUNCTION vaartiva_ballot_guard();
CREATE FUNCTION vaartiva_ballot_complete() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE n integer; low integer; high integer;
BEGIN
 SELECT count(*) INTO n FROM public.poll_selections WHERE ballot_id=NEW.id;
 SELECT min_selections,max_selections INTO low,high FROM public.meeting_polls WHERE id=NEW.poll_id;
 IF n<low OR n>high THEN RAISE EXCEPTION 'Invalid ballot selection count' USING ERRCODE='23514'; END IF;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION vaartiva_ballot_complete() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER poll_ballots_complete AFTER INSERT ON poll_ballots DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION vaartiva_ballot_complete();
-- A single narrow entry point writes the complete final ballot. Ordinary roles cannot append
-- selections later, replace identity, or inspect anybody else's anonymous ballot.
CREATE FUNCTION vaartiva_cast_poll_ballot(p uuid,request uuid,choices uuid[]) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE q public.meeting_polls; voter uuid; existing public.poll_ballots; result uuid;
BEGIN
 IF NOT COALESCE(public.vaartiva_can_read_poll(p),false) THEN RAISE EXCEPTION 'Poll unavailable' USING ERRCODE='42501'; END IF;
 PERFORM m.id FROM public.meetings m JOIN public.meeting_polls x ON x.meeting_id=m.id WHERE x.id=p FOR SHARE OF m;
 SELECT * INTO q FROM public.meeting_polls WHERE id=p FOR UPDATE;
 SELECT id INTO voter FROM public.workspace_members WHERE workspace_id=q.workspace_id AND user_id=public.vaartiva_registered_user_id() AND removed_at IS NULL FOR SHARE;
 PERFORM a.id FROM public.admission_requests a WHERE a.meeting_id=q.meeting_id AND a.occurrence_id IS NOT DISTINCT FROM q.occurrence_id AND a.user_id=public.vaartiva_registered_user_id() FOR SHARE;
 IF voter IS NULL THEN RAISE EXCEPTION 'Voter unavailable' USING ERRCODE='42501'; END IF;
 SELECT * INTO existing FROM public.poll_ballots WHERE poll_id=p AND voter_user_id=public.vaartiva_registered_user_id();
 IF FOUND THEN
  IF existing.request_id=request AND (SELECT array_agg(option_id ORDER BY option_id) FROM public.poll_selections WHERE ballot_id=existing.id) = (SELECT array_agg(c ORDER BY c) FROM unnest(choices) c) THEN RETURN existing.id; END IF;
  RAISE EXCEPTION 'Ballot already submitted' USING ERRCODE='23505';
 END IF;
 IF NOT COALESCE(public.vaartiva_can_vote_poll(p),false) THEN RAISE EXCEPTION 'Voter is ineligible' USING ERRCODE='42501'; END IF;
 IF cardinality(choices) NOT BETWEEN q.min_selections AND q.max_selections OR
  (SELECT count(DISTINCT c) FROM unnest(choices) c)<>cardinality(choices) OR
  (SELECT count(*) FROM public.poll_options WHERE poll_id=p AND id=ANY(choices))<>cardinality(choices) THEN
  RAISE EXCEPTION 'Invalid poll selections' USING ERRCODE='23514';
 END IF;
 result:=gen_random_uuid();
 INSERT INTO public.poll_ballots(id,workspace_id,poll_id,voter_membership_id,voter_user_id,request_id) VALUES(result,q.workspace_id,p,voter,public.vaartiva_registered_user_id(),request);
 INSERT INTO public.poll_selections(poll_id,ballot_id,option_id) SELECT p,result,c FROM unnest(choices) c;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION vaartiva_cast_poll_ballot(uuid,uuid,uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_cast_poll_ballot(uuid,uuid,uuid[]) TO vaartiva_app;
CREATE FUNCTION vaartiva_poll_results(p uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE q public.meeting_polls; ballots integer; selections integer; options jsonb;
BEGIN
 SELECT * INTO q FROM public.meeting_polls WHERE id=p;
 IF NOT FOUND OR NOT COALESCE(public.vaartiva_can_read_poll(p),false) OR q.status<>'CLOSED' OR
  (q.result_visibility='HOST_ONLY' AND NOT COALESCE(public.vaartiva_can_manage_poll(p),false)) THEN RETURN NULL; END IF;
 SELECT count(*) INTO ballots FROM public.poll_ballots WHERE poll_id=p;
 SELECT count(*) INTO selections FROM public.poll_selections WHERE poll_id=p;
 SELECT jsonb_agg(jsonb_build_object('optionId',o.id,'count',(SELECT count(*) FROM public.poll_selections s WHERE s.option_id=o.id)) ORDER BY o.position) INTO options FROM public.poll_options o WHERE o.poll_id=p;
 RETURN jsonb_build_object('ballotCount',ballots,'selectionCount',selections,'options',options);
END $$;
REVOKE ALL ON FUNCTION vaartiva_poll_results(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_poll_results(uuid) TO vaartiva_app;
-- Named results are separately paged and follow the exact aggregate visibility policy.
-- Anonymous polls never enter this identity-bearing projection.
CREATE FUNCTION vaartiva_named_poll_ballots(p uuid,p_offset integer)
RETURNS TABLE(membership_id uuid,name text,submitted_at timestamptz,option_ids uuid[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT b.voter_membership_id,u.display_name::text,b.submitted_at,
 ARRAY(SELECT s.option_id FROM public.poll_selections s WHERE s.ballot_id=b.id ORDER BY s.option_id)
 FROM public.meeting_polls q JOIN public.poll_ballots b ON b.poll_id=q.id
 JOIN public.users u ON u.id=b.voter_user_id
 WHERE q.id=p AND NOT q.anonymous AND q.status='CLOSED' AND public.vaartiva_can_read_poll(p)
 AND (q.result_visibility='AFTER_CLOSE' OR public.vaartiva_can_manage_poll(p))
 ORDER BY b.submitted_at,b.id LIMIT 51 OFFSET LEAST(10000,GREATEST(0,p_offset))
$$;
REVOKE ALL ON FUNCTION vaartiva_named_poll_ballots(uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_named_poll_ballots(uuid,integer) TO vaartiva_app;
CREATE FUNCTION vaartiva_close_scope_polls() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF TG_TABLE_NAME='meetings' AND NEW.status::text IN ('ENDED','CANCELLED') AND NEW.status IS DISTINCT FROM OLD.status THEN
  UPDATE public.meeting_polls SET status=CASE WHEN status='OPEN' THEN 'CLOSED' ELSE 'CANCELED' END,closed_at=clock_timestamp(),revision=revision+1 WHERE meeting_id=NEW.id AND status IN ('DRAFT','OPEN');
 ELSIF TG_TABLE_NAME='meeting_occurrences' AND NEW.status::text IN ('COMPLETED','CANCELLED') AND NEW.status IS DISTINCT FROM OLD.status THEN
  UPDATE public.meeting_polls SET status=CASE WHEN status='OPEN' THEN 'CLOSED' ELSE 'CANCELED' END,closed_at=clock_timestamp(),revision=revision+1 WHERE occurrence_id=NEW.id AND status IN ('DRAFT','OPEN');
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION vaartiva_close_scope_polls() FROM PUBLIC;
CREATE TRIGGER meetings_close_polls AFTER UPDATE ON meetings FOR EACH ROW EXECUTE FUNCTION vaartiva_close_scope_polls();
CREATE TRIGGER occurrences_close_polls AFTER UPDATE ON meeting_occurrences FOR EACH ROW EXECUTE FUNCTION vaartiva_close_scope_polls();
COMMIT;

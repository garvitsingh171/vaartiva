BEGIN;
-- Disposable latest interim state, never transcript history. Crash recovery may
-- truncate this table; finals remain in meeting_transcript_events.
CREATE UNLOGGED TABLE meeting_caption_partials (
 stream_id uuid NOT NULL REFERENCES meeting_transcription_streams(id) ON DELETE CASCADE,
 id uuid NOT NULL,
 revision integer NOT NULL CHECK(revision>0),
 body text NOT NULL CHECK(octet_length(body) BETWEEN 1 AND 8000),
 started_at timestamptz(6) NOT NULL,
 ended_at timestamptz(6) NOT NULL CHECK(ended_at>started_at),
 expires_at timestamptz(6) NOT NULL,
 PRIMARY KEY(stream_id,id)
);
CREATE INDEX meeting_caption_expiry_idx ON meeting_caption_partials(expires_at);
ALTER TABLE meeting_caption_partials ENABLE ROW LEVEL SECURITY;
CREATE FUNCTION vaartiva_store_caption(stream uuid,token uuid,event uuid,rev integer,content text,t0 timestamptz,t1 timestamptz,expected integer) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE st public.meeting_transcription_streams; gate jsonb; sid uuid;
BEGIN
 SELECT t.session_id INTO sid FROM public.meeting_transcription_streams s JOIN public.meeting_audio_tracks t ON t.id=s.track_id WHERE s.id=stream;
 PERFORM id FROM public.meeting_media_sessions WHERE id=sid FOR UPDATE;
 SELECT * INTO st FROM public.meeting_transcription_streams WHERE id=stream AND lease_token=token;
 IF NOT FOUND OR NOT public.vaartiva_transcription_host(sid) THEN RAISE EXCEPTION 'Caption unavailable' USING ERRCODE='42501'; END IF;
 gate:=public.vaartiva_audio_track_gate(st.track_id);
 IF NOT COALESCE((gate->>'eligible')::boolean,false) OR st.stopped_at IS NOT NULL OR NOT st.provider_active
 OR st.lease_until<=clock_timestamp() OR st.consent_sequence<>(gate->>'consentRevision')::bigint
 OR st.request_revision<>expected OR st.request_revision<>(SELECT transcription_revision FROM public.meeting_media_sessions WHERE id=sid)
 OR st.policy_version<>gate->>'policyVersion' OR t0 IS NULL OR t1 IS NULL OR t0<st.audio_started_at OR t1>st.audio_through OR st.audio_started_at IS NULL
 THEN RAISE EXCEPTION 'Caption authority changed' USING ERRCODE='55000'; END IF;
 IF event IS NULL OR rev IS NULL OR rev<1 OR content IS NULL OR length(btrim(content))=0 OR octet_length(content)>8000
 OR content ~ '[\x01-\x08\x0B\x0C\x0E-\x1F\x7F]' OR t1<=t0 THEN RAISE EXCEPTION 'Invalid caption' USING ERRCODE='22023'; END IF;
 DELETE FROM public.meeting_caption_partials WHERE (stream_id,id) IN (SELECT stream_id,id FROM public.meeting_caption_partials WHERE expires_at<=clock_timestamp() ORDER BY expires_at LIMIT 1000);
 IF EXISTS(SELECT 1 FROM public.meeting_transcript_events WHERE id=event) THEN RETURN false; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.meeting_caption_partials WHERE stream_id=stream AND id=event)
 AND (SELECT count(*) FROM public.meeting_caption_partials WHERE stream_id=stream)>=4 THEN RAISE EXCEPTION 'Caption capacity' USING ERRCODE='54000'; END IF;
 INSERT INTO public.meeting_caption_partials VALUES(stream,event,rev,content,t0,t1,clock_timestamp()+interval '3 seconds')
 ON CONFLICT(stream_id,id) DO UPDATE SET revision=EXCLUDED.revision,body=EXCLUDED.body,ended_at=EXCLUDED.ended_at,expires_at=EXCLUDED.expires_at
 WHERE meeting_caption_partials.revision<EXCLUDED.revision;
 RETURN FOUND;
END $$;
CREATE FUNCTION vaartiva_read_captions(sid uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.meeting_media_sessions s WHERE s.id=sid AND public.vaartiva_meeting_role(s.meeting_id) IS NOT NULL)
 THEN RAISE EXCEPTION 'Caption unavailable' USING ERRCODE='42501'; END IF;
 RETURN COALESCE((SELECT jsonb_agg(row_to_json(page)) FROM (
 SELECT c.id,c.revision,c.body AS text,c.started_at AS "startedAt",c.ended_at AS "endedAt",c.expires_at AS "expiresAt",c.stream_id AS "streamId",t.identity
 FROM public.meeting_caption_partials c JOIN public.meeting_transcription_streams st ON st.id=c.stream_id JOIN public.meeting_audio_tracks t ON t.id=st.track_id
 JOIN public.meeting_media_sessions s ON s.id=t.session_id
 WHERE t.session_id=sid AND c.expires_at>clock_timestamp() AND st.stopped_at IS NULL AND st.provider_active AND st.lease_until>clock_timestamp()
 AND st.request_revision=s.transcription_revision AND s.ended_at IS NULL AND s.transcription_requested
 AND NOT EXISTS(SELECT 1 FROM public.meeting_transcript_events e WHERE e.id=c.id)
 AND t.ended_at IS NULL AND NOT t.muted
 AND EXISTS(SELECT 1 FROM public.knowledge_governance_policies p WHERE p.workspace_id=s.workspace_id AND p.live_transcription_allowed AND p.version=st.policy_version)
 AND EXISTS(SELECT 1 FROM public.meeting_processing_consents c WHERE c.sequence=st.consent_sequence AND c.decision='GRANTED'
 AND NOT EXISTS(SELECT 1 FROM public.meeting_processing_consents n WHERE n.session_id=c.session_id AND n.purpose=c.purpose AND n.user_id IS NOT DISTINCT FROM c.user_id AND n.guest_id IS NOT DISTINCT FROM c.guest_id AND n.sequence>c.sequence))
 ORDER BY c.started_at,c.id LIMIT 96) page),'[]'::jsonb);
END $$;
CREATE FUNCTION vaartiva_caption_retention(batch integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE total integer;
BEGIN
 IF batch IS NULL OR batch NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'Invalid batch' USING ERRCODE='22023'; END IF;
 DELETE FROM public.meeting_caption_partials WHERE (stream_id,id) IN (SELECT stream_id,id FROM public.meeting_caption_partials WHERE expires_at<=clock_timestamp() ORDER BY expires_at LIMIT batch FOR UPDATE SKIP LOCKED);
 GET DIAGNOSTICS total=ROW_COUNT;RETURN total;
END $$;
CREATE FUNCTION vaartiva_caption_stream_stopped() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.stopped_at IS NOT NULL THEN DELETE FROM public.meeting_caption_partials WHERE stream_id=NEW.id; END IF;RETURN NEW;
END $$;
CREATE FUNCTION vaartiva_caption_finalized() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 DELETE FROM public.meeting_caption_partials WHERE stream_id=NEW.stream_id AND id=NEW.id;RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION vaartiva_caption_finalized() FROM PUBLIC;
CREATE TRIGGER caption_finalized AFTER INSERT ON meeting_transcript_events FOR EACH ROW EXECUTE FUNCTION vaartiva_caption_finalized();
REVOKE ALL ON FUNCTION vaartiva_caption_retention(integer),vaartiva_caption_stream_stopped() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_caption_retention(integer) TO vaartiva_privacy;
CREATE TRIGGER caption_stream_stopped AFTER UPDATE OF stopped_at ON meeting_transcription_streams FOR EACH ROW EXECUTE FUNCTION vaartiva_caption_stream_stopped();
REVOKE ALL ON FUNCTION vaartiva_store_caption(uuid,uuid,uuid,integer,text,timestamptz,timestamptz,integer),vaartiva_read_captions(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_store_caption(uuid,uuid,uuid,integer,text,timestamptz,timestamptz,integer),vaartiva_read_captions(uuid) TO vaartiva_app;
COMMIT;

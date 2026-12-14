BEGIN;
ALTER TABLE meeting_transcript_events ADD COLUMN confidence double precision;
ALTER TABLE meeting_transcript_events ADD CONSTRAINT transcript_confidence_ck CHECK(
 confidence IS NULL OR (kind='FINAL' AND confidence>=0 AND confidence<=1));

-- Extend the reviewed persistence operation without changing its original
-- signature or existing migration history. Its authorization and idempotency
-- checks, the insert and this confidence update remain one transaction.
CREATE FUNCTION vaartiva_store_transcript_event(tid uuid,stream uuid,token uuid,event uuid,k text,t0 timestamptz,t1 timestamptz,content text,lang text,why text,hash text,expected_request integer,score double precision) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE result uuid;
BEGIN
 IF score IS NOT NULL AND (k<>'FINAL' OR NOT(score>=0 AND score<=1))
 THEN RAISE EXCEPTION 'Invalid confidence' USING ERRCODE='22023'; END IF;
 result:=public.vaartiva_store_transcript_event(tid,stream,token,event,k,t0,t1,content,lang,why,hash,expected_request);
 UPDATE public.meeting_transcript_events SET confidence=score WHERE id=result AND confidence IS DISTINCT FROM score;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION vaartiva_store_transcript_event(uuid,uuid,uuid,uuid,text,timestamptz,timestamptz,text,text,text,text,integer,double precision) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vaartiva_store_transcript_event(uuid,uuid,uuid,uuid,text,timestamptz,timestamptz,text,text,text,text,integer,double precision) TO vaartiva_app;

CREATE OR REPLACE FUNCTION vaartiva_read_transcript_events(sid uuid,before_time timestamptz,before_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE mid uuid;
BEGIN
 SELECT meeting_id INTO mid FROM public.meeting_media_sessions WHERE id=sid;
 IF public.vaartiva_meeting_role(mid) IS NULL THEN RAISE EXCEPTION 'Transcript unavailable' USING ERRCODE='42501'; END IF;
 RETURN COALESCE((SELECT jsonb_agg(row_to_json(page)) FROM (
 SELECT e.id,e.kind,e.started_at AS "startedAt",e.ended_at AS "endedAt",e.body AS text,e.language,e.confidence,e.reason,e.stream_id AS "streamId",e.track_id AS "trackId",t.identity,e.created_at AS "createdAt",
 CASE WHEN e.kind='FINAL' THEN 'WORKER_DELIVERY_PLUS_SAMPLES' ELSE 'UNKNOWN' END AS "timingBasis",NULL::integer AS "timingUncertaintyMs"
 FROM public.meeting_transcript_events e JOIN public.meeting_audio_tracks t ON t.id=e.track_id
 WHERE t.session_id=sid AND e.deleted_at IS NULL AND e.retain_until>clock_timestamp()
 AND (before_time IS NULL OR (e.created_at,e.id)<(before_time,before_id))
 ORDER BY e.created_at DESC,e.id DESC LIMIT 50) page),'[]'::jsonb);
END $$;
COMMIT;

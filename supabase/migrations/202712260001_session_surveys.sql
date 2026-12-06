-- Separate assignments reuse existing response/completion contexts without
-- changing historical event-wide answers or recording identity on anonymous rows.
BEGIN;
ALTER TABLE public.event_survey_assignment
  ADD COLUMN session_id uuid REFERENCES public.complex_event_session(id) ON DELETE RESTRICT,
  ADD COLUMN session_title text,
  ADD COLUMN require_session_attendance boolean NOT NULL DEFAULT false;
ALTER TABLE public.event_survey_assignment ADD CONSTRAINT session_survey_parent_check
  CHECK ((session_id IS NULL AND NOT require_session_attendance)
    OR (session_id IS NOT NULL AND event_type='complex_event' AND complex_event_id IS NOT NULL));
CREATE UNIQUE INDEX session_survey_active_unique ON public.event_survey_assignment
  (tenant_id,form_id,complex_event_id,session_id) WHERE session_id IS NOT NULL AND status='active';

CREATE FUNCTION public.session_survey_assignment_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE s public.complex_event_session%ROWTYPE;
BEGIN
  IF TG_OP='UPDATE' AND (NEW.session_id IS DISTINCT FROM OLD.session_id OR
      (OLD.session_id IS NOT NULL AND (NEW.tenant_id,NEW.form_id,NEW.complex_event_id)
        IS DISTINCT FROM (OLD.tenant_id,OLD.form_id,OLD.complex_event_id))) THEN
    RAISE EXCEPTION 'Survey session context is immutable' USING ERRCODE='23514';
  END IF;
  IF NEW.session_id IS NOT NULL THEN
    SELECT * INTO s FROM public.complex_event_session WHERE id=NEW.session_id
      AND tenant_id=NEW.tenant_id AND complex_event_id=NEW.complex_event_id FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Survey session scope mismatch' USING ERRCODE='23514'; END IF;
    IF TG_OP='INSERT' THEN NEW.session_title:=s.title; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER session_survey_assignment_scope BEFORE INSERT OR UPDATE
  ON public.event_survey_assignment FOR EACH ROW EXECUTE FUNCTION public.session_survey_assignment_guard();

CREATE FUNCTION public.session_survey_assign(p_template jsonb,p_sessions uuid[],p_attendance boolean)
RETURNS SETOF public.event_survey_assignment LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public AS $$
DECLARE a public.event_survey_assignment; sid uuid; t uuid:=(p_template->>'tenant_id')::uuid;
  f uuid:=(p_template->>'form_id')::uuid; e uuid:=(p_template->>'complex_event_id')::uuid;
BEGIN
  IF t IS NULL OR f IS NULL OR e IS NULL OR p_attendance IS NULL OR
    coalesce(cardinality(p_sessions),0) NOT BETWEEN 1 AND 200 OR
    EXISTS(SELECT 1 FROM unnest(p_sessions) v WHERE v IS NULL) THEN
    RAISE EXCEPTION 'Select valid sessions' USING ERRCODE='22023';
  END IF;
  PERFORM 1 FROM public.form WHERE id=f AND tenant_id=t AND form_type='survey' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Survey not found' USING ERRCODE='23514'; END IF;
  PERFORM 1 FROM public.complex_event WHERE id=e AND tenant_id=t FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Event not found' USING ERRCODE='23514'; END IF;
  FOR sid IN SELECT DISTINCT v FROM unnest(p_sessions) v ORDER BY v LOOP
    a:=jsonb_populate_record(NULL::public.event_survey_assignment,p_template);
    INSERT INTO public.event_survey_assignment(tenant_id,form_id,survey_version_id,survey_version_number,
      event_type,complex_event_id,event_title,event_start_date,opens_at,closes_at,status,access_mode,
      token,created_by,session_id,require_session_attendance)
    VALUES(t,f,a.survey_version_id,a.survey_version_number,'complex_event',e,a.event_title,
      a.event_start_date,a.opens_at,a.closes_at,'active',a.access_mode,
      encode(extensions.gen_random_bytes(24),'hex'),a.created_by,sid,p_attendance)
    RETURNING * INTO a;
    RETURN NEXT a;
  END LOOP;
END $$;

-- Called only by service-only acceptance wrappers. Locks the same booking used
-- by cancellation and attendance, and applies the canonical tracks-AND-days rule.
CREATE FUNCTION public.session_survey_authorize(p_payload jsonb,p_booking uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE a public.event_survey_assignment; b public.complex_event_booking;
  s public.complex_event_session; e public.complex_event; t public.complex_event_ticket_class;
  links text[]; selected text[]; tz text; n timestamptz:=clock_timestamp();
BEGIN
  SELECT * INTO a FROM public.event_survey_assignment
    WHERE id=(p_payload->>'survey_assignment_id')::uuid
      AND tenant_id=(p_payload->>'tenant_id')::uuid AND form_id=(p_payload->>'form_id')::uuid FOR SHARE;
  IF a.session_id IS NULL OR a.status<>'active' OR a.event_type<>'complex_event' OR
      a.complex_event_id IS DISTINCT FROM (p_payload->>'complex_event_id')::uuid THEN
    RAISE EXCEPTION 'Session survey unavailable' USING ERRCODE='PT409';
  END IF;
  SELECT * INTO b FROM public.complex_event_booking WHERE id=p_booking
    AND tenant_id=a.tenant_id AND event_id=a.complex_event_id FOR UPDATE;
  IF NOT FOUND OR b.status IS DISTINCT FROM 'confirmed' THEN
    RAISE EXCEPTION 'Confirmed ticket required' USING ERRCODE='PT409';
  END IF;
  SELECT * INTO e FROM public.complex_event WHERE id=a.complex_event_id AND tenant_id=a.tenant_id FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Event unavailable' USING ERRCODE='PT409'; END IF;
  LOCK TABLE public.complex_event_session_track IN SHARE MODE;
  SELECT * INTO s FROM public.complex_event_session WHERE id=a.session_id
    AND tenant_id=a.tenant_id AND complex_event_id=a.complex_event_id FOR SHARE;
  IF NOT FOUND OR s.end_time IS NULL OR s.end_time::timestamptz>n
    OR (a.opens_at IS NOT NULL AND a.opens_at>n) OR (a.closes_at IS NOT NULL AND a.closes_at<n) THEN
    RAISE EXCEPTION 'Session feedback is not open' USING ERRCODE='PT409';
  END IF;
  IF b.ticket_class_id IS NOT NULL THEN
    IF b.ticket_class_id::text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RAISE EXCEPTION 'Ticket class unavailable' USING ERRCODE='PT409';
    END IF;
    SELECT * INTO t FROM public.complex_event_ticket_class WHERE id=b.ticket_class_id::uuid
      AND tenant_id=a.tenant_id AND complex_event_id=a.complex_event_id FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Ticket class unavailable' USING ERRCODE='PT409'; END IF;
    SELECT coalesce(array_agg(DISTINCT id),ARRAY[]::text[]) INTO links FROM (
      SELECT s.complex_event_track_id::text id WHERE s.complex_event_track_id IS NOT NULL
      UNION SELECT j.complex_event_track_id::text FROM public.complex_event_session_track j
        WHERE j.complex_event_session_id=s.id) q;
    SELECT coalesce(array_agg(value),ARRAY[]::text[]) INTO selected FROM
      jsonb_array_elements_text(CASE WHEN jsonb_typeof(to_jsonb(t)->'linked_track_ids')='array'
        THEN to_jsonb(t)->'linked_track_ids' ELSE '[]'::jsonb END);
    IF NOT coalesce(t.all_tracks,false) AND
      (cardinality(selected)=0 OR (cardinality(links)>0 AND NOT links && selected)) THEN
      RAISE EXCEPTION 'Ticket does not cover session track' USING ERRCODE='PT409';
    END IF;
    IF t.all_days IS FALSE THEN
      tz:=coalesce(nullif(e.timezone,''),'Europe/London');
      IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_timezone_names WHERE name=tz) THEN tz:='Europe/London'; END IF;
      IF s.start_time IS NULL OR NOT coalesce(t.valid_days,'[]'::jsonb) ?
        to_char(s.start_time::timestamptz AT TIME ZONE tz,'YYYY-MM-DD') THEN
        RAISE EXCEPTION 'Ticket does not cover session day' USING ERRCODE='PT409';
      END IF;
    END IF;
  END IF;
  IF a.require_session_attendance AND NOT EXISTS(SELECT 1 FROM public.complex_event_session_checkin c
    WHERE c.tenant_id=a.tenant_id AND c.complex_event_id=a.complex_event_id
      AND c.session_id=a.session_id AND c.booking_id=b.id AND c.checked_in_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Session check-in required' USING ERRCODE='PT409';
  END IF;
  PERFORM set_config('iconn.session_survey_assignment',a.id::text,true);
END $$;

CREATE FUNCTION public.session_survey_submission_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF TG_OP='UPDATE' AND OLD.survey_assignment_id IS DISTINCT FROM NEW.survey_assignment_id
    AND EXISTS(SELECT 1 FROM public.event_survey_assignment a
      WHERE a.id=OLD.survey_assignment_id AND a.session_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Session response attribution is immutable' USING ERRCODE='23514';
  END IF;
  IF TG_OP='UPDATE' AND (OLD.survey_assignment_id,OLD.tenant_id,OLD.form_id,OLD.complex_event_id)
      IS NOT DISTINCT FROM (NEW.survey_assignment_id,NEW.tenant_id,NEW.form_id,NEW.complex_event_id) THEN
    RETURN NEW;
  END IF;
  IF EXISTS(SELECT 1 FROM public.event_survey_assignment a
    WHERE a.id=NEW.survey_assignment_id AND a.session_id IS NOT NULL)
    AND current_setting('iconn.session_survey_assignment',true) IS DISTINCT FROM NEW.survey_assignment_id::text THEN
    RAISE EXCEPTION 'Session feedback requires verified acceptance' USING ERRCODE='PT409';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER session_survey_verified_acceptance BEFORE INSERT OR UPDATE ON public.form_submission
  FOR EACH ROW EXECUTE FUNCTION public.session_survey_submission_guard();

CREATE FUNCTION public.create_session_survey_submission(p_submission jsonb,p_answers jsonb,p_booking uuid)
RETURNS SETOF public.form_submission LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended((p_submission->>'tenant_id') || ':' || (p_submission->>'form_id'),0));
  PERFORM 1 FROM public.form WHERE id=(p_submission->>'form_id')::uuid FOR SHARE;
  PERFORM public.session_survey_authorize(p_submission,p_booking);
  RETURN QUERY SELECT * FROM public.create_survey_submission(p_submission,p_answers);
END $$;
CREATE FUNCTION public.accept_session_anonymous_survey_completion(
  p_submission jsonb,p_answers jsonb,p_member_id uuid,p_token_hash text,p_retry_hash text,p_booking uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF p_member_id IS NULL OR p_token_hash IS NOT NULL THEN
    RAISE EXCEPTION 'Authenticated session feedback required' USING ERRCODE='PT409';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended((p_submission->>'tenant_id') || ':' || (p_submission->>'form_id'),0));
  PERFORM 1 FROM public.form WHERE id=(p_submission->>'form_id')::uuid FOR SHARE;
  IF NOT EXISTS(SELECT 1 FROM public.member m JOIN public.complex_event_booking b
    ON b.id=p_booking AND b.tenant_id=m.tenant_id
      AND lower(btrim(b.attendee_email))=lower(btrim(m.email))
    WHERE m.id=p_member_id AND m.tenant_id=(p_submission->>'tenant_id')::uuid) THEN
    RAISE EXCEPTION 'Verified attendee required' USING ERRCODE='PT409';
  END IF;
  PERFORM public.session_survey_authorize(p_submission,p_booking);
  RETURN public.accept_anonymous_survey_completion(p_submission,p_answers,p_member_id,NULL,p_retry_hash);
END $$;
CREATE FUNCTION public.session_survey_ready() RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public AS $$ SELECT true $$;

REVOKE ALL ON FUNCTION public.session_survey_assignment_guard() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.session_survey_submission_guard() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.session_survey_authorize(jsonb,uuid) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.session_survey_assign(jsonb,uuid[],boolean) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.create_session_survey_submission(jsonb,jsonb,uuid) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.accept_session_anonymous_survey_completion(jsonb,jsonb,uuid,text,text,uuid) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.session_survey_ready() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.session_survey_assign(jsonb,uuid[],boolean),
  public.create_session_survey_submission(jsonb,jsonb,uuid),
  public.accept_session_anonymous_survey_completion(jsonb,jsonb,uuid,text,text,uuid),
  public.session_survey_ready() TO service_role;
COMMIT;

-- Workshop availability as events with a start and a finish date, so that a
-- multi-day workshop is published, requested and held as one.
--
-- Additive: an existing single date keeps a NULL finish. Apply once.

BEGIN;

ALTER TABLE public.launch_workshop_date ADD COLUMN IF NOT EXISTS end_day DATE
  CHECK (end_day IS NULL OR (end_day >= day AND end_day - day < 60));
ALTER TABLE public.launch_workshop_request ADD COLUMN IF NOT EXISTS preferred_end_date DATE;

-- No two published or blocked entries may cover the same day.
ALTER TABLE public.launch_workshop_date DROP CONSTRAINT IF EXISTS launch_workshop_date_no_overlap;
ALTER TABLE public.launch_workshop_date ADD CONSTRAINT launch_workshop_date_no_overlap
  EXCLUDE USING gist (daterange(day, coalesce(end_day, day), '[]') WITH &&);

-- Events a visitor may ask for: far enough ahead, not blocked, and with team
-- capacity left on every one of their days.
CREATE OR REPLACE FUNCTION public.launch_workshop_open_slots()
RETURNS TABLE (day DATE, end_day DATE)
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT d.day, coalesce(d.end_day, d.day)
    FROM public.launch_workshop_date d
    CROSS JOIN public.launch_workshop_settings s
   WHERE NOT d.blocked
     AND d.day >= (now() AT TIME ZONE 'Europe/London')::date + s.min_notice_days
     AND d.day > (now() AT TIME ZONE 'Europe/London')::date
     AND d.day <= (now() AT TIME ZONE 'Europe/London')::date + 730
     AND NOT EXISTS (
       SELECT 1 FROM generate_series(d.day::timestamp, coalesce(d.end_day, d.day)::timestamp, interval '1 day') AS g(at)
        WHERE s.capacity <= (
          SELECT count(*) FROM public.launch_workshop_request r
           WHERE (r.status = 'confirmed' AND g.at::date BETWEEN r.starts_at::date AND r.ends_at::date)
              OR (r.status IN ('pending_review', 'awaiting_customer') AND r.hold_expires_at > now()
                  AND g.at::date BETWEEN r.preferred_date AND coalesce(r.preferred_end_date, r.preferred_date))
        )
     )
   ORDER BY d.day
$$;

-- Kept for code already deployed: the start of each open event.
CREATE OR REPLACE FUNCTION public.launch_workshop_open_days()
RETURNS SETOF DATE
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT o.day FROM public.launch_workshop_open_slots() o
$$;

-- Publishes, blocks or removes a range, replacing whatever it overlaps.
CREATE OR REPLACE FUNCTION public.launch_workshop_set_slot(p_day DATE, p_end DATE, p_blocked BOOLEAN, p_start_time TIME, p_end_time TIME)
RETURNS VOID
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('launch_workshop'));
  DELETE FROM public.launch_workshop_date d
   WHERE daterange(d.day, coalesce(d.end_day, d.day), '[]') && daterange(p_day, p_end, '[]');
  IF p_blocked IS NOT NULL THEN
    INSERT INTO public.launch_workshop_date (day, end_day, blocked, start_time, end_time)
    VALUES (p_day, nullif(p_end, p_day), p_blocked, p_start_time, p_end_time);
  END IF;
END
$$;

-- A two-day event may finish earlier in the day than it started.
ALTER TABLE public.launch_workshop_date DROP CONSTRAINT IF EXISTS launch_workshop_date_check;
ALTER TABLE public.launch_workshop_date DROP CONSTRAINT IF EXISTS launch_workshop_date_times;
ALTER TABLE public.launch_workshop_date ADD CONSTRAINT launch_workshop_date_times
  CHECK (end_time > start_time OR coalesce(end_day, day) > day);

CREATE OR REPLACE FUNCTION public.launch_workshop_submit(p_request JSONB, p_submission_key UUID, p_ip_hash TEXT)
RETURNS JSONB
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  s public.launch_workshop_settings;
  r public.launch_workshop_request;
  v_email TEXT := lower(p_request->>'email');
  v_date DATE := nullif(p_request->>'preferred_date', '')::date;
  v_end DATE;
BEGIN
  -- One submission or confirmation at a time, so two cannot take the last place.
  PERFORM pg_advisory_xact_lock(hashtext('launch_workshop'));
  SELECT * INTO r FROM public.launch_workshop_request WHERE submission_key = p_submission_key;
  IF FOUND THEN
    RETURN jsonb_build_object('id', r.id, 'reference', r.reference, 'replayed', TRUE);
  END IF;
  SELECT * INTO STRICT s FROM public.launch_workshop_settings;

  IF p_ip_hash IS NOT NULL AND (SELECT count(*) FROM public.launch_workshop_request
       WHERE ip_hash = p_ip_hash AND created_at > now() - interval '1 hour') >= 5 THEN
    RAISE EXCEPTION 'Too many requests from this network' USING ERRCODE = 'PT429';
  END IF;
  IF (SELECT count(*) FROM public.launch_workshop_request
       WHERE email = v_email AND created_at > now() - interval '1 day') >= 3 THEN
    RAISE EXCEPTION 'Too many requests for this email address' USING ERRCODE = 'PT429';
  END IF;
  IF EXISTS (SELECT 1 FROM public.launch_workshop_request
       WHERE email = v_email AND preferred_date IS NOT DISTINCT FROM v_date
         AND status IN ('pending_review', 'awaiting_customer', 'confirmed')) THEN
    RAISE EXCEPTION 'duplicate_request' USING ERRCODE = 'PT409';
  END IF;
  IF v_date IS NOT NULL THEN
    SELECT o.end_day INTO v_end FROM public.launch_workshop_open_slots() o WHERE o.day = v_date;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'date_unavailable' USING ERRCODE = 'PT409';
    END IF;
  END IF;

  INSERT INTO public.launch_workshop_request (
    reference, submission_key, ip_hash, full_name, job_title, email, organisation_name, location,
    telephone, website, member_count, current_system, town, objectives, preferred_date, preferred_end_date, hold_expires_at,
    terms_text, cancellation_notice_days, cancellation_fee_minor, venue_share_percent)
  VALUES (
    'WS-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)), p_submission_key, p_ip_hash,
    p_request->>'full_name', p_request->>'job_title', v_email, p_request->>'organisation_name', p_request->>'location',
    coalesce(p_request->>'telephone', ''), coalesce(p_request->>'website', ''), coalesce(p_request->>'member_count', ''),
    coalesce(p_request->>'current_system', ''), coalesce(p_request->>'town', ''), coalesce(p_request->>'objectives', ''),
    v_date, v_end, CASE WHEN v_date IS NOT NULL AND s.hold_days > 0 THEN now() + make_interval(days => s.hold_days) END,
    p_request->>'terms_text', s.cancellation_notice_days, s.cancellation_fee_minor, s.venue_share_percent)
  RETURNING * INTO r;
  RETURN jsonb_build_object('id', r.id, 'reference', r.reference, 'replayed', FALSE, 'end_date', r.preferred_end_date);
END
$$;

CREATE OR REPLACE FUNCTION public.launch_workshop_confirm(p_id UUID, p_revision INTEGER, p_details JSONB, p_by TEXT)
RETURNS VOID
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  v_starts TIMESTAMP := (p_details->>'starts_at')::timestamp;
  v_ends TIMESTAMP := (p_details->>'ends_at')::timestamp;
  v_capacity INTEGER;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('launch_workshop'));
  IF v_starts IS NULL OR v_ends IS NULL OR v_ends <= v_starts OR v_ends - v_starts > interval '60 days' THEN
    RAISE EXCEPTION 'Choose a start and a later finish' USING ERRCODE = 'PT400';
  END IF;
  PERFORM 1 FROM public.launch_workshop_request
    WHERE id = p_id AND revision = p_revision AND status IN ('pending_review', 'awaiting_customer', 'confirmed')
    FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This request has changed. Reload and try again' USING ERRCODE = 'PT409';
  END IF;
  IF EXISTS (SELECT 1 FROM public.launch_workshop_date WHERE blocked AND day <= v_ends::date AND coalesce(end_day, day) >= v_starts::date) THEN
    RAISE EXCEPTION 'Those dates include a blocked date' USING ERRCODE = 'PT409';
  END IF;
  SELECT capacity INTO STRICT v_capacity FROM public.launch_workshop_settings;
  -- The most workshops running at any one moment within the new one.
  IF (WITH others AS (
        SELECT starts_at, ends_at FROM public.launch_workshop_request
         WHERE id <> p_id AND status = 'confirmed' AND starts_at < v_ends AND ends_at > v_starts)
      SELECT coalesce(max(running), 0) FROM (
        SELECT (SELECT count(*) FROM others o WHERE o.starts_at <= point.at AND o.ends_at > point.at) AS running
          FROM (SELECT v_starts AS at UNION SELECT starts_at FROM others WHERE starts_at > v_starts) point) peak
     ) >= v_capacity THEN
    RAISE EXCEPTION 'Another confirmed workshop already uses the team at that time' USING ERRCODE = 'PT409';
  END IF;

  UPDATE public.launch_workshop_request SET
    status = 'confirmed', starts_at = v_starts, ends_at = v_ends, preferred_date = v_starts::date, preferred_end_date = v_ends::date,
    hold_expires_at = NULL,
    plan_code = nullif(p_details->>'plan_code', ''),
    duration_half_days = (p_details->>'duration_half_days')::integer,
    location = p_details->>'location',
    agreed_location = coalesce(p_details->>'agreed_location', ''),
    venue_cost_minor = (p_details->>'venue_cost_minor')::bigint,
    venue_contribution_minor = (p_details->>'venue_contribution_minor')::bigint,
    confirmation_sent_at = NULL, revision = revision + 1, updated_by_email = p_by, updated_at = now()
  WHERE id = p_id;
END
$$;

REVOKE ALL ON FUNCTION public.launch_workshop_open_slots() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.launch_workshop_set_slot(DATE, DATE, BOOLEAN, TIME, TIME) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.launch_workshop_open_slots() TO service_role;
GRANT EXECUTE ON FUNCTION public.launch_workshop_set_slot(DATE, DATE, BOOLEAN, TIME, TIME) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

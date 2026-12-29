-- Workshop availability per plan, and the plan the standard booking page shows.
-- The workshop is lead generation handled by hand, so calendars may overlap and
-- requests no longer close dates to anyone else.
--
-- plan_code '' is the shared calendar used before, and while no plan is
-- published. The old functions keep working on it for the released app.
-- Apply once, after 202801220001_launch_workshop_multi_day.sql.

BEGIN;

ALTER TABLE public.launch_workshop_settings
  ADD COLUMN IF NOT EXISTS default_plan_code TEXT NOT NULL DEFAULT 'growth'
    CHECK (default_plan_code IN ('', 'starter', 'growth', 'enterprise'));

ALTER TABLE public.launch_workshop_date
  ADD COLUMN IF NOT EXISTS plan_code TEXT NOT NULL DEFAULT ''
    CHECK (plan_code IN ('', 'starter', 'growth', 'enterprise'));

ALTER TABLE public.launch_workshop_date DROP CONSTRAINT IF EXISTS launch_workshop_date_pkey;
ALTER TABLE public.launch_workshop_date ADD CONSTRAINT launch_workshop_date_pkey PRIMARY KEY (plan_code, day);
-- No overlapping entries within one calendar. The plan is compared as a
-- one-number range, which needs no extension.
ALTER TABLE public.launch_workshop_date DROP CONSTRAINT IF EXISTS launch_workshop_date_no_overlap;
ALTER TABLE public.launch_workshop_date ADD CONSTRAINT launch_workshop_date_no_overlap
  EXCLUDE USING gist (
    (CASE plan_code WHEN 'starter' THEN int4range(1, 1, '[]') WHEN 'growth' THEN int4range(2, 2, '[]')
      WHEN 'enterprise' THEN int4range(3, 3, '[]') ELSE int4range(0, 0, '[]') END) WITH &&,
    daterange(day, coalesce(end_day, day), '[]') WITH &&);

-- The one-day plans start with today's dates. Pro's workshop is longer, so its
-- dates are left to be added.
INSERT INTO public.launch_workshop_date (plan_code, day, end_day, blocked, start_time, end_time)
SELECT p.code, d.day, d.end_day, d.blocked, d.start_time, d.end_time
  FROM public.launch_workshop_date d
 CROSS JOIN (VALUES ('starter'), ('growth')) AS p(code)
 WHERE d.plan_code = ''
   AND NOT EXISTS (SELECT 1 FROM public.launch_workshop_date x WHERE x.plan_code <> '');

CREATE OR REPLACE FUNCTION public.launch_workshop_plan_slots(p_plan TEXT)
RETURNS TABLE (day DATE, end_day DATE)
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT d.day, coalesce(d.end_day, d.day)
    FROM public.launch_workshop_date d
    CROSS JOIN public.launch_workshop_settings s
   WHERE d.plan_code = coalesce(p_plan, '')
     AND NOT d.blocked
     AND d.day >= (now() AT TIME ZONE 'Europe/London')::date + s.min_notice_days
     AND d.day > (now() AT TIME ZONE 'Europe/London')::date
     AND d.day <= (now() AT TIME ZONE 'Europe/London')::date + 730
   ORDER BY d.day
$$;

CREATE OR REPLACE FUNCTION public.launch_workshop_open_slots()
RETURNS TABLE (day DATE, end_day DATE)
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT o.day, o.end_day FROM public.launch_workshop_plan_slots('') o
$$;

-- Publishes, blocks or removes a range in one calendar, replacing what it overlaps.
CREATE OR REPLACE FUNCTION public.launch_workshop_set_plan_slot(
  p_plan TEXT, p_day DATE, p_end DATE, p_blocked BOOLEAN, p_start_time TIME, p_end_time TIME)
RETURNS VOID
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('launch_workshop'));
  DELETE FROM public.launch_workshop_date d
   WHERE d.plan_code = p_plan AND daterange(d.day, coalesce(d.end_day, d.day), '[]') && daterange(p_day, p_end, '[]');
  IF p_blocked IS NOT NULL THEN
    INSERT INTO public.launch_workshop_date (plan_code, day, end_day, blocked, start_time, end_time)
    VALUES (p_plan, p_day, nullif(p_end, p_day), p_blocked, p_start_time, p_end_time);
  END IF;
END
$$;

CREATE OR REPLACE FUNCTION public.launch_workshop_set_slot(p_day DATE, p_end DATE, p_blocked BOOLEAN, p_start_time TIME, p_end_time TIME)
RETURNS VOID
LANGUAGE sql SET search_path = pg_catalog, public AS $$
  SELECT public.launch_workshop_set_plan_slot('', p_day, p_end, p_blocked, p_start_time, p_end_time)
$$;

CREATE OR REPLACE FUNCTION public.launch_workshop_submit(p_request JSONB, p_submission_key UUID, p_ip_hash TEXT)
RETURNS JSONB
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  s public.launch_workshop_settings;
  r public.launch_workshop_request;
  v_email TEXT := lower(p_request->>'email');
  v_date DATE := nullif(p_request->>'preferred_date', '')::date;
  v_end DATE;
  v_plan TEXT := coalesce(p_request->>'plan_code', '');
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
    SELECT o.end_day INTO v_end FROM public.launch_workshop_plan_slots(v_plan) o WHERE o.day = v_date;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'date_unavailable' USING ERRCODE = 'PT409';
    END IF;
  END IF;

  INSERT INTO public.launch_workshop_request (
    reference, submission_key, ip_hash, full_name, job_title, email, organisation_name, location,
    telephone, website, member_count, current_system, town, objectives, preferred_date, preferred_end_date, hold_expires_at,
    terms_text, cancellation_notice_days, cancellation_fee_minor, venue_share_percent, plan_code)
  VALUES (
    'WS-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)), p_submission_key, p_ip_hash,
    p_request->>'full_name', p_request->>'job_title', v_email, p_request->>'organisation_name', p_request->>'location',
    coalesce(p_request->>'telephone', ''), coalesce(p_request->>'website', ''), coalesce(p_request->>'member_count', ''),
    coalesce(p_request->>'current_system', ''), coalesce(p_request->>'town', ''), coalesce(p_request->>'objectives', ''),
    v_date, v_end, CASE WHEN v_date IS NOT NULL AND s.hold_days > 0 THEN now() + make_interval(days => s.hold_days) END,
    p_request->>'terms_text', s.cancellation_notice_days, s.cancellation_fee_minor, s.venue_share_percent, nullif(v_plan, ''))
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
  IF EXISTS (SELECT 1 FROM public.launch_workshop_date WHERE blocked AND plan_code = coalesce(p_details->>'plan_code', '')
       AND day <= v_ends::date AND coalesce(end_day, day) >= v_starts::date) THEN
    RAISE EXCEPTION 'Those dates include a blocked date' USING ERRCODE = 'PT409';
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

REVOKE ALL ON FUNCTION public.launch_workshop_plan_slots(TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.launch_workshop_set_plan_slot(TEXT, DATE, DATE, BOOLEAN, TIME, TIME) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.launch_workshop_plan_slots(TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.launch_workshop_set_plan_slot(TEXT, DATE, DATE, BOOLEAN, TIME, TIME) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

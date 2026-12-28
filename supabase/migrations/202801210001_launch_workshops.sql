-- Launch Discovery Workshop: settings, published dates and requests.
-- Enquiry and scheduling only: nothing is invoiced or charged, and no tenant,
-- plan or subscription is read or changed.
--
-- Dates and times are UK wall-clock values.
-- Apply once.

BEGIN;

CREATE TABLE IF NOT EXISTS public.launch_workshop_settings (
  id BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  -- "## " starts a heading; {{venue_share}}, {{cancellation_days}} and
  -- {{cancellation_fee}} are filled from the columns below.
  terms TEXT NOT NULL,
  cancellation_notice_days INTEGER NOT NULL DEFAULT 7 CHECK (cancellation_notice_days BETWEEN 0 AND 365),
  cancellation_fee_minor BIGINT NOT NULL DEFAULT 150000 CHECK (cancellation_fee_minor >= 0),
  venue_share_percent INTEGER NOT NULL DEFAULT 50 CHECK (venue_share_percent BETWEEN 0 AND 100),
  notification_emails TEXT[] NOT NULL DEFAULT '{}',
  contact_email TEXT NOT NULL DEFAULT 'hello@iconn.app',
  privacy_url TEXT NOT NULL DEFAULT '',
  hold_days INTEGER NOT NULL DEFAULT 5 CHECK (hold_days BETWEEN 0 AND 90),
  min_notice_days INTEGER NOT NULL DEFAULT 7 CHECK (min_notice_days BETWEEN 0 AND 365),
  capacity INTEGER NOT NULL DEFAULT 1 CHECK (capacity BETWEEN 1 AND 20),
  revision INTEGER NOT NULL DEFAULT 1,
  updated_by_email TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.launch_workshop_date (
  day DATE PRIMARY KEY,
  blocked BOOLEAN NOT NULL DEFAULT FALSE,
  start_time TIME NOT NULL DEFAULT '09:30',
  end_time TIME NOT NULL DEFAULT '16:30',
  CHECK (end_time > start_time)
);

CREATE TABLE IF NOT EXISTS public.launch_workshop_request (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reference TEXT NOT NULL UNIQUE,
  submission_key UUID NOT NULL UNIQUE,
  ip_hash TEXT,
  full_name TEXT NOT NULL,
  job_title TEXT NOT NULL,
  email TEXT NOT NULL,
  organisation_name TEXT NOT NULL,
  location TEXT NOT NULL CHECK (location IN ('premises', 'online', 'venue')),
  telephone TEXT NOT NULL DEFAULT '',
  website TEXT NOT NULL DEFAULT '',
  member_count TEXT NOT NULL DEFAULT '',
  current_system TEXT NOT NULL DEFAULT '',
  town TEXT NOT NULL DEFAULT '',
  objectives TEXT NOT NULL DEFAULT '',
  -- NULL is a general enquiry, made when no date was published.
  preferred_date DATE,
  hold_expires_at TIMESTAMPTZ,
  -- Exactly what was accepted, and the figures it quoted.
  terms_text TEXT NOT NULL,
  terms_accepted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  cancellation_notice_days INTEGER NOT NULL,
  cancellation_fee_minor BIGINT NOT NULL,
  venue_share_percent INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending_review'
    CHECK (status IN ('pending_review', 'awaiting_customer', 'confirmed', 'completed', 'declined', 'cancelled')),
  assigned_to TEXT NOT NULL DEFAULT '',
  internal_notes TEXT NOT NULL DEFAULT '',
  plan_code TEXT CHECK (plan_code IN ('starter', 'growth', 'enterprise')),
  duration_half_days INTEGER CHECK (duration_half_days > 0),
  starts_at TIMESTAMP,
  ends_at TIMESTAMP,
  agreed_location TEXT NOT NULL DEFAULT '',
  venue_cost_minor BIGINT CHECK (venue_cost_minor >= 0),
  venue_contribution_minor BIGINT CHECK (venue_contribution_minor >= 0),
  acknowledgement_sent_at TIMESTAMPTZ,
  confirmation_sent_at TIMESTAMPTZ,
  cancellation_received_at TIMESTAMPTZ,
  late_cancellation BOOLEAN NOT NULL DEFAULT FALSE,
  cancellation_reviewed_at TIMESTAMPTZ,
  revision INTEGER NOT NULL DEFAULT 1,
  updated_by_email TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((starts_at IS NULL) = (ends_at IS NULL) AND ends_at > starts_at),
  CHECK (status NOT IN ('confirmed', 'completed') OR starts_at IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS launch_workshop_request_created ON public.launch_workshop_request (created_at DESC);
CREATE INDEX IF NOT EXISTS launch_workshop_request_preferred ON public.launch_workshop_request (preferred_date);
CREATE INDEX IF NOT EXISTS launch_workshop_request_email ON public.launch_workshop_request (email, created_at);
CREATE INDEX IF NOT EXISTS launch_workshop_request_ip ON public.launch_workshop_request (ip_hash, created_at);

-- Published dates a visitor may ask for: far enough ahead, not blocked, and with
-- team capacity left after confirmed workshops and unexpired provisional holds.
CREATE OR REPLACE FUNCTION public.launch_workshop_open_days()
RETURNS SETOF DATE
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT d.day
    FROM public.launch_workshop_date d
    CROSS JOIN public.launch_workshop_settings s
   WHERE NOT d.blocked
     AND d.day >= (now() AT TIME ZONE 'Europe/London')::date + s.min_notice_days
     AND d.day > (now() AT TIME ZONE 'Europe/London')::date
     AND d.day <= (now() AT TIME ZONE 'Europe/London')::date + 730
     AND s.capacity > (
       SELECT count(*) FROM public.launch_workshop_request r
        WHERE (r.status = 'confirmed' AND d.day BETWEEN r.starts_at::date AND r.ends_at::date)
           OR (r.status IN ('pending_review', 'awaiting_customer') AND r.preferred_date = d.day AND r.hold_expires_at > now())
     )
   ORDER BY d.day
$$;

CREATE OR REPLACE FUNCTION public.launch_workshop_submit(p_request JSONB, p_submission_key UUID, p_ip_hash TEXT)
RETURNS JSONB
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  s public.launch_workshop_settings;
  r public.launch_workshop_request;
  v_email TEXT := lower(p_request->>'email');
  v_date DATE := nullif(p_request->>'preferred_date', '')::date;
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
  IF v_date IS NOT NULL AND v_date NOT IN (SELECT public.launch_workshop_open_days()) THEN
    RAISE EXCEPTION 'date_unavailable' USING ERRCODE = 'PT409';
  END IF;

  INSERT INTO public.launch_workshop_request (
    reference, submission_key, ip_hash, full_name, job_title, email, organisation_name, location,
    telephone, website, member_count, current_system, town, objectives, preferred_date, hold_expires_at,
    terms_text, cancellation_notice_days, cancellation_fee_minor, venue_share_percent)
  VALUES (
    'WS-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)), p_submission_key, p_ip_hash,
    p_request->>'full_name', p_request->>'job_title', v_email, p_request->>'organisation_name', p_request->>'location',
    coalesce(p_request->>'telephone', ''), coalesce(p_request->>'website', ''), coalesce(p_request->>'member_count', ''),
    coalesce(p_request->>'current_system', ''), coalesce(p_request->>'town', ''), coalesce(p_request->>'objectives', ''),
    v_date, CASE WHEN v_date IS NOT NULL AND s.hold_days > 0 THEN now() + make_interval(days => s.hold_days) END,
    p_request->>'terms_text', s.cancellation_notice_days, s.cancellation_fee_minor, s.venue_share_percent)
  RETURNING * INTO r;
  RETURN jsonb_build_object('id', r.id, 'reference', r.reference, 'replayed', FALSE);
END
$$;

-- Confirms or reschedules. Refuses a blocked date or a full team.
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
  IF EXISTS (SELECT 1 FROM public.launch_workshop_date WHERE blocked AND day BETWEEN v_starts::date AND v_ends::date) THEN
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
    status = 'confirmed', starts_at = v_starts, ends_at = v_ends, preferred_date = v_starts::date,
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

INSERT INTO public.launch_workshop_settings (id, notification_emails, title, description, terms) VALUES (
  TRUE,
  ARRAY['hello@iconn.app'],
  'Let’s plan your launch together.',
  'Whether you''re looking to replace an existing membership system or starting from scratch, our complimentary Launch Discovery Workshop brings your team and our experts together to explore your requirements, identify opportunities and develop a roadmap for a successful implementation.',
  '## Request and confirmation
Submitting a workshop request does not guarantee a booking. Our team will contact you to discuss your requirements and agree the date, duration, location and arrangements. A workshop is only confirmed once written confirmation has been provided by iConnect.

## Workshop fees and venue costs
The Launch Discovery Workshop itself is complimentary.

Where the workshop takes place at a mutually agreed external meeting venue, the customer will be responsible for {{venue_share}}% of the agreed meeting space cost. The venue and associated contribution will be agreed with the customer in advance.

## Cancellation
If the customer cancels a confirmed workshop less than {{cancellation_days}} days before the agreed workshop start, iConnect reserves the right to charge a cancellation fee of {{cancellation_fee}} plus VAT.

## Eligibility
An existing iConnect trial or paid subscription is not required to request a workshop. All requests are subject to review and confirmation by the iConnect team.'
) ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.launch_workshop_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.launch_workshop_date ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.launch_workshop_request ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.launch_workshop_settings, public.launch_workshop_date, public.launch_workshop_request
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, UPDATE ON public.launch_workshop_settings TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.launch_workshop_date TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.launch_workshop_request TO service_role;

REVOKE ALL ON FUNCTION public.launch_workshop_open_days() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.launch_workshop_submit(JSONB, UUID, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.launch_workshop_confirm(UUID, INTEGER, JSONB, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.launch_workshop_open_days() TO service_role;
GRANT EXECUTE ON FUNCTION public.launch_workshop_submit(JSONB, UUID, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.launch_workshop_confirm(UUID, INTEGER, JSONB, TEXT) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

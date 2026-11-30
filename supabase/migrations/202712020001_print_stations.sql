-- Badge Print Stations and the Print Hub protocol (Premium Badge Print
-- Station, phase 1; brief sections 5-20, 28-29, 36, 44).
--
-- iConnect records check-in, decides whether to print, creates an immutable
-- print job for the selected station and delivers it to that station's Print
-- Hub. Check-in never depends on any of these tables: every check-in-side
-- write is a separate, best-effort call made after the check-in succeeded.
--
-- Security model
--  * All tables are service-role only. The API enforces tenant scope and the
--    events.print-stations / events.event-checkin capabilities.
--  * Hubs never use member or admin logins. A hub holds a revocable machine
--    credential, stored here only as a SHA-256 hash.
--  * Realtime: a hub subscribes with a short-lived JWT whose role is the
--    dedicated `print_hub` database role. That role can read only
--    print_hub_job_signal rows for its own hub (signals carry ids only, never
--    payloads) and only while its credential is still active. `print_hub` is
--    deliberately NOT granted to `authenticator`, so the same JWT cannot be
--    used against the REST API at all.
--
-- Depends on 202712010001_badge_templates.sql (template foreign keys).
-- Installation requires owner approval.
BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'print_hub') THEN
    CREATE ROLE print_hub NOLOGIN NOINHERIT;
  END IF;
  -- Realtime evaluates row security as the subscriber's role. Hosted
  -- Supabase reserves supabase_realtime_admin, so only a superuser can grant
  -- it; when refused, hubs rely on their authoritative timer reconciliation.
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'supabase_realtime_admin') THEN
    BEGIN
      GRANT print_hub TO supabase_realtime_admin;
    EXCEPTION WHEN insufficient_privilege THEN
      RAISE NOTICE 'print_hub not granted to supabase_realtime_admin (reserved role); hub realtime wake-ups unavailable, polling fallback applies';
    END;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

-- A physical Print Hub. Pairing (tenant_id) is separate from station
-- assignment (print_station.print_hub_id).
CREATE TABLE IF NOT EXISTS public.print_hub (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  hub_code text NOT NULL UNIQUE CHECK (hub_code ~ '^ICPH-[A-Z0-9][A-Z0-9-]{2,31}$'),
  tenant_id uuid REFERENCES public.tenant(id) ON DELETE CASCADE,
  name text CHECK (name IS NULL OR length(btrim(name)) BETWEEN 1 AND 120),
  paired_at timestamptz,
  paired_by text,
  software_version text CHECK (software_version IS NULL OR length(software_version) <= 64),
  last_heartbeat_at timestamptz,
  heartbeat jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(heartbeat) = 'object'),
  printer_name text CHECK (printer_name IS NULL OR length(printer_name) <= 120),
  printer_type text CHECK (printer_type IS NULL OR length(printer_type) <= 64),
  printer_status text CHECK (printer_status IS NULL OR printer_status ~ '^[A-Z_]{1,32}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS print_hub_tenant_idx ON public.print_hub (tenant_id, name);

-- Short-lived pairing requests. Codes and poll secrets are stored as hashes.
CREATE TABLE IF NOT EXISTS public.print_hub_pairing (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  hub_id uuid NOT NULL REFERENCES public.print_hub(id) ON DELETE CASCADE,
  code_hash text NOT NULL UNIQUE CHECK (code_hash ~ '^[a-f0-9]{64}$'),
  poll_secret_hash text NOT NULL CHECK (poll_secret_hash ~ '^[a-f0-9]{64}$'),
  software_version text,
  expires_at timestamptz NOT NULL,
  approved_at timestamptz,
  approved_by text,
  tenant_id uuid REFERENCES public.tenant(id) ON DELETE CASCADE,
  credential_id uuid,
  issued_at timestamptz,
  cancelled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS print_hub_pairing_hub_idx ON public.print_hub_pairing (hub_id, created_at DESC);
CREATE INDEX IF NOT EXISTS print_hub_pairing_created_idx ON public.print_hub_pairing (created_at);

-- Revocable machine credentials (hash only).
CREATE TABLE IF NOT EXISTS public.print_hub_credential (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  hub_id uuid NOT NULL REFERENCES public.print_hub(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  secret_hash text NOT NULL CHECK (secret_hash ~ '^[a-f0-9]{64}$'),
  pairing_id uuid REFERENCES public.print_hub_pairing(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  revoked_at timestamptz,
  revoked_by text,
  revoke_reason text
);
CREATE INDEX IF NOT EXISTS print_hub_credential_hub_idx ON public.print_hub_credential (hub_id) WHERE revoked_at IS NULL;

-- Event -> Registration Desk -> Print Hub -> Printer.
CREATE TABLE IF NOT EXISTS public.print_station (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  event_type text NOT NULL CHECK (event_type IN ('simple', 'complex')),
  event_id uuid NOT NULL,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  description text CHECK (description IS NULL OR length(description) <= 1000),
  enabled boolean NOT NULL DEFAULT true,
  print_hub_id uuid,
  printer_config jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(printer_config) = 'object'),
  badge_template_id uuid,
  qr_code text NOT NULL UNIQUE CHECK (qr_code ~ '^[A-Za-z0-9_-]{4,128}$'),
  created_by text,
  updated_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, print_hub_id) REFERENCES public.print_hub (tenant_id, id),
  FOREIGN KEY (tenant_id, badge_template_id) REFERENCES public.badge_template (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS print_station_event_idx ON public.print_station (tenant_id, event_type, event_id, name);
CREATE UNIQUE INDEX IF NOT EXISTS print_station_hub_unique ON public.print_station (print_hub_id) WHERE print_hub_id IS NOT NULL;

-- Per-event badge printing settings (simple and complex events).
CREATE TABLE IF NOT EXISTS public.event_badge_print_settings (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  event_type text NOT NULL CHECK (event_type IN ('simple', 'complex')),
  event_id uuid NOT NULL,
  enabled boolean NOT NULL DEFAULT false,
  print_trigger text NOT NULL DEFAULT 'automatic' CHECK (print_trigger IN ('automatic', 'manual')),
  default_template_id uuid,
  require_station boolean NOT NULL DEFAULT false,
  allow_reprints boolean NOT NULL DEFAULT true,
  default_copies integer NOT NULL DEFAULT 1 CHECK (default_copies BETWEEN 1 AND 10),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text,
  PRIMARY KEY (tenant_id, event_type, event_id),
  FOREIGN KEY (tenant_id, default_template_id) REFERENCES public.badge_template (tenant_id, id)
);

CREATE TABLE IF NOT EXISTS public.print_job (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_number bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  event_type text NOT NULL CHECK (event_type IN ('simple', 'complex')),
  event_id uuid NOT NULL,
  attendee_kind text CHECK (attendee_kind IN ('booking', 'complex_event_booking')),
  attendee_id uuid,
  display_name text CHECK (display_name IS NULL OR length(display_name) <= 200),
  print_station_id uuid NOT NULL,
  print_hub_id uuid REFERENCES public.print_hub(id) ON DELETE SET NULL,
  badge_template_id uuid,
  badge_template_version integer,
  job_type text NOT NULL CHECK (job_type IN ('badge', 'test_badge')),
  status text NOT NULL CHECK (status IN ('CREATED', 'QUEUED', 'DISPATCHED', 'RECEIVED_BY_HUB', 'PRINTING',
    'PRINTED', 'RETRY_WAITING', 'FAILED', 'CANCELLED')),
  copies integer NOT NULL DEFAULT 1 CHECK (copies BETWEEN 1 AND 10),
  render_payload jsonb NOT NULL CHECK (jsonb_typeof(render_payload) = 'object'),
  render_version integer NOT NULL CHECK (render_version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  queued_at timestamptz,
  dispatched_at timestamptz,
  received_at timestamptz,
  printing_at timestamptz,
  printed_at timestamptz,
  failed_at timestamptz,
  cancelled_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  last_error_code text CHECK (last_error_code IS NULL OR length(last_error_code) <= 100),
  last_error_message text CHECK (last_error_message IS NULL OR length(last_error_message) <= 500),
  created_by_user_id text,
  original_job_id uuid REFERENCES public.print_job(id),
  retry_of_job_id uuid REFERENCES public.print_job(id),
  superseded_by_job_id uuid REFERENCES public.print_job(id),
  is_reprint boolean NOT NULL DEFAULT false,
  reprint_mode text CHECK (reprint_mode IN ('original', 'current')),
  reprint_reason text CHECK (reprint_reason IS NULL OR length(reprint_reason) <= 500),
  cancel_reason text CHECK (cancel_reason IS NULL OR length(cancel_reason) <= 500),
  idempotency_key text NOT NULL UNIQUE CHECK (length(idempotency_key) BETWEEN 8 AND 300),
  FOREIGN KEY (tenant_id, print_station_id) REFERENCES public.print_station (tenant_id, id),
  CHECK ((job_type = 'test_badge') = (attendee_id IS NULL)),
  CHECK ((attendee_id IS NULL) = (attendee_kind IS NULL)),
  CHECK (is_reprint = (reprint_mode IS NOT NULL)),
  CHECK (NOT is_reprint OR original_job_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS print_job_event_idx ON public.print_job (tenant_id, event_type, event_id, job_number DESC);
CREATE INDEX IF NOT EXISTS print_job_attendee_idx ON public.print_job (tenant_id, attendee_kind, attendee_id, job_number DESC);
CREATE INDEX IF NOT EXISTS print_job_station_idx ON public.print_job (print_station_id, status);
CREATE INDEX IF NOT EXISTS print_job_hub_outstanding_idx ON public.print_job (print_hub_id, job_number)
  WHERE status IN ('CREATED', 'QUEUED', 'DISPATCHED', 'RECEIVED_BY_HUB', 'PRINTING', 'RETRY_WAITING');

CREATE TABLE IF NOT EXISTS public.print_job_status_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  job_id uuid NOT NULL REFERENCES public.print_job(id) ON DELETE CASCADE,
  from_status text,
  to_status text NOT NULL,
  attempt integer NOT NULL DEFAULT 0,
  actor text,
  error_code text,
  error_message text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS print_job_status_history_job_idx ON public.print_job_status_history (job_id, id);

-- Append-only audit trail. Hub/station/job ids are kept without foreign keys
-- so the trail survives station deletion and hub unpairing.
CREATE TABLE IF NOT EXISTS public.print_audit_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id uuid REFERENCES public.tenant(id) ON DELETE CASCADE,
  action text NOT NULL CHECK (action ~ '^[a-z_]+\.[a-z_]+$'),
  actor text,
  print_hub_id uuid,
  print_station_id uuid,
  print_job_id uuid,
  event_type text,
  event_id uuid,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS print_audit_log_tenant_idx ON public.print_audit_log (tenant_id, id DESC);
CREATE INDEX IF NOT EXISTS print_audit_log_event_idx ON public.print_audit_log (tenant_id, event_type, event_id, id DESC);
CREATE INDEX IF NOT EXISTS print_audit_log_hub_idx ON public.print_audit_log (print_hub_id, id DESC);

-- Realtime wake-up signals. Ids only: the payload is fetched over HTTPS.
CREATE TABLE IF NOT EXISTS public.print_hub_job_signal (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  print_hub_id uuid NOT NULL REFERENCES public.print_hub(id) ON DELETE CASCADE,
  print_job_id uuid NOT NULL REFERENCES public.print_job(id) ON DELETE CASCADE,
  job_number bigint NOT NULL,
  signal text NOT NULL CHECK (signal IN ('job', 'cancel')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS print_hub_job_signal_hub_idx ON public.print_hub_job_signal (print_hub_id, id);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.print_require_service() RETURNS void
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service role required' USING ERRCODE = '42501';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.print_audit(
  p_tenant uuid, p_action text, p_actor text, p_hub uuid, p_station uuid, p_job uuid,
  p_event_type text, p_event uuid, p_details jsonb
) RETURNS void
LANGUAGE sql SET search_path = public, pg_temp AS $$
  INSERT INTO public.print_audit_log (tenant_id, action, actor, print_hub_id, print_station_id, print_job_id, event_type, event_id, details)
  VALUES (p_tenant, p_action, p_actor, p_hub, p_station, p_job, p_event_type, p_event, coalesce(p_details, '{}'::jsonb));
$$;

CREATE OR REPLACE FUNCTION public.print_event_exists(p_tenant uuid, p_event_type text, p_event uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
BEGIN
  IF p_event_type = 'simple' THEN
    RETURN EXISTS (SELECT 1 FROM public.event WHERE id = p_event AND tenant_id = p_tenant);
  ELSIF p_event_type = 'complex' THEN
    RETURN EXISTS (SELECT 1 FROM public.complex_event WHERE id = p_event AND tenant_id = p_tenant);
  END IF;
  RETURN false;
END $$;

CREATE OR REPLACE FUNCTION public.print_job_status_rank(p_status text) RETURNS integer
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE p_status
    WHEN 'CREATED' THEN 0 WHEN 'QUEUED' THEN 1 WHEN 'DISPATCHED' THEN 2 WHEN 'RECEIVED_BY_HUB' THEN 3
    WHEN 'PRINTING' THEN 4 WHEN 'RETRY_WAITING' THEN 4
    WHEN 'PRINTED' THEN 9 WHEN 'FAILED' THEN 9 WHEN 'CANCELLED' THEN 9 END;
$$;

-- Forward-only lifecycle. The only "sideways" moves are a hub's own local
-- retry loop (PRINTING <-> RETRY_WAITING, each PRINTING is a new attempt) and
-- re-queueing an undelivered job when its station's hub is reassigned.
CREATE OR REPLACE FUNCTION public.print_job_transition_allowed(p_from text, p_to text, p_hub_changed boolean) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN p_from = p_to THEN false
    WHEN p_from IN ('PRINTED', 'FAILED', 'CANCELLED') THEN false
    WHEN p_to = 'CANCELLED' THEN p_from IN ('CREATED', 'QUEUED', 'DISPATCHED', 'RECEIVED_BY_HUB', 'RETRY_WAITING')
    WHEN p_from = 'DISPATCHED' AND p_to = 'QUEUED' THEN coalesce(p_hub_changed, false)
    WHEN p_from = 'PRINTING' AND p_to = 'RETRY_WAITING' THEN true
    WHEN p_from = 'RETRY_WAITING' AND p_to = 'PRINTING' THEN true
    ELSE public.print_job_status_rank(p_to) > public.print_job_status_rank(p_from)
  END;
$$;

CREATE OR REPLACE FUNCTION public.print_job_summary(j public.print_job) RETURNS jsonb
LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object(
    'id', j.id, 'job_number', j.job_number, 'status', j.status, 'job_type', j.job_type, 'copies', j.copies,
    'print_station_id', j.print_station_id, 'print_hub_id', j.print_hub_id, 'attempt_count', j.attempt_count,
    'is_reprint', j.is_reprint, 'original_job_id', j.original_job_id, 'retry_of_job_id', j.retry_of_job_id,
    'render_version', j.render_version, 'badge_template_id', j.badge_template_id,
    'badge_template_version', j.badge_template_version, 'last_error_code', j.last_error_code,
    'last_error_message', j.last_error_message, 'created_at', j.created_at, 'updated_at', j.updated_at,
    'cancelled_at', j.cancelled_at, 'printed_at', j.printed_at);
$$;

-- ---------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.print_append_only_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  -- Rows only disappear with their tenant (foreign-key cascade).
  IF TG_OP = 'DELETE' AND OLD.tenant_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.tenant WHERE id = OLD.tenant_id) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION '% rows are append-only', TG_TABLE_NAME USING ERRCODE = '55000';
END $$;

DROP TRIGGER IF EXISTS print_audit_log_append_only ON public.print_audit_log;
CREATE TRIGGER print_audit_log_append_only BEFORE UPDATE OR DELETE ON public.print_audit_log
FOR EACH ROW EXECUTE FUNCTION public.print_append_only_guard();
DROP TRIGGER IF EXISTS print_job_status_history_append_only ON public.print_job_status_history;
CREATE TRIGGER print_job_status_history_append_only BEFORE UPDATE OR DELETE ON public.print_job_status_history
FOR EACH ROW EXECUTE FUNCTION public.print_append_only_guard();

-- Immutable payload and forward-only status, enforced for every writer.
CREATE OR REPLACE FUNCTION public.print_job_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF NOT EXISTS (SELECT 1 FROM public.tenant WHERE id = OLD.tenant_id) THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'print jobs cannot be deleted' USING ERRCODE = '55000';
  END IF;
  IF ROW(NEW.id, NEW.job_number, NEW.tenant_id, NEW.event_type, NEW.event_id, NEW.attendee_kind, NEW.attendee_id,
         NEW.display_name, NEW.print_station_id, NEW.badge_template_id, NEW.badge_template_version, NEW.job_type,
         NEW.copies, NEW.render_payload, NEW.render_version, NEW.created_at, NEW.created_by_user_id,
         NEW.original_job_id, NEW.retry_of_job_id, NEW.is_reprint, NEW.reprint_mode, NEW.reprint_reason,
         NEW.idempotency_key)
     IS DISTINCT FROM
     ROW(OLD.id, OLD.job_number, OLD.tenant_id, OLD.event_type, OLD.event_id, OLD.attendee_kind, OLD.attendee_id,
         OLD.display_name, OLD.print_station_id, OLD.badge_template_id, OLD.badge_template_version, OLD.job_type,
         OLD.copies, OLD.render_payload, OLD.render_version, OLD.created_at, OLD.created_by_user_id,
         OLD.original_job_id, OLD.retry_of_job_id, OLD.is_reprint, OLD.reprint_mode, OLD.reprint_reason,
         OLD.idempotency_key) THEN
    RAISE EXCEPTION 'print job details are immutable' USING ERRCODE = '55000';
  END IF;
  IF OLD.superseded_by_job_id IS NOT NULL AND NEW.superseded_by_job_id IS DISTINCT FROM OLD.superseded_by_job_id THEN
    RAISE EXCEPTION 'print job retry link is immutable' USING ERRCODE = '55000';
  END IF;
  IF NEW.print_hub_id IS DISTINCT FROM OLD.print_hub_id AND OLD.status NOT IN ('CREATED', 'QUEUED', 'DISPATCHED') THEN
    RAISE EXCEPTION 'a job already received by a hub cannot be moved' USING ERRCODE = '55000';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status
     AND NOT public.print_job_transition_allowed(OLD.status, NEW.status, NEW.print_hub_id IS DISTINCT FROM OLD.print_hub_id) THEN
    RAISE EXCEPTION 'Print job cannot move from % to %', OLD.status, NEW.status USING ERRCODE = 'PT409';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS print_job_guard ON public.print_job;
CREATE TRIGGER print_job_guard BEFORE UPDATE OR DELETE ON public.print_job
FOR EACH ROW EXECUTE FUNCTION public.print_job_guard();

-- Status history, lifecycle audit and realtime signals for every change.
CREATE OR REPLACE FUNCTION public.print_job_after_change() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  v_actor text := nullif(current_setting('print.actor', true), '');
  v_from text := CASE WHEN TG_OP = 'UPDATE' THEN OLD.status END;
BEGIN
  IF TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status THEN
    INSERT INTO public.print_job_status_history (tenant_id, job_id, from_status, to_status, attempt, actor, error_code, error_message)
    VALUES (NEW.tenant_id, NEW.id, v_from, NEW.status, NEW.attempt_count, v_actor,
      CASE WHEN NEW.status IN ('FAILED', 'RETRY_WAITING') THEN NEW.last_error_code END,
      CASE WHEN NEW.status IN ('FAILED', 'RETRY_WAITING') THEN NEW.last_error_message END);
    PERFORM public.print_audit(NEW.tenant_id, 'job.' || lower(NEW.status), v_actor, NEW.print_hub_id, NEW.print_station_id,
      NEW.id, NEW.event_type, NEW.event_id,
      jsonb_build_object('job_number', NEW.job_number, 'job_type', NEW.job_type, 'from', v_from, 'attempt', NEW.attempt_count)
        || CASE WHEN NEW.status IN ('FAILED', 'RETRY_WAITING') THEN jsonb_build_object('error_code', NEW.last_error_code) ELSE '{}'::jsonb END);
  END IF;
  IF NEW.print_hub_id IS NOT NULL AND NEW.status = 'QUEUED'
     AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'QUEUED' OR OLD.print_hub_id IS DISTINCT FROM NEW.print_hub_id) THEN
    INSERT INTO public.print_hub_job_signal (tenant_id, print_hub_id, print_job_id, job_number, signal)
    VALUES (NEW.tenant_id, NEW.print_hub_id, NEW.id, NEW.job_number, 'job');
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.status = 'CANCELLED' AND OLD.status IS DISTINCT FROM 'CANCELLED' AND NEW.print_hub_id IS NOT NULL THEN
    INSERT INTO public.print_hub_job_signal (tenant_id, print_hub_id, print_job_id, job_number, signal)
    VALUES (NEW.tenant_id, NEW.print_hub_id, NEW.id, NEW.job_number, 'cancel');
  END IF;
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS print_job_after_change ON public.print_job;
CREATE TRIGGER print_job_after_change AFTER INSERT OR UPDATE OF status, print_hub_id ON public.print_job
FOR EACH ROW EXECUTE FUNCTION public.print_job_after_change();

-- ---------------------------------------------------------------------------
-- Hub pairing and credentials
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.print_hub_request_pairing(
  p_hub_code text, p_software_version text, p_code_hash text, p_poll_secret_hash text, p_ttl_seconds integer
) RETURNS TABLE (pairing_id uuid, hub_id uuid, expires_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
#variable_conflict use_column
DECLARE h public.print_hub; p public.print_hub_pairing; v_ttl integer := least(greatest(coalesce(p_ttl_seconds, 600), 60), 1800);
BEGIN
  PERFORM public.print_require_service();
  IF (SELECT count(*) FROM public.print_hub_pairing WHERE created_at > now() - interval '10 minutes') >= 500 THEN
    RAISE EXCEPTION 'Too many pairing requests. Try again shortly.' USING ERRCODE = 'PT429';
  END IF;
  -- Housekeeping: forget stale, never-approved requests.
  DELETE FROM public.print_hub_pairing WHERE approved_at IS NULL AND print_hub_pairing.expires_at < now() - interval '1 day';

  INSERT INTO public.print_hub (hub_code, software_version) VALUES (p_hub_code, left(p_software_version, 64))
  ON CONFLICT (hub_code) DO NOTHING;
  SELECT * INTO h FROM public.print_hub WHERE hub_code = p_hub_code FOR UPDATE;
  IF h.tenant_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.print_hub_credential c WHERE c.hub_id = h.id AND c.tenant_id = h.tenant_id AND c.revoked_at IS NULL
  ) THEN
    RAISE EXCEPTION 'This Print Hub is already paired. Unpair it in iConnect first.' USING ERRCODE = 'PT409';
  END IF;
  IF (SELECT count(*) FROM public.print_hub_pairing x WHERE x.hub_id = h.id AND x.created_at > now() - interval '10 minutes') >= 20 THEN
    RAISE EXCEPTION 'Too many pairing requests for this Print Hub. Try again shortly.' USING ERRCODE = 'PT429';
  END IF;
  UPDATE public.print_hub_pairing x SET cancelled_at = now()
  WHERE x.hub_id = h.id AND x.cancelled_at IS NULL AND x.approved_at IS NULL;
  INSERT INTO public.print_hub_pairing (hub_id, code_hash, poll_secret_hash, software_version, expires_at)
  VALUES (h.id, p_code_hash, p_poll_secret_hash, left(p_software_version, 64), now() + make_interval(secs => v_ttl))
  RETURNING * INTO p;
  UPDATE public.print_hub SET software_version = coalesce(left(p_software_version, 64), software_version), updated_at = now()
  WHERE id = h.id;
  PERFORM public.print_audit(h.tenant_id, 'hub.pairing_requested', 'print_hub:' || h.id, h.id, NULL, NULL, NULL, NULL,
    jsonb_build_object('hub_code', h.hub_code, 'software_version', p_software_version));
  RETURN QUERY SELECT p.id, h.id, p.expires_at;
END $$;

-- Admin preview of the hub behind a pairing code (before pairing).
CREATE OR REPLACE FUNCTION public.print_hub_find_pairing(p_tenant uuid, p_code_hash text)
RETURNS TABLE (hub_id uuid, hub_code text, software_version text, expires_at timestamptz, status text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
#variable_conflict use_column
DECLARE p public.print_hub_pairing; h public.print_hub;
BEGIN
  PERFORM public.print_require_service();
  SELECT * INTO p FROM public.print_hub_pairing WHERE code_hash = p_code_hash;
  IF NOT FOUND OR p.cancelled_at IS NOT NULL OR (p.approved_at IS NULL AND p.expires_at < now())
     OR (p.approved_at IS NOT NULL AND p.tenant_id IS DISTINCT FROM p_tenant) THEN
    RETURN;
  END IF;
  SELECT * INTO h FROM public.print_hub WHERE id = p.hub_id;
  IF h.tenant_id IS NOT NULL AND h.tenant_id <> p_tenant THEN RETURN; END IF;
  RETURN QUERY SELECT h.id, h.hub_code, coalesce(p.software_version, h.software_version), p.expires_at,
    CASE WHEN p.approved_at IS NULL THEN 'pending' ELSE 'approved' END;
END $$;

CREATE OR REPLACE FUNCTION public.print_hub_approve_pairing(p_tenant uuid, p_code_hash text, p_name text, p_actor text)
RETURNS public.print_hub
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE p public.print_hub_pairing; h public.print_hub;
BEGIN
  PERFORM public.print_require_service();
  SELECT * INTO p FROM public.print_hub_pairing WHERE code_hash = p_code_hash FOR UPDATE;
  IF NOT FOUND OR p.cancelled_at IS NOT NULL THEN
    RAISE EXCEPTION 'Pairing code not recognised. Check the code shown on the Print Hub.' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO h FROM public.print_hub WHERE id = p.hub_id FOR UPDATE;
  IF p.approved_at IS NOT NULL THEN
    IF p.tenant_id = p_tenant AND h.tenant_id = p_tenant THEN RETURN h; END IF; -- duplicate request
    RAISE EXCEPTION 'Pairing code not recognised. Check the code shown on the Print Hub.' USING ERRCODE = 'P0002';
  END IF;
  IF p.expires_at < now() THEN
    RAISE EXCEPTION 'This pairing code has expired. Restart pairing on the Print Hub.' USING ERRCODE = 'P0002';
  END IF;
  IF h.tenant_id IS NOT NULL AND h.tenant_id <> p_tenant THEN
    RAISE EXCEPTION 'Pairing code not recognised. Check the code shown on the Print Hub.' USING ERRCODE = 'P0002';
  END IF;
  IF EXISTS (SELECT 1 FROM public.print_hub_credential c WHERE c.hub_id = h.id AND c.revoked_at IS NULL) THEN
    RAISE EXCEPTION 'This Print Hub is already paired.' USING ERRCODE = 'PT409';
  END IF;
  UPDATE public.print_hub_pairing SET approved_at = now(), approved_by = p_actor, tenant_id = p_tenant WHERE id = p.id;
  UPDATE public.print_hub SET tenant_id = p_tenant, paired_at = now(), paired_by = p_actor,
    name = coalesce(nullif(btrim(left(p_name, 120)), ''), name, hub_code), updated_at = now()
  WHERE id = h.id RETURNING * INTO h;
  PERFORM public.print_audit(p_tenant, 'hub.paired', p_actor, h.id, NULL, NULL, NULL, NULL,
    jsonb_build_object('hub_code', h.hub_code, 'name', h.name));
  RETURN h;
END $$;

-- The hub collects its machine credential with the poll secret only it knows.
-- A lost response can be retried for 15 minutes; each collection rotates the
-- credential issued by this pairing, so at most one is ever active.
CREATE OR REPLACE FUNCTION public.print_hub_collect_credential(p_pairing uuid, p_poll_secret_hash text, p_secret_hash text)
RETURNS TABLE (status text, credential_id uuid, hub_id uuid, hub_code text, tenant_id uuid, hub_name text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
#variable_conflict use_column
DECLARE p public.print_hub_pairing; h public.print_hub; v_credential uuid;
BEGIN
  PERFORM public.print_require_service();
  SELECT * INTO p FROM public.print_hub_pairing x WHERE x.id = p_pairing FOR UPDATE;
  IF NOT FOUND OR p.poll_secret_hash <> p_poll_secret_hash THEN
    RETURN QUERY SELECT 'not_found'::text, NULL::uuid, NULL::uuid, NULL::text, NULL::uuid, NULL::text; RETURN;
  END IF;
  IF p.cancelled_at IS NOT NULL THEN
    RETURN QUERY SELECT 'cancelled'::text, NULL::uuid, NULL::uuid, NULL::text, NULL::uuid, NULL::text; RETURN;
  END IF;
  IF p.approved_at IS NULL THEN
    RETURN QUERY SELECT CASE WHEN p.expires_at < now() THEN 'expired' ELSE 'pending' END, NULL::uuid, NULL::uuid,
      NULL::text, NULL::uuid, NULL::text;
    RETURN;
  END IF;
  SELECT * INTO h FROM public.print_hub x WHERE x.id = p.hub_id FOR UPDATE;
  IF p.approved_at < now() - interval '15 minutes' OR h.tenant_id IS DISTINCT FROM p.tenant_id
     OR h.paired_at IS NULL OR p.approved_at < h.paired_at THEN
    RETURN QUERY SELECT 'expired'::text, NULL::uuid, NULL::uuid, NULL::text, NULL::uuid, NULL::text; RETURN;
  END IF;
  IF p.credential_id IS NOT NULL THEN
    UPDATE public.print_hub_credential SET revoked_at = now(), revoked_by = 'print_hub:' || h.id, revoke_reason = 'rotated during pairing'
    WHERE id = p.credential_id AND revoked_at IS NULL;
  END IF;
  INSERT INTO public.print_hub_credential (hub_id, tenant_id, secret_hash, pairing_id)
  VALUES (h.id, h.tenant_id, p_secret_hash, p.id) RETURNING id INTO v_credential;
  UPDATE public.print_hub_pairing SET credential_id = v_credential, issued_at = now() WHERE id = p.id;
  PERFORM public.print_audit(h.tenant_id, 'hub.credential_issued', 'print_hub:' || h.id, h.id, NULL, NULL, NULL, NULL,
    jsonb_build_object('credential_id', v_credential));
  RETURN QUERY SELECT 'paired'::text, v_credential, h.id, h.hub_code, h.tenant_id, h.name;
END $$;

CREATE OR REPLACE FUNCTION public.print_hub_authenticate(p_credential uuid, p_secret_hash text)
RETURNS TABLE (hub_id uuid, tenant_id uuid, hub_code text, hub_name text, credential_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
#variable_conflict use_column
DECLARE c public.print_hub_credential; h public.print_hub;
BEGIN
  PERFORM public.print_require_service();
  SELECT * INTO c FROM public.print_hub_credential x WHERE x.id = p_credential;
  IF NOT FOUND OR c.revoked_at IS NOT NULL OR c.secret_hash <> p_secret_hash THEN RETURN; END IF;
  SELECT * INTO h FROM public.print_hub x WHERE x.id = c.hub_id;
  IF NOT FOUND OR h.tenant_id IS DISTINCT FROM c.tenant_id THEN RETURN; END IF;
  IF c.last_used_at IS NULL OR c.last_used_at < now() - interval '60 seconds' THEN
    UPDATE public.print_hub_credential SET last_used_at = now() WHERE id = c.id;
  END IF;
  RETURN QUERY SELECT h.id, h.tenant_id, h.hub_code, h.name, c.id;
END $$;

-- Undelivered jobs follow their station's current hub (or wait in iConnect
-- when the station has none). Jobs a hub already received stay with it.
CREATE OR REPLACE FUNCTION public.print_station_retarget_jobs(p_station uuid, p_hub uuid) RETURNS void
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  UPDATE public.print_job SET print_hub_id = p_hub, status = 'QUEUED', queued_at = coalesce(queued_at, now()), dispatched_at = NULL
  WHERE print_station_id = p_station AND status IN ('CREATED', 'QUEUED', 'DISPATCHED')
    AND print_hub_id IS DISTINCT FROM p_hub;
END $$;

CREATE OR REPLACE FUNCTION public.print_hub_unpair(p_tenant uuid, p_hub uuid, p_actor text) RETURNS public.print_hub
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE h public.print_hub; s record;
BEGIN
  PERFORM public.print_require_service();
  PERFORM set_config('print.actor', p_actor, true);
  SELECT * INTO h FROM public.print_hub WHERE id = p_hub AND tenant_id = p_tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Print Hub not found' USING ERRCODE = 'P0002'; END IF;
  FOR s IN SELECT id, event_type, event_id FROM public.print_station WHERE tenant_id = p_tenant AND print_hub_id = p_hub FOR UPDATE LOOP
    UPDATE public.print_station SET print_hub_id = NULL, updated_by = p_actor, updated_at = now() WHERE id = s.id;
    PERFORM public.print_station_retarget_jobs(s.id, NULL);
    PERFORM public.print_audit(p_tenant, 'hub.unassigned', p_actor, p_hub, s.id, NULL, s.event_type, s.event_id,
      jsonb_build_object('reason', 'unpaired'));
  END LOOP;
  UPDATE public.print_hub_credential SET revoked_at = now(), revoked_by = p_actor, revoke_reason = 'unpaired'
  WHERE hub_id = p_hub AND revoked_at IS NULL;
  UPDATE public.print_hub_pairing SET cancelled_at = now() WHERE hub_id = p_hub AND cancelled_at IS NULL;
  UPDATE public.print_hub SET tenant_id = NULL, paired_at = NULL, paired_by = NULL, updated_at = now()
  WHERE id = p_hub RETURNING * INTO h;
  PERFORM public.print_audit(p_tenant, 'hub.unpaired', p_actor, p_hub, NULL, NULL, NULL, NULL,
    jsonb_build_object('hub_code', h.hub_code));
  RETURN h;
END $$;

CREATE OR REPLACE FUNCTION public.print_hub_revoke_credentials(p_tenant uuid, p_hub uuid, p_actor text) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_count integer;
BEGIN
  PERFORM public.print_require_service();
  PERFORM 1 FROM public.print_hub WHERE id = p_hub AND tenant_id = p_tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Print Hub not found' USING ERRCODE = 'P0002'; END IF;
  UPDATE public.print_hub_credential SET revoked_at = now(), revoked_by = p_actor, revoke_reason = 'revoked by administrator'
  WHERE hub_id = p_hub AND tenant_id = p_tenant AND revoked_at IS NULL;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  -- Close every pairing (approved or not) so a retained poll secret cannot
  -- collect a fresh credential after revocation. Re-pairing needs a new code.
  UPDATE public.print_hub_pairing SET cancelled_at = now() WHERE hub_id = p_hub AND cancelled_at IS NULL;
  PERFORM public.print_audit(p_tenant, 'hub.credential_revoked', p_actor, p_hub, NULL, NULL, NULL, NULL,
    jsonb_build_object('revoked', v_count));
  RETURN v_count;
END $$;

CREATE OR REPLACE FUNCTION public.print_hub_rename(p_tenant uuid, p_hub uuid, p_name text, p_actor text) RETURNS public.print_hub
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE h public.print_hub; v_old text;
BEGIN
  PERFORM public.print_require_service();
  SELECT name INTO v_old FROM public.print_hub WHERE id = p_hub AND tenant_id = p_tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Print Hub not found' USING ERRCODE = 'P0002'; END IF;
  UPDATE public.print_hub SET name = btrim(p_name), updated_at = now() WHERE id = p_hub RETURNING * INTO h;
  PERFORM public.print_audit(p_tenant, 'hub.renamed', p_actor, p_hub, NULL, NULL, NULL, NULL,
    jsonb_build_object('from', v_old, 'to', h.name));
  RETURN h;
END $$;

-- Heartbeat: status is later derived from heartbeat age, never from an
-- explicit disconnect. Returns the hub's current station assignment.
CREATE OR REPLACE FUNCTION public.print_hub_heartbeat(
  p_tenant uuid, p_hub uuid, p_software_version text, p_printer_name text, p_printer_type text,
  p_printer_status text, p_details jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE h public.print_hub; v_old_status text; s public.print_station; v_outstanding integer;
BEGIN
  PERFORM public.print_require_service();
  SELECT printer_status INTO v_old_status FROM public.print_hub WHERE id = p_hub AND tenant_id = p_tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Print Hub not found' USING ERRCODE = 'P0002'; END IF;
  UPDATE public.print_hub SET last_heartbeat_at = now(),
    software_version = coalesce(left(p_software_version, 64), software_version),
    printer_name = left(p_printer_name, 120), printer_type = left(p_printer_type, 64), printer_status = p_printer_status,
    heartbeat = coalesce(p_details, '{}'::jsonb), updated_at = now()
  WHERE id = p_hub RETURNING * INTO h;
  SELECT * INTO s FROM public.print_station WHERE tenant_id = p_tenant AND print_hub_id = p_hub;
  IF v_old_status IS DISTINCT FROM p_printer_status THEN
    PERFORM public.print_audit(p_tenant, 'hub.printer_status', 'print_hub:' || p_hub, p_hub, s.id, NULL, s.event_type, s.event_id,
      jsonb_build_object('from', v_old_status, 'to', p_printer_status));
  END IF;
  DELETE FROM public.print_hub_job_signal WHERE print_hub_id = p_hub AND created_at < now() - interval '1 day';
  SELECT count(*) INTO v_outstanding FROM public.print_job
  WHERE print_hub_id = p_hub AND tenant_id = p_tenant AND status IN ('QUEUED', 'DISPATCHED', 'RECEIVED_BY_HUB', 'PRINTING', 'RETRY_WAITING');
  RETURN jsonb_build_object(
    'hub', jsonb_build_object('id', h.id, 'hub_code', h.hub_code, 'name', h.name),
    'station', CASE WHEN s.id IS NULL THEN NULL ELSE jsonb_build_object('id', s.id, 'name', s.name, 'enabled', s.enabled,
      'event_type', s.event_type, 'event_id', s.event_id, 'printer_config', s.printer_config) END,
    'outstanding', v_outstanding,
    'server_time', now());
END $$;

-- ---------------------------------------------------------------------------
-- Hub job delivery (HTTPS source of truth)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.print_hub_outstanding(p_tenant uuid, p_hub uuid, p_limit integer)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object(
    'jobs', coalesce((SELECT jsonb_agg(public.print_job_summary(j) ORDER BY j.job_number)
      FROM (SELECT * FROM public.print_job WHERE tenant_id = p_tenant AND print_hub_id = p_hub
              AND status IN ('QUEUED', 'DISPATCHED', 'RECEIVED_BY_HUB', 'PRINTING', 'RETRY_WAITING')
            ORDER BY job_number LIMIT least(greatest(coalesce(p_limit, 100), 1), 500)) j), '[]'::jsonb),
    'cancelled', coalesce((SELECT jsonb_agg(jsonb_build_object('id', j.id, 'job_number', j.job_number, 'cancelled_at', j.cancelled_at)
        ORDER BY j.job_number)
      FROM public.print_job j WHERE j.tenant_id = p_tenant AND j.print_hub_id = p_hub AND j.status = 'CANCELLED'
        AND j.cancelled_at > now() - interval '1 day'), '[]'::jsonb),
    'server_time', now());
$$;

CREATE OR REPLACE FUNCTION public.print_hub_claim_job(p_tenant uuid, p_hub uuid, p_job uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE j public.print_job;
BEGIN
  PERFORM public.print_require_service();
  SELECT * INTO j FROM public.print_job WHERE id = p_job AND tenant_id = p_tenant AND print_hub_id = p_hub FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Print job not found' USING ERRCODE = 'P0002'; END IF;
  IF j.status = 'QUEUED' THEN
    PERFORM set_config('print.actor', 'print_hub:' || p_hub, true);
    UPDATE public.print_job SET status = 'DISPATCHED', dispatched_at = now() WHERE id = j.id RETURNING * INTO j;
  END IF;
  RETURN public.print_job_summary(j) || jsonb_build_object('render_payload', j.render_payload);
END $$;

-- Hub status reports. Duplicates and late (behind) reports are harmless
-- no-ops; only forward moves (or a hub's own new attempt) are applied.
CREATE OR REPLACE FUNCTION public.print_hub_report_job_status(
  p_tenant uuid, p_hub uuid, p_job uuid, p_status text, p_attempt integer, p_error_code text, p_error_message text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE j public.print_job;
BEGIN
  PERFORM public.print_require_service();
  IF p_status IS NULL OR p_status NOT IN ('RECEIVED_BY_HUB', 'PRINTING', 'RETRY_WAITING', 'PRINTED', 'FAILED') THEN
    RAISE EXCEPTION 'Unsupported status' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO j FROM public.print_job WHERE id = p_job AND tenant_id = p_tenant AND print_hub_id = p_hub FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Print job not found' USING ERRCODE = 'P0002'; END IF;
  PERFORM set_config('print.actor', 'print_hub:' || p_hub, true);

  IF p_status = 'PRINTING' AND j.status IN ('PRINTING', 'RETRY_WAITING') AND p_attempt IS NOT NULL AND p_attempt <= j.attempt_count THEN
    RETURN jsonb_build_object('outcome', CASE WHEN j.status = 'PRINTING' AND p_attempt = j.attempt_count THEN 'duplicate' ELSE 'stale' END,
      'job', public.print_job_summary(j));
  END IF;
  -- Attempt fencing: a report from an older attempt can never change the
  -- current attempt's state (e.g. a delayed RETRY_WAITING/FAILED from attempt
  -- 1 while attempt 2 is printing). Outcome reports during an active attempt
  -- must name the attempt.
  IF p_status IN ('RETRY_WAITING', 'FAILED', 'PRINTED') THEN
    IF p_attempt IS NOT NULL AND p_attempt < j.attempt_count THEN
      PERFORM public.print_audit(p_tenant, 'job.stale_attempt_report', 'print_hub:' || p_hub, p_hub, j.print_station_id, j.id,
        j.event_type, j.event_id, jsonb_build_object('reported', p_status, 'reported_attempt', p_attempt,
          'current_attempt', j.attempt_count, 'recorded', j.status, 'error_code', left(p_error_code, 100)));
      RETURN jsonb_build_object('outcome', 'stale', 'job', public.print_job_summary(j));
    END IF;
    IF p_attempt IS NULL AND p_status IN ('RETRY_WAITING', 'FAILED') AND j.status IN ('PRINTING', 'RETRY_WAITING') THEN
      RAISE EXCEPTION 'attempt is required when reporting % for an active print attempt', p_status USING ERRCODE = '22023';
    END IF;
  END IF;
  IF p_status = 'PRINTING' AND j.status = 'PRINTING' THEN
    IF p_attempt IS NULL THEN RETURN jsonb_build_object('outcome', 'duplicate', 'job', public.print_job_summary(j)); END IF;
    UPDATE public.print_job SET attempt_count = p_attempt, printing_at = now() WHERE id = j.id RETURNING * INTO j;
    RETURN jsonb_build_object('outcome', 'applied', 'job', public.print_job_summary(j));
  END IF;
  IF j.status = p_status THEN
    RETURN jsonb_build_object('outcome', 'duplicate', 'job', public.print_job_summary(j));
  END IF;
  IF NOT public.print_job_transition_allowed(j.status, p_status, false) THEN
    IF j.status IN ('PRINTED', 'FAILED', 'CANCELLED')
       OR public.print_job_status_rank(p_status) <= public.print_job_status_rank(j.status) THEN
      IF j.status IN ('PRINTED', 'FAILED', 'CANCELLED') AND p_status IN ('PRINTED', 'FAILED') THEN
        PERFORM public.print_audit(p_tenant, 'job.late_report', 'print_hub:' || p_hub, p_hub, j.print_station_id, j.id,
          j.event_type, j.event_id, jsonb_build_object('reported', p_status, 'recorded', j.status, 'error_code', left(p_error_code, 100)));
      END IF;
      RETURN jsonb_build_object('outcome', 'stale', 'job', public.print_job_summary(j));
    END IF;
    RAISE EXCEPTION 'Print job cannot move from % to %', j.status, p_status USING ERRCODE = 'PT409';
  END IF;
  UPDATE public.print_job SET
    status = p_status,
    dispatched_at = coalesce(dispatched_at, now()),
    received_at = CASE WHEN p_status IN ('RECEIVED_BY_HUB', 'PRINTING', 'RETRY_WAITING', 'PRINTED') THEN coalesce(received_at, now()) ELSE received_at END,
    printing_at = CASE WHEN p_status = 'PRINTING' THEN now() ELSE printing_at END,
    attempt_count = CASE
      WHEN p_status = 'PRINTING' THEN greatest(attempt_count + 1, coalesce(p_attempt, 0))
      WHEN p_status = 'PRINTED' THEN greatest(attempt_count, coalesce(p_attempt, 0), 1)
      ELSE greatest(attempt_count, coalesce(p_attempt, 0)) END,
    printed_at = CASE WHEN p_status = 'PRINTED' THEN now() ELSE printed_at END,
    failed_at = CASE WHEN p_status = 'FAILED' THEN now() ELSE failed_at END,
    last_error_code = CASE WHEN p_status IN ('FAILED', 'RETRY_WAITING') THEN left(p_error_code, 100) ELSE last_error_code END,
    last_error_message = CASE WHEN p_status IN ('FAILED', 'RETRY_WAITING') THEN left(p_error_message, 500) ELSE last_error_message END
  WHERE id = j.id RETURNING * INTO j;
  RETURN jsonb_build_object('outcome', 'applied', 'job', public.print_job_summary(j));
END $$;

-- ---------------------------------------------------------------------------
-- Stations and event settings (admin)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.print_station_save(
  p_tenant uuid, p_station uuid, p_event_type text, p_event uuid, p_name text, p_description text,
  p_enabled boolean, p_printer_config jsonb, p_template uuid, p_qr_code text, p_actor text
) RETURNS public.print_station
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE s public.print_station; o public.print_station;
BEGIN
  PERFORM public.print_require_service();
  IF p_template IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.badge_template WHERE id = p_template AND tenant_id = p_tenant) THEN
    RAISE EXCEPTION 'Badge template not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_station IS NULL THEN
    IF NOT public.print_event_exists(p_tenant, p_event_type, p_event) THEN
      RAISE EXCEPTION 'Event not found' USING ERRCODE = 'P0002';
    END IF;
    INSERT INTO public.print_station (tenant_id, event_type, event_id, name, description, enabled, printer_config,
      badge_template_id, qr_code, created_by, updated_by)
    VALUES (p_tenant, p_event_type, p_event, btrim(p_name), p_description, coalesce(p_enabled, true),
      coalesce(p_printer_config, '{}'::jsonb), p_template, p_qr_code, p_actor, p_actor)
    RETURNING * INTO s;
    PERFORM public.print_audit(p_tenant, 'station.created', p_actor, NULL, s.id, NULL, s.event_type, s.event_id,
      jsonb_build_object('name', s.name, 'enabled', s.enabled, 'badge_template_id', s.badge_template_id));
    RETURN s;
  END IF;
  SELECT * INTO o FROM public.print_station WHERE id = p_station AND tenant_id = p_tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Print Station not found' USING ERRCODE = 'P0002'; END IF;
  UPDATE public.print_station SET name = btrim(coalesce(p_name, o.name)), description = p_description,
    enabled = coalesce(p_enabled, o.enabled), printer_config = coalesce(p_printer_config, o.printer_config),
    badge_template_id = p_template, updated_by = p_actor, updated_at = now()
  WHERE id = o.id RETURNING * INTO s;
  IF s.enabled IS DISTINCT FROM o.enabled THEN
    PERFORM public.print_audit(p_tenant, CASE WHEN s.enabled THEN 'station.enabled' ELSE 'station.disabled' END, p_actor,
      s.print_hub_id, s.id, NULL, s.event_type, s.event_id, '{}'::jsonb);
  END IF;
  IF s.badge_template_id IS DISTINCT FROM o.badge_template_id THEN
    PERFORM public.print_audit(p_tenant, 'station.template_changed', p_actor, s.print_hub_id, s.id, NULL, s.event_type, s.event_id,
      jsonb_build_object('from', o.badge_template_id, 'to', s.badge_template_id));
  END IF;
  IF ROW(s.name, s.description, s.printer_config) IS DISTINCT FROM ROW(o.name, o.description, o.printer_config) THEN
    PERFORM public.print_audit(p_tenant, 'station.updated', p_actor, s.print_hub_id, s.id, NULL, s.event_type, s.event_id,
      jsonb_build_object('name', s.name));
  END IF;
  RETURN s;
END $$;

CREATE OR REPLACE FUNCTION public.print_station_delete(p_tenant uuid, p_station uuid, p_actor text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE s public.print_station;
BEGIN
  PERFORM public.print_require_service();
  SELECT * INTO s FROM public.print_station WHERE id = p_station AND tenant_id = p_tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Print Station not found' USING ERRCODE = 'P0002'; END IF;
  IF EXISTS (SELECT 1 FROM public.print_job WHERE print_station_id = s.id) THEN
    RAISE EXCEPTION 'This Print Station has print history. Disable it instead.' USING ERRCODE = 'PT409';
  END IF;
  DELETE FROM public.print_station WHERE id = s.id;
  PERFORM public.print_audit(p_tenant, 'station.deleted', p_actor, s.print_hub_id, s.id, NULL, s.event_type, s.event_id,
    jsonb_build_object('name', s.name));
END $$;

-- Assign (or clear) a station's hub. A hub serves one station at a time, so
-- assigning it elsewhere moves it (reassignment) and both stations'
-- undelivered jobs follow their new hub.
CREATE OR REPLACE FUNCTION public.print_station_assign_hub(p_tenant uuid, p_station uuid, p_hub uuid, p_actor text)
RETURNS public.print_station
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE s public.print_station; prev public.print_station; v_old_hub uuid;
BEGIN
  PERFORM public.print_require_service();
  PERFORM set_config('print.actor', p_actor, true);
  IF p_hub IS NOT NULL THEN
    PERFORM 1 FROM public.print_hub WHERE id = p_hub AND tenant_id = p_tenant FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Print Hub not found' USING ERRCODE = 'P0002'; END IF;
  END IF;
  SELECT * INTO s FROM public.print_station WHERE id = p_station AND tenant_id = p_tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Print Station not found' USING ERRCODE = 'P0002'; END IF;
  IF s.print_hub_id IS NOT DISTINCT FROM p_hub THEN RETURN s; END IF;
  v_old_hub := s.print_hub_id;
  IF p_hub IS NOT NULL THEN
    SELECT * INTO prev FROM public.print_station WHERE tenant_id = p_tenant AND print_hub_id = p_hub AND id <> s.id FOR UPDATE;
    IF FOUND THEN
      UPDATE public.print_station SET print_hub_id = NULL, updated_by = p_actor, updated_at = now() WHERE id = prev.id;
      PERFORM public.print_station_retarget_jobs(prev.id, NULL);
    END IF;
  END IF;
  UPDATE public.print_station SET print_hub_id = p_hub, updated_by = p_actor, updated_at = now() WHERE id = s.id RETURNING * INTO s;
  PERFORM public.print_station_retarget_jobs(s.id, p_hub);
  PERFORM public.print_audit(p_tenant,
    CASE WHEN p_hub IS NULL THEN 'hub.unassigned' WHEN prev.id IS NOT NULL THEN 'hub.reassigned' ELSE 'hub.assigned' END,
    p_actor, coalesce(p_hub, v_old_hub), s.id, NULL, s.event_type, s.event_id,
    jsonb_build_object('previous_hub_id', v_old_hub, 'from_station_id', prev.id, 'from_event_id', prev.event_id, 'from_event_type', prev.event_type));
  RETURN s;
END $$;

CREATE OR REPLACE FUNCTION public.print_event_settings_save(
  p_tenant uuid, p_event_type text, p_event uuid, p_enabled boolean, p_trigger text, p_template uuid,
  p_require_station boolean, p_allow_reprints boolean, p_copies integer, p_actor text
) RETURNS public.event_badge_print_settings
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE o public.event_badge_print_settings; n public.event_badge_print_settings;
BEGIN
  PERFORM public.print_require_service();
  IF NOT public.print_event_exists(p_tenant, p_event_type, p_event) THEN
    RAISE EXCEPTION 'Event not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_template IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.badge_template WHERE id = p_template AND tenant_id = p_tenant) THEN
    RAISE EXCEPTION 'Badge template not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO o FROM public.event_badge_print_settings
  WHERE tenant_id = p_tenant AND event_type = p_event_type AND event_id = p_event FOR UPDATE;
  INSERT INTO public.event_badge_print_settings (tenant_id, event_type, event_id, enabled, print_trigger, default_template_id,
    require_station, allow_reprints, default_copies, updated_by)
  VALUES (p_tenant, p_event_type, p_event, p_enabled, p_trigger, p_template, p_require_station, p_allow_reprints, p_copies, p_actor)
  ON CONFLICT (tenant_id, event_type, event_id) DO UPDATE SET enabled = EXCLUDED.enabled, print_trigger = EXCLUDED.print_trigger,
    default_template_id = EXCLUDED.default_template_id, require_station = EXCLUDED.require_station,
    allow_reprints = EXCLUDED.allow_reprints, default_copies = EXCLUDED.default_copies,
    updated_by = EXCLUDED.updated_by, updated_at = now()
  RETURNING * INTO n;
  IF n.enabled IS DISTINCT FROM coalesce(o.enabled, false) THEN
    PERFORM public.print_audit(p_tenant, CASE WHEN n.enabled THEN 'printing.enabled' ELSE 'printing.disabled' END, p_actor,
      NULL, NULL, NULL, p_event_type, p_event, '{}'::jsonb);
  END IF;
  IF n.default_template_id IS DISTINCT FROM o.default_template_id THEN
    PERFORM public.print_audit(p_tenant, 'printing.template_changed', p_actor, NULL, NULL, NULL, p_event_type, p_event,
      jsonb_build_object('from', o.default_template_id, 'to', n.default_template_id));
  END IF;
  PERFORM public.print_audit(p_tenant, 'printing.settings_changed', p_actor, NULL, NULL, NULL, p_event_type, p_event,
    jsonb_build_object('enabled', n.enabled, 'trigger', n.print_trigger, 'require_station', n.require_station,
      'allow_reprints', n.allow_reprints, 'default_copies', n.default_copies, 'default_template_id', n.default_template_id));
  RETURN n;
END $$;

-- ---------------------------------------------------------------------------
-- Jobs (check-in, admin and check-in staff)
-- ---------------------------------------------------------------------------

-- Creates a job, or returns the existing job for the same idempotency key.
CREATE OR REPLACE FUNCTION public.print_job_create(
  p_tenant uuid, p_station uuid, p_attendee_kind text, p_attendee uuid, p_display_name text, p_job_type text,
  p_copies integer, p_payload jsonb, p_render_version integer, p_template uuid, p_template_version integer,
  p_key text, p_actor text, p_original_job uuid, p_reprint_mode text, p_reason text
) RETURNS TABLE (job jsonb, created boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
#variable_conflict use_column
DECLARE s public.print_station; j public.print_job; src public.print_job; v_allow boolean;
BEGIN
  PERFORM public.print_require_service();
  PERFORM set_config('print.actor', p_actor, true);
  IF p_key IS NULL OR position(p_tenant::text IN p_key) = 0 THEN
    RAISE EXCEPTION 'Idempotency key must be tenant-scoped' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO j FROM public.print_job WHERE idempotency_key = p_key;
  IF FOUND THEN
    IF j.tenant_id <> p_tenant THEN RAISE EXCEPTION 'Print job not found' USING ERRCODE = 'P0002'; END IF;
    RETURN QUERY SELECT public.print_job_summary(j), false; RETURN;
  END IF;
  SELECT * INTO s FROM public.print_station WHERE id = p_station AND tenant_id = p_tenant FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Print Station not found' USING ERRCODE = 'P0002'; END IF;
  IF NOT s.enabled THEN RAISE EXCEPTION 'This Print Station is disabled.' USING ERRCODE = 'PT409'; END IF;
  IF p_original_job IS NOT NULL THEN
    SELECT * INTO src FROM public.print_job WHERE id = p_original_job AND tenant_id = p_tenant;
    IF NOT FOUND THEN RAISE EXCEPTION 'Print job not found' USING ERRCODE = 'P0002'; END IF;
    IF src.event_type <> s.event_type OR src.event_id <> s.event_id THEN
      RAISE EXCEPTION 'Choose a Print Station for the same event.' USING ERRCODE = 'PT409';
    END IF;
    IF src.job_type <> 'badge' OR src.attendee_id IS DISTINCT FROM p_attendee THEN
      RAISE EXCEPTION 'Only attendee badges can be reprinted.' USING ERRCODE = 'PT409';
    END IF;
    IF src.status NOT IN ('PRINTED', 'FAILED', 'CANCELLED') THEN
      RAISE EXCEPTION 'This badge is still being printed. Wait for it to finish before reprinting.' USING ERRCODE = 'PT409';
    END IF;
    SELECT allow_reprints INTO v_allow FROM public.event_badge_print_settings
    WHERE tenant_id = p_tenant AND event_type = s.event_type AND event_id = s.event_id;
    IF NOT coalesce(v_allow, false) THEN
      RAISE EXCEPTION 'Reprints are turned off for this event.' USING ERRCODE = 'PT409';
    END IF;
  END IF;
  INSERT INTO public.print_job (tenant_id, event_type, event_id, attendee_kind, attendee_id, display_name, print_station_id,
    print_hub_id, badge_template_id, badge_template_version, job_type, status, copies, render_payload, render_version,
    created_by_user_id, original_job_id, is_reprint, reprint_mode, reprint_reason, idempotency_key)
  VALUES (p_tenant, s.event_type, s.event_id, p_attendee_kind, p_attendee, left(p_display_name, 200), s.id, s.print_hub_id,
    p_template, p_template_version, p_job_type, 'CREATED', coalesce(p_copies, 1), p_payload, p_render_version, p_actor,
    p_original_job, p_original_job IS NOT NULL, p_reprint_mode, left(nullif(btrim(p_reason), ''), 500), p_key)
  ON CONFLICT (idempotency_key) DO NOTHING
  RETURNING * INTO j;
  IF NOT FOUND THEN
    SELECT * INTO j FROM public.print_job WHERE idempotency_key = p_key;
    IF j.tenant_id <> p_tenant THEN RAISE EXCEPTION 'Print job not found' USING ERRCODE = 'P0002'; END IF;
    RETURN QUERY SELECT public.print_job_summary(j), false; RETURN;
  END IF;
  UPDATE public.print_job SET status = 'QUEUED', queued_at = now() WHERE id = j.id RETURNING * INTO j;
  IF p_original_job IS NOT NULL THEN
    PERFORM public.print_audit(p_tenant, 'job.reprint_requested', p_actor, j.print_hub_id, s.id, j.id, s.event_type, s.event_id,
      jsonb_build_object('original_job_id', p_original_job, 'mode', p_reprint_mode, 'reason', j.reprint_reason, 'station_id', s.id));
  ELSIF p_job_type = 'test_badge' THEN
    PERFORM public.print_audit(p_tenant, 'job.test_print_requested', p_actor, j.print_hub_id, s.id, j.id, s.event_type, s.event_id, '{}'::jsonb);
  END IF;
  RETURN QUERY SELECT public.print_job_summary(j), true;
END $$;

-- Explicit retry of a FAILED job: a new linked job with the same immutable
-- payload. Retrying the same failed job twice returns the same new job.
CREATE OR REPLACE FUNCTION public.print_job_retry(p_tenant uuid, p_job uuid, p_station uuid, p_actor text)
RETURNS TABLE (job jsonb, created boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
#variable_conflict use_column
DECLARE src public.print_job; s public.print_station; j public.print_job; v_key text := 'retry:' || p_tenant || ':' || p_job;
BEGIN
  PERFORM public.print_require_service();
  PERFORM set_config('print.actor', p_actor, true);
  SELECT * INTO src FROM public.print_job WHERE id = p_job AND tenant_id = p_tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Print job not found' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO j FROM public.print_job WHERE idempotency_key = v_key;
  IF FOUND THEN RETURN QUERY SELECT public.print_job_summary(j), false; RETURN; END IF;
  IF src.status <> 'FAILED' THEN
    RAISE EXCEPTION 'Only failed print jobs can be retried.' USING ERRCODE = 'PT409';
  END IF;
  SELECT * INTO s FROM public.print_station WHERE id = coalesce(p_station, src.print_station_id) AND tenant_id = p_tenant FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Print Station not found' USING ERRCODE = 'P0002'; END IF;
  IF NOT s.enabled THEN RAISE EXCEPTION 'This Print Station is disabled.' USING ERRCODE = 'PT409'; END IF;
  IF s.event_type <> src.event_type OR s.event_id <> src.event_id THEN
    RAISE EXCEPTION 'Choose a Print Station for the same event.' USING ERRCODE = 'PT409';
  END IF;
  INSERT INTO public.print_job (tenant_id, event_type, event_id, attendee_kind, attendee_id, display_name, print_station_id,
    print_hub_id, badge_template_id, badge_template_version, job_type, status, copies, render_payload, render_version,
    created_by_user_id, original_job_id, retry_of_job_id, is_reprint, reprint_mode, reprint_reason, idempotency_key)
  VALUES (p_tenant, src.event_type, src.event_id, src.attendee_kind, src.attendee_id, src.display_name, s.id, s.print_hub_id,
    src.badge_template_id, src.badge_template_version, src.job_type, 'CREATED', src.copies, src.render_payload, src.render_version,
    p_actor, src.original_job_id, src.id, src.is_reprint, src.reprint_mode, src.reprint_reason, v_key)
  RETURNING * INTO j;
  UPDATE public.print_job SET status = 'QUEUED', queued_at = now() WHERE id = j.id RETURNING * INTO j;
  UPDATE public.print_job SET superseded_by_job_id = j.id WHERE id = src.id;
  PERFORM public.print_audit(p_tenant, 'job.retried', p_actor, j.print_hub_id, s.id, j.id, s.event_type, s.event_id,
    jsonb_build_object('failed_job_id', src.id, 'station_id', s.id));
  RETURN QUERY SELECT public.print_job_summary(j), true;
END $$;

CREATE OR REPLACE FUNCTION public.print_job_cancel(p_tenant uuid, p_job uuid, p_reason text, p_actor text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE j public.print_job;
BEGIN
  PERFORM public.print_require_service();
  PERFORM set_config('print.actor', p_actor, true);
  SELECT * INTO j FROM public.print_job WHERE id = p_job AND tenant_id = p_tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Print job not found' USING ERRCODE = 'P0002'; END IF;
  IF j.status = 'CANCELLED' THEN RETURN public.print_job_summary(j); END IF;
  IF NOT public.print_job_transition_allowed(j.status, 'CANCELLED', false) THEN
    RAISE EXCEPTION 'This print job can no longer be cancelled.' USING ERRCODE = 'PT409';
  END IF;
  UPDATE public.print_job SET status = 'CANCELLED', cancelled_at = now(), cancel_reason = left(nullif(btrim(p_reason), ''), 500)
  WHERE id = j.id RETURNING * INTO j;
  RETURN public.print_job_summary(j);
END $$;

-- ---------------------------------------------------------------------------
-- Read models
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.print_station_overview(p_tenant uuid, p_event_type text, p_event uuid, p_station uuid)
RETURNS TABLE (
  id uuid, event_type text, event_id uuid, name text, description text, enabled boolean, print_hub_id uuid,
  printer_config jsonb, badge_template_id uuid, template_name text, template_version integer, qr_code text,
  created_at timestamptz, updated_at timestamptz, hub_code text, hub_name text, hub_last_heartbeat_at timestamptz,
  hub_software_version text, printer_name text, printer_type text, printer_status text,
  queue_count integer, printed_count integer, failed_count integer, last_printed_at timestamptz, server_time timestamptz
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT s.id, s.event_type, s.event_id, s.name, s.description, s.enabled, s.print_hub_id, s.printer_config,
    s.badge_template_id, t.name, t.current_version, s.qr_code, s.created_at, s.updated_at,
    h.hub_code, h.name, h.last_heartbeat_at, h.software_version, h.printer_name, h.printer_type, h.printer_status,
    coalesce(a.queue_count, 0), coalesce(a.printed_count, 0), coalesce(a.failed_count, 0), a.last_printed_at, now()
  FROM public.print_station s
  LEFT JOIN public.print_hub h ON h.id = s.print_hub_id AND h.tenant_id = s.tenant_id
  LEFT JOIN public.badge_template t ON t.id = s.badge_template_id AND t.tenant_id = s.tenant_id
  LEFT JOIN LATERAL (
    SELECT count(*) FILTER (WHERE j.status IN ('CREATED', 'QUEUED', 'DISPATCHED', 'RECEIVED_BY_HUB', 'PRINTING', 'RETRY_WAITING'))::integer AS queue_count,
      count(*) FILTER (WHERE j.status = 'PRINTED')::integer AS printed_count,
      count(*) FILTER (WHERE j.status = 'FAILED')::integer AS failed_count,
      max(j.printed_at) AS last_printed_at
    FROM public.print_job j WHERE j.print_station_id = s.id
  ) a ON true
  WHERE s.tenant_id = p_tenant
    AND (p_event IS NULL OR (s.event_type = p_event_type AND s.event_id = p_event))
    AND (p_station IS NULL OR s.id = p_station)
  ORDER BY s.name, s.id;
$$;

CREATE OR REPLACE FUNCTION public.print_event_report(p_tenant uuid, p_event_type text, p_event uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH jobs AS (
    SELECT * FROM public.print_job WHERE tenant_id = p_tenant AND event_type = p_event_type AND event_id = p_event
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM jobs),
    'printed', (SELECT count(*) FROM jobs WHERE status = 'PRINTED'),
    'failed', (SELECT count(*) FROM jobs WHERE status = 'FAILED'),
    'failed_unresolved', (SELECT count(*) FROM jobs WHERE status = 'FAILED' AND superseded_by_job_id IS NULL),
    'pending', (SELECT count(*) FROM jobs WHERE status IN ('CREATED', 'QUEUED', 'DISPATCHED', 'RECEIVED_BY_HUB', 'PRINTING', 'RETRY_WAITING')),
    'cancelled', (SELECT count(*) FROM jobs WHERE status = 'CANCELLED'),
    'reprints', (SELECT count(*) FROM jobs WHERE is_reprint),
    'retries', (SELECT count(*) FROM jobs WHERE retry_of_job_id IS NOT NULL),
    'test_prints', (SELECT count(*) FROM jobs WHERE job_type = 'test_badge'),
    'by_station', coalesce((SELECT jsonb_agg(row_to_json(x) ORDER BY x.name) FROM (
      SELECT s.id AS station_id, s.name, count(j.id) AS total,
        count(j.id) FILTER (WHERE j.status = 'PRINTED') AS printed,
        count(j.id) FILTER (WHERE j.status = 'FAILED') AS failed,
        count(j.id) FILTER (WHERE j.status IN ('CREATED', 'QUEUED', 'DISPATCHED', 'RECEIVED_BY_HUB', 'PRINTING', 'RETRY_WAITING')) AS pending,
        count(j.id) FILTER (WHERE j.is_reprint) AS reprints
      FROM public.print_station s LEFT JOIN jobs j ON j.print_station_id = s.id
      WHERE s.tenant_id = p_tenant AND s.event_type = p_event_type AND s.event_id = p_event
      GROUP BY s.id, s.name) x), '[]'::jsonb),
    'by_hour', coalesce((SELECT jsonb_agg(row_to_json(x) ORDER BY x.hour) FROM (
      SELECT date_trunc('hour', created_at) AS hour, count(*) AS total,
        count(*) FILTER (WHERE status = 'PRINTED') AS printed
      FROM jobs WHERE job_type = 'badge' GROUP BY 1) x), '[]'::jsonb)
  );
$$;

-- ---------------------------------------------------------------------------
-- Realtime: hub-scoped signal access
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.print_hub_realtime_allowed(p_hub uuid, p_tenant uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_claims jsonb;
BEGIN
  BEGIN
    v_claims := coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb;
  EXCEPTION WHEN others THEN RETURN false;
  END;
  IF v_claims->>'role' IS DISTINCT FROM 'print_hub'
     OR v_claims->>'print_hub_id' IS DISTINCT FROM p_hub::text
     OR v_claims->>'tenant_id' IS DISTINCT FROM p_tenant::text THEN
    RETURN false;
  END IF;
  RETURN EXISTS (
    SELECT 1 FROM public.print_hub_credential c JOIN public.print_hub h ON h.id = c.hub_id
    WHERE c.id::text = v_claims->>'print_hub_credential_id' AND c.hub_id = p_hub AND c.tenant_id = p_tenant
      AND c.revoked_at IS NULL AND h.tenant_id = p_tenant
  );
END $$;

ALTER TABLE public.print_hub ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.print_hub_pairing ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.print_hub_credential ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.print_station ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.event_badge_print_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.print_job ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.print_job_status_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.print_audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.print_hub_job_signal ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS print_hub_own_signals ON public.print_hub_job_signal;
CREATE POLICY print_hub_own_signals ON public.print_hub_job_signal FOR SELECT TO print_hub
USING (public.print_hub_realtime_allowed(print_hub_id, tenant_id));

REVOKE ALL ON public.print_hub, public.print_hub_pairing, public.print_hub_credential, public.print_station,
  public.event_badge_print_settings, public.print_job, public.print_job_status_history, public.print_audit_log,
  public.print_hub_job_signal FROM PUBLIC, anon, authenticated, print_hub;
GRANT SELECT ON public.print_hub, public.print_hub_pairing, public.print_hub_credential, public.print_station,
  public.event_badge_print_settings, public.print_job, public.print_job_status_history, public.print_audit_log,
  public.print_hub_job_signal TO service_role;
GRANT USAGE ON SCHEMA public TO print_hub;
GRANT SELECT ON public.print_hub_job_signal TO print_hub;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'print_require_service()', 'print_audit(uuid, text, text, uuid, uuid, uuid, text, uuid, jsonb)',
    'print_event_exists(uuid, text, uuid)', 'print_station_retarget_jobs(uuid, uuid)',
    'print_append_only_guard()', 'print_job_guard()', 'print_job_after_change()',
    'print_hub_request_pairing(text, text, text, text, integer)', 'print_hub_find_pairing(uuid, text)',
    'print_hub_approve_pairing(uuid, text, text, text)', 'print_hub_collect_credential(uuid, text, text)',
    'print_hub_authenticate(uuid, text)', 'print_hub_unpair(uuid, uuid, text)',
    'print_hub_revoke_credentials(uuid, uuid, text)', 'print_hub_rename(uuid, uuid, text, text)',
    'print_hub_heartbeat(uuid, uuid, text, text, text, text, jsonb)', 'print_hub_outstanding(uuid, uuid, integer)',
    'print_hub_claim_job(uuid, uuid, uuid)', 'print_hub_report_job_status(uuid, uuid, uuid, text, integer, text, text)',
    'print_station_save(uuid, uuid, text, uuid, text, text, boolean, jsonb, uuid, text, text)',
    'print_station_delete(uuid, uuid, text)', 'print_station_assign_hub(uuid, uuid, uuid, text)',
    'print_event_settings_save(uuid, text, uuid, boolean, text, uuid, boolean, boolean, integer, text)',
    'print_job_create(uuid, uuid, text, uuid, text, text, integer, jsonb, integer, uuid, integer, text, text, uuid, text, text)',
    'print_job_retry(uuid, uuid, uuid, text)', 'print_job_cancel(uuid, uuid, text, text)',
    'print_station_overview(uuid, text, uuid, uuid)', 'print_event_report(uuid, text, uuid)',
    'print_hub_realtime_allowed(uuid, uuid)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated, print_hub', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY[
    'print_hub_request_pairing(text, text, text, text, integer)', 'print_hub_find_pairing(uuid, text)',
    'print_hub_approve_pairing(uuid, text, text, text)', 'print_hub_collect_credential(uuid, text, text)',
    'print_hub_authenticate(uuid, text)', 'print_hub_unpair(uuid, uuid, text)',
    'print_hub_revoke_credentials(uuid, uuid, text)', 'print_hub_rename(uuid, uuid, text, text)',
    'print_hub_heartbeat(uuid, uuid, text, text, text, text, jsonb)', 'print_hub_outstanding(uuid, uuid, integer)',
    'print_hub_claim_job(uuid, uuid, uuid)', 'print_hub_report_job_status(uuid, uuid, uuid, text, integer, text, text)',
    'print_station_save(uuid, uuid, text, uuid, text, text, boolean, jsonb, uuid, text, text)',
    'print_station_delete(uuid, uuid, text)', 'print_station_assign_hub(uuid, uuid, uuid, text)',
    'print_event_settings_save(uuid, text, uuid, boolean, text, uuid, boolean, boolean, integer, text)',
    'print_job_create(uuid, uuid, text, uuid, text, text, integer, jsonb, integer, uuid, integer, text, text, uuid, text, text)',
    'print_job_retry(uuid, uuid, uuid, text)', 'print_job_cancel(uuid, uuid, text, text)',
    'print_station_overview(uuid, text, uuid, uuid)', 'print_event_report(uuid, text, uuid)'
  ] LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
  END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION public.print_hub_realtime_allowed(uuid, uuid) TO print_hub;
-- Helpers referenced by policies / summaries.
GRANT EXECUTE ON FUNCTION public.print_job_status_rank(text), public.print_job_transition_allowed(text, text, boolean),
  public.print_job_summary(public.print_job) TO service_role;

-- Realtime delivery of wake-up signals (ids only).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime'
       AND schemaname = 'public' AND tablename = 'print_hub_job_signal') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.print_hub_job_signal;
  END IF;
END $$;

-- RBAC: new leaf under Events. Fail closed for every existing and future role
-- except Super Admin; access is granted explicitly in Role Access.
LOCK TABLE public.role IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE public.role_access_item IN SHARE ROW EXCLUSIVE MODE;
DO $$
DECLARE parent uuid;
BEGIN
  SELECT id INTO STRICT parent FROM public.role_access_item WHERE item_key = 'events' AND item_type = 'module' AND is_active;
  IF NOT EXISTS (SELECT 1 FROM public.role_access_item WHERE item_key = 'events.print-stations') THEN
    INSERT INTO public.role_access_item (item_type, item_key, label, parent_id, display_order, is_active)
    VALUES ('page', 'events.print-stations', 'Print Stations', parent, 111, true);
  END IF;
END $$;
UPDATE public.role SET excluded_features =
  CASE WHEN regexp_replace(lower(name), '[ _-]', '', 'g') = 'superadmin'
  THEN array_remove(coalesce(excluded_features, ARRAY[]::text[]), 'events.print-stations')
  ELSE array_append(coalesce(excluded_features, ARRAY[]::text[]), 'events.print-stations') END
WHERE regexp_replace(lower(name), '[ _-]', '', 'g') = 'superadmin'
  OR NOT ('events.print-stations' = ANY (coalesce(excluded_features, ARRAY[]::text[])));
CREATE OR REPLACE FUNCTION public.default_print_stations_permission() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF regexp_replace(lower(coalesce(NEW.name, '')), '[ _-]', '', 'g') <> 'superadmin'
    AND NOT ('events.print-stations' = ANY (coalesce(NEW.excluded_features, ARRAY[]::text[]))) THEN
    NEW.excluded_features := array_append(coalesce(NEW.excluded_features, ARRAY[]::text[]), 'events.print-stations');
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS default_print_stations_permission ON public.role;
CREATE TRIGGER default_print_stations_permission BEFORE INSERT ON public.role
FOR EACH ROW EXECUTE FUNCTION public.default_print_stations_permission();

NOTIFY pgrst, 'reload schema';
COMMIT;

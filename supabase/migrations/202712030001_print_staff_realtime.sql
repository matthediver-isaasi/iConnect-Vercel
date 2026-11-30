-- Live badge-print updates for staff screens (Print Stations page, check-in
-- screen, check-in dashboard).
--
-- print_job / print_station / event_badge_print_settings stay service-role
-- only. Instead, changes write an ids-only wake-up row to
-- print_staff_signal, which Supabase Realtime delivers to staff browsers.
-- The browser then reloads through the existing HTTPS APIs, so realtime never
-- carries attendee data and a missed message only delays a refresh (screens
-- keep a slow polling fallback).
--
-- Security model (mirrors the Print Hub design in 202712020001):
--  * The API mints a short-lived JWT with the dedicated `print_staff` role
--    only after checking the caller's tenant and events.event-checkin or
--    events.print-stations capability. The token names one tenant and one
--    event.
--  * `print_staff` can SELECT only print_staff_signal rows whose tenant and
--    event match the token claims. It is NOT granted to `authenticator`, so
--    the token cannot be used against the REST API.
--
-- Depends on 202712020001_print_stations.sql. Installation requires owner
-- approval.
BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'print_staff') THEN
    CREATE ROLE print_staff NOLOGIN NOINHERIT;
  END IF;
  -- Realtime evaluates row security as the subscriber's role. Hosted
  -- Supabase reserves supabase_realtime_admin, so only a superuser can grant
  -- it; when refused, staff screens keep their polling fallback.
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'supabase_realtime_admin') THEN
    BEGIN
      GRANT print_staff TO supabase_realtime_admin;
    EXCEPTION WHEN insufficient_privilege THEN
      RAISE NOTICE 'print_staff not granted to supabase_realtime_admin (reserved role); staff realtime wake-ups unavailable, polling fallback applies';
    END;
  END IF;
END $$;

-- Ids only: never names, payloads or error text.
CREATE TABLE IF NOT EXISTS public.print_staff_signal (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  event_type text NOT NULL CHECK (event_type IN ('simple', 'complex')),
  event_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('job', 'station', 'settings')),
  print_station_id uuid,
  print_job_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS print_staff_signal_created_idx ON public.print_staff_signal (created_at);

-- Signals are only wake-ups; old rows have no value once delivered.
CREATE OR REPLACE FUNCTION public.print_staff_signal_emit(
  p_tenant uuid, p_event_type text, p_event uuid, p_kind text, p_station uuid, p_job uuid
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF p_tenant IS NULL OR p_event IS NULL OR p_event_type IS NULL THEN RETURN; END IF;
  -- Cascaded deletes during tenant removal must never be blocked by a wake-up.
  IF NOT EXISTS (SELECT 1 FROM public.tenant WHERE id = p_tenant) THEN RETURN; END IF;
  INSERT INTO public.print_staff_signal (tenant_id, event_type, event_id, kind, print_station_id, print_job_id)
  VALUES (p_tenant, p_event_type, p_event, p_kind, p_station, p_job);
  IF random() < 0.02 THEN
    DELETE FROM public.print_staff_signal WHERE created_at < now() - interval '15 minutes';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.print_staff_signal_job() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM public.print_staff_signal_emit(NEW.tenant_id, NEW.event_type, NEW.event_id, 'job', NEW.print_station_id, NEW.id);
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.print_staff_signal_station() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    PERFORM public.print_staff_signal_emit(OLD.tenant_id, OLD.event_type, OLD.event_id, 'station', OLD.id, NULL);
  END IF;
  IF TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND (NEW.event_type, NEW.event_id) IS DISTINCT FROM (OLD.event_type, OLD.event_id)) THEN
    PERFORM public.print_staff_signal_emit(NEW.tenant_id, NEW.event_type, NEW.event_id, 'station', NEW.id, NULL);
  END IF;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.print_staff_signal_settings() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM public.print_staff_signal_emit(NEW.tenant_id, NEW.event_type, NEW.event_id, 'settings', NULL, NULL);
  RETURN NULL;
END $$;

-- Hub heartbeats arrive every few seconds; only changes a station card shows
-- (printer status/name, hub name, pairing, software, or coming back online
-- after a gap) wake the screens. Going offline is derived from heartbeat age
-- and is picked up by the polling fallback.
CREATE OR REPLACE FUNCTION public.print_staff_signal_hub() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE s record;
BEGIN
  IF (NEW.printer_status, NEW.printer_name, NEW.printer_type, NEW.name, NEW.tenant_id, NEW.software_version)
       IS NOT DISTINCT FROM (OLD.printer_status, OLD.printer_name, OLD.printer_type, OLD.name, OLD.tenant_id, OLD.software_version)
     AND NOT (NEW.last_heartbeat_at IS NOT NULL
       AND (OLD.last_heartbeat_at IS NULL OR NEW.last_heartbeat_at - OLD.last_heartbeat_at > interval '45 seconds')) THEN
    RETURN NULL;
  END IF;
  FOR s IN SELECT id, tenant_id, event_type, event_id FROM public.print_station
           WHERE print_hub_id = NEW.id AND tenant_id IN (OLD.tenant_id, NEW.tenant_id) LOOP
    PERFORM public.print_staff_signal_emit(s.tenant_id, s.event_type, s.event_id, 'station', s.id, NULL);
  END LOOP;
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS print_staff_signal_job ON public.print_job;
CREATE TRIGGER print_staff_signal_job AFTER INSERT OR UPDATE ON public.print_job
FOR EACH ROW EXECUTE FUNCTION public.print_staff_signal_job();
DROP TRIGGER IF EXISTS print_staff_signal_station ON public.print_station;
CREATE TRIGGER print_staff_signal_station AFTER INSERT OR UPDATE OR DELETE ON public.print_station
FOR EACH ROW EXECUTE FUNCTION public.print_staff_signal_station();
DROP TRIGGER IF EXISTS print_staff_signal_settings ON public.event_badge_print_settings;
CREATE TRIGGER print_staff_signal_settings AFTER INSERT OR UPDATE ON public.event_badge_print_settings
FOR EACH ROW EXECUTE FUNCTION public.print_staff_signal_settings();
DROP TRIGGER IF EXISTS print_staff_signal_hub ON public.print_hub;
CREATE TRIGGER print_staff_signal_hub AFTER UPDATE ON public.print_hub
FOR EACH ROW EXECUTE FUNCTION public.print_staff_signal_hub();

-- Row access for the realtime subscriber: the token's tenant and event only.
CREATE OR REPLACE FUNCTION public.print_staff_realtime_allowed(p_tenant uuid, p_event_type text, p_event uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_claims jsonb;
BEGIN
  BEGIN
    v_claims := coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb;
  EXCEPTION WHEN others THEN RETURN false;
  END;
  RETURN v_claims->>'role' = 'print_staff'
    AND v_claims->>'tenant_id' = p_tenant::text
    AND v_claims->>'event_type' = p_event_type
    AND v_claims->>'event_id' = p_event::text
    AND coalesce((v_claims->>'exp')::bigint, 0) > extract(epoch FROM now());
EXCEPTION WHEN others THEN RETURN false;
END $$;

ALTER TABLE public.print_staff_signal ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS print_staff_event_signals ON public.print_staff_signal;
CREATE POLICY print_staff_event_signals ON public.print_staff_signal FOR SELECT TO print_staff
USING (public.print_staff_realtime_allowed(tenant_id, event_type, event_id));

REVOKE ALL ON public.print_staff_signal FROM PUBLIC, anon, authenticated, print_hub, print_staff;
GRANT SELECT ON public.print_staff_signal TO service_role;
GRANT USAGE ON SCHEMA public TO print_staff;
GRANT SELECT ON public.print_staff_signal TO print_staff;

REVOKE ALL ON FUNCTION public.print_staff_signal_emit(uuid, text, uuid, text, uuid, uuid),
  public.print_staff_signal_job(), public.print_staff_signal_station(), public.print_staff_signal_settings(),
  public.print_staff_signal_hub(), public.print_staff_realtime_allowed(uuid, text, uuid)
  FROM PUBLIC, anon, authenticated, print_hub, print_staff;
GRANT EXECUTE ON FUNCTION public.print_staff_realtime_allowed(uuid, text, uuid) TO print_staff;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime'
       AND schemaname = 'public' AND tablename = 'print_staff_signal') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.print_staff_signal;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
COMMIT;

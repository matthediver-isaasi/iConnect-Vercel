-- Preview-only stations. No fake hub, print job, receipt or printed status.
-- Install only after explicit owner approval; do not replay on live data.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.print_station WHERE printer_config ? 'is_demo') THEN
    RAISE EXCEPTION 'Reserved is_demo station metadata already exists; review before installing';
  END IF;
END $$;

CREATE FUNCTION public.print_demo_station_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE old_demo boolean; new_demo boolean; demo boolean;
BEGIN
  IF TG_TABLE_NAME = 'print_station' THEN
    new_demo := coalesce(NEW.printer_config -> 'is_demo' = 'true'::jsonb, false);
    IF NEW.printer_config ? 'is_demo'
      AND jsonb_typeof(NEW.printer_config -> 'is_demo') <> 'boolean' THEN
      RAISE EXCEPTION 'is_demo must be a boolean' USING ERRCODE = '22023';
    END IF;
    IF TG_OP = 'UPDATE' THEN
      old_demo := coalesce(OLD.printer_config -> 'is_demo' = 'true'::jsonb, false);
      IF old_demo IS DISTINCT FROM new_demo THEN
        RAISE EXCEPTION 'Station mode cannot change; create a separate station' USING ERRCODE = 'PT409';
      END IF;
    END IF;
    IF new_demo AND NEW.print_hub_id IS NOT NULL THEN
      RAISE EXCEPTION 'Demo stations cannot have hardware assigned' USING ERRCODE = 'PT409';
    END IF;
  ELSE
    -- Also protects retries, manual badges, old servers and direct service writes.
    -- Immutable station mode means ordinary status updates need no extra lock.
    -- Avoid job->station vs station->job lock inversion during hub assignment.
    IF TG_OP = 'UPDATE' THEN
      IF NEW.print_station_id IS NOT DISTINCT FROM OLD.print_station_id
        AND NEW.tenant_id IS NOT DISTINCT FROM OLD.tenant_id THEN RETURN NEW; END IF;
    END IF;
    -- New destinations serialize against station updates/deletion.
    SELECT coalesce(s.printer_config -> 'is_demo' = 'true'::jsonb, false) INTO demo
    FROM public.print_station s
    WHERE s.id = NEW.print_station_id AND s.tenant_id = NEW.tenant_id FOR SHARE;
    IF demo THEN
      RAISE EXCEPTION 'Demo only — nothing will print. Use the badge preview.'
        USING ERRCODE = 'PT409';
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.print_demo_station_guard() FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER print_demo_station_safety
BEFORE INSERT OR UPDATE ON public.print_station
FOR EACH ROW EXECUTE FUNCTION public.print_demo_station_guard();
CREATE TRIGGER print_demo_job_safety
BEFORE INSERT OR UPDATE ON public.print_job
FOR EACH ROW EXECUTE FUNCTION public.print_demo_station_guard();

CREATE FUNCTION public.print_demo_stations_ready() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.print_require_service();
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.print_demo_stations_ready() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.print_demo_stations_ready() TO service_role;
NOTIFY pgrst, 'reload schema';

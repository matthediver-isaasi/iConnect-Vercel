BEGIN;

-- Tracks a delegate's intention to attend a specific session of a multi-track
-- complex event ("My Agenda" planning aid + organiser per-session counts).
-- Shared by mobile (/api/mobile/conference) and web (/api/complex-event-bookings/session-intentions).
CREATE TABLE IF NOT EXISTS public.complex_event_session_intention (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  complex_event_id uuid NOT NULL REFERENCES public.complex_event(id) ON DELETE CASCADE,
  session_id uuid NOT NULL REFERENCES public.complex_event_session(id) ON DELETE CASCADE,
  attendee_email text NOT NULL CHECK (
    attendee_email = lower(btrim(attendee_email))
    AND length(attendee_email) > 0
  ),
  member_id uuid NULL,
  source text NOT NULL DEFAULT 'mobile' CHECK (source IN ('mobile', 'web')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT complex_event_session_intention_unique
    UNIQUE (tenant_id, complex_event_id, session_id, attendee_email)
);

CREATE INDEX IF NOT EXISTS idx_cesi_tenant_event_session
  ON public.complex_event_session_intention(tenant_id, complex_event_id, session_id);

CREATE INDEX IF NOT EXISTS idx_cesi_tenant_event_email
  ON public.complex_event_session_intention(tenant_id, complex_event_id, attendee_email);

-- Enforce immutable identity and verify the session belongs to the same tenant
-- and complex event.
CREATE OR REPLACE FUNCTION public.guard_complex_event_session_intention_scope() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  session_exists boolean := false;
BEGIN
  NEW.attendee_email := lower(btrim(coalesce(NEW.attendee_email, '')));
  IF length(NEW.attendee_email) = 0 THEN
    RAISE EXCEPTION 'Attendee email is required' USING ERRCODE = '23514';
  END IF;

  IF TG_OP = 'UPDATE' AND (NEW.tenant_id, NEW.complex_event_id, NEW.session_id, NEW.attendee_email)
     IS DISTINCT FROM (OLD.tenant_id, OLD.complex_event_id, OLD.session_id, OLD.attendee_email) THEN
    RAISE EXCEPTION 'Session intention identity cannot be changed' USING ERRCODE = '23514';
  END IF;

  SELECT EXISTS (
    SELECT 1
      FROM public.complex_event_session s
     WHERE s.id = NEW.session_id
       AND s.complex_event_id = NEW.complex_event_id
       AND s.tenant_id = NEW.tenant_id
  ) INTO session_exists;

  IF NOT session_exists THEN
    RAISE EXCEPTION 'Session does not belong to this complex event and tenant' USING ERRCODE = '23503';
  END IF;

  NEW.source := coalesce(NEW.source, 'mobile');
  NEW.updated_at := now();
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.guard_complex_event_session_intention_scope() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS complex_event_session_intention_scope_guard ON public.complex_event_session_intention;
CREATE TRIGGER complex_event_session_intention_scope_guard
  BEFORE INSERT OR UPDATE ON public.complex_event_session_intention
  FOR EACH ROW EXECUTE FUNCTION public.guard_complex_event_session_intention_scope();

-- Lock down direct PostgREST access; API handlers read/write through service_role.
ALTER TABLE public.complex_event_session_intention ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.complex_event_session_intention FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.complex_event_session_intention TO service_role;

DROP POLICY IF EXISTS complex_event_session_intention_service_role ON public.complex_event_session_intention;
CREATE POLICY complex_event_session_intention_service_role
  ON public.complex_event_session_intention
  FOR ALL TO service_role
  USING (true) WITH CHECK (true);

NOTIFY pgrst, 'reload schema';

COMMIT;

BEGIN;

-- Ensure composite parent identity exists for tenant-scoped foreign key.
CREATE UNIQUE INDEX IF NOT EXISTS member_group_tenant_identity
  ON public.member_group(id, tenant_id);

-- Links a Member Group to one or more existing tenant events (standard or complex)
-- without altering event ownership (event.member_group_id / complex_event.member_group_id).
CREATE TABLE IF NOT EXISTS public.member_group_linked_event (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  group_id uuid NOT NULL,
  event_type text NOT NULL CHECK (event_type IN ('standard', 'complex')),
  event_id uuid NOT NULL,
  show_agenda boolean NOT NULL DEFAULT true,
  include_sponsors boolean NOT NULL DEFAULT true,
  display_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT member_group_linked_event_unique
    UNIQUE (group_id, event_type, event_id),
  CONSTRAINT member_group_linked_event_group_scope
    FOREIGN KEY (group_id, tenant_id)
    REFERENCES public.member_group(id, tenant_id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_member_group_linked_event_group
  ON public.member_group_linked_event(tenant_id, group_id, display_order, created_at);

CREATE INDEX IF NOT EXISTS idx_member_group_linked_event_target
  ON public.member_group_linked_event(tenant_id, event_type, event_id);

-- Enforce immutable tenant/group/event identity and verify the linked event
-- exists in the same tenant.
CREATE OR REPLACE FUNCTION public.guard_member_group_linked_event_scope() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  target_exists boolean := false;
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.tenant_id, NEW.group_id, NEW.event_type, NEW.event_id)
     IS DISTINCT FROM (OLD.tenant_id, OLD.group_id, OLD.event_type, OLD.event_id) THEN
    RAISE EXCEPTION 'Member group linked event identity cannot be changed' USING ERRCODE = '23514';
  END IF;

  IF NEW.event_type = 'standard' THEN
    SELECT EXISTS (
      SELECT 1 FROM public.event e
      WHERE e.id = NEW.event_id AND e.tenant_id = NEW.tenant_id
    ) INTO target_exists;
  ELSIF NEW.event_type = 'complex' THEN
    SELECT EXISTS (
      SELECT 1 FROM public.complex_event ce
      WHERE ce.id = NEW.event_id AND ce.tenant_id = NEW.tenant_id
    ) INTO target_exists;
  END IF;

  IF NOT target_exists THEN
    RAISE EXCEPTION 'Linked event does not exist in this tenant' USING ERRCODE = '23503';
  END IF;

  NEW.display_order := coalesce(NEW.display_order, 0);
  NEW.show_agenda := coalesce(NEW.show_agenda, true);
  NEW.include_sponsors := coalesce(NEW.include_sponsors, true);
  NEW.updated_at := now();
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.guard_member_group_linked_event_scope() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS member_group_linked_event_scope_guard ON public.member_group_linked_event;
CREATE TRIGGER member_group_linked_event_scope_guard
  BEFORE INSERT OR UPDATE ON public.member_group_linked_event
  FOR EACH ROW EXECUTE FUNCTION public.guard_member_group_linked_event_scope();

-- Clean up links automatically when a referenced standard or complex event is deleted.
CREATE OR REPLACE FUNCTION public.cleanup_member_group_linked_events_on_event_delete() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  DELETE FROM public.member_group_linked_event
   WHERE tenant_id = OLD.tenant_id
     AND event_type = CASE WHEN TG_TABLE_NAME = 'complex_event' THEN 'complex' ELSE 'standard' END
     AND event_id = OLD.id;
  RETURN OLD;
END $$;

REVOKE ALL ON FUNCTION public.cleanup_member_group_linked_events_on_event_delete() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS cleanup_member_group_linked_events_standard ON public.event;
CREATE TRIGGER cleanup_member_group_linked_events_standard
  AFTER DELETE ON public.event
  FOR EACH ROW EXECUTE FUNCTION public.cleanup_member_group_linked_events_on_event_delete();

DROP TRIGGER IF EXISTS cleanup_member_group_linked_events_complex ON public.complex_event;
CREATE TRIGGER cleanup_member_group_linked_events_complex
  AFTER DELETE ON public.complex_event
  FOR EACH ROW EXECUTE FUNCTION public.cleanup_member_group_linked_events_on_event_delete();

-- Lock down direct PostgREST access; API handlers read/write through service_role.
ALTER TABLE public.member_group_linked_event ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.member_group_linked_event FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.member_group_linked_event TO service_role;

DROP POLICY IF EXISTS member_group_linked_event_service_role ON public.member_group_linked_event;
CREATE POLICY member_group_linked_event_service_role
  ON public.member_group_linked_event
  FOR ALL TO service_role
  USING (true) WITH CHECK (true);

NOTIFY pgrst, 'reload schema';

COMMIT;

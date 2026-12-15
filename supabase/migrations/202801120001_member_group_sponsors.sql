BEGIN;

-- Ensure composite parent identities exist for tenant-scoped foreign keys.
CREATE UNIQUE INDEX IF NOT EXISTS member_group_tenant_identity
  ON public.member_group(id, tenant_id);

CREATE UNIQUE INDEX IF NOT EXISTS sponsor_tenant_identity
  ON public.event_sponsor(id, tenant_id);

-- Per-group sponsor categories (independent of event sponsor categories and other groups).
CREATE TABLE IF NOT EXISTS public.member_group_sponsor_category (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  group_id uuid NOT NULL,
  name varchar(255) NOT NULL,
  display_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT member_group_sponsor_category_group_scope
    FOREIGN KEY (group_id, tenant_id)
    REFERENCES public.member_group(id, tenant_id)
    ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS member_group_sponsor_category_scope_identity
  ON public.member_group_sponsor_category(id, tenant_id, group_id);

CREATE INDEX IF NOT EXISTS idx_member_group_sponsor_category_group
  ON public.member_group_sponsor_category(tenant_id, group_id, display_order);

-- Per-group sponsor assignments referencing the tenant's master event_sponsor table.
CREATE TABLE IF NOT EXISTS public.member_group_sponsor_assignment (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  group_id uuid NOT NULL,
  sponsor_id uuid NOT NULL,
  category_id uuid,
  sponsorship_detail text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT member_group_sponsor_assignment_unique
    UNIQUE (group_id, sponsor_id),
  CONSTRAINT member_group_sponsor_assignment_group_scope
    FOREIGN KEY (group_id, tenant_id)
    REFERENCES public.member_group(id, tenant_id)
    ON DELETE CASCADE,
  CONSTRAINT member_group_sponsor_assignment_sponsor_scope
    FOREIGN KEY (sponsor_id, tenant_id)
    REFERENCES public.event_sponsor(id, tenant_id)
    ON DELETE CASCADE,
  CONSTRAINT member_group_sponsor_assignment_category_scope
    FOREIGN KEY (category_id, tenant_id, group_id)
    REFERENCES public.member_group_sponsor_category(id, tenant_id, group_id)
);

CREATE INDEX IF NOT EXISTS idx_member_group_sponsor_assignment_group
  ON public.member_group_sponsor_assignment(tenant_id, group_id);

CREATE INDEX IF NOT EXISTS idx_member_group_sponsor_assignment_sponsor
  ON public.member_group_sponsor_assignment(tenant_id, sponsor_id);

-- Enforce immutable tenant/group/sponsor scope and non-blank category names.
CREATE OR REPLACE FUNCTION public.guard_member_group_sponsor_scope() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.tenant_id, NEW.group_id) IS DISTINCT FROM (OLD.tenant_id, OLD.group_id) THEN
    RAISE EXCEPTION 'Member group sponsor scope cannot be changed' USING ERRCODE = '23514';
  END IF;

  IF TG_TABLE_NAME = 'member_group_sponsor_category' THEN
    IF NEW.name IS NULL OR btrim(NEW.name) = '' THEN
      RAISE EXCEPTION 'Sponsor category name is required' USING ERRCODE = '23514';
    END IF;
    NEW.name := btrim(NEW.name);
    NEW.display_order := coalesce(NEW.display_order, 0);
  ELSIF TG_TABLE_NAME = 'member_group_sponsor_assignment' THEN
    IF TG_OP = 'UPDATE' AND NEW.sponsor_id IS DISTINCT FROM OLD.sponsor_id THEN
      RAISE EXCEPTION 'Assigned sponsor cannot be changed' USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.guard_member_group_sponsor_scope() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS member_group_sponsor_category_scope_guard ON public.member_group_sponsor_category;
CREATE TRIGGER member_group_sponsor_category_scope_guard
  BEFORE INSERT OR UPDATE ON public.member_group_sponsor_category
  FOR EACH ROW EXECUTE FUNCTION public.guard_member_group_sponsor_scope();

DROP TRIGGER IF EXISTS member_group_sponsor_assignment_scope_guard ON public.member_group_sponsor_assignment;
CREATE TRIGGER member_group_sponsor_assignment_scope_guard
  BEFORE INSERT OR UPDATE ON public.member_group_sponsor_assignment
  FOR EACH ROW EXECUTE FUNCTION public.guard_member_group_sponsor_scope();

-- Deleting a group sponsor category clears category_id on its assignments while
-- preserving the assignments themselves and their tenant/group composite key.
CREATE OR REPLACE FUNCTION public.clear_member_group_sponsor_category_assignments() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  UPDATE public.member_group_sponsor_assignment
    SET category_id = NULL
    WHERE tenant_id = OLD.tenant_id
      AND group_id = OLD.group_id
      AND category_id = OLD.id;
  RETURN OLD;
END $$;

REVOKE ALL ON FUNCTION public.clear_member_group_sponsor_category_assignments() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS member_group_sponsor_category_clear_assignments ON public.member_group_sponsor_category;
CREATE TRIGGER member_group_sponsor_category_clear_assignments
  BEFORE DELETE ON public.member_group_sponsor_category
  FOR EACH ROW EXECUTE FUNCTION public.clear_member_group_sponsor_category_assignments();

-- Lock down direct PostgREST access; API handlers read/write through service_role.
ALTER TABLE public.member_group_sponsor_category ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.member_group_sponsor_assignment ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.member_group_sponsor_category FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.member_group_sponsor_assignment FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.member_group_sponsor_category TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.member_group_sponsor_assignment TO service_role;

DROP POLICY IF EXISTS member_group_sponsor_category_service_role ON public.member_group_sponsor_category;
CREATE POLICY member_group_sponsor_category_service_role
  ON public.member_group_sponsor_category
  FOR ALL TO service_role
  USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS member_group_sponsor_assignment_service_role ON public.member_group_sponsor_assignment;
CREATE POLICY member_group_sponsor_assignment_service_role
  ON public.member_group_sponsor_assignment
  FOR ALL TO service_role
  USING (true) WITH CHECK (true);

NOTIFY pgrst, 'reload schema';

COMMIT;

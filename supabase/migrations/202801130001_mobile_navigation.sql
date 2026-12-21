-- Tenant-scoped Mobile App Navigation layout configuration and fail-closed RBAC permission.
-- Stores ONLY per-tenant drawer layout settings (enable/disable, order, label, section,
-- default landing destination, and audit metadata). All role/permission gating remains
-- strictly in existing Role Management (role_access_item, role.excluded_features,
-- member.member_excluded_features).
-- Non-replayable: rerunning a seed must not revoke subsequent explicit grants.
BEGIN;
SET LOCAL lock_timeout = '5s';
LOCK TABLE public.role IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE public.role_access_item IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE IF NOT EXISTS public.tenant_mobile_navigation (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenant(id) ON DELETE CASCADE,
  default_key text NULL,
  items jsonb NOT NULL DEFAULT '[]'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by_type text NULL,
  updated_by_id text NULL,
  updated_by_label text NULL,
  CONSTRAINT tenant_mobile_navigation_items_is_array CHECK (jsonb_typeof(items) = 'array'),
  CONSTRAINT tenant_mobile_navigation_default_key_check CHECK (
    default_key IS NULL OR default_key IN (
      'conference',
      'member_groups',
      'announcements',
      'about_me',
      'news',
      'blogs',
      'resources',
      'job_board',
      'directories',
      'inbox',
      'events',
      'learning',
      'checkin_desk'
    )
  ),
  CONSTRAINT tenant_mobile_navigation_updated_by_type_check CHECK (
    updated_by_type IS NULL OR updated_by_type IN ('tenant_user', 'member')
  )
);

ALTER TABLE public.tenant_mobile_navigation ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.tenant_mobile_navigation FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.tenant_mobile_navigation TO service_role;

DO $registration$
DECLARE parent uuid;
BEGIN
  IF EXISTS (SELECT 1 FROM public.role_access_item WHERE item_key = 'system.mobile-navigation') THEN
    RAISE EXCEPTION 'Mobile App Navigation permission already registered; verify installation, do not replay';
  END IF;
  SELECT id INTO STRICT parent FROM public.role_access_item
    WHERE item_key = 'system' AND item_type = 'module' AND is_active;
  INSERT INTO public.role_access_item(item_type, item_key, label, parent_id, display_order, is_active)
    VALUES ('page', 'system.mobile-navigation', 'Mobile App Navigation', parent, 115, true);
END $registration$;

UPDATE public.role
SET excluded_features = array_append(coalesce(excluded_features, ARRAY[]::text[]), 'system.mobile-navigation')
WHERE regexp_replace(lower(coalesce(name, '')), '[ _-]', '', 'g') <> 'superadmin'
  AND NOT ('system.mobile-navigation' = ANY(coalesce(excluded_features, ARRAY[]::text[])));

CREATE FUNCTION public.default_mobile_navigation_permission() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $default$
BEGIN
  IF regexp_replace(lower(coalesce(NEW.name, '')), '[ _-]', '', 'g') <> 'superadmin'
     AND NOT ('system.mobile-navigation' = ANY(coalesce(NEW.excluded_features, ARRAY[]::text[]))) THEN
    NEW.excluded_features := array_append(coalesce(NEW.excluded_features, ARRAY[]::text[]), 'system.mobile-navigation');
  END IF;
  RETURN NEW;
END $default$;
REVOKE ALL ON FUNCTION public.default_mobile_navigation_permission() FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER default_mobile_navigation_permission BEFORE INSERT ON public.role
FOR EACH ROW EXECUTE FUNCTION public.default_mobile_navigation_permission();

NOTIFY pgrst, 'reload schema';
COMMIT;

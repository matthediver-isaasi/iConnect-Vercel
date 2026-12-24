-- Package Stage 3: platform-wide master switch for package blocking.
--
-- Apply once. Installs the switch OFF, so installing it changes nothing.

BEGIN;

CREATE TABLE IF NOT EXISTS public.package_enforcement (
  id BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  updated_by_email TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO public.package_enforcement (id) VALUES (TRUE) ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.package_audit_log DROP CONSTRAINT IF EXISTS package_audit_log_action_check;
ALTER TABLE public.package_audit_log ADD CONSTRAINT package_audit_log_action_check
  CHECK (action IN ('package_saved', 'tenant_saved', 'migration_full_access', 'enforcement_changed'));

CREATE OR REPLACE FUNCTION public.platform_set_package_enforcement(
  p_enabled BOOLEAN, p_actor_id UUID, p_actor_email TEXT
) RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_before BOOLEAN;
BEGIN
  SELECT enabled INTO v_before FROM public.package_enforcement WHERE id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Switch not found' USING ERRCODE = 'PT404'; END IF;
  IF v_before IS NOT DISTINCT FROM p_enabled THEN RETURN p_enabled; END IF;
  UPDATE public.package_enforcement SET enabled = p_enabled, updated_by_email = p_actor_email, updated_at = now() WHERE id;
  INSERT INTO public.package_audit_log (action, actor_id, actor_email, before_state, after_state)
  VALUES ('enforcement_changed', p_actor_id, p_actor_email,
    jsonb_build_object('enabled', v_before), jsonb_build_object('enabled', p_enabled));
  RETURN p_enabled;
END $$;

ALTER TABLE public.package_enforcement ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.package_enforcement FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.package_enforcement TO service_role;
REVOKE ALL ON FUNCTION public.platform_set_package_enforcement(BOOLEAN, UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_set_package_enforcement(BOOLEAN, UUID, TEXT) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

-- Guided workspace after onboarding.
--
-- Additive only: two new service-only tables. No existing row or table changes,
-- and safe to re-run. Which tenants receive the guide is recorded by the
-- application in tenant.onboarding_data when a setup wizard is finished.

CREATE TABLE IF NOT EXISTS public.tenant_getting_started_task (
  tenant_id    uuid        NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  task_key     text        NOT NULL,
  completed_at timestamptz,
  skipped_at   timestamptz,
  PRIMARY KEY (tenant_id, task_key)
);

CREATE TABLE IF NOT EXISTS public.tenant_getting_started_admin (
  tenant_id    uuid        NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  admin_key    text        NOT NULL,
  minimised    boolean     NOT NULL DEFAULT false,
  dismissed_at timestamptz,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, admin_key)
);

ALTER TABLE public.tenant_getting_started_task ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_getting_started_admin ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tenant_getting_started_task, public.tenant_getting_started_admin FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.tenant_getting_started_task, public.tenant_getting_started_admin TO service_role;

NOTIFY pgrst, 'reload schema';

-- Resumable job that copies Industry Content Library items into a new workspace.
-- One row per workspace. New table only; no existing data changes.
--
-- Server-only: RLS is on with no policies and only service_role has grants.
-- Needs public.sample_register (the sample register migration) to be installed
-- for the library to be used. Idempotent - safe to re-run.

CREATE TABLE IF NOT EXISTS public.sample_provision_job (
  tenant_id      uuid        PRIMARY KEY REFERENCES public.tenant(id) ON DELETE CASCADE,
  status         text        NOT NULL DEFAULT 'pending'
                             CHECK (status IN ('pending', 'running', 'complete', 'failed', 'cancelled')),
  industry_code  text        NOT NULL,
  industry_name  text        NOT NULL,
  plan_code      text,
  test_run       boolean     NOT NULL DEFAULT false,
  -- The copies still to make, decided once. Emptied when the job finishes.
  operations     jsonb       NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(operations) = 'array'),
  position       integer     NOT NULL DEFAULT 0,
  total          integer     NOT NULL DEFAULT 0,
  skipped        jsonb       NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(skipped) = 'array'),
  summary        jsonb       NOT NULL DEFAULT '{}'::jsonb,
  error          text,
  attempts       integer     NOT NULL DEFAULT 0,
  lease_token    uuid,
  lease_until    timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sample_provision_job_open
  ON public.sample_provision_job (updated_at) WHERE status IN ('pending', 'running', 'failed');

ALTER TABLE public.sample_provision_job ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sample_provision_job FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.sample_provision_job FROM service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.sample_provision_job TO service_role;

NOTIFY pgrst, 'reload schema';

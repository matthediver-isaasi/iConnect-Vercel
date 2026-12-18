-- Self-service member profile activity log (starting with handle changes).
-- Private RLS table accessed only through server-side service_role APIs.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE TABLE IF NOT EXISTS public.member_profile_activity (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  member_id uuid NOT NULL REFERENCES public.member(id) ON DELETE CASCADE,
  action text NOT NULL CHECK (action IN ('handle_changed')),
  previous_value text,
  new_value text NOT NULL,
  actor_email text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_member_profile_activity_tenant_member_created
  ON public.member_profile_activity (tenant_id, member_id, created_at DESC);

ALTER TABLE public.member_profile_activity ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.member_profile_activity FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.member_profile_activity TO service_role;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'member_profile_activity'
      AND policyname = 'member_profile_activity_service_all'
  ) THEN
    CREATE POLICY member_profile_activity_service_all
      ON public.member_profile_activity
      FOR ALL
      TO service_role
      USING (true)
      WITH CHECK (true);
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- Unified mobile push notification preferences, device registry, discovery cursors, and delivery ledger.
-- Install only with explicit owner approval. No sends occur during this migration.
BEGIN;

-- Per-installation push device registry (independent of Conference access).
CREATE TABLE IF NOT EXISTS public.mobile_push_device (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id text NOT NULL,
  app_environment text NOT NULL CHECK (app_environment IN ('development', 'production')),
  installation_id uuid NOT NULL,
  revision bigint NOT NULL CHECK (revision >= 1),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  user_id text NOT NULL,
  member_id uuid REFERENCES public.member(id) ON DELETE SET NULL,
  session_hash text NOT NULL,
  token text,
  platform text CHECK (platform IN ('ios', 'android')),
  active boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (application_id, app_environment, installation_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS mobile_push_device_active_token
  ON public.mobile_push_device (application_id, app_environment, token)
  WHERE active;

CREATE INDEX IF NOT EXISTS mobile_push_device_tenant_active
  ON public.mobile_push_device (tenant_id, app_environment, application_id)
  WHERE active;

CREATE INDEX IF NOT EXISTS mobile_push_device_user
  ON public.mobile_push_device (tenant_id, user_id);

-- Per-user, per-tenant push notification preferences (master switch + per-topic switches).
-- Defaults to all enabled once a member opts in to push notifications on a device.
CREATE TABLE IF NOT EXISTS public.mobile_push_preference (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  user_id text NOT NULL,
  member_id uuid REFERENCES public.member(id) ON DELETE SET NULL,
  all_enabled boolean NOT NULL DEFAULT true,
  event_announcements boolean NOT NULL DEFAULT true,
  inbox boolean NOT NULL DEFAULT true,
  news boolean NOT NULL DEFAULT true,
  blogs boolean NOT NULL DEFAULT true,
  jobs boolean NOT NULL DEFAULT true,
  resources boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id, user_id)
);

CREATE INDEX IF NOT EXISTS mobile_push_preference_member
  ON public.mobile_push_preference (tenant_id, member_id)
  WHERE member_id IS NOT NULL;

-- Per-tenant, per-source discovery watermark. Initialised to clock_timestamp() on first check
-- so historical items are never pushed retroactively.
CREATE TABLE IF NOT EXISTS public.mobile_push_cursor (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  source_key text NOT NULL CHECK (source_key IN (
    'inbox_campaign',
    'inbox_transactional',
    'inbox_project',
    'news',
    'blogs',
    'jobs',
    'resources'
  )),
  last_checked_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id, source_key)
);

-- Deduplication and delivery audit ledger per (tenant, topic, source item, device).
CREATE TABLE IF NOT EXISTS public.mobile_push_delivery (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  topic text NOT NULL CHECK (topic IN ('inbox', 'news', 'blogs', 'jobs', 'resources')),
  source_id text NOT NULL,
  device_id uuid NOT NULL REFERENCES public.mobile_push_device(id) ON DELETE CASCADE,
  user_id text NOT NULL,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'failed', 'skipped')),
  attempts integer NOT NULL DEFAULT 0,
  apns_id text,
  error_code text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  sent_at timestamptz,
  UNIQUE (tenant_id, topic, source_id, device_id)
);

CREATE INDEX IF NOT EXISTS mobile_push_delivery_created
  ON public.mobile_push_delivery (tenant_id, created_at DESC);

-- Private RLS tables: service_role only.
ALTER TABLE public.mobile_push_device ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mobile_push_preference ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mobile_push_cursor ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mobile_push_delivery ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.mobile_push_device,
  public.mobile_push_preference,
  public.mobile_push_cursor,
  public.mobile_push_delivery
  FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.mobile_push_device,
  public.mobile_push_preference,
  public.mobile_push_cursor,
  public.mobile_push_delivery
  TO service_role;

-- Validate that a registered device's bearer session is still active in public.session.
CREATE OR REPLACE FUNCTION public.mobile_push_active_devices(
  p_environment text,
  p_application text
)
RETURNS TABLE (
  id uuid,
  tenant_id uuid,
  user_id text,
  member_id uuid,
  installation_id uuid,
  revision bigint,
  token text,
  platform text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT
    d.id,
    d.tenant_id,
    d.user_id,
    d.member_id,
    d.installation_id,
    d.revision,
    d.token,
    d.platform
  FROM public.mobile_push_device d
  WHERE d.active = true
    AND d.app_environment = p_environment
    AND d.application_id = p_application
    AND d.token IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.session s
      WHERE encode(sha256(convert_to(s.sid, 'UTF8')), 'hex') = d.session_hash
        AND s.expire > clock_timestamp()
        AND s.sess::jsonb->>'authMethod' = 'bearer'
        AND s.sess::jsonb->>'tenantId' = d.tenant_id::text
        AND coalesce(s.sess::jsonb->>'tenantUserId', s.sess::jsonb->>'memberId') = d.user_id
    );
$$;

REVOKE ALL ON FUNCTION public.mobile_push_active_devices(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mobile_push_active_devices(text, text) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

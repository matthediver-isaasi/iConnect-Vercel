-- Package Stage 2: packages in platform admin.
--
-- Apply once. Restricts no feature. Keeps the existing plan codes so no tenant
-- or subscription is orphaned:
--   unlimited = full access, not offered to new customers
--   starter   = Core, growth = Growth, enterprise = Pro, free = unchanged
--
-- It also removes anonymous/authenticated database access from the plan and
-- subscription tables; the application reaches them with the service key only.

BEGIN;

ALTER TABLE public.plan
  ADD COLUMN IF NOT EXISTS features TEXT[],
  ADD COLUMN IF NOT EXISTS is_full_access BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS is_offered BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS revision INTEGER NOT NULL DEFAULT 1;

CREATE TABLE IF NOT EXISTS public.tenant_package_override (
  tenant_id UUID PRIMARY KEY REFERENCES public.tenant(id) ON DELETE CASCADE,
  added_features TEXT[] NOT NULL DEFAULT '{}',
  removed_features TEXT[] NOT NULL DEFAULT '{}',
  quota_overrides JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(quota_overrides) = 'object'),
  revision INTEGER NOT NULL DEFAULT 1,
  updated_by_email TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- No tenant foreign key: history must survive tenant deletion.
CREATE TABLE IF NOT EXISTS public.package_audit_log (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  action TEXT NOT NULL CHECK (action IN ('package_saved', 'tenant_saved', 'migration_full_access')),
  plan_code TEXT,
  tenant_id UUID,
  actor_id UUID,
  actor_email TEXT NOT NULL,
  before_state JSONB,
  after_state JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS package_audit_log_recent ON public.package_audit_log (created_at DESC);

INSERT INTO public.plan (code, name, is_self_serve, quotas, display_order, display_price)
VALUES ('unlimited', 'Unlimited', FALSE,
  '{"members":null,"events_per_month":null,"storage_mb":null,"emails_per_month":null,"custom_domain":true}'::jsonb,
  5, 'Custom')
ON CONFLICT (code) DO NOTHING;

UPDATE public.plan SET is_full_access = TRUE, is_offered = FALSE, is_self_serve = FALSE, features = '{}'
 WHERE code = 'unlimited';

UPDATE public.plan SET name = 'Core' WHERE code = 'starter' AND name = 'Starter';
UPDATE public.plan SET name = 'Pro' WHERE code = 'enterprise' AND name = 'Enterprise';

-- Starting allocation from the feature catalogue. Only fills unseeded rows, so
-- later edits are never overwritten.
UPDATE public.plan SET features = ARRAY['membership','directories','website-builder','news-resources-blogs','forms','surveys','project-boards','standard-events','integrations']
 WHERE code IN ('free', 'starter') AND features IS NULL;
UPDATE public.plan SET features = ARRAY['membership','directories','website-builder','news-resources-blogs','forms','surveys','project-boards','standard-events','integrations','email-campaigns','member-groups','job-boards','fundraising','speakers-sponsors','membership-badges','meeting-booking']
 WHERE code = 'growth' AND features IS NULL;
UPDATE public.plan SET features = ARRAY['membership','directories','website-builder','news-resources-blogs','forms','surveys','project-boards','standard-events','integrations','email-campaigns','member-groups','job-boards','fundraising','speakers-sponsors','membership-badges','meeting-booking','enhanced-events','check-in-badge-printing','conference-app','due-diligence','learning-cpd','awards-judging','sales','advanced-crm','publications','ai-tools']
 WHERE code = 'enterprise' AND features IS NULL;
UPDATE public.plan SET features = '{}' WHERE features IS NULL;
ALTER TABLE public.plan ALTER COLUMN features SET DEFAULT '{}';
ALTER TABLE public.plan ALTER COLUMN features SET NOT NULL;

-- Existing customers keep full access. A tenant with a live paid subscription is
-- left alone. Runs only the first time (guarded by the history it writes).
WITH moving AS (
  SELECT t.id, t.plan_code FROM public.tenant t
   WHERE t.plan_code IS DISTINCT FROM 'unlimited'
     AND NOT EXISTS (SELECT 1 FROM public.package_audit_log l WHERE l.action = 'migration_full_access')
     AND NOT EXISTS (
       SELECT 1 FROM public.tenant_subscription s
        WHERE s.tenant_id = t.id AND s.stripe_subscription_id IS NOT NULL
          AND s.status IN ('active', 'trialing', 'past_due'))
   FOR UPDATE OF t
), moved AS (
  UPDATE public.tenant t SET plan_code = 'unlimited' FROM moving m WHERE t.id = m.id
  RETURNING t.id, m.plan_code AS old_code
)
INSERT INTO public.package_audit_log (action, plan_code, tenant_id, actor_email, before_state, after_state)
SELECT 'migration_full_access', 'unlimited', id, 'migration 202801160001',
       jsonb_build_object('plan_code', old_code), jsonb_build_object('plan_code', 'unlimited')
  FROM moved;

CREATE OR REPLACE FUNCTION public.platform_save_package(
  p_code TEXT, p_expected_revision INTEGER, p_name TEXT, p_description TEXT,
  p_features TEXT[], p_quotas JSONB, p_expected_tenants UUID[], p_actor_id UUID, p_actor_email TEXT
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_before public.plan%ROWTYPE;
  v_after public.plan%ROWTYPE;
BEGIN
  SELECT * INTO v_before FROM public.plan WHERE code = p_code FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Package not found' USING ERRCODE = 'PT404'; END IF;
  IF v_before.revision <> p_expected_revision THEN
    RAISE EXCEPTION 'This package was changed by someone else' USING ERRCODE = 'PT409';
  END IF;
  IF ARRAY(SELECT id FROM public.tenant WHERE plan_code = p_code ORDER BY id)
     <> ARRAY(SELECT DISTINCT x FROM unnest(p_expected_tenants) AS x ORDER BY x) THEN
    RAISE EXCEPTION 'The tenants on this package have changed' USING ERRCODE = 'PT409';
  END IF;

  UPDATE public.plan SET
    name = p_name,
    description = p_description,
    -- The full-access arrangement can be renamed but never narrowed.
    features = CASE WHEN is_full_access THEN features ELSE p_features END,
    quotas = CASE WHEN is_full_access THEN quotas ELSE quotas || p_quotas END,
    revision = revision + 1,
    updated_at = now()
  WHERE code = p_code RETURNING * INTO v_after;

  INSERT INTO public.package_audit_log (action, plan_code, actor_id, actor_email, before_state, after_state)
  VALUES ('package_saved', p_code, p_actor_id, p_actor_email,
    jsonb_build_object('name', v_before.name, 'description', v_before.description, 'features', v_before.features, 'quotas', v_before.quotas),
    jsonb_build_object('name', v_after.name, 'description', v_after.description, 'features', v_after.features, 'quotas', v_after.quotas, 'affected_tenants', to_jsonb(p_expected_tenants)));
  RETURN to_jsonb(v_after);
END $$;

CREATE OR REPLACE FUNCTION public.platform_save_tenant_package(
  p_tenant UUID, p_expected_revision INTEGER, p_expected_plan TEXT, p_plan TEXT,
  p_added TEXT[], p_removed TEXT[], p_quota_overrides JSONB, p_actor_id UUID, p_actor_email TEXT
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_plan_code TEXT;
  v_before public.tenant_package_override%ROWTYPE;
  v_after public.tenant_package_override%ROWTYPE;
BEGIN
  SELECT plan_code INTO v_plan_code FROM public.tenant WHERE id = p_tenant FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Tenant not found' USING ERRCODE = 'PT404'; END IF;
  PERFORM 1 FROM public.plan WHERE code = p_plan FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Package not found' USING ERRCODE = 'PT404'; END IF;
  SELECT * INTO v_before FROM public.tenant_package_override WHERE tenant_id = p_tenant;
  IF COALESCE(v_before.revision, 0) <> p_expected_revision OR v_plan_code IS DISTINCT FROM p_expected_plan THEN
    RAISE EXCEPTION 'This tenant was changed by someone else' USING ERRCODE = 'PT409';
  END IF;

  UPDATE public.tenant SET plan_code = p_plan WHERE id = p_tenant AND plan_code IS DISTINCT FROM p_plan;
  INSERT INTO public.tenant_package_override AS o
    (tenant_id, added_features, removed_features, quota_overrides, revision, updated_by_email)
  VALUES (p_tenant, p_added, p_removed, p_quota_overrides, 1, p_actor_email)
  ON CONFLICT (tenant_id) DO UPDATE SET
    added_features = EXCLUDED.added_features, removed_features = EXCLUDED.removed_features,
    quota_overrides = EXCLUDED.quota_overrides, revision = o.revision + 1,
    updated_by_email = EXCLUDED.updated_by_email, updated_at = now()
  RETURNING * INTO v_after;

  INSERT INTO public.package_audit_log (action, plan_code, tenant_id, actor_id, actor_email, before_state, after_state)
  VALUES ('tenant_saved', p_plan, p_tenant, p_actor_id, p_actor_email,
    jsonb_build_object('plan_code', v_plan_code, 'added', COALESCE(v_before.added_features, '{}'),
      'removed', COALESCE(v_before.removed_features, '{}'), 'limits', COALESCE(v_before.quota_overrides, '{}'::jsonb)),
    jsonb_build_object('plan_code', p_plan, 'added', p_added, 'removed', p_removed, 'limits', p_quota_overrides));
  RETURN to_jsonb(v_after);
END $$;

ALTER TABLE public.plan ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_subscription ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_package_override ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.package_audit_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.plan, public.tenant_subscription, public.tenant_package_override, public.package_audit_log
  FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.plan, public.tenant_subscription, public.tenant_package_override TO service_role;
REVOKE ALL ON public.package_audit_log FROM service_role;
GRANT SELECT ON public.package_audit_log TO service_role;

REVOKE ALL ON FUNCTION public.platform_save_package(TEXT, INTEGER, TEXT, TEXT, TEXT[], JSONB, UUID[], UUID, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.platform_save_tenant_package(UUID, INTEGER, TEXT, TEXT, TEXT[], TEXT[], JSONB, UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_save_package(TEXT, INTEGER, TEXT, TEXT, TEXT[], JSONB, UUID[], UUID, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.platform_save_tenant_package(UUID, INTEGER, TEXT, TEXT, TEXT[], TEXT[], JSONB, UUID, TEXT) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

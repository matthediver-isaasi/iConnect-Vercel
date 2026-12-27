-- Launch Partnership: a paid, managed implementation offered alongside the
-- subscription plans. Information only: nothing is invoiced or charged, and no
-- plan, price, subscription or tenant is changed.
--
-- Apply once. Everything starts switched off or in draft.

BEGIN;

CREATE TABLE IF NOT EXISTS public.launch_partnership (
  id BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  name TEXT NOT NULL DEFAULT '',
  short_description TEXT NOT NULL DEFAULT '',
  full_description TEXT NOT NULL DEFAULT '',
  included_services JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(included_services) = 'array'),
  workshop_name TEXT NOT NULL DEFAULT '',
  workshop_description TEXT NOT NULL DEFAULT '',
  workshop_delivery_options TEXT[] NOT NULL DEFAULT '{}'
    CHECK (workshop_delivery_options <@ ARRAY['premises', 'online', 'agreed_location']),
  revision INTEGER NOT NULL DEFAULT 1,
  updated_by_email TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- One row per subscription plan. Blank values are allowed while in draft.
CREATE TABLE IF NOT EXISTS public.launch_partnership_package (
  plan_code TEXT PRIMARY KEY CHECK (plan_code IN ('starter', 'growth', 'enterprise')),
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  published BOOLEAN NOT NULL DEFAULT FALSE,
  name TEXT NOT NULL DEFAULT '',
  -- One-off, before VAT, in pence or cents. Unrelated to the subscription price.
  fee_minor BIGINT CHECK (fee_minor > 0),
  currency TEXT NOT NULL DEFAULT 'gbp' CHECK (currency IN ('gbp', 'eur', 'usd')),
  price_presentation TEXT NOT NULL DEFAULT 'from' CHECK (price_presentation IN ('fixed', 'from')),
  duration_days INTEGER CHECK (duration_days > 0),
  duration_type TEXT NOT NULL DEFAULT 'calendar' CHECK (duration_type IN ('calendar', 'working')),
  -- 1 = half a day.
  workshop_half_days INTEGER CHECK (workshop_half_days > 0),
  annual_billing_eligible BOOLEAN NOT NULL DEFAULT TRUE,
  -- Ordered [{name, percentage, milestone}]; amounts are calculated, never stored.
  stages JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(stages) = 'array'),
  revision INTEGER NOT NULL DEFAULT 1,
  updated_by_email TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.launch_partnership (id, name, included_services, workshop_name, workshop_delivery_options)
VALUES (TRUE, 'iConnect Launch Partnership',
  '["Full project management","Business requirements and discovery","Data cleansing and migration","Technical setup and platform configuration","Optional bespoke development, subject to agreed scope","User training and go-live support"]'::jsonb,
  'Discovery workshop', ARRAY['premises', 'online', 'agreed_location'])
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.launch_partnership_package (plan_code, name, fee_minor, duration_days) VALUES
  ('starter', 'Core Launch Partnership', 1800000, 30),
  ('growth', 'Growth Launch Partnership', 2600000, 60),
  ('enterprise', 'Pro Launch Partnership', 4800000, 90)
ON CONFLICT (plan_code) DO NOTHING;

ALTER TABLE public.launch_partnership ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.launch_partnership_package ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.launch_partnership, public.launch_partnership_package FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, UPDATE ON public.launch_partnership, public.launch_partnership_package TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

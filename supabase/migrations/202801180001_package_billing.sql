-- Package Stage 6: billing and trials.
--
-- Apply once. Charges and restricts nobody: billing starts switched OFF, and no
-- existing organisation gets a billing record.

BEGIN;

CREATE TABLE IF NOT EXISTS public.billing_settings (
  id BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  currency TEXT NOT NULL DEFAULT 'gbp' CHECK (currency IN ('gbp', 'eur', 'usd')),
  annual_discount_percent INTEGER NOT NULL DEFAULT 10 CHECK (annual_discount_percent BETWEEN 0 AND 90),
  trial_days INTEGER NOT NULL DEFAULT 30 CHECK (trial_days BETWEEN 1 AND 365),
  trial_plan_code TEXT NOT NULL DEFAULT 'enterprise' CHECK (trial_plan_code IN ('starter', 'growth', 'enterprise')),
  grace_days INTEGER NOT NULL DEFAULT 14 CHECK (grace_days BETWEEN 0 AND 90),
  automatic_tax BOOLEAN NOT NULL DEFAULT TRUE,
  updated_by_email TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO public.billing_settings (id) VALUES (TRUE) ON CONFLICT (id) DO NOTHING;

-- Monthly price before tax, in pence or cents. Annual is derived from the discount.
ALTER TABLE public.plan
  ADD COLUMN IF NOT EXISTS monthly_price_minor INTEGER CHECK (monthly_price_minor > 0);
UPDATE public.plan SET monthly_price_minor = 20000 WHERE code = 'starter' AND monthly_price_minor IS NULL;
UPDATE public.plan SET monthly_price_minor = 55000 WHERE code = 'growth' AND monthly_price_minor IS NULL;
UPDATE public.plan SET monthly_price_minor = 120000 WHERE code = 'enterprise' AND monthly_price_minor IS NULL;

-- A row here means the organisation is billed: its level is enforced, and it is
-- paused when it has neither a running trial nor a paid-up subscription.
CREATE TABLE IF NOT EXISTS public.tenant_billing (
  tenant_id UUID PRIMARY KEY REFERENCES public.tenant(id) ON DELETE CASCADE,
  trial_ends_at TIMESTAMPTZ,
  past_due_since TIMESTAMPTZ,
  reminders_sent TEXT[] NOT NULL DEFAULT '{}',
  updated_by_email TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.billing_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_billing ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.billing_settings, public.tenant_billing FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON public.billing_settings TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.tenant_billing TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

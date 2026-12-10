BEGIN;
SET LOCAL lock_timeout = '5s';

-- LMS Access, Enrolment and Payments Schema Extension
-- Extends lms_course and lms_enrolment for independent visibility/eligibility,
-- member & non-member pricing, access duration, prerequisite matching & overrides,
-- and adds a durable lms_enrolment_payment_order ledger for idempotent Stripe
-- checkout and Xero/QuickBooks invoice reconciliation.

-- 1. Extend lms_course enrolment_mode check & add structured access/pricing columns
ALTER TABLE public.lms_course
  DROP CONSTRAINT IF EXISTS lms_course_enrolment_mode_check;

ALTER TABLE public.lms_course
  ADD CONSTRAINT lms_course_enrolment_mode_check
  CHECK (enrolment_mode IN ('open', 'free', 'approval', 'invite_only', 'admin_only', 'paid'));

ALTER TABLE public.lms_course
  ADD COLUMN IF NOT EXISTS member_price_amount numeric(12, 2)
    CHECK (member_price_amount IS NULL OR member_price_amount >= 0),
  ADD COLUMN IF NOT EXISTS non_member_price_amount numeric(12, 2)
    CHECK (non_member_price_amount IS NULL OR non_member_price_amount >= 0),
  ADD COLUMN IF NOT EXISTS prerequisite_mode text NOT NULL DEFAULT 'all'
    CHECK (prerequisite_mode IN ('all', 'any')),
  ADD COLUMN IF NOT EXISTS access_duration_type text NOT NULL DEFAULT 'permanent'
    CHECK (access_duration_type IN ('permanent', 'days_from_enrolment', 'fixed_date')),
  ADD COLUMN IF NOT EXISTS access_duration_days integer
    CHECK (access_duration_days IS NULL OR access_duration_days > 0),
  ADD COLUMN IF NOT EXISTS access_expires_at timestamptz;

-- 2. Extend lms_enrolment for prerequisite override audit & accounting invoice links
ALTER TABLE public.lms_enrolment
  ADD COLUMN IF NOT EXISTS prerequisite_override boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS prerequisite_override_reason text,
  ADD COLUMN IF NOT EXISTS prerequisite_override_by_id text,
  ADD COLUMN IF NOT EXISTS prerequisite_override_by_name text,
  ADD COLUMN IF NOT EXISTS prerequisite_override_at timestamptz,
  ADD COLUMN IF NOT EXISTS accounting_provider text,
  ADD COLUMN IF NOT EXISTS accounting_invoice_id text,
  ADD COLUMN IF NOT EXISTS accounting_invoice_number text,
  ADD COLUMN IF NOT EXISTS xero_invoice_id text,
  ADD COLUMN IF NOT EXISTS xero_invoice_number text;

-- 3. Durable Payment Order Ledger for Paid Course Enrolments
CREATE TABLE IF NOT EXISTS public.lms_enrolment_payment_order (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  course_id uuid NOT NULL,
  member_id uuid NOT NULL,
  enrolment_id uuid,
  state text NOT NULL DEFAULT 'pending'
    CHECK (state IN ('pending', 'processing', 'succeeded', 'confirmed', 'cancelled', 'failed', 'uncertain')),
  pricing_tier text NOT NULL DEFAULT 'member'
    CHECK (pricing_tier IN ('member', 'non_member')),
  amount_minor integer NOT NULL CHECK (amount_minor > 0),
  currency text NOT NULL DEFAULT 'GBP'
    CHECK (length(btrim(currency)) BETWEEN 3 AND 10),
  stripe_mode text NOT NULL DEFAULT 'live'
    CHECK (stripe_mode IN ('live', 'test')),
  stripe_account_fingerprint text,
  payment_intent_id text,
  payment_request jsonb,
  payment_requested_at timestamptz,
  verified_payment jsonb,
  uncertain_reason text,
  accounting_status text NOT NULL DEFAULT 'not_started'
    CHECK (accounting_status IN ('not_started', 'pending', 'issued', 'paid', 'skipped', 'failed')),
  accounting_provider text,
  accounting_invoice_id text,
  accounting_invoice_number text,
  accounting_error text,
  snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, course_id)
    REFERENCES public.lms_course (tenant_id, id)
    ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, enrolment_id)
    REFERENCES public.lms_enrolment (tenant_id, id)
    ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_lms_enrolment_payment_order_lookup
  ON public.lms_enrolment_payment_order (tenant_id, course_id, member_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_lms_enrolment_payment_order_pi
  ON public.lms_enrolment_payment_order (tenant_id, payment_intent_id)
  WHERE payment_intent_id IS NOT NULL;

-- Enable Row Level Security & strict service_role-only grants
ALTER TABLE public.lms_enrolment_payment_order ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.lms_enrolment_payment_order FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.lms_enrolment_payment_order TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

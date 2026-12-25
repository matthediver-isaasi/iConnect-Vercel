-- Free trial limits on email and storage.
--
-- Apply once, after 202801180001. Only organisations with a tenant_billing row
-- that have not yet paid are limited.

BEGIN;

ALTER TABLE public.billing_settings
  ADD COLUMN IF NOT EXISTS trial_email_limit INTEGER NOT NULL DEFAULT 500 CHECK (trial_email_limit >= 0),
  ADD COLUMN IF NOT EXISTS trial_storage_mb INTEGER NOT NULL DEFAULT 500 CHECK (trial_storage_mb >= 0);

-- paid_at is set the first time money is taken, and lifts the trial limits.
ALTER TABLE public.tenant_billing
  ADD COLUMN IF NOT EXISTS paid_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS trial_emails_sent INTEGER NOT NULL DEFAULT 0 CHECK (trial_emails_sent >= 0);

-- Anyone already paying is never limited.
UPDATE public.tenant_billing b SET paid_at = now()
  FROM public.tenant_subscription s
 WHERE s.tenant_id = b.tenant_id AND b.paid_at IS NULL
   AND s.stripe_subscription_id IS NOT NULL AND s.status IN ('active', 'past_due');

-- Counts recipients against the trial allowance in one step, so parallel sends
-- cannot overshoot it. A negative count gives back a rejected send.
CREATE OR REPLACE FUNCTION public.claim_trial_emails(p_tenant UUID, p_count INTEGER, p_limit INTEGER)
RETURNS BOOLEAN
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  UPDATE public.tenant_billing
     SET trial_emails_sent = GREATEST(0, trial_emails_sent + p_count)
   WHERE tenant_id = p_tenant AND (p_count <= 0 OR trial_emails_sent + p_count <= p_limit);
  RETURN FOUND;
END
$$;
REVOKE ALL ON FUNCTION public.claim_trial_emails(UUID, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_trial_emails(UUID, INTEGER, INTEGER) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

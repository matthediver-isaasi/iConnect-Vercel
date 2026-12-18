-- Safely release an event_invoice_recovery row stuck in 'needs_review' with
-- reason_code = 'payment_creation_ambiguous' back to 'retry' AFTER the server
-- has verified the live Xero invoice state (e.g., confirmed AUTHORISED with
-- AmountPaid = 0 and 0 active payments, or already PAID for the exact amount).
--
-- Strictly gated on status = 'needs_review', reason_code = 'payment_creation_ambiguous',
-- invoice_id IS NOT NULL, payment_id IS NULL, and payment_write_started_at IS NOT NULL.
-- Preserves invoice_id, invoice_number, and invoice_write_started_at so recovery
-- reuses the existing invoice and can never create a duplicate invoice.

CREATE OR REPLACE FUNCTION public.event_invoice_recovery_release_payment_review(
  p_id uuid,
  p_tenant_id uuid
)
RETURNS public.event_invoice_recovery
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  r public.event_invoice_recovery;
BEGIN
  IF p_id IS NULL OR p_tenant_id IS NULL THEN
    RETURN NULL;
  END IF;

  UPDATE public.event_invoice_recovery
     SET status = 'retry',
         reason_code = NULL,
         payment_write_started_at = NULL,
         next_attempt_at = now(),
         lease_token = NULL,
         lease_expires_at = NULL,
         updated_at = now()
   WHERE id = p_id
     AND tenant_id = p_tenant_id
     AND status = 'needs_review'
     AND reason_code = 'payment_creation_ambiguous'
     AND invoice_id IS NOT NULL
     AND payment_id IS NULL
     AND payment_write_started_at IS NOT NULL
     AND (lease_expires_at IS NULL OR lease_expires_at <= now())
   RETURNING * INTO r;

  RETURN r;
END;
$$;

REVOKE ALL ON FUNCTION public.event_invoice_recovery_release_payment_review(uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.event_invoice_recovery_release_payment_review(uuid, uuid)
  TO service_role;

NOTIFY pgrst, 'reload schema';

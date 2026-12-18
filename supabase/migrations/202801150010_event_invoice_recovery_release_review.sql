-- Safely release a pre-write event_invoice_recovery row from 'needs_review'
-- back to 'retry' when an admin explicitly retries after fixing a contact or
-- invoicing-address blocker (for example, 'invoice_address_required').
--
-- Strictly gated on invoice_id, payment_id, invoice_write_started_at, and
-- payment_write_started_at all being NULL (and excluding 'snapshot_unavailable')
-- so an operation that ever started or completed a Xero write can never be
-- released through this RPC.

CREATE OR REPLACE FUNCTION public.event_invoice_recovery_release_review(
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
         next_attempt_at = now(),
         lease_token = NULL,
         lease_expires_at = NULL,
         updated_at = now()
   WHERE id = p_id
     AND tenant_id = p_tenant_id
     AND status = 'needs_review'
     AND reason_code IS DISTINCT FROM 'snapshot_unavailable'
     AND invoice_id IS NULL
     AND payment_id IS NULL
     AND invoice_write_started_at IS NULL
     AND payment_write_started_at IS NULL
     AND (lease_expires_at IS NULL OR lease_expires_at <= now())
   RETURNING * INTO r;

  RETURN r;
END;
$$;

REVOKE ALL ON FUNCTION public.event_invoice_recovery_release_review(uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.event_invoice_recovery_release_review(uuid, uuid)
  TO service_role;

NOTIFY pgrst, 'reload schema';

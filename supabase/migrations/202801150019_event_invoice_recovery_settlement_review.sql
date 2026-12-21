-- Safely resolve an event_invoice_recovery row stuck in 'needs_review' with
-- reason_code = 'invoice_settlement_mismatch' (or link an already-paid invoice
-- for 'payment_creation_ambiguous') AFTER the server verifies the live Xero
-- invoice state.
--
-- Two strictly gated SECURITY DEFINER RPCs:
-- 1. event_invoice_recovery_release_settlement_review(p_id, p_tenant_id):
--    Releases 'invoice_settlement_mismatch' back to 'retry' ONLY when
--    invoice_id IS NOT NULL, payment_id IS NULL, and payment_write_started_at IS NULL,
--    preserving invoice_id / invoice_number / invoice_write_started_at so recovery
--    reuses the existing Xero invoice and never creates a duplicate.
-- 2. event_invoice_recovery_link_verified_paid_invoice(p_id, p_tenant_id, p_invoice_id, p_invoice_number, p_payment_id):
--    Completes a 'needs_review' ('invoice_settlement_mismatch' or 'payment_creation_ambiguous')
--    row and links xero_invoice_id / xero_invoice_number on the booking group ONLY after
--    live Xero confirms the exact existing invoice is PAID in full for the expected amount.

CREATE OR REPLACE FUNCTION public.event_invoice_recovery_release_settlement_review(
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
     AND reason_code = 'invoice_settlement_mismatch'
     AND invoice_id IS NOT NULL
     AND payment_id IS NULL
     AND payment_write_started_at IS NULL
     AND (lease_expires_at IS NULL OR lease_expires_at <= now())
   RETURNING * INTO r;

  RETURN r;
END;
$$;

REVOKE ALL ON FUNCTION public.event_invoice_recovery_release_settlement_review(uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.event_invoice_recovery_release_settlement_review(uuid, uuid)
  TO service_role;

CREATE OR REPLACE FUNCTION public.event_invoice_recovery_link_verified_paid_invoice(
  p_id uuid,
  p_tenant_id uuid,
  p_invoice_id text,
  p_invoice_number text,
  p_payment_id text
)
RETURNS public.event_invoice_recovery
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  r public.event_invoice_recovery;
  safe boolean;
BEGIN
  IF p_id IS NULL OR p_tenant_id IS NULL
     OR nullif(btrim(p_invoice_id), '') IS NULL
     OR nullif(btrim(p_payment_id), '') IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT *
    INTO r
    FROM public.event_invoice_recovery
   WHERE id = p_id
     AND tenant_id = p_tenant_id
     AND status = 'needs_review'
     AND reason_code IN ('invoice_settlement_mismatch', 'payment_creation_ambiguous')
     AND invoice_id = p_invoice_id
     AND payment_id IS NULL
     AND (lease_expires_at IS NULL OR lease_expires_at <= now())
     FOR UPDATE;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  IF r.source NOT IN ('booking', 'complex_event_booking') THEN
    RETURN NULL;
  END IF;

  EXECUTE format(
    'SELECT count(*) > 0 AND bool_and(coalesce(
       coalesce(status, '''') NOT IN (''cancelled'', ''canceled'', ''refunded'')
       AND coalesce(to_jsonb(b)->>''payment_status'', '''') NOT IN (''refunded'', ''failed'', ''cancelled'')
       AND (nullif(xero_invoice_id, '''') IS NULL OR xero_invoice_id = $3)
       AND nullif(to_jsonb(b)->>''accounting_invoice_id'', '''') IS NULL,
       false
     ))
     FROM public.%I b
     WHERE tenant_id = $1 AND booking_group_reference = $2',
    r.source
  )
  INTO safe
  USING r.tenant_id, r.booking_group_reference, r.invoice_id;

  IF NOT coalesce(safe, false) THEN
    RETURN NULL;
  END IF;

  EXECUTE format(
    'UPDATE public.%I
        SET xero_invoice_id = $1,
            xero_invoice_number = $2
      WHERE tenant_id = $3
        AND booking_group_reference = $4
        AND (nullif(xero_invoice_id, '''') IS NULL OR xero_invoice_id = $1)',
    r.source
  )
  USING r.invoice_id, coalesce(nullif(btrim(p_invoice_number), ''), r.invoice_number), r.tenant_id, r.booking_group_reference;

  UPDATE public.event_invoice_recovery
     SET status = 'complete',
         reason_code = NULL,
         invoice_number = coalesce(nullif(btrim(p_invoice_number), ''), invoice_number),
         payment_id = btrim(p_payment_id),
         lease_token = NULL,
         lease_expires_at = NULL,
         updated_at = now()
   WHERE id = r.id
   RETURNING * INTO r;

  RETURN r;
END;
$$;

REVOKE ALL ON FUNCTION public.event_invoice_recovery_link_verified_paid_invoice(uuid, uuid, text, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.event_invoice_recovery_link_verified_paid_invoice(uuid, uuid, text, text, text)
  TO service_role;

NOTIFY pgrst, 'reload schema';

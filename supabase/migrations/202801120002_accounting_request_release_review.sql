-- Safely release a pre-write accounting_request_queue row from 'review' back to
-- 'pending' when an admin explicitly retries after fixing a preparation blocker
-- (for example, a Xero contact email mismatch).
--
-- Strictly gated on preparation_status = 'pending' and invoice/payment/link
-- statuses all still 'pending' so a row that ever reached or attempted a
-- provider write can never be released through this RPC.

CREATE OR REPLACE FUNCTION public.accounting_request_release_review(
  p_id uuid,
  p_tenant_id uuid
)
RETURNS public.accounting_request_queue
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  q public.accounting_request_queue;
BEGIN
  IF p_id IS NULL OR p_tenant_id IS NULL THEN
    RETURN NULL;
  END IF;

  UPDATE public.accounting_request_queue
     SET state = 'pending',
         last_error = NULL,
         next_attempt_at = now(),
         lease_token = NULL,
         lease_until = NULL,
         updated_at = now()
   WHERE id = p_id
     AND tenant_id = p_tenant_id
     AND state = 'review'
     AND preparation_status = 'pending'
     AND invoice_status = 'pending'
     AND payment_status = 'pending'
     AND link_status = 'pending'
     AND (lease_until IS NULL OR lease_until <= now())
   RETURNING * INTO q;

  RETURN q;
END;
$$;

REVOKE ALL ON FUNCTION public.accounting_request_release_review(uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.accounting_request_release_review(uuid, uuid)
  TO service_role;

NOTIFY pgrst, 'reload schema';

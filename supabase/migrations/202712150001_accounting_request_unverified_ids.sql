-- ADDITIVE. Requires 202612050001 and 202612050002.
-- When a provider POST succeeds but its exact-ID readback cannot run (for
-- example the run's deadline passed), the provider-issued ID is kept on the
-- queue row as UNVERIFIED location evidence. It is never a stage result:
-- discovery must still perform the exact-ID readback and envelope validation
-- before the stage can become 'done'.
ALTER TABLE public.accounting_request_queue
  ADD COLUMN IF NOT EXISTS invoice_unverified_id text
    CHECK (invoice_unverified_id IS NULL OR length(trim(invoice_unverified_id)) BETWEEN 1 AND 500),
  ADD COLUMN IF NOT EXISTS payment_unverified_id text
    CHECK (payment_unverified_id IS NULL OR length(trim(payment_unverified_id)) BETWEEN 1 AND 500);

-- Once recorded, the location evidence for a write can never be replaced or
-- cleared. Each financial stage writes at most once (unknown never returns to
-- writing), so there is no legitimate second value.
CREATE OR REPLACE FUNCTION public.accounting_request_unverified_id_immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path = public,pg_temp AS $$
BEGIN
  IF (OLD.invoice_unverified_id IS NOT NULL AND NEW.invoice_unverified_id IS DISTINCT FROM OLD.invoice_unverified_id)
    OR (OLD.payment_unverified_id IS NOT NULL AND NEW.payment_unverified_id IS DISTINCT FROM OLD.payment_unverified_id)
  THEN RAISE EXCEPTION 'Accounting unverified location evidence is immutable'; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS accounting_request_unverified_id_immutable ON public.accounting_request_queue;
CREATE TRIGGER accounting_request_unverified_id_immutable BEFORE UPDATE ON public.accounting_request_queue
FOR EACH ROW EXECUTE FUNCTION public.accounting_request_unverified_id_immutable();

-- Replace the five-argument checkpoint with one taking an optional trailing
-- p_unverified_id. Existing five-argument callers keep working via the default.
DROP FUNCTION IF EXISTS public.accounting_request_checkpoint(uuid,uuid,text,text,jsonb);
CREATE OR REPLACE FUNCTION public.accounting_request_checkpoint(
  p_id uuid,p_lease_token uuid,p_stage text,p_status text,p_result jsonb DEFAULT NULL,p_unverified_id text DEFAULT NULL
) RETURNS public.accounting_request_queue
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public,pg_temp AS $$
DECLARE q public.accounting_request_queue; old_status text;
BEGIN
  SELECT * INTO q FROM accounting_request_queue WHERE id=p_id FOR UPDATE;
  IF NOT FOUND OR p_lease_token IS NULL OR q.lease_token IS DISTINCT FROM p_lease_token OR q.lease_until <= now()
    OR NOT EXISTS(SELECT 1 FROM accounting_request_binding WHERE provider=q.provider AND company_id=q.company_id
      AND lease_token=p_lease_token AND lease_until>now() AND cooldown_until<=now())
  THEN RAISE EXCEPTION 'Accounting request lease lost'; END IF;
  IF p_stage IS NULL OR p_stage NOT IN ('invoice','payment','link') OR p_status IS NULL OR p_status NOT IN ('writing','done','unknown','pending')
  THEN RAISE EXCEPTION 'Invalid accounting checkpoint'; END IF;
  old_status := CASE p_stage WHEN 'invoice' THEN q.invoice_status WHEN 'payment' THEN q.payment_status ELSE q.link_status END;
  IF NOT ((old_status='pending' AND p_status='writing') OR (old_status='writing' AND p_status IN ('done','unknown','pending'))
    OR (old_status='unknown' AND p_status='done'))
  THEN RAISE EXCEPTION 'Invalid accounting stage transition'; END IF;
  IF (p_stage='payment' AND (q.invoice_status<>'done' OR q.snapshot->'payment'='null'::jsonb))
    OR (p_stage='link' AND (q.invoice_status<>'done' OR q.payment_status NOT IN ('done','skipped') OR p_status='unknown'))
  THEN RAISE EXCEPTION 'Accounting stage prerequisites missing'; END IF;
  IF p_status='done' AND (jsonb_typeof(p_result) IS DISTINCT FROM 'object' OR octet_length(p_result::text)>262144
      OR (p_stage<>'link' AND (jsonb_typeof(p_result->'id') IS DISTINCT FROM 'string' OR length(trim(p_result->>'id'))=0))
      OR (p_stage='link' AND p_result->'linked' IS DISTINCT FROM 'true'::jsonb))
  THEN RAISE EXCEPTION 'Missing accounting result evidence'; END IF;
  -- Location evidence is only accepted at the moment an in-flight financial
  -- write becomes unknown, and only once per stage.
  IF p_unverified_id IS NOT NULL AND (p_stage NOT IN ('invoice','payment') OR old_status<>'writing'
      OR p_status<>'unknown' OR length(trim(p_unverified_id)) NOT BETWEEN 1 AND 500
      OR (CASE p_stage WHEN 'invoice' THEN q.invoice_unverified_id ELSE q.payment_unverified_id END) IS NOT NULL)
  THEN RAISE EXCEPTION 'Invalid accounting unverified location evidence'; END IF;
  UPDATE accounting_request_queue SET
    invoice_status=CASE WHEN p_stage='invoice' THEN p_status ELSE invoice_status END,
    payment_status=CASE WHEN p_stage='payment' THEN p_status ELSE payment_status END,
    link_status=CASE WHEN p_stage='link' THEN p_status ELSE link_status END,
    invoice_result=CASE WHEN p_stage='invoice' AND p_status='done' THEN p_result ELSE invoice_result END,
    payment_result=CASE WHEN p_stage='payment' AND p_status='done' THEN p_result ELSE payment_result END,
    link_result=CASE WHEN p_stage='link' AND p_status='done' THEN p_result ELSE link_result END,
    invoice_unverified_id=CASE WHEN p_stage='invoice' AND p_unverified_id IS NOT NULL THEN p_unverified_id ELSE invoice_unverified_id END,
    payment_unverified_id=CASE WHEN p_stage='payment' AND p_unverified_id IS NOT NULL THEN p_unverified_id ELSE payment_unverified_id END,
    updated_at=now()
    WHERE id=p_id RETURNING * INTO q;
  RETURN q;
END $$;
REVOKE ALL ON FUNCTION public.accounting_request_checkpoint(uuid,uuid,text,text,jsonb,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.accounting_request_checkpoint(uuid,uuid,text,text,jsonb,text) TO service_role;

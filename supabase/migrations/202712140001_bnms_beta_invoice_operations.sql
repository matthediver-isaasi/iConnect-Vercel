-- BNMS beta / pilot imported-collection invoice ownership.
--
-- The legacy beta/pilot writer never recorded a durable claim before POSTing an
-- invoice, so absence of a claim proves nothing for these two cohorts. This
-- migration replaces "no claim exists" with two durable facts:
--
--   1. bnms_beta_recovery_clearance: one owner-approved, immutable row per
--      payment, recording a complete Xero reference scan taken AFTER the queue
--      request existed. Once a GoCardless payment is queued, the legacy writer
--      resumes the queue request instead of writing, so a later scan that found
--      no invoice/payment proves no earlier invoice write. Rows are only ever
--      inserted by an operator under separate owner approval; the application
--      has no write grant and there is no RPC that creates them.
--   2. bnms_beta_invoice_operations: the same non-expiring, single-owner claim
--      ledger as alpha/manual. The first committed claimant may POST; any crash
--      before linkage stays uncertain forever (no reclaim/reset/delete).
--
-- Creates no rows. Does not release, claim or post anything.
BEGIN;
SELECT pg_advisory_xact_lock(hashtext('bnms_beta_invoice_operations'));

DO $$ BEGIN
  IF to_regclass('public.bnms_beta_invoice_operations') IS NOT NULL
    OR to_regclass('public.bnms_beta_recovery_clearance') IS NOT NULL THEN
    RAISE EXCEPTION 'bnms_beta_invoice_operations is already installed; do not replay';
  END IF;
  IF to_regclass('public.accounting_request_queue') IS NULL
    OR to_regclass('public.bnms_alpha_invoice_operations') IS NULL
    OR to_regclass('public.bnms_manual_invoice_operations') IS NULL
    OR to_regclass('public.bnms_dd_beta_adoption') IS NULL
    OR to_regclass('public.bnms_dd_beta_release') IS NULL THEN
    RAISE EXCEPTION 'bnms_beta_invoice_operations prerequisites missing';
  END IF;
END $$;

CREATE TABLE public.bnms_beta_recovery_clearance (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL CHECK (tenant_id = 'ff2df806-b321-4254-b651-3af11fccf1db'),
  cohort text NOT NULL CHECK (cohort IN ('bnms_beta_approved_existing_bank', 'bnms_pilot_existing_payment_evidence')),
  queue_request_id uuid NOT NULL UNIQUE REFERENCES public.accounting_request_queue(id),
  payment_id text NOT NULL UNIQUE CHECK (payment_id ~ '^PM[A-Za-z0-9]+$'),
  plan_id uuid NOT NULL REFERENCES public.membership_payment_plans(id),
  legacy_error text NOT NULL CHECK (legacy_error IN (
    '[Xero bnms-pilot-account-validation] HTTP 429 (non-JSON response): ',
    '[Xero bnms-pilot-account-validation] HTTP 429: {"ErrorNumber":429,"Message":"Shared Xero rate-limit pause"}'
  )),
  scan_sha256 text NOT NULL CHECK (scan_sha256 ~ '^[0-9a-f]{64}$'),
  scanned_at timestamptz NOT NULL,
  approval_note text NOT NULL CHECK (length(btrim(approval_note)) > 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public.bnms_beta_recovery_clearance ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.bnms_beta_recovery_clearance FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.bnms_beta_recovery_clearance TO service_role;

CREATE FUNCTION public.bnms_beta_clearance_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE r public.accounting_request_queue;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'BNMS beta recovery clearance is immutable';
  END IF;
  SELECT * INTO r FROM public.accounting_request_queue WHERE id = NEW.queue_request_id FOR UPDATE;
  IF NOT FOUND OR r.tenant_id IS DISTINCT FROM NEW.tenant_id
    OR r.source_type <> 'gocardless_payment' OR r.operation IS DISTINCT FROM 'invoice'
    OR r.provider <> 'xero' OR r.company_id IS DISTINCT FROM '3d57dce6-2205-462f-abf6-9c7cbf00be23'
    OR r.snapshot#>>'{evidence,ddAccountingMigration,snapshot,source}' IS DISTINCT FROM NEW.cohort
    OR r.snapshot#>>'{evidence,payment,gocardless_payment_id}' IS DISTINCT FROM NEW.payment_id
    OR r.snapshot#>>'{evidence,payment,plan_id}' IS DISTINCT FROM NEW.plan_id::text
    OR r.snapshot#>>'{evidence,payment,accounting_sync_error}' IS DISTINCT FROM NEW.legacy_error
    OR r.snapshot#>>'{evidence,legacyWriteUncertain}' IS DISTINCT FROM 'true'
    OR r.snapshot ? 'existingInvoice'
    OR r.invoice_status IS DISTINCT FROM 'pending' OR r.invoice_result IS NOT NULL THEN
    RAISE EXCEPTION 'BNMS beta clearance does not match an untouched held queue request';
  END IF;
  -- Only a scan taken after queuing covers every legacy attempt.
  IF NEW.scanned_at <= r.created_at OR NEW.scanned_at > clock_timestamp() THEN
    RAISE EXCEPTION 'BNMS beta clearance scan must follow queuing';
  END IF;
  IF EXISTS (SELECT FROM public.bnms_alpha_invoice_operations WHERE payment_id = NEW.payment_id)
    OR EXISTS (SELECT FROM public.bnms_manual_invoice_operations WHERE payment_id = NEW.payment_id) THEN
    RAISE EXCEPTION 'BNMS beta clearance payment already has an imported invoice claim';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER bnms_beta_clearance_guard BEFORE INSERT OR UPDATE OR DELETE
  ON public.bnms_beta_recovery_clearance FOR EACH ROW EXECUTE FUNCTION public.bnms_beta_clearance_guard();
CREATE TRIGGER bnms_beta_clearance_no_truncate BEFORE TRUNCATE
  ON public.bnms_beta_recovery_clearance FOR EACH STATEMENT EXECUTE FUNCTION public.bnms_beta_clearance_guard();

CREATE TABLE public.bnms_beta_invoice_operations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  plan_id uuid NOT NULL REFERENCES public.membership_payment_plans(id),
  payment_id text NOT NULL UNIQUE REFERENCES public.bnms_beta_recovery_clearance(payment_id),
  request_identity jsonb NOT NULL,
  claim_token uuid NOT NULL DEFAULT gen_random_uuid(),
  invoice_id text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  linked_at timestamptz,
  CHECK ((invoice_id IS NULL) = (linked_at IS NULL))
);
ALTER TABLE public.bnms_beta_invoice_operations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.bnms_beta_invoice_operations FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.bnms_beta_invoice_operations TO service_role;

-- Only the first committed claimant can submit. There is deliberately no lease
-- expiry, reset, reclaim or delete path: an unlinked claim needs manual review.
CREATE FUNCTION public.bnms_beta_claim_invoice(
  p_tenant uuid, p_plan uuid, p_payment text, p_identity jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE op public.bnms_beta_invoice_operations; cl public.bnms_beta_recovery_clearance;
  q public.accounting_request_queue; revenue text; inserted boolean;
BEGIN
  SELECT * INTO cl FROM public.bnms_beta_recovery_clearance
    WHERE payment_id = p_payment AND tenant_id = p_tenant AND plan_id = p_plan;
  IF NOT FOUND OR p_identity IS NULL
    OR p_identity->>'queueRequestId' IS DISTINCT FROM cl.queue_request_id::text THEN
    RAISE EXCEPTION 'BNMS beta invoice requires owner-approved recovery clearance';
  END IF;
  SELECT * INTO q FROM public.accounting_request_queue WHERE id = cl.queue_request_id FOR UPDATE;
  IF q.invoice_status IS DISTINCT FROM 'writing' OR q.invoice_result IS NOT NULL
    OR q.company_id IS DISTINCT FROM '3d57dce6-2205-462f-abf6-9c7cbf00be23'
    OR q.resolved_snapshot#>>'{importedOctoberRecovery}' IS DISTINCT FROM 'true'
    OR p_identity->>'contactId' IS DISTINCT FROM q.resolved_snapshot#>>'{invoice,envelope,expected,contactId}' THEN
    RAISE EXCEPTION 'BNMS beta invoice claim does not match the fenced queue request';
  END IF;
  IF cl.cohort = 'bnms_beta_approved_existing_bank' THEN
    SELECT r.evidence#>>'{accounting,revenueCode}' INTO revenue
      FROM public.bnms_dd_beta_adoption a
      JOIN public.bnms_dd_beta_release r ON r.adoption_id = a.id AND r.plan_id = a.plan_id AND r.tenant_id = a.tenant_id
      WHERE a.tenant_id = p_tenant AND a.plan_id = p_plan;
  ELSE
    SELECT ba.metadata#>>'{dd,accounting_migration,revenue_account_code}' INTO revenue
      FROM public.membership_payment_plans pp
      JOIN public.membership_billing_agreements ba ON ba.id = pp.billing_agreement_id
      WHERE pp.id = p_plan AND ba.tenant_id = p_tenant
        AND ba.member_id = '33e5d54d-162e-436d-9bff-ec6676d198f9'
        AND ba.metadata#>>'{dd,accounting_migration,source}' = 'bnms_pilot_existing_payment_evidence';
  END IF;
  IF revenue IS NULL OR NOT EXISTS (
    SELECT FROM public.gocardless_payments p
    JOIN public.membership_payment_plans pp ON pp.id = p.plan_id
    JOIN public.gocardless_collection_reservations c ON c.plan_id = p.plan_id AND c.tenant_id = p.tenant_id
      AND c.billing_agreement_id = pp.billing_agreement_id AND c.gocardless_payment_id = p.gocardless_payment_id
    WHERE p.tenant_id = p_tenant AND p.plan_id = p_plan AND p.gocardless_payment_id = p_payment
      AND p.environment = 'live' AND p.status IN ('confirmed', 'paid_out') AND p.currency = 'GBP'
      AND p.charge_date >= '2026-10-01' AND p.amount_minor = c.amount_minor AND c.currency = p.currency
      AND c.due_date >= '2026-10-01' AND p.charge_date = c.requested_charge_date
      AND (p_identity->>'amountMinor')::integer = p.amount_minor
      AND p_identity->>'currency' = 'GBP'
      AND p_identity->>'xeroTenantId' = '3d57dce6-2205-462f-abf6-9c7cbf00be23'
      AND p_identity->>'revenueCode' = revenue
      AND p_identity->>'paymentReference' = 'GoCardless DD: ' || p_payment
      AND length(p_identity->>'idempotencyKey') > 0 AND length(p_identity->>'paymentIdempotencyKey') > 0
  ) THEN RAISE EXCEPTION 'BNMS beta invoice canonical collection ownership mismatch'; END IF;
  IF EXISTS (SELECT FROM public.bnms_alpha_invoice_operations WHERE payment_id = p_payment)
    OR EXISTS (SELECT FROM public.bnms_manual_invoice_operations WHERE payment_id = p_payment) THEN
    RAISE EXCEPTION 'BNMS beta payment already has another imported invoice claim';
  END IF;
  INSERT INTO public.bnms_beta_invoice_operations(tenant_id, plan_id, payment_id, request_identity)
    VALUES (p_tenant, p_plan, p_payment, p_identity) ON CONFLICT (payment_id) DO NOTHING RETURNING * INTO op;
  inserted := FOUND;
  IF NOT inserted THEN
    SELECT * INTO STRICT op FROM public.bnms_beta_invoice_operations WHERE payment_id = p_payment FOR UPDATE;
    IF op.tenant_id IS DISTINCT FROM p_tenant OR op.plan_id IS DISTINCT FROM p_plan
      OR op.request_identity IS DISTINCT FROM p_identity THEN
      RAISE EXCEPTION 'BNMS beta invoice request identity changed; review required';
    END IF;
    IF op.invoice_id IS NULL THEN
      RAISE EXCEPTION 'BNMS beta invoice submission outcome uncertain; review required; never re-POST';
    END IF;
  END IF;
  RETURN jsonb_build_object('id', op.id, 'invoice_id', op.invoice_id,
    'token', CASE WHEN inserted THEN op.claim_token ELSE NULL END);
END $$;

CREATE FUNCTION public.bnms_beta_link_invoice(p_operation uuid, p_token uuid, p_invoice text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE op public.bnms_beta_invoice_operations;
BEGIN
  IF p_invoice IS NULL OR p_invoice !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'BNMS beta invoice ID invalid';
  END IF;
  SELECT * INTO STRICT op FROM public.bnms_beta_invoice_operations WHERE id = p_operation FOR UPDATE;
  IF op.claim_token IS DISTINCT FROM p_token OR (op.invoice_id IS NOT NULL AND op.invoice_id <> p_invoice) THEN
    RAISE EXCEPTION 'BNMS beta invoice linkage ownership mismatch';
  END IF;
  IF op.invoice_id IS NULL THEN
    UPDATE public.bnms_beta_invoice_operations SET invoice_id = p_invoice, linked_at = clock_timestamp() WHERE id = op.id;
  END IF;
  RETURN jsonb_build_object('id', op.id, 'invoice_id', p_invoice);
END $$;

REVOKE ALL ON FUNCTION public.bnms_beta_clearance_guard() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.bnms_beta_claim_invoice(uuid, uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.bnms_beta_link_invoice(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bnms_beta_claim_invoice(uuid, uuid, text, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.bnms_beta_link_invoice(uuid, uuid, text) TO service_role;
COMMIT;

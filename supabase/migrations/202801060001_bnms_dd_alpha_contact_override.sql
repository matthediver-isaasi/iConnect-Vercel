-- Immutable, operator-only Xero contact override for BNMS alpha Direct Debit
-- members whose original released Xero contact was later archived in Xero.
-- Preserves bnms_dd_alpha_adoption and bnms_dd_alpha_release unchanged while
-- allowing resolveAlphaAccountingContext and bnms_alpha_claim_invoice to bind
-- future collections to the owner-approved replacement active Xero contact.

CREATE TABLE IF NOT EXISTS public.bnms_dd_alpha_contact_override (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  adoption_id uuid NOT NULL UNIQUE,
  tenant_id uuid NOT NULL CHECK (tenant_id = 'ff2df806-b321-4254-b651-3af11fccf1db'::uuid),
  member_id uuid NOT NULL UNIQUE,
  plan_id uuid NOT NULL UNIQUE REFERENCES public.membership_payment_plans(id),
  replaced_contact_id text NOT NULL
    CHECK (replaced_contact_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  contact_id text NOT NULL
    CHECK (contact_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      AND contact_id <> replaced_contact_id),
  contact_email text NOT NULL
    CHECK (contact_email = lower(btrim(contact_email)) AND length(contact_email) > 3),
  reason text NOT NULL CHECK (length(btrim(reason)) >= 15),
  approved_by text NOT NULL CHECK (length(btrim(approved_by)) > 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (adoption_id, tenant_id, member_id)
    REFERENCES public.bnms_dd_alpha_adoption(id, tenant_id, member_id)
);

ALTER TABLE public.bnms_dd_alpha_contact_override ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.bnms_dd_alpha_contact_override FROM PUBLIC;
DO $$ DECLARE r text; BEGIN
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON public.bnms_dd_alpha_contact_override FROM %I', r);
      IF r = 'service_role' THEN
        GRANT SELECT ON public.bnms_dd_alpha_contact_override TO service_role;
      END IF;
    END IF;
  END LOOP;
END $$;

DROP TRIGGER IF EXISTS alpha_contact_override_immutable ON public.bnms_dd_alpha_contact_override;
CREATE TRIGGER alpha_contact_override_immutable
BEFORE UPDATE OR DELETE ON public.bnms_dd_alpha_contact_override
FOR EACH ROW EXECUTE FUNCTION public.bnms_dd_reject_history_mutation();

CREATE OR REPLACE FUNCTION public.bnms_dd_alpha_contact_override_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.bnms_dd_alpha_release r
    WHERE r.adoption_id = NEW.adoption_id
      AND r.tenant_id = NEW.tenant_id
      AND r.member_id = NEW.member_id
      AND r.plan_id = NEW.plan_id
      AND r.evidence#>>'{accounting,contactId}' = NEW.replaced_contact_id
  ) THEN
    RAISE EXCEPTION 'Alpha contact override release/contact binding mismatch';
  END IF;
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.bnms_dd_alpha_contact_override_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS alpha_contact_override_owner ON public.bnms_dd_alpha_contact_override;
CREATE TRIGGER alpha_contact_override_owner
BEFORE INSERT ON public.bnms_dd_alpha_contact_override
FOR EACH ROW EXECUTE FUNCTION public.bnms_dd_alpha_contact_override_guard();

CREATE OR REPLACE FUNCTION public.bnms_alpha_claim_invoice(
  p_tenant uuid, p_plan uuid, p_payment text, p_identity jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE op public.bnms_alpha_invoice_operations; inserted boolean;
BEGIN
  IF p_tenant IS DISTINCT FROM 'ff2df806-b321-4254-b651-3af11fccf1db'::uuid
    OR p_identity IS NULL OR NOT EXISTS (
      SELECT 1 FROM public.bnms_dd_alpha_adoption a
      JOIN public.bnms_dd_alpha_release r ON r.adoption_id=a.id AND r.plan_id=a.plan_id AND r.tenant_id=a.tenant_id
      LEFT JOIN public.bnms_dd_alpha_contact_override co
        ON co.adoption_id=a.id AND co.tenant_id=a.tenant_id AND co.member_id=a.member_id AND co.plan_id=a.plan_id
        AND co.replaced_contact_id=r.evidence#>>'{accounting,contactId}'
      JOIN public.gocardless_payments p ON p.plan_id=a.plan_id AND p.tenant_id=a.tenant_id
      JOIN public.gocardless_collection_reservations c ON c.plan_id=a.plan_id AND c.tenant_id=a.tenant_id
        AND c.gocardless_payment_id=p.gocardless_payment_id AND c.billing_agreement_id=a.agreement_id
      WHERE a.tenant_id=p_tenant AND a.plan_id=p_plan AND p.gocardless_payment_id=p_payment
        AND a.manifest_sha256='3aff20a6e04338c3b3532d57c6be4b8395afa5ff8d5dbbe878daab52017f395a'
        AND p.gocardless_mandate_id=a.mandate_id AND p.environment='live'
        AND p.status IN ('confirmed','paid_out') AND p.currency='GBP'
        AND p.amount_minor=c.amount_minor AND c.currency=p.currency
        AND c.due_date>='2026-10-01'::date
        AND (p_identity->>'amountMinor')::integer=p.amount_minor
        AND p_identity->>'currency'='GBP'
        AND p_identity->>'contactId'=COALESCE(co.contact_id, r.evidence#>>'{accounting,contactId}')
        AND p_identity->>'xeroTenantId'='3d57dce6-2205-462f-abf6-9c7cbf00be23'
        AND p_identity->>'revenueCode'=r.evidence#>>'{accounting,revenueCode}'
        AND p_identity->>'paymentReference'='GoCardless DD: '||p_payment
        AND length(p_identity->>'idempotencyKey')>0 AND length(p_identity->>'paymentIdempotencyKey')>0
    ) THEN RAISE EXCEPTION 'Alpha invoice canonical ownership/collection mismatch'; END IF;
  INSERT INTO public.bnms_alpha_invoice_operations(tenant_id,plan_id,payment_id,request_identity)
    VALUES(p_tenant,p_plan,p_payment,p_identity) ON CONFLICT(payment_id) DO NOTHING RETURNING * INTO op;
  inserted := FOUND;
  IF NOT inserted THEN
    SELECT * INTO STRICT op FROM public.bnms_alpha_invoice_operations WHERE payment_id=p_payment FOR UPDATE;
    IF op.tenant_id IS DISTINCT FROM p_tenant OR op.plan_id IS DISTINCT FROM p_plan
      OR op.request_identity IS DISTINCT FROM p_identity THEN
      RAISE EXCEPTION 'Alpha invoice request identity changed; review required';
    END IF;
    IF op.invoice_id IS NULL THEN
      RAISE EXCEPTION 'Alpha invoice submission outcome uncertain; review required; never re-POST';
    END IF;
  END IF;
  RETURN jsonb_build_object('id',op.id,'invoice_id',op.invoice_id,
    'token',CASE WHEN inserted THEN op.claim_token ELSE NULL END);
END $$;

REVOKE ALL ON FUNCTION public.bnms_alpha_claim_invoice(uuid,uuid,text,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bnms_alpha_claim_invoice(uuid,uuid,text,jsonb) TO service_role;

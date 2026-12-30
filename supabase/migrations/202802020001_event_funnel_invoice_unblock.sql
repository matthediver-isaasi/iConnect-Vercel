-- Saved only: no automatic application. Compatible with application code from
-- before and after this change. Installing it creates no invoices and reopens
-- nothing; the recovery functions below are operator-only and need an approval.
BEGIN;
SET LOCAL lock_timeout='5s';

ALTER TABLE public.event_funnel_invoice_work
  ADD COLUMN first_reason_code text,
  ADD COLUMN reason_detail text;
UPDATE public.event_funnel_invoice_work SET first_reason_code=reason_code
  WHERE reason_code IS NOT NULL AND status<>'complete';

CREATE TABLE public.event_funnel_invoice_recovery_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  order_id uuid NOT NULL,
  action text NOT NULL CHECK(action IN ('admin_retry','reopen','card_evidence')),
  approval text NOT NULL,
  before jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY(tenant_id,order_id) REFERENCES public.event_funnel_order(tenant_id,id)
);
ALTER TABLE public.event_funnel_invoice_recovery_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.event_funnel_invoice_recovery_audit FROM PUBLIC,anon,authenticated,service_role;

-- Same as before, plus: a charge proof that was never captured may be added
-- once, and only by the operator recovery function below.
CREATE OR REPLACE FUNCTION public.event_funnel_order_immutable()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF ROW(NEW.id,NEW.tenant_id,NEW.session_id,NEW.session_revision,NEW.version_id,NEW.payment_method,NEW.currency,NEW.payable_minor,NEW.snapshot,NEW.created_at)
    IS DISTINCT FROM ROW(OLD.id,OLD.tenant_id,OLD.session_id,OLD.session_revision,OLD.version_id,OLD.payment_method,OLD.currency,OLD.payable_minor,OLD.snapshot,OLD.created_at)
    OR OLD.payment_request IS NOT NULL AND ROW(NEW.payment_request,NEW.payment_requested_at) IS DISTINCT FROM ROW(OLD.payment_request,OLD.payment_requested_at)
    OR OLD.payment_intent_id IS NOT NULL AND NEW.payment_intent_id IS DISTINCT FROM OLD.payment_intent_id
    OR OLD.verified_payment IS NOT NULL AND ROW(NEW.verified_payment,NEW.verified_payment_at) IS DISTINCT FROM ROW(OLD.verified_payment,OLD.verified_payment_at)
      AND NOT coalesce(current_setting('event_funnel.charge_evidence_order',true)=OLD.id::text
        AND NOT OLD.verified_payment ? 'capturedCharge'
        AND NEW.verified_payment - 'capturedCharge' = OLD.verified_payment
        AND NEW.verified_payment_at IS NOT DISTINCT FROM OLD.verified_payment_at,false)
    OR OLD.state IN ('confirmed','cancelled','failed') AND NEW.state IS DISTINCT FROM OLD.state THEN
    RAISE EXCEPTION 'Original order authority is immutable' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.event_funnel_invoice_enqueue(p_tenant uuid,p_order uuid,p_token uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE prepared jsonb; j jsonb; provider_name text; connection text; company text;
BEGIN
  PERFORM 1 FROM public.event_funnel_delivery WHERE tenant_id=p_tenant AND order_id=p_order AND kind='invoices' FOR UPDATE;
  PERFORM public.event_funnel_invoice_input(p_tenant,p_order,p_token);
  SELECT p.prepared INTO prepared FROM public.event_funnel_invoice_preparation p WHERE tenant_id=p_tenant AND order_id=p_order;
  IF prepared IS NULL THEN RAISE EXCEPTION 'Invoice instructions unavailable' USING ERRCODE='PT409'; END IF;
  FOR j IN SELECT value FROM jsonb_array_elements(prepared) LOOP
    provider_name:=coalesce(j->>'provider','unavailable');
    connection:=j#>>'{snapshot,provider,connectionId}';company:=j#>>'{snapshot,provider,xeroTenantId}';
    IF provider_name='xero' AND j->>'status'='pending' THEN
      IF connection IS NULL OR company IS NULL THEN RAISE EXCEPTION 'Original invoice company unavailable'; END IF;
      -- Share the existing accounting connection lease and rate-limit cooldown
      -- with ordinary event invoicing, rather than creating a competing writer.
      INSERT INTO public.event_invoice_recovery_connection(connection_id,tenant_id,xero_tenant_id)
        VALUES(connection,p_tenant,company) ON CONFLICT(connection_id) DO NOTHING;
      IF NOT EXISTS(SELECT 1 FROM public.event_invoice_recovery_connection WHERE connection_id=connection
        AND tenant_id=p_tenant AND xero_tenant_id=company) THEN RAISE EXCEPTION 'Accounting connection scope changed'; END IF;
    END IF;
    INSERT INTO public.event_funnel_invoice_work(tenant_id,order_id,allocation_key,provider,snapshot,status,connection_id,xero_tenant_id,reason_code,first_reason_code)
      VALUES(p_tenant,p_order,j->>'key',provider_name,j->'snapshot',j->>'status',connection,company,j->>'reasonCode',j->>'reasonCode')
      ON CONFLICT(tenant_id,allocation_key) DO NOTHING;
  END LOOP;
  RETURN (SELECT jsonb_agg(jsonb_build_object('key',allocation_key,'status',status,'provider',provider) ORDER BY allocation_key)
    FROM public.event_funnel_invoice_work WHERE tenant_id=p_tenant AND order_id=p_order);
END $$;

CREATE OR REPLACE FUNCTION public.event_funnel_invoice_operation(p_action text,p_args jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE r public.event_funnel_invoice_work; c public.event_invoice_recovery_connection;
  token uuid; valid boolean; resolved jsonb; new_status text; prepared jsonb; e jsonb; booking_value jsonb; a record;
BEGIN
  IF p_action='claim' THEN
    IF p_args->>'p_tenant_id' IS NULL OR p_args->>'p_group' IS NULL
      OR p_args->>'p_source' IS DISTINCT FROM 'event_funnel' THEN RAISE EXCEPTION 'Explicit invoice scope required'; END IF;
    SELECT cc.* INTO c FROM public.event_invoice_recovery_connection cc
      JOIN public.event_funnel_invoice_work w ON w.connection_id=cc.connection_id AND w.tenant_id=cc.tenant_id
      WHERE w.tenant_id=(p_args->>'p_tenant_id')::uuid AND w.allocation_key=p_args->>'p_group'
        AND w.provider='xero'
        AND ((w.status IN ('pending','retry') AND w.next_attempt_at<=clock_timestamp())
          OR (w.status='processing' AND w.lease_expires_at<=clock_timestamp()))
        AND coalesce(cc.cooldown_until,'-infinity')<=clock_timestamp()
        AND coalesce(cc.lease_expires_at,'-infinity')<=clock_timestamp()
      FOR UPDATE OF cc SKIP LOCKED;
    IF NOT FOUND THEN RETURN NULL; END IF;
    SELECT * INTO r FROM public.event_funnel_invoice_work
      WHERE tenant_id=(p_args->>'p_tenant_id')::uuid AND allocation_key=p_args->>'p_group' FOR UPDATE;
    token:=gen_random_uuid();
    UPDATE public.event_invoice_recovery_connection SET lease_token=token,lease_expires_at=clock_timestamp()+interval '120 seconds',
      last_claimed_at=clock_timestamp() WHERE connection_id=c.connection_id;
    UPDATE public.event_funnel_invoice_work SET status='processing',lease_token=token,
      lease_expires_at=clock_timestamp()+interval '120 seconds',attempts=attempts+1 WHERE id=r.id RETURNING * INTO r;
    RETURN to_jsonb(r)||jsonb_build_object('source','event_funnel','booking_group_reference',r.allocation_key);
  END IF;
  -- Always acquire connection before work row, matching ordinary invoice claims.
  SELECT cc.* INTO c FROM public.event_invoice_recovery_connection cc
    JOIN public.event_funnel_invoice_work w ON w.connection_id=cc.connection_id AND w.tenant_id=cc.tenant_id
    WHERE w.id=(p_args->>'p_id')::uuid FOR UPDATE OF cc;
  SELECT * INTO r FROM public.event_funnel_invoice_work WHERE id=(p_args->>'p_id')::uuid FOR UPDATE;
  valid:=r.id IS NOT NULL AND r.status='processing' AND r.lease_token=(p_args->>'p_token')::uuid
    AND r.lease_expires_at>clock_timestamp() AND c.lease_token=r.lease_token AND c.lease_expires_at>clock_timestamp()
    AND EXISTS(SELECT 1 FROM public.event_funnel_order WHERE tenant_id=r.tenant_id AND id=r.order_id AND state='confirmed');
  IF valid IS DISTINCT FROM true THEN RETURN 'false'::jsonb; END IF;
  IF p_action='guard' THEN RETURN 'true'::jsonb; END IF;
  IF p_action='tax_authority' THEN
    IF p_args->'p_resolved' IS NULL OR p_args->'p_resolved'='null'::jsonb THEN RETURN r.resolved_snapshot; END IF;
    resolved:=p_args->'p_resolved';
    IF r.resolved_snapshot IS NOT NULL THEN
      IF r.resolved_snapshot IS DISTINCT FROM resolved THEN RAISE EXCEPTION 'Original tax instructions differ'; END IF;
      RETURN r.resolved_snapshot;
    END IF;
    IF r.snapshot#>>'{taxResolution,kind}' IS DISTINCT FROM 'future_checkout_provider_tax'
      OR r.invoice_write_started_at IS NOT NULL OR r.invoice_id IS NOT NULL OR r.payment_write_started_at IS NOT NULL
      OR resolved-'invoice'-'resolvedTaxEvidence' IS DISTINCT FROM r.snapshot-'invoice'-'resolvedTaxEvidence'
      OR (resolved->'invoice')-'LineItems' IS DISTINCT FROM (r.snapshot->'invoice')-'LineItems'
      OR jsonb_array_length(resolved#>'{invoice,LineItems}') IS DISTINCT FROM jsonb_array_length(r.snapshot#>'{invoice,LineItems}')
      OR EXISTS(SELECT 1 FROM jsonb_array_elements(resolved#>'{invoice,LineItems}') WITH ORDINALITY x(line,n)
        WHERE x.line-'TaxType'-'TaxAmount' IS DISTINCT FROM (r.snapshot#>'{invoice,LineItems}'->(x.n::integer-1))-'TaxType'-'TaxAmount') THEN
      RAISE EXCEPTION 'Tax resolution changed original invoice authority';
    END IF;
    UPDATE public.event_funnel_invoice_work SET resolved_snapshot=resolved WHERE id=r.id;
    RETURN resolved;
  ELSIF p_action='start_write' THEN
    IF p_args->>'p_kind'='invoice' AND r.invoice_write_started_at IS NULL AND r.invoice_id IS NULL THEN
      UPDATE public.event_funnel_invoice_work SET invoice_write_started_at=clock_timestamp() WHERE id=r.id;
    ELSIF p_args->>'p_kind'='payment' AND r.payment_write_started_at IS NULL AND r.payment_id IS NULL AND r.invoice_id IS NOT NULL THEN
      UPDATE public.event_funnel_invoice_work SET payment_write_started_at=clock_timestamp() WHERE id=r.id;
    ELSE RETURN 'false'::jsonb; END IF;
    RETURN 'true'::jsonb;
  ELSIF p_action='record_invoice' THEN
    IF coalesce(p_args->>'p_invoice_id','')='' OR (r.invoice_id IS NOT NULL AND r.invoice_id<>p_args->>'p_invoice_id') THEN RETURN 'false'::jsonb; END IF;
    UPDATE public.event_funnel_invoice_work SET invoice_id=p_args->>'p_invoice_id',invoice_number=p_args->>'p_invoice_number' WHERE id=r.id;
    RETURN 'true'::jsonb;
  ELSIF p_action='finish' THEN
    new_status:=p_args->>'p_status';
    IF new_status IS NULL OR new_status NOT IN ('complete','retry','needs_review') THEN RAISE EXCEPTION 'Invalid invoice outcome'; END IF;
    IF p_args->>'p_invoice_id' IS NOT NULL AND r.invoice_id IS NOT NULL AND r.invoice_id<>p_args->>'p_invoice_id' THEN
      RAISE EXCEPTION 'Original invoice changed';
    END IF;
    IF new_status='complete' THEN
      IF r.invoice_id IS NULL OR r.invoice_id IS DISTINCT FROM p_args->>'p_invoice_id'
        OR (r.snapshot->>'paymentMethod'='stripe' AND coalesce(p_args->>'p_payment_id','')='') THEN
        RAISE EXCEPTION 'Invoice completion evidence missing';
      END IF;
      SELECT j INTO prepared FROM public.event_funnel_invoice_preparation p CROSS JOIN LATERAL jsonb_array_elements(p.prepared) j
        WHERE p.tenant_id=r.tenant_id AND p.order_id=r.order_id AND j->>'key'=r.allocation_key;
      IF prepared IS NULL THEN RAISE EXCEPTION 'Original invoice links unavailable'; END IF;
      FOR e IN SELECT value FROM jsonb_array_elements(prepared->'events') LOOP
        FOR booking_value IN SELECT value FROM jsonb_array_elements(e->'bookingIds') LOOP
          SELECT * INTO STRICT a FROM public.event_funnel_order_booking WHERE tenant_id=r.tenant_id AND order_id=r.order_id
            AND booking_source=e->>'bookingSource' AND booking_id=(booking_value#>>'{}')::uuid;
          INSERT INTO public.event_funnel_invoice_booking(invoice_work_id,tenant_id,booking_source,booking_id,amount_minor)
            VALUES(r.id,r.tenant_id,a.booking_source,a.booking_id,a.payable_minor);
        END LOOP;
      END LOOP;
    END IF;
    -- A write marker is released only when the provider definitely did not
    -- receive or accept that write. Anything else stays blocked for review.
    UPDATE public.event_funnel_invoice_work SET status=new_status,invoice_id=coalesce(invoice_id,p_args->>'p_invoice_id'),
      invoice_number=coalesce(invoice_number,p_args->>'p_invoice_number'),payment_id=coalesce(payment_id,p_args->>'p_payment_id'),
      next_attempt_at=CASE WHEN new_status='retry' THEN coalesce((p_args->>'p_next')::timestamptz,clock_timestamp()+interval '5 minutes') END,
      reason_code=p_args->>'p_reason',
      first_reason_code=CASE WHEN new_status='complete' THEN first_reason_code ELSE coalesce(first_reason_code,p_args->>'p_reason') END,
      reason_detail=CASE WHEN new_status<>'complete' THEN left(p_args->>'p_reason_detail',600) END,
      invoice_write_started_at=CASE WHEN invoice_id IS NULL AND (p_args->>'p_rejected_write'='invoice_unsent'
          OR p_args->>'p_rejected_write'='invoice' AND p_args->>'p_reason'='provider_rate_limited')
        THEN NULL ELSE invoice_write_started_at END,
      payment_write_started_at=CASE WHEN payment_id IS NULL AND (p_args->>'p_rejected_write'='payment_unsent'
          OR p_args->>'p_rejected_write'='payment' AND p_args->>'p_reason'='provider_rate_limited')
        THEN NULL ELSE payment_write_started_at END,
      lease_token=NULL,lease_expires_at=NULL WHERE id=r.id;
    UPDATE public.event_invoice_recovery_connection SET lease_token=NULL,lease_expires_at=NULL,
      cooldown_until=CASE WHEN p_args->>'p_cooldown' IS NULL THEN cooldown_until
        ELSE greatest(cooldown_until,(p_args->>'p_cooldown')::timestamptz) END WHERE connection_id=c.connection_id;
    RETURN 'true'::jsonb;
  END IF;
  RAISE EXCEPTION 'Unsupported invoice operation';
END $$;

-- Shared definition of "cancelled": nothing on the order is still booked.
CREATE FUNCTION public.event_funnel_order_fully_cancelled(p_tenant uuid,p_order uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT EXISTS(SELECT 1 FROM public.event_funnel_reversal WHERE tenant_id=p_tenant AND order_id=p_order AND cancelled_at IS NOT NULL)
    AND NOT EXISTS(SELECT 1 FROM public.event_funnel_order_booking a
      WHERE a.tenant_id=p_tenant AND a.order_id=p_order AND (
        a.booking_source='booking' AND EXISTS(SELECT 1 FROM public.booking b WHERE b.tenant_id=p_tenant AND b.id=a.booking_id
          AND coalesce(b.status,'')<>'cancelled')
        OR a.booking_source='complex_event_booking' AND EXISTS(SELECT 1 FROM public.complex_event_booking b
          WHERE b.tenant_id=p_tenant AND b.id=a.booking_id AND coalesce(b.status,'')<>'cancelled')))
$$;

-- Confirmed, payable orders whose invoices are not all issued. Judged from the
-- order itself, so booking rows without a creation time are still found.
CREATE FUNCTION public.event_funnel_invoice_stuck_orders()
RETURNS TABLE(tenant_id uuid,order_id uuid,cancelled boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT o.tenant_id,o.id,public.event_funnel_order_fully_cancelled(o.tenant_id,o.id)
  FROM public.event_funnel_order o
  LEFT JOIN public.event_funnel_delivery d ON d.tenant_id=o.tenant_id AND d.order_id=o.id AND d.kind='invoices'
  WHERE o.state='confirmed' AND o.payable_minor>0 AND d.state IS DISTINCT FROM 'delivered'
    AND (NOT EXISTS(SELECT 1 FROM public.event_funnel_invoice_work w WHERE w.tenant_id=o.tenant_id AND w.order_id=o.id)
      OR EXISTS(SELECT 1 FROM public.event_funnel_invoice_work w WHERE w.tenant_id=o.tenant_id AND w.order_id=o.id
        AND w.status NOT IN ('complete','not_applicable')))
    AND (o.created_at<clock_timestamp()-interval '30 minutes'
      OR EXISTS(SELECT 1 FROM public.event_funnel_invoice_work w WHERE w.tenant_id=o.tenant_id AND w.order_id=o.id
        AND w.status='needs_review'))
$$;

CREATE FUNCTION public.event_funnel_invoice_issues(p_tenant uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT coalesce(jsonb_agg(x.item ORDER BY x.created_at),'[]'::jsonb) FROM (
    SELECT o.created_at,jsonb_build_object('orderId',o.id,'createdAt',o.created_at,'paymentMethod',o.payment_method,
      'payableMinor',o.payable_minor,'currency',o.currency,'cancelled',s.cancelled,
      'purchaser',o.snapshot->'purchaser','payer',o.snapshot#>>'{invoiceCustomer,name}',
      'deliveryState',(SELECT d.state FROM public.event_funnel_delivery d
        WHERE d.tenant_id=o.tenant_id AND d.order_id=o.id AND d.kind='invoices'),
      'invoices',coalesce((SELECT jsonb_agg(jsonb_build_object('id',w.id,'status',w.status,'provider',w.provider,
          'reasonCode',w.reason_code,'firstReasonCode',w.first_reason_code,'detail',w.reason_detail,
          'invoiceNumber',w.invoice_number,
          'retryable',w.status='needs_review' AND w.provider='xero' AND w.invoice_id IS NULL AND w.payment_id IS NULL
            AND w.invoice_write_started_at IS NULL AND w.payment_write_started_at IS NULL
            AND NOT EXISTS(SELECT 1 FROM public.event_funnel_reversal v WHERE v.tenant_id=o.tenant_id
              AND v.order_id=o.id AND v.state<>'released')) ORDER BY w.allocation_key)
        FROM public.event_funnel_invoice_work w WHERE w.tenant_id=o.tenant_id AND w.order_id=o.id),'[]'::jsonb)) item
    FROM public.event_funnel_invoice_stuck_orders() s
    JOIN public.event_funnel_order o ON o.tenant_id=s.tenant_id AND o.id=s.order_id
    WHERE s.tenant_id=p_tenant
    ORDER BY o.created_at LIMIT 200
  ) x
$$;

-- Administrator retry: only work that has never attempted a provider write.
CREATE FUNCTION public.event_funnel_invoice_retry(p_tenant uuid,p_work uuid,p_actor text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE w public.event_funnel_invoice_work; d public.event_funnel_delivery;
BEGIN
  SELECT * INTO w FROM public.event_funnel_invoice_work WHERE tenant_id=p_tenant AND id=p_work;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT * INTO d FROM public.event_funnel_delivery WHERE tenant_id=p_tenant AND order_id=w.order_id AND kind='invoices' FOR UPDATE;
  IF NOT FOUND OR d.state='delivered' OR d.state='running' AND d.lease_until>clock_timestamp() THEN RETURN false; END IF;
  SELECT * INTO w FROM public.event_funnel_invoice_work WHERE id=p_work FOR UPDATE;
  IF w.status<>'needs_review' OR w.provider<>'xero' OR w.invoice_id IS NOT NULL OR w.payment_id IS NOT NULL
    OR w.invoice_write_started_at IS NOT NULL OR w.payment_write_started_at IS NOT NULL
    OR EXISTS(SELECT 1 FROM public.event_funnel_reversal WHERE tenant_id=p_tenant AND order_id=w.order_id AND state<>'released')
    OR NOT EXISTS(SELECT 1 FROM public.event_funnel_order WHERE tenant_id=p_tenant AND id=w.order_id AND state='confirmed') THEN
    RETURN false;
  END IF;
  INSERT INTO public.event_funnel_invoice_recovery_audit(tenant_id,order_id,action,approval,before)
    VALUES(p_tenant,w.order_id,'admin_retry',coalesce(nullif(btrim(p_actor),''),'administrator'),to_jsonb(w)-'snapshot'-'resolved_snapshot');
  UPDATE public.event_funnel_invoice_work SET status='retry',next_attempt_at=clock_timestamp() WHERE id=w.id;
  UPDATE public.event_funnel_delivery SET state='pending',lease_token=NULL,lease_until=NULL,next_attempt_at=clock_timestamp()
    WHERE tenant_id=p_tenant AND order_id=w.order_id AND kind='invoices';
  RETURN true;
END $$;

-- OPERATOR ONLY. Run only after the owner approves the order and Xero has been
-- checked and holds no invoice for it.
CREATE FUNCTION public.event_funnel_invoice_reopen(p_tenant uuid,p_order uuid,p_approval text)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE d public.event_funnel_delivery; reopened integer;
BEGIN
  IF length(btrim(coalesce(p_approval,'')))<10 THEN RAISE EXCEPTION 'Recorded owner approval required'; END IF;
  SELECT * INTO d FROM public.event_funnel_delivery WHERE tenant_id=p_tenant AND order_id=p_order AND kind='invoices' FOR UPDATE;
  IF NOT FOUND OR d.state='delivered' OR d.state='running' AND d.lease_until>clock_timestamp()
    OR NOT EXISTS(SELECT 1 FROM public.event_funnel_order WHERE tenant_id=p_tenant AND id=p_order AND state='confirmed')
    OR EXISTS(SELECT 1 FROM public.event_funnel_reversal WHERE tenant_id=p_tenant AND order_id=p_order AND state<>'released') THEN
    RAISE EXCEPTION 'Order cannot be reopened' USING ERRCODE='PT409';
  END IF;
  PERFORM 1 FROM public.event_funnel_invoice_work WHERE tenant_id=p_tenant AND order_id=p_order FOR UPDATE;
  INSERT INTO public.event_funnel_invoice_recovery_audit(tenant_id,order_id,action,approval,before)
    SELECT p_tenant,p_order,'reopen',p_approval,coalesce(jsonb_agg(to_jsonb(w)-'snapshot'-'resolved_snapshot'),'[]'::jsonb)
    FROM public.event_funnel_invoice_work w WHERE w.tenant_id=p_tenant AND w.order_id=p_order;
  UPDATE public.event_funnel_invoice_work SET status='retry',next_attempt_at=clock_timestamp(),invoice_write_started_at=NULL
    WHERE tenant_id=p_tenant AND order_id=p_order AND status='needs_review' AND provider='xero'
      AND reason_code IN ('invoice_creation_ambiguous','invoice_customer_identity_unverified')
      AND invoice_id IS NULL AND payment_id IS NULL AND payment_write_started_at IS NULL;
  GET DIAGNOSTICS reopened=ROW_COUNT;
  IF reopened=0 THEN RAISE EXCEPTION 'No reopenable invoice on this order' USING ERRCODE='PT409'; END IF;
  UPDATE public.event_funnel_delivery SET state='pending',lease_token=NULL,lease_until=NULL,next_attempt_at=clock_timestamp()
    WHERE tenant_id=p_tenant AND order_id=p_order AND kind='invoices';
  RETURN reopened;
END $$;

-- OPERATOR ONLY. Adds the Stripe-verified charge to a paid card order whose
-- invoices were never prepared, and lets the normal worker prepare them.
CREATE FUNCTION public.event_funnel_invoice_add_charge_evidence(p_tenant uuid,p_order uuid,p_charge jsonb,p_approval text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE o public.event_funnel_order; d public.event_funnel_delivery;
BEGIN
  IF length(btrim(coalesce(p_approval,'')))<10 THEN RAISE EXCEPTION 'Recorded owner approval required'; END IF;
  SELECT * INTO d FROM public.event_funnel_delivery WHERE tenant_id=p_tenant AND order_id=p_order AND kind='invoices' FOR UPDATE;
  IF NOT FOUND OR d.state='delivered' OR d.state='running' AND d.lease_until>clock_timestamp() THEN
    RAISE EXCEPTION 'Invoice delivery is not available for recovery' USING ERRCODE='PT409';
  END IF;
  SELECT * INTO o FROM public.event_funnel_order WHERE tenant_id=p_tenant AND id=p_order FOR UPDATE;
  IF NOT FOUND OR o.state<>'confirmed' OR o.payment_method<>'card' OR o.verified_payment IS NULL
    OR o.verified_payment ? 'capturedCharge'
    OR EXISTS(SELECT 1 FROM public.event_funnel_reversal WHERE tenant_id=p_tenant AND order_id=p_order AND state<>'released') THEN
    RAISE EXCEPTION 'Order cannot accept charge evidence' USING ERRCODE='PT409';
  END IF;
  IF p_charge IS NULL OR jsonb_typeof(p_charge) IS DISTINCT FROM 'object'
    OR (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(p_charge) k)
      IS DISTINCT FROM ARRAY['amountMinor','currency','id','livemode','paidAt']
    OR coalesce(p_charge->>'id' ~ '^ch_[A-Za-z0-9]+$',false) IS NOT TRUE
    OR (p_charge->>'amountMinor')::bigint IS DISTINCT FROM o.payable_minor
    OR p_charge->>'currency' IS DISTINCT FROM o.currency
    OR (p_charge->'livemode') IS DISTINCT FROM to_jsonb(o.snapshot#>>'{paymentAuthority,mode}'='live')
    OR (p_charge->>'paidAt')::timestamptz IS NULL THEN
    RAISE EXCEPTION 'Charge evidence does not match the order' USING ERRCODE='PT409';
  END IF;
  PERFORM 1 FROM public.event_funnel_invoice_work WHERE tenant_id=p_tenant AND order_id=p_order FOR UPDATE;
  IF EXISTS(SELECT 1 FROM public.event_funnel_invoice_work WHERE tenant_id=p_tenant AND order_id=p_order
    AND (status<>'needs_review' OR invoice_id IS NOT NULL OR payment_id IS NOT NULL
      OR invoice_write_started_at IS NOT NULL OR payment_write_started_at IS NOT NULL)) THEN
    RAISE EXCEPTION 'Invoicing already started for this order' USING ERRCODE='PT409';
  END IF;
  INSERT INTO public.event_funnel_invoice_recovery_audit(tenant_id,order_id,action,approval,before)
    VALUES(p_tenant,p_order,'card_evidence',p_approval,jsonb_build_object(
      'verifiedPayment',o.verified_payment,
      'preparation',(SELECT prepared FROM public.event_funnel_invoice_preparation WHERE tenant_id=p_tenant AND order_id=p_order),
      'work',(SELECT coalesce(jsonb_agg(to_jsonb(w)),'[]'::jsonb) FROM public.event_funnel_invoice_work w
        WHERE w.tenant_id=p_tenant AND w.order_id=p_order)));
  DELETE FROM public.event_funnel_invoice_work WHERE tenant_id=p_tenant AND order_id=p_order;
  DELETE FROM public.event_funnel_invoice_preparation WHERE tenant_id=p_tenant AND order_id=p_order;
  PERFORM set_config('event_funnel.charge_evidence_order',p_order::text,true);
  UPDATE public.event_funnel_order SET verified_payment=verified_payment||jsonb_build_object('capturedCharge',p_charge),
    updated_at=clock_timestamp() WHERE tenant_id=p_tenant AND id=p_order;
  PERFORM set_config('event_funnel.charge_evidence_order','',true);
  UPDATE public.event_funnel_delivery SET state='pending',lease_token=NULL,lease_until=NULL,next_attempt_at=clock_timestamp()
    WHERE tenant_id=p_tenant AND order_id=p_order AND kind='invoices';
  RETURN true;
END $$;

-- Funnel bookings are invoiced per order, never through booking recovery, so
-- they must not count as "missing" there; they are checked order by order.
CREATE OR REPLACE FUNCTION public.event_invoice_recovery_health() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE last_success timestamptz; overdue boolean; stuck boolean; missing boolean; source_missing boolean; waiting boolean; src text;
BEGIN
 SELECT last_success_at INTO last_success FROM public.event_invoice_recovery_monitor WHERE singleton;
 SELECT EXISTS(SELECT 1 FROM public.event_invoice_recovery q
   LEFT JOIN public.event_invoice_recovery_connection c ON c.connection_id=q.connection_id
   WHERE q.status IN ('pending','retry') AND q.next_attempt_at<now()-interval '15 minutes'
   AND coalesce(c.cooldown_until,'-infinity')<=now()) INTO overdue;
 SELECT EXISTS(SELECT 1 FROM public.event_invoice_recovery WHERE status='processing'
   AND lease_expires_at<now()-interval '5 minutes') INTO stuck;
 SELECT EXISTS(SELECT 1 FROM public.event_invoice_recovery q JOIN public.event_invoice_recovery_connection c
   ON c.connection_id=q.connection_id WHERE q.status IN ('pending','retry') AND c.cooldown_until>now()) INTO waiting;
 missing:=false;
 FOREACH src IN ARRAY ARRAY['booking','complex_event_booking'] LOOP
   EXECUTE format('SELECT EXISTS(SELECT 1 FROM public.%I b WHERE public.event_invoice_recovery_eligible(to_jsonb(b))
     AND b.created_at<now()-interval ''30 minutes''
     AND NOT EXISTS(SELECT 1 FROM public.event_funnel_order_booking f WHERE f.tenant_id=b.tenant_id
       AND f.booking_source=$1 AND f.booking_id=b.id)
     AND NOT EXISTS(SELECT 1 FROM public.event_invoice_recovery q WHERE q.tenant_id=b.tenant_id
       AND q.source=$1 AND q.booking_group_reference=b.booking_group_reference))',src) INTO source_missing USING src;
   missing:=missing OR source_missing;
 END LOOP;
 -- Cancelled orders await an owner decision and are listed to administrators.
 missing:=missing OR EXISTS(SELECT 1 FROM public.event_funnel_invoice_stuck_orders() WHERE NOT cancelled);
 RETURN jsonb_build_object('healthy',last_success IS NOT NULL AND last_success>now()-interval '15 minutes'
   AND NOT overdue AND NOT stuck AND NOT missing,
   'status',CASE WHEN last_success IS NULL THEN 'never_succeeded'
     WHEN last_success<now()-interval '15 minutes' THEN 'stale'
     WHEN stuck THEN 'stuck' WHEN overdue OR missing THEN 'overdue'
     WHEN waiting THEN 'waiting_provider' ELSE 'healthy' END);
END $$;

REVOKE ALL ON FUNCTION public.event_funnel_order_fully_cancelled(uuid,uuid),public.event_funnel_invoice_stuck_orders(),
  public.event_funnel_invoice_issues(uuid),public.event_funnel_invoice_retry(uuid,uuid,text),
  public.event_funnel_invoice_reopen(uuid,uuid,text),public.event_funnel_invoice_add_charge_evidence(uuid,uuid,jsonb,text)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.event_funnel_invoice_issues(uuid),public.event_funnel_invoice_retry(uuid,uuid,text) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;

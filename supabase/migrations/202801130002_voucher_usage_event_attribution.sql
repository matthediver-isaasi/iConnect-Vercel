-- Populate event_id, event_title, and delegate member_email on voucher_transaction
-- rows written by atomic booking-credit checkouts, unified booking checkouts,
-- booking reversals, event-funnel voucher transitions, and booking cancellation
-- voucher refunds. Preserves existing function signatures and service-role grants.
BEGIN;

CREATE OR REPLACE FUNCTION public.stamp_voucher_transaction_event_attribution(
  p_tenant_id uuid,
  p_booking_reference text,
  p_types text[],
  p_event_id text,
  p_event_title text,
  p_member_id uuid,
  p_member_email text,
  p_event_source text DEFAULT NULL
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_event_id text := nullif(btrim(coalesce(p_event_id, '')), '');
  v_event_uuid uuid;
  v_event_title text := nullif(btrim(coalesce(p_event_title, '')), '');
  v_member_email text := nullif(btrim(coalesce(p_member_email, '')), '');
  v_event_row jsonb;
  v_db_title text;
  v_db_email text;
BEGIN
  IF p_tenant_id IS NULL
     OR nullif(btrim(coalesce(p_booking_reference, '')), '') IS NULL
     OR p_types IS NULL
     OR cardinality(p_types) = 0 THEN
    RETURN;
  END IF;

  IF v_event_id IS NOT NULL
     AND v_event_id ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
    v_event_uuid := v_event_id::uuid;
    IF p_event_source IN ('booking', 'simple', 'event') THEN
      IF to_regclass('public.event') IS NOT NULL THEN
        EXECUTE 'SELECT to_jsonb(e) FROM public.event e WHERE e.id = $1 AND e.tenant_id = $2'
          INTO v_event_row USING v_event_uuid, p_tenant_id;
      END IF;
    ELSIF p_event_source IN ('complex_event_booking', 'complex', 'complex_event') THEN
      IF to_regclass('public.complex_event') IS NOT NULL THEN
        EXECUTE 'SELECT to_jsonb(e) FROM public.complex_event e WHERE e.id = $1 AND e.tenant_id = $2'
          INTO v_event_row USING v_event_uuid, p_tenant_id;
      END IF;
    ELSE
      IF to_regclass('public.event') IS NOT NULL THEN
        EXECUTE 'SELECT to_jsonb(e) FROM public.event e WHERE e.id = $1 AND e.tenant_id = $2'
          INTO v_event_row USING v_event_uuid, p_tenant_id;
      END IF;
      IF v_event_row IS NULL AND to_regclass('public.complex_event') IS NOT NULL THEN
        EXECUTE 'SELECT to_jsonb(e) FROM public.complex_event e WHERE e.id = $1 AND e.tenant_id = $2'
          INTO v_event_row USING v_event_uuid, p_tenant_id;
      END IF;
    END IF;
    v_db_title := nullif(btrim(coalesce(v_event_row->>'title', '')), '');
    IF v_db_title IS NOT NULL THEN
      v_event_title := v_db_title;
    END IF;
  END IF;

  IF p_member_id IS NOT NULL AND to_regclass('public.member') IS NOT NULL THEN
    SELECT nullif(btrim(coalesce(to_jsonb(m)->>'email', '')), '')
      INTO v_db_email
      FROM public.member m
     WHERE m.id = p_member_id AND m.tenant_id = p_tenant_id;
    IF v_db_email IS NOT NULL THEN
      v_member_email := v_db_email;
    END IF;
  END IF;

  UPDATE public.voucher_transaction vt
     SET event_id = coalesce(nullif(btrim(coalesce(vt.event_id, '')), ''), v_event_id),
         event_title = coalesce(nullif(btrim(coalesce(vt.event_title, '')), ''), v_event_title),
         member_email = coalesce(
           nullif(btrim(coalesce(vt.member_email, '')), ''),
           v_member_email,
           (SELECT nullif(btrim(coalesce(to_jsonb(m)->>'email', '')), '')
              FROM public.member m
             WHERE m.id = vt.member_id AND m.tenant_id = p_tenant_id)
         )
   WHERE vt.tenant_id = p_tenant_id
     AND vt.booking_reference = p_booking_reference
     AND vt.type = ANY(p_types)
     AND (
       (nullif(btrim(coalesce(vt.event_id, '')), '') IS NULL AND v_event_id IS NOT NULL)
       OR (nullif(btrim(coalesce(vt.event_title, '')), '') IS NULL AND v_event_title IS NOT NULL)
       OR (nullif(btrim(coalesce(vt.member_email, '')), '') IS NULL AND (v_member_email IS NOT NULL OR vt.member_id IS NOT NULL))
     );
END $$;

REVOKE ALL ON FUNCTION public.stamp_voucher_transaction_event_attribution(uuid, text, text[], text, text, uuid, text, text)
  FROM PUBLIC, anon, authenticated, service_role;

-- 1. Atomic booking-credit finalization
DO $$
DECLARE
  body text;
  anchor text := 'allocation:=public.voucher_credit_transition(p_tenant_id,p_purchase_key,''commit'',NULL);';
  marker text := 'stamp_voucher_transaction_event_attribution(';
BEGIN
  IF to_regprocedure('public.booking_credit_finalize(uuid,text,uuid,uuid,jsonb,jsonb)') IS NULL THEN
    RETURN;
  END IF;
  body := pg_get_functiondef('public.booking_credit_finalize(uuid,text,uuid,uuid,jsonb,jsonb)'::regprocedure);
  IF strpos(body, marker) = 0 THEN
    IF strpos(body, anchor) = 0 THEN
      RAISE EXCEPTION 'booking_credit_finalize voucher transition anchor drift';
    END IF;
    body := replace(
      body,
      anchor,
      anchor || E'\n PERFORM public.stamp_voucher_transaction_event_attribution(p_tenant_id,p_purchase_key,ARRAY[''booking_usage''],p_event_id::text,p_funding->>''eventTitle'',m.id,m.email,a.source);'
    );
    EXECUTE body;
  END IF;
  REVOKE ALL ON FUNCTION public.booking_credit_finalize(uuid,text,uuid,uuid,jsonb,jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.booking_credit_finalize(uuid,text,uuid,uuid,jsonb,jsonb) TO service_role;
END $$;

-- 2. Unified booking finalization core
DO $$
DECLARE
  body text;
  anchor text := 'IF expected>0 THEN allocation:=public.voucher_credit_transition(p_tenant_id,p_purchase_key,''commit'',NULL); END IF;';
  marker text := 'stamp_voucher_transaction_event_attribution(';
BEGIN
  IF to_regprocedure('public.unified_booking_finalize_core(uuid,text,uuid,uuid,jsonb,jsonb)') IS NULL THEN
    RETURN;
  END IF;
  body := pg_get_functiondef('public.unified_booking_finalize_core(uuid,text,uuid,uuid,jsonb,jsonb)'::regprocedure);
  IF strpos(body, marker) = 0 THEN
    IF strpos(body, anchor) = 0 THEN
      RAISE EXCEPTION 'unified_booking_finalize_core voucher transition anchor drift';
    END IF;
    body := replace(
      body,
      anchor,
      'IF expected>0 THEN allocation:=public.voucher_credit_transition(p_tenant_id,p_purchase_key,''commit'',NULL); PERFORM public.stamp_voucher_transaction_event_attribution(p_tenant_id,p_purchase_key,ARRAY[''booking_usage''],p_event_id::text,p_funding->>''eventTitle'',m.id,m.email,a.source); END IF;'
    );
    EXECUTE body;
  END IF;
  REVOKE ALL ON FUNCTION public.unified_booking_finalize_core(uuid,text,uuid,uuid,jsonb,jsonb)
    FROM PUBLIC, anon, authenticated, service_role;
END $$;

-- 3. Atomic booking-credit reversal
DO $$
DECLARE
  body text;
  anchor text := E'PERFORM public.voucher_credit_transition(p_tenant_id,p_purchase_key,''release'',\n   CASE WHEN p_provider_outcome IN (''not_started'',''failed'') THEN ''cancelled'' ELSE p_provider_outcome END);';
  marker text := 'stamp_voucher_transaction_event_attribution(';
BEGIN
  IF to_regprocedure('public.booking_credit_reverse(uuid,text,uuid,text)') IS NULL THEN
    RETURN;
  END IF;
  body := pg_get_functiondef('public.booking_credit_reverse(uuid,text,uuid,text)'::regprocedure);
  IF strpos(body, marker) = 0 THEN
    IF strpos(body, anchor) = 0 THEN
      RAISE EXCEPTION 'booking_credit_reverse voucher transition anchor drift';
    END IF;
    body := replace(
      body,
      anchor,
      anchor || E'\n PERFORM public.stamp_voucher_transaction_event_attribution(p_tenant_id,p_purchase_key,ARRAY[''booking_usage'',''cancellation_refund''],a.event_id::text,a.funding->>''eventTitle'',m.id,m.email,a.source);'
    );
    EXECUTE body;
  END IF;
  REVOKE ALL ON FUNCTION public.booking_credit_reverse(uuid,text,uuid,text) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.booking_credit_reverse(uuid,text,uuid,text) TO service_role;
END $$;

-- 4. Event-funnel voucher transition (stamp single-event allocations + purchaser email)
DO $$
BEGIN
  IF to_regprocedure('public.event_funnel_voucher_transition()') IS NULL THEN
    RETURN;
  END IF;

  CREATE OR REPLACE FUNCTION public.event_funnel_voucher_transition()
  RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $fn$
  DECLARE
    reservation public.event_funnel_voucher_reservation;
    action text;
    v_member_id uuid;
    v_event_id text;
    v_event_kind text;
  BEGIN
    IF NEW.state IS NOT DISTINCT FROM OLD.state OR NEW.state NOT IN ('confirmed','cancelled','failed') THEN RETURN NEW; END IF;
    action := CASE WHEN NEW.state='confirmed' THEN 'commit' ELSE 'release' END;
    IF action='release' AND NEW.verified_payment IS NOT NULL THEN
      RAISE EXCEPTION 'Paid voucher funding cannot be released' USING ERRCODE='PT409';
    END IF;
    SELECT s.member_id INTO v_member_id
      FROM public.event_funnel_session s
     WHERE s.tenant_id = NEW.tenant_id AND s.id = NEW.session_id;
    -- Existing ledger transitions lock purchase identity before voucher rows.
    -- Take all of those identities first, in the same stable voucher order.
    PERFORM pg_advisory_xact_lock(hashtextextended(NEW.tenant_id::text||':'||purchase_key,0))
      FROM public.event_funnel_voucher_reservation
      WHERE tenant_id=NEW.tenant_id AND order_id=NEW.id AND state='held' ORDER BY voucher_id;
    PERFORM 1 FROM public.voucher WHERE tenant_id=NEW.tenant_id AND id IN
      (SELECT voucher_id FROM public.event_funnel_voucher_reservation WHERE tenant_id=NEW.tenant_id AND order_id=NEW.id AND state='held')
      ORDER BY id FOR UPDATE;
    FOR reservation IN SELECT * FROM public.event_funnel_voucher_reservation
      WHERE tenant_id=NEW.tenant_id AND order_id=NEW.id AND state='held' ORDER BY voucher_id LOOP
      PERFORM public.voucher_credit_transition(NEW.tenant_id,reservation.purchase_key,action,
        CASE WHEN action='release' THEN 'cancelled' ELSE NULL END);
      SELECT
        CASE WHEN count(DISTINCT line->>'eventId') = 1 THEN min(line->>'eventId') ELSE NULL END,
        CASE WHEN count(DISTINCT line->>'eventId') = 1 THEN min(line->>'eventKind') ELSE NULL END
      INTO v_event_id, v_event_kind
      FROM jsonb_array_elements(coalesce(NEW.snapshot->'voucherAllocations', '[]'::jsonb)) alloc
      CROSS JOIN LATERAL jsonb_array_elements(coalesce(alloc->'lines', '[]'::jsonb)) part
      JOIN jsonb_array_elements(coalesce(NEW.snapshot->'lines', '[]'::jsonb)) line
        ON line->>'nodeId' = part->>'nodeId' AND line->>'ticketId' = part->>'ticketId'
      WHERE alloc->>'voucherId' = reservation.voucher_id::text
        AND coalesce((part->>'amountMinor')::bigint, 0) > 0
        AND nullif(btrim(coalesce(line->>'eventId', '')), '') IS NOT NULL;
      PERFORM public.stamp_voucher_transaction_event_attribution(
        NEW.tenant_id,
        reservation.purchase_key,
        ARRAY['booking_usage','cancellation_refund'],
        v_event_id,
        NULL,
        v_member_id,
        NEW.snapshot->'purchaser'->>'email',
        v_event_kind
      );
      UPDATE public.event_funnel_voucher_reservation SET state=CASE WHEN action='commit' THEN 'committed' ELSE 'released' END
        WHERE tenant_id=NEW.tenant_id AND order_id=NEW.id AND voucher_id=reservation.voucher_id;
    END LOOP;
    RETURN NEW;
  END $fn$;

  REVOKE ALL ON FUNCTION public.event_funnel_voucher_transition()
    FROM PUBLIC, anon, authenticated, service_role;
END $$;

-- 5. Booking cancellation voucher refunds
DO $$
DECLARE
  body text;
  usage_anchor text := 'min(t.created_at) AS used_at';
  insert_anchor text := E'   INSERT INTO public.voucher_booking_refund(tenant_id,source,booking_id,voucher_id,usage_reference,amount_minor,replacement_voucher_id,result)';
  marker text := 'stamp_voucher_transaction_event_attribution(';
BEGIN
  IF to_regprocedure('public.voucher_credit_refund_booking(uuid,uuid,text,jsonb,jsonb)') IS NULL THEN
    RETURN;
  END IF;
  body := pg_get_functiondef('public.voucher_credit_refund_booking(uuid,uuid,text,jsonb,jsonb)'::regprocedure);
  IF strpos(body, marker) = 0 THEN
    IF strpos(body, usage_anchor) = 0 OR strpos(body, insert_anchor) = 0 THEN
      RAISE EXCEPTION 'voucher_credit_refund_booking anchor drift';
    END IF;
    body := replace(
      body,
      usage_anchor,
      usage_anchor
        || E',\n     (array_agg(t.event_id) FILTER(WHERE nullif(btrim(coalesce(t.event_id,'''')),'''') IS NOT NULL))[1] AS event_id'
        || E',\n     (array_agg(t.event_title) FILTER(WHERE nullif(btrim(coalesce(t.event_title,'''')),'''') IS NOT NULL))[1] AS event_title'
        || E',\n     (array_agg(t.member_email) FILTER(WHERE nullif(btrim(coalesce(t.member_email,'''')),'''') IS NOT NULL))[1] AS member_email'
    );
    body := replace(
      body,
      insert_anchor,
      E'   PERFORM public.stamp_voucher_transaction_event_attribution(p_tenant_id,ref,ARRAY[''cancellation_refund''],coalesce(nullif(btrim(coalesce(b->>''event_id'','''')),''''),usage.event_id),usage.event_title,nullif(b->>''member_id'','''')::uuid,coalesce(usage.member_email,nullif(btrim(coalesce(b->>''attendee_email'','''')),'''')),p_source);\n'
        || insert_anchor
    );
    EXECUTE body;
  END IF;
  REVOKE ALL ON FUNCTION public.voucher_credit_refund_booking(uuid,uuid,text,jsonb,jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.voucher_credit_refund_booking(uuid,uuid,text,jsonb,jsonb) TO service_role;
END $$;

NOTIFY pgrst, 'reload schema';
COMMIT;

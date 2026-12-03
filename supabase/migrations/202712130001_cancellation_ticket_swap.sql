-- Admin "swap ticket" outcome for a pending cancellation request.
--
-- The booking stays confirmed and moves to another ticket of the same event
-- with the same base price. Per-ticket availability is derived from confirmed
-- bookings, so moving the row frees the original place and consumes the target
-- place without touching any counters or running the cancellation pipeline.
-- Shared-checkout (event funnel) and commercial-allocation bookings are out of
-- scope and rejected here as well as in the API.

ALTER TABLE public.booking_cancellation_request
  ADD COLUMN IF NOT EXISTS swap_from_ticket_class_id text,
  ADD COLUMN IF NOT EXISTS swap_from_ticket_class_name text,
  ADD COLUMN IF NOT EXISTS swap_to_ticket_class_id text,
  ADD COLUMN IF NOT EXISTS swap_to_ticket_class_name text,
  ADD COLUMN IF NOT EXISTS swap_eligibility_overridden boolean,
  ADD COLUMN IF NOT EXISTS swap_eligibility_reason text,
  ADD COLUMN IF NOT EXISTS swap_invoice_note_status text,
  ADD COLUMN IF NOT EXISTS swapped_at timestamptz;

-- Base price in minor units; free tickets cost 0. NULL when unknown.
CREATE OR REPLACE FUNCTION public.cancellation_swap_price_minor(p_is_free boolean, p_price numeric)
RETURNS bigint LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN coalesce(p_is_free,false) THEN 0
              WHEN p_price IS NULL THEN NULL
              ELSE round(p_price*100)::bigint END
$$;

CREATE OR REPLACE FUNCTION public.swap_cancellation_request_ticket(
  p_tenant_id uuid,
  p_request_id uuid,
  p_expected_from_ticket text,
  p_target_ticket text,
  p_reviewer text,
  p_review_notes text,
  p_eligibility_overridden boolean,
  p_eligibility_reason text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  r public.booking_cancellation_request%ROWTYPE;
  v_kind text; v_source text;
  v_booking_id uuid; v_event_id uuid; v_status text; v_from text; v_from_name text; v_paid numeric;
  v_from_price bigint; v_to_price bigint; v_to_name text; v_found boolean := false; v_group boolean;
  v_ticket jsonb; v_state jsonb; v_now timestamptz := now();
BEGIN
  IF p_target_ticket IS NULL OR btrim(p_target_ticket) = '' THEN
    RAISE EXCEPTION 'A target ticket is required' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO r FROM public.booking_cancellation_request
    WHERE id = p_request_id AND tenant_id = p_tenant_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Cancellation request not found' USING ERRCODE = 'P0002'; END IF;
  IF r.status IS DISTINCT FROM 'pending' THEN
    RAISE EXCEPTION 'Request has already been %', r.status USING ERRCODE = 'PT409';
  END IF;

  v_source := coalesce(r.booking_source, 'booking');
  v_kind := CASE WHEN v_source = 'complex_event_booking' THEN 'complex' ELSE 'simple' END;

  IF to_regclass('public.event_funnel_order_booking') IS NOT NULL THEN
    IF EXISTS (
      SELECT 1 FROM public.event_funnel_order_booking
    WHERE tenant_id = p_tenant_id AND booking_source = v_source AND booking_id = r.booking_id) THEN
      RAISE EXCEPTION 'Shared checkout bookings cannot be swapped' USING ERRCODE = 'PT409';
    END IF;
  END IF;
  IF to_regclass('public.sales_commercial_allocation_booking') IS NOT NULL THEN
    IF EXISTS (
      SELECT 1 FROM public.sales_commercial_allocation_booking
    WHERE tenant_id = p_tenant_id AND booking_kind = v_kind AND booking_id = r.booking_id) THEN
      RAISE EXCEPTION 'Allocation-backed bookings cannot be swapped' USING ERRCODE = 'PT409';
    END IF;
  END IF;
  IF to_regclass('public.sales_commercial_allocation_invitation') IS NOT NULL THEN
    IF EXISTS (
      SELECT 1 FROM public.sales_commercial_allocation_invitation
    WHERE tenant_id = p_tenant_id AND booking_id = r.booking_id) THEN
      RAISE EXCEPTION 'Allocation-backed bookings cannot be swapped' USING ERRCODE = 'PT409';
    END IF;
  END IF;

  -- Lock order matches ordinary booking updates: booking row, then event.
  IF v_kind = 'simple' THEN
    SELECT id, event_id, status, ticket_class_id, ticket_class_name, ticket_price
      INTO v_booking_id, v_event_id, v_status, v_from, v_from_name, v_paid
      FROM public.booking WHERE id = r.booking_id AND tenant_id = p_tenant_id FOR UPDATE;
  ELSE
    SELECT id, event_id, status, ticket_class_id, ticket_class_name, ticket_price
      INTO v_booking_id, v_event_id, v_status, v_from, v_from_name, v_paid
      FROM public.complex_event_booking WHERE id = r.booking_id AND tenant_id = p_tenant_id FOR UPDATE;
  END IF;
  IF v_booking_id IS NULL THEN RAISE EXCEPTION 'Booking not found' USING ERRCODE = 'P0002'; END IF;
  IF v_status IS DISTINCT FROM 'confirmed' THEN
    RAISE EXCEPTION 'Only confirmed bookings can be swapped' USING ERRCODE = 'PT409';
  END IF;
  IF v_from IS DISTINCT FROM p_expected_from_ticket THEN
    RAISE EXCEPTION 'The booking ticket changed. Reload and try again' USING ERRCODE = 'PT409';
  END IF;
  IF v_from IS NOT DISTINCT FROM p_target_ticket THEN
    RAISE EXCEPTION 'Choose a different ticket' USING ERRCODE = '22023';
  END IF;

  -- Takes the event row lock and the per-ticket advisory lock.
  v_state := public.sales_capacity_state(v_kind, v_event_id, p_target_ticket);

  IF v_kind = 'simple' THEN
    FOR v_ticket IN SELECT tc FROM public.event e CROSS JOIN LATERAL jsonb_array_elements(
        CASE WHEN jsonb_typeof(e.pricing_config->'ticket_classes') = 'array'
          THEN e.pricing_config->'ticket_classes' ELSE '[]'::jsonb END) tc
      WHERE e.id = v_event_id AND e.tenant_id = p_tenant_id LOOP
      IF v_ticket->>'id' = v_from THEN
        v_from_price := public.cancellation_swap_price_minor(
          (v_ticket->>'is_free')::boolean, NULLIF(v_ticket->>'price','')::numeric);
      ELSIF v_ticket->>'id' = p_target_ticket THEN
        v_found := true;
        v_to_name := v_ticket->>'name';
        v_group := coalesce((v_ticket->>'is_group_ticket')::boolean, false);
        v_to_price := public.cancellation_swap_price_minor(
          (v_ticket->>'is_free')::boolean, NULLIF(v_ticket->>'price','')::numeric);
      END IF;
    END LOOP;
  ELSE
    SELECT public.cancellation_swap_price_minor(is_free, price) INTO v_from_price
      FROM public.complex_event_ticket_class
      WHERE complex_event_id = v_event_id AND tenant_id = p_tenant_id AND id::text = v_from;
    SELECT true, name, coalesce(is_group_ticket,false), public.cancellation_swap_price_minor(is_free, price)
      INTO v_found, v_to_name, v_group, v_to_price
      FROM public.complex_event_ticket_class
      WHERE complex_event_id = v_event_id AND tenant_id = p_tenant_id AND id::text = p_target_ticket;
    v_found := coalesce(v_found, false);
  END IF;

  IF NOT v_found THEN RAISE EXCEPTION 'Target ticket not found for this event' USING ERRCODE = 'P0002'; END IF;
  IF v_group THEN RAISE EXCEPTION 'Group tickets cannot be used for a swap' USING ERRCODE = '22023'; END IF;
  -- A deleted original ticket falls back to the recorded booking price.
  v_from_price := coalesce(v_from_price, public.cancellation_swap_price_minor(false, v_paid));
  IF v_from_price IS NULL OR v_to_price IS NULL OR v_from_price <> v_to_price THEN
    RAISE EXCEPTION 'The target ticket must cost the same as the current ticket' USING ERRCODE = '22023';
  END IF;
  IF coalesce((v_state->>'unlimited')::boolean, false) IS NOT TRUE
     AND coalesce((v_state->>'remaining')::integer, 0) < 1 THEN
    RAISE EXCEPTION 'The selected ticket is sold out' USING ERRCODE = '23514';
  END IF;

  IF v_kind = 'simple' THEN
    UPDATE public.booking SET ticket_class_id = p_target_ticket, ticket_class_name = v_to_name
      WHERE id = v_booking_id AND tenant_id = p_tenant_id;
  ELSE
    UPDATE public.complex_event_booking SET ticket_class_id = p_target_ticket, ticket_class_name = v_to_name
      WHERE id = v_booking_id AND tenant_id = p_tenant_id;
  END IF;

  UPDATE public.booking_cancellation_request SET
    status = 'swapped', reviewed_by = p_reviewer, reviewed_at = v_now, review_notes = p_review_notes,
    swap_from_ticket_class_id = v_from, swap_from_ticket_class_name = v_from_name,
    swap_to_ticket_class_id = p_target_ticket, swap_to_ticket_class_name = v_to_name,
    swap_eligibility_overridden = coalesce(p_eligibility_overridden, false),
    swap_eligibility_reason = CASE WHEN coalesce(p_eligibility_overridden,false) THEN p_eligibility_reason END,
    swapped_at = v_now
  WHERE id = r.id;

  RETURN jsonb_build_object('request_id', r.id, 'booking_id', v_booking_id, 'booking_source', v_source,
    'event_id', v_event_id, 'from_ticket_class_id', v_from, 'from_ticket_class_name', v_from_name,
    'to_ticket_class_id', p_target_ticket, 'to_ticket_class_name', v_to_name, 'swapped_at', v_now);
END $$;

REVOKE ALL ON FUNCTION public.swap_cancellation_request_ticket(uuid,uuid,text,text,text,text,boolean,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.cancellation_swap_price_minor(boolean,numeric) FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION public.swap_cancellation_request_ticket(uuid,uuid,text,text,text,text,boolean,text) FROM anon;
    REVOKE ALL ON FUNCTION public.cancellation_swap_price_minor(boolean,numeric) FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON FUNCTION public.swap_cancellation_request_ticket(uuid,uuid,text,text,text,text,boolean,text) FROM authenticated;
    REVOKE ALL ON FUNCTION public.cancellation_swap_price_minor(boolean,numeric) FROM authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public.swap_cancellation_request_ticket(uuid,uuid,text,text,text,text,boolean,text) TO service_role;
    GRANT EXECUTE ON FUNCTION public.cancellation_swap_price_minor(boolean,numeric) TO service_role;
  END IF;
END $$;

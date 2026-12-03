-- Narrow read-only projection for the swap preflight. Funnel link tables stay
-- private: the application must not gain direct SELECT access to them.
CREATE FUNCTION public.cancellation_ticket_swap_purchase_context(
  p_tenant_id uuid,
  p_request_id uuid
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_booking_id uuid;
  v_source text;
  v_kind text;
  v_shared boolean := false;
  v_allocated boolean := false;
BEGIN
  IF p_tenant_id IS NULL OR p_request_id IS NULL THEN
    RAISE EXCEPTION 'Tenant and cancellation request are required' USING ERRCODE = '22023';
  END IF;
  SELECT r.booking_id, coalesce(r.booking_source, 'booking')
    INTO v_booking_id, v_source
    FROM public.booking_cancellation_request r
    WHERE r.tenant_id = p_tenant_id AND r.id = p_request_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Cancellation request not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_source NOT IN ('booking', 'complex_event_booking') THEN
    RAISE EXCEPTION 'Unsupported booking source' USING ERRCODE = '22023';
  END IF;
  v_kind := CASE WHEN v_source = 'complex_event_booking' THEN 'complex' ELSE 'simple' END;

  -- Optional legacy tables must be guarded in separate PL/pgSQL statements:
  -- combining to_regclass and EXISTS in one expression still plans the table.
  IF to_regclass('public.event_funnel_order_booking') IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1 FROM public.event_funnel_order_booking
      WHERE tenant_id = p_tenant_id AND booking_source = v_source AND booking_id = v_booking_id
    ) INTO v_shared;
  END IF;
  IF to_regclass('public.sales_commercial_allocation_booking') IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1 FROM public.sales_commercial_allocation_booking
      WHERE tenant_id = p_tenant_id AND booking_kind = v_kind AND booking_id = v_booking_id
    ) INTO v_allocated;
  END IF;
  IF NOT v_allocated THEN
    IF to_regclass('public.sales_commercial_allocation_invitation') IS NOT NULL THEN
      SELECT EXISTS (
        SELECT 1 FROM public.sales_commercial_allocation_invitation
        WHERE tenant_id = p_tenant_id AND booking_id = v_booking_id
      ) INTO v_allocated;
    END IF;
  END IF;
  RETURN jsonb_build_object('shared_checkout', v_shared, 'sales_allocation', v_allocated);
END $$;

REVOKE ALL ON FUNCTION public.cancellation_ticket_swap_purchase_context(uuid,uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.cancellation_ticket_swap_purchase_context(uuid,uuid) TO service_role;
NOTIFY pgrst, 'reload schema';

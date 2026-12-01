-- Administrative view of every checkout (order) in a funnel journey.
--
-- A journey with mid-journey Checkout steps produces several orders for one
-- session. Cancellation and refund authority is, and remains, per order: each
-- reversal is bound to the order that owns the registration. This read-only,
-- service-only projection lets the admin registration report and cancellation
-- review show all checkouts of a booking, so a reviewer can see which checkout
-- a cancellation affects and that the others stay paid.
--
-- It never exposes payment intents, purchaser details or prepared payloads.
-- Unpaid attempts (failed/cancelled orders) are omitted: they are not orders a
-- customer paid for and cannot be reversed.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE FUNCTION public.event_funnel_session_orders(p_tenant uuid,p_orders uuid[])
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE result jsonb;
BEGIN
  IF p_tenant IS NULL OR p_orders IS NULL OR cardinality(p_orders)>1000
    OR array_position(p_orders,NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'Invalid checkout scope' USING ERRCODE='22023';
  END IF;
  WITH sessions AS (
    SELECT DISTINCT o.session_id FROM public.event_funnel_order o
    WHERE o.tenant_id=p_tenant AND o.id=ANY(p_orders)
  ), listed AS (
    SELECT o.*,row_number() OVER (PARTITION BY o.session_id ORDER BY o.created_at,o.id) AS position,
      count(*) OVER (PARTITION BY o.session_id) AS total
    FROM public.event_funnel_order o JOIN sessions s ON s.session_id=o.session_id
    WHERE o.tenant_id=p_tenant AND o.state NOT IN ('cancelled','failed')
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'orderId',l.id,'sessionId',l.session_id,'position',l.position,'total',l.total,
    'kind',CASE WHEN l.snapshot ? 'stageNodeId' THEN 'stage' ELSE 'final' END,
    'stageName',CASE WHEN l.snapshot ? 'stageNodeId' THEN left((SELECT n->>'name'
      FROM public.event_funnel_version v CROSS JOIN LATERAL jsonb_array_elements(v.graph->'nodes') n
      WHERE v.tenant_id=l.tenant_id AND v.id=l.version_id AND n->>'id'=l.snapshot->>'stageNodeId' LIMIT 1),200) END,
    'state',l.state,'paymentMethod',l.payment_method,'currency',l.currency,'payableMinor',l.payable_minor,
    'createdAt',l.created_at,
    'registrations',(SELECT count(*) FROM public.event_funnel_order_booking b
      WHERE b.tenant_id=l.tenant_id AND b.order_id=l.id),
    'cancelledRegistrations',(SELECT count(DISTINCT (a.value->>'source',a.value->>'id'))
      FROM public.event_funnel_reversal r CROSS JOIN LATERAL jsonb_array_elements(r.allocations) a
      WHERE r.tenant_id=l.tenant_id AND r.order_id=l.id AND r.cancelled_at IS NOT NULL AND r.state<>'released'),
    'openReversals',(SELECT count(*) FROM public.event_funnel_reversal r
      WHERE r.tenant_id=l.tenant_id AND r.order_id=l.id AND r.state NOT IN ('complete','released'))
  ) ORDER BY l.session_id,l.position),'[]'::jsonb) INTO result FROM listed l;
  RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.event_funnel_session_orders(uuid,uuid[]) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.event_funnel_session_orders(uuid,uuid[]) TO service_role;
COMMIT;

-- Mid-journey checkout steps for event funnels (owner-approved, 1 December 2026).
--
-- A funnel may place "checkout_stage" steps before its single final checkout.
-- Each stage pays only for the items reserved since the previous checkout, as
-- its own order with its own payment method, billing details and emails.
--
-- Settlement model: when a stage order is confirmed, its held lines are MOVED
-- from event_funnel_hold into event_funnel_settled_line in the same
-- transaction, and the session returns from confirmed to held with a fresh,
-- fixed reservation timer. Every existing capacity, prepare, finalize, voucher,
-- training and discount reader therefore keeps seeing only the unpaid holds of
-- the current checkout. Settled lines are locked: they cannot be re-held,
-- changed or used as a source switch, but satisfy later prerequisites and the
-- original purchaser requirement of the same journey.
--
-- Single-checkout funnels are unaffected: without `stageNodeId` in an order
-- snapshot no settled line is ever written and every patched branch is
-- equivalent to its previous behaviour.
--
-- Every patch below is applied to the INSTALLED definition and requires an
-- exact, single match, so an unexpected definition aborts the whole migration.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE TABLE public.event_funnel_settled_line(
  tenant_id uuid NOT NULL,
  session_id uuid NOT NULL,
  order_id uuid NOT NULL,
  stage_node_id text NOT NULL,
  node_id text NOT NULL,
  event_kind text NOT NULL CHECK(event_kind IN ('simple','complex')),
  event_id uuid NOT NULL,
  ticket_id text NOT NULL,
  quantity integer NOT NULL CHECK(quantity BETWEEN 1 AND 10000),
  places integer NOT NULL CHECK(places>=quantity),
  price_snapshot jsonb NOT NULL,
  settled_xid bigint NOT NULL DEFAULT txid_current(),
  settled_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(tenant_id,session_id,node_id,ticket_id),
  FOREIGN KEY(tenant_id,session_id) REFERENCES public.event_funnel_session(tenant_id,id),
  FOREIGN KEY(tenant_id,order_id) REFERENCES public.event_funnel_order(tenant_id,id)
);
CREATE INDEX event_funnel_settled_line_order ON public.event_funnel_settled_line(tenant_id,order_id);
ALTER TABLE public.event_funnel_settled_line ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.event_funnel_settled_line FROM PUBLIC,anon,authenticated,service_role;

-- Settled lines are purchase evidence: never edited or removed in place.
CREATE FUNCTION public.event_funnel_settled_line_immutable()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  RAISE EXCEPTION 'Settled checkout lines are immutable' USING ERRCODE='23514';
END $$;
CREATE TRIGGER event_funnel_settled_line_immutable BEFORE UPDATE OR DELETE ON public.event_funnel_settled_line
  FOR EACH ROW EXECUTE FUNCTION public.event_funnel_settled_line_immutable();

-- Application readiness probe: publishing a funnel with mid-journey checkout
-- steps fails closed until this migration is installed.
CREATE FUNCTION public.event_funnel_staged_checkout_ready()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$ SELECT true $$;

-- Exactly-one-match patch helper (transaction-scoped).
CREATE FUNCTION pg_temp.event_funnel_stage_patch(p_fn regprocedure,p_old text,p_new text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE original text:=pg_get_functiondef(p_fn); matches integer;
BEGIN
  matches:=(length(original)-length(replace(original,p_old,'')))/length(p_old);
  IF matches<>1 THEN
    RAISE EXCEPTION 'Unexpected definition of % (% matches)',p_fn,matches;
  END IF;
  EXECUTE replace(original,p_old,p_new);
END $$;

-- 1. Only payment-stage orders are exclusive per session; confirmed stage
--    orders remain as evidence while the journey continues.
DROP INDEX public.event_funnel_one_open_order;
CREATE UNIQUE INDEX event_funnel_one_open_order ON public.event_funnel_order(tenant_id,session_id)
  WHERE state IN ('payable','payment_uncertain','confirming');
-- A normal (unstaged) session still has at most one confirmed order.
CREATE UNIQUE INDEX event_funnel_one_final_order ON public.event_funnel_order(tenant_id,session_id)
  WHERE state='confirmed' AND NOT (snapshot ? 'stageNodeId');

-- 2. Session expiry may restart only inside a stage settlement.
SELECT pg_temp.event_funnel_stage_patch('public.event_funnel_session_identity()'::regprocedure,
$o$    AND OLD.state<>'expired' THEN$o$,
$n$    AND OLD.state<>'expired'
    AND NOT (OLD.state='confirmed' AND NEW.state='held'
      AND NEW.first_reserved_at IS NOT DISTINCT FROM OLD.first_reserved_at
      AND EXISTS(SELECT 1 FROM public.event_funnel_settled_line l WHERE l.tenant_id=NEW.tenant_id
        AND l.session_id=NEW.id AND l.settled_xid=txid_current())) THEN$n$);

-- 3. Preparing a checkout ignores earlier settled stage orders, accepts a
--    settled source line as purchaser evidence and validates the stage step.
SELECT pg_temp.event_funnel_stage_patch('public.event_funnel_prepare_order(uuid,uuid,uuid,text,integer,jsonb)'::regprocedure,
$o$  SELECT * INTO o FROM public.event_funnel_order WHERE tenant_id=p_tenant AND session_id=p_id
    AND state NOT IN ('cancelled','failed') FOR UPDATE;$o$,
$n$  SELECT * INTO o FROM public.event_funnel_order WHERE tenant_id=p_tenant AND session_id=p_id
    AND state NOT IN ('cancelled','failed') AND NOT EXISTS(SELECT 1 FROM public.event_funnel_settled_line l
      WHERE l.tenant_id=p_tenant AND l.order_id=event_funnel_order.id) FOR UPDATE;$n$);
SELECT pg_temp.event_funnel_stage_patch('public.event_funnel_prepare_order(uuid,uuid,uuid,text,integer,jsonb)'::regprocedure,
$o$  IF NOT EXISTS(SELECT 1 FROM public.event_funnel_hold WHERE tenant_id=p_tenant AND session_id=p_id
    AND node_id=g->>'entry' AND price_snapshot->'purchaser'=p_snapshot->'purchaser') THEN$o$,
$n$  IF p_snapshot ? 'stageNodeId' AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(g->'nodes') n
    WHERE n->>'id'=p_snapshot->>'stageNodeId' AND n->>'type'='checkout_stage') THEN
    RAISE EXCEPTION 'Invalid checkout step' USING ERRCODE='22023';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.event_funnel_hold WHERE tenant_id=p_tenant AND session_id=p_id
    AND node_id=g->>'entry' AND price_snapshot->'purchaser'=p_snapshot->'purchaser')
    AND NOT EXISTS(SELECT 1 FROM public.event_funnel_settled_line WHERE tenant_id=p_tenant AND session_id=p_id
    AND node_id=g->>'entry' AND price_snapshot->'purchaser'=p_snapshot->'purchaser') THEN$n$);

-- 4. The current order of a session is never an already settled stage order.
SELECT pg_temp.event_funnel_stage_patch('public.event_funnel_session_order(uuid,uuid,uuid,text)'::regprocedure,
$o$o.state NOT IN ('cancelled','failed')$o$,
$n$o.state NOT IN ('cancelled','failed')
      AND NOT EXISTS(SELECT 1 FROM public.event_funnel_settled_line l WHERE l.tenant_id=o.tenant_id AND l.order_id=o.id)$n$);

-- 5. A held session continuing after a paid stage still expires; only open
--    payment-stage orders protect a session from expiry.
SELECT pg_temp.event_funnel_stage_patch('public.event_funnel_maintenance_before_ticket_routing()'::regprocedure,
$o$    SELECT s.id FROM public.event_funnel_session s WHERE s.state='held' AND s.expires_at<=clock_timestamp()
      AND NOT EXISTS(SELECT 1 FROM public.event_funnel_order o WHERE o.tenant_id=s.tenant_id AND o.session_id=s.id
        AND o.state NOT IN ('cancelled','failed'))$o$,
$n$    SELECT s.id FROM public.event_funnel_session s WHERE s.state='held' AND s.expires_at<=clock_timestamp()
      AND NOT EXISTS(SELECT 1 FROM public.event_funnel_order o WHERE o.tenant_id=s.tenant_id AND o.session_id=s.id
        AND o.state NOT IN ('cancelled','failed') AND NOT EXISTS(SELECT 1 FROM public.event_funnel_settled_line l
          WHERE l.tenant_id=o.tenant_id AND l.order_id=o.id))$n$);

-- 6. Reservations after a paid stage: the settled source satisfies the source
--    requirement, a journey may hold nothing new, and settled lines can never
--    be held again.
SELECT pg_temp.event_funnel_stage_patch('public.event_funnel_replace_holds(uuid,uuid,uuid,text,integer,jsonb,boolean)'::regprocedure,
$o$  IF jsonb_array_length(p_lines) NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'Invalid selection count' USING ERRCODE='22023'; END IF;$o$,
$n$  IF jsonb_array_length(p_lines)>100 OR (jsonb_array_length(p_lines)=0 AND NOT EXISTS(
    SELECT 1 FROM public.event_funnel_settled_line WHERE tenant_id=p_tenant AND session_id=p_id)) THEN
    RAISE EXCEPTION 'Invalid selection count' USING ERRCODE='22023';
  END IF;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_lines) l JOIN public.event_funnel_settled_line x
    ON x.tenant_id=p_tenant AND x.session_id=p_id AND x.node_id=l->>'nodeId') THEN
    RAISE EXCEPTION 'Paid selections cannot be changed' USING ERRCODE='PT409';
  END IF;$n$);
SELECT pg_temp.event_funnel_stage_patch('public.event_funnel_replace_holds(uuid,uuid,uuid,text,integer,jsonb,boolean)'::regprocedure,
$o$  IF NOT source_found THEN RAISE EXCEPTION 'Source selection is required' USING ERRCODE='22023'; END IF;$o$,
$n$  IF NOT source_found AND NOT EXISTS(SELECT 1 FROM public.event_funnel_settled_line WHERE tenant_id=p_tenant
    AND session_id=p_id AND node_id=g->>'entry') THEN
    RAISE EXCEPTION 'Source selection is required' USING ERRCODE='22023';
  END IF;$n$);

-- 7. Journey changes: source-only checkout is unavailable after a paid stage,
--    and expired journeys may keep only the settled source.
SELECT pg_temp.event_funnel_stage_patch('public.event_funnel_apply_journey(uuid,uuid,uuid,text,integer,jsonb,jsonb,text,jsonb,boolean,jsonb)'::regprocedure,
$o$  IF (p_journey->>'checkoutNow')::boolean AND EXISTS ($o$,
$n$  IF (p_journey->>'checkoutNow')::boolean AND EXISTS(SELECT 1 FROM public.event_funnel_settled_line
    WHERE tenant_id=p_tenant AND session_id=p_id) THEN
    RAISE EXCEPTION 'Source-only checkout is unavailable after a completed checkout' USING ERRCODE='PT409';
  END IF;
  IF (p_journey->>'checkoutNow')::boolean AND EXISTS ($n$);
SELECT pg_temp.event_funnel_stage_patch('public.event_funnel_apply_journey(uuid,uuid,uuid,text,integer,jsonb,jsonb,text,jsonb,boolean,jsonb)'::regprocedure,
$o$    IF jsonb_array_length(p_lines) NOT BETWEEN 1 AND 100 OR octet_length(p_lines::text)>262144
      OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(p_lines) l WHERE l->>'nodeId'=g->>'entry')$o$,
$n$    IF jsonb_array_length(p_lines)>100 OR octet_length(p_lines::text)>262144
      OR (NOT EXISTS(SELECT 1 FROM jsonb_array_elements(p_lines) l WHERE l->>'nodeId'=g->>'entry')
        AND NOT EXISTS(SELECT 1 FROM public.event_funnel_settled_line x WHERE x.tenant_id=p_tenant
          AND x.session_id=p_id AND x.node_id=g->>'entry'))$n$);

-- 8. Changing the initial ticket would abandon paid purchases: reject it.
SELECT pg_temp.event_funnel_stage_patch('public.event_funnel_switch_source(uuid,uuid,uuid,text,integer,uuid,text,text,uuid,text,uuid,jsonb,jsonb)'::regprocedure,
$o$  IF old.revision<>p_revision OR old.state NOT IN ('draft','held') OR old.expires_at<=clock_timestamp() THEN$o$,
$n$  IF EXISTS(SELECT 1 FROM public.event_funnel_settled_line WHERE tenant_id=p_tenant AND session_id=p_old) THEN
    RAISE EXCEPTION 'The initial ticket cannot change after a completed checkout' USING ERRCODE='PT409';
  END IF;
  IF old.revision<>p_revision OR old.state NOT IN ('draft','held') OR old.expires_at<=clock_timestamp() THEN$n$);

-- 9. Readers see the paid lines of earlier checkouts alongside current holds.
SELECT pg_temp.event_funnel_stage_patch('public.event_funnel_read_session(uuid,uuid,uuid,text)'::regprocedure,
$o$    'holds',holds,'serverNow',clock_timestamp());$o$,
$n$    'holds',holds,'serverNow',clock_timestamp(),
    'settled',(SELECT coalesce(jsonb_agg(to_jsonb(l)-'tenant_id'-'session_id'-'settled_xid' ORDER BY l.node_id,l.ticket_id),'[]')
      FROM public.event_funnel_settled_line l WHERE l.tenant_id=p_tenant AND l.session_id=p_id));$n$);

-- 10. Finalization: the existing finalizer runs unchanged (all order triggers
--     fire while holds still exist); a confirmed stage order then settles.
ALTER FUNCTION public.event_funnel_finalize_order(uuid,uuid,jsonb) RENAME TO event_funnel_finalize_order_unstaged;
REVOKE ALL ON FUNCTION public.event_funnel_finalize_order_unstaged(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.event_funnel_finalize_order(p_tenant uuid,p_order uuid,p_evidence jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE result jsonb; o public.event_funnel_order; s public.event_funnel_session; g jsonb; moved integer;
BEGIN
  result:=public.event_funnel_finalize_order_unstaged(p_tenant,p_order,p_evidence);
  SELECT * INTO o FROM public.event_funnel_order WHERE tenant_id=p_tenant AND id=p_order;
  IF o.state IS DISTINCT FROM 'confirmed' OR NOT (o.snapshot ? 'stageNodeId')
    OR EXISTS(SELECT 1 FROM public.event_funnel_settled_line WHERE tenant_id=p_tenant AND order_id=o.id) THEN
    RETURN result;
  END IF;
  SELECT * INTO STRICT s FROM public.event_funnel_session WHERE tenant_id=p_tenant AND id=o.session_id FOR UPDATE;
  SELECT graph INTO g FROM public.event_funnel_version WHERE tenant_id=p_tenant AND id=s.version_id;
  IF s.state<>'confirmed' OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(g->'nodes') n
    WHERE n->>'id'=o.snapshot->>'stageNodeId' AND n->>'type'='checkout_stage') THEN
    RAISE EXCEPTION 'Checkout step cannot be settled' USING ERRCODE='PT409';
  END IF;
  INSERT INTO public.event_funnel_settled_line(tenant_id,session_id,order_id,stage_node_id,node_id,event_kind,event_id,
      ticket_id,quantity,places,price_snapshot)
    SELECT h.tenant_id,h.session_id,o.id,o.snapshot->>'stageNodeId',h.node_id,h.event_kind,h.event_id,
      h.ticket_id,h.quantity,h.places,h.price_snapshot
    FROM public.event_funnel_hold h WHERE h.tenant_id=p_tenant AND h.session_id=s.id;
  GET DIAGNOSTICS moved=ROW_COUNT;
  IF moved IS DISTINCT FROM jsonb_array_length(o.snapshot->'lines') THEN
    RAISE EXCEPTION 'Settled lines do not match the order' USING ERRCODE='PT409';
  END IF;
  DELETE FROM public.event_funnel_hold WHERE tenant_id=p_tenant AND session_id=s.id;
  UPDATE public.event_funnel_session SET state='held',revision=revision+1,updated_at=clock_timestamp(),
    expires_at=clock_timestamp()+make_interval(secs=>(g->>'reservationSeconds')::integer)
    WHERE tenant_id=p_tenant AND id=s.id;
  RETURN result;
END $$;

REVOKE ALL ON FUNCTION public.event_funnel_finalize_order(uuid,uuid,jsonb),public.event_funnel_staged_checkout_ready(),
  public.event_funnel_settled_line_immutable() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.event_funnel_finalize_order(uuid,uuid,jsonb),public.event_funnel_staged_checkout_ready() TO service_role;
COMMIT;

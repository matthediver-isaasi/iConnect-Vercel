-- Operator-only safety for separately approved schema rollouts. Installation
-- creates no holds; the operator must supply reviewed, tenant-bound order IDs.
BEGIN;
SET LOCAL lock_timeout='5s';
LOCK TABLE public.event_funnel_order IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE public.event_funnel_order_review_hold (
  tenant_id uuid NOT NULL,
  order_id uuid NOT NULL,
  reason text NOT NULL CHECK (reason='complex_ticket_identity_rollout'),
  snapshot_md5 text NOT NULL CHECK (snapshot_md5 ~ '^[a-f0-9]{32}$'),
  original_next_attempt_at timestamptz NOT NULL,
  held_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  released_at timestamptz,
  release_reason text,
  PRIMARY KEY (tenant_id,order_id),
  FOREIGN KEY (tenant_id,order_id) REFERENCES public.event_funnel_order(tenant_id,id),
  CHECK ((released_at IS NULL AND release_reason IS NULL)
    OR (released_at>=held_at AND release_reason IS NOT NULL AND length(btrim(release_reason))>0))
);
ALTER TABLE public.event_funnel_order_review_hold ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.event_funnel_order_review_hold FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.event_funnel_order_review_hold TO service_role;

CREATE FUNCTION public.guard_event_funnel_order_review_receipt()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF TG_OP='DELETE' THEN
    RAISE EXCEPTION 'Order review receipts cannot be deleted' USING ERRCODE='23514';
  END IF;
  IF ROW(NEW.tenant_id,NEW.order_id,NEW.reason,NEW.snapshot_md5,NEW.original_next_attempt_at,NEW.held_at)
    IS DISTINCT FROM ROW(OLD.tenant_id,OLD.order_id,OLD.reason,OLD.snapshot_md5,OLD.original_next_attempt_at,OLD.held_at)
    OR OLD.released_at IS NOT NULL OR NEW.released_at IS NULL OR NEW.release_reason IS NULL THEN
    RAISE EXCEPTION 'Only a recorded review release is permitted' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_event_funnel_order_review_receipt() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER event_funnel_order_review_receipt_guard
  BEFORE UPDATE OR DELETE ON public.event_funnel_order_review_hold
  FOR EACH ROW EXECUTE FUNCTION public.guard_event_funnel_order_review_receipt();

CREATE FUNCTION public.guard_event_funnel_order_review_hold()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.event_funnel_order_review_hold h
    WHERE h.tenant_id=OLD.tenant_id AND h.order_id=OLD.id AND h.released_at IS NULL) THEN
    -- A finalization RPC is one atomic statement: rejecting the terminal state
    -- also rolls back its booking, session and outbox writes. This covers
    -- browser polling as well as scheduled workers and direct service writers.
    IF NEW.state IS DISTINCT FROM OLD.state THEN
      RAISE EXCEPTION 'Order held for administrator review; do not pay again' USING ERRCODE='PT409';
    END IF;
    -- Finishing an old worker lease must not accidentally requeue this order.
    NEW.next_attempt_at:='infinity'::timestamptz;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_event_funnel_order_review_hold() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER event_funnel_order_review_hold_guard BEFORE UPDATE ON public.event_funnel_order
  FOR EACH ROW EXECUTE FUNCTION public.guard_event_funnel_order_review_hold();
NOTIFY pgrst,'reload schema';
COMMIT;

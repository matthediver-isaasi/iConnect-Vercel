-- Event funnel complimentary membership: report context and administrator revocation.
--
-- The Complimentary Membership report lets an Event Registration Report
-- administrator revoke an unused complimentary membership. Revocation is a
-- withdrawal (reason 'admin_revoked') plus an immutable record of who revoked
-- it, when and why. It never touches a redeemed (consumed) benefit, one held by
-- a membership checkout in progress (reserved), or one already withdrawn.
-- Membership records, payments, invoices and bookings are never changed.
--
-- NOT applied automatically. Requires owner approval under the rollout rules.
-- Requires 202712090001_event_funnel_membership_email_ledger.sql.
--
-- Backout (only while no revocation has been recorded in production):
--   BEGIN;
--   DROP FUNCTION public.event_funnel_membership_revoke(uuid,uuid,uuid,uuid,text,text),
--     public.event_funnel_membership_report(uuid), public.event_funnel_membership_revoke_ready();
--   DROP TABLE public.event_funnel_membership_revocation;
--   DROP FUNCTION public.guard_event_funnel_membership_revocation();
--   ALTER TABLE public.event_funnel_membership_entitlement DROP CONSTRAINT event_funnel_membership_entitlement_withdrawal_reason_check;
--   ALTER TABLE public.event_funnel_membership_entitlement ADD CONSTRAINT event_funnel_membership_entitlement_withdrawal_reason_check
--     CHECK (withdrawal_reason IS NULL OR withdrawal_reason='originating_booking_cancelled');
--   COMMIT;
-- If any revocation exists, keep the table: it is the only record of who revoked.
BEGIN;
SELECT pg_advisory_xact_lock(hashtext('event_funnel_membership_revocation'));

DO $pre$
BEGIN
  IF to_regprocedure('public.event_funnel_membership_revoke_ready()') IS NOT NULL THEN
    RAISE EXCEPTION 'event_funnel_membership_revocation is already installed; do not replay';
  END IF;
  IF to_regprocedure('public.event_funnel_membership_email_ready()') IS NULL THEN
    RAISE EXCEPTION 'Install 202712090001_event_funnel_membership_email_ledger.sql first';
  END IF;
  IF (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid='public.event_funnel_membership_entitlement'::regclass
      AND conname='event_funnel_membership_entitlement_withdrawal_reason_check')
    IS DISTINCT FROM 'CHECK (((withdrawal_reason IS NULL) OR (withdrawal_reason = ''originating_booking_cancelled''::text)))' THEN
    RAISE EXCEPTION 'Unexpected withdrawal reason constraint';
  END IF;
END $pre$;

ALTER TABLE public.event_funnel_membership_entitlement DROP CONSTRAINT event_funnel_membership_entitlement_withdrawal_reason_check;
ALTER TABLE public.event_funnel_membership_entitlement ADD CONSTRAINT event_funnel_membership_entitlement_withdrawal_reason_check
  CHECK (withdrawal_reason IS NULL OR withdrawal_reason IN ('originating_booking_cancelled','admin_revoked'));

CREATE TABLE public.event_funnel_membership_revocation (
  entitlement_id uuid PRIMARY KEY REFERENCES public.event_funnel_membership_entitlement(id),
  tenant_id uuid NOT NULL,
  revoked_by_member uuid,
  revoked_by_tenant_user uuid,
  revoked_by_name text CHECK (revoked_by_name IS NULL OR length(revoked_by_name)<=200),
  reason text NOT NULL CHECK (btrim(reason)<>'' AND length(reason)<=500),
  revoked_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (revoked_by_member IS NOT NULL OR revoked_by_tenant_user IS NOT NULL),
  FOREIGN KEY (tenant_id,entitlement_id) REFERENCES public.event_funnel_membership_entitlement(tenant_id,id)
);
ALTER TABLE public.event_funnel_membership_revocation ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.event_funnel_membership_revocation FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.event_funnel_membership_revocation TO service_role;
CREATE FUNCTION public.guard_event_funnel_membership_revocation() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN RAISE EXCEPTION 'Complimentary membership revocations are immutable' USING ERRCODE='23514'; END $$;
CREATE TRIGGER event_funnel_membership_revocation_immutable BEFORE UPDATE OR DELETE
  ON public.event_funnel_membership_revocation FOR EACH ROW EXECUTE FUNCTION public.guard_event_funnel_membership_revocation();

-- Locks the entitlement row, so it serializes with reservation, consumption,
-- email claims and booking-cancellation withdrawal (each locks it too).
-- Repeating a completed revocation returns the original record.
CREATE FUNCTION public.event_funnel_membership_revoke(p_tenant uuid,p_entitlement uuid,p_member uuid,p_tenant_user uuid,
  p_actor_name text,p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE e public.event_funnel_membership_entitlement%ROWTYPE; r public.event_funnel_membership_revocation%ROWTYPE;
  v_reason text:=btrim(coalesce(p_reason,''));
BEGIN
  IF p_member IS NULL AND p_tenant_user IS NULL THEN
    RAISE EXCEPTION 'An administrator is required to revoke a complimentary membership' USING ERRCODE='22023';
  END IF;
  IF v_reason='' OR length(v_reason)>500 THEN
    RAISE EXCEPTION 'Enter a reason of up to 500 characters' USING ERRCODE='22023';
  END IF;
  SELECT * INTO e FROM public.event_funnel_membership_entitlement WHERE tenant_id=p_tenant AND id=p_entitlement FOR UPDATE;
  IF e.id IS NULL THEN RAISE EXCEPTION 'Complimentary membership not found' USING ERRCODE='P0002'; END IF;
  SELECT * INTO r FROM public.event_funnel_membership_revocation WHERE entitlement_id=e.id;
  IF FOUND THEN
    RETURN jsonb_build_object('state','revoked','revokedAt',r.revoked_at,'alreadyRevoked',true);
  END IF;
  IF EXISTS(SELECT 1 FROM public.event_funnel_membership_consumption c WHERE c.entitlement_id=e.id) THEN
    RAISE EXCEPTION 'This complimentary membership has already been redeemed and cannot be revoked' USING ERRCODE='PT409';
  END IF;
  IF e.withdrawn_at IS NOT NULL THEN
    RAISE EXCEPTION 'This complimentary membership was already withdrawn when its booking was cancelled' USING ERRCODE='PT409';
  END IF;
  IF EXISTS(SELECT 1 FROM public.event_funnel_membership_reservation x WHERE x.entitlement_id=e.id) THEN
    RAISE EXCEPTION 'This complimentary membership is being used by a membership payment in progress and cannot be revoked' USING ERRCODE='PT409';
  END IF;
  INSERT INTO public.event_funnel_membership_revocation(entitlement_id,tenant_id,revoked_by_member,revoked_by_tenant_user,revoked_by_name,reason)
    VALUES(e.id,e.tenant_id,p_member,p_tenant_user,nullif(left(btrim(coalesce(p_actor_name,'')),200),''),v_reason)
    RETURNING * INTO r;
  UPDATE public.event_funnel_membership_entitlement SET withdrawn_at=r.revoked_at,withdrawal_reason='admin_revoked'
    WHERE id=e.id;
  RETURN jsonb_build_object('state','revoked','revokedAt',r.revoked_at,'alreadyRevoked',false);
END $$;

-- Report context: orders are service-inaccessible, so the report reads only
-- what it shows about the awarding booking: when it was ordered, the booker,
-- the event funnel and the events of the qualifying bookings. Bounded.
CREATE FUNCTION public.event_funnel_membership_report(p_tenant uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('entitlementId',x.id,'orderedAt',o.created_at,
      'purchaserEmail',lower(btrim(o.snapshot#>>'{purchaser,email}')),
      'purchaserName',nullif(btrim(concat_ws(' ',o.snapshot#>>'{purchaser,first_name}',o.snapshot#>>'{purchaser,last_name}')),''),
      'funnelName',d.name,
      'events',(SELECT coalesce(jsonb_agg(DISTINCT jsonb_build_object('id',b.event_id,
          'kind',CASE WHEN b.booking_source='complex_event_booking' THEN 'complex' ELSE 'simple' END,
          'title',coalesce(CASE WHEN b.booking_source='complex_event_booking' THEN ce.title ELSE ev.title END,'Untitled event'),
          'startDate',CASE WHEN b.booking_source='complex_event_booking' THEN ce.start_date::text ELSE ev.start_date::text END)),'[]'::jsonb)
        FROM public.event_funnel_order_booking b
        LEFT JOIN public.event ev ON b.booking_source<>'complex_event_booking' AND ev.tenant_id=b.tenant_id AND ev.id=b.event_id
        LEFT JOIN public.complex_event ce ON b.booking_source='complex_event_booking' AND ce.tenant_id=b.tenant_id AND ce.id=b.event_id
        WHERE b.tenant_id=x.tenant_id AND b.order_id=x.order_id
          AND (NOT EXISTS(SELECT 1 FROM jsonb_array_elements_text(x.benefit_snapshot->'qualifyingBookingIds'))
            OR b.booking_id::text IN (SELECT jsonb_array_elements_text(x.benefit_snapshot->'qualifyingBookingIds'))))
    ) ORDER BY x.granted_at DESC,x.id),'[]'::jsonb)
  FROM (SELECT * FROM public.event_funnel_membership_entitlement e WHERE e.tenant_id=p_tenant
    ORDER BY e.granted_at DESC,e.id LIMIT 10000) x
  JOIN public.event_funnel_order o ON o.tenant_id=x.tenant_id AND o.id=x.order_id
  LEFT JOIN public.event_funnel_version v ON v.tenant_id=o.tenant_id AND v.id=o.version_id
  LEFT JOIN public.event_funnel_definition d ON d.tenant_id=v.tenant_id AND d.id=v.definition_id
$$;

CREATE FUNCTION public.event_funnel_membership_revoke_ready() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;

REVOKE ALL ON FUNCTION public.guard_event_funnel_membership_revocation() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.event_funnel_membership_revoke(uuid,uuid,uuid,uuid,text,text),
  public.event_funnel_membership_report(uuid),public.event_funnel_membership_revoke_ready() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.event_funnel_membership_revoke(uuid,uuid,uuid,uuid,text,text),
  public.event_funnel_membership_report(uuid),public.event_funnel_membership_revoke_ready() TO service_role;
COMMIT;

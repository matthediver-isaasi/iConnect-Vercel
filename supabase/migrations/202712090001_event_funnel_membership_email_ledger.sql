-- Event funnel complimentary membership: email ledger for people without a
-- member record.
--
-- A signed-out booker (purchaser mode) or a named attendee with no single
-- matching member record (attendees mode) may accept an INDIVIDUAL tier offer.
-- No member record is created. The benefit is recorded against the booking
-- email; when a membership period for that tier is next created for a member
-- whose email matches, the entry is claimed (bound to that member, once) and
-- consumed exactly like a member-bound benefit. Organisation tiers still need
-- a signed-in member with an organisation.
--
-- Owner decision 2026-12-02: "record a ledger against the email provided so
-- that in the future membership setup can check the ledger".
--
-- NOT applied automatically. Requires owner approval under the rollout rules.
-- Preconditions are checked: every replaced function must still have the
-- exact body installed by 202701270001 (md5 drift guard), and the migration
-- refuses to run twice.
--
-- Backout (only while no email entry exists):
--   BEGIN;
--   DROP FUNCTION public.event_funnel_membership_email_ready(), public.event_funnel_membership_claim_email(uuid,uuid);
--   -- Restore the 7 functions from 202701270001 (CREATE OR REPLACE with their original text).
--   ALTER TABLE public.event_funnel_membership_entitlement DROP CONSTRAINT event_funnel_membership_entitlement_recipient,
--     DROP CONSTRAINT event_funnel_membership_entitlement_claim, DROP COLUMN claimed_at, DROP COLUMN recipient_email;
--   ALTER TABLE public.event_funnel_membership_entitlement ADD CONSTRAINT event_funnel_membership_entitlement_check CHECK
--     ((scope='organization' AND organization_id IS NOT NULL AND member_id IS NULL)
--     OR (scope='member' AND member_id IS NOT NULL AND organization_id IS NULL));
--   COMMIT;
BEGIN;
SELECT pg_advisory_xact_lock(hashtext('event_funnel_membership_email_ledger'));
DO $pre$
DECLARE expected jsonb:='{
  "guard_event_funnel_membership_entitlement":"8034b72c3027d0d18e41531e5cb7799e",
  "event_funnel_membership_reserve":"45333d1332d6f1b5940567461bde3287",
  "event_funnel_membership_grant":"0492a3a18c56944fe0ffe40f22dcc1dc",
  "pending_event_funnel_membership":"4b4b57cfeaf19dadb2719e4af454d9ad",
  "consume_event_funnel_membership_on_creation":"7db3e02b83913e8bd15fddade1aefabe",
  "event_funnel_order_membership_outcome":"c7781a2870355bd9e1b657825694aba9",
  "list_event_funnel_memberships":"87fb4b3dc4c3c4a17091742fbe56ebb8"}'; k text; actual text;
BEGIN
  IF to_regprocedure('public.event_funnel_membership_email_ready()') IS NOT NULL THEN
    RAISE EXCEPTION 'event_funnel_membership_email_ledger is already installed; do not replay';
  END IF;
  FOR k IN SELECT jsonb_object_keys(expected) LOOP
    SELECT md5(p.prosrc) INTO actual FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='public' AND p.proname=k;
    IF actual IS DISTINCT FROM expected->>k THEN
      RAISE EXCEPTION 'Unexpected definition of %: %', k, coalesce(actual,'missing');
    END IF;
  END LOOP;
END $pre$;

ALTER TABLE public.event_funnel_membership_entitlement
  ADD COLUMN recipient_email text CHECK (recipient_email IS NULL
    OR (recipient_email=lower(btrim(recipient_email)) AND recipient_email<>'' AND length(recipient_email)<=320)),
  ADD COLUMN claimed_at timestamptz;
ALTER TABLE public.event_funnel_membership_entitlement DROP CONSTRAINT event_funnel_membership_entitlement_check;
ALTER TABLE public.event_funnel_membership_entitlement
  ADD CONSTRAINT event_funnel_membership_entitlement_recipient CHECK (
    (scope='organization' AND organization_id IS NOT NULL AND member_id IS NULL AND recipient_email IS NULL)
    OR (scope='member' AND organization_id IS NULL AND (member_id IS NOT NULL OR recipient_email IS NOT NULL))),
  -- An email entry is claimed exactly when it is bound to a member.
  ADD CONSTRAINT event_funnel_membership_entitlement_claim CHECK (
    (recipient_email IS NULL AND claimed_at IS NULL)
    OR (recipient_email IS NOT NULL AND (member_id IS NULL)=(claimed_at IS NULL)));
CREATE UNIQUE INDEX event_funnel_membership_email_unique ON public.event_funnel_membership_entitlement
  (tenant_id,order_id,node_id,recipient_email) WHERE recipient_email IS NOT NULL;
CREATE INDEX event_funnel_membership_email_pending ON public.event_funnel_membership_entitlement
  (tenant_id,recipient_email,schedule_id,granted_at) WHERE member_id IS NULL AND withdrawn_at IS NULL;

-- Evidence stays immutable. Permitted changes: one withdrawal of an unconsumed
-- entitlement, and one claim binding an unwithdrawn email entry to the tenant
-- member whose email matches.
CREATE OR REPLACE FUNCTION public.guard_event_funnel_membership_entitlement() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  -- Nested: the consumption table shares this guard and has no withdrawn_at.
  IF TG_TABLE_NAME='event_funnel_membership_entitlement' AND TG_OP='UPDATE' THEN
  IF OLD.withdrawn_at IS NULL AND NEW.withdrawn_at IS NOT NULL
    -- recipient_id is generated (NULL in BEFORE-trigger NEW); its inputs are compared.
    AND (to_jsonb(OLD)-ARRAY['withdrawn_at','withdrawal_reason','withdrawn_by_reversal','recipient_id'])
      =(to_jsonb(NEW)-ARRAY['withdrawn_at','withdrawal_reason','withdrawn_by_reversal','recipient_id'])
    AND NOT EXISTS(SELECT 1 FROM public.event_funnel_membership_consumption c WHERE c.entitlement_id=OLD.id) THEN
    RETURN NEW;
  END IF;
  IF OLD.recipient_email IS NOT NULL AND OLD.member_id IS NULL AND OLD.withdrawn_at IS NULL
    AND NEW.member_id IS NOT NULL AND NEW.claimed_at IS NOT NULL
    AND (to_jsonb(OLD)-ARRAY['member_id','claimed_at','recipient_id'])=(to_jsonb(NEW)-ARRAY['member_id','claimed_at','recipient_id'])
    AND EXISTS(SELECT 1 FROM public.member m WHERE m.tenant_id=OLD.tenant_id AND m.id=NEW.member_id
      AND lower(btrim(m.email))=OLD.recipient_email) THEN
    RETURN NEW;
  END IF;
  END IF;
  RAISE EXCEPTION 'Event booking membership benefit evidence is immutable' USING ERRCODE='23514';
END $$;

-- Binds every unclaimed, unwithdrawn email entry for this member's email.
-- Caller must hold the member row lock. An entry whose order already granted
-- this member directly for the same offer stays unclaimed.
CREATE FUNCTION public.event_funnel_membership_claim_email(p_tenant uuid,p_member uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE v_email text; n integer;
BEGIN
  SELECT lower(btrim(m.email)) INTO v_email FROM public.member m WHERE m.tenant_id=p_tenant AND m.id=p_member;
  IF v_email IS NULL OR v_email='' THEN RETURN 0; END IF;
  UPDATE public.event_funnel_membership_entitlement e SET member_id=p_member,claimed_at=clock_timestamp()
    WHERE e.tenant_id=p_tenant AND e.scope='member' AND e.member_id IS NULL AND e.withdrawn_at IS NULL
      AND e.recipient_email=v_email
      AND NOT EXISTS(SELECT 1 FROM public.event_funnel_membership_entitlement x WHERE x.tenant_id=e.tenant_id
        AND x.order_id=e.order_id AND x.node_id=e.node_id AND x.recipient_id=p_member);
  GET DIAGNOSTICS n=ROW_COUNT;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION public.event_funnel_membership_reserve(p_tenant uuid,p_benefit jsonb,p_scope text,p_recipient uuid,
  p_schedule text,p_quote uuid,p_submission uuid,p_token uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE e public.event_funnel_membership_entitlement%ROWTYPE; r public.event_funnel_membership_reservation%ROWTYPE;
BEGIN
  IF p_scope='organization' THEN
    PERFORM 1 FROM public.organization WHERE tenant_id=p_tenant AND id=p_recipient FOR UPDATE;
  ELSE
    PERFORM 1 FROM public.member WHERE tenant_id=p_tenant AND id=p_recipient FOR UPDATE;
    PERFORM public.event_funnel_membership_claim_email(p_tenant,p_recipient);
  END IF;
  SELECT * INTO e FROM public.event_funnel_membership_entitlement WHERE tenant_id=p_tenant
    AND id::text=p_benefit->>'entitlementId' FOR UPDATE;
  IF e.id IS NULL OR e.scope IS DISTINCT FROM p_scope OR e.recipient_id IS DISTINCT FROM p_recipient
    OR e.schedule_id::text IS DISTINCT FROM p_schedule OR e.schedule_id::text IS DISTINCT FROM p_benefit->>'scheduleId' THEN
    RAISE EXCEPTION 'Event booking membership benefit does not match this checkout; recalculate before payment' USING ERRCODE='22023';
  END IF;
  SELECT * INTO r FROM public.event_funnel_membership_reservation WHERE entitlement_id=e.id;
  IF FOUND THEN
    IF r.payment_quote_id IS NOT DISTINCT FROM p_quote AND r.submission_id IS NOT DISTINCT FROM p_submission
      AND r.fee_token_id IS NOT DISTINCT FROM p_token THEN RETURN; END IF;
    RAISE EXCEPTION 'This event booking membership benefit is reserved by another checkout; resume that checkout' USING ERRCODE='PT409';
  END IF;
  IF e.withdrawn_at IS NOT NULL OR EXISTS(SELECT 1 FROM public.event_funnel_membership_consumption c WHERE c.entitlement_id=e.id) THEN
    RAISE EXCEPTION 'Event booking membership benefit is no longer available; recalculate before payment' USING ERRCODE='PT409';
  END IF;
  INSERT INTO public.event_funnel_membership_reservation(entitlement_id,payment_quote_id,submission_id,fee_token_id)
    VALUES(e.id,p_quote,p_submission,p_token);
END $$;

-- Grant: email recipients (kind 'email') are allowed for individual tiers only.
-- Purchaser mode: only when the session has no member, and only for the
-- purchaser email recorded in the server-built order snapshot. Attendees mode:
-- every linked booking's attendee email must be that email.
CREATE OR REPLACE FUNCTION public.event_funnel_membership_grant() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE m jsonb; rcp jsonb; node jsonb; journey jsonb; session_member uuid; schedule jsonb;
  v_scope text; v_recipient uuid; v_email text; member_row jsonb; booking_ids jsonb; qualifying jsonb; booking text; graph_entry text;
BEGIN
  IF NEW.state IS DISTINCT FROM 'confirmed' OR OLD.state='confirmed' THEN RETURN NEW; END IF;
  IF jsonb_typeof(coalesce(NEW.snapshot->'memberships','[]'::jsonb)) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Invalid membership benefit evidence' USING ERRCODE='22023';
  END IF;
  IF jsonb_array_length(coalesce(NEW.snapshot->'memberships','[]'::jsonb))=0 THEN RETURN NEW; END IF;
  SELECT s.journey,s.member_id INTO journey,session_member FROM public.event_funnel_session s
    WHERE s.tenant_id=NEW.tenant_id AND s.id=NEW.session_id;
  FOR m IN SELECT value FROM jsonb_array_elements(NEW.snapshot->'memberships') LOOP
    SELECT v.graph->>'entry' INTO graph_entry FROM public.event_funnel_version v WHERE v.tenant_id=NEW.tenant_id AND v.id=NEW.version_id;
    node:=NULL;
    SELECT n INTO node FROM public.event_funnel_version v CROSS JOIN LATERAL jsonb_array_elements(v.graph->'nodes') n
      WHERE v.tenant_id=NEW.tenant_id AND v.id=NEW.version_id AND n->>'id'=m->>'nodeId' AND n->>'type'='membership';
    v_scope:=m->>'scope';
    IF node IS NULL OR journey#>>ARRAY['decisions',m->>'nodeId'] IS DISTINCT FROM 'accept'
      OR node#>>'{membership,scheduleId}' IS DISTINCT FROM m->>'scheduleId'
      OR node#>>'{membership,scope}' IS DISTINCT FROM v_scope
      OR node#>>'{membership,recipientMode}' IS DISTINCT FROM m->>'recipientMode'
      OR jsonb_typeof(m->'recipients') IS DISTINCT FROM 'array' OR jsonb_array_length(m->'recipients') NOT BETWEEN 1 AND 1000
      OR jsonb_typeof(m->'qualifyingNodeIds') IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'Invalid membership benefit evidence' USING ERRCODE='22023';
    END IF;
    qualifying:=CASE WHEN jsonb_array_length(coalesce(node->'requires','[]'::jsonb))>0 THEN node->'requires'
      ELSE jsonb_build_array(graph_entry) END;
    IF (SELECT coalesce(jsonb_agg(x ORDER BY x),'[]') FROM jsonb_array_elements_text(m->'qualifyingNodeIds') x)
      IS DISTINCT FROM (SELECT coalesce(jsonb_agg(x ORDER BY x),'[]') FROM jsonb_array_elements_text(qualifying) x) THEN
      RAISE EXCEPTION 'Invalid membership benefit prerequisites' USING ERRCODE='22023';
    END IF;
    SELECT to_jsonb(c) INTO schedule FROM public.membership_tier_config c
      WHERE c.tenant_id=NEW.tenant_id AND c.id=(m->>'scheduleId')::uuid;
    IF schedule IS NULL OR (CASE WHEN schedule->>'structure_scope_type'='member' THEN 'member' ELSE 'organization' END) IS DISTINCT FROM v_scope THEN
      RAISE EXCEPTION 'Membership tier is no longer available' USING ERRCODE='PT409';
    END IF;
    FOR rcp IN SELECT value FROM jsonb_array_elements(m->'recipients') LOOP
      v_recipient:=NULL; v_email:=NULL; booking_ids:=rcp->'bookingIds';
      IF NOT (rcp->>'kind'=v_scope OR (rcp->>'kind'='email' AND v_scope='member'))
        OR jsonb_typeof(booking_ids) IS DISTINCT FROM 'array' OR jsonb_array_length(booking_ids)=0 THEN
        RAISE EXCEPTION 'Invalid membership recipient evidence' USING ERRCODE='22023';
      END IF;
      FOR booking IN SELECT jsonb_array_elements_text(booking_ids) LOOP
        IF NOT EXISTS(SELECT 1 FROM public.event_funnel_order_booking b WHERE b.tenant_id=NEW.tenant_id
          AND b.order_id=NEW.id AND b.booking_id::text=booking AND b.node_id IN (SELECT jsonb_array_elements_text(qualifying))) THEN
          RAISE EXCEPTION 'Membership benefit is not linked to a qualifying booking' USING ERRCODE='22023';
        END IF;
      END LOOP;
      IF rcp->>'kind'='email' THEN
        v_email:=lower(btrim(rcp->>'email'));
        IF v_email IS NULL OR v_email='' OR v_email IS DISTINCT FROM rcp->>'email' THEN
          RAISE EXCEPTION 'Invalid membership recipient email' USING ERRCODE='22023';
        END IF;
        IF m->>'recipientMode'='purchaser' AND (session_member IS NOT NULL
          OR v_email IS DISTINCT FROM lower(btrim(NEW.snapshot#>>'{purchaser,email}'))) THEN
          RAISE EXCEPTION 'Membership recipient is not the purchaser' USING ERRCODE='PT409';
        END IF;
        IF m->>'recipientMode'='attendees' AND EXISTS(
          SELECT 1 FROM jsonb_array_elements_text(booking_ids) bid WHERE NOT EXISTS(
            SELECT 1 FROM jsonb_array_elements(NEW.snapshot->'lines') l CROSS JOIN LATERAL jsonb_array_elements(l->'registrations') r
            WHERE r->>'id'=bid AND lower(btrim(r#>>'{row,attendee_email}'))=v_email)) THEN
          RAISE EXCEPTION 'Membership recipient is not a named attendee' USING ERRCODE='PT409';
        END IF;
      ELSIF v_scope='organization' THEN
        v_recipient:=(rcp->>'id')::uuid;
        SELECT to_jsonb(x) INTO member_row FROM public.member x WHERE x.tenant_id=NEW.tenant_id AND x.id=session_member;
        IF member_row IS NULL OR member_row->>'organization_id' IS DISTINCT FROM v_recipient::text
          OR NOT EXISTS(SELECT 1 FROM public.organization o WHERE o.tenant_id=NEW.tenant_id AND o.id=v_recipient) THEN
          RAISE EXCEPTION 'Membership recipient is not the purchaser''s organisation' USING ERRCODE='PT409';
        END IF;
      ELSE
        v_recipient:=(rcp->>'id')::uuid;
        SELECT to_jsonb(x) INTO member_row FROM public.member x WHERE x.tenant_id=NEW.tenant_id AND x.id=v_recipient;
        IF member_row IS NULL THEN RAISE EXCEPTION 'Membership recipient is unavailable' USING ERRCODE='PT409'; END IF;
        IF m->>'recipientMode'='purchaser' AND v_recipient IS DISTINCT FROM session_member THEN
          RAISE EXCEPTION 'Membership recipient is not the purchaser' USING ERRCODE='PT409';
        END IF;
        IF m->>'recipientMode'='attendees' AND EXISTS(
          SELECT 1 FROM jsonb_array_elements_text(booking_ids) bid WHERE NOT EXISTS(
            SELECT 1 FROM jsonb_array_elements(NEW.snapshot->'lines') l CROSS JOIN LATERAL jsonb_array_elements(l->'registrations') r
            WHERE r->>'id'=bid AND lower(btrim(r#>>'{row,attendee_email}'))=lower(btrim(member_row->>'email')))) THEN
          RAISE EXCEPTION 'Membership recipient is not a named attendee' USING ERRCODE='PT409';
        END IF;
      END IF;
      INSERT INTO public.event_funnel_membership_entitlement(tenant_id,order_id,node_id,schedule_id,scope,organization_id,member_id,
          recipient_email,benefit_snapshot)
        VALUES(NEW.tenant_id,NEW.id,m->>'nodeId',(m->>'scheduleId')::uuid,v_scope,
          CASE WHEN v_scope='organization' THEN v_recipient END,CASE WHEN v_scope='member' THEN v_recipient END,v_email,
          jsonb_build_object('version',1,'source','event_funnel','coverage','next_new_period','periods',1,'baseFeeOnly',true,
            'scope',v_scope,'scheduleId',m->>'scheduleId','scheduleName',schedule->>'name',
            'recipientMode',m->>'recipientMode','orderId',NEW.id,'nodeId',m->>'nodeId',
            'qualifyingNodeIds',qualifying,'qualifyingBookingIds',booking_ids)
          ||CASE WHEN v_email IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('recipientEmail',v_email) END)
        ON CONFLICT DO NOTHING;
    END LOOP;
  END LOOP;
  RETURN NEW;
END $$;

-- Reads include an unclaimed email entry matching the member's email; the
-- claim itself happens only on reservation or period creation.
CREATE OR REPLACE FUNCTION public.pending_event_funnel_membership(p_tenant uuid,p_scope text,p_recipient uuid,p_schedule uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT to_jsonb(e) FROM public.event_funnel_membership_entitlement e
  WHERE e.tenant_id=p_tenant AND e.scope=p_scope AND e.schedule_id=p_schedule
    AND (e.recipient_id=p_recipient OR (p_scope='member' AND e.member_id IS NULL AND e.recipient_email=(
      SELECT lower(btrim(m.email)) FROM public.member m WHERE m.tenant_id=p_tenant AND m.id=p_recipient)))
    AND e.withdrawn_at IS NULL
    AND NOT EXISTS(SELECT 1 FROM public.event_funnel_membership_consumption c WHERE c.entitlement_id=e.id)
  ORDER BY e.granted_at,e.id LIMIT 1
$$;

CREATE OR REPLACE FUNCTION public.consume_event_funnel_membership_on_creation() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
-- to_jsonb renders SQL NULL columns as JSON null; normalize back to SQL NULL.
DECLARE r jsonb:=to_jsonb(NEW); snapshot jsonb:=nullif(to_jsonb(NEW)->'funnel_membership','null'::jsonb);
  v_scope text; v_recipient uuid; e public.event_funnel_membership_entitlement%ROWTYPE; net bigint; vat bigint;
BEGIN
  IF TG_TABLE_NAME='organisation_membership_history' THEN
    v_scope:='organization'; v_recipient:=(r->>'organization_id')::uuid;
    PERFORM 1 FROM public.organization WHERE id=v_recipient AND tenant_id=NEW.tenant_id FOR UPDATE;
  ELSE
    v_scope:='member'; v_recipient:=(r->>'member_id')::uuid;
    PERFORM 1 FROM public.member WHERE id=v_recipient AND tenant_id=NEW.tenant_id FOR UPDATE;
    -- Email-ledger entries for this member's email become theirs now.
    IF v_recipient IS NOT NULL THEN PERFORM public.event_funnel_membership_claim_email(NEW.tenant_id,v_recipient); END IF;
  END IF;
  IF jsonb_typeof(r->'proposal_membership')='object' THEN
    IF snapshot IS NOT NULL THEN
      RAISE EXCEPTION 'Only one complimentary membership benefit can apply to a period' USING ERRCODE='22023';
    END IF;
    RETURN NEW;
  END IF;
  SELECT x.* INTO e FROM public.event_funnel_membership_entitlement x
    WHERE x.tenant_id=NEW.tenant_id AND x.scope=v_scope AND x.recipient_id=v_recipient
      AND x.schedule_id=(r->>'config_id')::uuid AND x.withdrawn_at IS NULL
      AND NOT EXISTS(SELECT 1 FROM public.event_funnel_membership_consumption c WHERE c.entitlement_id=x.id)
    ORDER BY x.granted_at,x.id LIMIT 1 FOR UPDATE;
  IF e.id IS NULL THEN
    IF snapshot IS NOT NULL THEN
      RAISE EXCEPTION 'Event booking membership benefit is no longer available; recalculate before creating membership' USING ERRCODE='PT409';
    END IF;
    RETURN NEW;
  END IF;
  IF snapshot IS NULL OR snapshot->>'entitlementId' IS DISTINCT FROM e.id::text
    OR snapshot->>'scheduleId' IS DISTINCT FROM e.schedule_id::text
    OR snapshot->>'orderId' IS DISTINCT FROM e.order_id::text THEN
    RAISE EXCEPTION 'An available event booking membership benefit must be recalculated before creating this membership' USING ERRCODE='PT409';
  END IF;
  IF jsonb_typeof(snapshot->'originalBaseNetMinor') IS DISTINCT FROM 'number'
    OR jsonb_typeof(snapshot->'originalBaseVatMinor') IS DISTINCT FROM 'number'
    OR NOT (snapshot->>'originalBaseNetMinor' ~ '^[0-9]+$')
    OR NOT (snapshot->>'originalBaseVatMinor' ~ '^[0-9]+$') THEN
    RAISE EXCEPTION 'Original membership fee evidence is invalid' USING ERRCODE='22023';
  END IF;
  net:=(snapshot->>'originalBaseNetMinor')::bigint; vat:=(snapshot->>'originalBaseVatMinor')::bigint;
  IF r->>'billing_agreement_id' IS NOT NULL THEN
    RAISE EXCEPTION 'Existing payment agreements cannot be converted to complimentary coverage; review before creating membership' USING ERRCODE='PT409';
  END IF;
  IF EXISTS(SELECT 1 FROM public.event_funnel_membership_reservation x WHERE x.entitlement_id=e.id AND (
      (x.payment_quote_id IS NOT NULL AND x.payment_quote_id::text IS DISTINCT FROM r->>'membership_payment_quote_id')
      OR (x.submission_id IS NOT NULL AND x.submission_id::text IS DISTINCT FROM snapshot->>'submissionId')
      OR (x.fee_token_id IS NOT NULL AND x.fee_token_id::text IS DISTINCT FROM snapshot->>'feeTokenId'))) THEN
    RAISE EXCEPTION 'This event booking membership benefit is reserved by a payment checkout; resume that checkout' USING ERRCODE='PT409';
  END IF;
  INSERT INTO public.event_funnel_membership_consumption(entitlement_id,tenant_id,history_table,history_id,membership_year,
    original_base_net_minor,original_base_vat_minor)
    VALUES(e.id,NEW.tenant_id,TG_TABLE_NAME,(r->>'id')::uuid,r->>'membership_year',net,vat);
  IF coalesce((r->>'total_with_vat')::numeric,(r->>'final_cost')::numeric)=0 THEN
    -- 'paid' is the legacy access state, not payment evidence: keep receipt
    -- evidence empty and use an explicit non-payment method.
    NEW:=jsonb_populate_record(NEW,jsonb_build_object('payment_status','paid','payment_method','event_funnel_entitlement',
      'paid_at',NULL,'stripe_payment_intent_id',NULL));
  END IF;
  RETURN NEW;
END $$;

-- Cancellation review: email entries report their email and claim state.
CREATE OR REPLACE FUNCTION public.event_funnel_order_membership_outcome(p_tenant uuid,p_order uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',e.id,'scope',e.scope,'scheduleName',e.benefit_snapshot->>'scheduleName',
    'state',CASE WHEN c.entitlement_id IS NOT NULL THEN 'consumed' WHEN e.withdrawn_at IS NOT NULL THEN 'withdrawn'
      WHEN EXISTS(SELECT 1 FROM public.event_funnel_membership_reservation x WHERE x.entitlement_id=e.id) THEN 'reserved' ELSE 'available' END,
    'withdrawnAt',e.withdrawn_at,'consumedAt',c.consumed_at,
    'recipientEmail',e.recipient_email,'claimedAt',e.claimed_at) ORDER BY e.granted_at,e.id),'[]'::jsonb)
  FROM public.event_funnel_membership_entitlement e
  LEFT JOIN public.event_funnel_membership_consumption c ON c.entitlement_id=e.id
  WHERE e.tenant_id=p_tenant AND e.order_id=p_order
$$;

-- Membership screens: include unclaimed email entries for the member's email.
CREATE OR REPLACE FUNCTION public.list_event_funnel_memberships(p_tenant uuid,p_scope text,p_recipient uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',e.id,'scheduleId',e.schedule_id,
    'scheduleName',e.benefit_snapshot->>'scheduleName','grantedAt',e.granted_at,
    'state',CASE WHEN c.entitlement_id IS NOT NULL THEN 'consumed' WHEN e.withdrawn_at IS NOT NULL THEN 'withdrawn'
      WHEN EXISTS(SELECT 1 FROM public.event_funnel_membership_reservation x WHERE x.entitlement_id=e.id) THEN 'reserved' ELSE 'available' END,
    'withdrawnAt',e.withdrawn_at,'recipientEmail',e.recipient_email,
    'consumption',CASE WHEN c.entitlement_id IS NULL THEN NULL ELSE jsonb_build_object('membershipYear',c.membership_year,
      'consumedAt',c.consumed_at,'originalBaseNetMinor',c.original_base_net_minor,'originalBaseVatMinor',c.original_base_vat_minor) END,
    'source',jsonb_build_object('funnelName',d.name,'orderedAt',o.created_at)) ORDER BY e.granted_at,e.id),'[]'::jsonb)
  FROM public.event_funnel_membership_entitlement e
  JOIN public.event_funnel_order o ON o.tenant_id=e.tenant_id AND o.id=e.order_id
  LEFT JOIN public.event_funnel_version v ON v.tenant_id=o.tenant_id AND v.id=o.version_id
  LEFT JOIN public.event_funnel_definition d ON d.tenant_id=v.tenant_id AND d.id=v.definition_id
  LEFT JOIN public.event_funnel_membership_consumption c ON c.entitlement_id=e.id
  WHERE e.tenant_id=p_tenant AND e.scope=p_scope
    AND (e.recipient_id=p_recipient OR (p_scope='member' AND e.member_id IS NULL AND e.recipient_email=(
      SELECT lower(btrim(m.email)) FROM public.member m WHERE m.tenant_id=p_tenant AND m.id=p_recipient)))
$$;

-- Checkout sends email recipients only after this exists.
CREATE FUNCTION public.event_funnel_membership_email_ready() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;

REVOKE ALL ON FUNCTION public.event_funnel_membership_claim_email(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.event_funnel_membership_email_ready() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.event_funnel_membership_email_ready() TO service_role;
COMMIT;

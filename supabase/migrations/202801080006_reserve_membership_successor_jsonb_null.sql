-- Fix JSONB 'null'::jsonb short-circuiting in public.reserve_membership_successor.
-- to_jsonb(row)->'renewal_policy_snapshot' returns JSONB 'null' (not SQL NULL)
-- when the column is NULL, preventing coalesce() from falling back to
-- commitment_snapshot->config or incentive_snapshot->config.

CREATE OR REPLACE FUNCTION public.reserve_membership_successor(
  p_tenant_id uuid,
  p_member_id uuid,
  p_organization_id uuid,
  p_previous_term_id uuid,
  p_start date,
  p_end date,
  p_payment_method text,
  p_origin text,
  p_quote jsonb
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  prior jsonb; owner jsonb; saved public.membership_successor_election%ROWTYPE;
  owner_id uuid := coalesce(p_organization_id,p_member_id);
  owner_column text := CASE WHEN p_organization_id IS NULL THEN 'member_id' ELSE 'organization_id' END;
  history_table text := CASE WHEN p_organization_id IS NULL THEN 'member_membership_history' ELSE 'organisation_membership_history' END;
  anchor date; opens integer; grace integer; conflict_id uuid; policy jsonb;
BEGIN
  IF NOT public.membership_successor_elections_enabled(p_tenant_id) THEN
    RAISE EXCEPTION 'Membership successor elections are not enabled';
  END IF;
  IF p_tenant_id IS NULL OR (p_member_id IS NULL) = (p_organization_id IS NULL)
    OR p_previous_term_id IS NULL OR p_start IS NULL OR p_end IS NULL OR p_end < p_start
    OR p_payment_method NOT IN ('upfront','direct_debit','monthly_card')
    OR p_origin NOT IN ('form','worker') OR jsonb_typeof(p_quote) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Invalid successor reservation';
  END IF;
  -- Same lock as existing rolling quotes/history/agreement guards.
  PERFORM pg_advisory_xact_lock(hashtextextended('rolling:' || p_tenant_id::text || ':' || owner_column || ':' || owner_id::text,0));
  EXECUTE format('SELECT to_jsonb(x) FROM %I x WHERE id=$1 AND tenant_id=$2 FOR UPDATE',
    CASE WHEN p_organization_id IS NULL THEN 'member' ELSE 'organization' END)
    INTO owner USING owner_id,p_tenant_id;
  IF owner IS NULL OR coalesce((owner->>'membership_paused')::boolean,false) THEN
    RAISE EXCEPTION 'Membership owner is unavailable or paused';
  END IF;
  EXECUTE format('SELECT to_jsonb(x) FROM %I x WHERE id=$1 AND tenant_id=$2 AND %I=$3 FOR UPDATE', history_table,owner_column)
    INTO prior USING p_previous_term_id,p_tenant_id,owner_id;

  IF prior->>'term_start_date' IS NULL AND prior IS NOT NULL THEN
    policy := public.form_expiry_only_renewal_policy(prior,p_tenant_id,p_member_id);
    IF p_origin <> 'form' OR p_organization_id IS NOT NULL OR policy IS NULL
      OR (p_quote#>>'{simulation,config,id}' IS DISTINCT FROM policy->>'assigned_config_id'
      AND NOT public.form_expiry_only_mapped_schedule_allowed(p_tenant_id,p_quote))
      OR p_end IS DISTINCT FROM ((p_start + interval '1 year')::date - 1)
      OR EXISTS (SELECT FROM public.member_membership_history h
        WHERE h.tenant_id=p_tenant_id AND h.member_id=p_member_id AND h.id<>p_previous_term_id
          AND coalesce(h.status,'') NOT IN ('cancelled','canceled','void','expired_checkout')
          AND (h.term_start_date IS NULL OR h.term_start_date <= (prior->>'term_end_date')::date))
      OR EXISTS (SELECT FROM public.membership_billing_agreements b
        WHERE b.tenant_id=p_tenant_id AND b.member_id=p_member_id
          AND coalesce(b.status,'') NOT IN ('cancelled','canceled','void','expired_checkout','completed','expired')
          AND b.term_start_date IS DISTINCT FROM p_start)
      THEN RAISE EXCEPTION 'Expiry-only predecessor requires assigned renewal authority without conflicting obligations'; END IF;
  END IF;
  IF prior IS NULL OR (prior->>'term_start_date' IS NULL AND policy IS NULL)

    OR (prior->>'term_end_date')::date + 1 IS DISTINCT FROM p_start
    OR prior->>'status' IN ('cancelled','canceled','void','expired_checkout') THEN
    RAISE EXCEPTION 'Successor does not follow a trusted predecessor';
  END IF;
  SELECT * INTO saved FROM public.membership_successor_election e
    WHERE e.tenant_id=p_tenant_id AND e.term_start_date=p_start AND e.status <> 'released'
    AND ((p_member_id IS NOT NULL AND e.member_id=p_member_id) OR (p_organization_id IS NOT NULL AND e.organization_id=p_organization_id));
  IF FOUND THEN
    IF saved.previous_term_id <> p_previous_term_id OR saved.payment_method <> p_payment_method OR saved.origin <> p_origin THEN
      RAISE EXCEPTION 'The successor is already reserved by another payment arrangement';
    END IF;
    RETURN to_jsonb(saved);
  END IF;
  IF p_origin='form' THEN
    policy := coalesce(
      nullif(policy, 'null'::jsonb),
      nullif(prior->'renewal_policy_snapshot', 'null'::jsonb),
      nullif(prior#>'{commitment_snapshot,config}', 'null'::jsonb),
      nullif(prior#>'{incentive_snapshot,config}', 'null'::jsonb)
    );
    IF policy->>'renewal_open_days' IS NULL OR policy->>'renewal_grace_days' IS NULL THEN
      RAISE EXCEPTION 'Purchased renewal policy is missing';
    END IF;
    opens := (policy->>'renewal_open_days')::integer;
    grace := (policy->>'renewal_grace_days')::integer;
    anchor := CASE WHEN prior->>'term_key' LIKE 'rolling:%' THEN p_start ELSE (prior->>'term_end_date')::date END;
    IF opens NOT BETWEEN 0 AND 366 OR grace NOT BETWEEN 0 AND 366
      OR (now() AT TIME ZONE 'UTC')::date NOT BETWEEN anchor-opens AND anchor+grace THEN
      RAISE EXCEPTION 'Renewal is outside the purchased policy window';
    END IF;
    IF prior->>'billing_agreement_id' IS NULL AND prior->>'payment_status' IS DISTINCT FROM 'paid' THEN
      RAISE EXCEPTION 'The current upfront term is not settled';
    END IF;
  END IF;
  EXECUTE format('SELECT id FROM %I WHERE tenant_id=$1 AND %I=$2 AND term_start_date=$3
    AND status NOT IN (''cancelled'',''canceled'',''void'',''expired_checkout'') LIMIT 1',history_table,owner_column)
    INTO conflict_id USING p_tenant_id,owner_id,p_start;
  IF conflict_id IS NOT NULL THEN RAISE EXCEPTION 'The successor term is already recorded'; END IF;
  EXECUTE format('SELECT id FROM membership_billing_agreements WHERE tenant_id=$1 AND %I=$2
    AND term_start_date=$3 AND status NOT IN (''cancelled'',''expired'',''failed'') LIMIT 1',owner_column)
    INTO conflict_id USING p_tenant_id,owner_id,p_start;
  IF conflict_id IS NOT NULL THEN RAISE EXCEPTION 'A provider agreement already reserves the successor'; END IF;
  SELECT q.id INTO conflict_id FROM public.membership_payment_quote q
    WHERE q.tenant_id=p_tenant_id AND q.cancelled_for_switch_at IS NULL
    AND ((p_organization_id IS NULL AND q.organization_id IS NULL AND q.member_id=p_member_id)
      OR q.organization_id=p_organization_id)
    AND coalesce((q.quote#>>'{simResult,commitment,term_start_date}')::date,
      (q.quote#>>'{simResult,paymentSchedule,term_start_date}')::date,
      (q.quote#>>'{simResult,membershipYear,start}')::date)=p_start LIMIT 1;
  IF conflict_id IS NOT NULL THEN RAISE EXCEPTION 'An upfront checkout already reserves the successor'; END IF;
  INSERT INTO public.membership_successor_election(tenant_id,member_id,organization_id,previous_term_id,
    term_start_date,term_end_date,payment_method,origin,quote)
    VALUES(p_tenant_id,p_member_id,p_organization_id,p_previous_term_id,p_start,p_end,p_payment_method,p_origin,p_quote)
    RETURNING * INTO saved;
  RETURN to_jsonb(saved);
END $function$;

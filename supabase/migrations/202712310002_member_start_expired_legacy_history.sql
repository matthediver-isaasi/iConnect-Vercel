-- Allow Admin Start / Renew for members whose only historical membership row(s)
-- are imported legacy records with payment_status = 'paid', term_end_date < today,
-- and term_start_date IS NULL (e.g. YM imports that only recorded expiry dates).
-- Current, future, unpaid, or missing-end-date rows remain blocked as before.

CREATE OR REPLACE FUNCTION public.member_start_state(p_tenant_id uuid, p_member_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE m jsonb; histories jsonb; agreements jsonb; plans jsonb; quotes jsonb; tokens jsonb; elections jsonb;
  blockers jsonb := '[]'; today date := (now() AT TIME ZONE 'UTC')::date;
BEGIN
  SELECT to_jsonb(t) INTO m FROM member t WHERE tenant_id=p_tenant_id AND id=p_member_id;
  IF m IS NULL THEN RETURN jsonb_build_object('member',null,'blockers','[]'::jsonb); END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY id),'[]') INTO histories FROM member_membership_history t WHERE tenant_id=p_tenant_id AND member_id=p_member_id;
  SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY id),'[]') INTO agreements FROM membership_billing_agreements t WHERE tenant_id=p_tenant_id AND member_id=p_member_id;
  SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY id),'[]') INTO plans FROM membership_payment_plans t WHERE tenant_id=p_tenant_id AND member_id=p_member_id;
  SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY id),'[]') INTO quotes FROM membership_payment_quote t WHERE tenant_id=p_tenant_id AND member_id=p_member_id AND organization_id IS NULL;
  SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY id),'[]') INTO tokens FROM membership_fee_token t WHERE tenant_id=p_tenant_id AND member_id=p_member_id AND organization_id IS NULL;
  SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY id),'[]') INTO elections FROM membership_successor_election t WHERE tenant_id=p_tenant_id AND member_id=p_member_id;
  IF EXISTS (SELECT FROM jsonb_array_elements(histories) h WHERE
    h->>'payment_status' IS DISTINCT FROM 'voided'
    AND (h->>'payment_status' IS DISTINCT FROM 'paid'
      OR h->>'term_end_date' IS NULL
      OR (h->>'term_end_date')::date >= today)) THEN
    blockers := blockers || '"A current, future, unpaid or undated historical purchase requires review. Use amendment/renewal settlement rather than start another purchase."'::jsonb;
  END IF;
  IF EXISTS (SELECT FROM jsonb_array_elements(agreements) a WHERE coalesce(a->>'status','') NOT IN ('cancelled','expired','failed'))
    OR jsonb_array_length(plans)>0 THEN
    blockers := blockers || '"Recurring agreements or payment-plan obligations require finance review; no new recurring consent is inferred."'::jsonb;
  END IF;
  -- Even an expired bearer URL may own an unresolved provider intent. Only
  -- conclusively consumed/cancelled evidence may be ignored.
  IF EXISTS (SELECT FROM jsonb_array_elements(tokens) t WHERE coalesce(t->>'status','') NOT IN ('paid','cancelled')
      OR (t->>'status'='cancelled' AND t->>'stripe_payment_intent_id' IS NOT NULL))
    OR EXISTS (SELECT FROM jsonb_array_elements(quotes) q WHERE NOT EXISTS
      (SELECT FROM jsonb_array_elements(histories) h WHERE h->>'payment_status'='paid'
       AND h->>'stripe_payment_intent_id'=q->>'stripe_payment_intent_id'))
    OR EXISTS (SELECT FROM jsonb_array_elements(elections) e WHERE e->>'status' IS DISTINCT FROM 'released'
      AND (e->>'term_end_date')::date >= today) THEN
    blockers := blockers || '"A payment quote, fee link or successor reservation already owns pending obligations; reconcile it first."'::jsonb;
  END IF;
  RETURN jsonb_build_object('member',m,'blockers',blockers,'fingerprint',
    md5(jsonb_build_array(m,histories,agreements,plans,quotes,tokens,elections)::text));
END $function$;

REVOKE ALL ON FUNCTION public.member_start_state(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.member_start_state(uuid, uuid) TO service_role;

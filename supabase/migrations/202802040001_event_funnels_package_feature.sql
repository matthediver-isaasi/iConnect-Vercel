-- Event Funnels becomes package feature 27, included in Pro.
--
-- Apply before publishing the code that enforces the feature, so Pro
-- organisations never lose funnels. Safe to run again: Pro is changed once
-- only, so a later platform-admin edit is never overwritten.
--
-- Full-access (plan-exempt) arrangements include every feature already and are
-- not touched. No funnel, event, booking or payment row is changed.

BEGIN;
SET LOCAL lock_timeout = '5s';

-- The database's own answer to "may this organisation use funnels?", matching
-- api/_lib/packageGate.js: packages apply only while blocking is on or the
-- organisation is billed, and anything unknown is allowed. (A paused
-- organisation cannot take new bookings at all, so it needs no case here.)
CREATE OR REPLACE FUNCTION public.event_funnel_package_available(p_tenant uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT CASE
    WHEN NOT (
      coalesce((SELECT enabled FROM public.package_enforcement WHERE id), false)
      OR (coalesce((SELECT enabled FROM public.billing_settings WHERE id), false)
        AND EXISTS (SELECT 1 FROM public.tenant_billing b WHERE b.tenant_id = p_tenant))
    ) THEN true
    ELSE coalesce((
      SELECT bool_and(
        (p.is_full_access OR needed = ANY (p.features) OR needed = ANY (coalesce(o.added_features, '{}')))
        AND NOT needed = ANY (coalesce(o.removed_features, '{}')))
      FROM public.tenant t
      JOIN public.plan p ON p.code = coalesce(t.plan_code, 'free')
      LEFT JOIN public.tenant_package_override o ON o.tenant_id = t.id
      CROSS JOIN unnest(ARRAY['event-funnels', 'standard-events']) AS needed
      WHERE t.id = p_tenant
    ), true)
  END
$$;
REVOKE ALL ON FUNCTION public.event_funnel_package_available(uuid)
  FROM PUBLIC, anon, authenticated, service_role;

-- Every new standalone purchase is checked by this one function (the booking
-- and payment record triggers, and the server). Replace it only if it is the
-- version this change was written against.
DO $guard$
DECLARE v_source text;
BEGIN
  SELECT prosrc INTO v_source FROM pg_proc
   WHERE oid = 'public.event_funnel_standalone_offer_allowed(uuid,text,uuid,jsonb)'::regprocedure;
  IF position('event_funnel_package_available' IN v_source) = 0 AND md5(v_source) <> '42601d6018881883138d86b798634b7e' THEN
    RAISE EXCEPTION 'event_funnel_standalone_offer_allowed has changed; review this migration';
  END IF;
END $guard$;

CREATE OR REPLACE FUNCTION public.event_funnel_standalone_offer_allowed(p_tenant uuid,p_kind text,p_event uuid,p_tickets jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE result jsonb; ticket text;
BEGIN
  IF p_tenant IS NULL OR p_event IS NULL OR p_kind IS NULL OR p_kind NOT IN ('simple','complex')
    OR jsonb_typeof(p_tickets) IS DISTINCT FROM 'array' OR jsonb_array_length(p_tickets)>100
    OR EXISTS(SELECT 1 FROM jsonb_array_elements(p_tickets) t WHERE jsonb_typeof(t)<>'string'
      OR length(t#>>'{}') NOT BETWEEN 1 AND 160) THEN
    RAISE EXCEPTION 'Invalid event offer check' USING ERRCODE='22023';
  END IF;
  -- Without the Event Funnels package feature, normal booking behaves as if no
  -- funnel were linked. Saved funnels and links are left untouched.
  IF NOT public.event_funnel_package_available(p_tenant) THEN RETURN true; END IF;
  IF EXISTS(SELECT 1 FROM public.event_funnel_offer_policy p
    JOIN public.event_funnel_entry x ON x.tenant_id=p.tenant_id AND x.version_id=p.version_id
    WHERE p.tenant_id=p_tenant AND p.event_kind=p_kind AND p.event_id=p_event AND p.funnel_only
      AND (jsonb_array_length(p_tickets)=0
        OR EXISTS(SELECT 1 FROM jsonb_array_elements_text(p_tickets) t WHERE p.ticket_ids ? t))) THEN RETURN false; END IF;
  result:=public.event_funnel_resolve_entry(p_tenant,p_kind,p_event,NULL);
  IF result->>'routing'='ticket' AND (SELECT count(DISTINCT t) FROM jsonb_array_elements_text(p_tickets) t)<>1 THEN
    RETURN false;
  END IF;
  FOR ticket IN SELECT jsonb_array_elements_text(p_tickets) LOOP
    result:=public.event_funnel_resolve_entry(p_tenant,p_kind,p_event,ticket);
    IF result->>'active'='true' THEN RETURN false; END IF;
  END LOOP;
  RETURN true;
END $$;

WITH pro AS (
  SELECT code, features FROM public.plan
   WHERE code = 'enterprise' AND NOT is_full_access AND NOT 'event-funnels' = ANY (features)
     AND NOT EXISTS (
       SELECT 1 FROM public.package_audit_log l WHERE l.actor_email = 'migration 202802040001')
   FOR UPDATE
), changed AS (
  UPDATE public.plan p
     SET features = array_append(p.features, 'event-funnels'), revision = p.revision + 1, updated_at = now()
    FROM pro WHERE p.code = pro.code
  RETURNING p.code, pro.features AS old_features, p.features AS new_features
)
INSERT INTO public.package_audit_log (action, plan_code, actor_email, before_state, after_state)
SELECT 'package_saved', code, 'migration 202802040001',
       jsonb_build_object('features', old_features), jsonb_build_object('features', new_features)
  FROM changed;

COMMIT;

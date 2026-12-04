-- Configuration only. No sends, queue rewrites or historical plan backfills.
BEGIN;
ALTER TABLE public.event_email ADD COLUMN ticket_audience jsonb DEFAULT '{"mode":"all","ticket_ids":[]}'::jsonb;

-- Shared SQL admission rule for funnel publication and journal retries. Stable
-- IDs are text: simple events use authored IDs, complex tickets use UUIDs.
CREATE FUNCTION public.event_email_ticket_matches(
  p_email jsonb, p_booking jsonb, p_event uuid, p_complex boolean
) RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE audience jsonb:=p_email->'ticket_audience'; ticket text:=coalesce(p_booking->>'ticket_class_id',p_booking->>'ticketClassId');
BEGIN
  IF audience IS NULL OR audience='null'::jsonb THEN RETURN true; END IF;
  IF jsonb_typeof(audience) IS DISTINCT FROM 'object' THEN RETURN false; END IF;
  IF audience->>'mode'='all' THEN RETURN true; END IF;
  IF audience->>'mode' IS DISTINCT FROM 'selected'
    OR jsonb_typeof(audience->'ticket_ids') IS DISTINCT FROM 'array' THEN RETURN false; END IF;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(audience->'ticket_ids') v
    WHERE jsonb_typeof(v) IS DISTINCT FROM 'string' OR btrim(v#>>'{}')='') THEN RETURN false; END IF;
  IF ticket IS NULL OR NOT (audience->'ticket_ids' @> to_jsonb(ARRAY[ticket])) THEN RETURN false; END IF;
  IF p_complex THEN
    RETURN EXISTS(SELECT 1 FROM public.complex_event_ticket_class t
      JOIN public.complex_event e ON e.id=t.complex_event_id
      WHERE t.complex_event_id=p_event AND t.id::text=ticket
        AND e.tenant_id::text=p_booking->>'tenant_id');
  END IF;
  RETURN EXISTS(SELECT 1 FROM public.event e,
    LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(e.pricing_config::jsonb->'ticket_classes')='array'
      THEN e.pricing_config::jsonb->'ticket_classes' ELSE '[]'::jsonb END) t
    WHERE e.id=p_event AND e.tenant_id::text=p_booking->>'tenant_id' AND t->>'id'=ticket);
END $$;
REVOKE ALL ON FUNCTION public.event_email_ticket_matches(jsonb,jsonb,uuid,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.event_email_ticket_matches(jsonb,jsonb,uuid,boolean) TO service_role;

CREATE FUNCTION public.event_funnel_suppress_ticket_emails(p_tenant uuid,p_order uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE item public.event_funnel_confirmation; booking jsonb; template jsonb;
BEGIN
  FOR item IN SELECT * FROM public.event_funnel_confirmation
    WHERE tenant_id=p_tenant AND order_id=p_order AND state='pending' FOR UPDATE LOOP
    IF item.booking_source NOT IN ('booking','complex_event_booking') THEN RAISE EXCEPTION 'Invalid booking source'; END IF;
    EXECUTE format('SELECT to_jsonb(b) FROM public.%I b WHERE tenant_id=$1 AND id=$2 AND event_id=$3',item.booking_source)
      INTO booking USING p_tenant,item.booking_id,item.event_id;
    SELECT to_jsonb(e) INTO template FROM public.event_email e
      WHERE e.id=item.template_id AND e.event_id=item.event_id AND e.is_enabled=true
        AND e.email_type IN ('confirmation','booking_confirmation')
        AND coalesce(e.is_complex_event,false)=(item.booking_source='complex_event_booking');
    IF booking IS NULL OR template IS NULL OR NOT public.event_email_ticket_matches(
      template,booking,item.event_id,item.booking_source='complex_event_booking') THEN
      UPDATE public.event_funnel_confirmation SET state='cancelled' WHERE id=item.id AND state='pending';
    END IF;
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.event_funnel_suppress_ticket_emails(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

DO $$
DECLARE def text; needle text;
BEGIN
  SELECT pg_get_functiondef('public.event_funnel_confirmation_operation(uuid,uuid,uuid,text,uuid,jsonb)'::regprocedure) INTO def;
  needle:='AND e.email_type IN (''confirmation'',''booking_confirmation'') AND e.is_enabled=true';
  IF position(needle IN def)=0 THEN RAISE EXCEPTION 'Unexpected confirmation audience baseline'; END IF;
  def:=replace(def,needle,needle||' AND public.event_email_ticket_matches(to_jsonb(e),row_data,b.event_id,b.booking_source=''complex_event_booking'')');
  needle:='IF p_action=''read'' THEN';
  IF position(needle IN def)=0 THEN RAISE EXCEPTION 'Unexpected confirmation read baseline'; END IF;
  def:=replace(def,needle,needle||' PERFORM public.event_funnel_suppress_ticket_emails(p_tenant,p_order);');
  -- Pending means never submitted or positively known not submitted. Only
  -- those rows may be suppressed. Delivered/writing/unknown and stored
  -- envelopes/receipt tokens remain immutable.
  needle:='IF c.payload IS NULL THEN';
  IF position(needle IN def)=0 THEN RAISE EXCEPTION 'Unexpected confirmation admission baseline'; END IF;
  def:=replace(def,needle,$patch$
    IF NOT EXISTS(SELECT 1 FROM public.event_email e WHERE e.id=c.template_id AND e.event_id=c.event_id
      AND e.is_enabled=true AND coalesce(e.is_complex_event,false)=(c.booking_source='complex_event_booking')
      AND e.email_type IN ('confirmation','booking_confirmation')
      AND public.event_email_ticket_matches(to_jsonb(e),row_data,c.event_id,c.booking_source='complex_event_booking')) THEN
      UPDATE public.event_funnel_confirmation SET state='cancelled' WHERE id=c.id AND state='pending';
      RETURN jsonb_build_object('status','cancelled');
    END IF;
  $patch$||needle);
  EXECUTE def;

  SELECT pg_get_functiondef('public.event_funnel_integration_operation(uuid,uuid,uuid,text,uuid,jsonb)'::regprocedure) INTO def;
  needle:='IF template IS NULL OR';
  IF position(needle IN def)=0 THEN RAISE EXCEPTION 'Unexpected notification audience baseline'; END IF;
  def:=replace(def,needle,$patch$
    IF template IS NOT NULL AND NOT public.event_email_ticket_matches(template,b,(b->>'event_id')::uuid,
      item.booking_source='complex_event_booking') THEN CONTINUE; END IF;
  $patch$||needle);
  EXECUTE def;
END $$;
COMMIT;

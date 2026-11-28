-- Lets the owner of an event reservation give it up immediately, for example
-- when they confirm leaving checkout. Only reservations that have not started
-- payment can be released: once an order exists (payable or later) the places
-- belong to that order and follow its own payment and recovery rules.
-- Releasing marks the session cancelled; its holds stay as a read-only record
-- and stop counting against capacity (every capacity read only counts held,
-- unexpired or payment-stage sessions). Repeating the call is harmless.
BEGIN;
CREATE FUNCTION public.event_funnel_release_session(
  p_tenant uuid,p_id uuid,p_member uuid,p_capability_hash text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE s public.event_funnel_session; r record;
BEGIN
  s:=public.event_funnel_owned_session(p_tenant,p_id,p_member,p_capability_hash);
  IF s.state='cancelled' THEN RETURN jsonb_build_object('released',true,'state','cancelled'); END IF;
  IF s.state NOT IN ('draft','held','expired') THEN
    RAISE EXCEPTION 'Payment has started for this reservation' USING ERRCODE='PT409';
  END IF;
  -- Same lock order as hold expiry and source switching.
  FOR r IN SELECT DISTINCT event_kind,event_id FROM public.event_funnel_hold WHERE tenant_id=p_tenant AND session_id=p_id
    ORDER BY event_kind,event_id LOOP PERFORM public.event_funnel_lock_event(p_tenant,r.event_kind,r.event_id); END LOOP;
  UPDATE public.event_funnel_session SET state='cancelled',revision=revision+1,updated_at=clock_timestamp()
    WHERE tenant_id=p_tenant AND id=p_id;
  RETURN jsonb_build_object('released',true,'state','cancelled');
END $$;
REVOKE ALL ON FUNCTION public.event_funnel_release_session(uuid,uuid,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.event_funnel_release_session(uuid,uuid,uuid,text) TO service_role;
COMMIT;

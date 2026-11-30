-- Print Stations follow-up: refuse to assign a Print Hub whose access has been
-- revoked, inside the database.
--
-- The admin API already checks for an active print_hub_credential before
-- calling print_station_assign_hub, but that check runs in a separate
-- statement, so a concurrent revoke/unpair could commit between the API check
-- and the RPC. print_hub_revoke_credentials and print_hub_unpair both lock the
-- print_hub row FOR UPDATE before revoking credentials; this RPC takes the
-- same lock first, so checking the credential after acquiring it serialises
-- the two and the assignment always sees the committed revocation.
--
-- Clearing a station's hub (p_hub IS NULL) is unaffected. Requires
-- 202712020001_print_stations.sql. Re-runnable.
BEGIN;

CREATE OR REPLACE FUNCTION public.print_station_assign_hub(p_tenant uuid, p_station uuid, p_hub uuid, p_actor text)
RETURNS public.print_station
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE s public.print_station; prev public.print_station; v_old_hub uuid;
BEGIN
  PERFORM public.print_require_service();
  PERFORM set_config('print.actor', p_actor, true);
  IF p_hub IS NOT NULL THEN
    PERFORM 1 FROM public.print_hub WHERE id = p_hub AND tenant_id = p_tenant FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Print Hub not found' USING ERRCODE = 'P0002'; END IF;
    -- Checked after the hub lock so a concurrent revoke/unpair is serialised.
    IF NOT EXISTS (
      SELECT 1 FROM public.print_hub_credential c
      WHERE c.hub_id = p_hub AND c.tenant_id = p_tenant AND c.revoked_at IS NULL
    ) THEN
      RAISE EXCEPTION 'This Print Hub''s access has been revoked. Pair it again before assigning it to a station.'
        USING ERRCODE = 'PT409';
    END IF;
  END IF;
  SELECT * INTO s FROM public.print_station WHERE id = p_station AND tenant_id = p_tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Print Station not found' USING ERRCODE = 'P0002'; END IF;
  IF s.print_hub_id IS NOT DISTINCT FROM p_hub THEN RETURN s; END IF;
  v_old_hub := s.print_hub_id;
  IF p_hub IS NOT NULL THEN
    SELECT * INTO prev FROM public.print_station WHERE tenant_id = p_tenant AND print_hub_id = p_hub AND id <> s.id FOR UPDATE;
    IF FOUND THEN
      UPDATE public.print_station SET print_hub_id = NULL, updated_by = p_actor, updated_at = now() WHERE id = prev.id;
      PERFORM public.print_station_retarget_jobs(prev.id, NULL);
    END IF;
  END IF;
  UPDATE public.print_station SET print_hub_id = p_hub, updated_by = p_actor, updated_at = now() WHERE id = s.id RETURNING * INTO s;
  PERFORM public.print_station_retarget_jobs(s.id, p_hub);
  PERFORM public.print_audit(p_tenant,
    CASE WHEN p_hub IS NULL THEN 'hub.unassigned' WHEN prev.id IS NOT NULL THEN 'hub.reassigned' ELSE 'hub.assigned' END,
    p_actor, coalesce(p_hub, v_old_hub), s.id, NULL, s.event_type, s.event_id,
    jsonb_build_object('previous_hub_id', v_old_hub, 'from_station_id', prev.id, 'from_event_id', prev.event_id, 'from_event_type', prev.event_type));
  RETURN s;
END $$;

REVOKE ALL ON FUNCTION public.print_station_assign_hub(uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated, print_hub;
GRANT EXECUTE ON FUNCTION public.print_station_assign_hub(uuid, uuid, uuid, text) TO service_role;

COMMIT;

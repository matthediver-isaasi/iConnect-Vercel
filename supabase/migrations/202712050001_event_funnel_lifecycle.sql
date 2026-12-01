-- Library-only archival. No routing, publication, session or payment changes.
-- Install separately with owner approval; requires the installed step-block schema.
BEGIN;
ALTER TABLE public.event_funnel_definition ADD COLUMN archived_at timestamptz;

CREATE FUNCTION public.event_funnel_delete_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF OLD.published_version_id IS NOT NULL OR EXISTS (
    SELECT 1 FROM public.event_funnel_version WHERE tenant_id=OLD.tenant_id AND definition_id=OLD.id
  ) THEN
    RAISE EXCEPTION 'This funnel has published history. Archive it instead.' USING ERRCODE='PT409';
  END IF;
  IF EXISTS (SELECT 1 FROM public.event_funnel_event_link
      WHERE tenant_id=OLD.tenant_id AND definition_id=OLD.id) THEN
    RAISE EXCEPTION 'This funnel is linked to an event. Remove the link or archive it instead.' USING ERRCODE='PT409';
  END IF;
  IF EXISTS (SELECT 1 FROM public.event_funnel_definition d
      WHERE d.tenant_id=OLD.tenant_id AND d.id<>OLD.id
        AND OLD.id=ANY(public.event_funnel_graph_links(d.graph)))
    OR EXISTS (SELECT 1 FROM public.event_funnel_version v
      WHERE v.tenant_id=OLD.tenant_id AND
        (OLD.id=ANY(public.event_funnel_graph_links(v.authored_graph))
          OR v.block_revisions ? OLD.id::text)) THEN
    RAISE EXCEPTION 'This step block is referenced by a funnel. Archive it instead.' USING ERRCODE='PT409';
  END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER event_funnel_delete_guard BEFORE DELETE ON public.event_funnel_definition
FOR EACH ROW EXECUTE FUNCTION public.event_funnel_delete_guard();

CREATE FUNCTION public.event_funnel_lifecycle(
  p_tenant uuid,p_id uuid,p_actor text,p_expected_revision integer,p_action text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE d public.event_funnel_definition;
BEGIN
  IF p_tenant IS NULL OR p_id IS NULL OR NOT coalesce(public.event_funnel_actor_ok(p_actor),false)
    OR p_expected_revision IS NULL OR p_expected_revision<1
    OR p_action IS NULL OR p_action NOT IN ('archive','restore','delete') THEN
    RAISE EXCEPTION 'Invalid funnel lifecycle request' USING ERRCODE='22023';
  END IF;
  -- Same publication lock as event links and group assignment; row locks also
  -- serialize saves and the block-link guard's FOR SHARE reference checks.
  PERFORM pg_advisory_xact_lock(hashtextextended('event-funnel-publish:'||p_tenant::text,0));
  SELECT * INTO d FROM public.event_funnel_definition
    WHERE tenant_id=p_tenant AND id=p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Definition not found' USING ERRCODE='PT404'; END IF;
  IF d.revision<>p_expected_revision THEN
    RAISE EXCEPTION 'This definition changed. Reload it before trying again.' USING ERRCODE='PT409';
  END IF;
  IF p_action='delete' THEN
    -- The trigger protects direct deletes too. FKs retain all purchase history,
    -- while collection membership (organisation only) cascades automatically.
    DELETE FROM public.event_funnel_definition WHERE tenant_id=p_tenant AND id=p_id;
    RETURN jsonb_build_object('id',p_id,'deleted',true);
  END IF;
  UPDATE public.event_funnel_definition
    SET archived_at=CASE WHEN p_action='archive' THEN coalesce(archived_at,clock_timestamp()) ELSE NULL END,
      revision=revision+1,updated_at=clock_timestamp(),updated_by=p_actor
    WHERE tenant_id=p_tenant AND id=p_id RETURNING * INTO d;
  RETURN to_jsonb(d);
END $$;
REVOKE ALL ON FUNCTION public.event_funnel_delete_guard() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.event_funnel_lifecycle(uuid,uuid,text,integer,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.event_funnel_lifecycle(uuid,uuid,text,integer,text) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;

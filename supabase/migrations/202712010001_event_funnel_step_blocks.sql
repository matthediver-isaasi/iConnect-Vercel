-- Reusable funnel step blocks. Additive. INSTALL ONLY WITH NEW OWNER APPROVAL.
-- Does not activate purchasing, workers, or any new event.
--
-- * A definition is a normal funnel or a step block (graph.kind='block').
--   Blocks are never entry-routed: no entry, ticket entry, event link, Funnel
--   Group membership or purchaser session may refer to them.
-- * A funnel may contain "Go to step block" link nodes in its authored
--   (draft) graph. The application expands them server-side; a published
--   version stores the expanded, ordinary version-one graph plus the authored
--   graph and the block revisions it was expanded from.
-- * Publishing a block republishes every currently published funnel that
--   links to it from the retained authored graph, all or nothing, without
--   touching any funnel's unpublished draft.
BEGIN;
ALTER TABLE public.event_funnel_definition ADD COLUMN kind text NOT NULL
  GENERATED ALWAYS AS (CASE WHEN graph->>'kind'='block' THEN 'block' ELSE 'funnel' END) STORED;
ALTER TABLE public.event_funnel_version
  ADD COLUMN authored_graph jsonb CHECK (authored_graph IS NULL OR jsonb_typeof(authored_graph)='object'),
  ADD COLUMN block_revisions jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(block_revisions)='object');
-- A cascade republishes the same authored revision with new block content.
DO $drop$
DECLARE name text;
BEGIN
  SELECT c.conname INTO name FROM pg_constraint c
    WHERE c.conrelid='public.event_funnel_version'::regclass AND c.contype='u'
      AND (SELECT array_agg(a.attname::text ORDER BY k.ord) FROM unnest(c.conkey) WITH ORDINALITY k(attnum,ord)
        JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.attnum)
        =ARRAY['tenant_id','definition_id','definition_revision'];
  IF name IS NULL THEN RAISE EXCEPTION 'Unexpected funnel version prerequisite'; END IF;
  EXECUTE format('ALTER TABLE public.event_funnel_version DROP CONSTRAINT %I',name);
END $drop$;
CREATE UNIQUE INDEX event_funnel_version_revision_blocks
  ON public.event_funnel_version(tenant_id,definition_id,definition_revision,block_revisions);

-- Distinct block IDs referenced by link nodes. Malformed IDs are rejected.
CREATE FUNCTION public.event_funnel_graph_links(p_graph jsonb) RETURNS uuid[]
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,public AS $$
DECLARE ids uuid[]:='{}'; n jsonb;
BEGIN
  IF p_graph IS NULL OR jsonb_typeof(p_graph->'nodes') IS DISTINCT FROM 'array' THEN RETURN ids; END IF;
  FOR n IN SELECT value FROM jsonb_array_elements(p_graph->'nodes') WHERE value->>'type'='link' LOOP
    IF coalesce(n->>'blockId','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RAISE EXCEPTION 'This step block link is invalid.' USING ERRCODE='22023';
    END IF;
    IF NOT (n->>'blockId')::uuid = ANY(ids) THEN ids:=ids||(n->>'blockId')::uuid; END IF;
  END LOOP;
  RETURN ids;
END $$;

-- Definitions that link to a block, from their draft or current publication.
CREATE FUNCTION public.event_funnel_block_linked(p_tenant uuid,p_block uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT EXISTS(SELECT 1 FROM public.event_funnel_definition d WHERE d.tenant_id=p_tenant AND d.id<>p_block
      AND p_block=ANY(public.event_funnel_graph_links(d.graph)))
    OR EXISTS(SELECT 1 FROM public.event_funnel_definition d JOIN public.event_funnel_version v
      ON v.tenant_id=d.tenant_id AND v.id=d.published_version_id
      WHERE d.tenant_id=p_tenant AND d.id<>p_block AND v.authored_graph IS NOT NULL
        AND p_block=ANY(public.event_funnel_graph_links(v.authored_graph)))
$$;

CREATE FUNCTION public.event_funnel_definition_block_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE target uuid; target_graph jsonb;
BEGIN
  IF TG_OP='DELETE' THEN
    IF OLD.graph->>'kind'='block' AND public.event_funnel_block_linked(OLD.tenant_id,OLD.id) THEN
      RAISE EXCEPTION 'This step block is used by another funnel. Remove it from those funnels before deleting it.' USING ERRCODE='PT409';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP='INSERT' OR NEW.graph IS DISTINCT FROM OLD.graph THEN
    FOREACH target IN ARRAY public.event_funnel_graph_links(NEW.graph) LOOP
      IF NEW.graph->>'kind'='block' THEN
        RAISE EXCEPTION 'This step block cannot contain another step block.' USING ERRCODE='22023';
      END IF;
      SELECT graph INTO target_graph FROM public.event_funnel_definition
        WHERE tenant_id=NEW.tenant_id AND id=target AND id<>NEW.id FOR SHARE;
      IF target_graph IS NULL OR target_graph->>'kind' IS DISTINCT FROM 'block' THEN
        RAISE EXCEPTION 'This step block is no longer available. Choose another step block.' USING ERRCODE='22023';
      END IF;
    END LOOP;
  END IF;
  IF TG_OP='UPDATE' AND OLD.graph->>'kind'='block' AND NEW.graph->>'kind' IS DISTINCT FROM 'block'
    AND public.event_funnel_block_linked(NEW.tenant_id,NEW.id) THEN
    RAISE EXCEPTION 'This step block is used by another funnel and cannot become a normal funnel.' USING ERRCODE='PT409';
  END IF;
  IF TG_OP='UPDATE' AND OLD.graph->>'kind' IS DISTINCT FROM 'block' AND NEW.graph->>'kind'='block'
    AND (OLD.published_version_id IS NOT NULL
      OR EXISTS(SELECT 1 FROM public.event_funnel_event_link WHERE tenant_id=NEW.tenant_id AND definition_id=NEW.id)
      OR EXISTS(SELECT 1 FROM public.event_funnel_collection_member WHERE tenant_id=NEW.tenant_id AND definition_id=NEW.id)) THEN
    RAISE EXCEPTION 'This step block cannot replace a published, event-linked or grouped funnel.' USING ERRCODE='PT409';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER event_funnel_definition_block_guard BEFORE INSERT OR UPDATE OR DELETE ON public.event_funnel_definition
  FOR EACH ROW EXECUTE FUNCTION public.event_funnel_definition_block_guard();

CREATE FUNCTION public.event_funnel_version_block_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE definition_kind text;
BEGIN
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(NEW.graph->'nodes') WHERE value->>'type'='link') THEN
    RAISE EXCEPTION 'This step block link must be expanded before publishing.' USING ERRCODE='22023';
  END IF;
  SELECT graph->>'kind' INTO definition_kind FROM public.event_funnel_definition
    WHERE tenant_id=NEW.tenant_id AND id=NEW.definition_id;
  IF (NEW.graph->>'kind'='block') IS DISTINCT FROM (definition_kind='block') THEN
    RAISE EXCEPTION 'This step block version does not match its definition.' USING ERRCODE='22023';
  END IF;
  IF NEW.graph->>'kind'='block' AND (NEW.authored_graph IS NOT NULL OR NEW.block_revisions<>'{}'::jsonb) THEN
    RAISE EXCEPTION 'This step block cannot contain another step block.' USING ERRCODE='22023';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER event_funnel_version_block_guard BEFORE INSERT ON public.event_funnel_version
  FOR EACH ROW EXECUTE FUNCTION public.event_funnel_version_block_guard();

-- Blocks are never purchaser journeys or routing targets.
CREATE FUNCTION public.event_funnel_not_block_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF TG_TABLE_NAME='event_funnel_session' THEN
    IF EXISTS(SELECT 1 FROM public.event_funnel_version WHERE tenant_id=NEW.tenant_id AND id=NEW.version_id
      AND graph->>'kind'='block') THEN
      RAISE EXCEPTION 'This step block cannot be opened as a purchaser journey.' USING ERRCODE='22023';
    END IF;
  ELSIF NEW.definition_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.event_funnel_definition
    WHERE tenant_id=NEW.tenant_id AND id=NEW.definition_id AND graph->>'kind'='block') THEN
    RAISE EXCEPTION 'This step block cannot be used as an entry funnel.' USING ERRCODE='22023';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER event_funnel_session_not_block BEFORE INSERT ON public.event_funnel_session
  FOR EACH ROW EXECUTE FUNCTION public.event_funnel_not_block_guard();
CREATE TRIGGER event_funnel_entry_not_block BEFORE INSERT OR UPDATE ON public.event_funnel_entry
  FOR EACH ROW EXECUTE FUNCTION public.event_funnel_not_block_guard();
CREATE TRIGGER event_funnel_ticket_entry_not_block BEFORE INSERT OR UPDATE ON public.event_funnel_ticket_entry
  FOR EACH ROW EXECUTE FUNCTION public.event_funnel_not_block_guard();
CREATE TRIGGER event_funnel_event_link_not_block BEFORE INSERT OR UPDATE ON public.event_funnel_event_link
  FOR EACH ROW EXECUTE FUNCTION public.event_funnel_not_block_guard();
CREATE TRIGGER event_funnel_collection_member_not_block BEFORE INSERT OR UPDATE ON public.event_funnel_collection_member
  FOR EACH ROW EXECUTE FUNCTION public.event_funnel_not_block_guard();

-- Internal: publish a server-expanded graph for an already locked funnel.
-- Repeats every safeguard of event_funnel_publish (ticket routing conflicts,
-- event locks, entry and ticket entry rows, offer policies) for p_graph, and
-- verifies the expansion inputs: the authored links and each block's current
-- published revision.
CREATE FUNCTION public.event_funnel_publish_graph(p_tenant uuid,p_definition uuid,p_definition_revision integer,
  p_actor text,p_commercial jsonb,p_graph jsonb,p_authored jsonb,p_block_revisions jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE v public.event_funnel_version; source jsonb; n jsonb; locked record; conflict_ticket text; label text;
  links uuid[]; block_id uuid; block_revision integer;
BEGIN
  IF p_actor IS NULL OR length(btrim(p_actor)) NOT BETWEEN 1 AND 150
    OR p_commercial IS NULL OR jsonb_typeof(p_commercial) IS DISTINCT FROM 'object'
    OR p_commercial->>'version' IS DISTINCT FROM '1'
    OR p_graph IS NULL OR jsonb_typeof(p_graph) IS DISTINCT FROM 'object' OR p_graph ? 'kind'
    OR p_graph->>'tenantId' IS DISTINCT FROM p_tenant::text OR p_graph->>'version' IS DISTINCT FROM '1'
    OR jsonb_typeof(p_graph->'nodes') IS DISTINCT FROM 'array' OR jsonb_array_length(p_graph->'nodes') NOT BETWEEN 2 AND 100
    OR octet_length(p_graph::text)>524288
    OR p_block_revisions IS NULL OR jsonb_typeof(p_block_revisions) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Verified publication evidence required' USING ERRCODE='22023';
  END IF;
  links:=public.event_funnel_graph_links(p_authored);
  IF cardinality(links)=0 OR (SELECT count(*) FROM jsonb_object_keys(p_block_revisions))<>cardinality(links) THEN
    RAISE EXCEPTION 'This step block expansion is out of date. Reload before publishing.' USING ERRCODE='PT409';
  END IF;
  FOREACH block_id IN ARRAY links LOOP
    SELECT v2.definition_revision INTO block_revision FROM public.event_funnel_definition b
      JOIN public.event_funnel_version v2 ON v2.tenant_id=b.tenant_id AND v2.id=b.published_version_id
      WHERE b.tenant_id=p_tenant AND b.id=block_id AND b.graph->>'kind'='block' FOR SHARE OF b;
    IF block_revision IS NULL THEN
      RAISE EXCEPTION 'This step block has not been published. Publish the step block first.' USING ERRCODE='PT409';
    END IF;
    IF p_block_revisions->>block_id::text IS DISTINCT FROM block_revision::text THEN
      RAISE EXCEPTION 'This step block changed. Reload before publishing.' USING ERRCODE='PT409';
    END IF;
  END LOOP;
  SELECT value INTO source FROM jsonb_array_elements(p_graph->'nodes')
    WHERE value->>'id'=p_graph->>'entry' AND value->>'type'='source';
  IF source IS NULL THEN RAISE EXCEPTION 'Missing source' USING ERRCODE='22023'; END IF;
  IF p_graph ? 'entryMode' AND (p_graph->>'entryMode'<>'ticket_single' OR source->>'selectionMode' IS DISTINCT FROM 'single') THEN
    RAISE EXCEPTION 'Ticket routing requires a single-choice source' USING ERRCODE='22023';
  END IF;
  -- Same source must stay the authored source: expansion never changes it.
  IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(p_authored->'nodes') a WHERE a.value->>'id'=source->>'id'
    AND a.value->>'type'='source' AND a.value->'event'=source->'event' AND a.value->'ticketIds'=source->'ticketIds'
    AND p_authored->>'entry'=source->>'id' AND p_authored->'entryMode' IS NOT DISTINCT FROM p_graph->'entryMode') THEN
    RAISE EXCEPTION 'Verified publication evidence required' USING ERRCODE='22023';
  END IF;
  SELECT t INTO conflict_ticket FROM jsonb_array_elements_text(source->'ticketIds') t
    WHERE EXISTS(SELECT 1 FROM public.event_funnel_entry e JOIN public.event_funnel_version ev
      ON ev.tenant_id=e.tenant_id AND ev.id=e.version_id
      WHERE e.tenant_id=p_tenant AND e.event_kind=source#>>'{event,kind}'
        AND e.event_id=(source#>>'{event,id}')::uuid AND e.definition_id<>p_definition
        AND (p_graph->>'entryMode' IS DISTINCT FROM 'ticket_single'
          OR ev.graph->>'entryMode' IS DISTINCT FROM 'ticket_single'
          OR EXISTS(SELECT 1 FROM public.event_funnel_ticket_entry m
            WHERE m.tenant_id=e.tenant_id AND m.definition_id=e.definition_id AND m.ticket_id=t)))
    ORDER BY t LIMIT 1;
  IF conflict_ticket IS NOT NULL THEN
    IF source#>>'{event,kind}'='simple' THEN
      SELECT ticket->>'name' INTO label FROM public.event e,
        LATERAL jsonb_array_elements(public.event_funnel_simple_tickets(to_jsonb(e))) ticket
        WHERE e.tenant_id=p_tenant AND e.id=(source#>>'{event,id}')::uuid AND ticket->>'id'=conflict_ticket;
    ELSE
      SELECT to_jsonb(t)->>'name' INTO label FROM public.complex_event_ticket_class t
        WHERE t.tenant_id=p_tenant AND t.complex_event_id=(source#>>'{event,id}')::uuid AND t.id::text=conflict_ticket;
    END IF;
    RAISE EXCEPTION 'Another published funnel already routes ticket "%".',coalesce(label,conflict_ticket) USING ERRCODE='PT409';
  END IF;
  FOR locked IN SELECT DISTINCT value#>>'{event,kind}' kind,(value#>>'{event,id}')::uuid id
    FROM jsonb_array_elements(p_graph->'nodes') WHERE value ? 'event' ORDER BY kind,id LOOP
    PERFORM public.event_funnel_lock_event(p_tenant,locked.kind,locked.id);
    IF (locked.kind='simple' AND NOT EXISTS(SELECT 1 FROM public.event WHERE tenant_id=p_tenant AND id=locked.id))
      OR (locked.kind='complex' AND NOT EXISTS(SELECT 1 FROM public.complex_event WHERE tenant_id=p_tenant AND id=locked.id)) THEN
      RAISE EXCEPTION 'Event no longer available' USING ERRCODE='22023';
    END IF;
  END LOOP;
  SELECT * INTO v FROM public.event_funnel_version WHERE tenant_id=p_tenant AND definition_id=p_definition
    AND definition_revision=p_definition_revision AND block_revisions=p_block_revisions;
  IF v.id IS NULL THEN
    INSERT INTO public.event_funnel_version(tenant_id,definition_id,definition_revision,graph,commercial_snapshot,
      authored_graph,block_revisions)
      VALUES(p_tenant,p_definition,p_definition_revision,p_graph,p_commercial,p_authored,p_block_revisions) RETURNING * INTO v;
  ELSIF v.authored_graph IS DISTINCT FROM p_authored THEN
    RAISE EXCEPTION 'Definition changed' USING ERRCODE='PT409';
  END IF;
  DELETE FROM public.event_funnel_ticket_entry WHERE tenant_id=p_tenant AND definition_id=p_definition;
  DELETE FROM public.event_funnel_entry WHERE tenant_id=p_tenant AND definition_id=p_definition;
  INSERT INTO public.event_funnel_entry VALUES(p_tenant,source#>>'{event,kind}',(source#>>'{event,id}')::uuid,
    p_definition,v.id,source->>'id');
  IF v.graph->>'entryMode'='ticket_single' THEN
    INSERT INTO public.event_funnel_ticket_entry
      SELECT p_tenant,source#>>'{event,kind}',(source#>>'{event,id}')::uuid,t,p_definition,v.id,source->>'id'
      FROM jsonb_array_elements_text(source->'ticketIds') t;
  END IF;
  FOR n IN SELECT value FROM jsonb_array_elements(v.graph->'nodes') WHERE value ? 'event' LOOP
    IF coalesce((n->>'unlisted')::boolean,false) AND n->>'type'<>'event'
      OR coalesce((n->>'funnelOnly')::boolean,false) AND n->>'type'='source' THEN
      RAISE EXCEPTION 'Invalid offer policy' USING ERRCODE='22023';
    END IF;
    INSERT INTO public.event_funnel_offer_policy(tenant_id,version_id,node_id,event_kind,event_id,ticket_ids,unlisted,funnel_only,prerequisites)
      VALUES(p_tenant,v.id,n->>'id',n#>>'{event,kind}',(n#>>'{event,id}')::uuid,n->'ticketIds',
        coalesce((n->>'unlisted')::boolean,false),coalesce((n->>'funnelOnly')::boolean,false),coalesce(n->'requires','[]'))
      ON CONFLICT(tenant_id,version_id,node_id) DO NOTHING;
  END LOOP;
  UPDATE public.event_funnel_definition SET published_version_id=v.id,updated_by=p_actor,updated_at=clock_timestamp()
    WHERE tenant_id=p_tenant AND id=p_definition;
  RETURN v.id;
END $$;

-- Publish a funnel draft that links to step blocks. The authored graph is
-- read from the locked definition, never supplied by the caller.
CREATE FUNCTION public.event_funnel_publish_expanded(p_tenant uuid,p_definition uuid,p_expected_revision integer,
  p_actor text,p_commercial jsonb,p_graph jsonb,p_block_revisions jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE d public.event_funnel_definition; version_id uuid;
BEGIN
  IF public.event_funnel_readiness()->>'purchasing' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'Event checkout is not activated' USING ERRCODE='PT409';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('event-funnel-publish:'||p_tenant::text,0));
  SELECT * INTO d FROM public.event_funnel_definition WHERE tenant_id=p_tenant AND id=p_definition FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Definition not found' USING ERRCODE='PT404'; END IF;
  IF d.revision<>p_expected_revision THEN RAISE EXCEPTION 'Definition changed' USING ERRCODE='PT409'; END IF;
  IF d.kind='block' THEN RAISE EXCEPTION 'This step block is published with its own action.' USING ERRCODE='22023'; END IF;
  version_id:=public.event_funnel_publish_graph(p_tenant,d.id,d.revision,p_actor,p_commercial,p_graph,d.graph,p_block_revisions);
  RETURN jsonb_build_object('versionId',version_id,'revision',d.revision,'published',true);
END $$;

-- Publish a block and republish every published funnel that links to it.
-- p_parents: [{definitionId, versionId, graph, commercial, blockRevisions}]
-- where versionId is the funnel's current published version and graph is
-- its retained authored graph expanded with this block revision.
CREATE FUNCTION public.event_funnel_publish_block(p_tenant uuid,p_block uuid,p_expected_revision integer,
  p_actor text,p_parents jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE b public.event_funnel_definition; bv public.event_funnel_version; parent jsonb; d public.event_funnel_definition;
  old public.event_funnel_version; expected uuid[]; supplied uuid[]; new_version uuid; updated jsonb:='[]'::jsonb;
BEGIN
  IF public.event_funnel_readiness()->>'purchasing' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'Event checkout is not activated' USING ERRCODE='PT409';
  END IF;
  IF p_actor IS NULL OR length(btrim(p_actor)) NOT BETWEEN 1 AND 150
    OR p_parents IS NULL OR jsonb_typeof(p_parents) IS DISTINCT FROM 'array' OR jsonb_array_length(p_parents)>100 THEN
    RAISE EXCEPTION 'Verified publication evidence required' USING ERRCODE='22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('event-funnel-publish:'||p_tenant::text,0));
  SELECT * INTO b FROM public.event_funnel_definition WHERE tenant_id=p_tenant AND id=p_block FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Definition not found' USING ERRCODE='PT404'; END IF;
  IF b.revision<>p_expected_revision THEN RAISE EXCEPTION 'Definition changed' USING ERRCODE='PT409'; END IF;
  IF b.kind<>'block' THEN RAISE EXCEPTION 'This step block is no longer a step block.' USING ERRCODE='22023'; END IF;
  -- Lock every currently published linking funnel, then require the caller
  -- to have rebuilt exactly that set.
  SELECT coalesce(array_agg(d2.id ORDER BY d2.id),'{}') INTO expected FROM public.event_funnel_definition d2
    JOIN public.event_funnel_version v2 ON v2.tenant_id=d2.tenant_id AND v2.id=d2.published_version_id
    WHERE d2.tenant_id=p_tenant AND v2.authored_graph IS NOT NULL
      AND p_block=ANY(public.event_funnel_graph_links(v2.authored_graph));
  PERFORM 1 FROM public.event_funnel_definition WHERE tenant_id=p_tenant AND id=ANY(expected) ORDER BY id FOR UPDATE;
  SELECT coalesce(array_agg(x ORDER BY x),'{}') INTO supplied FROM (SELECT DISTINCT (value->>'definitionId')::uuid x
    FROM jsonb_array_elements(p_parents)) s;
  IF supplied<>expected OR cardinality(supplied)<>jsonb_array_length(p_parents) THEN
    RAISE EXCEPTION 'The funnels using this step block changed. Reload before publishing.' USING ERRCODE='PT409';
  END IF;
  SELECT * INTO bv FROM public.event_funnel_version WHERE tenant_id=p_tenant AND definition_id=b.id
    AND definition_revision=b.revision AND block_revisions='{}'::jsonb;
  IF bv.id IS NULL THEN
    INSERT INTO public.event_funnel_version(tenant_id,definition_id,definition_revision,graph,commercial_snapshot)
      VALUES(p_tenant,b.id,b.revision,b.graph,'{"version":1,"kind":"block"}'::jsonb) RETURNING * INTO bv;
  END IF;
  UPDATE public.event_funnel_definition SET published_version_id=bv.id,updated_by=p_actor,updated_at=clock_timestamp()
    WHERE tenant_id=p_tenant AND id=b.id;
  FOR parent IN SELECT value FROM jsonb_array_elements(p_parents) ORDER BY value->>'definitionId' LOOP
    SELECT * INTO d FROM public.event_funnel_definition WHERE tenant_id=p_tenant AND id=(parent->>'definitionId')::uuid;
    IF d.published_version_id IS DISTINCT FROM (parent->>'versionId')::uuid THEN
      RAISE EXCEPTION 'The funnels using this step block changed. Reload before publishing.' USING ERRCODE='PT409';
    END IF;
    SELECT * INTO old FROM public.event_funnel_version WHERE tenant_id=p_tenant AND id=d.published_version_id;
    -- The retained authored graph is republished; the draft is never touched.
    new_version:=public.event_funnel_publish_graph(p_tenant,d.id,old.definition_revision,p_actor,parent->'commercial',
      parent->'graph',old.authored_graph,parent->'blockRevisions');
    updated:=updated||jsonb_build_array(jsonb_build_object('definitionId',d.id,'name',d.name,
      'previousVersionId',old.id,'versionId',new_version));
  END LOOP;
  RETURN jsonb_build_object('versionId',bv.id,'revision',b.revision,'published',true,'updated',updated);
END $$;

REVOKE ALL ON FUNCTION public.event_funnel_graph_links(jsonb),
  public.event_funnel_block_linked(uuid,uuid),
  public.event_funnel_publish_graph(uuid,uuid,integer,text,jsonb,jsonb,jsonb,jsonb),
  public.event_funnel_publish_expanded(uuid,uuid,integer,text,jsonb,jsonb,jsonb),
  public.event_funnel_publish_block(uuid,uuid,integer,text,jsonb),
  public.event_funnel_definition_block_guard(),
  public.event_funnel_version_block_guard(),
  public.event_funnel_not_block_guard()
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.event_funnel_publish_expanded(uuid,uuid,integer,text,jsonb,jsonb,jsonb),
  public.event_funnel_publish_block(uuid,uuid,integer,text,jsonb) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;

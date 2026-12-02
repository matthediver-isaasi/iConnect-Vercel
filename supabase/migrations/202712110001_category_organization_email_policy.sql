BEGIN;
-- Additive installation only. Never replay historical preparation migrations.
ALTER TABLE public.communication_category
  ADD COLUMN send_to_login_blocked_organizations boolean NOT NULL DEFAULT true;
ALTER TABLE public.email_campaign_recipient ADD COLUMN category_email_provenance jsonb;

-- Private delivery predicates. These do not change consent or login authority.
CREATE FUNCTION public.campaign_category_source_merge(a jsonb,b jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,public AS $$
  SELECT jsonb_build_object(
    'unrestricted',coalesce((a->>'unrestricted')::boolean,false) OR coalesce((b->>'unrestricted')::boolean,false),
    'category_ids',coalesce((SELECT jsonb_agg(DISTINCT v) FROM jsonb_array_elements(
      coalesce(a->'category_ids','[]'::jsonb)||coalesce(b->'category_ids','[]'::jsonb)) v),'[]'::jsonb))
$$;

CREATE FUNCTION public.campaign_category_email_allowed(
  p_tenant uuid,p_email text,p_category uuid,p_source jsonb
) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  WITH address_members AS (
    SELECT m.login_enabled,o.member_login_blocked
    FROM public.member m LEFT JOIN public.organization o
      ON o.id=m.organization_id AND o.tenant_id=p_tenant
    WHERE m.tenant_id=p_tenant AND lower(btrim(m.email))=lower(btrim(p_email))
  ), restrictions AS (
    SELECT EXISTS(SELECT 1 FROM address_members WHERE member_login_blocked IS TRUE) blocked,
      EXISTS(SELECT 1 FROM address_members WHERE login_enabled IS FALSE) individually_disabled
  )
  SELECT
    -- Campaign category is a conjunction, independent of audience provenance.
    (p_category IS NULL OR (
      NOT individually_disabled AND
      (NOT blocked OR NOT EXISTS(SELECT 1 FROM public.communication_category c
        WHERE c.tenant_id=p_tenant AND c.id=p_category
          AND c.send_to_login_blocked_organizations IS FALSE))))
    AND (
      coalesce((p_source->>'unrestricted')::boolean,false)
      OR (NOT individually_disabled AND (
        NOT blocked OR (EXISTS(
          SELECT 1 FROM jsonb_array_elements_text(coalesce(p_source->'category_ids','[]'::jsonb)) s(id)
          JOIN public.communication_category c ON c.id=s.id::uuid AND c.tenant_id=p_tenant
          WHERE c.send_to_login_blocked_organizations IS DISTINCT FROM FALSE)
          AND (p_source->>'legacy' IS DISTINCT FROM 'true' OR NOT EXISTS(
            SELECT 1 FROM jsonb_array_elements_text(coalesce(p_source->'category_ids','[]'::jsonb)) s(id)
            LEFT JOIN public.communication_category c ON c.id=s.id::uuid AND c.tenant_id=p_tenant
            WHERE c.id IS NULL OR c.send_to_login_blocked_organizations IS FALSE))))))
  FROM restrictions
$$;

CREATE FUNCTION public.campaign_category_recipient_merge(a jsonb,b jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,public AS $$
  SELECT a || jsonb_build_object(
    'category_email_provenance',public.campaign_category_source_merge(a->'category_email_provenance',b->'category_email_provenance'),
    'inbox_only',CASE
      WHEN a->>'organization_only_inbox'='true' AND b->>'inbox_only' IS DISTINCT FROM 'true' THEN false
      ELSE coalesce((a->>'inbox_only')::boolean,false) END,
    'organization_only_inbox',coalesce((a->>'organization_only_inbox')::boolean,false)
      AND coalesce((b->>'inbox_only')::boolean,false))
$$;

-- Historical queued recipients have no source evidence. Resolve the original
-- campaign's category/form/list tree conservatively; never invent an independent
-- source after deduplication. New rows retain exact per-address source evidence.
CREATE FUNCTION public.campaign_category_legacy_source(p_tenant uuid,p_campaign uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  WITH RECURSIVE sources(s,path) AS (
    SELECT x,'{}'::uuid[] FROM public.email_campaign c,
      LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(to_jsonb(c)->'target_audiences')='array'
        AND to_jsonb(c)->'target_audiences'<>'[]'::jsonb
        THEN to_jsonb(c)->'target_audiences'
        ELSE jsonb_build_array(jsonb_build_object('type',to_jsonb(c)->>'target_type',
          'ids',coalesce(nullif(to_jsonb(c)->'target_ids','null'::jsonb),'[]'::jsonb))) END) x
      WHERE c.id=p_campaign AND c.tenant_id=p_tenant
    UNION ALL
    SELECT x,path||l.id FROM sources,
      public.audience_list l,LATERAL jsonb_array_elements(coalesce(nullif(l.target_audiences,'null'::jsonb),'[]')) x
      WHERE s->>'type'='audience_list' AND l.tenant_id=p_tenant
        AND l.id IN(SELECT value::uuid FROM jsonb_array_elements_text(coalesce(nullif(s->'ids','null'::jsonb),'[]')))
        AND NOT l.id=ANY(path) AND cardinality(path)<32
  ), categories AS (
    SELECT value::uuid id FROM sources,
      LATERAL jsonb_array_elements_text(coalesce(nullif(s->'ids','null'::jsonb),'[]')) WHERE s->>'type'='communication_category'
    UNION
    SELECT f.communication_category_id FROM sources,public.form f
      WHERE s->>'type'='form' AND f.tenant_id=p_tenant
        AND f.id IN(SELECT value::uuid FROM jsonb_array_elements_text(coalesce(nullif(s->'ids','null'::jsonb),'[]')))
        AND f.communication_category_id IS NOT NULL
  )
  SELECT jsonb_build_object('legacy',true,'category_ids',coalesce(jsonb_agg(id),'[]'::jsonb),
    'unrestricted',NOT EXISTS(SELECT 1 FROM sources WHERE s->>'type' IN('communication_category','form','audience_list')))
    FROM categories
$$;

CREATE FUNCTION public.campaign_category_email_eligibility(
  p_tenant uuid,p_category uuid,p_recipients jsonb,p_campaign uuid DEFAULT NULL
) RETURNS TABLE(ordinal integer,allowed boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE fallback_source jsonb;
BEGIN
  IF p_tenant IS NULL OR jsonb_typeof(p_recipients) IS DISTINCT FROM 'array'
    OR jsonb_array_length(p_recipients)>200 THEN RAISE EXCEPTION 'Invalid category eligibility scope'; END IF;
  IF p_campaign IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.email_campaign
    WHERE id=p_campaign AND tenant_id=p_tenant) THEN RAISE EXCEPTION 'Invalid campaign tenant'; END IF;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_recipients) r
    WHERE nullif(r->'source','null'::jsonb) IS NULL) THEN
    fallback_source:=public.campaign_category_legacy_source(p_tenant,p_campaign);
  END IF;
  -- Materialize each bounded set once, rather than running a membership query
  -- per recipient. Addresses, organisation relationships and category policies
  -- are all current within this single submission snapshot.
  RETURN QUERY
    WITH inputs AS MATERIALIZED (
      SELECT n::integer pos,lower(btrim(r->>'email')) email,
        coalesce(nullif(r->'source','null'::jsonb),fallback_source) source
      FROM jsonb_array_elements(p_recipients) WITH ORDINALITY a(r,n)
    ), address_flags AS MATERIALIZED (
      SELECT lower(btrim(m.email)) email,bool_or(m.login_enabled IS FALSE) disabled,
        bool_or(o.member_login_blocked IS TRUE) blocked
      FROM public.member m JOIN (SELECT DISTINCT email FROM inputs) i ON i.email=lower(btrim(m.email))
      LEFT JOIN public.organization o ON o.id=m.organization_id AND o.tenant_id=p_tenant
      WHERE m.tenant_id=p_tenant GROUP BY lower(btrim(m.email))
    ), categories AS MATERIALIZED (
      SELECT c.id,c.send_to_login_blocked_organizations send_blocked FROM public.communication_category c
      WHERE c.tenant_id=p_tenant AND (c.id=p_category OR c.id IN(
        SELECT value::uuid FROM inputs,LATERAL jsonb_array_elements_text(coalesce(source->'category_ids','[]'))))
    )
    SELECT i.pos,
      (p_category IS NULL OR (
        NOT coalesce(a.disabled,false) AND
        (NOT coalesce(a.blocked,false) OR NOT EXISTS(SELECT 1 FROM categories c WHERE c.id=p_category AND c.send_blocked IS FALSE))))
      AND (coalesce((i.source->>'unrestricted')::boolean,false) OR
        (NOT coalesce(a.disabled,false) AND (NOT coalesce(a.blocked,false) OR (
          EXISTS(SELECT 1 FROM jsonb_array_elements_text(coalesce(i.source->'category_ids','[]')) s(id)
            JOIN categories c ON c.id=s.id::uuid WHERE c.send_blocked IS DISTINCT FROM FALSE)
          AND (i.source->>'legacy' IS DISTINCT FROM 'true' OR NOT EXISTS(
            SELECT 1 FROM jsonb_array_elements_text(coalesce(i.source->'category_ids','[]')) s(id)
            LEFT JOIN categories c ON c.id=s.id::uuid WHERE c.id IS NULL OR c.send_blocked IS FALSE))))))
    FROM inputs i LEFT JOIN address_flags a ON a.email=i.email ORDER BY i.pos;
END $$;

REVOKE ALL ON FUNCTION public.campaign_category_source_merge(jsonb,jsonb),
  public.campaign_category_recipient_merge(jsonb,jsonb),
  public.campaign_category_email_allowed(uuid,text,uuid,jsonb),
  public.campaign_category_legacy_source(uuid,uuid),
  public.campaign_category_email_eligibility(uuid,uuid,jsonb,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.campaign_category_email_eligibility(uuid,uuid,jsonb,uuid) TO service_role;

-- Patch only the reviewed insertion points, preserving installed inbox, quota,
-- lease and consent contracts. Unexpected drift aborts the entire transaction.
DO $patch$
DECLARE definition text; changed text; needle text;
BEGIN
  definition:=pg_get_functiondef('public.campaign_preparation_step(uuid,uuid,text,jsonb)'::regprocedure);
  needle:='if coalesce((p.snapshot->>''deliver_to_inbox_when_opted_out'')::boolean,false)
           and member_key is not null and (not eligible';
  changed:=replace(definition,needle,
    'if not public.campaign_category_email_allowed(p.tenant_id,r->>''email'',category_key,
       coalesce(r->''category_email_provenance'',public.campaign_category_legacy_source(p.tenant_id,p.campaign_id)))
       then
         if eligible and coalesce((r->>''inbox_only'')::boolean,false)=false then
           r:=r||''{"organization_only_inbox":true}''::jsonb;
         end if;
         eligible:=false;
       end if;
         '||needle);
  IF changed=definition THEN RAISE EXCEPTION 'Preparation inbox policy contract changed'; END IF;
  definition:=changed;
  needle:='values(p.id,lower(r->>''email''),r) on conflict do nothing;';
  changed:=replace(definition,needle,
    'values(p.id,lower(r->>''email''),r) on conflict(generation,email_key) do update
      set recipient=public.campaign_category_recipient_merge(
        campaign_preparation_recipient.recipient,excluded.recipient)
      returning (xmax=0)::integer into inserted_count;');
  IF changed=definition THEN RAISE EXCEPTION 'Preparation source deduplication contract changed'; END IF;
  -- Conflict updates retain evidence without increasing quota/total.
  changed:=replace(changed,'get diagnostics inserted_count=row_count;accepted:=accepted+inserted_count;',
    'accepted:=accepted+coalesce(inserted_count,0);');
  definition:=changed;
  changed:=replace(definition,
    'email,first_name,last_name,status)',
    'email,first_name,last_name,status,category_email_provenance)');
  IF changed=definition THEN RAISE EXCEPTION 'Preparation recipient insertion contract changed'; END IF;
  definition:=changed;
  changed:=replace(definition,
    'recipient->>''first_name'',recipient->>''last_name'',''pending''',
    'recipient->>''first_name'',recipient->>''last_name'',''pending'',recipient->''category_email_provenance''');
  IF changed=definition THEN RAISE EXCEPTION 'Preparation recipient source contract changed'; END IF;
  EXECUTE changed;
END $patch$;
NOTIFY pgrst,'reload schema';
COMMIT;

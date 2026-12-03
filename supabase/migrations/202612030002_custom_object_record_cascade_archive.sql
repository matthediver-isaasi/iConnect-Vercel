-- Cascade archive for Custom Object records with required dependents.
--
-- Archiving a record archives every incident edge. When another record's
-- required relationship would lose its final active edge, the existing guard
-- (guard_custom_object_required_relationship) rejects the archive. This
-- migration adds:
--   1. a read-only resolver that lists those dependents recursively and
--      reports core-record (Member/Organisation/...) dependents as blockers;
--   2. a service-only RPC that archives a confirmed dependent set and its
--      parent together, after re-resolving the set under the same advisory
--      lock keys used by the relationship guards;
--   3. a provenance table recording why each cascaded child was archived, so a
--      later restore can find exactly which records were archived together.
-- The required-edge guard itself is unchanged and still applies to every other
-- path, including edge-only removal.

CREATE TABLE IF NOT EXISTS public.custom_object_record_archive_cascade (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  root_record_id uuid NOT NULL,
  record_id uuid NOT NULL,
  custom_object_id uuid NOT NULL,
  parent_record_id uuid NOT NULL,
  relationship_definition_id uuid NOT NULL,
  depth integer NOT NULL CHECK (depth >= 1),
  archived_at timestamptz NOT NULL,
  archived_by text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS custom_object_record_archive_cascade_root_idx
  ON public.custom_object_record_archive_cascade (tenant_id, root_record_id);
CREATE INDEX IF NOT EXISTS custom_object_record_archive_cascade_record_idx
  ON public.custom_object_record_archive_cascade (tenant_id, record_id);
ALTER TABLE public.custom_object_record_archive_cascade ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.custom_object_record_archive_cascade FROM PUBLIC, anon, authenticated;

-- Returns { record_id, custom_object_id, dependents, blockers, fingerprint }.
-- dependents: active Custom Object records that must be archived with the
--   record, each with the parent and required definition that pulled it in.
-- blockers: core-kind sources whose required relationship would lose its final
--   edge. These cannot be cascaded; any blocker means nothing may be archived.
CREATE OR REPLACE FUNCTION public.custom_object_record_archive_dependents(
  p_tenant_id uuid,
  p_record_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  root public.custom_object_record%ROWTYPE;
  set_ids uuid[];
  new_ids uuid[];
  round_json jsonb;
  dependents jsonb := '[]'::jsonb;
  blockers jsonb;
  round_number integer := 0;
BEGIN
  SELECT co_record.* INTO root
  FROM public.custom_object_record co_record
  WHERE co_record.tenant_id = p_tenant_id AND co_record.id = p_record_id;
  IF root.id IS NULL THEN
    RAISE EXCEPTION 'Custom Object record not found for tenant' USING ERRCODE = 'P0002';
  END IF;

  set_ids := ARRAY[root.id];
  LOOP
    round_number := round_number + 1;
    IF round_number > 50 OR cardinality(set_ids) > 5000 THEN
      RAISE EXCEPTION 'CASCADE_TOO_LARGE: dependent records exceed the cascade archive limit'
        USING ERRCODE = 'PT409';
    END IF;

    SELECT
      COALESCE(jsonb_agg(jsonb_build_object(
        'record_id', candidate.source_record_id,
        'custom_object_id', candidate.source_custom_object_id,
        'relationship_definition_id', candidate.definition_id,
        'parent_record_id', candidate.parent_record_id,
        'depth', round_number
      ) ORDER BY candidate.source_record_id), '[]'::jsonb),
      COALESCE(array_agg(candidate.source_record_id), ARRAY[]::uuid[])
    INTO round_json, new_ids
    FROM (
      SELECT DISTINCT ON (edge.source_record_id)
        edge.source_record_id,
        definition.source_custom_object_id,
        definition.id AS definition_id,
        edge.target_record_id AS parent_record_id
      FROM public.custom_object_relationship edge
      JOIN public.custom_object_relationship_definition definition
        ON definition.id = edge.relationship_definition_id
       AND definition.tenant_id = edge.tenant_id
      JOIN public.custom_object_record target
        ON target.tenant_id = edge.tenant_id
       AND target.id = edge.target_record_id
       AND target.custom_object_id = definition.target_custom_object_id
      JOIN public.custom_object_record source
        ON source.tenant_id = edge.tenant_id
       AND source.id = edge.source_record_id
       AND source.custom_object_id = definition.source_custom_object_id
       AND source.archived_at IS NULL
      WHERE edge.tenant_id = p_tenant_id
        AND edge.archived_at IS NULL
        AND edge.target_record_id = ANY(set_ids)
        AND definition.is_required
        AND definition.status <> 'archived'
        AND definition.target_kind = 'custom_object'
        AND definition.source_kind = 'custom_object'
        AND NOT (edge.source_record_id = ANY(set_ids))
        AND NOT EXISTS (
          SELECT 1 FROM public.custom_object_relationship remaining
          WHERE remaining.tenant_id = p_tenant_id
            AND remaining.relationship_definition_id = definition.id
            AND remaining.source_record_id = edge.source_record_id
            AND remaining.archived_at IS NULL
            AND NOT (remaining.target_record_id = ANY(set_ids))
        )
      ORDER BY edge.source_record_id, definition.id, edge.target_record_id
    ) candidate;

    EXIT WHEN cardinality(new_ids) = 0;
    set_ids := set_ids || new_ids;
    dependents := dependents || round_json;
  END LOOP;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'kind', blocker.source_kind,
      'record_id', blocker.source_record_id,
      'relationship_definition_id', blocker.definition_id,
      'parent_record_id', blocker.parent_record_id
    ) ORDER BY blocker.source_kind, blocker.source_record_id), '[]'::jsonb)
  INTO blockers
  FROM (
    SELECT DISTINCT ON (definition.source_kind, edge.source_record_id)
      definition.source_kind,
      edge.source_record_id,
      definition.id AS definition_id,
      edge.target_record_id AS parent_record_id
    FROM public.custom_object_relationship edge
    JOIN public.custom_object_relationship_definition definition
      ON definition.id = edge.relationship_definition_id
     AND definition.tenant_id = edge.tenant_id
    JOIN public.custom_object_record target
      ON target.tenant_id = edge.tenant_id
     AND target.id = edge.target_record_id
     AND target.custom_object_id = definition.target_custom_object_id
    WHERE edge.tenant_id = p_tenant_id
      AND edge.archived_at IS NULL
      AND edge.target_record_id = ANY(set_ids)
      AND definition.is_required
      AND definition.status <> 'archived'
      AND definition.target_kind = 'custom_object'
      AND definition.source_kind <> 'custom_object'
      AND NOT EXISTS (
        SELECT 1 FROM public.custom_object_relationship remaining
        WHERE remaining.tenant_id = p_tenant_id
          AND remaining.relationship_definition_id = definition.id
          AND remaining.source_record_id = edge.source_record_id
          AND remaining.archived_at IS NULL
          AND NOT (remaining.target_record_id = ANY(set_ids))
      )
    ORDER BY definition.source_kind, edge.source_record_id, definition.id, edge.target_record_id
  ) blocker;

  RETURN jsonb_build_object(
    'record_id', root.id,
    'custom_object_id', root.custom_object_id,
    'archived', root.archived_at IS NOT NULL,
    'dependents', dependents,
    'blockers', blockers,
    'fingerprint', md5(root.id::text || ':' || COALESCE((
      SELECT string_agg(item->>'record_id', ',' ORDER BY item->>'record_id')
      FROM jsonb_array_elements(dependents) item
    ), ''))
  );
END;
$$;

-- Archives p_record_id and the dependent set the caller confirmed (identified
-- by its fingerprint). The set is re-resolved after taking the tenant's
-- Department current-set lock (when configured) and every required
-- definition's advisory lock (the same key used by the edge guards) and the
-- affected row locks; any difference raises CASCADE_STALE and nothing changes.
-- All records are archived in one UPDATE so the AFTER-row edge archive trigger
-- runs once every record in the set is already archived, which lets the
-- existing source-archived exemption accept each retired required edge.
CREATE OR REPLACE FUNCTION public.archive_custom_object_record_cascade(
  p_tenant_id uuid,
  p_custom_object_id uuid,
  p_record_id uuid,
  p_expected_fingerprint text,
  p_archived_by text,
  p_archived_at timestamptz DEFAULT now(),
  p_archive_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  lock_definition_id uuid;
  root public.custom_object_record%ROWTYPE;
  resolved jsonb;
  dependent_ids uuid[];
  archive_at timestamptz := COALESCE(p_archived_at, now());
  root_label text;
  updated_count integer;
  current_set_configured boolean := false;
BEGIN
  -- Lock order must match Department current-set writes: those take the
  -- tenant current-set lock first and relationship-definition locks later
  -- (when inserting or retiring edges). The record UPDATE below fires the
  -- current-set serialisation trigger, so take that lock up front or a
  -- concurrent reconciliation and this cascade can deadlock. Guards are nested
  -- and dynamic so environments without the current-set feature still work.
  IF to_regclass('public.department_current_set_config') IS NOT NULL THEN
    IF to_regprocedure('public.department_current_set_lock(uuid)') IS NOT NULL THEN
      EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.department_current_set_config WHERE tenant_id = $1)'
        INTO current_set_configured USING p_tenant_id;
      IF current_set_configured THEN
        EXECUTE 'SELECT public.department_current_set_lock($1)' USING p_tenant_id;
      END IF;
    END IF;
  END IF;

  FOR lock_definition_id IN
    SELECT definition.id
    FROM public.custom_object_relationship_definition definition
    WHERE definition.tenant_id = p_tenant_id
      AND definition.is_required
      AND definition.status <> 'archived'
      AND definition.target_kind = 'custom_object'
    ORDER BY definition.id::text
  LOOP
    PERFORM pg_advisory_xact_lock(hashtext(lock_definition_id::text));
  END LOOP;

  SELECT co_record.* INTO root
  FROM public.custom_object_record co_record
  WHERE co_record.tenant_id = p_tenant_id
    AND co_record.id = p_record_id
    AND co_record.custom_object_id = p_custom_object_id
  FOR UPDATE;
  IF root.id IS NULL THEN
    RAISE EXCEPTION 'Custom Object record not found for tenant' USING ERRCODE = 'P0002';
  END IF;
  IF root.archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'CASCADE_STALE: the record is already archived' USING ERRCODE = 'PT409';
  END IF;

  resolved := public.custom_object_record_archive_dependents(p_tenant_id, p_record_id);
  SELECT COALESCE(array_agg((item->>'record_id')::uuid ORDER BY item->>'record_id'), ARRAY[]::uuid[])
  INTO dependent_ids
  FROM jsonb_array_elements(resolved->'dependents') item;

  -- Row locks on the dependents, then a final resolution, so a concurrent
  -- archive of a dependent cannot change the set after it was compared.
  PERFORM 1 FROM public.custom_object_record co_record
  WHERE co_record.tenant_id = p_tenant_id AND co_record.id = ANY(dependent_ids)
  ORDER BY co_record.id
  FOR UPDATE;
  resolved := public.custom_object_record_archive_dependents(p_tenant_id, p_record_id);

  IF jsonb_array_length(resolved->'blockers') > 0 THEN
    RAISE EXCEPTION 'CASCADE_BLOCKED: core records require this record'
      USING ERRCODE = 'PT409';
  END IF;
  IF p_expected_fingerprint IS NULL
     OR resolved->>'fingerprint' IS DISTINCT FROM p_expected_fingerprint THEN
    RAISE EXCEPTION 'CASCADE_STALE: dependent records changed since they were reviewed'
      USING ERRCODE = 'PT409';
  END IF;

  SELECT COALESCE(array_agg((item->>'record_id')::uuid), ARRAY[]::uuid[])
  INTO dependent_ids
  FROM jsonb_array_elements(resolved->'dependents') item;

  SELECT definition.singular_label INTO root_label
  FROM public.custom_object_definition definition
  WHERE definition.tenant_id = p_tenant_id AND definition.id = root.custom_object_id;

  UPDATE public.custom_object_record co_record
  SET archived_at = archive_at,
      archived_by = p_archived_by,
      updated_by = COALESCE(p_archived_by, co_record.updated_by),
      archive_reason = CASE
        WHEN co_record.id = root.id THEN p_archive_reason
        ELSE format(
          'Archived automatically because its parent %s record %s was archived (cascade from %s %s)',
          COALESCE(parent_definition.singular_label, 'parent'),
          dependent.parent_record_id,
          COALESCE(root_label, 'record'),
          root.id
        )
      END
  FROM (
    SELECT root.id AS record_id, NULL::uuid AS parent_record_id
    UNION ALL
    SELECT (item->>'record_id')::uuid, (item->>'parent_record_id')::uuid
    FROM jsonb_array_elements(resolved->'dependents') item
  ) dependent
  LEFT JOIN public.custom_object_record parent_record
    ON parent_record.tenant_id = p_tenant_id
   AND parent_record.id = dependent.parent_record_id
  LEFT JOIN public.custom_object_definition parent_definition
    ON parent_definition.tenant_id = p_tenant_id
   AND parent_definition.id = parent_record.custom_object_id
  WHERE co_record.tenant_id = p_tenant_id
    AND co_record.id = dependent.record_id
    AND co_record.archived_at IS NULL;
  GET DIAGNOSTICS updated_count = ROW_COUNT;
  IF updated_count <> 1 + cardinality(dependent_ids) THEN
    RAISE EXCEPTION 'CASCADE_STALE: dependent records changed while archiving'
      USING ERRCODE = 'PT409';
  END IF;

  INSERT INTO public.custom_object_record_archive_cascade (
    tenant_id, root_record_id, record_id, custom_object_id, parent_record_id,
    relationship_definition_id, depth, archived_at, archived_by
  )
  SELECT p_tenant_id, root.id, (item->>'record_id')::uuid,
    (item->>'custom_object_id')::uuid, (item->>'parent_record_id')::uuid,
    (item->>'relationship_definition_id')::uuid, (item->>'depth')::integer,
    archive_at, p_archived_by
  FROM jsonb_array_elements(resolved->'dependents') item;

  RETURN jsonb_build_object(
    'record_id', root.id,
    'archived_record_ids', to_jsonb(dependent_ids),
    'fingerprint', resolved->>'fingerprint'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.custom_object_record_archive_dependents(uuid, uuid)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.archive_custom_object_record_cascade(uuid, uuid, uuid, text, text, timestamptz, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.custom_object_record_archive_dependents(uuid, uuid)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.archive_custom_object_record_cascade(uuid, uuid, uuid, text, text, timestamptz, text)
  TO service_role;

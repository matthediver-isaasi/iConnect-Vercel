-- Queue automatic member-group reconciliation when event registration or
-- attendance source data changes.
--
-- Statement-level transition-table triggers observe standard bookings, complex
-- bookings, complex session check-ins, online attendance targets/outcomes, and
-- member email updates. Bulk imports and attendance sync batches therefore
-- queue at most once per SQL statement and fence running workers by
-- incrementing automatic_membership_generation.

CREATE OR REPLACE FUNCTION public.queue_automatic_memberships_for_event_registration_sources(
  p_tenant_ids uuid[],
  p_event_type text DEFAULT NULL,
  p_event_ids text[] DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_queued integer := 0;
BEGIN
  IF COALESCE(cardinality(p_tenant_ids), 0) = 0 THEN
    RETURN 0;
  END IF;

  UPDATE public.member_group AS mg
     SET automatic_membership_generation = mg.automatic_membership_generation + 1,
         automatic_membership_sync_status = 'queued',
         automatic_membership_cursor = NULL,
         automatic_membership_sync_error = NULL
   WHERE mg.automatic_membership_enabled IS TRUE
     AND mg.tenant_id = ANY(p_tenant_ids)
     AND EXISTS (
       SELECT 1
         FROM jsonb_array_elements(
           CASE
             WHEN jsonb_typeof(mg.automatic_membership_filter_groups) = 'array'
               THEN mg.automatic_membership_filter_groups
             ELSE '[]'::jsonb
           END
         ) AS fg
         CROSS JOIN LATERAL jsonb_array_elements(
           CASE
             WHEN jsonb_typeof(fg->'conditions') = 'array'
               THEN fg->'conditions'
             ELSE '[]'::jsonb
           END
         ) AS cond
        WHERE cond->>'entity_scope' = 'event_registration'
          AND (
            p_event_ids IS NULL
            OR EXISTS (
              SELECT 1
                FROM jsonb_array_elements(
                  CASE
                    WHEN jsonb_typeof(cond->'value') = 'array'
                      THEN cond->'value'
                    ELSE '[]'::jsonb
                  END
                ) AS ev
               WHERE ev->>'event_id' = ANY(p_event_ids)
                 AND (p_event_type IS NULL OR ev->>'event_type' = p_event_type)
            )
          )
     );

  GET DIAGNOSTICS v_queued = ROW_COUNT;
  RETURN v_queued;
END;
$$;

REVOKE ALL ON FUNCTION public.queue_automatic_memberships_for_event_registration_sources(
  uuid[], text, text[]
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.queue_automatic_memberships_for_event_registration_sources(
  uuid[], text, text[]
) TO service_role;

CREATE OR REPLACE FUNCTION public.trg_queue_auto_memberships_from_event_sources()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_tenant_ids uuid[];
  v_event_ids text[];
  v_has_null_event boolean := false;
  v_event_type text;
  v_event_col text;
  v_watched text[];
BEGIN
  v_event_type := CASE TG_TABLE_NAME
    WHEN 'booking' THEN 'standard'
    WHEN 'complex_event_booking' THEN 'complex'
    WHEN 'complex_event_session_checkin' THEN 'complex'
    ELSE NULL
  END;

  v_event_col := CASE TG_TABLE_NAME
    WHEN 'complex_event_session_checkin' THEN 'complex_event_id'
    WHEN 'member' THEN NULL
    ELSE 'event_id'
  END;

  v_watched := CASE TG_TABLE_NAME
    WHEN 'booking' THEN ARRAY['id','tenant_id','event_id','status','attendee_email','member_id','checked_in_at','check_in_reversed_at']
    WHEN 'complex_event_booking' THEN ARRAY['id','tenant_id','event_id','status','attendee_email','member_id']
    WHEN 'complex_event_session_checkin' THEN ARRAY['id','tenant_id','complex_event_id','booking_id','session_id','checked_in_at','check_in_reversed_at']
    WHEN 'attendance_target' THEN ARRAY['id','tenant_id','event_id','provider','tracking_enabled','effective_threshold_minutes']
    ELSE ARRAY['id','tenant_id','email']
  END;

  IF TG_OP = 'UPDATE' THEN
    WITH paired AS (
      SELECT to_jsonb(o) AS prior_value, to_jsonb(n) AS next_value
        FROM old_rows o
        FULL JOIN new_rows n ON n.id = o.id
    ),
    changed AS (
      SELECT *
        FROM paired p
       WHERE EXISTS (
         SELECT 1 FROM unnest(v_watched) k
          WHERE p.prior_value->k IS DISTINCT FROM p.next_value->k
       )
    ),
    tenants AS (
      SELECT (prior_value->>'tenant_id')::uuid AS tenant_id FROM changed
      UNION
      SELECT (next_value->>'tenant_id')::uuid AS tenant_id FROM changed
    ),
    events AS (
      SELECT prior_value->>v_event_col AS event_id FROM changed WHERE v_event_col IS NOT NULL
      UNION
      SELECT next_value->>v_event_col AS event_id FROM changed WHERE v_event_col IS NOT NULL
    )
    SELECT
      COALESCE((SELECT array_agg(DISTINCT tenant_id) FILTER (WHERE tenant_id IS NOT NULL) FROM tenants), '{}'::uuid[]),
      CASE
        WHEN v_event_col IS NULL THEN NULL
        ELSE (SELECT array_agg(DISTINCT event_id) FILTER (WHERE event_id IS NOT NULL) FROM events)
      END,
      CASE
        WHEN v_event_col IS NULL THEN true
        ELSE COALESCE((SELECT bool_or(event_id IS NULL) FROM events), false)
      END
      INTO v_tenant_ids, v_event_ids, v_has_null_event;
  ELSIF TG_OP = 'INSERT' THEN
    WITH rows_json AS (
      SELECT to_jsonb(n) AS row_value FROM new_rows n
    )
    SELECT
      COALESCE(array_agg(DISTINCT (row_value->>'tenant_id')::uuid) FILTER (WHERE row_value->>'tenant_id' IS NOT NULL), '{}'::uuid[]),
      CASE
        WHEN v_event_col IS NULL THEN NULL
        ELSE array_agg(DISTINCT (row_value->>v_event_col)) FILTER (WHERE row_value->>v_event_col IS NOT NULL)
      END,
      CASE
        WHEN v_event_col IS NULL THEN true
        ELSE COALESCE(bool_or(row_value->>v_event_col IS NULL), false)
      END
      INTO v_tenant_ids, v_event_ids, v_has_null_event
      FROM rows_json;
  ELSE
    WITH rows_json AS (
      SELECT to_jsonb(o) AS row_value FROM old_rows o
    )
    SELECT
      COALESCE(array_agg(DISTINCT (row_value->>'tenant_id')::uuid) FILTER (WHERE row_value->>'tenant_id' IS NOT NULL), '{}'::uuid[]),
      CASE
        WHEN v_event_col IS NULL THEN NULL
        ELSE array_agg(DISTINCT (row_value->>v_event_col)) FILTER (WHERE row_value->>v_event_col IS NOT NULL)
      END,
      CASE
        WHEN v_event_col IS NULL THEN true
        ELSE COALESCE(bool_or(row_value->>v_event_col IS NULL), false)
      END
      INTO v_tenant_ids, v_event_ids, v_has_null_event
      FROM rows_json;
  END IF;

  IF COALESCE(cardinality(v_tenant_ids), 0) = 0 THEN
    RETURN NULL;
  END IF;

  PERFORM public.queue_automatic_memberships_for_event_registration_sources(
    p_tenant_ids => v_tenant_ids,
    p_event_type => v_event_type,
    p_event_ids => CASE WHEN v_has_null_event OR COALESCE(cardinality(v_event_ids), 0) = 0 THEN NULL ELSE v_event_ids END
  );
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_queue_auto_memberships_from_attendance_outcomes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_tenant_ids uuid[];
  v_event_ids text[];
  v_has_unresolved boolean := false;
  v_booking_types text[];
  v_event_type text := NULL;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    WITH paired AS (
      SELECT
        o.tenant_id AS old_tenant_id,
        n.tenant_id AS new_tenant_id,
        o.provider AS old_provider,
        n.provider AS new_provider,
        o.attendance_target_id AS old_target_id,
        n.attendance_target_id AS new_target_id,
        o.booking_type AS old_booking_type,
        n.booking_type AS new_booking_type,
        o.booking_id AS old_booking_id,
        n.booking_id AS new_booking_id,
        o.outcome_revision_id AS old_revision_id,
        n.outcome_revision_id AS new_revision_id,
        o.status AS old_status,
        n.status AS new_status
      FROM old_rows o
      FULL JOIN new_rows n
        ON n.tenant_id = o.tenant_id
       AND n.provider = o.provider
       AND n.attendance_target_id = o.attendance_target_id
       AND n.booking_type = o.booking_type
       AND n.booking_id = o.booking_id
    ),
    changed AS (
      SELECT *
        FROM paired
       WHERE old_tenant_id IS DISTINCT FROM new_tenant_id
          OR old_provider IS DISTINCT FROM new_provider
          OR old_target_id IS DISTINCT FROM new_target_id
          OR old_booking_type IS DISTINCT FROM new_booking_type
          OR old_booking_id IS DISTINCT FROM new_booking_id
          OR old_revision_id IS DISTINCT FROM new_revision_id
          OR old_status IS DISTINCT FROM new_status
    ),
    affected AS (
      SELECT old_tenant_id AS tenant_id, old_target_id AS target_id, old_booking_type AS booking_type FROM changed WHERE old_tenant_id IS NOT NULL
      UNION
      SELECT new_tenant_id AS tenant_id, new_target_id AS target_id, new_booking_type AS booking_type FROM changed WHERE new_tenant_id IS NOT NULL
    )
    SELECT
      COALESCE(array_agg(DISTINCT a.tenant_id) FILTER (WHERE a.tenant_id IS NOT NULL), '{}'::uuid[]),
      array_agg(DISTINCT t.event_id::text) FILTER (WHERE t.event_id IS NOT NULL),
      COALESCE(bool_or(t.event_id IS NULL), false),
      array_agg(DISTINCT a.booking_type) FILTER (WHERE a.booking_type IS NOT NULL)
      INTO v_tenant_ids, v_event_ids, v_has_unresolved, v_booking_types
      FROM affected a
      LEFT JOIN public.attendance_target t ON t.id = a.target_id;
  ELSIF TG_OP = 'INSERT' THEN
    SELECT
      COALESCE(array_agg(DISTINCT n.tenant_id) FILTER (WHERE n.tenant_id IS NOT NULL), '{}'::uuid[]),
      array_agg(DISTINCT t.event_id::text) FILTER (WHERE t.event_id IS NOT NULL),
      COALESCE(bool_or(t.event_id IS NULL), false),
      array_agg(DISTINCT n.booking_type) FILTER (WHERE n.booking_type IS NOT NULL)
      INTO v_tenant_ids, v_event_ids, v_has_unresolved, v_booking_types
      FROM new_rows n
      LEFT JOIN public.attendance_target t ON t.id = n.attendance_target_id;
  ELSE
    SELECT
      COALESCE(array_agg(DISTINCT o.tenant_id) FILTER (WHERE o.tenant_id IS NOT NULL), '{}'::uuid[]),
      array_agg(DISTINCT t.event_id::text) FILTER (WHERE t.event_id IS NOT NULL),
      COALESCE(bool_or(t.event_id IS NULL), false),
      array_agg(DISTINCT o.booking_type) FILTER (WHERE o.booking_type IS NOT NULL)
      INTO v_tenant_ids, v_event_ids, v_has_unresolved, v_booking_types
      FROM old_rows o
      LEFT JOIN public.attendance_target t ON t.id = o.attendance_target_id;
  END IF;

  IF COALESCE(cardinality(v_tenant_ids), 0) = 0 THEN
    RETURN NULL;
  END IF;

  IF cardinality(v_booking_types) = 1 THEN
    v_event_type := CASE v_booking_types[1]
      WHEN 'booking' THEN 'standard'
      WHEN 'complex_event_booking' THEN 'complex'
      ELSE NULL
    END;
  END IF;

  PERFORM public.queue_automatic_memberships_for_event_registration_sources(
    p_tenant_ids => v_tenant_ids,
    p_event_type => v_event_type,
    p_event_ids => CASE WHEN v_has_unresolved OR COALESCE(cardinality(v_event_ids), 0) = 0 THEN NULL ELSE v_event_ids END
  );
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.trg_queue_auto_memberships_from_event_sources()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.trg_queue_auto_memberships_from_attendance_outcomes()
  FROM PUBLIC, anon, authenticated;

-- Existing member insert/delete triggers already queue all scopes; only email
-- updates need an event-registration source trigger on public.member.
DROP TRIGGER IF EXISTS trg_member_event_source_queue_update ON public.member;
CREATE TRIGGER trg_member_event_source_queue_update
AFTER UPDATE ON public.member
REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
FOR EACH STATEMENT
EXECUTE FUNCTION public.trg_queue_auto_memberships_from_event_sources();

DO $$
DECLARE
  tab text;
  op text;
  trigger_name text;
BEGIN
  FOREACH tab IN ARRAY ARRAY['booking','complex_event_booking','complex_event_session_checkin','attendance_target'] LOOP
    FOREACH op IN ARRAY ARRAY['INSERT','UPDATE','DELETE'] LOOP
      trigger_name := 'trg_auto_event_source_' || lower(op);
      EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', trigger_name, tab);
      EXECUTE format(
        'CREATE TRIGGER %I AFTER %s ON public.%I REFERENCING %s FOR EACH STATEMENT EXECUTE FUNCTION public.trg_queue_auto_memberships_from_event_sources()',
        trigger_name,
        op,
        tab,
        CASE op
          WHEN 'INSERT' THEN 'NEW TABLE AS new_rows'
          WHEN 'DELETE' THEN 'OLD TABLE AS old_rows'
          ELSE 'OLD TABLE AS old_rows NEW TABLE AS new_rows'
        END
      );
    END LOOP;
  END LOOP;

  FOREACH op IN ARRAY ARRAY['INSERT','UPDATE','DELETE'] LOOP
    trigger_name := 'trg_auto_event_source_' || lower(op);
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.attendance_current_outcome', trigger_name);
    EXECUTE format(
      'CREATE TRIGGER %I AFTER %s ON public.attendance_current_outcome REFERENCING %s FOR EACH STATEMENT EXECUTE FUNCTION public.trg_queue_auto_memberships_from_attendance_outcomes()',
      trigger_name,
      op,
      CASE op
        WHEN 'INSERT' THEN 'NEW TABLE AS new_rows'
        WHEN 'DELETE' THEN 'OLD TABLE AS old_rows'
        ELSE 'OLD TABLE AS old_rows NEW TABLE AS new_rows'
      END
    );
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';

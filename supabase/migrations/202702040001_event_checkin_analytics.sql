-- Read-only current-attendance analytics; no attendance/backfill/token changes.
-- Install only after inspecting the destination schema, under separate approval.
BEGIN;

CREATE INDEX IF NOT EXISTS booking_checkin_analytics_event
  ON public.booking (tenant_id, event_id, checked_in_at)
  INCLUDE (checked_in_by) WHERE status = 'confirmed' AND checked_in_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS complex_checkin_analytics_event
  ON public.complex_event_session_checkin (tenant_id, complex_event_id, checked_in_at)
  INCLUDE (booking_id, session_id, checked_in_by) WHERE checked_in_at IS NOT NULL;

CREATE OR REPLACE FUNCTION public.event_checkin_analytics(
  p_tenant_id uuid, p_event_id uuid, p_event_type text, p_window_minutes integer DEFAULT 60
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER
SET search_path = pg_catalog, public
SET timezone = 'UTC'
SET statement_timeout = '5s'
AS $function$
DECLARE
  result jsonb;
BEGIN
  IF p_tenant_id IS NULL OR p_event_id IS NULL OR p_event_type IS NULL
    OR p_event_type NOT IN ('simple','complex') OR p_window_minutes IS NULL
    OR p_window_minutes NOT BETWEEN 1 AND 1440 THEN
    RAISE EXCEPTION 'Invalid analytics parameters' USING ERRCODE = '22023';
  END IF;
  -- Event validation and aggregate share the STABLE call's statement snapshot.
  IF (p_event_type = 'simple' AND NOT EXISTS (
      SELECT 1 FROM public.event e WHERE e.id=p_event_id AND e.tenant_id=p_tenant_id
      AND NOT coalesce(e.is_complex,false)))
    OR (p_event_type = 'complex' AND NOT EXISTS (
      SELECT 1 FROM public.complex_event e WHERE e.id=p_event_id AND e.tenant_id=p_tenant_id)) THEN
    RETURN NULL;
  END IF;

  WITH anchor AS MATERIALIZED (
    SELECT statement_timestamp() AS generated_at,
      date_trunc('minute', statement_timestamp()) AS until
  ), current_rows AS MATERIALIZED (
    SELECT b.checked_in_at AS at, b.checked_in_by AS actor
    FROM public.booking b
    WHERE p_event_type='simple' AND b.tenant_id=p_tenant_id AND b.event_id=p_event_id
      AND b.status='confirmed' AND b.checked_in_at IS NOT NULL
    UNION ALL
    SELECT c.checked_in_at, c.checked_in_by
    FROM public.complex_event_session_checkin c
    JOIN public.complex_event_booking b ON b.id=c.booking_id
      AND b.tenant_id=c.tenant_id AND b.event_id=c.complex_event_id AND b.status='confirmed'
    JOIN public.complex_event_session s ON s.id=c.session_id
      AND s.tenant_id=c.tenant_id AND s.complex_event_id=c.complex_event_id
      AND NOT coalesce(s.is_online,false)
    WHERE p_event_type='complex' AND c.tenant_id=p_tenant_id
      AND c.complex_event_id=p_event_id AND c.checked_in_at IS NOT NULL
  ), classified AS MATERIALIZED (
    SELECT at, actor,
      coalesce(actor ~ '^(tenant_user|member):[A-Za-z0-9][A-Za-z0-9_-]{0,127}$',false) AS attributed
    FROM current_rows
  ), totals AS (
    SELECT count(*) AS total,
      count(*) FILTER (WHERE attributed) AS attributed,
      count(*) FILTER (WHERE actor IS NULL OR btrim(actor)='') AS missing,
      count(*) FILTER (WHERE NOT attributed AND actor IS NOT NULL AND btrim(actor)<>'') AS invalid,
      count(*) FILTER (WHERE NOT isfinite(at)) AS invalid_time,
      count(*) FILTER (WHERE isfinite(at) AND at>a.generated_at) AS future_time
    FROM classified CROSS JOIN anchor a
  ), top_five AS MATERIALIZED (
    SELECT actor, count(*) AS total FROM classified WHERE attributed
    GROUP BY actor ORDER BY count(*) DESC, actor COLLATE "C" ASC LIMIT 5
  ), named AS (
    SELECT t.actor,t.total,coalesce(
      CASE WHEN split_part(t.actor,':',1)='member' THEN (
        SELECT nullif(btrim(concat_ws(' ',m.first_name,m.last_name)),'')
        FROM public.member m WHERE m.id=CASE
          WHEN split_part(t.actor,':',2) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          THEN split_part(t.actor,':',2)::uuid END AND m.tenant_id=p_tenant_id
      ) ELSE coalesce((
        SELECT nullif(btrim(concat_ws(' ',u.first_name,u.last_name)),'')
        FROM public.tenant_user u WHERE u.id=CASE
          WHEN split_part(t.actor,':',2) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          THEN split_part(t.actor,':',2)::uuid END AND u.tenant_id=p_tenant_id
      ),(
        SELECT nullif(btrim(concat_ws(' ',i.first_name,i.last_name)),'')
        FROM public.tenant_identity i WHERE i.id=split_part(t.actor,':',2)
        AND EXISTS (SELECT 1 FROM public.tenant_membership tm
          WHERE tm.identity_id=i.id AND tm.tenant_id=p_tenant_id)
      )) END, 'Unknown scanner') AS name
    FROM top_five t
  ), minute_counts AS (
    SELECT date_trunc('minute',c.at) AS minute,count(*) AS n
    FROM classified c CROSS JOIN anchor a
    WHERE c.at>=a.until-make_interval(mins=>p_window_minutes) AND c.at<a.until
    GROUP BY 1
  ), buckets AS (
    SELECT g.minute,coalesce(m.n,0) AS n
    FROM anchor a CROSS JOIN LATERAL generate_series(
      a.until-make_interval(mins=>p_window_minutes),a.until-interval '1 minute',interval '1 minute') g(minute)
    LEFT JOIN minute_counts m ON m.minute=g.minute
  )
  SELECT jsonb_build_object(
    'eventId',p_event_id,'eventType',p_event_type,'generatedAt',a.generated_at,
    'countingPolicy',jsonb_build_object(
      'unit',CASE WHEN p_event_type='simple' THEN 'attendee_booking_checkins' ELSE 'session_checkins' END,
      'excludesUndone',true,'leaderboardScope','event_lifetime','source','current_attendance_snapshot',
      'uniquePeople',false),
    'coverage',jsonb_build_object(
      'historicalComplete',false,'historicalFrom',NULL,
      'reasons',jsonb_build_array('current_snapshot_only','erased_checkins_not_recoverable',
        'historical_timestamp_and_attribution_coverage_unknown'),
      'currentCheckins',t.total,'attributedCheckins',t.attributed,
      'missingActorTotal',t.missing,'invalidActorTotal',t.invalid,
      'unusableTimestampTotal',t.invalid_time,'futureTimestampTotal',t.future_time),
    'leaderboard',jsonb_build_object(
      'available',true,'attributionComplete',t.attributed=t.total,
      'entries',coalesce((SELECT jsonb_agg(jsonb_build_object(
        'scannerId',n.actor,'displayName',n.name,'totalScanned',n.total)
        ORDER BY n.total DESC,n.actor COLLATE "C" ASC) FROM named n),'[]'::jsonb),
      'unattributedTotal',t.total-t.attributed),
    'activity',jsonb_build_object(
      'available',t.invalid_time=0,'unavailableReason',CASE WHEN t.invalid_time>0 THEN 'unusable_current_timestamps' END,
      'timezone','UTC','bucketSeconds',60,
      'from',a.until-make_interval(mins=>p_window_minutes),'to',a.until,
      'buckets',(SELECT jsonb_agg(jsonb_build_object('start',b.minute,
        'count',CASE WHEN t.invalid_time=0 THEN b.n END) ORDER BY b.minute) FROM buckets b),
      'peakPerMinute',CASE WHEN t.invalid_time=0 THEN (SELECT max(b.n) FROM buckets b) END))
    INTO result FROM anchor a CROSS JOIN totals t;
  RETURN result;
END
$function$;
REVOKE ALL ON FUNCTION public.event_checkin_analytics(uuid,uuid,text,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.event_checkin_analytics(uuid,uuid,text,integer) TO service_role;
COMMENT ON FUNCTION public.event_checkin_analytics(uuid,uuid,text,integer) IS
  'Server-only surviving confirmed attendance snapshot. Not an immutable scan log or unique-person count.';
COMMIT;

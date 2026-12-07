-- PREPARED ONLY. Requires separate approval before installation in any live DB.
-- Read-only EMS projection; no tracking ledger, backfill, or consent mutation.
BEGIN;

CREATE INDEX IF NOT EXISTS crm_ems_member_identity_idx
  ON public.member (tenant_id, lower(btrim(email)));
CREATE INDEX IF NOT EXISTS crm_ems_legacy_recipient_identity_idx
  ON public.email_campaign_recipient (lower(btrim(email)), campaign_id)
  WHERE member_id IS NULL;
CREATE INDEX IF NOT EXISTS crm_ems_recipient_events_idx
  ON public.email_event (recipient_id, campaign_id, tenant_id, event_type, event_timestamp);

CREATE OR REPLACE FUNCTION public.crm_organisation_communications_v1(
  p_tenant_id uuid, p_organization_id uuid, p_include_disabled boolean,
  p_member_id uuid, p_start date, p_end date, p_page integer,
  p_current_start date, p_current_end date,
  p_previous_start date, p_previous_end date, p_as_of timestamptz
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
DECLARE result jsonb;
BEGIN
  IF p_tenant_id IS NULL OR p_organization_id IS NULL OR p_as_of IS NULL
     OR p_include_disabled IS NULL OR p_page IS NULL OR p_page < 1 OR p_page > 10000
     OR (p_start IS NULL) <> (p_end IS NULL) OR p_start > p_end
     OR p_current_start IS NULL OR p_current_end IS NULL OR p_current_start > p_current_end
     OR p_previous_start IS NULL OR p_previous_end IS NULL OR p_previous_start > p_previous_end
     OR p_previous_end + 1 <> p_current_start
     OR p_current_end - p_current_start <> p_previous_end - p_previous_start THEN
    RAISE EXCEPTION 'Invalid communications scope or period' USING ERRCODE = '22023';
  END IF;
  -- The HTTP route authorizes CRM admin + EMS before calling. Execute is granted
  -- only to the trusted service role, never browser roles; tenant/org predicates
  -- remain mandatory here even though that role bypasses RLS.
  WITH selected AS MATERIALIZED (
    SELECT m.id, lower(btrim(m.email)) AS email
    FROM public.member m
    JOIN public.organization o ON o.id = m.organization_id AND o.tenant_id = m.tenant_id
    WHERE m.tenant_id = p_tenant_id AND o.id = p_organization_id
      AND (p_member_id IS NULL OR m.id = p_member_id)
      AND (p_include_disabled OR m.login_enabled IS DISTINCT FROM false)
      AND coalesce(m.email, '') !~* '^deleted_.*@deleted[.]local$'
      -- Older member schemas omit lifecycle markers. Optional flags must still
      -- be respected when present, without requiring new member columns.
      AND coalesce(to_jsonb(m)->>'deleted_at', '') = ''
      AND coalesce(to_jsonb(m)->>'anonymised_at', '') = ''
      AND coalesce(to_jsonb(m)->>'anonymized_at', '') = ''
      AND coalesce(to_jsonb(m)->>'is_deleted', 'false') <> 'true'
  ), candidates AS MATERIALIZED (
    SELECT r.*
    FROM selected s
    JOIN public.email_campaign_recipient r ON r.member_id = s.id
    JOIN public.email_campaign c ON c.id = r.campaign_id AND c.tenant_id = p_tenant_id
    UNION ALL
    SELECT r.*
    FROM selected s
    JOIN public.email_campaign_recipient r
      ON r.member_id IS NULL AND lower(btrim(r.email)) = s.email
    JOIN public.email_campaign c ON c.id = r.campaign_id AND c.tenant_id = p_tenant_id
    WHERE s.email <> ''
      -- ALL tenant identities participate in ambiguity detection, including
      -- disabled/deleted/non-selected people. An explicit conflicting link
      -- never reaches this legacy branch.
      AND (SELECT count(*) FROM public.member identity
           WHERE identity.tenant_id = p_tenant_id AND lower(btrim(identity.email)) = s.email) = 1
  ), evidence AS MATERIALIZED (
    SELECT r.*, e.accepted_at, e.has_accepted
    FROM candidates r
    LEFT JOIN LATERAL (
      SELECT min(event_timestamp) FILTER (WHERE event_type = 'accepted'
               AND event_timestamp <= p_as_of) AS accepted_at,
        coalesce(bool_or(event_type IN ('accepted','delivered','opened','clicked','complained','bounced')), false) AS has_accepted
      FROM public.email_event e
      WHERE e.tenant_id = p_tenant_id AND e.campaign_id = r.campaign_id AND e.recipient_id = r.id
        AND e.event_timestamp <= p_as_of
        AND (r.sent_at IS NULL OR e.event_timestamp >= r.sent_at)
    ) e ON true
  ), accepted AS MATERIALIZED (
    SELECT e.*, coalesce(e.sent_at, e.accepted_at) AS send_date
    FROM evidence e
    WHERE
      -- Inbox-only, queued, failed-before-send, cancelled and pre-send consent
      -- exclusions are not acceptance. Positive retained acceptance survives
      -- later status changes; a status alone cannot date a legacy send.
      (e.sent_at IS NOT NULL OR nullif(btrim(e.mailgun_message_id), '') IS NOT NULL
       OR e.status IN ('sent','delivered','opened','clicked','bounced','complained')
       OR e.has_accepted)
      AND (e.sent_at IS NULL OR e.sent_at <= p_as_of)
  ), deliveries AS MATERIALIZED (
    SELECT a.id, a.campaign_id, a.send_date,
      (a.opened_at <= p_as_of AND (a.send_date IS NULL OR a.opened_at >= a.send_date)
       OR activity.has_open OR (a.opened_at IS NULL AND (a.status = 'opened' OR a.open_count > 0))) IS TRUE AS opened,
      (a.unsubscribed_at <= p_as_of AND (a.send_date IS NULL OR a.unsubscribed_at >= a.send_date)
       OR activity.has_opt_out) IS TRUE AS opted_out
    FROM accepted a
    LEFT JOIN LATERAL (
      SELECT bool_or(e.event_type = 'opened') AS has_open,
        bool_or(e.event_type = 'unsubscribed') AS has_opt_out
      FROM public.email_event e
      WHERE e.tenant_id = p_tenant_id AND e.campaign_id = a.campaign_id AND e.recipient_id = a.id
        AND e.event_type IN ('opened', 'unsubscribed')
        AND e.event_timestamp <= p_as_of
        AND (a.send_date IS NULL OR e.event_timestamp >= a.send_date)
    ) activity ON true
  ), filtered AS MATERIALIZED (
    SELECT * FROM deliveries
    WHERE p_start IS NULL OR
      (send_date >= (p_start::timestamp AT TIME ZONE 'UTC')
       AND send_date < ((p_end + 1)::timestamp AT TIME ZONE 'UTC'))
  ), history AS (
    SELECT d.campaign_id AS id, max(d.send_date) AS date,
      count(*) AS sent, count(*) FILTER (WHERE d.opened) AS opened,
      count(*) FILTER (WHERE d.opted_out) AS opt_outs
    FROM filtered d GROUP BY d.campaign_id
  ), page_rows AS (
    SELECT h.*, c.name AS title, c.subject
    FROM history h JOIN public.email_campaign c ON c.id = h.id AND c.tenant_id = p_tenant_id
    ORDER BY h.date DESC NULLS LAST, h.id ASC
    LIMIT 50 OFFSET (p_page - 1) * 50
  ), totals AS (
    SELECT count(*) AS sent, count(*) FILTER (WHERE opened) AS opened,
      count(*) FILTER (WHERE opted_out) AS opt_outs FROM filtered
  ), windows AS (
    SELECT 'current' AS name, p_current_start AS start_day, p_current_end AS end_day
    UNION ALL SELECT 'previous', p_previous_start, p_previous_end
  ), trends AS (
    SELECT w.name, count(d.id) AS sent, count(d.id) FILTER (WHERE d.opened) AS opened,
      count(d.id) FILTER (WHERE d.opted_out) AS opt_outs
    FROM windows w LEFT JOIN deliveries d
      ON d.send_date >= (w.start_day::timestamp AT TIME ZONE 'UTC')
      AND d.send_date < ((w.end_day + 1)::timestamp AT TIME ZONE 'UTC')
    GROUP BY w.name
  )
  SELECT jsonb_build_object(
    'rows', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', id, 'title', title, 'subject', subject, 'date', date,
      'sent', sent, 'opened', opened, 'optOuts', opt_outs)
      ORDER BY date DESC NULLS LAST, id ASC) FROM page_rows), '[]'::jsonb),
    'total', (SELECT count(*) FROM history),
    'summary', (SELECT jsonb_build_object('sent', sent, 'opened', opened, 'optOuts', opt_outs) FROM totals),
    'undatedSent', (SELECT count(*) FROM deliveries WHERE send_date IS NULL),
    'current', (SELECT jsonb_build_object('sent', sent, 'opened', opened, 'optOuts', opt_outs) FROM trends WHERE name = 'current'),
    'previous', (SELECT jsonb_build_object('sent', sent, 'opened', opened, 'optOuts', opt_outs) FROM trends WHERE name = 'previous')
  ) INTO result;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.crm_organisation_communications_v1(uuid,uuid,boolean,uuid,date,date,integer,date,date,date,date,timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_organisation_communications_v1(uuid,uuid,boolean,uuid,date,date,integer,date,date,date,date,timestamptz) TO service_role;
COMMENT ON FUNCTION public.crm_organisation_communications_v1(uuid,uuid,boolean,uuid,date,date,integer,date,date,date,date,timestamptz)
  IS 'Service-only read projection for authorized CRM/EMS admins. Current direct members; accepted recipient sends, boolean open/unsubscribe evidence, send-date cohorts. Installation requires separate approval.';
COMMIT;

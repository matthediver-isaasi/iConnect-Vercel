-- Form-Graph AI Membership Journey configuration and durable rate limiting.
--
-- 1. Adds `ai_journey_settings` JSONB column to `public.form` so admins can
--    enable and configure AI Journey mode per routing form.
-- 2. Adds `form_ai_journey_usage_event` and `claim_form_ai_journey_usage` RPC
--    for atomic, database-backed hourly/monthly/concurrency rate limiting
--    across both public unauthenticated and authenticated member journeys.

ALTER TABLE public.form
  ADD COLUMN IF NOT EXISTS ai_journey_settings jsonb NOT NULL DEFAULT '{}'::jsonb;

CREATE TABLE IF NOT EXISTS public.form_ai_journey_usage_event (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  form_id uuid NOT NULL REFERENCES public.form(id) ON DELETE CASCADE,
  actor_hash text NOT NULL,
  is_authenticated boolean NOT NULL DEFAULT false,
  request_hash text NOT NULL,
  status text NOT NULL CHECK (status IN ('reserved', 'succeeded', 'failed', 'blocked')),
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  lease_expires_at timestamptz,
  input_tokens integer NOT NULL DEFAULT 0,
  output_tokens integer NOT NULL DEFAULT 0,
  provider_request_id text
);

CREATE INDEX IF NOT EXISTS form_ai_journey_usage_actor_hour_idx
  ON public.form_ai_journey_usage_event (tenant_id, actor_hash, created_at DESC)
  WHERE status IN ('reserved', 'succeeded');

CREATE INDEX IF NOT EXISTS form_ai_journey_usage_tenant_month_idx
  ON public.form_ai_journey_usage_event (tenant_id, created_at DESC)
  WHERE status IN ('reserved', 'succeeded');

ALTER TABLE public.form_ai_journey_usage_event ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.form_ai_journey_usage_event FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.form_ai_journey_usage_event TO service_role;

CREATE OR REPLACE FUNCTION public.claim_form_ai_journey_usage(
  p_tenant_id uuid,
  p_form_id uuid,
  p_actor_hash text,
  p_is_authenticated boolean,
  p_request_hash text
) RETURNS TABLE (allowed boolean, usage_id uuid, code text, message text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  platform_enabled boolean := true;
  platform_monthly_limit integer := 1000000;
  v_actor_hourly_limit integer := CASE WHEN p_is_authenticated THEN 60 ELSE 30 END;
  v_tenant_monthly_limit integer := 5000;
  v_max_concurrent integer := 8;
  s_row record;
  event_id uuid;
  actor_used integer;
  tenant_used integer;
  platform_used integer;
  active_count integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('form-ai-journey-platform', 9421));
  PERFORM pg_advisory_xact_lock(hashtextextended(p_tenant_id::text, 9421));

  -- Expire stale leases so crashed serverless workers never pin concurrency.
  UPDATE public.form_ai_journey_usage_event
    SET status = 'failed', completed_at = now()
    WHERE tenant_id = p_tenant_id
      AND status = 'reserved'
      AND (lease_expires_at < now() OR (lease_expires_at IS NULL AND created_at < now() - interval '2 minutes'));

  IF to_regclass('public.member_ai_platform_settings') IS NOT NULL THEN
    SELECT p.enabled, p.monthly_limit
      INTO platform_enabled, platform_monthly_limit
      FROM public.member_ai_platform_settings p
      WHERE p.singleton
      FOR UPDATE;
    IF COALESCE(platform_enabled, true) = false THEN
      RETURN QUERY SELECT false, NULL::uuid, 'FORM_AI_JOURNEY_PLATFORM_DISABLED',
        'The guided AI assistant is temporarily unavailable. You can switch to the standard form.';
      RETURN;
    END IF;
  END IF;

  IF to_regclass('public.member_ai_settings') IS NOT NULL THEN
    SELECT s.per_member_hourly_limit, s.per_ip_hourly_limit, s.tenant_monthly_limit, s.max_concurrent_requests
      INTO s_row
      FROM public.member_ai_settings s
      WHERE s.tenant_id = p_tenant_id;
    IF FOUND THEN
      v_actor_hourly_limit := GREATEST(
        COALESCE(CASE WHEN p_is_authenticated THEN s_row.per_member_hourly_limit * 3 ELSE s_row.per_ip_hourly_limit * 3 END, v_actor_hourly_limit),
        20
      );
      v_tenant_monthly_limit := GREATEST(COALESCE(s_row.tenant_monthly_limit * 2, v_tenant_monthly_limit), 2000);
      v_max_concurrent := GREATEST(COALESCE(s_row.max_concurrent_requests * 2, v_max_concurrent), 4);
    END IF;
  END IF;

  SELECT count(*) INTO actor_used
    FROM public.form_ai_journey_usage_event
    WHERE tenant_id = p_tenant_id
      AND actor_hash = p_actor_hash
      AND status IN ('reserved', 'succeeded')
      AND created_at >= now() - interval '1 hour';

  IF actor_used >= v_actor_hourly_limit THEN
    INSERT INTO public.form_ai_journey_usage_event (
      tenant_id, form_id, actor_hash, is_authenticated, request_hash, status, completed_at
    ) VALUES (
      p_tenant_id, p_form_id, p_actor_hash, p_is_authenticated, p_request_hash, 'blocked', now()
    );
    RETURN QUERY SELECT false, NULL::uuid, 'FORM_AI_JOURNEY_RATE_LIMITED',
      'You have reached the hourly limit for the AI assistant. Please try again later or switch to the standard form.';
    RETURN;
  END IF;

  SELECT count(*) INTO active_count
    FROM public.form_ai_journey_usage_event
    WHERE tenant_id = p_tenant_id
      AND status = 'reserved';

  IF active_count >= v_max_concurrent THEN
    RETURN QUERY SELECT false, NULL::uuid, 'FORM_AI_JOURNEY_BUSY',
      'The AI assistant is busy right now. Please try again in a moment.';
    RETURN;
  END IF;

  SELECT count(*) INTO tenant_used
    FROM public.form_ai_journey_usage_event
    WHERE tenant_id = p_tenant_id
      AND status IN ('reserved', 'succeeded')
      AND created_at >= date_trunc('month', now());

  IF tenant_used >= v_tenant_monthly_limit THEN
    RETURN QUERY SELECT false, NULL::uuid, 'FORM_AI_JOURNEY_MONTHLY_LIMIT',
      'This organisation has reached its monthly AI assistant limit. Please switch to the standard form.';
    RETURN;
  END IF;

  SELECT count(*) INTO platform_used
    FROM public.form_ai_journey_usage_event
    WHERE status IN ('reserved', 'succeeded')
      AND created_at >= date_trunc('month', now());

  IF platform_used >= platform_monthly_limit THEN
    RETURN QUERY SELECT false, NULL::uuid, 'FORM_AI_JOURNEY_PLATFORM_LIMIT',
      'The AI assistant is temporarily unavailable. Please switch to the standard form.';
    RETURN;
  END IF;

  INSERT INTO public.form_ai_journey_usage_event (
    tenant_id, form_id, actor_hash, is_authenticated, request_hash, status, lease_expires_at
  ) VALUES (
    p_tenant_id, p_form_id, p_actor_hash, p_is_authenticated, p_request_hash, 'reserved', now() + interval '2 minutes'
  ) RETURNING id INTO event_id;

  RETURN QUERY SELECT true, event_id, NULL::text, NULL::text;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_form_ai_journey_usage(uuid, uuid, text, boolean, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_form_ai_journey_usage(uuid, uuid, text, boolean, text) TO service_role;

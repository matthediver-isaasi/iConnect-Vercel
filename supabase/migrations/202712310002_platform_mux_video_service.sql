BEGIN;
SET LOCAL lock_timeout = '5s';

-- Platform Mux Video Service (Task #6286)
-- Multi-tenant video assets, reference tracking, webhook idempotency, daily usage rollups,
-- and per-tenant allowances / upload restriction settings.

CREATE TABLE IF NOT EXISTS public.video_asset (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  title text NOT NULL DEFAULT '',
  description text,
  environment text NOT NULL DEFAULT 'production' CHECK (environment IN ('development', 'production')),
  mux_upload_id text UNIQUE,
  mux_asset_id text UNIQUE,
  mux_playback_id text,
  playback_policy text NOT NULL DEFAULT 'signed' CHECK (playback_policy IN ('signed', 'public')),
  status text NOT NULL DEFAULT 'uploading' CHECK (status IN ('uploading', 'processing', 'ready', 'failed', 'deleted')),
  error_message text,
  original_filename text,
  mime_type text,
  file_size_bytes bigint CHECK (file_size_bytes IS NULL OR file_size_bytes >= 0),
  duration_seconds numeric(12, 3) CHECK (duration_seconds IS NULL OR duration_seconds >= 0),
  aspect_ratio text,
  max_stored_resolution text,
  max_stored_frame_rate numeric(6, 2),
  thumbnail_url text,
  thumbnail_time_seconds numeric(10, 3) CHECK (thumbnail_time_seconds IS NULL OR thumbnail_time_seconds >= 0),
  caption_tracks jsonb NOT NULL DEFAULT '[]'::jsonb,
  retention_hold boolean NOT NULL DEFAULT false,
  retention_hold_reason text,
  retention_hold_until timestamptz,
  passthrough_metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  encoding_usage_recorded boolean NOT NULL DEFAULT false,
  created_by_kind text CHECK (created_by_kind IS NULL OR created_by_kind IN ('member', 'tenant_user', 'platform_owner', 'system')),
  created_by_id text,
  created_by_name text,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_video_asset_tenant_status_created
  ON public.video_asset (tenant_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_video_asset_tenant_active
  ON public.video_asset (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL AND status <> 'deleted';

CREATE INDEX IF NOT EXISTS idx_video_asset_mux_asset_id
  ON public.video_asset (mux_asset_id)
  WHERE mux_asset_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_video_asset_mux_upload_id
  ON public.video_asset (mux_upload_id)
  WHERE mux_upload_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.video_asset_reference (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  video_asset_id uuid NOT NULL,
  consumer_type text NOT NULL CHECK (length(btrim(consumer_type)) BETWEEN 1 AND 80),
  consumer_id text NOT NULL CHECK (length(btrim(consumer_id)) BETWEEN 1 AND 200),
  consumer_label text CHECK (consumer_label IS NULL OR length(consumer_label) <= 300),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, video_asset_id, consumer_type, consumer_id),
  FOREIGN KEY (tenant_id, video_asset_id)
    REFERENCES public.video_asset (tenant_id, id)
    ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_video_asset_reference_asset
  ON public.video_asset_reference (tenant_id, video_asset_id);

CREATE INDEX IF NOT EXISTS idx_video_asset_reference_consumer
  ON public.video_asset_reference (tenant_id, consumer_type, consumer_id);

CREATE TABLE IF NOT EXISTS public.video_webhook_event (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mux_event_id text NOT NULL UNIQUE,
  event_type text NOT NULL,
  environment text NOT NULL DEFAULT 'production' CHECK (environment IN ('development', 'production')),
  mux_asset_id text,
  mux_upload_id text,
  tenant_id uuid REFERENCES public.tenant(id) ON DELETE SET NULL,
  processing_status text NOT NULL DEFAULT 'pending' CHECK (processing_status IN ('pending', 'processed', 'skipped', 'failed')),
  processing_error text,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  received_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_video_webhook_event_asset
  ON public.video_webhook_event (mux_asset_id)
  WHERE mux_asset_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_video_webhook_event_received
  ON public.video_webhook_event (received_at DESC);

CREATE TABLE IF NOT EXISTS public.video_usage_daily (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  usage_date date NOT NULL,
  stored_video_count integer NOT NULL DEFAULT 0 CHECK (stored_video_count >= 0),
  stored_duration_seconds numeric(14, 3) NOT NULL DEFAULT 0 CHECK (stored_duration_seconds >= 0),
  streaming_seconds numeric(14, 3) NOT NULL DEFAULT 0 CHECK (streaming_seconds >= 0),
  encoding_seconds numeric(14, 3) NOT NULL DEFAULT 0 CHECK (encoding_seconds >= 0),
  playback_token_count integer NOT NULL DEFAULT 0 CHECK (playback_token_count >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, usage_date)
);

CREATE INDEX IF NOT EXISTS idx_video_usage_daily_date_tenant
  ON public.video_usage_daily (usage_date DESC, tenant_id);

CREATE TABLE IF NOT EXISTS public.tenant_video_settings (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenant(id) ON DELETE CASCADE,
  storage_allowance_minutes integer NOT NULL DEFAULT 600 CHECK (storage_allowance_minutes >= 0),
  monthly_streaming_allowance_minutes integer NOT NULL DEFAULT 6000 CHECK (monthly_streaming_allowance_minutes >= 0),
  warning_threshold_percent integer NOT NULL DEFAULT 80 CHECK (warning_threshold_percent BETWEEN 1 AND 100),
  uploads_restricted boolean NOT NULL DEFAULT false,
  restriction_reason text,
  max_video_duration_seconds integer CHECK (max_video_duration_seconds IS NULL OR max_video_duration_seconds > 0),
  storage_cost_per_minute_usd numeric(10, 6) NOT NULL DEFAULT 0.003000 CHECK (storage_cost_per_minute_usd >= 0),
  streaming_cost_per_minute_usd numeric(10, 6) NOT NULL DEFAULT 0.001200 CHECK (streaming_cost_per_minute_usd >= 0),
  encoding_cost_per_minute_usd numeric(10, 6) NOT NULL DEFAULT 0.015000 CHECK (encoding_cost_per_minute_usd >= 0),
  updated_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Guard against soft-deleting or hard-deleting a video asset while active content references
-- or an active retention hold exist. Uses PT409 (never 40001).
CREATE OR REPLACE FUNCTION public.guard_video_asset_deletion()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_ref_count integer;
  v_deleting boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_deleting := true;
  ELSE
    v_deleting := (
      (NEW.status = 'deleted' AND OLD.status IS DISTINCT FROM 'deleted')
      OR (NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL)
    );
  END IF;

  IF NOT v_deleting THEN
    RETURN NEW;
  END IF;

  IF OLD.retention_hold = true
     AND (OLD.retention_hold_until IS NULL OR OLD.retention_hold_until > now()) THEN
    RAISE EXCEPTION 'Cannot delete video asset while a retention hold is active'
      USING ERRCODE = 'PT409';
  END IF;

  SELECT count(*) INTO v_ref_count
  FROM public.video_asset_reference
  WHERE tenant_id = OLD.tenant_id
    AND video_asset_id = OLD.id;

  IF v_ref_count > 0 THEN
    RAISE EXCEPTION 'Cannot delete video asset while % active content reference(s) remain', v_ref_count
      USING ERRCODE = 'PT409';
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_video_asset_deletion ON public.video_asset;
CREATE TRIGGER trg_guard_video_asset_deletion
  BEFORE DELETE OR UPDATE OF status, deleted_at
  ON public.video_asset
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_video_asset_deletion();

-- Atomic increment for daily streaming, encoding, and playback token usage.
CREATE OR REPLACE FUNCTION public.record_video_usage_delta(
  p_tenant_id uuid,
  p_usage_date date DEFAULT (now() AT TIME ZONE 'UTC')::date,
  p_streaming_seconds numeric DEFAULT 0,
  p_encoding_seconds numeric DEFAULT 0,
  p_playback_token_delta integer DEFAULT 0
)
RETURNS public.video_usage_daily
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_row public.video_usage_daily;
  v_stream numeric := GREATEST(COALESCE(p_streaming_seconds, 0), 0);
  v_encode numeric := GREATEST(COALESCE(p_encoding_seconds, 0), 0);
  v_tokens integer := GREATEST(COALESCE(p_playback_token_delta, 0), 0);
BEGIN
  INSERT INTO public.video_usage_daily (
    tenant_id,
    usage_date,
    streaming_seconds,
    encoding_seconds,
    playback_token_count,
    updated_at
  )
  VALUES (
    p_tenant_id,
    p_usage_date,
    v_stream,
    v_encode,
    v_tokens,
    now()
  )
  ON CONFLICT (tenant_id, usage_date)
  DO UPDATE SET
    streaming_seconds = public.video_usage_daily.streaming_seconds + EXCLUDED.streaming_seconds,
    encoding_seconds = public.video_usage_daily.encoding_seconds + EXCLUDED.encoding_seconds,
    playback_token_count = public.video_usage_daily.playback_token_count + EXCLUDED.playback_token_count,
    updated_at = now()
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;

-- Recompute today's active stored video count and total stored duration for a tenant.
CREATE OR REPLACE FUNCTION public.sync_tenant_video_storage_snapshot(
  p_tenant_id uuid,
  p_usage_date date DEFAULT (now() AT TIME ZONE 'UTC')::date
)
RETURNS public.video_usage_daily
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_count integer;
  v_duration numeric(14, 3);
  v_row public.video_usage_daily;
BEGIN
  SELECT
    count(*)::integer,
    COALESCE(SUM(duration_seconds), 0)::numeric(14, 3)
  INTO v_count, v_duration
  FROM public.video_asset
  WHERE tenant_id = p_tenant_id
    AND status = 'ready'
    AND deleted_at IS NULL;

  INSERT INTO public.video_usage_daily (
    tenant_id,
    usage_date,
    stored_video_count,
    stored_duration_seconds,
    updated_at
  )
  VALUES (
    p_tenant_id,
    p_usage_date,
    v_count,
    v_duration,
    now()
  )
  ON CONFLICT (tenant_id, usage_date)
  DO UPDATE SET
    stored_video_count = EXCLUDED.stored_video_count,
    stored_duration_seconds = EXCLUDED.stored_duration_seconds,
    updated_at = now()
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;

-- Row Level Security and strict role grants
ALTER TABLE public.video_asset ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.video_asset_reference ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.video_webhook_event ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.video_usage_daily ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_video_settings ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON
  public.video_asset,
  public.video_asset_reference,
  public.video_webhook_event,
  public.video_usage_daily,
  public.tenant_video_settings
FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON
  public.video_asset,
  public.video_asset_reference,
  public.video_webhook_event,
  public.video_usage_daily,
  public.tenant_video_settings
TO service_role;

REVOKE ALL ON FUNCTION
  public.guard_video_asset_deletion(),
  public.record_video_usage_delta(uuid, date, numeric, numeric, integer),
  public.sync_tenant_video_storage_snapshot(uuid, date)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
  public.record_video_usage_delta(uuid, date, numeric, numeric, integer),
  public.sync_tenant_video_storage_snapshot(uuid, date)
TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

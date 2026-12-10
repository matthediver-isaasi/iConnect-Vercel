-- Forward-only migration: add nullable Zoom Webinars Plus metadata to zoom_webinar.
-- Preserves all existing classic Zoom Webinars (webinar_mode defaults to 'standard').
-- Do NOT replay; install only with explicit owner approval.

ALTER TABLE public.zoom_webinar
  ADD COLUMN IF NOT EXISTS webinar_mode TEXT NOT NULL DEFAULT 'standard',
  ADD COLUMN IF NOT EXISTS zoom_events_event_id TEXT,
  ADD COLUMN IF NOT EXISTS zoom_events_hub_id TEXT,
  ADD COLUMN IF NOT EXISTS zoom_events_ticket_type_id TEXT,
  ADD COLUMN IF NOT EXISTS zoom_events_status TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'zoom_webinar_webinar_mode_check'
      AND conrelid = 'public.zoom_webinar'::regclass
  ) THEN
    ALTER TABLE public.zoom_webinar
      ADD CONSTRAINT zoom_webinar_webinar_mode_check
      CHECK (webinar_mode IN ('standard', 'webinars_plus'));
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS idx_zoom_webinar_tenant_zoom_events_event_id
  ON public.zoom_webinar (tenant_id, zoom_events_event_id)
  WHERE zoom_events_event_id IS NOT NULL;

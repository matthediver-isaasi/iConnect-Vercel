-- Zoom registrations of simple-event bookings for training agenda-item
-- meetings/webinars (one row per booking and agenda item).
--
-- Written only by the server (service role) after Zoom has accepted or
-- returned an existing registration. A cancelled booking or a transferred
-- attendee keeps its row with cancelled_at set; re-registration of the same
-- booking and agenda target reuses the row.
--
-- Installation requires owner approval. Until installed, bookers are still
-- registered with Zoom; only the stored registrant ID is unavailable.

DO $$
BEGIN
  IF to_regclass('public.booking_agenda_zoom_registration') IS NOT NULL THEN
    RAISE EXCEPTION 'booking_agenda_zoom_registration already exists; do not replay this migration';
  END IF;
END $$;

CREATE TABLE public.booking_agenda_zoom_registration (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  event_id uuid NOT NULL REFERENCES public.event(id) ON DELETE CASCADE,
  booking_id uuid NOT NULL REFERENCES public.booking(id) ON DELETE CASCADE,
  agenda_item_id uuid NOT NULL REFERENCES public.event_agenda_item(id) ON DELETE CASCADE,
  zoom_kind text NOT NULL CHECK (zoom_kind IN ('meetings', 'webinars')),
  zoom_provider_id text NOT NULL CHECK (zoom_provider_id ~ '^[0-9]{1,20}$'),
  registrant_id text NOT NULL CHECK (length(registrant_id) BETWEEN 1 AND 200),
  attendee_email text NOT NULL CHECK (length(attendee_email) BETWEEN 3 AND 320),
  registered_at timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  CONSTRAINT booking_agenda_zoom_registration_target
    UNIQUE (booking_id, agenda_item_id, zoom_kind, zoom_provider_id)
);

CREATE INDEX booking_agenda_zoom_registration_agenda
  ON public.booking_agenda_zoom_registration (tenant_id, agenda_item_id)
  WHERE cancelled_at IS NULL;

CREATE INDEX booking_agenda_zoom_registration_event
  ON public.booking_agenda_zoom_registration (tenant_id, event_id);

ALTER TABLE public.booking_agenda_zoom_registration ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.booking_agenda_zoom_registration FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.booking_agenda_zoom_registration TO service_role;
REVOKE DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.booking_agenda_zoom_registration FROM service_role;

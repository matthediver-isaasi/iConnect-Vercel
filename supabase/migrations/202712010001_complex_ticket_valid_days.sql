-- Tickets limited by day as well as track (complex events).
--
-- PREPARED, NOT APPLIED. Requires explicit owner approval before installation
-- on DEST. Application code tolerates these columns being absent: a missing
-- column is read as "all days", which is the existing behaviour.
--
-- all_days   : true (default) = ticket covers every event day.
-- valid_days : when all_days = false, the local calendar dates (YYYY-MM-DD,
--              in the event's timezone) on which the ticket covers sessions.
--              Saved choices are never rewritten when the schedule changes.
-- Existing rows get all_days = true and valid_days = '[]', so every existing
-- ticket behaves exactly as before.

BEGIN;

ALTER TABLE public.complex_event_ticket_class
  ADD COLUMN IF NOT EXISTS all_days boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS valid_days jsonb NOT NULL DEFAULT '[]'::jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'complex_event_ticket_class_valid_days_array'
      AND conrelid = 'public.complex_event_ticket_class'::regclass
  ) THEN
    ALTER TABLE public.complex_event_ticket_class
      ADD CONSTRAINT complex_event_ticket_class_valid_days_array
      CHECK (jsonb_typeof(valid_days) = 'array');
  END IF;
END $$;

COMMENT ON COLUMN public.complex_event_ticket_class.all_days IS
  'When true (default) the ticket covers every event day; when false only valid_days.';
COMMENT ON COLUMN public.complex_event_ticket_class.valid_days IS
  'Local calendar dates (YYYY-MM-DD, event timezone) the ticket covers when all_days is false.';

NOTIFY pgrst, 'reload schema';

COMMIT;

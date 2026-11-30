-- Additive only. Requires separate owner approval before installation on any live database.
ALTER TABLE public.complex_event_ticket_class
  ADD COLUMN IF NOT EXISTS confirmation_explainer text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS confirmation_positive_label text NOT NULL DEFAULT 'Confirm',
  ADD COLUMN IF NOT EXISTS confirmation_negative_label text NOT NULL DEFAULT 'Cancel';
NOTIFY pgrst, 'reload schema';

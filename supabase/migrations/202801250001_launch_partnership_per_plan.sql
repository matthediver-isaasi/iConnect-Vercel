-- Launch Partnership wording and workshop details move from the shared offering
-- to each plan's package. The current shared values are copied to every plan.
-- The old columns stay, so the released app keeps working until it is replaced.
--
-- Apply once, after 202801200001_launch_partnership.sql.

BEGIN;

ALTER TABLE public.launch_partnership_package
  ADD COLUMN IF NOT EXISTS offering_name TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS short_description TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS full_description TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS included_services JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(included_services) = 'array'),
  ADD COLUMN IF NOT EXISTS workshop_name TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS workshop_description TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS workshop_delivery_options TEXT[] NOT NULL DEFAULT '{}'
    CHECK (workshop_delivery_options <@ ARRAY['premises', 'online', 'agreed_location']);

UPDATE public.launch_partnership_package AS p SET
  offering_name = o.name,
  short_description = o.short_description,
  full_description = o.full_description,
  included_services = o.included_services,
  workshop_name = o.workshop_name,
  workshop_description = o.workshop_description,
  workshop_delivery_options = o.workshop_delivery_options
FROM public.launch_partnership AS o
WHERE p.offering_name = '';

NOTIFY pgrst, 'reload schema';
COMMIT;

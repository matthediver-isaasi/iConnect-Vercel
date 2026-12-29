-- Workshop terms and conditions per plan. Blank means the general terms in the
-- Workshop settings apply, so nothing changes until a plan is given its own.
--
-- Apply once, after 202801250001_launch_partnership_per_plan.sql.

BEGIN;

ALTER TABLE public.launch_partnership_package
  ADD COLUMN IF NOT EXISTS workshop_terms TEXT NOT NULL DEFAULT '';

NOTIFY pgrst, 'reload schema';
COMMIT;

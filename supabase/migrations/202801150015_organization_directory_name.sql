-- Add core organisation field `directory_name` used in directories and
-- iEdit / Canvas builder elements, falling back to `name` when blank so
-- `organization.name` remains protected for invoicing flows.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

ALTER TABLE public.organization
  ADD COLUMN IF NOT EXISTS directory_name text;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- Deleting a whole workspace was refused once it had a CPD points record (the
-- award job writes one even when no points are given, for example for a sample
-- conference booking). Only the workspace being deleted by
-- platform_delete_tenant may have its CPD records removed; they still cannot be
-- changed, or deleted in any other way.
--
-- Apply once. Changes no data.

BEGIN;

CREATE OR REPLACE FUNCTION public.protect_member_cpd_points_ledger()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE'
     -- Set only inside platform_delete_tenant, for that transaction.
     AND to_jsonb(OLD)->>'tenant_id' = NULLIF(current_setting('app.deleting_tenant', true), '') THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'CPD points ledger entries are immutable';
END $$;

COMMIT;

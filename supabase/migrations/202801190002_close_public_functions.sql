-- Close elevated database functions that the public key could call.
--
-- Apply once. Changes no data and no function body, only who may execute.
-- Duplicate member removal is withdrawn from everyone, the app included: the
-- function works across all tenants.

BEGIN;

DO $$
DECLARE
  f regprocedure;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname IN (
       'execute_duplicate_members', 'preview_duplicate_members',
       'process_member_import_batch', 'process_organization_import_batch',
       'reactivate_speaker_award_grant', 'department_current_set_assert_relationship_pins')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
    IF f::text LIKE 'execute_duplicate_members(%' THEN
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM service_role', f);
    ELSE
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
    END IF;
  END LOOP;
END
$$;

NOTIFY pgrst, 'reload schema';
COMMIT;

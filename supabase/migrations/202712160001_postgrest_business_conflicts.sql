-- Stop endless PostgREST retry loops caused by business conflicts raised as 40001.
--
-- PostgREST treats SQLSTATE 40001 (serialization_failure) as retryable and
-- re-runs the whole transaction indefinitely. Every explicit
-- `RAISE ... USING ERRCODE='40001'` in this database is an application-level
-- conflict (stale version, changed evidence, ownership or state check) that can
-- never succeed on retry; on 2026-12-03 two such raises (issue_sales_quote and
-- the member_start_owner_fence trigger) kept production at ~3,600 errors/hour.
--
-- This migration keeps every live function body exactly as deployed and only
-- changes the error code to PT409, which PostgREST returns promptly as HTTP 409.
-- API adapters accept both codes. Genuine serialization failures raised by
-- PostgreSQL itself are unaffected.
--
-- Idempotent: a second run finds nothing to convert. Aborts if any explicit
-- 40001 raise remains afterwards.
BEGIN;
DO $conversion$
DECLARE f record; definition text; converted text; total integer := 0;
BEGIN
  FOR f IN
    SELECT p.oid, p.oid::regprocedure AS sig
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND p.prokind IN ('f', 'p')
       AND p.prosrc ~* 'ERRCODE\s*=\s*''40001'''
     ORDER BY 2::text
  LOOP
    definition := pg_get_functiondef(f.oid);
    converted := regexp_replace(definition, 'ERRCODE(\s*)=(\s*)''40001''', 'ERRCODE\1=\2''PT409''', 'gi');
    IF converted = definition THEN
      RAISE EXCEPTION 'Conflict code conversion found no raise in %', f.sig;
    END IF;
    EXECUTE converted;
    total := total + 1;
  END LOOP;
  IF EXISTS (
    SELECT FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
       AND p.prosrc ~* 'ERRCODE\s*=\s*''40001'''
  ) THEN
    RAISE EXCEPTION 'An explicit 40001 raise remains after conversion';
  END IF;
  RAISE NOTICE 'Converted % function(s) from 40001 to PT409', total;
END $conversion$;
COMMIT;

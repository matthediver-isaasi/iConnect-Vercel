BEGIN;
-- Patch only the two obsolete text requirements, preserving the installed
-- command's lifecycle, tenant, service-role, concurrency and audit checks.
DO $patch$
DECLARE
  function_oid oid := to_regprocedure('public.awards_configure(uuid,text,uuid,text,uuid,bigint,jsonb)');
  definition text;
  disposal_check text := E'\n          OR length(btrim(coalesce(a.retention_policy->>''disposal_authority'','''')))=0';
  hold_check text := E'\n          OR length(btrim(coalesce(a.retention_policy->>''legal_hold_policy'','''')))=0';
BEGIN
  IF function_oid IS NULL THEN RAISE EXCEPTION 'Awards configuration prerequisite is missing'; END IF;
  definition := pg_get_functiondef(function_oid);
  IF position(disposal_check IN definition)=0 AND position(hold_check IN definition)=0
    AND position('Positive retention period required' IN definition)>0 THEN
    RAISE NOTICE 'Awards period-only retention check is already installed';
    RETURN;
  END IF;
  IF position(disposal_check IN definition)=0 OR position(hold_check IN definition)=0
    OR position('Tenant retention and legal-hold policy required' IN definition)=0
    OR position('coalesce((a.retention_policy->>''retention_days'')::integer,0)<=0' IN definition)=0 THEN
    RAISE EXCEPTION 'Awards retention validation differs from the reviewed prerequisite';
  END IF;
  definition := replace(replace(definition,disposal_check,''),hold_check,'');
  definition := replace(definition,'Tenant retention and legal-hold policy required','Positive retention period required');
  EXECUTE definition;
END $patch$;
-- No stored policies or competition rows are changed; saved legacy text remains.
NOTIFY pgrst, 'reload schema';
COMMIT;

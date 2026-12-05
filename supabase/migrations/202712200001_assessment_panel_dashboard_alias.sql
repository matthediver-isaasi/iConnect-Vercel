BEGIN;
-- Forward-only repair of the exact installed dashboard body inspected on DEST.
-- No historical migration replay, table DML, grant changes or policy changes.
DO $repair$
DECLARE
  target oid := to_regprocedure('public.assessment_panel_dashboard(uuid,uuid,text,uuid,integer)');
  before_row pg_proc;
  after_row pg_proc;
  definition text;
  arguments_before text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('assessment_panel_dashboard_alias',0));
  IF target IS NULL THEN RAISE EXCEPTION 'Panel dashboard prerequisite missing'; END IF;
  SELECT * INTO STRICT before_row FROM pg_proc WHERE oid=target;
  IF md5(before_row.prosrc)<>'e07c6dc5896ea24af361369592090adf' THEN
    RAISE EXCEPTION 'Panel dashboard differs from reviewed baseline; inspect before repair';
  END IF;
  IF NOT before_row.prosecdef
    OR before_row.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog, public']
    OR has_function_privilege('anon',target,'EXECUTE')
    OR has_function_privilege('authenticated',target,'EXECUTE')
    OR NOT has_function_privilege('service_role',target,'EXECUTE') THEN
    RAISE EXCEPTION 'Panel dashboard security contract differs from reviewed baseline';
  END IF;
  definition:=pg_get_functiondef(target);
  arguments_before:=pg_get_function_arguments(target);
  -- Rename only the local variable and its four references, leaving the query
  -- alias j and every appointment/policy/tenant/conflict predicate unchanged.
  definition:=replace(definition,'j public.assessment_appointment;','panel_appointment public.assessment_appointment;');
  definition:=replace(definition,'j:=public.assessment_panel_authority','panel_appointment:=public.assessment_panel_authority');
  definition:=replace(definition,'AND j.role=ANY(r.moderation_discussion||r.moderation_proposers||r.moderation_approvers)) THEN',
    'AND panel_appointment.role=ANY(r.moderation_discussion||r.moderation_proposers||r.moderation_approvers)) THEN');
  definition:=replace(definition,'c.appointment_id=j.id','c.appointment_id=panel_appointment.id');
  definition:=replace(definition,'s.appointment_id=j.id','s.appointment_id=panel_appointment.id');
  EXECUTE definition;
  SELECT * INTO STRICT after_row FROM pg_proc WHERE oid=target;
  IF after_row.prosrc=before_row.prosrc OR
    -- CREATE OR REPLACE reparses default-expression source locations. Compare
    -- their rendered meaning rather than the internal location-bearing AST.
    pg_get_function_arguments(target) IS DISTINCT FROM arguments_before OR
    (to_jsonb(after_row)-'prosrc'-'proargdefaults') IS DISTINCT FROM (to_jsonb(before_row)-'prosrc'-'proargdefaults') THEN
    RAISE EXCEPTION 'Panel dashboard metadata changed unexpectedly';
  END IF;
END $repair$;
NOTIFY pgrst,'reload schema';
COMMIT;

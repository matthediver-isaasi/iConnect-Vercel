// Offline-only payload builder. Never opens a database connection or replays
// prerequisites. Use the reviewed payload with the verified DEST migration API.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const projectId = 'lvmzliemqnieeoruhkik';
export const migrationPath = 'supabase/migrations/202712260001_session_surveys.sql';
export const reviewedSha256 = '3873020e50c6eddba225b62b7df1c48f26631473f9f101b6d8fd38d125717550';
const hash = (text, algorithm = 'sha256') => createHash(algorithm).update(text).digest('hex');
const literal = text => `'${text.replaceAll("'", "''")}'`;
const signatures = [
  ['session_survey_assignment_guard()', false],
  ['session_survey_assign(jsonb,uuid[],boolean)', true],
  ['session_survey_authorize(jsonb,uuid)', false],
  ['session_survey_submission_guard()', false],
  ['create_session_survey_submission(jsonb,jsonb,uuid)', true],
  ['accept_session_anonymous_survey_completion(jsonb,jsonb,uuid,text,text,uuid)', true],
  ['session_survey_ready()', true],
];

export function buildSessionSurveyRelease({ mode, approved = false, reviewSha256, source } = {}) {
  source ??= readFileSync(new URL(`../${migrationPath}`, import.meta.url), 'utf8');
  const sha256 = hash(source);
  if (!['rehearse', 'apply'].includes(mode)) throw new Error('Choose rehearse or apply');
  if (!approved || reviewSha256 !== sha256 || sha256 !== reviewedSha256) {
    throw new Error('Explicit approval and the exact reviewed migration hash are required');
  }
  if (!/^BEGIN;$/m.test(source) || !/^COMMIT;\s*$/m.test(source)) {
    throw new Error('Unexpected migration transaction boundaries');
  }
  const body = source.replace(/^BEGIN;\r?\n/m, '').replace(/^COMMIT;\s*$/m, '');
  const functions = [...source.matchAll(/CREATE FUNCTION public\.(\w+)\([\s\S]*?AS \$\$([\s\S]*?)\$\$;/g)];
  if (functions.length !== signatures.length) throw new Error('Unexpected function count');
  const checks = signatures.map(([signature, service]) => {
    const name = signature.split('(')[0];
    const match = functions.find(f => f[1] === name);
    if (!match) throw new Error(`Missing source function ${name}`);
    return `
  SELECT * INTO fn FROM pg_proc WHERE oid=to_regprocedure(${literal(`public.${signature}`)});
  IF NOT FOUND OR NOT fn.prosecdef OR fn.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog, public']
    OR md5(fn.prosrc)<>${literal(hash(match[2], 'md5'))} THEN
    RAISE EXCEPTION 'Function source/security mismatch: ${name}';
  END IF;
  IF has_function_privilege('anon',fn.oid,'EXECUTE')
    OR has_function_privilege('authenticated',fn.oid,'EXECUTE')
    OR has_function_privilege('service_role',fn.oid,'EXECUTE') IS DISTINCT FROM ${service}
    OR EXISTS(SELECT 1 FROM aclexplode(coalesce(fn.proacl,acldefault('f',fn.proowner))) a
      WHERE a.grantee=0 AND a.privilege_type='EXECUTE') THEN
    RAISE EXCEPTION 'Function grants mismatch: ${name}';
  END IF;`;
  }).join('\n');
  const sql = `DO $session_survey_release$
DECLARE
  before_assignments text; before_submissions text;
  assignment_count bigint; submission_count bigint; fn record;
BEGIN
  PERFORM set_config('lock_timeout','5s',true);
  PERFORM set_config('statement_timeout','60s',true);
  -- The caller must pin the migration API project_id to the exported DEST ref.
  IF current_database()<>'postgres' THEN
    RAISE EXCEPTION 'Unexpected database';
  END IF;
  IF NOT pg_try_advisory_xact_lock(hashtextextended('iconn:session-surveys:202712260001',0)) THEN
    RAISE EXCEPTION 'Another session-survey rollout is running';
  END IF;
  IF EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public'
      AND table_name='event_survey_assignment'
      AND column_name IN ('session_id','session_title','require_session_attendance'))
    OR EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='public' AND p.proname IN (${signatures.map(([s]) => literal(s.split('(')[0])).join(',')}))
    OR EXISTS(SELECT 1 FROM supabase_migrations.schema_migrations
      WHERE name='session_surveys' OR version='202712260001') THEN
    RAISE EXCEPTION 'Session-survey objects/history already exist; do not replay';
  END IF;
  IF md5(pg_get_functiondef('public.create_survey_submission(jsonb,jsonb)'::regprocedure))
      <>'ae8e4314c70c76b58adfba976f855be0'
    OR md5(pg_get_functiondef('public.accept_anonymous_survey_completion(jsonb,jsonb,uuid,text,text)'::regprocedure))
      <>'b4475885d9abd5031144ac9c2bcb3856' THEN
    RAISE EXCEPTION 'Existing acceptance engines changed; inspect before continuing';
  END IF;
  LOCK TABLE public.event_survey_assignment,public.form_submission IN SHARE ROW EXCLUSIVE MODE;
  SELECT count(*),md5(coalesce(string_agg(md5(to_jsonb(a)::text),'' ORDER BY id),''))
    INTO assignment_count,before_assignments FROM public.event_survey_assignment a;
  SELECT count(*),md5(coalesce(string_agg(md5(to_jsonb(s)::text),'' ORDER BY id),''))
    INTO submission_count,before_submissions FROM public.form_submission s;
  IF encode(extensions.digest(convert_to(${literal(source)},'UTF8'),'sha256'),'hex')<>${literal(sha256)} THEN
    RAISE EXCEPTION 'Transmitted migration hash mismatch';
  END IF;
  EXECUTE $session_survey_body$${body}$session_survey_body$;
  ${checks}
  IF (SELECT count(*) FROM public.event_survey_assignment)<>assignment_count
    OR (SELECT md5(coalesce(string_agg(md5((to_jsonb(a)-ARRAY['session_id','session_title','require_session_attendance'])::text),'' ORDER BY id),''))
      FROM public.event_survey_assignment a)<>before_assignments
    OR EXISTS(SELECT 1 FROM public.event_survey_assignment
      WHERE session_id IS NOT NULL OR session_title IS NOT NULL OR require_session_attendance)
    OR (SELECT count(*) FROM public.form_submission)<>submission_count
    OR (SELECT md5(coalesce(string_agg(md5(to_jsonb(s)::text),'' ORDER BY id),''))
      FROM public.form_submission s)<>before_submissions THEN
    RAISE EXCEPTION 'Existing assignments/responses changed';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.event_survey_assignment'::regclass
      AND conname='session_survey_parent_check' AND contype='c' AND convalidated)
    OR NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.event_survey_assignment'::regclass
      AND confrelid='public.complex_event_session'::regclass AND confdeltype='r' AND convalidated)
    OR NOT EXISTS(SELECT 1 FROM pg_index WHERE indexrelid='public.session_survey_active_unique'::regclass
      AND indisunique AND indisvalid AND indpred IS NOT NULL)
    OR (SELECT count(*) FROM pg_trigger WHERE NOT tgisinternal AND tgenabled='O'
      AND ((tgrelid='public.event_survey_assignment'::regclass AND tgname='session_survey_assignment_scope')
        OR (tgrelid='public.form_submission'::regclass AND tgname='session_survey_verified_acceptance')))<>2 THEN
    RAISE EXCEPTION 'Session-survey constraints/index/triggers not ready';
  END IF;
  IF md5(pg_get_functiondef('public.create_survey_submission(jsonb,jsonb)'::regprocedure))
      <>'ae8e4314c70c76b58adfba976f855be0'
    OR md5(pg_get_functiondef('public.accept_anonymous_survey_completion(jsonb,jsonb,uuid,text,text)'::regprocedure))
      <>'b4475885d9abd5031144ac9c2bcb3856' THEN
    RAISE EXCEPTION 'Acceptance engines were modified';
  END IF;
  SET LOCAL ROLE service_role;
  IF public.session_survey_ready() IS DISTINCT FROM true THEN RAISE EXCEPTION 'Readiness failed'; END IF;
  RESET ROLE;
  ${mode === 'rehearse'
    ? "RAISE EXCEPTION 'SESSION_SURVEY_REHEARSAL_OK: source, grants, constraints and existing data verified; rollback required' USING ERRCODE='P0001';"
    : "NOTIFY pgrst,'reload schema';"}
END $session_survey_release$;`;
  return { projectId, name: mode === 'apply' ? 'session_surveys' : 'session_surveys_rehearsal', sha256, sql };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const mode = process.argv.includes('--apply') ? 'apply' : 'rehearse';
  const reviewSha256 = process.argv.find(a => a.startsWith('--review-sha256='))?.split('=')[1];
  console.log(JSON.stringify(buildSessionSurveyRelease({
    mode, approved: process.argv.includes('--approved'), reviewSha256,
  })));
}

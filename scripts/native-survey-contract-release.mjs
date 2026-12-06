// Offline payload builder only. No connections, credentials or prerequisite replay.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const projectId = 'lvmzliemqnieeoruhkik';
export const migrationPath = 'supabase/migrations/202712270001_native_survey_contract.sql';
export const reviewedSha256 = 'd38e357e9b7c5adedee0a77bdc97a2bede59c44bdc6305ef75a7aea16b0439d4';
const hash = (text, algorithm = 'sha256') => createHash(algorithm).update(text).digest('hex');
const literal = text => `'${text.replaceAll("'", "''")}'`;
const signatures = [
  'native_survey_expire()', 'native_survey_receipt(jsonb)',
  'native_survey_attempt(jsonb,jsonb,jsonb,jsonb,uuid,text)', 'native_survey_ready()',
];
const dependencies = [
  ['session_survey_ready()', '9f1b73be5aa217277eddb0315c6cf196'],
  ['create_session_survey_submission(jsonb,jsonb,uuid)', '5ecc2bc513ce73b6170a4fa2ff2c33d6'],
  ['accept_session_anonymous_survey_completion(jsonb,jsonb,uuid,text,text,uuid)', '62646f075d52dac11e2bc2d8e8842388'],
  ['session_survey_authorize(jsonb,uuid)', '9a72acb74f19c736426d15a7bbbfe297'],
  ['create_survey_submission(jsonb,jsonb)', 'ae8e4314c70c76b58adfba976f855be0'],
  ['accept_anonymous_survey_completion(jsonb,jsonb,uuid,text,text)', 'b4475885d9abd5031144ac9c2bcb3856'],
  ['publish_survey(uuid,uuid,jsonb,jsonb,jsonb,jsonb,text)', '2caa6add62c370dc09cc44271fd2828b'],
  ['survey_version_immutable()', 'ed4a99d28d071ff7ba18df6e8ddda9cc'],
];
const tables = ['form', 'event_survey_assignment', 'form_submission', 'survey_version', 'survey_answer', 'survey_completion'];

export function buildNativeSurveyRelease({ mode, approved = false, reviewSha256, source } = {}) {
  source ??= readFileSync(new URL(`../${migrationPath}`, import.meta.url), 'utf8');
  const sha256 = hash(source);
  if (!['rehearse', 'apply'].includes(mode)) throw new Error('Choose rehearse or apply');
  if (!approved || reviewSha256 !== sha256 || sha256 !== reviewedSha256)
    throw new Error('Explicit approval and exact reviewed hash are required');
  if (!/^BEGIN;$/m.test(source) || !/^COMMIT;\s*$/m.test(source))
    throw new Error('Unexpected transaction boundaries');
  const body = source.replace(/^BEGIN;\r?\n/m, '').replace(/^COMMIT;\s*$/m, '');
  const functions = [...source.matchAll(/CREATE FUNCTION public\.(\w+)\([\s\S]*?AS \$\$([\s\S]*?)\$\$;/g)];
  if (functions.length !== signatures.length) throw new Error('Unexpected function count');
  const checks = signatures.map(signature => {
    const name = signature.split('(')[0], fn = functions.find(f => f[1] === name);
    if (!fn) throw new Error(`Missing ${name}`);
    return `
    SELECT * INTO fn FROM pg_proc WHERE oid=to_regprocedure(${literal(`public.${signature}`)});
    IF NOT FOUND OR NOT fn.prosecdef OR fn.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog, public']
      OR md5(fn.prosrc)<>${literal(hash(fn[2], 'md5'))}
      OR has_function_privilege('anon',fn.oid,'EXECUTE')
      OR has_function_privilege('authenticated',fn.oid,'EXECUTE')
      OR NOT has_function_privilege('service_role',fn.oid,'EXECUTE')
      OR EXISTS(SELECT 1 FROM aclexplode(coalesce(fn.proacl,acldefault('f',fn.proowner))) x
        WHERE x.grantee=0 AND x.privilege_type='EXECUTE') THEN
      RAISE EXCEPTION 'Native source/security mismatch: ${name}';
    END IF;`;
  }).join('\n');
  const depOids = dependencies.map(([s]) => `to_regprocedure(${literal(`public.${s}`)})`).join(',');
  const dependencyFingerprint = `SELECT jsonb_agg(jsonb_build_object('oid',p.oid,'def',md5(pg_get_functiondef(p.oid)),
    'owner',p.proowner,'acl',p.proacl,'settings',p.proconfig,'security',p.prosecdef) ORDER BY p.oid)
    FROM pg_proc p WHERE p.oid=ANY(ARRAY[${depOids}])`;
  const sql = `DO $native_survey_release$
DECLARE fn record; tab text; role_name text; privilege_name text;
  before_rows jsonb:='{}'::jsonb; after_rows jsonb:='{}'::jsonb;
  row_count bigint; fingerprint text; before_dependencies jsonb; after_dependencies jsonb;
BEGIN
  PERFORM set_config('lock_timeout','3s',true);
  PERFORM set_config('statement_timeout','60s',true);
  IF current_database()<>'postgres' THEN RAISE EXCEPTION 'Unexpected database'; END IF;
  IF NOT pg_try_advisory_xact_lock(hashtextextended('iconn:native-survey-contract:202712270001',0))
    THEN RAISE EXCEPTION 'Another native-survey rollout is running'; END IF;
  IF to_regclass('public.native_survey_attempt') IS NOT NULL
    OR EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='public' AND p.proname IN ('native_survey_attempt','native_survey_receipt','native_survey_expire','native_survey_ready'))
    OR EXISTS(SELECT 1 FROM supabase_migrations.schema_migrations
      WHERE name='native_survey_contract' OR version='202712270001') THEN
    RAISE EXCEPTION 'Native-survey objects/history already exist; do not replay';
  END IF;
  ${dependencies.map(([s, md5]) => `IF to_regprocedure(${literal(`public.${s}`)}) IS NULL
    OR md5(pg_get_functiondef(to_regprocedure(${literal(`public.${s}`)})))<>${literal(md5)}
    THEN RAISE EXCEPTION 'Prerequisite changed: ${s}'; END IF;`).join('\n')}
  before_dependencies:=(${dependencyFingerprint});
  LOCK TABLE ${tables.map(t => `public.${t}`).join(',')} IN SHARE MODE NOWAIT;
  FOREACH tab IN ARRAY ARRAY[${tables.map(literal).join(',')}] LOOP
    EXECUTE format('SELECT count(*),md5(coalesce(string_agg(md5(to_jsonb(r)::text),'''' ORDER BY id),'''')) FROM public.%I r',tab)
      INTO row_count,fingerprint;
    before_rows:=before_rows||jsonb_build_object(tab,jsonb_build_object('count',row_count,'hash',fingerprint));
  END LOOP;
  IF encode(extensions.digest(convert_to(${literal(source)},'UTF8'),'sha256'),'hex')<>${literal(sha256)}
    THEN RAISE EXCEPTION 'Transmitted source hash mismatch'; END IF;
  EXECUTE $native_survey_body$${body}$native_survey_body$;
  ${checks}
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.native_survey_attempt'::regclass)
    OR EXISTS(SELECT 1 FROM pg_policy WHERE polrelid='public.native_survey_attempt'::regclass)
    OR NOT EXISTS(SELECT 1 FROM pg_index WHERE indexrelid='public.native_survey_attempt_expiry'::regclass
      AND indisvalid AND indisready AND indpred IS NOT NULL)
    OR (SELECT count(*) FROM public.native_survey_attempt)<>0 THEN
    RAISE EXCEPTION 'Native receipt storage is not private/empty/ready';
  END IF;
  FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    FOREACH privilege_name IN ARRAY ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER'] LOOP
      IF has_table_privilege(role_name,'public.native_survey_attempt',privilege_name) THEN
        RAISE EXCEPTION 'Direct native receipt privilege: % %',role_name,privilege_name;
      END IF;
    END LOOP;
    FOREACH privilege_name IN ARRAY ARRAY['SELECT','INSERT','UPDATE','REFERENCES'] LOOP
      IF has_any_column_privilege(role_name,'public.native_survey_attempt',privilege_name) THEN
        RAISE EXCEPTION 'Direct native receipt column privilege: % %',role_name,privilege_name;
      END IF;
    END LOOP;
  END LOOP;
  FOREACH tab IN ARRAY ARRAY[${tables.map(literal).join(',')}] LOOP
    EXECUTE format('SELECT count(*),md5(coalesce(string_agg(md5(to_jsonb(r)::text),'''' ORDER BY id),'''')) FROM public.%I r',tab)
      INTO row_count,fingerprint;
    after_rows:=after_rows||jsonb_build_object(tab,jsonb_build_object('count',row_count,'hash',fingerprint));
  END LOOP;
  after_dependencies:=(${dependencyFingerprint});
  IF before_rows IS DISTINCT FROM after_rows OR before_dependencies IS DISTINCT FROM after_dependencies
    THEN RAISE EXCEPTION 'Existing survey data or function metadata changed'; END IF;
  SET LOCAL ROLE service_role;
  IF public.native_survey_ready() IS DISTINCT FROM true THEN RAISE EXCEPTION 'Native readiness failed'; END IF;
  RESET ROLE;
  ${mode === 'rehearse'
    ? "RAISE EXCEPTION 'NATIVE_SURVEY_REHEARSAL_OK: source, permissions and existing data verified; rollback required' USING ERRCODE='P0001';"
    : "NOTIFY pgrst,'reload schema';"}
END $native_survey_release$;`;
  return { projectId, name: mode === 'apply' ? 'native_survey_contract' : 'native_survey_contract_rehearsal', sha256, sql };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const reviewSha256 = process.argv.find(a => a.startsWith('--review-sha256='))?.split('=')[1];
  console.log(JSON.stringify(buildNativeSurveyRelease({
    mode: process.argv.includes('--apply') ? 'apply' : 'rehearse',
    approved: process.argv.includes('--approved'), reviewSha256,
  })));
}

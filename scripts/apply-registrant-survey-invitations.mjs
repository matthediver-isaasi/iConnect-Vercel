#!/usr/bin/env node
// Additive, pinned destination only. No source or generic DB fallback.
//   (no args)        print the reviewed migration hash; no connection, no writes
//   --rehearse       run the migration on DEST inside a transaction, verify, ROLLBACK
//   --apply --review-sha256=<hash>   apply and verify, COMMIT
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import pg from 'pg';

const args = process.argv.slice(2);
const migration = 'supabase/migrations/202612310051_registrant_survey_invitations.sql';
const project = 'lvmzliemqnieeoruhkik';
const sql = await readFile(new URL(`../${migration}`, import.meta.url), 'utf8');
const sha256 = createHash('sha256').update(`${migration}\n${sql}`).digest('hex');
if (args.some(arg => !['--apply', '--rehearse'].includes(arg) && !/^--review-sha256=[a-f0-9]{64}$/.test(arg))) throw new Error('Invalid argument');
const apply = args.includes('--apply');
const rehearse = args.includes('--rehearse');
if (apply && rehearse) throw new Error('Select either --rehearse or --apply');
if (!apply && !rehearse) {
  console.log(JSON.stringify({ dryRun: true, migration, project, sha256, writesPerformed: false }));
  process.exit(0);
}
if (apply && !args.includes(`--review-sha256=${sha256}`)) throw new Error('Exact reviewed migration hash required');
if (!process.env.DEST_DATABASE_URL || !process.env.DEST_SUPABASE_URL
  || new URL(process.env.DEST_SUPABASE_URL).hostname !== `${project}.supabase.co`) throw new Error('Pinned destination unavailable');
const target = new URL(process.env.DEST_DATABASE_URL);
if (!['aws-1-eu-central-1.pooler.supabase.com', `db.${project}.supabase.co`].includes(target.hostname)
  || (target.port && target.port !== '5432')
  || (target.hostname.endsWith('.pooler.supabase.com') && !decodeURIComponent(target.username).endsWith(`.${project}`))) throw new Error('SQL target mismatch');
for (const key of ['sslmode', 'sslcert', 'sslkey', 'sslrootcert']) target.searchParams.delete(key);
const response = await fetch('https://supabase-downloads.s3-ap-southeast-1.amazonaws.com/prod/ssl/prod-ca-2021.crt');
if (!response.ok) throw new Error('Provider CA unavailable');
const ca = await response.text();
if (!ca.includes('BEGIN CERTIFICATE')) throw new Error('Invalid provider CA');
const db = new pg.Client({ connectionString: target.toString(), ssl: { ca, rejectUnauthorized: true, servername: target.hostname } });
await db.connect();
// The migration file carries its own BEGIN/COMMIT. Strip them so the runner
// owns the single transaction and a rehearsal can roll everything back.
const body = sql.replace(/^BEGIN;\s*$/m, '').replace(/^COMMIT;\s*$/m, '');
if (body === sql || /^\s*(BEGIN|COMMIT);\s*$/m.test(body)) throw new Error('Unexpected migration transaction framing');
try {
  await db.query('BEGIN');
  await db.query("SET LOCAL lock_timeout='10s'; SET LOCAL statement_timeout='120s'");
  await db.query("SELECT pg_advisory_xact_lock(hashtext('registrant-survey-invitations'))");
  const identity = await db.query(`SELECT current_database()='postgres' AS db_ok,
    to_regclass('public.registrant_survey_delivery') IS NOT NULL AS registrant_delivery_ok,
    to_regclass('public.survey_invitation_delivery') IS NOT NULL AS view_ok,
    EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public'
      AND table_name='certificate_survey_credential' AND column_name='campaign_delivery_id') AS campaign_column_ok,
    to_regprocedure('public.create_certificate_survey_submission(jsonb,jsonb,text)') IS NOT NULL AS submission_ok,
    to_regprocedure('public.accept_anonymous_survey_completion(jsonb,jsonb,uuid,text,text)') IS NOT NULL AS anonymous_ok,
    to_regprocedure('public.confirm_survey_invitation_attendee(uuid,uuid,uuid,uuid,bigint,bigint,bigint,text)') IS NOT NULL AS confirm_ok`);
  const missing = Object.entries(identity.rows[0]).filter(([, value]) => value !== true).map(([key]) => key);
  if (missing.length) throw new Error(`Destination schema mismatch: ${missing.join(', ')}`);
  const before = await db.query(`SELECT
    EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public'
      AND table_name='certificate_survey_credential' AND column_name='registrant_delivery_id') AS already_installed,
    (SELECT count(*)::int FROM public.registrant_survey_delivery) AS registrant_deliveries,
    (SELECT count(*)::int FROM public.certificate_survey_credential) AS credentials`);
  await db.query(body);
  const verified = await db.query(`SELECT
    EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public'
      AND table_name='certificate_survey_credential' AND column_name='registrant_delivery_id') AS column_ok,
    pg_get_constraintdef((SELECT oid FROM pg_constraint WHERE conname='survey_credential_one_delivery'
      AND conrelid='public.certificate_survey_credential'::regclass)) LIKE '%registrant_delivery_id%' AS constraint_ok,
    EXISTS(SELECT 1 FROM pg_trigger WHERE NOT tgisinternal AND tgname='guard_registrant_survey_delivery') AS delivery_guard_ok,
    pg_get_viewdef('public.survey_invitation_delivery'::regclass) LIKE '%registrant_survey_delivery%' AS view_ok,
    pg_get_functiondef('public.guard_certificate_survey_credential()'::regprocedure) LIKE '%registrant_delivery_id%' AS credential_guard_ok,
    pg_get_functiondef('public.create_certificate_survey_submission(jsonb,jsonb,text)'::regprocedure) LIKE '%registrant_delivery_id%' AS submission_ok,
    pg_get_functiondef('public.accept_anonymous_survey_completion(jsonb,jsonb,uuid,text,text)'::regprocedure) LIKE '%registrant_delivery_id%' AS anonymous_ok,
    pg_get_functiondef('public.confirm_survey_invitation_attendee(uuid,uuid,uuid,uuid,bigint,bigint,bigint,text)'::regprocedure) LIKE '%registrant_delivery_id%' AS confirm_ok,
    NOT has_table_privilege('anon','public.survey_invitation_delivery','SELECT') AS anon_denied,
    NOT has_table_privilege('authenticated','public.survey_invitation_delivery','SELECT') AS member_denied,
    has_function_privilege('service_role','public.accept_anonymous_survey_completion(jsonb,jsonb,uuid,text,text)','EXECUTE') AS service_rpc,
    NOT has_function_privilege('authenticated','public.accept_anonymous_survey_completion(jsonb,jsonb,uuid,text,text)','EXECUTE') AS anonymous_rpc_denied,
    NOT has_function_privilege('authenticated','public.create_certificate_survey_submission(jsonb,jsonb,text)','EXECUTE') AS submission_rpc_denied,
    NOT has_function_privilege('authenticated','public.confirm_survey_invitation_attendee(uuid,uuid,uuid,uuid,bigint,bigint,bigint,text)','EXECUTE') AS confirm_rpc_denied`);
  const failed = Object.entries(verified.rows[0]).filter(([, value]) => value !== true).map(([key]) => key);
  if (failed.length) throw new Error(`Migration verification failed: ${failed.join(', ')}`);
  if (rehearse) {
    await db.query('ROLLBACK');
    console.log(JSON.stringify({ rehearsal: true, rolledBack: true, project, migration, sha256, before: before.rows[0], verification: verified.rows[0] }));
  } else {
    await db.query("NOTIFY pgrst,'reload schema'");
    await db.query('COMMIT');
    console.log(JSON.stringify({ applied: true, project, migration, sha256, before: before.rows[0], verification: verified.rows[0] }));
  }
} catch (error) {
  await db.query('ROLLBACK');
  throw error;
} finally { await db.end(); }

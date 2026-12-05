// Offline by default. Live writes require explicit owner approval of the hash.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { connectDestination } from './lib/member-index-destination.mjs';

export const migrationName = '202712200001_assessment_panel_dashboard_alias.sql';
export const signature = 'public.assessment_panel_dashboard(uuid,uuid,text,uuid,integer)';
const original = await readFile(new URL('../supabase/migrations/202701220045_assessment_panel_dashboard.sql', import.meta.url), 'utf8');
export const baseline = original.match(/AS \$\$([\s\S]*?)END \$\$;/)[1] + 'END ';
export const repaired = baseline
  .replace('j public.assessment_appointment;', 'panel_appointment public.assessment_appointment;')
  .replace('j:=public.assessment_panel_authority', 'panel_appointment:=public.assessment_panel_authority')
  .replace('AND j.role=ANY(r.moderation_discussion||r.moderation_proposers||r.moderation_approvers)) THEN',
    'AND panel_appointment.role=ANY(r.moderation_discussion||r.moderation_proposers||r.moderation_approvers)) THEN')
  .replace('c.appointment_id=j.id', 'c.appointment_id=panel_appointment.id')
  .replace('s.appointment_id=j.id', 's.appointment_id=panel_appointment.id');
assert.equal(createHash('md5').update(baseline).digest('hex'), 'e07c6dc5896ea24af361369592090adf');

export async function dashboardState(db) {
  const result = await db.query(`SELECT prosrc,proowner,proacl::text,prosecdef,proconfig,provolatile,prorettype
    FROM pg_proc WHERE oid=$1::regprocedure`, [signature]);
  assert.equal(result.rows.length, 1, 'Dashboard prerequisite missing');
  const grants = (await db.query(`SELECT
    has_function_privilege('anon',$1,'EXECUTE') anon,
    has_function_privilege('authenticated',$1,'EXECUTE') authenticated,
    has_function_privilege('service_role',$1,'EXECUTE') service`, [signature])).rows[0];
  assert.deepEqual(grants, { anon: false, authenticated: false, service: true });
  assert.equal(result.rows[0].prosecdef, true);
  assert.deepEqual(result.rows[0].proconfig, ['search_path=pg_catalog, public']);
  return result.rows[0];
}

export async function runRepair(db, mode, sql) {
  const write = ['--rehearse', '--apply'].includes(mode);
  await db.query(write ? 'BEGIN' : 'BEGIN READ ONLY');
  try {
    await db.query("SET LOCAL lock_timeout='2s'; SET LOCAL statement_timeout='15s'");
    const before = await dashboardState(db);
    assert.equal(before.prosrc, mode === '--verify' ? repaired : baseline, 'Dashboard body drift; inspect before proceeding');
    if (write) {
      // One outer transaction, including verification. Never execute embedded
      // COMMIT boundaries, which would make a rehearsal persist.
      const body = sql.replace(/^BEGIN;\s*/,'').replace(/\s*COMMIT;\s*$/,'');
      assert.ok(!/^\s*(?:BEGIN|COMMIT|ROLLBACK)\s*;\s*$/m.test(body));
      await db.query(body);
      const after = await dashboardState(db);
      assert.deepEqual(after, { ...before, prosrc: repaired }, 'Repair changed more than the reviewed local variable');
    }
    await db.query(mode === '--apply' ? 'COMMIT' : 'ROLLBACK');
    if (mode === '--rehearse') {
      await db.query('BEGIN READ ONLY');
      try { assert.deepEqual(await dashboardState(db), before, 'Rehearsal did not roll back'); }
      finally { await db.query('ROLLBACK'); }
    }
    return { mode, target: 'verified DEST', applied: mode === '--apply', customerWrites: 0 };
  } catch (error) {
    await db.query('ROLLBACK').catch(() => {});
    throw error;
  }
}

export async function main(args = process.argv.slice(2)) {
  const sql = await readFile(new URL(`../supabase/migrations/${migrationName}`, import.meta.url), 'utf8');
  const sha256 = createHash('sha256').update(sql).digest('hex');
  if (!args.length) return console.log(JSON.stringify({ migrationName, sha256, offline: true, applied: false }));
  const [mode, hash, approval, ...extra] = args;
  assert.ok(['--preflight', '--rehearse', '--apply', '--verify'].includes(mode) && !extra.length);
  assert.equal(hash, `--review-sha256=${sha256}`, 'Reviewed hash required');
  assert.equal(approval, mode === '--apply' ? '--approve-live-schema' : undefined, 'Apply needs explicit live-schema approval');
  const db = await connectDestination();
  try { console.log(JSON.stringify(await runRepair(db, mode, sql))); }
  finally { await db.end(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    // Never print connection strings or raw provider errors.
    console.error(JSON.stringify({ operation: 'judging-panel-repair', failed: true,
      code: /^[0-9A-Z]{5}$/.test(error.code || '') ? error.code : 'CHECK_FAILED' }));
    process.exitCode = 1;
  });
}

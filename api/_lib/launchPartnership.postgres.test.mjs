// Runs migration 202801200001 against a throwaway local PostgreSQL cluster.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import pg from 'pg';
import { createLocalPostgresHarness } from '../../scripts/test-support/local-postgres-harness.mjs';
import { packageFromRow, validatePackage } from '../../shared/launchPartnership.js';

test('launch partnership migration', { timeout: 120000 }, async () => {
  const h = await createLocalPostgresHarness('launch-partnership-');
  const command = (name, args) => {
    const result = spawnSync(name, args, { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
  };
  const migration = readFileSync(new URL('../../supabase/migrations/202801200001_launch_partnership.sql', import.meta.url), 'utf8');
  let started = false;
  let db;
  try {
    command('initdb', ['-D', h.data, '-A', 'trust', '-U', 'postgres']);
    command('pg_ctl', ['-D', h.data, '-l', path.join(h.root, 'postgres.log'), '-o',
      `-F -k ${h.socket} -c listen_addresses= -p ${h.port}`, '-w', 'start']);
    started = true;
    db = new pg.Client({ host: h.socket, port: h.port, user: 'postgres', database: 'postgres' });
    await db.connect();
    await db.query('CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;');
    await db.query(migration);
    await db.query(migration); // a second run changes nothing
    const perPlan = readFileSync(new URL('../../supabase/migrations/202801250001_launch_partnership_per_plan.sql', import.meta.url), 'utf8');
    await db.query(perPlan);
    await db.query(perPlan);
    const copied = (await db.query('SELECT offering_name, workshop_name, jsonb_array_length(included_services) AS services FROM launch_partnership_package')).rows;
    assert.deepEqual(copied, Array(3).fill({ offering_name: 'iConnect Launch Partnership', workshop_name: 'Discovery workshop', services: 6 }));

    const rows = (await db.query('SELECT * FROM launch_partnership_package ORDER BY fee_minor')).rows;
    assert.deepEqual(rows.map((r) => [r.plan_code, Number(r.fee_minor), r.duration_days, r.published]),
      [['starter', 1800000, 30, false], ['growth', 2600000, 60, false], ['enterprise', 4800000, 90, false]]);
    for (const row of rows) assert.equal(validatePackage(packageFromRow(row)), '');
    assert.equal((await db.query('SELECT enabled FROM launch_partnership')).rows[0].enabled, false);

    const terms = readFileSync(new URL('../../supabase/migrations/202801260001_launch_partnership_workshop_terms.sql', import.meta.url), 'utf8');
    await db.query(terms);
    await db.query(terms);
    assert.equal((await db.query("SELECT count(*)::int AS n FROM launch_partnership_package WHERE workshop_terms = ''")).rows[0].n, 3);

    for (const role of ['anon', 'authenticated']) {
      await db.query(`SET ROLE ${role}`);
      await assert.rejects(db.query('SELECT * FROM launch_partnership_package'), /permission denied/);
      await db.query('RESET ROLE');
    }
    await db.query('SET ROLE service_role');
    await db.query("UPDATE launch_partnership_package SET published = false WHERE plan_code = 'starter'");
    await assert.rejects(db.query('DELETE FROM launch_partnership_package'), /permission denied/);
    await db.query('RESET ROLE');
  } finally {
    await db?.end().catch(() => {});
    if (started) command('pg_ctl', ['-D', h.data, '-m', 'immediate', '-w', 'stop']);
    await h.cleanup?.();
  }
});

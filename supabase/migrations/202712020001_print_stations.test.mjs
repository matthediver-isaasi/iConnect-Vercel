import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import pg from 'pg';
import { createLocalPostgresHarness } from '../../scripts/test-support/local-postgres-harness.mjs';

const templates = readFileSync(new URL('./202712010001_badge_templates.sql', import.meta.url), 'utf8');
const migration = readFileSync(new URL('./202712020001_print_stations.sql', import.meta.url), 'utf8');
const assignHubGuard = readFileSync(new URL('./202712020002_print_station_assign_hub_active_credential.sql', import.meta.url), 'utf8');
const demoMigration = readFileSync(new URL('./202712240001_demo_print_stations.sql', import.meta.url), 'utf8');
const T1 = '10000000-0000-4000-8000-000000000001';
const T2 = '10000000-0000-4000-8000-000000000002';
const E1 = '20000000-0000-4000-8000-000000000001';
const E2 = '20000000-0000-4000-8000-000000000002';
const h64 = c => c.repeat(64);
const payload = { render_version: 1, template: {}, definition: {}, values: { full_name: 'Jane' }, assets: {} };

test('print station migration: pairing, credentials, idempotent jobs, forward-only status, hub-scoped realtime', async () => {
  const h = await createLocalPostgresHarness('print-stations-');
  const run = (cmd, args) => { const r = spawnSync(cmd, args, { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr || r.stdout); };
  const conn = () => new pg.Client({ host: h.socket, port: h.port, user: 'postgres', database: 'postgres' });
  const db = conn();
  const extra = [];
  let started = false;
  try {
    run('initdb', ['-D', h.data, '-A', 'trust', '-U', 'postgres', '--no-locale']);
    run('pg_ctl', ['-D', h.data, '-l', path.join(h.root, 'log'), '-o', `-F -k ${h.socket} -c listen_addresses= -p ${h.port} -c max_connections=60`, '-w', 'start']);
    started = true;
    await db.connect();
    await db.query(`
      CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
      CREATE SCHEMA auth;
      CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql AS $$ SELECT current_setting('request.jwt.claim.role', true) $$;
      GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
      GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
      CREATE PUBLICATION supabase_realtime;
      CREATE TABLE tenant(id uuid PRIMARY KEY);
      CREATE TABLE event(id uuid PRIMARY KEY, tenant_id uuid);
      CREATE TABLE complex_event(id uuid PRIMARY KEY, tenant_id uuid);
      CREATE TABLE role(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text, excluded_features text[]);
      CREATE TABLE role_access_item(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), item_type text, item_key text UNIQUE,
        label text, parent_id uuid, display_order int, is_active boolean DEFAULT true);
      INSERT INTO role_access_item(item_type, item_key, label) VALUES ('module', 'events', 'Events');
      INSERT INTO role(name, excluded_features) VALUES ('Super Admin', ARRAY['events.print-stations']), ('Staff', ARRAY['events.speakers']);
      INSERT INTO tenant VALUES ('${T1}'), ('${T2}');
      INSERT INTO event VALUES ('${E1}', '${T1}');
      INSERT INTO complex_event VALUES ('${E2}', '${T2}');`);
    await db.query(templates);
    await db.query(migration);
    await db.query(migration); // re-runnable
    await db.query(assignHubGuard);
    await db.query(assignHubGuard); // re-runnable
    await db.query(demoMigration);
    assert.equal((await db.query("SELECT has_function_privilege('authenticated', 'print_station_assign_hub(uuid,uuid,uuid,text)', 'EXECUTE') ok")).rows[0].ok, false);

    const roles = Object.fromEntries((await db.query('SELECT name, excluded_features FROM role')).rows.map(r => [r.name, r.excluded_features]));
    assert.deepEqual(roles['Super Admin'], ['events.badge-templates'].filter(() => false));
    assert.ok(roles.Staff.includes('events.print-stations') && roles.Staff.includes('events.speakers'));
    assert.equal((await db.query("SELECT count(*)::int n FROM pg_publication_tables WHERE pubname='supabase_realtime' AND tablename='print_hub_job_signal'")).rows[0].n, 1);

    const svc = async (client, sql, params) => {
      await client.query("BEGIN; SET LOCAL ROLE service_role; SELECT set_config('request.jwt.claim.role', 'service_role', true)");
      try { const r = await client.query(sql, params); await client.query('COMMIT'); return r; }
      catch (error) { await client.query('ROLLBACK'); throw error; }
    };
    const one = async (sql, params) => (await svc(db, sql, params)).rows[0];

    // Non-service callers are refused, browser roles have no grants.
    await assert.rejects(db.query("SELECT * FROM print_hub_request_pairing('ICPH-AAAA1111', '1', $1, $2, 600)", [h64('a'), h64('b')]), { code: '42501' });
    for (const role of ['anon', 'authenticated']) {
      assert.equal((await db.query(`SELECT has_table_privilege('${role}', 'print_job', 'SELECT') ok`)).rows[0].ok, false);
      assert.equal((await db.query(`SELECT has_function_privilege('${role}', 'print_hub_authenticate(uuid,text)', 'EXECUTE') ok`)).rows[0].ok, false);
    }
    assert.equal((await db.query("SELECT has_table_privilege('print_hub', 'print_job', 'SELECT') ok")).rows[0].ok, false);

    // Pairing: request -> admin preview -> approve -> hub collects credential.
    const req1 = await one("SELECT * FROM print_hub_request_pairing('ICPH-7F29A4B1', '1.0.0', $1, $2, 600)", [h64('a'), h64('b')]);
    assert.equal((await one('SELECT * FROM print_hub_collect_credential($1, $2, $3)', [req1.pairing_id, h64('b'), h64('c')])).status, 'pending');
    assert.equal((await one('SELECT * FROM print_hub_collect_credential($1, $2, $3)', [req1.pairing_id, h64('9'), h64('c')])).status, 'not_found');
    assert.equal((await one('SELECT * FROM print_hub_find_pairing($1, $2)', [T1, h64('a')])).hub_code, 'ICPH-7F29A4B1');
    const hub = await one("SELECT * FROM print_hub_approve_pairing($1, $2, 'Desk hub', 'member:a')", [T1, h64('a')]);
    assert.equal(hub.tenant_id, T1);
    // Another tenant cannot see or take an approved code.
    assert.equal((await svc(db, 'SELECT * FROM print_hub_find_pairing($1, $2)', [T2, h64('a')])).rowCount, 0);
    await assert.rejects(one("SELECT * FROM print_hub_approve_pairing($1, $2, 'x', 'member:b')", [T2, h64('a')]), { code: 'P0002' });
    const cred = await one('SELECT * FROM print_hub_collect_credential($1, $2, $3)', [req1.pairing_id, h64('b'), h64('c')]);
    assert.equal(cred.status, 'paired');
    assert.equal((await one('SELECT * FROM print_hub_authenticate($1, $2)', [cred.credential_id, h64('c')])).hub_id, hub.id);
    assert.equal((await svc(db, 'SELECT * FROM print_hub_authenticate($1, $2)', [cred.credential_id, h64('d')])).rowCount, 0);
    // An already-paired hub cannot start pairing again.
    await assert.rejects(one("SELECT * FROM print_hub_request_pairing('ICPH-7F29A4B1', '1', $1, $2, 600)", [h64('e'), h64('f')]), { code: 'PT409' });

    // Settings and stations.
    await one("SELECT * FROM print_event_settings_save($1, 'simple', $2, true, 'automatic', NULL, false, true, 1, 'member:a')", [T1, E1]);
    await assert.rejects(one("SELECT * FROM print_event_settings_save($1, 'simple', $2, true, 'automatic', NULL, false, true, 1, 'x')", [T2, E1]), { code: 'P0002' });
    const st = await one("SELECT * FROM print_station_save($1, NULL, 'simple', $2, 'Desk A', NULL, true, NULL, NULL, 'deskAcode', 'member:a')", [T1, E1]);
    const st2 = await one("SELECT * FROM print_station_save($1, NULL, 'simple', $2, 'Desk B', NULL, true, NULL, NULL, 'deskBcode', 'member:a')", [T1, E1]);

    // Check-in while the station has no hub: the job waits (QUEUED, no hub).
    const create = (client, key, station = st.id, extraArgs = [null, null, null]) => svc(client,
      `SELECT * FROM print_job_create($1, $2, 'booking', gen_random_uuid(), 'Jane', 'badge', 1, $3, 1, NULL, NULL, $4, 'member:a', $5, $6, $7)`,
      [T1, station, payload, key, ...extraArgs]).then(r => r.rows[0]);
    // Demo stations are real event-scoped desks but never hardware/job destinations.
    assert.equal((await one('SELECT print_demo_stations_ready() ready')).ready, true);
    assert.equal((await db.query("SELECT has_function_privilege('authenticated','print_demo_stations_ready()','EXECUTE') ok")).rows[0].ok, false);
    const demo = await one(`SELECT * FROM print_station_save($1,NULL,'simple',$2,'Demo',NULL,true,
      '{"is_demo":true}',NULL,'democode','member:a')`, [T1, E1]);
    const updateConfig = config => one(`SELECT * FROM print_station_save($1,$2,'simple',$3,NULL,NULL,true,
      $4,NULL,'ignored','member:a')`, [T1, demo.id, E1, config]);
    await assert.rejects(updateConfig({ is_demo: false }), { code: 'PT409' });
    await assert.rejects(updateConfig({}), { code: 'PT409' });
    await assert.rejects(updateConfig({ is_demo: 'true' }), { code: '22023' });
    await updateConfig({ is_demo: true, note: 'still demo' });
    await assert.rejects(one("SELECT * FROM print_station_assign_hub($1,$2,$3,'member:a')",
      [T1, demo.id, hub.id]), { code: 'PT409' });
    await assert.rejects(create(db, `demo:${T1}:first`, demo.id), { code: 'PT409' });
    assert.equal((await db.query('SELECT count(*)::int n FROM print_job WHERE print_station_id=$1', [demo.id])).rows[0].n, 0);
    // Ordinary desks cannot be relabelled after they have queued/printed history.
    await assert.rejects(one(`SELECT * FROM print_station_save($1,$2,'simple',$3,NULL,NULL,true,
      '{"is_demo":true}',NULL,'ignored','member:a')`, [T1, st.id, E1]), { code: 'PT409' });
    const offline = await create(db, `badge:${T1}:booking:offline`);
    assert.equal(offline.created, true);
    assert.equal(offline.job.status, 'QUEUED');
    assert.equal(offline.job.print_hub_id, null);
    const again = await create(db, `badge:${T1}:booking:offline`);
    assert.equal(again.created, false);
    assert.equal(again.job.id, offline.job.id);
    await assert.rejects(create(db, 'badge:no-tenant-key'), { code: '22023' });
    // Direct writes/re-parenting cannot bypass the public RPC safety either.
    await assert.rejects(db.query('UPDATE print_station SET print_hub_id=$1 WHERE id=$2',
      [hub.id, demo.id]), { code: 'PT409' });
    await assert.rejects(db.query('UPDATE print_job SET print_station_id=$1 WHERE id=$2',
      [demo.id, offline.job.id]), { code: 'PT409' });
    assert.equal((await db.query('SELECT count(*)::int n FROM print_job WHERE print_station_id=$1', [demo.id])).rows[0].n, 0);
    await one("SELECT * FROM print_station_delete($1,$2,'member:a')", [T1, demo.id]);

    // Assign the hub: waiting jobs follow it and signals are emitted.
    await one("SELECT * FROM print_station_assign_hub($1, $2, $3, 'member:a')", [T1, st.id, hub.id]);
    assert.equal((await db.query('SELECT print_hub_id FROM print_job WHERE id=$1', [offline.job.id])).rows[0].print_hub_id, hub.id);

    // 20 concurrent check-ins -> 20 unique jobs; 20 concurrent duplicates -> 1 job.
    for (let i = 0; i < 20; i += 1) { const c = conn(); await c.connect(); extra.push(c); }
    const unique = await Promise.all(extra.map((c, i) => create(c, `badge:${T1}:booking:concurrent-${i}`)));
    assert.equal(new Set(unique.map(r => r.job.id)).size, 20);
    const dupes = await Promise.all(extra.map(c => create(c, `badge:${T1}:booking:dupe`)));
    assert.equal(new Set(dupes.map(r => r.job.id)).size, 1);
    assert.equal(dupes.filter(r => r.created).length, 1);

    // Reconnect reconciliation lists every outstanding job for this hub only.
    const outstanding = (await one('SELECT print_hub_outstanding($1, $2, 500) o', [T1, hub.id])).o;
    assert.equal(outstanding.jobs.length, 22);
    assert.equal((await one('SELECT print_hub_outstanding($1, $2, 500) o', [T2, hub.id])).o.jobs.length, 0);

    // Claim + forward-only status; duplicates and late reports are harmless.
    const claimed = await one('SELECT print_hub_claim_job($1, $2, $3) j', [T1, hub.id, offline.job.id]);
    assert.equal(claimed.j.status, 'DISPATCHED');
    assert.deepEqual(claimed.j.render_payload, payload);
    await assert.rejects(one('SELECT print_hub_claim_job($1, $2, $3) j', [T2, hub.id, offline.job.id]), { code: 'P0002' });
    const report = (status, attempt = null, job = offline.job.id) => one('SELECT print_hub_report_job_status($1, $2, $3, $4, $5, $6, $7) r',
      [T1, hub.id, job, status, attempt, status === 'FAILED' ? 'PAPER_OUT' : null, status === 'FAILED' ? 'Out of labels' : null]).then(r => r.r);
    assert.equal((await report('RECEIVED_BY_HUB')).outcome, 'applied');
    assert.equal((await report('RECEIVED_BY_HUB')).outcome, 'duplicate');
    assert.equal((await report('PRINTING', 1)).outcome, 'applied');
    assert.equal((await report('PRINTING', 1)).outcome, 'duplicate');
    assert.equal((await report('RETRY_WAITING', 1)).outcome, 'applied');
    assert.equal((await report('PRINTING', 2)).job.attempt_count, 2);
    assert.equal((await report('PRINTED', 2)).outcome, 'applied');
    assert.equal((await report('PRINTING', 3)).outcome, 'stale');
    assert.equal((await report('FAILED')).outcome, 'stale');

    // Attempt fencing: delayed reports from an older attempt never change the
    // current attempt (no false failure, no extra retry, success still lands).
    const fenced = unique[5].job.id;
    await one('SELECT print_hub_claim_job($1, $2, $3) j', [T1, hub.id, fenced]);
    await report('PRINTING', 1, fenced);
    await report('RETRY_WAITING', 1, fenced);
    await report('PRINTING', 2, fenced);
    assert.equal((await report('RETRY_WAITING', 1, fenced)).outcome, 'stale');
    assert.equal((await report('FAILED', 1, fenced)).outcome, 'stale');
    await assert.rejects(report('FAILED', null, fenced), { code: '22023' });
    assert.equal((await report('PRINTED', 1, fenced)).outcome, 'stale');
    const fencedState = (await db.query('SELECT status, attempt_count FROM print_job WHERE id=$1', [fenced])).rows[0];
    assert.deepEqual(fencedState, { status: 'PRINTING', attempt_count: 2 });
    assert.equal((await report('PRINTED', 2, fenced)).outcome, 'applied');
    await assert.rejects(db.query("UPDATE print_job SET status='QUEUED' WHERE id=$1", [offline.job.id]), { code: 'PT409' });
    await assert.rejects(db.query("UPDATE print_job SET render_payload='{}' WHERE id=$1", [offline.job.id]), /immutable/);
    const history = (await db.query('SELECT to_status FROM print_job_status_history WHERE job_id=$1 ORDER BY id', [offline.job.id])).rows.map(r => r.to_status);
    assert.deepEqual(history, ['CREATED', 'QUEUED', 'DISPATCHED', 'RECEIVED_BY_HUB', 'PRINTING', 'RETRY_WAITING', 'PRINTING', 'PRINTED']);

    // Retry: only FAILED, creates one linked job no matter how often requested.
    const failing = unique[0].job.id;
    await assert.rejects(one("SELECT * FROM print_job_retry($1, $2, NULL, 'member:a')", [T1, failing]), { code: 'PT409' });
    await report('FAILED', 1, failing);
    const r1 = await one("SELECT * FROM print_job_retry($1, $2, NULL, 'member:a')", [T1, failing]);
    const r2 = await one("SELECT * FROM print_job_retry($1, $2, NULL, 'member:a')", [T1, failing]);
    assert.equal(r1.created, true); assert.equal(r2.created, false);
    assert.equal(r1.job.id, r2.job.id); assert.equal(r1.job.retry_of_job_id, failing);

    // Reprint links the original; rejected when reprints are off.
    const attendee = (await db.query('SELECT attendee_id FROM print_job WHERE id=$1', [offline.job.id])).rows[0].attendee_id;
    const reprint = await svc(db, `SELECT * FROM print_job_create($1, $2, 'booking', $3, 'Jane', 'badge', 1, $4, 1, NULL, NULL, $5, 'member:b', $6, 'original', 'Damaged')`,
      [T1, st2.id, attendee, payload, `reprint:${T1}:${offline.job.id}:1`, offline.job.id]).then(r => r.rows[0]);
    assert.equal(reprint.job.is_reprint, true);
    assert.equal(reprint.job.original_job_id, offline.job.id);
    await one("SELECT * FROM print_event_settings_save($1, 'simple', $2, true, 'automatic', NULL, false, false, 1, 'member:a')", [T1, E1]);
    await assert.rejects(svc(db, `SELECT * FROM print_job_create($1, $2, 'booking', $3, 'Jane', 'badge', 1, $4, 1, NULL, NULL, $5, 'member:b', $6, 'original', NULL)`,
      [T1, st.id, attendee, payload, `reprint:${T1}:${offline.job.id}:2`, offline.job.id]), { code: 'PT409' });

    // Cancel: allowed before printing, idempotent, emits a cancel signal.
    const cancelled = await one("SELECT print_job_cancel($1, $2, 'Wrong person', 'member:a') j", [T1, unique[1].job.id]);
    assert.equal(cancelled.j.status, 'CANCELLED');
    assert.equal((await one("SELECT print_job_cancel($1, $2, NULL, 'member:a') j", [T1, unique[1].job.id])).j.status, 'CANCELLED');
    await assert.rejects(one("SELECT print_job_cancel($1, $2, NULL, 'member:a') j", [T1, offline.job.id]), { code: 'PT409' });

    // Reassigning the hub to another station moves undelivered jobs with the station.
    await one("SELECT * FROM print_station_assign_hub($1, $2, $3, 'member:a')", [T1, st2.id, hub.id]);
    assert.equal((await db.query('SELECT print_hub_id FROM print_station WHERE id=$1', [st.id])).rows[0].print_hub_id, null);
    const moved = (await db.query("SELECT count(*)::int n FROM print_job WHERE print_station_id=$1 AND status='QUEUED' AND print_hub_id IS NULL", [st.id])).rows[0].n;
    assert.ok(moved >= 18);

    // Realtime RLS: a print_hub JWT sees only its own signals while its credential is active.
    const asHub = async claims => {
      await db.query('BEGIN; SET LOCAL ROLE print_hub');
      await db.query("SELECT set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims)]);
      try { return (await db.query('SELECT print_hub_id, tenant_id FROM print_hub_job_signal')).rows; }
      finally { await db.query('ROLLBACK'); }
    };
    const claims = { role: 'print_hub', print_hub_id: hub.id, tenant_id: T1, print_hub_credential_id: cred.credential_id };
    const seen = await asHub(claims);
    assert.ok(seen.length > 0 && seen.every(r => r.print_hub_id === hub.id));
    assert.equal((await asHub({ ...claims, tenant_id: T2 })).length, 0);
    assert.equal((await asHub({ ...claims, role: 'authenticated' })).length, 0);
    await db.query('BEGIN; SET LOCAL ROLE print_hub');
    await assert.rejects(db.query('SELECT 1 FROM print_job'), /permission denied/);
    await db.query('ROLLBACK');

    // Revoke: credential stops working (API and realtime).
    await one("SELECT print_hub_revoke_credentials($1, $2, 'member:a')", [T1, hub.id]);
    assert.equal((await svc(db, 'SELECT * FROM print_hub_authenticate($1, $2)', [cred.credential_id, h64('c')])).rowCount, 0);
    assert.equal((await asHub(claims)).length, 0);
    // A retained poll secret cannot collect a fresh credential after revocation.
    const afterRevoke = await one('SELECT * FROM print_hub_collect_credential($1, $2, $3)', [req1.pairing_id, h64('b'), h64('7')]);
    assert.equal(afterRevoke.status, 'cancelled');
    assert.equal((await db.query('SELECT count(*)::int n FROM print_hub_credential WHERE hub_id=$1 AND revoked_at IS NULL', [hub.id])).rows[0].n, 0);
    // The database itself refuses to assign a revoked hub; clearing still works.
    await assert.rejects(one("SELECT * FROM print_station_assign_hub($1, $2, $3, 'member:a')", [T1, st.id, hub.id]),
      { code: 'PT409', message: /access has been revoked/ });
    assert.equal((await db.query('SELECT print_hub_id FROM print_station WHERE id=$1', [st.id])).rows[0].print_hub_id, null);
    assert.equal((await db.query('SELECT print_hub_id FROM print_station WHERE id=$1', [st2.id])).rows[0].print_hub_id, hub.id);
    // Re-pairing needs a new code; then unpair also closes that pairing.
    const req2 = await one("SELECT * FROM print_hub_request_pairing('ICPH-7F29A4B1', '1.0.1', $1, $2, 600)", [h64('1'), h64('2')]);
    await one("SELECT * FROM print_hub_approve_pairing($1, $2, 'Desk hub', 'member:a')", [T1, h64('1')]);
    const cred2 = await one('SELECT * FROM print_hub_collect_credential($1, $2, $3)', [req2.pairing_id, h64('2'), h64('3')]);
    assert.equal(cred2.status, 'paired');
    // A revoke racing an assignment: the assignment waits on the hub lock and
    // then sees the committed revocation instead of the stale active credential.
    {
      const [revoker, assigner] = extra;
      await revoker.query("BEGIN; SET LOCAL ROLE service_role; SELECT set_config('request.jwt.claim.role', 'service_role', true)");
      await revoker.query("SELECT print_hub_revoke_credentials($1, $2, 'member:a')", [T1, hub.id]);
      const racing = svc(assigner, "SELECT * FROM print_station_assign_hub($1, $2, $3, 'member:a')", [T1, st.id, hub.id]);
      const outcome = racing.then(() => 'assigned', e => e.code);
      await new Promise(r => setTimeout(r, 200));
      await revoker.query('COMMIT');
      assert.equal(await outcome, 'PT409');
      assert.equal((await db.query('SELECT print_hub_id FROM print_station WHERE id=$1', [st.id])).rows[0].print_hub_id, null);
    }
    assert.equal((await one('SELECT * FROM print_hub_collect_credential($1, $2, $3)', [req1.pairing_id, h64('b'), h64('8')])).status, 'cancelled');
    // Another tenant cannot unpair; owner can, which frees the hub.
    await assert.rejects(one("SELECT * FROM print_hub_unpair($1, $2, 'x')", [T2, hub.id]), { code: 'P0002' });
    await one("SELECT * FROM print_hub_unpair($1, $2, 'member:a')", [T1, hub.id]);
    assert.equal((await db.query('SELECT tenant_id FROM print_hub WHERE id=$1', [hub.id])).rows[0].tenant_id, null);
    assert.equal((await svc(db, 'SELECT * FROM print_hub_authenticate($1, $2)', [cred2.credential_id, h64('3')])).rowCount, 0);
    assert.equal((await one('SELECT * FROM print_hub_collect_credential($1, $2, $3)', [req2.pairing_id, h64('2'), h64('4')])).status, 'cancelled');
    assert.equal((await db.query('SELECT count(*)::int n FROM print_hub_credential WHERE hub_id=$1 AND revoked_at IS NULL', [hub.id])).rows[0].n, 0);

    // Audit trail captures lifecycle with actors and is append-only.
    const actions = new Set((await db.query('SELECT action FROM print_audit_log WHERE tenant_id=$1', [T1])).rows.map(r => r.action));
    for (const a of ['hub.paired', 'hub.assigned', 'hub.reassigned', 'hub.credential_revoked', 'hub.unpaired', 'printing.enabled',
      'printing.settings_changed', 'station.created', 'job.queued', 'job.printed', 'job.failed', 'job.retried', 'job.reprint_requested', 'job.cancelled']) {
      assert.ok(actions.has(a), `missing audit ${a}`);
    }
    await assert.rejects(db.query("UPDATE print_audit_log SET actor='x'"), /append-only/);
    // Tenant deletion still cascades.
    await db.query('DELETE FROM tenant WHERE id=$1', [T1]);
    assert.equal((await db.query('SELECT (SELECT count(*) FROM print_job) + (SELECT count(*) FROM print_audit_log WHERE tenant_id IS NOT NULL) n')).rows[0].n, '0');
  } finally {
    for (const c of extra) await c.end().catch(() => {});
    await db.end().catch(() => {});
    if (started) run('pg_ctl', ['-D', h.data, '-m', 'immediate', '-w', 'stop']);
    await h.cleanup();
  }
});

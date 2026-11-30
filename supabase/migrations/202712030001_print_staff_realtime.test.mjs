import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import pg from 'pg';
import { createLocalPostgresHarness } from '../../scripts/test-support/local-postgres-harness.mjs';

const templates = readFileSync(new URL('./202712010001_badge_templates.sql', import.meta.url), 'utf8');
const stations = readFileSync(new URL('./202712020001_print_stations.sql', import.meta.url), 'utf8');
const migration = readFileSync(new URL('./202712030001_print_staff_realtime.sql', import.meta.url), 'utf8');
const T1 = '10000000-0000-4000-8000-000000000001';
const T2 = '10000000-0000-4000-8000-000000000002';
const E1 = '20000000-0000-4000-8000-000000000001';
const E3 = '20000000-0000-4000-8000-000000000003';
const h64 = c => c.repeat(64);
const payload = { render_version: 1, template: {}, definition: {}, values: { full_name: 'Jane' }, assets: {} };

test('staff print realtime: ids-only signals for job/station/settings/hub changes, visible only to a matching print_staff token', async () => {
  const h = await createLocalPostgresHarness('print-staff-realtime-');
  const run = (cmd, args) => { const r = spawnSync(cmd, args, { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr || r.stdout); };
  const db = new pg.Client({ host: h.socket, port: h.port, user: 'postgres', database: 'postgres' });
  let started = false;
  try {
    run('initdb', ['-D', h.data, '-A', 'trust', '-U', 'postgres', '--no-locale']);
    run('pg_ctl', ['-D', h.data, '-l', path.join(h.root, 'log'), '-o', `-F -k ${h.socket} -c listen_addresses= -p ${h.port}`, '-w', 'start']);
    started = true;
    await db.connect();
    await db.query(`
      CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
      CREATE ROLE supabase_realtime_admin NOLOGIN;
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
      INSERT INTO tenant VALUES ('${T1}'), ('${T2}');
      INSERT INTO event VALUES ('${E1}', '${T1}'), ('${E3}', '${T1}');`);
    await db.query(templates);
    await db.query(stations);
    await db.query(migration);
    await db.query(migration); // re-runnable
    const realtimeMember = async () => (await db.query(
      "SELECT pg_has_role('supabase_realtime_admin', 'print_staff', 'MEMBER') ok")).rows[0].ok;
    assert.equal(await realtimeMember(), true);

    // Hosted Supabase reserves supabase_realtime_admin: the grant is refused
    // with insufficient_privilege. The migration's role step must skip it with
    // a notice instead of aborting the install.
    await db.query('REVOKE print_staff FROM supabase_realtime_admin');
    await db.query('CREATE ROLE restricted_migrator NOLOGIN');
    const roleStep = migration.match(/DO \$\$\s*BEGIN\s*IF NOT EXISTS \(SELECT 1 FROM pg_roles WHERE rolname = 'print_staff'\)[\s\S]*?END \$\$;/);
    assert.ok(roleStep, 'role step not found');
    const notices = [];
    const onNotice = n => notices.push(n.message);
    db.on('notice', onNotice);
    await db.query('BEGIN; SET LOCAL ROLE restricted_migrator');
    await assert.rejects(db.query('GRANT print_staff TO supabase_realtime_admin'), err => err.code === '42501');
    await db.query('ROLLBACK');
    await db.query('BEGIN; SET LOCAL ROLE restricted_migrator');
    try { await db.query(roleStep[0]); } finally { await db.query('ROLLBACK'); }
    db.off('notice', onNotice);
    assert.ok(notices.some(m => /print_staff not granted to supabase_realtime_admin/.test(m)), notices.join('; '));
    assert.equal(await realtimeMember(), false);
    await db.query('DROP ROLE restricted_migrator');

    assert.equal((await db.query("SELECT count(*)::int n FROM pg_publication_tables WHERE pubname='supabase_realtime' AND tablename='print_staff_signal'")).rows[0].n, 1);
    for (const role of ['anon', 'authenticated', 'print_hub']) {
      assert.equal((await db.query(`SELECT has_table_privilege('${role}', 'print_staff_signal', 'SELECT') ok`)).rows[0].ok, false);
    }
    for (const table of ['print_job', 'print_station', 'print_hub', 'event_badge_print_settings']) {
      assert.equal((await db.query(`SELECT has_table_privilege('print_staff', '${table}', 'SELECT') ok`)).rows[0].ok, false);
    }

    const svc = async (sql, params) => {
      await db.query("BEGIN; SET LOCAL ROLE service_role; SELECT set_config('request.jwt.claim.role', 'service_role', true)");
      try { const r = await db.query(sql, params); await db.query('COMMIT'); return r.rows[0]; }
      catch (error) { await db.query('ROLLBACK'); throw error; }
    };
    const signals = async () => (await db.query('SELECT * FROM print_staff_signal ORDER BY id')).rows;
    const clear = () => db.query('DELETE FROM print_staff_signal');

    // Settings and station changes.
    await svc("SELECT * FROM print_event_settings_save($1, 'simple', $2, true, 'automatic', NULL, false, true, 1, 'member:a')", [T1, E1]);
    const st = await svc("SELECT * FROM print_station_save($1, NULL, 'simple', $2, 'Desk A', NULL, true, NULL, NULL, 'deskAcode', 'member:a')", [T1, E1]);
    let rows = await signals();
    assert.ok(rows.some(r => r.kind === 'settings' && r.event_id === E1 && r.tenant_id === T1));
    assert.ok(rows.some(r => r.kind === 'station' && r.print_station_id === st.id));
    // Ids only: no names, payloads or error text.
    assert.deepEqual(Object.keys(rows[0]).sort(), ['created_at', 'event_id', 'event_type', 'id', 'kind', 'print_job_id', 'print_station_id', 'tenant_id']);

    // Pair a hub and assign it.
    const req1 = await svc("SELECT * FROM print_hub_request_pairing('ICPH-7F29A4B1', '1.0.0', $1, $2, 600)", [h64('a'), h64('b')]);
    const hub = await svc("SELECT * FROM print_hub_approve_pairing($1, $2, 'Desk hub', 'member:a')", [T1, h64('a')]);
    await svc('SELECT * FROM print_hub_collect_credential($1, $2, $3)', [req1.pairing_id, h64('b'), h64('c')]);
    await svc("SELECT * FROM print_station_assign_hub($1, $2, $3, 'member:a')", [T1, st.id, hub.id]);

    // Job create + status changes each signal the event.
    await clear();
    const job = (await svc(`SELECT * FROM print_job_create($1, $2, 'booking', gen_random_uuid(), 'Jane', 'badge', 1, $3, 1, NULL, NULL, $4, 'member:a', NULL, NULL, NULL)`,
      [T1, st.id, payload, `badge:${T1}:booking:one`])).job;
    await svc('SELECT print_hub_claim_job($1, $2, $3)', [T1, hub.id, job.id]);
    await svc("SELECT print_hub_report_job_status($1, $2, $3, 'PRINTED', 1, NULL, NULL)", [T1, hub.id, job.id]);
    rows = await signals();
    assert.ok(rows.length >= 3);
    assert.ok(rows.every(r => r.kind === 'job' && r.print_job_id === job.id && r.print_station_id === st.id && r.event_id === E1));

    // Hub heartbeats: first heartbeat / printer status change signal; a routine repeat does not.
    await clear();
    await svc("SELECT print_hub_heartbeat($1, $2, '1.0.0', 'Zebra', 'zpl', 'READY', '{}')", [T1, hub.id]);
    assert.equal((await signals()).filter(r => r.kind === 'station' && r.print_station_id === st.id).length, 1);
    await clear();
    await svc("SELECT print_hub_heartbeat($1, $2, '1.0.0', 'Zebra', 'zpl', 'READY', '{}')", [T1, hub.id]);
    assert.equal((await signals()).length, 0);
    await svc("SELECT print_hub_heartbeat($1, $2, '1.0.0', 'Zebra', 'zpl', 'OUT_OF_MEDIA', '{}')", [T1, hub.id]);
    assert.equal((await signals()).length, 1);
    // Back online after a gap.
    await clear();
    await db.query("UPDATE print_hub SET last_heartbeat_at = now() - interval '5 minutes' WHERE id = $1", [hub.id]);
    await clear();
    await svc("SELECT print_hub_heartbeat($1, $2, '1.0.0', 'Zebra', 'zpl', 'OUT_OF_MEDIA', '{}')", [T1, hub.id]);
    assert.equal((await signals()).length, 1);

    // Realtime RLS: only a print_staff token for the same tenant + event, unexpired.
    await svc("SELECT * FROM print_event_settings_save($1, 'simple', $2, true, 'automatic', NULL, false, true, 1, 'member:a')", [T1, E3]);
    const asStaff = async (claims, role = 'print_staff') => {
      await db.query(`BEGIN; SET LOCAL ROLE ${role}`);
      await db.query("SELECT set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims)]);
      try { return (await db.query('SELECT tenant_id, event_id FROM print_staff_signal')).rows; }
      finally { await db.query('ROLLBACK'); }
    };
    const exp = Math.floor(Date.now() / 1000) + 300;
    const claims = { role: 'print_staff', tenant_id: T1, event_type: 'simple', event_id: E1, exp };
    const seen = await asStaff(claims);
    assert.ok(seen.length > 0 && seen.every(r => r.event_id === E1 && r.tenant_id === T1));
    assert.equal((await asStaff({ ...claims, event_id: E3 })).every(r => r.event_id === E3), true);
    assert.equal((await asStaff({ ...claims, tenant_id: T2 })).length, 0);
    assert.equal((await asStaff({ ...claims, event_type: 'complex' })).length, 0);
    assert.equal((await asStaff({ ...claims, role: 'print_hub' })).length, 0);
    assert.equal((await asStaff({ ...claims, exp: Math.floor(Date.now() / 1000) - 5 })).length, 0);
    assert.equal((await asStaff({ ...claims, exp: undefined })).length, 0);
    await db.query('BEGIN; SET LOCAL ROLE print_staff');
    await assert.rejects(db.query('SELECT 1 FROM print_job'), /permission denied/);
    await db.query('ROLLBACK');
    await db.query('BEGIN; SET LOCAL ROLE print_staff');
    await assert.rejects(db.query("INSERT INTO print_staff_signal(tenant_id, event_type, event_id, kind) VALUES ($1, 'simple', $2, 'job')", [T1, E1]), /permission denied/);
    await db.query('ROLLBACK');

    // Tenant deletion cascades.
    await db.query('DELETE FROM tenant WHERE id=$1', [T1]);
    assert.equal((await signals()).length, 0);
  } finally {
    await db.end().catch(() => {});
    if (started) run('pg_ctl', ['-D', h.data, '-m', 'immediate', '-w', 'stop']);
    await h.cleanup();
  }
});

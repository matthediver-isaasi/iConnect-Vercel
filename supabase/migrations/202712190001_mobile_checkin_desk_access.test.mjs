import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import pg from 'pg';
import { createLocalPostgresHarness } from '../../scripts/test-support/local-postgres-harness.mjs';

test('real PostgreSQL: mobile permission seeds fail-closed defaults without changing web exclusions; replay cannot revoke later grants', async () => {
  const h = await createLocalPostgresHarness('mobile-desk-rbac-');
  let started = false, c;
  const run = (cmd, args, input) => {
    const r = spawnSync(cmd, args, { input, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr); return r.stdout.trim();
  };
  const sql = text => run('psql', ['-h', h.socket, '-p', String(h.port), '-U', 'postgres', '-d', 'postgres',
    '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1'], text);
  const permission = 'events.mobile-checkin-desk';
  try {
    run('initdb', ['-D', h.data, '-A', 'trust', '-U', 'postgres']);
    run('pg_ctl', ['-D', h.data, '-l', path.join(h.root, 'postgres.log'),
      '-o', `-F -k ${h.socket} -c listen_addresses= -p ${h.port}`, '-w', 'start']); started = true;
    sql(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
      CREATE TABLE role(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),tenant_id uuid,name text,excluded_features text[]);
      CREATE TABLE role_access_item(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),item_key text UNIQUE,
        item_type text,label text,parent_id uuid REFERENCES role_access_item(id),display_order int,is_active boolean);
      INSERT INTO role_access_item(item_key,item_type,is_active) VALUES('events','module',true);
      INSERT INTO role(name,excluded_features) VALUES('Delegate',ARRAY['events.event-checkin','admin.role-management']),
        ('Scanner',ARRAY['admin.role-management']),('Super Admin',ARRAY[]::text[]),
        ('Other tenant scanner',ARRAY['content']);`);
    const migration = readFileSync(new URL('./202712190001_mobile_checkin_desk_access.sql', import.meta.url), 'utf8');
    sql(migration);
    c = new pg.Client({ host: h.socket, port: h.port, user: 'postgres', database: 'postgres' }); await c.connect();
    const roles = Object.fromEntries((await c.query('SELECT name,excluded_features FROM role')).rows.map(r => [r.name, r.excluded_features]));
    assert.deepEqual(roles.Delegate, ['events.event-checkin', 'admin.role-management', permission]);
    assert.deepEqual(roles.Scanner, ['admin.role-management', permission]);
    assert.deepEqual(roles['Super Admin'], []);
    assert.deepEqual(roles['Other tenant scanner'], ['content', permission]);
    const item = (await c.query(`SELECT leaf.label,leaf.item_type,parent.item_key parent,leaf.is_active
      FROM role_access_item leaf JOIN role_access_item parent ON leaf.parent_id=parent.id WHERE leaf.item_key=$1`, [permission])).rows[0];
    assert.deepEqual(item, { label: 'Mobile Check-In Desk', item_type: 'page', parent: 'events', is_active: true });
    await c.query(`INSERT INTO role(name) VALUES('New delegate'),('Super_Admin')`);
    const future = (await c.query(`SELECT name,excluded_features FROM role WHERE name IN ('New delegate','Super_Admin') ORDER BY name`)).rows;
    assert.deepEqual(future[0].excluded_features, [permission]);
    assert.equal(future[1].excluded_features?.includes(permission) || false, false);
    await c.query(`UPDATE role SET excluded_features=array_remove(excluded_features,$1) WHERE name='Scanner'`, [permission]);
    assert.deepEqual((await c.query(`SELECT excluded_features FROM role WHERE name='Scanner'`)).rows[0].excluded_features, ['admin.role-management']);
    await assert.rejects(c.query(migration), /already registered/);
    await c.query('ROLLBACK');
    assert.deepEqual((await c.query(`SELECT excluded_features FROM role WHERE name='Scanner'`)).rows[0].excluded_features, ['admin.role-management']);
    const grants = (await c.query(`SELECT has_function_privilege('anon','default_mobile_checkin_desk_permission()','EXECUTE') anon,
      has_function_privilege('authenticated','default_mobile_checkin_desk_permission()','EXECUTE') authenticated,
      has_function_privilege('service_role','default_mobile_checkin_desk_permission()','EXECUTE') service`)).rows[0];
    assert.deepEqual(grants, { anon: false, authenticated: false, service: false });
  } finally {
    if (c) await c.end();
    if (started) spawnSync('pg_ctl', ['-D', h.data, '-m', 'immediate', 'stop'], { encoding: 'utf8' });
    await h.cleanup();
  }
});

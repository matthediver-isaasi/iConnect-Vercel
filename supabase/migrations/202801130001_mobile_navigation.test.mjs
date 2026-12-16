import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import pg from 'pg';
import { createLocalPostgresHarness } from '../../scripts/test-support/local-postgres-harness.mjs';

test('real PostgreSQL: mobile navigation migration creates RLS service-only table and fail-closed system.mobile-navigation RBAC', async () => {
  const h = await createLocalPostgresHarness('mobile-nav-rbac-');
  let started = false;
  let c;
  const run = (cmd, args, input) => {
    const r = spawnSync(cmd, args, { input, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  const sql = (text) => run('psql', [
    '-h', h.socket, '-p', String(h.port), '-U', 'postgres', '-d', 'postgres',
    '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1',
  ], text);
  const permission = 'system.mobile-navigation';
  try {
    run('initdb', ['-D', h.data, '-A', 'trust', '-U', 'postgres']);
    run('pg_ctl', [
      '-D', h.data, '-l', path.join(h.root, 'postgres.log'),
      '-o', `-F -k ${h.socket} -c listen_addresses= -p ${h.port}`, '-w', 'start',
    ]);
    started = true;
    sql(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
      CREATE TABLE tenant(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text);
      CREATE TABLE role(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid, name text, excluded_features text[]);
      CREATE TABLE role_access_item(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), item_key text UNIQUE,
        item_type text, label text, parent_id uuid REFERENCES role_access_item(id), display_order int, is_active boolean);
      INSERT INTO role_access_item(item_key, item_type, is_active) VALUES('system', 'module', true);
      INSERT INTO role(name, excluded_features) VALUES
        ('Delegate', ARRAY['admin.role-management']),
        ('Tenant Admin', ARRAY['events.mobile-checkin-desk']),
        ('Super Admin', ARRAY[]::text[]),
        ('Other Admin', ARRAY['content']);`);

    const migration = readFileSync(new URL('./202801130001_mobile_navigation.sql', import.meta.url), 'utf8');
    sql(migration);

    c = new pg.Client({ host: h.socket, port: h.port, user: 'postgres', database: 'postgres' });
    await c.connect();

    // 1. Existing non-SuperAdmin roles are excluded; Super Admin is untouched.
    const roles = Object.fromEntries(
      (await c.query('SELECT name, excluded_features FROM role')).rows.map((r) => [r.name, r.excluded_features]),
    );
    assert.deepEqual(roles.Delegate, ['admin.role-management', permission]);
    assert.deepEqual(roles['Tenant Admin'], ['events.mobile-checkin-desk', permission]);
    assert.deepEqual(roles['Super Admin'], []);
    assert.deepEqual(roles['Other Admin'], ['content', permission]);

    // 2. role_access_item registration under active system module.
    const item = (await c.query(`SELECT leaf.label, leaf.item_type, parent.item_key parent, leaf.is_active
      FROM role_access_item leaf JOIN role_access_item parent ON leaf.parent_id = parent.id
      WHERE leaf.item_key = $1`, [permission])).rows[0];
    assert.deepEqual(item, { label: 'Mobile App Navigation', item_type: 'page', parent: 'system', is_active: true });

    // 3. Future inserted non-SuperAdmin roles fail closed; Super Admin does not.
    await c.query(`INSERT INTO role(name) VALUES('New Staff'), ('Super_Admin')`);
    const future = (await c.query(`SELECT name, excluded_features FROM role WHERE name IN ('New Staff', 'Super_Admin') ORDER BY name`)).rows;
    assert.deepEqual(future[0].excluded_features, [permission]);
    assert.equal(future[1].excluded_features?.includes(permission) || false, false);

    // 4. Explicit grant survives replay refusal.
    await c.query(`UPDATE role SET excluded_features = array_remove(excluded_features, $1) WHERE name = 'Tenant Admin'`, [permission]);
    await assert.rejects(c.query(migration), /already registered/);
    await c.query('ROLLBACK');
    assert.deepEqual((await c.query(`SELECT excluded_features FROM role WHERE name = 'Tenant Admin'`)).rows[0].excluded_features, ['events.mobile-checkin-desk']);

    // 5. Trigger function has no public/anon/authenticated/service_role execute grants.
    const fnGrants = (await c.query(`SELECT
      has_function_privilege('anon', 'default_mobile_navigation_permission()', 'EXECUTE') anon,
      has_function_privilege('authenticated', 'default_mobile_navigation_permission()', 'EXECUTE') authenticated,
      has_function_privilege('service_role', 'default_mobile_navigation_permission()', 'EXECUTE') service`)).rows[0];
    assert.deepEqual(fnGrants, { anon: false, authenticated: false, service: false });

    // 6. tenant_mobile_navigation has RLS enabled and service_role-only table privileges.
    const rlsRow = (await c.query(`SELECT relrowsecurity FROM pg_class WHERE relname = 'tenant_mobile_navigation'`)).rows[0];
    assert.equal(rlsRow.relrowsecurity, true);
    const tblGrants = (await c.query(`SELECT
      has_table_privilege('anon', 'public.tenant_mobile_navigation', 'SELECT') anon_select,
      has_table_privilege('authenticated', 'public.tenant_mobile_navigation', 'SELECT') auth_select,
      has_table_privilege('authenticated', 'public.tenant_mobile_navigation', 'INSERT') auth_insert,
      has_table_privilege('service_role', 'public.tenant_mobile_navigation', 'SELECT') svc_select,
      has_table_privilege('service_role', 'public.tenant_mobile_navigation', 'INSERT') svc_insert,
      has_table_privilege('service_role', 'public.tenant_mobile_navigation', 'UPDATE') svc_update`)).rows[0];
    assert.deepEqual(tblGrants, {
      anon_select: false,
      auth_select: false,
      auth_insert: false,
      svc_select: true,
      svc_insert: true,
      svc_update: true,
    });

    // 7. Table constraints reject invalid default_key and non-array items.
    const tId = (await c.query(`INSERT INTO tenant(name) VALUES('Test Tenant') RETURNING id`)).rows[0].id;
    await assert.rejects(
      c.query(`INSERT INTO tenant_mobile_navigation(tenant_id, default_key, items) VALUES($1, 'invalid_dest', '[]'::jsonb)`, [tId]),
      /tenant_mobile_navigation_default_key_check/,
    );
    await assert.rejects(
      c.query(`INSERT INTO tenant_mobile_navigation(tenant_id, default_key, items) VALUES($1, 'conference', '{}'::jsonb)`, [tId]),
      /tenant_mobile_navigation_items_is_array/,
    );
    await c.query(
      `INSERT INTO tenant_mobile_navigation(tenant_id, default_key, items, updated_by_type, updated_by_id, updated_by_label)
       VALUES($1, 'conference', '[{"key":"conference","enabled":true,"order":0,"label":"Conference","section":"member"}]'::jsonb, 'tenant_user', 'u1', 'Admin')`,
      [tId],
    );
  } finally {
    if (c) await c.end();
    if (started) spawnSync('pg_ctl', ['-D', h.data, '-m', 'immediate', 'stop'], { encoding: 'utf8' });
    await h.cleanup();
  }
});

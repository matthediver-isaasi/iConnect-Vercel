import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import pg from 'pg';
import { createLocalPostgresHarness } from '../../scripts/test-support/local-postgres-harness.mjs';

const migration = readFileSync(new URL('./202712010001_badge_templates.sql', import.meta.url), 'utf8');
const tenant = '10000000-0000-4000-8000-000000000001';
const other = '10000000-0000-4000-8000-000000000002';
const definition = { schema_version: 1, width_mm: 86, height_mm: 120, elements: [] };
const sha = 'a'.repeat(64);

test('badge template migration: immutable versions, optimistic drafts, grants and fail-closed RBAC', async () => {
  const h = await createLocalPostgresHarness('badge-templates-');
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
      CREATE SCHEMA auth;
      CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql AS $$ SELECT current_setting('request.jwt.claim.role', true) $$;
      GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
      GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
      CREATE TABLE tenant(id uuid PRIMARY KEY);
      CREATE TABLE role(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text, excluded_features text[]);
      CREATE TABLE role_access_item(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), item_type text, item_key text UNIQUE,
        label text, parent_id uuid, display_order int, is_active boolean DEFAULT true);
      INSERT INTO role_access_item(item_type, item_key, label) VALUES ('module', 'events', 'Events');
      INSERT INTO role(name, excluded_features) VALUES ('Super Admin', ARRAY['events.badge-templates']), ('Member', NULL), ('Editor', ARRAY['events.speakers']);
      INSERT INTO tenant VALUES ('${tenant}'), ('${other}');`);
    await db.query(migration);
    await db.query(migration); // re-runnable

    const roles = Object.fromEntries((await db.query('SELECT name, excluded_features FROM role')).rows.map(r => [r.name, r.excluded_features]));
    assert.deepEqual(roles['Super Admin'], []);
    assert.deepEqual(roles.Member, ['events.badge-templates']);
    assert.deepEqual(roles.Editor, ['events.speakers', 'events.badge-templates']);
    await db.query("INSERT INTO role(name) VALUES ('New role')");
    assert.deepEqual((await db.query("SELECT excluded_features FROM role WHERE name='New role'")).rows[0].excluded_features, ['events.badge-templates']);
    assert.equal((await db.query("SELECT count(*)::int AS n FROM role_access_item WHERE item_key='events.badge-templates'")).rows[0].n, 1);

    const id = (await db.query('INSERT INTO badge_template(tenant_id, name, draft_definition) VALUES ($1, $2, $3) RETURNING id',
      [tenant, 'Conference', definition])).rows[0].id;
    const asService = async (sql, params) => {
      await db.query("BEGIN; SET LOCAL ROLE service_role; SELECT set_config('request.jwt.claim.role', 'service_role', true)");
      try { const result = await db.query(sql, params); await db.query('COMMIT'); return result; }
      catch (error) { await db.query('ROLLBACK'); throw error; }
    };
    const save = (tenantId, revision, def) => asService('SELECT * FROM save_badge_template_draft($1,$2,$3,$4,NULL,$5,$6)',
      [tenantId, id, revision, 'Conference', def, 'member:x']);
    const publish = (tenantId, revision, def) => asService('SELECT * FROM publish_badge_template($1,$2,$3,$4,$5,1,$6)',
      [tenantId, id, revision, def, sha, 'member:x']);

    const saved = (await save(tenant, 1, { ...definition, width_mm: 90 })).rows[0];
    assert.equal(saved.draft_revision, 2);
    await assert.rejects(save(tenant, 1, definition), { code: 'PT409' });
    await assert.rejects(save(other, 2, definition), { code: 'P0002' }); // other tenant cannot see it
    await assert.rejects(publish(tenant, 2, definition), { code: 'PT409' }); // definition differs from the draft

    const v1 = (await publish(tenant, 2, saved.draft_definition)).rows[0];
    assert.equal(v1.version, 1);
    await save(tenant, 2, { ...definition, width_mm: 100 });
    const v2 = (await publish(tenant, 3, { ...definition, width_mm: 100 })).rows[0];
    assert.equal(v2.version, 2);
    assert.equal((await db.query('SELECT current_version FROM badge_template WHERE id=$1', [id])).rows[0].current_version, 2);
    // v1 is untouched by later edits/publishes and cannot be rewritten or removed.
    assert.equal((await db.query('SELECT definition FROM badge_template_version WHERE id=$1', [v1.id])).rows[0].definition.width_mm, 90);
    await assert.rejects(db.query("UPDATE badge_template_version SET name='x' WHERE id=$1", [v1.id]), /immutable/);
    await assert.rejects(db.query('DELETE FROM badge_template_version WHERE id=$1', [v1.id]), /immutable/);
    await assert.rejects(db.query('DELETE FROM badge_template WHERE id=$1', [id]), /immutable/);
    await assert.rejects(publish(other, 3, { ...definition, width_mm: 100 }), { code: 'P0002' });
    // Cross-tenant version rows are rejected by the composite foreign key.
    await assert.rejects(db.query(`INSERT INTO badge_template_version(tenant_id, template_id, version, name, definition, definition_sha256, render_version)
      VALUES ($1, $2, 9, 'x', '{}', $3, 1)`, [other, id, sha]), /foreign key/);

    // Grants: browser roles have no table or RPC access; RPCs refuse non-service callers.
    for (const role of ['anon', 'authenticated']) {
      for (const table of ['badge_template', 'badge_template_version', 'badge_template_asset']) {
        assert.equal((await db.query(`SELECT has_table_privilege('${role}', '${table}', 'SELECT') AS ok`)).rows[0].ok, false);
      }
      assert.equal((await db.query(`SELECT has_function_privilege('${role}', 'publish_badge_template(uuid,uuid,integer,jsonb,text,integer,text)', 'EXECUTE') AS ok`)).rows[0].ok, false);
    }
    assert.equal((await db.query("SELECT has_table_privilege('service_role', 'badge_template_version', 'UPDATE') AS ok")).rows[0].ok, false);
    await assert.rejects(db.query('SELECT publish_badge_template($1,$2,3,$3,$4,1,$5)', [tenant, id, definition, sha, 'x']), { code: '42501' });

    // Assets are immutable too, but tenant removal still cascades.
    await db.query(`INSERT INTO badge_template_asset(tenant_id, sha256, mime_type, width, height, byte_size, content_base64)
      VALUES ($1, $2, 'image/png', 1, 1, 1, 'AA==')`, [tenant, sha]);
    await assert.rejects(db.query('DELETE FROM badge_template_asset WHERE tenant_id=$1', [tenant]), /immutable/);
    await db.query('DELETE FROM tenant WHERE id=$1', [tenant]);
    assert.equal((await db.query('SELECT (SELECT count(*) FROM badge_template_version) + (SELECT count(*) FROM badge_template_asset) AS n')).rows[0].n, '0');
  } finally {
    await db.end().catch(() => {});
    if (started) run('pg_ctl', ['-D', h.data, '-m', 'immediate', '-w', 'stop']);
    await h.cleanup();
  }
});

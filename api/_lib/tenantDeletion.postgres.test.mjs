// Runs migration 202801190001 against a throwaway local PostgreSQL cluster.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import pg from 'pg';
import { createLocalPostgresHarness } from '../../scripts/test-support/local-postgres-harness.mjs';

const T = '00000000-0000-4000-8000-000000000001';
const O = '00000000-0000-4000-8000-000000000002';

test('safe tenant deletion migration', { timeout: 120000 }, async () => {
  const h = await createLocalPostgresHarness('tenant-deletion-');
  const command = (name, args) => {
    const result = spawnSync(name, args, { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
  };
  const migration = readFileSync(new URL('../../supabase/migrations/202801190001_safe_tenant_deletion.sql', import.meta.url), 'utf8');
  let started = false;
  let db;
  try {
    command('initdb', ['-D', h.data, '-A', 'trust', '-U', 'postgres']);
    command('pg_ctl', ['-D', h.data, '-l', path.join(h.root, 'postgres.log'), '-o',
      `-F -k ${h.socket} -c listen_addresses= -p ${h.port}`, '-w', 'start']);
    started = true;
    db = new pg.Client({ host: h.socket, port: h.port, user: 'postgres', database: 'postgres' });
    await db.connect();
    await db.query(`
      CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
      CREATE TABLE tenant (id uuid PRIMARY KEY, status text DEFAULT 'active', settings jsonb);
      CREATE TABLE member (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid REFERENCES tenant(id));
      CREATE TABLE tenant_user (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid REFERENCES tenant(id));
      CREATE TABLE role (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid REFERENCES tenant(id), name text, is_system boolean);
      CREATE TABLE thing (id uuid PRIMARY KEY, tenant_id uuid REFERENCES tenant(id));
      CREATE TABLE child (id serial PRIMARY KEY, tenant_id uuid REFERENCES tenant(id), thing_id uuid REFERENCES thing(id) ON DELETE CASCADE);
      CREATE TABLE ledger (tenant_id uuid);
      CREATE TABLE session (sid text PRIMARY KEY, sess json, expire timestamptz DEFAULT now());
      CREATE FUNCTION prevent_system_role_modification() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN OLD; END';
      CREATE TRIGGER protect_system_roles BEFORE DELETE OR UPDATE ON role FOR EACH ROW EXECUTE FUNCTION prevent_system_role_modification();
      CREATE FUNCTION frozen() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RAISE EXCEPTION ''immutable''; END';
      CREATE TRIGGER frozen BEFORE DELETE ON ledger FOR EACH ROW EXECUTE FUNCTION frozen();
      INSERT INTO tenant (id) VALUES ('${T}'), ('${O}');
      INSERT INTO role (tenant_id, name, is_system) VALUES ('${T}', 'Super Admin', true), ('${O}', 'Super Admin', true);
      INSERT INTO thing VALUES ('${T}', '${T}'), ('${O}', '${O}');
      INSERT INTO child (tenant_id, thing_id) VALUES ('${T}', '${T}'), ('${O}', '${T}');
      INSERT INTO ledger VALUES ('${T}');
      INSERT INTO session VALUES ('mine', '{"tenantId":"${T}"}'), ('theirs', '{"tenantId":"${O}"}');
    `);
    await db.query(migration);
    const count = async (sql) => (await db.query(`SELECT count(*)::int n FROM ${sql}`)).rows[0].n;
    const remove = () => db.query('SELECT platform_delete_tenant($1)', [T]);

    await assert.rejects(remove(), /Lock the tenant/);
    await db.query('SELECT platform_lock_tenant($1)', [T]);
    assert.deepEqual((await db.query('SELECT sid FROM session')).rows, [{ sid: 'theirs' }]);
    await assert.rejects(db.query(`INSERT INTO session VALUES ('again', '{"tenantId":"${T}"}')`), /being deleted/);

    await assert.rejects(remove(), /Another organisation/);
    await db.query(`DELETE FROM child WHERE tenant_id = '${O}'`);
    await assert.rejects(remove(), /Blocked by ledger/);
    assert.equal(await count(`role WHERE tenant_id = '${T}'`), 1, 'a failed delete removes nothing');

    await db.query('ALTER TABLE ledger DISABLE TRIGGER frozen');
    await remove();
    assert.equal(await count('tenant'), 1);
    assert.equal(await count('role'), 1);
    assert.equal(await count('thing'), 1);
    await assert.rejects(db.query('DELETE FROM role'), /system role/);

    for (const role of ['anon', 'authenticated']) {
      await db.query(`SET ROLE ${role}`);
      await assert.rejects(remove(), /permission denied/);
      await db.query('RESET ROLE');
    }
  } finally {
    await db?.end().catch(() => {});
    if (started) spawnSync('pg_ctl', ['-D', h.data, '-m', 'immediate', '-w', 'stop']);
    await h.cleanup?.();
  }
});

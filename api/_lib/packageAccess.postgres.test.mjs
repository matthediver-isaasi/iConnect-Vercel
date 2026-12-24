// Runs migration 202801160001 against a throwaway local PostgreSQL cluster.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import pg from 'pg';
import { createLocalPostgresHarness } from '../../scripts/test-support/local-postgres-harness.mjs';
import { FEATURES } from '../../shared/featureCatalogue.js';

const id = (n) => `00000000-0000-4000-8000-00000000000${n}`;
const allocated = (...levels) => FEATURES.filter((f) => !f.alwaysIncluded && levels.includes(f.level)).map((f) => f.key);

test('tenant packages migration', { timeout: 120000 }, async () => {
  const h = await createLocalPostgresHarness('tenant-packages-');
  const command = (name, args) => {
    const result = spawnSync(name, args, { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
  };
  const migration = readFileSync(new URL('../../supabase/migrations/202801160001_tenant_packages.sql', import.meta.url), 'utf8');
  const enforcement = readFileSync(new URL('../../supabase/migrations/202801170001_package_enforcement.sql', import.meta.url), 'utf8');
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
      CREATE TABLE tenant (id uuid PRIMARY KEY, name text, slug text, plan_code text NOT NULL DEFAULT 'free');
      CREATE TABLE plan (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), code text UNIQUE NOT NULL, name text NOT NULL,
        is_self_serve boolean NOT NULL DEFAULT false, quotas jsonb NOT NULL DEFAULT '{}', display_order int NOT NULL DEFAULT 0,
        display_price text, description text, updated_at timestamptz NOT NULL DEFAULT now());
      CREATE TABLE tenant_subscription (tenant_id uuid UNIQUE, stripe_subscription_id text, status text);
      GRANT ALL ON tenant, plan, tenant_subscription TO anon, authenticated, service_role;
      INSERT INTO plan (code, name, quotas) VALUES ('free','Free','{"members":50,"custom_domain":false}'),
        ('starter','Starter','{"members":250,"custom_domain":true}'), ('growth','Growth','{}'), ('enterprise','Enterprise','{}');
      INSERT INTO tenant (id, name, plan_code) VALUES ('${id(1)}','free one','free'), ('${id(2)}','paying','starter'),
        ('${id(3)}','already full','unlimited');
      INSERT INTO tenant_subscription VALUES ('${id(2)}','sub_1','active');
    `);
    await db.query(migration);

    const plans = Object.fromEntries((await db.query('SELECT * FROM plan')).rows.map((p) => [p.code, p]));
    assert.deepEqual(plans.starter.features, allocated('core'));
    assert.deepEqual(plans.free.features, allocated('core'));
    assert.deepEqual(plans.growth.features, allocated('core', 'growth'));
    assert.deepEqual(plans.enterprise.features, allocated('core', 'growth', 'pro'));
    assert.deepEqual([plans.starter.name, plans.growth.name, plans.enterprise.name], ['Core', 'Growth', 'Pro']);
    assert.equal(plans.unlimited.is_full_access, true);
    assert.equal(plans.unlimited.is_offered, false);

    const codes = async () => (await db.query('SELECT plan_code FROM tenant ORDER BY id')).rows.map((r) => r.plan_code);
    assert.deepEqual(await codes(), ['unlimited', 'starter', 'unlimited'], 'paid tenant is left alone');
    assert.equal((await db.query("SELECT count(*)::int n FROM package_audit_log WHERE action='migration_full_access'")).rows[0].n, 1);

    for (const role of ['anon', 'authenticated']) {
      await db.query(`SET ROLE ${role}`);
      for (const table of ['plan', 'tenant_subscription', 'tenant_package_override', 'package_audit_log']) {
        await assert.rejects(db.query(`SELECT * FROM ${table}`), /permission denied/, `${role} ${table}`);
      }
      await assert.rejects(db.query("SELECT platform_save_package('starter',1,'x',null,'{}','{}','{}',null,'x')"), /permission denied/);
      await db.query('RESET ROLE');
    }

    await db.query('SET ROLE service_role');
    const savePlan = (revision, tenants, code = 'starter', name = 'Essentials') => db.query(
      'SELECT platform_save_package($1,$2,$3,$4,$5,$6,$7,$8,$9) AS plan',
      [code, revision, name, 'd', ['forms'], { members: 10 }, tenants, id(9), 'owner@example.test']);
    await assert.rejects(savePlan(1, []), (e) => e.code === 'PT409', 'affected tenants must match');
    const saved = (await savePlan(1, [id(2)])).rows[0].plan;
    assert.equal(saved.name, 'Essentials');
    assert.equal(saved.revision, 2);
    assert.deepEqual(saved.quotas, { members: 10, custom_domain: true }, 'unlisted quota keys are kept');
    await assert.rejects(savePlan(1, [id(2)]), (e) => e.code === 'PT409', 'stale revision');
    const full = (await savePlan(1, [id(1), id(3)], 'unlimited', 'Full')).rows[0].plan;
    assert.equal(full.name, 'Full');
    assert.deepEqual(full.features, []);
    assert.equal(full.quotas.members, null, 'full access cannot be narrowed');

    const saveTenant = (revision, expected, plan) => db.query(
      'SELECT platform_save_tenant_package($1,$2,$3,$4,$5,$6,$7,$8,$9) AS o',
      [id(1), revision, expected, plan, ['sales'], [], { members: 7 }, id(9), 'owner@example.test']);
    await assert.rejects(saveTenant(0, 'unlimited', 'nope'), (e) => e.code === 'PT404');
    assert.equal((await saveTenant(0, 'unlimited', 'growth')).rows[0].o.revision, 1);
    assert.equal((await codes())[0], 'growth');
    await assert.rejects(saveTenant(0, 'growth', 'growth'), (e) => e.code === 'PT409', 'stale revision');
    await assert.rejects(saveTenant(1, 'unlimited', 'growth'), (e) => e.code === 'PT409', 'stale package');
    assert.equal((await saveTenant(1, 'growth', 'growth')).rows[0].o.revision, 2);
    await assert.rejects(db.query('DELETE FROM package_audit_log'), /permission denied/);
    const audit = (await db.query("SELECT actor_email, action FROM package_audit_log WHERE action <> 'migration_full_access'")).rows;
    assert.equal(audit.length, 4);
    assert.ok(audit.every((row) => row.actor_email === 'owner@example.test'));
    await db.query('RESET ROLE');

    await db.query(enforcement);
    assert.equal((await db.query('SELECT enabled FROM package_enforcement')).rows[0].enabled, false, 'installs off');
    for (const role of ['anon', 'authenticated']) {
      await db.query(`SET ROLE ${role}`);
      await assert.rejects(db.query('SELECT * FROM package_enforcement'), /permission denied/);
      await assert.rejects(db.query("SELECT platform_set_package_enforcement(true,null,'x')"), /permission denied/);
      await db.query('RESET ROLE');
    }
    await db.query('SET ROLE service_role');
    await assert.rejects(db.query('UPDATE package_enforcement SET enabled = true'), /permission denied/);
    const flip = (on) => db.query('SELECT platform_set_package_enforcement($1,$2,$3)', [on, id(9), 'owner@example.test']);
    await flip(true); await flip(true);
    assert.equal((await db.query('SELECT enabled FROM package_enforcement')).rows[0].enabled, true);
    assert.equal((await db.query("SELECT count(*)::int n FROM package_audit_log WHERE action='enforcement_changed'")).rows[0].n, 1);
    await db.query('RESET ROLE');
  } finally {
    await db?.end();
    if (started) command('pg_ctl', ['-D', h.data, '-m', 'immediate', '-w', 'stop']);
    await h.cleanup?.();
  }
});

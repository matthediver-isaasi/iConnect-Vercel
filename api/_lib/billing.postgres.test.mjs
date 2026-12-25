// Runs migration 202801180001 against a throwaway local PostgreSQL cluster.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import pg from 'pg';
import { createLocalPostgresHarness } from '../../scripts/test-support/local-postgres-harness.mjs';

test('package billing migration', { timeout: 120000 }, async () => {
  const h = await createLocalPostgresHarness('package-billing-');
  const command = (name, args) => {
    const result = spawnSync(name, args, { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
  };
  const migration = readFileSync(new URL('../../supabase/migrations/202801180001_package_billing.sql', import.meta.url), 'utf8');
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
      GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
      CREATE TABLE tenant (id uuid PRIMARY KEY);
      CREATE TABLE plan (code text PRIMARY KEY);
      CREATE TABLE tenant_subscription (tenant_id uuid, status text, stripe_subscription_id text);
      INSERT INTO plan VALUES ('free'), ('starter'), ('growth'), ('enterprise'), ('unlimited');
    `);
    await db.query(migration);

    const prices = (await db.query('SELECT code, monthly_price_minor p FROM plan ORDER BY code')).rows;
    assert.deepEqual(Object.fromEntries(prices.map((r) => [r.code, r.p])),
      { enterprise: 120000, free: null, growth: 55000, starter: 20000, unlimited: null });
    const settings = (await db.query('SELECT * FROM billing_settings')).rows;
    assert.equal(settings.length, 1);
    assert.equal(settings[0].enabled, false, 'billing starts off');
    assert.equal(settings[0].trial_days, 30);
    assert.equal((await db.query('SELECT count(*)::int n FROM tenant_billing')).rows[0].n, 0, 'nobody is billed');

    for (const role of ['anon', 'authenticated']) {
      await db.query(`SET ROLE ${role}`);
      for (const table of ['billing_settings', 'tenant_billing']) {
        await assert.rejects(db.query(`SELECT * FROM ${table}`), /permission denied/, `${role} ${table}`);
      }
      await db.query('RESET ROLE');
    }
    await db.query('GRANT INSERT, SELECT ON tenant TO service_role');
    await db.query('SET ROLE service_role');
    await db.query("INSERT INTO tenant VALUES ('00000000-0000-4000-8000-000000000001')");
    await db.query("INSERT INTO tenant_billing (tenant_id) VALUES ('00000000-0000-4000-8000-000000000001')");
    await db.query('UPDATE billing_settings SET trial_days = 45');
    await assert.rejects(db.query('UPDATE billing_settings SET annual_discount_percent = 100'), /check constraint/);
    await assert.rejects(db.query('DELETE FROM billing_settings'), /permission denied/);

    // Trial limits: anyone already paying is marked paid, and claims cannot overshoot.
    await db.query('RESET ROLE');
    const paying = '00000000-0000-4000-8000-000000000002';
    await db.query(`INSERT INTO tenant VALUES ('${paying}');
      INSERT INTO tenant_billing (tenant_id) VALUES ('${paying}');
      INSERT INTO tenant_subscription VALUES ('${paying}', 'active', 'sub')`);
    await db.query(readFileSync(new URL('../../supabase/migrations/202801180002_trial_limits.sql', import.meta.url), 'utf8'));
    const rows = (await db.query('SELECT paid_at FROM tenant_billing ORDER BY tenant_id')).rows;
    assert.deepEqual(rows.map((r) => !!r.paid_at), [false, true]);
    const claim = async (count) => (await db.query(
      'SELECT claim_trial_emails($1, $2, 5) ok', ['00000000-0000-4000-8000-000000000001', count])).rows[0].ok;
    await db.query('SET ROLE service_role');
    assert.equal(await claim(4), true);
    assert.equal(await claim(2), false);
    assert.equal(await claim(1), true);
    assert.equal(await claim(-1), true);
    assert.equal(await claim(1), true);
    await db.query('RESET ROLE');
    await db.query('SET ROLE authenticated');
    await assert.rejects(claim(1), /permission denied/);
  } finally {
    await db?.end().catch(() => {});
    if (started) spawnSync('pg_ctl', ['-D', h.data, '-m', 'immediate', '-w', 'stop']);
    await h.cleanup?.();
  }
});

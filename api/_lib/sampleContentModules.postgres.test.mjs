// Runs migration 202802050001 against a throwaway local PostgreSQL cluster.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import pg from 'pg';
import { createLocalPostgresHarness } from '../../scripts/test-support/local-postgres-harness.mjs';

const read = (name) => readFileSync(new URL(`../../supabase/migrations/${name}`, import.meta.url), 'utf8');

test('sample content modules migration', { timeout: 120000 }, async () => {
  const h = await createLocalPostgresHarness('sample-modules-');
  const command = (name, args) => {
    const result = spawnSync(name, args, { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
  };
  let started = false;
  let db;
  try {
    command('initdb', ['-D', h.data, '-A', 'trust', '-U', 'postgres']);
    command('pg_ctl', ['-D', h.data, '-l', path.join(h.root, 'postgres.log'), '-o',
      `-F -k ${h.socket} -c listen_addresses= -p ${h.port}`, '-w', 'start']);
    started = true;
    db = new pg.Client({ host: h.socket, port: h.port, user: 'postgres', database: 'postgres' });
    await db.connect();
    await db.query(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
      GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
      CREATE TABLE tenant (id uuid PRIMARY KEY);
      CREATE TABLE member (id uuid PRIMARY KEY, tenant_id uuid, is_sample boolean);
      CREATE TABLE organization (id uuid PRIMARY KEY, tenant_id uuid, is_sample boolean);
      CREATE TABLE event (id uuid PRIMARY KEY, tenant_id uuid, is_sample boolean);
      CREATE TABLE blog_post (id uuid PRIMARY KEY, tenant_id uuid, is_sample boolean);
      CREATE TABLE resource (id uuid PRIMARY KEY, tenant_id uuid, is_sample boolean);
      CREATE TABLE member_group (id uuid PRIMARY KEY, tenant_id uuid);
      CREATE TABLE member_group_history_group (tenant_id uuid, group_id uuid);
      CREATE TABLE member_group_membership_history (tenant_id uuid, group_id uuid);
      CREATE TABLE event_messaging_saved_answer (complex_event_id uuid);`);
    await db.query(read('20261230_sample_register.sql'));
    const migration = read('202802050001_sample_content_modules.sql');
    await db.query(migration);
    await db.query(migration); // a second run changes nothing

    const tenant = '11111111-1111-4111-8111-111111111111';
    const other = '22222222-2222-4222-8222-222222222222';
    const [gone, live, real, event] = [1, 2, 3, 4].map((n) => `${n}0000000-0000-4000-8000-000000000000`);
    await db.query('INSERT INTO tenant VALUES ($1), ($2)', [tenant, other]);
    await db.query('INSERT INTO member_group VALUES ($1, $2)', [live, tenant]);
    for (const group of [gone, live, real]) {
      await db.query('INSERT INTO member_group_history_group VALUES ($1, $2)', [tenant, group]);
      await db.query('INSERT INTO member_group_membership_history VALUES ($1, $2)', [tenant, group]);
    }
    for (const group of [gone, live]) {
      await db.query("INSERT INTO sample_register (tenant_id, kind, source, ref) VALUES ($1, 'record', 'member_group', $2)", [tenant, group]);
    }
    await db.query('INSERT INTO event_messaging_saved_answer VALUES ($1)', [event]);

    for (const role of ['anon', 'authenticated']) {
      await db.query(`SET ROLE ${role}`);
      await assert.rejects(db.query('SELECT sample_purge_group_history($1, $2)', [tenant, gone]), /permission denied/);
      await db.query('RESET ROLE');
    }
    await db.query('SET ROLE service_role');
    const purge = async (workspace, group) => (await db.query('SELECT sample_purge_group_history($1, $2) AS n', [workspace, group])).rows[0].n;
    assert.equal(await purge(other, gone), 0); // another workspace's listing
    assert.equal(await purge(tenant, live), 0); // the group still exists
    assert.equal(await purge(tenant, real), 0); // never a sample
    assert.equal(await purge(tenant, gone), 1);
    const referenced = await db.query("SELECT * FROM sample_referenced_ids('event_messaging_saved_answer', 'complex_event_id', $1)", [[event, gone]]);
    assert.deepEqual(referenced.rows.map((row) => row.sample_referenced_ids), [event]);
    await db.query('RESET ROLE');
    const left = await db.query('SELECT group_id FROM member_group_membership_history ORDER BY 1');
    assert.deepEqual(left.rows.map((row) => row.group_id), [live, real]);
  } finally {
    await db?.end().catch(() => {});
    if (started) spawnSync('pg_ctl', ['-D', h.data, '-m', 'immediate', 'stop']);
    await h.cleanup?.();
  }
});

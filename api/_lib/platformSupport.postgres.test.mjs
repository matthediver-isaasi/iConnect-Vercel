// Runs migration 202801270001 against a throwaway local PostgreSQL cluster.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import pg from 'pg';
import { createLocalPostgresHarness } from '../../scripts/test-support/local-postgres-harness.mjs';

test('platform support migration', { timeout: 120000 }, async () => {
  const h = await createLocalPostgresHarness('platform-support-');
  const command = (name, args) => {
    const result = spawnSync(name, args, { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
  };
  const migration = readFileSync(new URL('../../supabase/migrations/202801270001_platform_support.sql', import.meta.url), 'utf8');
  let started = false;
  let db;
  try {
    command('initdb', ['-D', h.data, '-A', 'trust', '-U', 'postgres']);
    command('pg_ctl', ['-D', h.data, '-l', path.join(h.root, 'postgres.log'), '-o',
      `-F -k ${h.socket} -c listen_addresses= -p ${h.port}`, '-w', 'start']);
    started = true;
    db = new pg.Client({ host: h.socket, port: h.port, user: 'postgres', database: 'postgres' });
    await db.connect();
    // Supabase grants everything on new tables by default; the migration must undo that.
    await db.query(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
      GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
      ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
      CREATE TABLE tenant (id uuid PRIMARY KEY);
      CREATE SCHEMA storage;
      CREATE TABLE storage.buckets (id text PRIMARY KEY, name text, public boolean, file_size_limit bigint);
      CREATE TABLE storage.objects (id uuid PRIMARY KEY, bucket_id text);
      ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;`);
    await db.query(migration);
    await db.query(migration); // a second run changes nothing

    const tenant = randomUUID();
    const other = randomUUID();
    await db.query('INSERT INTO tenant VALUES ($1), ($2)', [tenant, other]);
    for (const role of ['anon', 'authenticated']) {
      await db.query(`SET ROLE ${role}`);
      await assert.rejects(db.query('SELECT * FROM platform_support_ticket'), /permission denied/);
      await assert.rejects(db.query('SELECT * FROM platform_support_reply'), /permission denied/);
      await db.query('RESET ROLE');
    }
    assert.equal((await db.query("SELECT public FROM storage.buckets WHERE id = 'platform-support'")).rows[0].public, false);

    await db.query('SET ROLE service_role');
    const ticket = (await db.query(`INSERT INTO platform_support_ticket (tenant_id, type, priority, subject, description, requester_email, origin_domain)
      VALUES ($1, 'bug', 'normal', 's', 'd', 'a@example.test', 'iconn.app') RETURNING *`, [tenant])).rows[0];
    assert.equal(ticket.ticket_number, '1001');
    const reply = (author, { internal = false, tenantId = tenant } = {}) => db.query(
      'INSERT INTO platform_support_reply (ticket_id, tenant_id, author_type, message, is_internal) VALUES ($1, $2, $3, $4, $5)',
      [ticket.id, tenantId, author, 'm', internal]);
    const state = async () => (await db.query('SELECT status, awaiting_team, updated_at FROM platform_support_ticket')).rows[0];
    const set = (status) => db.query('UPDATE platform_support_ticket SET status = $1, awaiting_team = false', [status]);

    await reply('team');
    assert.equal((await state()).awaiting_team, false);
    for (const status of ['resolved', 'closed']) {
      await set(status);
      const before = await state();
      await reply('team', { internal: true });
      assert.deepEqual(await state(), before, 'an internal note changes nothing');
      await reply('tenant');
      assert.deepEqual([(await state()).status, (await state()).awaiting_team], ['open', true]);
    }
    await set('in_progress');
    await reply('tenant');
    assert.equal((await state()).status, 'in_progress');

    await assert.rejects(reply('tenant', { internal: true }), /check constraint/);
    await assert.rejects(reply('tenant', { tenantId: other }), /foreign key/);
    await db.query('RESET ROLE');
    await db.query('DELETE FROM tenant WHERE id = $1', [tenant]);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM platform_support_reply')).rows[0].n, 0);
  } finally {
    await db?.end().catch(() => {});
    if (started) command('pg_ctl', ['-D', h.data, '-m', 'immediate', '-w', 'stop']);
    await h.cleanup?.();
  }
});

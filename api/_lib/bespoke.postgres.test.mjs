// Runs migration 202801230001 against a throwaway local PostgreSQL cluster.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import pg from 'pg';
import { createLocalPostgresHarness } from '../../scripts/test-support/local-postgres-harness.mjs';

test('bespoke offering migration', { timeout: 120000 }, async () => {
  const h = await createLocalPostgresHarness('bespoke-');
  const command = (name, args) => {
    const result = spawnSync(name, args, { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
  };
  const migration = readFileSync(new URL('../../supabase/migrations/202801230001_bespoke_offering.sql', import.meta.url), 'utf8');
  let started = false;
  let db;
  try {
    command('initdb', ['-D', h.data, '-A', 'trust', '-U', 'postgres']);
    command('pg_ctl', ['-D', h.data, '-l', path.join(h.root, 'postgres.log'), '-o',
      `-F -k ${h.socket} -c listen_addresses= -p ${h.port}`, '-w', 'start']);
    started = true;
    db = new pg.Client({ host: h.socket, port: h.port, user: 'postgres', database: 'postgres' });
    await db.connect();
    await db.query('CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS; GRANT USAGE ON SCHEMA public TO service_role;');
    await db.query(migration);
    await db.query(migration); // a second run changes nothing

    for (const role of ['anon', 'authenticated']) {
      await db.query(`SET ROLE ${role}`);
      for (const table of ['bespoke_offering', 'bespoke_enquiry']) {
        await assert.rejects(db.query(`SELECT * FROM ${table}`), /permission denied/);
      }
      await db.query('RESET ROLE');
    }
    await db.query('SET ROLE service_role');
    const { rows } = await db.query('SELECT published, cta_url FROM bespoke_offering');
    assert.deepEqual(rows, [{ published: false, cta_url: '/saas/bespoke' }]);
    await db.query('UPDATE bespoke_offering SET published = true');
    await db.query(`INSERT INTO bespoke_enquiry (reference, submission_key, full_name, email, organisation_name, message)
      VALUES ('BE-1', gen_random_uuid(), 'A', 'a@example.test', 'O', 'M')`);
    await assert.rejects(db.query('DELETE FROM bespoke_enquiry'), /permission denied/);
  } finally {
    await db?.end().catch(() => {});
    if (started) spawnSync('pg_ctl', ['-D', h.data, '-m', 'immediate', 'stop']);
    await h.cleanup?.();
  }
});

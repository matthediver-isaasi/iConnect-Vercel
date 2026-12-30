// Runs migration 202802030001 against a throwaway local PostgreSQL cluster. The
// real commitment guard is replaced by a stand-in that rejects every write, so
// this proves exactly which updates the migration lets past it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import pg from 'pg';
import { createLocalPostgresHarness } from '../../scripts/test-support/local-postgres-harness.mjs';

test('only the status-only expiry of a superseded term passes the commitment guard', { timeout: 120000 }, async () => {
  const h = await createLocalPostgresHarness('restart-expiry-');
  const command = (name, args) => {
    const result = spawnSync(name, args, { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
  };
  const migration = readFileSync(new URL('../../supabase/migrations/202802030001_restart_superseded_term_expiry.sql', import.meta.url), 'utf8');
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
      CREATE TABLE member_membership_history (id uuid PRIMARY KEY, status text, term_end_date date,
        superseded boolean NOT NULL, updated_at timestamptz);
      CREATE FUNCTION membership_restart_superseded_history(p uuid) RETURNS boolean LANGUAGE sql STABLE
        AS 'SELECT superseded FROM member_membership_history WHERE id = p';
      CREATE FUNCTION enforce_rolling_membership_commitment() RETURNS trigger LANGUAGE plpgsql AS $f$
BEGIN
  -- post_grace_exact_date_transition_v1
  RAISE EXCEPTION 'An overlapping monthly membership agreement already exists';
END $f$;
      INSERT INTO member_membership_history VALUES
        ('00000000-0000-0000-0000-000000000001','active','2027-09-30',true,now()),
        ('00000000-0000-0000-0000-000000000002','active','2027-09-30',false,now());
      CREATE TRIGGER guard BEFORE UPDATE ON member_membership_history
        FOR EACH ROW EXECUTE FUNCTION enforce_rolling_membership_commitment();
    `);
    const update = (set, n = 1) => db.query(
      `UPDATE member_membership_history SET ${set} WHERE id = '00000000-0000-0000-0000-00000000000${n}'`);
    await assert.rejects(update("status='expired'"), /overlapping/);

    await db.query(migration);
    await db.query(migration); // a second run changes nothing

    await assert.rejects(update("status='expired'", 2), /overlapping/);
    await assert.rejects(update("status='cancelled'"), /overlapping/);
    await assert.rejects(update("status='expired', term_end_date='2027-10-01'"), /overlapping/);
    assert.equal((await update("status='expired', updated_at=now()")).rowCount, 1);
  } finally {
    await db?.end().catch(() => {});
    if (started) spawnSync('pg_ctl', ['-D', h.data, '-m', 'immediate', 'stop']);
    await h.cleanup?.();
  }
});

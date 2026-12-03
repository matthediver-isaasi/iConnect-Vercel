import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import pg from 'pg';
import { createLocalPostgresHarness } from '../../scripts/test-support/local-postgres-harness.mjs';

const MIGRATION = new URL('./202712130001_booking_agenda_zoom_registration.sql', import.meta.url);

test('agenda Zoom registrations: one row per booking/agenda target, upsert reuse, service-only, cascades', async () => {
  const h = await createLocalPostgresHarness('booking-agenda-zoom-');
  const run = (cmd, args) => {
    const result = spawnSync(cmd, args, { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
  };
  let started = false;
  let db;
  const id = n => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
  try {
    run('initdb', ['-D', h.data, '-A', 'trust', '-U', 'postgres']);
    run('pg_ctl', ['-D', h.data, '-l', path.join(h.root, 'log'), '-o',
      `-F -k ${h.socket} -c listen_addresses= -p ${h.port}`, '-w', 'start']);
    started = true;
    db = new pg.Client({ host: h.socket, port: h.port, user: 'postgres', database: 'postgres' });
    await db.connect();
    await db.query(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
      CREATE TABLE event (id uuid PRIMARY KEY);
      CREATE TABLE booking (id uuid PRIMARY KEY, event_id uuid REFERENCES event(id));
      CREATE TABLE event_agenda_item (id uuid PRIMARY KEY, event_id uuid REFERENCES event(id) ON DELETE CASCADE);
      GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;`);
    const migration = readFileSync(MIGRATION, 'utf8');
    await db.query(migration);
    await assert.rejects(db.query(migration), /do not replay/);

    await db.query(`INSERT INTO event VALUES ($1); INSERT INTO booking VALUES ($2,$1);
      INSERT INTO event_agenda_item VALUES ($3,$1), ($4,$1)`.replace(/\$(\d)/g, (_, n) => `'${id(Number(n))}'`));
    const upsert = (agenda, registrant, email) => db.query(`INSERT INTO booking_agenda_zoom_registration
      (tenant_id, event_id, booking_id, agenda_item_id, zoom_kind, zoom_provider_id, registrant_id, attendee_email)
      VALUES ($1,$2,$3,$4,'meetings','111',$5,$6)
      ON CONFLICT (booking_id, agenda_item_id, zoom_kind, zoom_provider_id)
      DO UPDATE SET registrant_id = EXCLUDED.registrant_id, attendee_email = EXCLUDED.attendee_email, cancelled_at = NULL`,
    [id(9), id(1), id(2), agenda, registrant, email]);
    await upsert(id(3), 'reg-a', 'a@example.invalid');
    await upsert(id(4), 'reg-a', 'a@example.invalid');
    await db.query('UPDATE booking_agenda_zoom_registration SET cancelled_at = now()');
    await upsert(id(3), 'reg-b', 'b@example.invalid');
    const rows = (await db.query(`SELECT agenda_item_id, registrant_id, cancelled_at IS NULL active
      FROM booking_agenda_zoom_registration ORDER BY agenda_item_id`)).rows;
    assert.deepEqual(rows.map(r => [r.agenda_item_id, r.registrant_id, r.active]), [[id(3), 'reg-b', true], [id(4), 'reg-a', false]]);

    await assert.rejects(upsert(id(3), '', 'b@example.invalid'), /check constraint/);
    await assert.rejects(db.query(`INSERT INTO booking_agenda_zoom_registration
      (tenant_id, event_id, booking_id, agenda_item_id, zoom_kind, zoom_provider_id, registrant_id, attendee_email)
      VALUES ($1,$2,$3,$4,'meetings','not-a-number','r','a@example.invalid')`, [id(9), id(1), id(2), id(3)]), /check constraint/);

    const grants = (await db.query(`SELECT grantee, privilege_type FROM information_schema.role_table_grants
      WHERE table_name='booking_agenda_zoom_registration' AND grantee IN ('anon','authenticated','service_role') ORDER BY 1,2`)).rows;
    assert.deepEqual(grants.map(g => `${g.grantee}:${g.privilege_type}`), ['service_role:INSERT', 'service_role:SELECT', 'service_role:UPDATE']);
    assert.equal((await db.query(`SELECT relrowsecurity FROM pg_class WHERE relname='booking_agenda_zoom_registration'`)).rows[0].relrowsecurity, true);

    await db.query('DELETE FROM event_agenda_item WHERE id=$1', [id(4)]);
    assert.equal((await db.query('SELECT count(*)::int n FROM booking_agenda_zoom_registration')).rows[0].n, 1);
    await db.query('DELETE FROM booking WHERE id=$1', [id(2)]);
    assert.equal((await db.query('SELECT count(*)::int n FROM booking_agenda_zoom_registration')).rows[0].n, 0);
  } finally {
    if (db) await db.end();
    if (started) run('pg_ctl', ['-D', h.data, '-m', 'immediate', '-w', 'stop']);
    await h.cleanup();
  }
});

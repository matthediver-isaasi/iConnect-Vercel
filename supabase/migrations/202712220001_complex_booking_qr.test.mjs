import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import pg from 'pg';
import { createLocalPostgresHarness } from '../../scripts/test-support/local-postgres-harness.mjs';
import { ticketCoversSession } from '../../shared/complexTicketSessionScope.js';

const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
test('PostgreSQL: immutable booking QR, atomic arrival/session attendance, scope parity, permissions and legacy compatibility', async () => {
  const h = await createLocalPostgresHarness('booking-qr-');
  let started = false, c, c2;
  const run = (cmd, args, input) => {
    const r = spawnSync(cmd, args, { input, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr); return r.stdout.trim();
  };
  const sql = text => run('psql', ['-h', h.socket, '-p', String(h.port), '-U', 'postgres', '-d', 'postgres',
    '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1'], text);
  const actor = `tenant_user:${id(90)}`, actor2 = `member:${id(91)}`;
  try {
    run('initdb', ['-D', h.data, '-A', 'trust', '-U', 'postgres']);
    run('pg_ctl', ['-D', h.data, '-l', path.join(h.root, 'postgres.log'),
      '-o', `-F -k ${h.socket} -c listen_addresses= -p ${h.port}`, '-w', 'start']); started = true;
    sql(`CREATE SCHEMA extensions; CREATE EXTENSION pgcrypto WITH SCHEMA extensions;
      CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
      ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon,authenticated,service_role;
      ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon,authenticated,service_role;
      CREATE TABLE complex_event(id uuid PRIMARY KEY,tenant_id uuid,is_online boolean,qr_on_confirmation boolean,timezone text);
      CREATE TABLE complex_event_ticket_class(id uuid PRIMARY KEY,tenant_id uuid,complex_event_id uuid,
        all_tracks boolean,linked_track_ids jsonb,all_days boolean,valid_days jsonb);
      CREATE TABLE complex_event_booking(id uuid PRIMARY KEY,tenant_id uuid,event_id uuid,ticket_class_id text,status text);
      CREATE TABLE complex_event_session(id uuid PRIMARY KEY,tenant_id uuid,complex_event_id uuid,complex_event_track_id uuid,
        is_online boolean,start_time timestamptz);
      CREATE TABLE complex_event_session_track(complex_event_session_id uuid,complex_event_track_id uuid);
      CREATE TABLE complex_event_session_checkin(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),tenant_id uuid,
        complex_event_id uuid,booking_id uuid,session_id uuid,token text UNIQUE,checked_in_at timestamptz,checked_in_by text,
        check_in_reversed_at timestamptz,check_in_reversed_by text,check_in_reversal_reason text,
        UNIQUE(booking_id,session_id));
      INSERT INTO complex_event VALUES('${id(2)}','${id(1)}',false,true,'Europe/London'),
        ('${id(3)}','${id(1)}',false,true,'Europe/London');
      INSERT INTO complex_event_ticket_class VALUES('${id(4)}','${id(1)}','${id(2)}',false,'["${id(10)}"]',false,'["2027-05-18"]');
      INSERT INTO complex_event_booking VALUES('${id(5)}','${id(1)}','${id(2)}','${id(4)}','confirmed');
      INSERT INTO complex_event_session VALUES
        ('${id(6)}','${id(1)}','${id(2)}','${id(10)}',false,'2027-05-18T10:00Z'),
        ('${id(7)}','${id(1)}','${id(2)}','${id(11)}',false,'2027-05-18T10:00Z'),
        ('${id(8)}','${id(1)}','${id(2)}',NULL,false,'2027-05-18T10:00Z'),
        ('${id(9)}','${id(1)}','${id(2)}','${id(10)}',false,'2027-05-19T10:00Z'),
        ('${id(12)}','${id(1)}','${id(2)}','${id(11)}',true,'2027-05-18T10:00Z');
      INSERT INTO complex_event_session_track VALUES('${id(7)}','${id(10)}');
      INSERT INTO complex_event_session_checkin(tenant_id,complex_event_id,booking_id,session_id,token)
        VALUES('${id(1)}','${id(2)}','${id(5)}','${id(6)}','legacy-token');`);
    sql(readFileSync(new URL('./202712220001_complex_booking_qr.sql', import.meta.url), 'utf8'));
    const config = { host: h.socket, port: h.port, user: 'postgres', database: 'postgres' };
    c = new pg.Client(config); c2 = new pg.Client(config); await c.connect(); await c2.connect();
    const prepare = async (tenant = id(1), booking = id(5)) =>
      (await c.query('SELECT complex_booking_qr_prepare($1,$2) token', [tenant, booking])).rows[0].token;
    const mutate = async ({ session = null, mode = session ? 'session' : 'arrival', token, event = id(2),
      tenant = id(1), operation = 'mark', reason = null, client = c, who = actor } = {}) =>
      (await client.query('SELECT complex_booking_qr_attendance($1,$2,$3,$4,$5,$6,$7,$8) result',
        [tenant, event, token, mode, session, who, operation, reason])).rows[0].result;
    const snapshot = async () => ({
      arrival: (await c.query('SELECT checked_in_at,checked_in_by FROM complex_event_booking_checkin')).rows[0],
      sessions: (await c.query('SELECT session_id,token,checked_in_at,checked_in_by FROM complex_event_session_checkin ORDER BY session_id')).rows,
    });
    await c.query('SET ROLE service_role');
    assert.equal((await c.query('SELECT complex_booking_qr_ready() ready')).rows[0].ready, true);
    const token = await prepare();
    assert.match(token, /^[a-f0-9]{48}$/);
    assert.equal(await prepare(), token);
    await assert.rejects(c.query(`UPDATE complex_event_booking_checkin SET token=repeat('a',48)`), /permission denied/);
    await c.query('RESET ROLE');
    for (const role of ['anon', 'authenticated']) {
      await c.query(`SET ROLE ${role}`);
      await assert.rejects(c.query('SELECT * FROM complex_event_booking_checkin'), /permission denied/);
      await assert.rejects(c.query('SELECT complex_booking_qr_ready()'), /permission denied/);
      await assert.rejects(prepare(), /permission denied/);
      await assert.rejects(mutate({ token }), /permission denied/);
      await c.query('RESET ROLE');
    }
    await assert.rejects(c.query(`UPDATE complex_event_booking_checkin SET token=repeat('a',48)`), /immutable/);
    await assert.rejects(prepare(id(99)), /not found/);
    await assert.rejects(mutate({ token, event: id(3) }), /not found/);
    await assert.rejects(mutate({ token, mode: null }), /context/);
    await assert.rejects(mutate({ token, mode: 'session' }), /context/);
    await assert.rejects(mutate({ token, mode: 'arrival', session: id(6) }), /context/);
    await assert.rejects(mutate({ token, operation: 'undo' }), /context/);
    await assert.rejects(mutate({ token: 'legacy-token', session: id(7) }), /another session/);
    await assert.rejects(mutate({ token, session: id(12) }), /not found/);
    // Two scanners race for one session: one winner, one duplicate, one arrival.
    const race = await Promise.all([
      mutate({ token, session: id(6) }),
      mutate({ token, session: id(6), client: c2, who: actor2 }),
    ]);
    assert.deepEqual(race.map(r => r.alreadyCheckedIn).sort(), [false, true]);
    const first = await snapshot();
    assert.ok(first.arrival.checked_in_at);
    assert.equal(first.sessions.find(s => s.session_id === id(6)).token, 'legacy-token');
    await mutate({ token, session: id(6), who: actor2 });
    assert.deepEqual(await snapshot(), first);
    assert.equal((await mutate({ token })).alreadyCheckedIn, true);
    await mutate({ token, session: id(6), operation: 'undo', reason: 'Test correction' });
    assert.deepEqual((await snapshot()).arrival, first.arrival);
    await mutate({ token, session: id(7) }); // junction-linked session
    await mutate({ token, operation: 'undo', reason: 'Arrival correction' });
    assert.equal((await snapshot()).arrival.checked_in_at, null);
    assert.ok((await snapshot()).sessions.find(s => s.session_id === id(7)).checked_in_at);
    await mutate({ token: 'legacy-token', mode: 'arrival' });
    assert.ok((await snapshot()).arrival.checked_in_at);
    // Shared JS/SQL parity: restricted/untracked/junction/day/empty selections.
    const samples = [
      { all_tracks: false, linked_track_ids: [id(10)], all_days: false, valid_days: ['2027-05-18'] },
      { all_tracks: false, linked_track_ids: [], all_days: true, valid_days: [] },
      { all_tracks: true, linked_track_ids: [], all_days: true, valid_days: [] },
      { all_tracks: true, linked_track_ids: [], all_days: false, valid_days: [] },
      { all_tracks: false, linked_track_ids: [id(11)], all_days: false, valid_days: ['2027-05-19'] },
    ];
    for (const ticket of samples) {
      await c.query(`UPDATE complex_event_ticket_class SET all_tracks=$1,linked_track_ids=$2,all_days=$3,valid_days=$4`,
        [ticket.all_tracks, JSON.stringify(ticket.linked_track_ids), ticket.all_days, JSON.stringify(ticket.valid_days)]);
      for (const session of (await c.query('SELECT * FROM complex_event_session WHERE NOT is_online')).rows) {
        const links = new Set([session.complex_event_track_id, ...(session.id === id(7) ? [id(10)] : [])].filter(Boolean));
        const expected = ticketCoversSession(ticket, session, { trackIds: links, timezone: 'Europe/London' });
        if (expected) await mutate({ token, session: session.id });
        else await assert.rejects(mutate({ token, session: session.id }), /does not cover/);
      }
    }
    const beforeCancelled = await snapshot();
    await c.query(`UPDATE complex_event_booking SET ticket_class_id='legacy-invalid-reference'`);
    await assert.rejects(mutate({ token, session: id(6) }), /Ticket class unavailable/);
    assert.deepEqual(await snapshot(), beforeCancelled);
    await c.query(`UPDATE complex_event_booking SET ticket_class_id=$1`, [id(4)]);
    await c.query(`UPDATE complex_event_booking SET status='cancelled'`);
    await assert.rejects(mutate({ token }), /not found/);
    await assert.rejects(prepare(), /not found/);
    assert.deepEqual(await snapshot(), beforeCancelled);
    await c.query(`UPDATE complex_event_booking SET status='confirmed'; UPDATE complex_event SET is_online=true`);
    await assert.rejects(mutate({ token }), /not found/);
    await c.query(`UPDATE complex_event SET is_online=false,qr_on_confirmation=false`);
    await assert.rejects(prepare(), /unavailable/);
    // Issued badges remain valid when confirmation display is turned off.
    await mutate({ token });
    assert.equal((await c.query('SELECT count(*) n FROM complex_event_booking_checkin')).rows[0].n, '1');
    await assert.rejects(c.query(readFileSync(new URL('./202712220001_complex_booking_qr.sql', import.meta.url), 'utf8')), /already exists/);
    await c.query('ROLLBACK');
  } finally {
    if (c) await c.end(); if (c2) await c2.end();
    if (started) spawnSync('pg_ctl', ['-D', h.data, '-m', 'immediate', 'stop'], { encoding: 'utf8' });
    await h.cleanup();
  }
});

// Runs migration 202801210001 against a throwaway local PostgreSQL cluster.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import pg from 'pg';
import { createLocalPostgresHarness } from '../../scripts/test-support/local-postgres-harness.mjs';

test('launch workshop migration', { timeout: 120000 }, async () => {
  const h = await createLocalPostgresHarness('launch-workshop-');
  const command = (name, args) => {
    const result = spawnSync(name, args, { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
  };
  const migration = readFileSync(new URL('../../supabase/migrations/202801210001_launch_workshops.sql', import.meta.url), 'utf8');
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
    const multiDay = readFileSync(new URL('../../supabase/migrations/202801220001_launch_workshop_multi_day.sql', import.meta.url), 'utf8');
    await db.query(multiDay);
    await db.query(multiDay);

    for (const role of ['anon', 'authenticated']) {
      await db.query(`SET ROLE ${role}`);
      await assert.rejects(db.query('SELECT * FROM launch_workshop_request'), /permission denied/);
      await assert.rejects(db.query('SELECT launch_workshop_open_days()'), /permission denied/);
      await db.query('RESET ROLE');
    }
    await db.query('SET ROLE service_role');
    const day = async (offset) => (await db.query("SELECT ((now() AT TIME ZONE 'Europe/London')::date + $1::int)::text AS d", [offset])).rows[0].d;
    const [soon, first, second, blocked] = [await day(3), await day(20), await day(21), await day(22)];
    await db.query('INSERT INTO launch_workshop_date (day, blocked) VALUES ($1, false), ($2, false), ($3, false), ($4, true)', [soon, first, second, blocked]);
    const open = async () => (await db.query('SELECT launch_workshop_open_days()::text AS d')).rows.map((r) => r.d);
    assert.deepEqual(await open(), [first, second], 'short notice and blocked dates are not offered');

    const submit = (email, date, { key = randomUUID(), ip = 'ip' } = {}) => db.query('SELECT launch_workshop_submit($1, $2, $3) AS r', [{
      full_name: 'A', job_title: 'B', email, organisation_name: 'O', location: 'online', preferred_date: date, terms_text: 'terms',
    }, key, ip]).then((r) => r.rows[0].r);
    const key = randomUUID();
    const one = await submit('one@example.test', first, { key });
    assert.equal((await submit('one@example.test', first, { key })).replayed, true);
    assert.deepEqual(await open(), [second], 'the hold takes the date');
    await assert.rejects(submit('two@example.test', first), { code: 'PT409', message: 'date_unavailable' });
    await assert.rejects(submit('one@example.test', first), { code: 'PT409', message: 'duplicate_request' });

    await db.query("UPDATE launch_workshop_request SET hold_expires_at = now() - interval '1 minute' WHERE id = $1", [one.id]);
    assert.deepEqual(await open(), [first, second], 'an expired hold releases the date and keeps the request');
    const two = await submit('two@example.test', first);

    const confirm = (id, revision, from, to) => db.query('SELECT launch_workshop_confirm($1, $2, $3, $4)',
      [id, revision, { starts_at: from, ends_at: to, location: 'online', duration_half_days: 2 }, 'owner@example.test']);
    await confirm(one.id, 1, `${first}T09:30`, `${first}T12:30`);
    await assert.rejects(confirm(two.id, 1, `${first}T11:00`, `${first}T16:00`), { code: 'PT409' });
    await assert.rejects(confirm(two.id, 1, `${second}T09:00`, `${blocked}T16:00`), /blocked/);
    await assert.rejects(confirm(two.id, 9, `${first}T13:00`, `${first}T16:00`), /changed/);
    await confirm(two.id, 1, `${first}T12:30`, `${first}T16:00`);
    assert.deepEqual(await open(), [second]);
    await db.query("UPDATE launch_workshop_request SET status = 'cancelled' WHERE status = 'confirmed'");
    assert.deepEqual(await open(), [first, second], 'cancelling releases the date');

    await submit('three@example.test', second);
    await submit('four@example.test', '', {});
    await submit('five@example.test', '');
    await assert.rejects(submit('six@example.test', ''), { code: 'PT429' });
    assert.ok((await submit('six@example.test', '', { ip: 'other' })).reference.startsWith('WS-'));
    await assert.rejects(db.query('DELETE FROM launch_workshop_request'), /permission denied/);

    // A two-day event is offered, held and released as one.
    await db.query('DELETE FROM launch_workshop_request WHERE false').catch(() => {});
    const [start, end] = [await day(40), await day(41)];
    const slot = (from, to, blocked = false) => db.query("SELECT launch_workshop_set_slot($1, $2, $3, '09:30', '16:30')", [from, to, blocked]);
    const slots = async () => (await db.query('SELECT day::text, end_day::text FROM launch_workshop_open_slots() WHERE day >= $1', [start])).rows;
    await slot(start, start);
    await slot(start, end); // replaces what it overlaps
    assert.deepEqual(await slots(), [{ day: start, end_day: end }]);
    await assert.rejects(db.query('INSERT INTO launch_workshop_date (day) VALUES ($1)', [end]), /no_overlap/);
    await assert.rejects(submit('seven@example.test', end, { ip: 'two' }), { message: 'date_unavailable' });
    const long = await submit('seven@example.test', start, { ip: 'two' });
    assert.deepEqual(await slots(), []);
    const held = (await db.query('SELECT preferred_end_date::text AS e FROM launch_workshop_request WHERE id = $1', [long.id])).rows[0];
    assert.equal(held.e, end);
    assert.equal(long.end_date, end);
    await slot(end, end); // a single day inside the held range stays taken
    assert.deepEqual(await slots(), []);
    await slot(end, end, null);
    await slot(start, end, true);
    await assert.rejects(confirm(long.id, 1, `${end}T09:00`, `${end}T16:00`), /blocked/);
    await slot(start, end, null);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM launch_workshop_date WHERE day >= $1', [start])).rows[0].n, 0);

    // Each plan has its own calendar; calendars may overlap and requests close nothing.
    await db.query('RESET ROLE');
    await db.query('DELETE FROM launch_workshop_request; DELETE FROM launch_workshop_date');
    await db.query('INSERT INTO launch_workshop_date (day) VALUES ($1)', [first]);
    const perPlan = readFileSync(new URL('../../supabase/migrations/202801300001_launch_workshop_plan_dates.sql', import.meta.url), 'utf8');
    await db.query(perPlan);
    await db.query(perPlan);
    await db.query('SET ROLE service_role');
    const planDays = async (plan) => (await db.query('SELECT day::text FROM launch_workshop_plan_slots($1)', [plan])).rows.map((r) => r.day);
    assert.deepEqual([await planDays('starter'), await planDays('growth'), await planDays('enterprise')], [[first], [first], []]);
    const planSlot = (plan, from, to, state = false) => db.query("SELECT launch_workshop_set_plan_slot($1, $2, $3, $4, '09:30', '16:30')", [plan, from, to, state]);
    await planSlot('enterprise', first, second);
    assert.deepEqual([await planDays('growth'), await planDays('enterprise')], [[first], [first]]);
    await assert.rejects(db.query("INSERT INTO launch_workshop_date (plan_code, day) VALUES ('enterprise', $1)", [second]), /no_overlap/);
    const ask = (email, plan, date) => db.query('SELECT launch_workshop_submit($1, $2, $3) AS r', [{
      full_name: 'A', job_title: 'B', email, organisation_name: 'O', location: 'online', preferred_date: date, terms_text: 'terms', plan_code: plan,
    }, randomUUID(), email]).then((r) => r.rows[0].r);
    const pro = await ask('pro@example.test', 'enterprise', first);
    assert.equal(pro.end_date, second);
    const other = await ask('other@example.test', 'enterprise', first);
    assert.deepEqual(await planDays('enterprise'), [first], 'a request closes nothing');
    assert.equal((await db.query('SELECT plan_code FROM launch_workshop_request WHERE id = $1', [pro.id])).rows[0].plan_code, 'enterprise');
    await assert.rejects(ask('g@example.test', 'growth', second), { message: 'date_unavailable' });
    const book = (id) => db.query('SELECT launch_workshop_confirm($1, 1, $2, $3)', [id,
      { starts_at: `${first}T09:30`, ends_at: `${second}T16:30`, location: 'online', duration_half_days: 4, plan_code: 'enterprise' }, 'owner@example.test']);
    await book(pro.id);
    await book(other.id);
    await planSlot('starter', first, first, null);
    assert.deepEqual([await planDays('starter'), await planDays('growth')], [[], [first]]);
    await db.query('RESET ROLE');
    await db.query('SET ROLE anon');
    await assert.rejects(db.query("SELECT * FROM launch_workshop_plan_slots('growth')"), /permission denied/);
    await db.query('RESET ROLE');
  } finally {
    await db?.end().catch(() => {});
    if (started) command('pg_ctl', ['-D', h.data, '-m', 'immediate', '-w', 'stop']);
    await h.cleanup?.();
  }
});

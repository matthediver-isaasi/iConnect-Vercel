import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import pg from 'pg';
import { createLocalPostgresHarness } from '../../scripts/test-support/local-postgres-harness.mjs';

const migration = readFileSync(new URL('./202712180001_complex_event_ticket_identity.sql', import.meta.url), 'utf8');
const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const tenant = uuid(1), event = uuid(2), allocation = uuid(3);
test('real PostgreSQL: multi-ticket identity, every writer, Sales prechecks, and races', async () => {
  const h = await createLocalPostgresHarness('complex-ticket-identity-');
  const run = (cmd, args, input) => {
    const r = spawnSync(cmd, args, { input, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr || r.stdout);
    return r.stdout.trim();
  };
  const sql = text => run('psql', ['-h', h.socket, '-p', String(h.port), '-U', 'postgres',
    '-d', 'postgres', '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-At'], text);
  const client = async () => {
    const c = new pg.Client({ host: h.socket, port: h.port, user: 'postgres', database: 'postgres' });
    await c.connect(); return c;
  };
  const insert = (id, ticket, email = 'person@example.invalid', status = 'confirmed') =>
    `INSERT INTO complex_event_booking(id,tenant_id,event_id,ticket_class_id,attendee_email,status,total_cost)
     VALUES('${uuid(id)}','${tenant}','${event}',${ticket === null ? 'NULL' : `'${ticket}'`},'${email}','${status}',148)`;
  let started = false;
  try {
    run('initdb', ['-D', h.data, '-A', 'trust', '-U', 'postgres']);
    run('pg_ctl', ['-D', h.data, '-l', path.join(h.root, 'postgres.log'), '-o',
      `-F -k ${h.socket} -c listen_addresses= -p ${h.port}`, '-w', 'start']); started = true;
    sql(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
      CREATE TABLE complex_event_booking(id uuid PRIMARY KEY,tenant_id uuid,event_id uuid,ticket_class_id text,
        attendee_email text,status text,total_cost numeric,attendee_first_name text DEFAULT 'Test',
        attendee_last_name text DEFAULT 'Person',ticket_class_name text DEFAULT 'Ticket',created_at timestamptz DEFAULT now());
      ALTER TABLE complex_event_booking ENABLE ROW LEVEL SECURITY;
      GRANT SELECT,INSERT,UPDATE,DELETE ON complex_event_booking TO service_role;
      CREATE TABLE booking(LIKE complex_event_booking INCLUDING ALL);
      CREATE UNIQUE INDEX idx_ceb_event_email_unique ON complex_event_booking
        (tenant_id,event_id,lower(attendee_email)) WHERE status=ANY(ARRAY['confirmed'::text,'pending'::text]);
      CREATE TABLE sales_commercial_allocation(id uuid,tenant_id uuid,event_id uuid,event_reference_kind text,ticket_type_id text);
      CREATE TABLE sales_commercial_allocation_invitation(id uuid,tenant_id uuid,allocation_id uuid,delegate_first_name text,
        delegate_last_name text,delegate_email text,claimed_at timestamptz,released_at timestamptz,expires_at timestamptz);
      INSERT INTO sales_commercial_allocation VALUES('${allocation}','${tenant}','${event}','complex','wednesday');
      ${insert(10, 'tuesday')}; ${insert(11, 'wednesday', 'person@example.invalid', 'cancelled')};`);
    const before = sql(`SELECT md5(string_agg(to_jsonb(b)::text,',' ORDER BY id)) FROM complex_event_booking b`);
    // Compile the actual historical duplicate-check statements in small
    // executable adapters; no copied financial/capacity implementation.
    const roster = readFileSync(new URL('./202711300001_sales_purchaser_slot_pgcrypto_schema.sql', import.meta.url), 'utf8');
    const rosterChecks = roster.slice(roster.indexOf('v_booking_table:='), roster.indexOf('    booking:=jsonb_build_object('));
    const staff = readFileSync(new URL('./202711290001_sales_allocation_staff_attendees.sql', import.meta.url), 'utf8');
    const staffChecks = staff.slice(staff.indexOf('v_table:='), staff.indexOf('  -- Release expired invitations'));
    assert.ok(rosterChecks.length > 300 && staffChecks.length > 1500);
    sql(`CREATE FUNCTION save_sales_purchaser_slot(p_tenant uuid,p_hash text,p_allocation uuid,p_slot uuid,p_expected integer,
      p_command uuid,p_details jsonb,p_complete boolean,p_invite_hash text,p_terms jsonb) RETURNS jsonb
      LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
      DECLARE a sales_commercial_allocation%ROWTYPE; s record; booked uuid; v_booking_table text;
      BEGIN SELECT * INTO a FROM sales_commercial_allocation WHERE id=p_allocation;
        SELECT NULL::uuid AS booking_id INTO s; ${rosterChecks} RETURN '{"status":"ready"}'; END $$;
      CREATE FUNCTION add_sales_allocation_attendee(p_tenant uuid,p_allocation uuid,p_command uuid,p_details jsonb,
        p_allow_name_match boolean,p_actor_kind text,p_actor_id uuid) RETURNS jsonb
      LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
      DECLARE a sales_commercial_allocation%ROWTYPE; v_match jsonb; v_table text;
        v_email text:=lower(btrim(p_details->>'email')); v_first text:=p_details->>'first_name'; v_last text:=p_details->>'last_name';
      BEGIN SELECT * INTO a FROM sales_commercial_allocation WHERE id=p_allocation;
        ${staffChecks} RETURN '{"status":"ready"}'; END $$;`);
    const preflight = await client();
    try {
      await preflight.query('BEGIN');
      await preflight.query(insert(99, null, ' person@example.invalid '));
      await assert.rejects(preflight.query(migration), /Legacy complex booking identity collisions/);
      await preflight.query('ROLLBACK');
    } finally { await preflight.end(); }
    sql(migration);
    assert.equal(sql(`SELECT md5(string_agg(to_jsonb(b)::text,',' ORDER BY id)) FROM complex_event_booking b`), before);
    assert.equal(sql(`SELECT relrowsecurity FROM pg_class WHERE oid='complex_event_booking'::regclass`), 't');
    assert.equal(sql(`SELECT has_function_privilege('anon','guard_complex_event_ticket_identity()','EXECUTE')`), 'f');
    sql(`SET ROLE service_role; ${insert(12, 'wednesday')}; RESET ROLE;`);
    assert.equal(sql(`SELECT count(*),sum(total_cost) FROM complex_event_booking WHERE status='confirmed'`), '2|296');
    const c = await client();
    try {
      await assert.rejects(c.query(insert(13, 'tuesday', ' PERSON@EXAMPLE.INVALID ')), { code: '23505', constraint: 'idx_ceb_event_ticket_email_unique' });
      await assert.rejects(c.query(insert(14, null)), { code: '23505' });
      await assert.rejects(c.query(`UPDATE complex_event_booking SET status='confirmed' WHERE id='${uuid(11)}'`), { code: '23505' });
      await assert.rejects(c.query(`UPDATE complex_event_booking SET ticket_class_id='tuesday' WHERE id='${uuid(12)}'`), { code: '23505' });
      await c.query(insert(15, null, 'legacy@example.invalid'));
      await assert.rejects(c.query(insert(16, 'any-ticket', 'legacy@example.invalid')), { code: '23505' });
      await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
      await assert.rejects(c.query(insert(98, 'tuesday', 'repeatable@example.invalid')), { code: 'PT409' });
      await c.query('ROLLBACK');
      // A completed order can commit both ticket lines atomically.
      await c.query(`BEGIN; ${insert(17, 'tuesday', 'order@example.invalid')}; ${insert(18, 'wednesday', 'order@example.invalid')}; COMMIT;`);
      await c.query(`UPDATE complex_event_booking SET status='cancelled' WHERE id='${uuid(17)}'`);
      assert.equal((await c.query(`SELECT status FROM complex_event_booking WHERE id='${uuid(18)}'`)).rows[0].status, 'confirmed');
      await c.query(`UPDATE complex_event_booking SET event_id='${uuid(20)}' WHERE id='${uuid(15)}'`);
      await c.query(insert(19, 'tuesday', 'legacy@example.invalid'));
      // Read-only duplicate adapters: same ticket rejected, another ticket allowed.
      const save = () => c.query(`SELECT save_sales_purchaser_slot('${tenant}',NULL,'${allocation}',NULL,0,NULL,
        '{"email":"person@example.invalid"}',true,NULL,NULL) AS result`);
      await assert.rejects(save(), { code: 'PT409' });
      await c.query(`UPDATE sales_commercial_allocation SET ticket_type_id='thursday'`);
      assert.equal((await save()).rows[0].result.status, 'ready');
      const add = () => c.query(`SELECT add_sales_allocation_attendee('${tenant}','${allocation}',NULL,
        '{"email":"person@example.invalid","first_name":"Test","last_name":"Person"}',false,'admin',NULL) AS result`);
      assert.equal((await add()).rows[0].result.status, 'ready');
      await c.query(`UPDATE sales_commercial_allocation SET ticket_type_id='tuesday'`);
      assert.equal((await add()).rows[0].result.status, 'already_registered');
      // Invitations and name warnings are ticket-specific for complex events.
      await c.query(`UPDATE sales_commercial_allocation SET ticket_type_id='thursday';
        INSERT INTO sales_commercial_allocation VALUES('${uuid(4)}','${tenant}','${event}','complex','tuesday');
        INSERT INTO sales_commercial_allocation_invitation(id,tenant_id,allocation_id,delegate_email,expires_at)
          VALUES('${uuid(5)}','${tenant}','${uuid(4)}','invite@example.invalid',now()+interval '1 day')`);
      const invited = () => c.query(`SELECT add_sales_allocation_attendee('${tenant}','${allocation}',NULL,
        '{"email":"invite@example.invalid","first_name":"Other","last_name":"Person"}',false,'admin',NULL) AS result`);
      assert.equal((await invited()).rows[0].result.status, 'ready');
      await c.query(`UPDATE sales_commercial_allocation SET ticket_type_id='tuesday' WHERE id='${allocation}'`);
      assert.equal((await invited()).rows[0].result.status, 'invited');
      // Simple-event prechecks remain event-wide, even when its ticket differs.
      await c.query(`INSERT INTO booking SELECT * FROM complex_event_booking WHERE id='${uuid(10)}';
        UPDATE sales_commercial_allocation SET event_reference_kind='simple',ticket_type_id='another'`);
      await assert.rejects(save(), { code: 'PT409' });
      assert.equal((await add()).rows[0].result.status, 'already_registered');
    } finally { await c.end(); }
    async function race(left, right, email, base) {
      const a = await client(), b = await client();
      try {
        await a.query('BEGIN'); await b.query('BEGIN');
        await a.query(insert(base, left, email));
        const waiting = b.query(insert(base + 1, right, email)).then(() => 'inserted', e => e.code);
        await a.query('SELECT pg_sleep(0.05)'); await a.query('COMMIT');
        const result = await waiting; await b.query(result === 'inserted' ? 'COMMIT' : 'ROLLBACK'); return result;
      } finally { await a.end(); await b.end(); }
    }
    assert.equal(await race('tuesday', 'tuesday', 'race-same@example.invalid', 30), '23505');
    assert.equal(await race('tuesday', 'wednesday', 'race-different@example.invalid', 32), 'inserted');
    assert.equal(await race(null, 'tuesday', 'race-legacy@example.invalid', 34), '23505');
    assert.equal(await race('tuesday', null, 'race-legacy-reverse@example.invalid', 36), '23505');
    // No implicit second installation or historical replay.
    const replay = await client();
    try { await assert.rejects(replay.query(migration), /Unexpected complex booking identity/); await replay.query('ROLLBACK'); }
    finally { await replay.end(); }
  } finally {
    if (started) run('pg_ctl', ['-D', h.data, '-m', 'immediate', '-w', 'stop']);
    await h.cleanup();
  }
});

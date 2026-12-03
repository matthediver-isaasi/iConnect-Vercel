import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const migration = name => readFileSync(new URL(`../../supabase/migrations/${name}`, import.meta.url), 'utf8');

test('guest waiting list storage: idempotency, duplicates, token withdrawal and unchanged member/import paths', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'guest-waiting-pg-'));
  const data = path.join(root, 'data'), socket = path.join(root, 'socket'); mkdirSync(socket);
  const run = (cmd, args, input, ok = true) => {
    const r = spawnSync(cmd, args, { input, encoding: 'utf8' });
    if (ok) assert.equal(r.status, 0, r.stderr); else assert.notEqual(r.status, 0, 'Expected rejection');
    return r.stdout.trim();
  };
  const sql = (q, ok = true) => run('psql', ['-h', socket, '-U', 'postgres', '-d', 'postgres', '-qAt', '-v', 'ON_ERROR_STOP=1'], q, ok);
  const tenant = '10000000-0000-4000-8000-000000000001', other = '10000000-0000-4000-8000-000000000002';
  const member = '20000000-0000-4000-8000-000000000001';
  const event = '30000000-0000-4000-8000-000000000001', group = '30000000-0000-4000-8000-000000000003';
  const hash = c => c.repeat(64);
  let started = false;
  try {
    run('initdb', ['-D', data, '-A', 'trust', '-U', 'postgres', '--no-instructions']);
    run('pg_ctl', ['-D', data, '-l', path.join(root, 'log'), '-o', `-F -k ${socket} -c listen_addresses=`, '-w', 'start']); started = true;
    sql(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
      CREATE TABLE member(id uuid PRIMARY KEY,tenant_id uuid,email text);
      CREATE TABLE event(id uuid PRIMARY KEY,tenant_id uuid,title text,status text,event_state text,registration_closes_at timestamptz,
        pricing_config jsonb,member_group_id uuid,group_event_public boolean,start_date text);
      CREATE TABLE complex_event(LIKE event INCLUDING ALL);
      CREATE TABLE booking(id uuid DEFAULT gen_random_uuid(),event_id uuid,status text,tenant_id uuid,attendee_email text,
        attendee_first_name text,attendee_last_name text);
      CREATE TABLE complex_event_booking(LIKE booking INCLUDING ALL);
      INSERT INTO member VALUES('${member}','${tenant}','member@example.invalid');
      INSERT INTO event(id,tenant_id,title,status,event_state,pricing_config,start_date) VALUES
        ('${event}','${tenant}','Interest','published','active','{"ticket_classes":[{"id":"open","name":"Open","price":0}]}','2027-03-01'),
        ('${group}','${tenant}','Group only','published','active',null,null);
      UPDATE event SET member_group_id=gen_random_uuid(),group_event_public=false WHERE id='${group}';
      INSERT INTO booking(id,event_id,status,tenant_id,attendee_email,attendee_first_name,attendee_last_name)
        VALUES('50000000-0000-4000-8000-000000000001','${event}','confirmed','${tenant}','imported@example.invalid','Imp','Orted');`);
    sql(migration('20261205_event_waiting_lists.sql'));
    sql(`UPDATE event SET waiting_list_enabled=true; UPDATE booking SET status='cancelled';`);
    sql(migration('202612090002_guest_waiting_list_import.sql'));
    sql(migration('202712120001_guest_waiting_list_signup.sql'));
    const entry = (email = 'Guest@Example.invalid', ticket = 'open') => JSON.stringify({ first_name: 'Gia', last_name: 'Guest', email,
      ticket_class_id: ticket, ticket_name: 'Open', advertised_price: 0, currency: 'gbp', session_ids: [], attendee_details: {} });
    const create = ({ t = tenant, ev = event, key = '40000000-0000-4000-8000-000000000001', req = 'req', payload = entry(), token = hash('a'), expires = "now()+interval '1 year'" } = {}) =>
      `SELECT registration_id||':'||confirmation FROM create_guest_event_waiting_registration('${t}','${ev}','simple','${key}','${req}','${payload}','${token}',${expires});`;
    sql(`SET ROLE anon; ${create()}`, false);
    sql(`SET ROLE authenticated; ${create()}`, false);
    const [rid, send] = sql(create()).split(':');
    assert.equal(send, 'send');
    assert.equal(sql(`SELECT registration_source||(booker_member_id IS NULL)::text||guest_email FROM event_waiting_registration WHERE id='${rid}';`), 'guest_selftrueguest@example.invalid');
    // Overlapping retry while request A is still delivering link A: no rotation.
    assert.equal(sql(create({ token: hash('b') })), `${rid}:pending`);
    assert.equal(sql(`SELECT removal_token_hash FROM event_waiting_registration WHERE id='${rid}';`), hash('a'), 'in-flight link kept');
    // A's delivery fails: it releases only its own lease, then a retry may issue link B.
    assert.equal(sql(`SELECT release_guest_waiting_confirmation('${tenant}','${rid}','${hash('b')}');`), 'f', 'other token cannot release');
    assert.equal(sql(`SELECT release_guest_waiting_confirmation('${tenant}','${rid}','${hash('a')}');`), 't');
    assert.equal(sql(create({ token: hash('b') })), `${rid}:send`);
    assert.equal(sql(`SELECT removal_token_hash FROM event_waiting_registration WHERE id='${rid}';`), hash('b'));
    // Overlap again during B's delivery; B is delivered and recorded; A is dead.
    assert.equal(sql(create({ token: hash('c') })), `${rid}:pending`);
    assert.equal(sql(`SELECT mark_guest_waiting_confirmation_sent('${tenant}','${rid}','${hash('a')}');`), 'f', 'stale link not marked');
    assert.equal(sql(`SELECT mark_guest_waiting_confirmation_sent('${tenant}','${rid}','${hash('b')}');`), 't');
    assert.equal(sql(create({ token: hash('c') })), `${rid}:already_sent`);
    assert.equal(sql(`SELECT removal_token_hash FROM event_waiting_registration WHERE id='${rid}';`), hash('b'), 'delivered link never rotated');
    // An abandoned lease (crashed request) expires, allowing a fresh link.
    const [rid2] = sql(create({ key: '40000000-0000-4000-8000-00000000000a', token: hash('7'), payload: entry('lease@example.invalid') })).split(':');
    assert.equal(sql(create({ key: '40000000-0000-4000-8000-00000000000a', token: hash('8'), payload: entry('lease@example.invalid') })), `${rid2}:pending`);
    sql(`UPDATE event_waiting_registration SET confirmation_lease_until=now()-interval '1 second' WHERE id='${rid2}';`);
    assert.equal(sql(create({ key: '40000000-0000-4000-8000-00000000000a', token: hash('8'), payload: entry('lease@example.invalid') })), `${rid2}:send`);
    sql(create({ req: 'changed' }), false);
    assert.equal(sql('SELECT count(*) FROM event_waiting_entry;'), '2', 'retries never add entries');
    // Same email, same ticket: rejected regardless of source or key.
    const dup = sql(create({ key: '40000000-0000-4000-8000-000000000002', token: hash('d'), payload: entry('guest@example.invalid') }), false);
    sql(`SELECT create_event_waiting_registration('${tenant}','${member}','${event}','simple','40000000-0000-4000-8000-000000000003','m',
      '[{"member_id":null,"first_name":"Gia","last_name":"Guest","email":"guest@example.invalid","ticket_class_id":"open","ticket_name":"Open","advertised_price":0,"currency":"gbp"}]');`, false);
    void dup;
    // Different ticket for the same email is a separate interest.
    sql(create({ key: '40000000-0000-4000-8000-000000000004', token: hash('e'), payload: entry('guest@example.invalid', 'other') }));
    // Non-public group events, closed lists, wrong tenant and expired tokens are rejected.
    sql(create({ ev: group, key: '40000000-0000-4000-8000-000000000005', token: hash('f') }), false);
    sql(create({ t: other, key: '40000000-0000-4000-8000-000000000006', token: hash('f') }), false);
    sql(create({ key: '40000000-0000-4000-8000-000000000007', token: hash('f'), payload: entry('x@example.invalid'), expires: "now()-interval '1 second'" }), false);
    // Guest rows cannot gain member identity.
    sql(`UPDATE event_waiting_entry SET member_id='${member}' WHERE registration_id='${rid}';`, false);
    sql(`UPDATE event_waiting_registration SET booker_member_id='${member}' WHERE id='${rid}';`, false);
    // Member withdrawal RPC cannot touch guest entries.
    const guestEntry = sql(`SELECT id FROM event_waiting_entry WHERE registration_id='${rid}';`);
    sql(`SELECT withdraw_event_waiting_entry('${tenant}','${member}','${guestEntry}','attendee');`, false);
    // Token reads and withdrawal: wrong tenant/unknown are invalid; reuse reports withdrawn.
    assert.equal(sql(`SELECT read_guest_event_waiting_entry('${other}','${hash('b')}')->>'state';`), 'invalid');
    assert.equal(sql(`SELECT withdraw_guest_event_waiting_entry('${other}','${hash('b')}');`), 'invalid');
    assert.equal(sql(`SELECT withdraw_guest_event_waiting_entry('${tenant}','${hash('a')}');`), 'invalid', 'rotated link is dead');
    assert.equal(sql(`SELECT read_guest_event_waiting_entry('${tenant}','${hash('b')}')#>>'{entry,event_title}';`), 'Interest');
    assert.equal(sql(`SELECT read_guest_event_waiting_entry('${tenant}','${hash('b')}')->>'state';`), 'active');
    sql(`SET ROLE anon; SELECT withdraw_guest_event_waiting_entry('${tenant}','${hash('b')}');`, false);
    assert.equal(sql(`SELECT withdraw_guest_event_waiting_entry('${tenant}','${hash('b')}');`), 'removed');
    assert.equal(sql(`SELECT status FROM event_waiting_entry WHERE id='${guestEntry}';`), 'withdrawn');
    assert.equal(sql(`SELECT withdraw_guest_event_waiting_entry('${tenant}','${hash('b')}');`), 'withdrawn');
    assert.equal(sql(`SELECT read_guest_event_waiting_entry('${tenant}','${hash('b')}')->>'state';`), 'withdrawn');
    // After withdrawal the email may join again.
    sql(create({ key: '40000000-0000-4000-8000-000000000008', token: hash('9'), payload: entry('guest@example.invalid') }));
    // Expired links cannot withdraw.
    sql(`UPDATE event_waiting_registration SET removal_token_expires_at=now()-interval '1 second' WHERE removal_token_hash='${hash('e')}';`);
    assert.equal(sql(`SELECT withdraw_guest_event_waiting_entry('${tenant}','${hash('e')}');`), 'expired');
    assert.equal(sql(`SELECT read_guest_event_waiting_entry('${tenant}','${hash('e')}')->>'state';`), 'expired');
    assert.equal(sql(`SELECT count(*) FROM event_waiting_entry e JOIN event_waiting_registration r ON r.id=e.registration_id WHERE r.removal_token_hash='${hash('e')}' AND e.status='active';`), '1');
    // Member joins and admin imports still work after the migration.
    const memberReg = sql(`SELECT create_event_waiting_registration('${tenant}','${member}','${event}','simple','40000000-0000-4000-8000-000000000009','m',
      '[{"member_id":"${member}","first_name":"Mem","last_name":"Ber","email":"member@example.invalid","ticket_class_id":"open","ticket_name":"Open","advertised_price":0,"currency":"gbp"}]');`);
    const memberEntry = sql(`SELECT id FROM event_waiting_entry WHERE registration_id='${memberReg}';`);
    assert.equal(sql(`SELECT withdraw_event_waiting_entry('${tenant}','${member}','${memberEntry}','attendee');`), '1');
    sql(`UPDATE booking SET status='confirmed';`);
    sql(`SELECT import_guest_event_waiting_registration('${tenant}','50000000-0000-4000-8000-000000000001','${hash('1')}','Owner approved import','60000000-0000-4000-8000-000000000001');`);
    assert.equal(sql(`SELECT count(*) FROM event_waiting_registration WHERE registration_source='guest_import' AND removal_token_hash IS NULL;`), '1');
    // Import rows cannot carry guest tokens; member rows cannot carry guest email.
    sql(`UPDATE event_waiting_registration SET removal_token_hash='${hash('2')}' WHERE registration_source='guest_import';`, false);
    sql(`UPDATE event_waiting_registration SET guest_email='x@example.invalid' WHERE registration_source='member';`, false);
  } finally {
    if (started) run('pg_ctl', ['-D', data, '-m', 'immediate', '-w', 'stop']);
    rmSync(root, { recursive: true, force: true });
  }
});

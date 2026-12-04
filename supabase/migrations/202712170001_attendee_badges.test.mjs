import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import pg from 'pg';
import { createLocalPostgresHarness } from '../../scripts/test-support/local-postgres-harness.mjs';

const sql = name => readFileSync(new URL(name, import.meta.url), 'utf8');
const T = '10000000-0000-4000-8000-000000000001', T2 = '10000000-0000-4000-8000-000000000002';
const E = '20000000-0000-4000-8000-000000000001', EC = '20000000-0000-4000-8000-000000000002';
const B = '30000000-0000-4000-8000-000000000001', BC = '30000000-0000-4000-8000-000000000002';
const M = '40000000-0000-4000-8000-000000000001', BUYER = '40000000-0000-4000-8000-000000000002';
const O = '50000000-0000-4000-8000-000000000001';

test('attendee badges: atomic CRM sync, override clears, idempotency, concurrency, manual print identity and immutable history', async () => {
  const h = await createLocalPostgresHarness('attendee-badges-');
  const run = (cmd, args) => { const r = spawnSync(cmd, args, { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr || r.stdout); };
  const conn = () => new pg.Client({ host: h.socket, port: h.port, user: 'postgres', database: 'postgres' });
  const db = conn(), other = conn();
  let started = false;
  try {
    run('initdb', ['-D', h.data, '-A', 'trust', '-U', 'postgres', '--no-locale']);
    run('pg_ctl', ['-D', h.data, '-l', path.join(h.root, 'log'), '-o', `-F -k ${h.socket} -c listen_addresses= -p ${h.port}`, '-w', 'start']);
    started = true;
    await db.connect(); await other.connect();
    await db.query(`
      CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
      CREATE SCHEMA auth;
      CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql AS $$ SELECT current_setting('request.jwt.claim.role',true) $$;
      GRANT USAGE ON SCHEMA auth,public TO anon,authenticated,service_role;
      CREATE PUBLICATION supabase_realtime;
      CREATE TABLE tenant(id uuid PRIMARY KEY);
      CREATE TABLE event(id uuid PRIMARY KEY,tenant_id uuid,title text);
      CREATE TABLE complex_event(LIKE event INCLUDING ALL);
      CREATE TABLE role(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),name text,excluded_features text[]);
      CREATE TABLE role_access_item(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), item_type text,item_key text UNIQUE,label text,parent_id uuid,display_order int,is_active boolean DEFAULT true);
      INSERT INTO role_access_item(item_type,item_key,label) VALUES('module','events','Events');
      CREATE TABLE organization(id uuid PRIMARY KEY,tenant_id uuid,name text);
      CREATE TABLE member(id uuid PRIMARY KEY,tenant_id uuid,email text,first_name text,last_name text,job_title text,organization_id uuid);
      CREATE TABLE booking(id uuid PRIMARY KEY,tenant_id uuid,event_id uuid,member_id uuid,status text,
        attendee_email text,attendee_first_name text,attendee_last_name text,attendee_job_title text,
        guest_organisation_name text,attendee_organization text,organization_id uuid,
        checked_in_at timestamptz,check_in_token text,ticket_class_id uuid,payment_status text,badge boolean DEFAULT true);
      CREATE TABLE complex_event_booking(LIKE booking INCLUDING ALL);
      INSERT INTO tenant VALUES('${T}'),('${T2}');
      INSERT INTO event VALUES('${E}','${T}','Conference');
      INSERT INTO complex_event VALUES('${EC}','${T}','Complex');
      INSERT INTO organization VALUES('${O}','${T}','Original org');
      INSERT INTO member VALUES('${M}','${T}','real_100%@test.invalid','Real','Attendee','Old title','${O}'),
        ('${BUYER}','${T}','buyer@test.invalid','Purchaser','Person','Buyer title',null);
      INSERT INTO booking(id,tenant_id,event_id,member_id,status,attendee_email,attendee_first_name,attendee_last_name,
        attendee_job_title,organization_id,checked_in_at,check_in_token,ticket_class_id,payment_status)
        VALUES('${B}','${T}','${E}','${BUYER}','confirmed','REAL_100%@test.invalid','Real','Attendee',null,
        '${O}','2026-12-04T12:00Z','unchanged-token',gen_random_uuid(),'paid');
      INSERT INTO complex_event_booking SELECT '${BC}',tenant_id,'${EC}',member_id,status,
        'guest@test.invalid','Complex','Guest',null,null,null,null,checked_in_at,'session-token',ticket_class_id,payment_status,true FROM booking;
    `);
    await db.query(sql('./202712010001_badge_templates.sql'));
    await db.query(sql('./202712020001_print_stations.sql'));
    await db.query(sql('./202712170001_attendee_badges.sql'));
    const svc = async (c, q, args) => {
      await c.query("BEGIN; SET LOCAL ROLE service_role; SELECT set_config('request.jwt.claim.role','service_role',true)");
      try { const r = await c.query(q, args); await c.query('COMMIT'); return r.rows[0]?.v; }
      catch (e) { await c.query('ROLLBACK'); throw e; }
    };
    const snap = (kind, id, tenant = T) => svc(db, 'SELECT event_badge_snapshot($1,$2,$3) v', [tenant, kind, id]);
    const save = ({ kind = 'booking', id = B, event = E, type = 'simple', version, fields, request = randomUUID(),
      fp = 'same-request', crm = true, create = false, client = db, tenant = T } = {}) =>
      svc(client, 'SELECT event_badge_save($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) v',
        [tenant, type, event, kind, id, version, fields, request, fp, 'member:staff', crm, create]);
    for (const role of ['anon','authenticated']) {
      assert.equal((await db.query(`SELECT has_function_privilege('${role}','event_badge_snapshot(uuid,text,uuid)','EXECUTE') v`)).rows[0].v, false);
      assert.equal((await db.query(`SELECT has_table_privilege('${role}','event_badge_record','SELECT') v`)).rows[0].v, false);
    }
    assert.equal((await db.query("SELECT has_table_privilege('service_role','event_badge_record','UPDATE') v")).rows[0].v, false);
    await assert.rejects(db.query('SELECT event_badge_ready()'), { code: '42501' });
    const frozen = (await db.query('SELECT checked_in_at,check_in_token,ticket_class_id,payment_status,member_id,organization_id FROM booking WHERE id=$1', [B])).rows[0];
    let before = await snap('booking', B);
    assert.equal(before.crm.memberId, M, 'actual attendee, not purchaser');
    assert.equal(before.fields.organisation, 'Original org');
    await assert.rejects(save({ version: before.version, fields: { first_name: 'Wrong' }, crm: false }), { code: '42501' });
    assert.equal((await snap('booking', B)).version, before.version, 'denial changes nothing');
    const req = randomUUID();
    const saved = await save({ version: before.version, fields: { first_name: 'Correct', job_title: '', organisation: '' }, request: req });
    assert.equal(saved.badge.fields.organisation, '');
    assert.equal(saved.badge.fields.job_title, '');
    const member = (await db.query('SELECT * FROM member WHERE id=$1', [M])).rows[0];
    assert.equal(member.first_name, 'Correct'); assert.equal(member.job_title, '');
    assert.equal(member.organization_id, O);
    assert.equal((await db.query('SELECT name FROM organization WHERE id=$1', [O])).rows[0].name, 'Original org');
    assert.equal((await db.query('SELECT first_name FROM member WHERE id=$1', [BUYER])).rows[0].first_name, 'Purchaser');
    assert.deepEqual((await db.query('SELECT checked_in_at,check_in_token,ticket_class_id,payment_status,member_id,organization_id FROM booking WHERE id=$1', [B])).rows[0], frozen);
    assert.deepEqual(await save({ version: before.version, fields: { first_name: 'Correct', job_title: '', organisation: '' }, request: req }), saved);
    await assert.rejects(save({ version: before.version, fields: {}, request: req, fp: 'different' }), { code: 'PT409' });
    await assert.rejects(save({ version: before.version, fields: { first_name: 'Stale' } }), { code: 'PT409' });
    await assert.rejects(save({ version: saved.badge.version, fields: { email: 'not-permitted' } }), { code: '22023' });
    await assert.rejects(snap('booking', B, T2), { code: 'P0002' });
    await assert.rejects(save({ event: EC, version: saved.badge.version, fields: { organisation: 'Wrong scope' } }), { code: 'P0002' });

    // CRM-only edits invalidate a previously displayed form.
    before = await snap('booking', B);
    await db.query("UPDATE member SET last_name='Changed in CRM' WHERE id=$1", [M]);
    await assert.rejects(save({ version: before.version, fields: { last_name: 'Stale' } }), { code: 'PT409' });
    // Only one concurrent edit wins; no lost updates.
    before = await snap('booking', B);
    const race = await Promise.allSettled([save({ version: before.version, fields: { first_name: 'A' } }),
      save({ version: before.version, fields: { first_name: 'B' }, client: other })]);
    assert.equal(race.filter(r => r.status === 'fulfilled').length, 1);
    assert.equal(race.find(r => r.status === 'rejected').reason.code, 'PT409');
    // Ambiguous email is not a guest and cannot mutate the event names.
    await db.query("INSERT INTO member(id,tenant_id,email) VALUES(gen_random_uuid(),$1,'real_100%@test.invalid')", [T]);
    before = await snap('booking', B); assert.equal(before.crm.state, 'ambiguous');
    await assert.rejects(save({ version: before.version, fields: { first_name: 'Guess' } }), { code: '42501' });
    await save({ version: before.version, fields: { organisation: 'Badge only' }, crm: false });
    // Complex guest writes preserve all session/admission identity.
    before = await snap('complex_event_booking', BC);
    const complex = await save({ kind: 'complex_event_booking', id: BC, event: EC, type: 'complex',
      version: before.version, fields: { first_name: 'Guest corrected' }, crm: false });
    assert.equal(complex.badge.crm.state, 'guest'); assert.equal(complex.badge.fields.first_name, 'Guest corrected');

    const counts = (await db.query('SELECT (SELECT count(*) FROM booking) b,(SELECT count(*) FROM complex_event_booking) c,(SELECT count(*) FROM member) m')).rows[0];
    const request = randomUUID();
    const manualArgs = { kind: 'manual_badge', id: null, fields: { first_name: 'Walk-in', last_name: 'Guest', organisation: 'Visitor' }, create: true, request };
    const manual = await save(manualArgs);
    assert.deepEqual(await save(manualArgs), manual);
    assert.equal(manual.badge.label, 'Manual badge');
    const amended = await save({ kind: 'manual_badge', id: manual.badge.id, version: manual.badge.version, fields: { organisation: '' } });
    assert.equal(amended.badge.fields.organisation, '');
    assert.deepEqual((await db.query('SELECT (SELECT count(*) FROM booking) b,(SELECT count(*) FROM complex_event_booking) c,(SELECT count(*) FROM member) m')).rows[0], counts);
    const history = (await db.query("SELECT actor,details FROM print_audit_log WHERE action='badge.updated' AND details->>'subject_id'=$1", [manual.badge.id])).rows[0];
    assert.equal(history.actor, 'member:staff');
    assert.equal(history.details.before.organisation, 'Visitor'); assert.equal(history.details.after.organisation, '');
    await assert.rejects(db.query("UPDATE print_audit_log SET actor='tampered'"), /append-only/);
    await assert.rejects(db.query("UPDATE event_badge_request SET fingerprint='tampered'"), /append-only/);

    const station = randomUUID();
    await db.query("INSERT INTO print_station(id,tenant_id,event_type,event_id,name,qr_code) VALUES($1,$2,'simple',$3,'Desk','test-desk')", [station,T,E]);
    await db.query("INSERT INTO event_badge_print_settings(tenant_id,event_type,event_id,enabled,allow_reprints) VALUES($1,'simple',$2,true,true)", [T,E]);
    const payload = { render_version: 1, values: { full_name: 'Walk-in Guest', qr_code: '' } };
    const printRequest = randomUUID();
    const enqueue = (v, requestId = printRequest, original = null, mode = null, fp = 'print') =>
      svc(db, 'SELECT event_badge_enqueue($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) v',
        [T,'manual_badge',manual.badge.id,v,requestId,fp,station,payload,null,null,'Walk-in Guest','member:staff',original,mode]);
    const queued = await enqueue(amended.badge.version);
    assert.equal(queued.created, true);
    // A retained print result is recovered even with an old/stale version.
    assert.deepEqual(await enqueue('old-version'), queued);
    await assert.rejects(enqueue(amended.badge.version, randomUUID(), queued.job.id, 'current'), /still being printed/);
    await db.query("UPDATE print_job SET status='PRINTED' WHERE id=$1", [queued.job.id]);
    const reprint = await enqueue(amended.badge.version, randomUUID(), queued.job.id, 'original');
    assert.equal(reprint.job.is_reprint, true);
    assert.equal(reprint.job.original_job_id, queued.job.id);
    assert.equal((await db.query('SELECT attendee_kind FROM print_job WHERE id=$1', [reprint.job.id])).rows[0].attendee_kind, 'manual_badge');
    await assert.rejects(db.query("UPDATE print_job SET render_payload='{}' WHERE id=$1", [queued.job.id]), /immutable/);
    await assert.rejects(enqueue('stale', randomUUID()), /BADGE_PREVIEW_STALE/);
  } finally {
    await other.end().catch(() => {}); await db.end().catch(() => {});
    if (started) run('pg_ctl', ['-D', h.data, '-m', 'immediate', '-w', 'stop']);
    await h.cleanup();
  }
});

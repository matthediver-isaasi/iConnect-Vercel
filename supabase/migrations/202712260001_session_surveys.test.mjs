import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import pg from 'pg';
import { createLocalPostgresHarness } from '../../scripts/test-support/local-postgres-harness.mjs';

const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
test('PostgreSQL: session assignment atomicity, timing, attendance, scope and legacy writer fence', async () => {
  const h = await createLocalPostgresHarness('session-survey-');
  let started = false, db;
  const run = (cmd, args) => {
    const result = spawnSync(cmd, args, { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
  };
  try {
    run('initdb', ['-D', h.data, '-A', 'trust', '-U', 'postgres']);
    run('pg_ctl', ['-D', h.data, '-l', path.join(h.root, 'postgres.log'),
      '-o', `-F -k ${h.socket} -c listen_addresses= -p ${h.port}`, '-w', 'start']); started = true;
    db = new pg.Client({ host: h.socket, port: h.port, user: 'postgres', database: 'postgres' });
    await db.connect();
    await db.query(`
      CREATE SCHEMA extensions; CREATE EXTENSION pgcrypto WITH SCHEMA extensions;
      CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
      ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon,authenticated,service_role;
      CREATE TABLE form(id uuid PRIMARY KEY,tenant_id uuid,form_type text);
      CREATE TABLE member(id uuid PRIMARY KEY,tenant_id uuid,email text);
      CREATE TABLE complex_event(id uuid PRIMARY KEY,tenant_id uuid,timezone text);
      CREATE TABLE complex_event_session(id uuid PRIMARY KEY,tenant_id uuid,complex_event_id uuid,
        title text,start_time timestamptz,end_time timestamptz,complex_event_track_id uuid);
      CREATE TABLE complex_event_ticket_class(id uuid PRIMARY KEY,tenant_id uuid,complex_event_id uuid,
        all_tracks boolean,linked_track_ids jsonb,all_days boolean,valid_days jsonb);
      CREATE TABLE complex_event_booking(id uuid PRIMARY KEY,tenant_id uuid,event_id uuid,status text,ticket_class_id text,attendee_email text);
      CREATE TABLE complex_event_session_track(complex_event_session_id uuid,complex_event_track_id uuid);
      CREATE TABLE complex_event_session_checkin(id uuid PRIMARY KEY,tenant_id uuid,complex_event_id uuid,
        session_id uuid,booking_id uuid,checked_in_at timestamptz);
      CREATE TABLE event_survey_assignment(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),tenant_id uuid,form_id uuid,
        survey_version_id uuid,survey_version_number integer,event_type text,event_id uuid,complex_event_id uuid,
        event_title text,event_start_date timestamptz,opens_at timestamptz,closes_at timestamptz,
        status text,access_mode text,token text UNIQUE,created_by text);
      CREATE TABLE form_submission(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),tenant_id uuid,form_id uuid,
        survey_assignment_id uuid,complex_event_id uuid,submission_data jsonb,survey_respondent_key text);
      CREATE UNIQUE INDEX response_once ON form_submission(form_id,survey_respondent_key) WHERE survey_respondent_key IS NOT NULL;
      -- Acceptance engines are tested separately. These transaction-local
      -- adapters exercise the new wrappers and their actual INSERT trigger.
      CREATE FUNCTION create_survey_submission(p_submission jsonb,p_answers jsonb DEFAULT '[]')
      RETURNS SETOF form_submission LANGUAGE plpgsql AS $f$
      DECLARE r form_submission;
      BEGIN
        r:=jsonb_populate_record(NULL::form_submission,p_submission); r.id:=gen_random_uuid();
        INSERT INTO form_submission SELECT r.* RETURNING * INTO r;
        RETURN NEXT r;
      END $f$;
      CREATE FUNCTION accept_anonymous_survey_completion(p_submission jsonb,p_answers jsonb,
        p_member_id uuid,p_token_hash text,p_retry_hash text) RETURNS jsonb LANGUAGE plpgsql AS $f$
      DECLARE r form_submission;
      BEGIN
        SELECT * INTO r FROM create_survey_submission(p_submission,p_answers);
        RETURN jsonb_build_object('accepted',true);
      END $f$;
    `);
    await db.query(readFileSync(new URL('./202712260001_session_surveys.sql', import.meta.url), 'utf8'));
    const t = id(1), event = id(2), form = id(3), s1 = id(4), s2 = id(5), booking = id(6), ticket = id(7), track = id(8), member = id(9);
    await db.query(`INSERT INTO form VALUES($1,$2,'survey')`, [form,t]);
    await db.query(`INSERT INTO complex_event VALUES($1,$2,'Europe/London')`, [event,t]);
    await db.query(`INSERT INTO member VALUES($1,$2,'delegate@example.invalid')`, [member,t]);
    for (const [session, hours] of [[s1, -1], [s2, 1]]) await db.query(`
      INSERT INTO complex_event_session VALUES($1,$2,$3,'Session',now()-interval '2 hours',
        now()+$4*interval '1 hour',$5)`, [session,t,event,hours,track]);
    await db.query(`INSERT INTO complex_event_ticket_class VALUES($1,$2,$3,true,'[]',true,'[]')`, [ticket,t,event]);
    await db.query(`INSERT INTO complex_event_booking VALUES($1,$2,$3,'confirmed',$4,'delegate@example.invalid')`, [booking,t,event,ticket]);
    const template = { tenant_id:t,form_id:form,complex_event_id:event,access_mode:'authenticated',event_title:'Conference' };
    const assign = async (sessions, attendance=false) => (await db.query(
      'SELECT * FROM session_survey_assign($1,$2,$3)', [template,sessions,attendance])).rows;
    const assignments = await assign([s1,s2,s1],true);
    assert.equal(assignments.length,2);
    assert.notEqual(assignments[0].token, assignments[1].token);
    const a1 = assignments.find(a=>a.session_id===s1), a2 = assignments.find(a=>a.session_id===s2);
    assert.equal(a1.session_title,'Session');
    await assert.rejects(assign([id(40),s1]), /scope mismatch|duplicate/);
    assert.equal((await db.query('SELECT count(*) FROM event_survey_assignment')).rows[0].count,'2');
    await assert.rejects(db.query('UPDATE event_survey_assignment SET session_id=$1 WHERE id=$2',[s2,a1.id]), /immutable/);
    const payload = a => ({tenant_id:t,form_id:form,survey_assignment_id:a.id,complex_event_id:event,
      submission_data:{score:4},survey_respondent_key:`context:${a.id}:respondent`});
    const submit = a => db.query('SELECT * FROM create_session_survey_submission($1,$2,$3)',[payload(a),[],booking]);
    await assert.rejects(db.query('SELECT * FROM create_survey_submission($1,$2)',[payload(a1),[]]), /verified acceptance/);
    await assert.rejects(submit(a1), /Session check-in required/);
    await assert.rejects(submit(a2), /not open/);
    await db.query('UPDATE event_survey_assignment SET require_session_attendance=false');
    await submit(a1); // Arrival/session scan not required when switched off.
    await assert.rejects(submit(a1), /duplicate key/);
    await db.query(`UPDATE complex_event_session SET end_time=now()-interval '1 minute' WHERE id=$1`,[s2]);
    await db.query('UPDATE event_survey_assignment SET require_session_attendance=true WHERE id=$1',[a2.id]);
    // A scan for Session 1 is not attendance at Session 2.
    await db.query(`INSERT INTO complex_event_session_checkin VALUES($1,$2,$3,$4,$5,now())`,[id(20),t,event,s1,booking]);
    await assert.rejects(submit(a2), /Session check-in required/);
    await db.query(`INSERT INTO complex_event_session_checkin VALUES($1,$2,$3,$4,$5,now())`,[id(21),t,event,s2,booking]);
    await submit(a2);
    assert.equal((await db.query('SELECT count(*) FROM form_submission')).rows[0].count,'2');
    await assert.rejects(db.query('UPDATE form_submission SET survey_assignment_id=NULL'), /immutable/);
    await db.query(`UPDATE complex_event_booking SET status='cancelled'`);
    await assert.rejects(submit(a2), /Confirmed ticket/);
    await db.query(`UPDATE complex_event_booking SET status='confirmed'`);
    await db.query(`UPDATE complex_event_ticket_class SET all_tracks=false,linked_track_ids='[]'`);
    await assert.rejects(submit(a2), /track/);
    await db.query(`UPDATE complex_event_ticket_class SET all_tracks=true,all_days=false,valid_days='[]'`);
    await assert.rejects(submit(a2), /day/);
    await db.query(`UPDATE complex_event_ticket_class SET all_days=true`);
    const anonymous = payload(a1); delete anonymous.survey_respondent_key;
    const anonymousSubmit = memberId => db.query(
      `SELECT accept_session_anonymous_survey_completion($1,$2,$3,NULL,$4,$5) result`,
      [anonymous,[],memberId,'a'.repeat(64),booking]);
    await assert.rejects(anonymousSubmit(id(100)), /Verified attendee/);
    const accepted = (await anonymousSubmit(member)).rows[0].result;
    assert.deepEqual(accepted,{accepted:true});
    assert.doesNotMatch(JSON.stringify(accepted), /response_id|submission_id|email|member/);
    for (const role of ['anon','authenticated']) {
      assert.equal((await db.query(`SELECT has_function_privilege($1,'session_survey_ready()','EXECUTE') ok`,[role])).rows[0].ok,false);
      assert.equal((await db.query(`SELECT has_function_privilege($1,'session_survey_assign(jsonb,uuid[],boolean)','EXECUTE') ok`,[role])).rows[0].ok,false);
    }
    assert.equal((await db.query(`SELECT has_function_privilege('service_role','session_survey_authorize(jsonb,uuid)','EXECUTE') ok`)).rows[0].ok,false);
    // Existing event-wide submissions remain valid without new acceptance.
    await db.query(`SELECT * FROM create_survey_submission($1,$2)`,[{tenant_id:t,form_id:form},[]]);
    assert.equal((await db.query('SELECT count(*) FROM form_submission')).rows[0].count,'4');
  } finally {
    if (db) await db.end();
    if (started) spawnSync('pg_ctl',['-D',h.data,'-m','immediate','stop'],{encoding:'utf8'});
    await h.cleanup();
  }
});

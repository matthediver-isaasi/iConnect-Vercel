import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fixture, id } from './trainingSpeakerScope.test.mjs';

const timings = ['on_assignment','event_start','event_end'];
const config = (badge_timing, voucher_timing, def = {}) => ({
  enabled: true, badge_timing, voucher_timing,
  default: { badge_id: id(6), voucher_value: 25, voucher_expiry: '2035-01-01', ...def },
});

test('rollout preserves future legacy assignment badges without reopening rescheduled history',async t=>{
  const {c,refs}=await fixture(t,'uuid[]',true);
  await c.query(await readFile(new URL('./20260805_speaker_award_notifications.sql',import.meta.url),'utf8'));
  for(const [n,days] of [[300,1],[310,-1]]) {
    await c.query(`INSERT INTO event(id,tenant_id,title,status,event_state,timezone,start_date,end_date,speaker_ids,speaker_award_config,speaker_awards_granted_at)
      VALUES($1,$2,'Legacy','published','active','UTC',now()+($3||' days')::interval,now()+interval '2 days',$4,$5,now())`,
      [id(n),id(1),days,refs([id(5)]),config('on_assignment','event_start')]);
    await c.query(`INSERT INTO member_badge(id,tenant_id,badge_id,member_id,source,source_ref)
      VALUES($1,$2,$3,$4,'speaker_award',$5) ON CONFLICT DO NOTHING`,[id(301),id(1),id(6),id(4),`event:${id(n)}`]);
    await c.query(`INSERT INTO speaker_award_grant(id,tenant_id,event_type,event_id,speaker_id,member_id,organization_id,
      status,badge_id,member_badge_id,notified_at,member_notified_at)
      VALUES($1,$2,'event',$3,$4,$5,$6,'granted',$7,$8,now(),now())`,
      [id(n+2),id(1),id(n),id(5),id(4),id(3),id(6),id(301)]);
  }
  await c.query(`SELECT set_speaker_rollout_phase('draining',3,'fixture worker drain');
    SELECT set_speaker_rollout_phase('paused',4,'fixture worker drain verified');`);
  await c.query(await readFile(new URL('./202712130001_independent_speaker_award_timings.sql',import.meta.url),'utf8'));
  await c.query(`SELECT set_speaker_rollout_phase('open',5,'fixture migration installed')`);
  await c.query('SELECT process_speaker_award_scope($1,$2,$3)',[id(1),'event',id(300)]);
  let grant=(await c.query('SELECT * FROM speaker_award_grant WHERE id=$1',[id(302)])).rows[0];
  assert.equal(grant.badge_state,'issued'); assert.equal(grant.voucher_state,'waiting_start');
  assert.ok(grant.badge_notified_at,'earlier badge delivery is retained');
  assert.equal(grant.voucher_notified_at,null);
  await c.query('UPDATE event SET start_date=now()-interval \'1 hour\' WHERE id=$1',[id(300)]);
  await c.query('SELECT process_speaker_award_scope($1,$2,$3)',[id(1),'event',id(300)]);
  grant=(await c.query('SELECT * FROM speaker_award_grant WHERE id=$1',[id(302)])).rows[0];
  assert.ok(grant.voucher_id,'future legacy voucher is still granted at start');
  await c.query('UPDATE event SET start_date=now()+interval \'1 hour\',speaker_award_config=$1 WHERE id=$2',
    [config('on_assignment','on_assignment'),id(310)]);
  await c.query('SELECT process_speaker_award_scope($1,$2,$3)',[id(1),'event',id(310)]);
  grant=(await c.query('SELECT * FROM speaker_award_grant WHERE id=$1',[id(312)])).rows[0];
  assert.equal(grant.lifecycle_version,null);
  assert.equal(grant.voucher_id,null,'rescheduling cannot change historical rollout authority');
});

for (const arrayType of ['uuid[]','jsonb']) test(`independent timings, all combinations and scopes (${arrayType})`, async t => {
  const { c, connect, refs } = await fixture(t, arrayType, false, true);
  await c.query(`UPDATE training_speaker_scope_policy SET starts_at=now()-interval '10 days'`);
  const other = await connect();
  let sequence = 100;
  for (const scope of ['event','complex_event','training']) {
    for (const badge of timings) for (const voucher of timings) {
      const eventId = id(sequence++), lineId = id(sequence++), typ = scope === 'complex_event' ? scope : 'event';
      const cfg = config(badge,voucher);
      await c.query(`INSERT INTO ${typ}(id,tenant_id,title,status,event_state,timezone,start_date,end_date,speaker_ids,is_training,speaker_award_config)
        VALUES($1,$2,'Timing test','published','active','Europe/London',now()+interval '1 day',now()+interval '2 days',$3,$4,$5)`,
        [eventId,id(1),refs(scope==='event' ? [id(5)] : []),scope==='training',scope==='training' ? null : cfg]);
      if (scope==='training') {
        await c.query(`INSERT INTO event_agenda_item(id,tenant_id,event_id,start_date,end_date,speaker_ids,speaker_award_config)
          VALUES($1,$2,$3,current_date+1,current_date+2,$4,$5)`,[lineId,id(1),eventId,refs([id(5)]),cfg]);
        await c.query('SELECT reconcile_training_speaker_scope($1,$2)',[id(1),eventId]);
      } else if (scope==='complex_event') {
        await c.query(`INSERT INTO complex_event_session(id,tenant_id,complex_event_id,speaker_ids) VALUES($1,$2,$3,$4)`,
          [lineId,id(1),eventId,refs([id(5)])]);
      }
      const run = db => db.query('SELECT process_speaker_award_scope($1,$2,$3,$4)',[id(1),typ,eventId,scope==='training'?lineId:null]);
      const grant = async () => (await c.query('SELECT * FROM speaker_award_grant WHERE event_id=$1',[eventId])).rows[0];
      await Promise.all([run(c),run(other)]);
      let g=await grant();
      assert.equal(g.badge_state,badge==='on_assignment'?'issued':badge==='event_start'?'waiting_start':'waiting_end');
      assert.equal(g.voucher_state,voucher==='on_assignment'?'issued':voucher==='event_start'?'waiting_start':'waiting_end');
      const beforeVoucher = g.voucher_id;
      if(scope==='training') {
        await c.query('UPDATE event_agenda_item SET start_date=current_date-1 WHERE id=$1',[lineId]);
        await c.query('SELECT reconcile_training_speaker_scope($1,$2)',[id(1),eventId]);
      } else await c.query(`UPDATE ${typ} SET start_date=now()-interval '1 day' WHERE id=$1`,[eventId]);
      await run(c); g=await grant();
      assert.equal(g.badge_state,badge==='event_end'?'waiting_end':'issued');
      assert.equal(g.voucher_state,voucher==='event_end'?'waiting_end':'issued');
      if(beforeVoucher) assert.equal(g.voucher_id,beforeVoucher);
      if(scope==='training') {
        await c.query('UPDATE event_agenda_item SET end_date=current_date-1 WHERE id=$1',[lineId]);
        await c.query('SELECT reconcile_training_speaker_scope($1,$2)',[id(1),eventId]);
      } else await c.query(`UPDATE ${typ} SET end_date=now()-interval '1 hour' WHERE id=$1`,[eventId]);
      await Promise.all([run(c),run(other)]);
      g=await grant();
      assert.equal(g.status,'granted'); assert.equal(g.badge_state,'issued'); assert.equal(g.voucher_state,'issued');
      const evidence = [g.voucher_id,g.member_badge_id,g.voucher_issued_at.toISOString(),g.badge_issued_at.toISOString()];
      // Edits, exclusions and later runs cannot reinterpret issued evidence.
      cfg.overrides = { [id(5)]: { excluded:true } };
      if(scope==='training') {
        await c.query('UPDATE event_agenda_item SET speaker_award_config=$1 WHERE id=$2',[cfg,lineId]);
        await c.query('SELECT reconcile_training_speaker_scope($1,$2)',[id(1),eventId]);
      } else await c.query(`UPDATE ${typ} SET speaker_award_config=$1 WHERE id=$2`,[cfg,eventId]);
      await run(c); g=await grant();
      assert.deepEqual([g.voucher_id,g.member_badge_id,g.voucher_issued_at.toISOString(),g.badge_issued_at.toISOString()],evidence);
    }
  }
  assert.equal((await c.query('SELECT count(*)::int n FROM voucher')).rows[0].n,27);
  assert.equal((await c.query('SELECT count(*)::int n FROM member_badge')).rows[0].n,1,'shared badge credential, separate entitlements');
  assert.equal((await c.query('SELECT count(*)::int n FROM speaker_award_grant WHERE badge_state=$1',['issued'])).rows[0].n,27);
  await assert.rejects(c.query(`SET ROLE authenticated; SELECT process_speaker_award_scope('${id(1)}','event','${id(100)}',NULL)`),/permission denied/);
  await c.query('RESET ROLE');
});

test('boundaries, DST, draft gating, single rewards, partial failure and historical preservation', async t => {
  const { c, refs }=await fixture(t,'uuid[]',false,true);
  for (const [date,time,expected] of [
    ['2027-03-28',null,'2027-03-28T00:00:00.000Z'],
    ['2027-03-29',null,'2027-03-28T23:00:00.000Z'],
    ['2027-03-28','01:30',null],['2027-10-31','01:30',null],
  ]) {
    const result=(await c.query(`SELECT speaker_reward_boundary($1,'Europe/London',true,false) boundary`,
      [{start_date:date,start_time:time}])).rows[0].boundary;
    assert.equal(result?.toISOString()||null,expected);
  }
  assert.equal((await c.query(`SELECT speaker_reward_boundary('{"start_date":"2027-03-28"}','Europe/London',true,true) boundary`)).rows[0].boundary.toISOString(),'2027-03-28T22:59:00.000Z');
  assert.equal((await c.query(`SELECT speaker_reward_boundary('{"start_date":"2027-03-28"}','Europe/London',false,true) boundary`)).rows[0].boundary,null);
  const create = async (n,cfg,extra={}) => {
    await c.query(`INSERT INTO event(id,tenant_id,title,status,event_state,timezone,start_date,end_date,speaker_ids,speaker_award_config)
      VALUES($1,$2,'Test','published',$3,'UTC',now()-interval '1 day',$4,$5,$6)`,
      [id(n),id(1),extra.draft?'draft':'active',extra.end||null,refs([id(5)]),cfg]);
  };
  const run = n => c.query('SELECT process_speaker_award_scope($1,$2,$3)',[id(1),'event',id(n)]);
  const row = async n => (await c.query('SELECT * FROM speaker_award_grant WHERE event_id=$1',[id(n)])).rows[0];
  await create(100,config('on_assignment','on_assignment'),{draft:true}); await run(100);
  assert.equal(await row(100),undefined);
  await c.query(`UPDATE event SET event_state='active' WHERE id=$1`,[id(100)]); await run(100);
  assert.equal((await row(100)).voucher_state,'issued');
  await create(101,config('on_assignment','event_end')); await run(101);
  assert.equal((await row(101)).badge_state,'issued'); assert.equal((await row(101)).voucher_state,'blocked_boundary');
  await create(102,config('event_end','on_assignment')); await run(102);
  assert.equal((await row(102)).badge_state,'blocked_boundary'); assert.equal((await row(102)).voucher_state,'issued');
  await create(103,config('on_assignment','on_assignment',{voucher_expiry:null})); await run(103);
  assert.equal((await row(103)).badge_state,'issued'); assert.equal((await row(103)).voucher_state,'retry');
  await create(104,config('on_assignment','on_assignment',{badge_id:id(999)})); await run(104);
  assert.equal((await row(104)).badge_state,'retry'); assert.equal((await row(104)).voucher_state,'issued');
  for (const [n,def,states] of [[105,{badge_id:null},['skipped_no_award','issued']],[106,{voucher_value:null},['issued','skipped_no_award']]]) {
    await create(n,config('on_assignment','on_assignment',def)); await run(n);
    const g=await row(n); assert.deepEqual([g.badge_state,g.voucher_state],states);
  }
  // A save that rolls back cannot produce an award through subsequent reconciliation.
  await c.query('BEGIN'); await create(107,config('on_assignment','on_assignment')); await c.query('ROLLBACK'); await run(107);
  assert.equal(await row(107),undefined);
  await create(108,config('on_assignment','on_assignment'));
  await c.query('UPDATE event SET speaker_awards_granted_at=now() WHERE id=$1',[id(108)]); await run(108);
  assert.equal(await row(108),undefined,'historically completed event is never reopened');
  // Missing end remains visible and discovering it never loses other work.
  const queue=(await c.query('SELECT speaker_award_event_queue(100) queue')).rows[0].queue;
  assert.ok(queue.some(entry=>entry.event.id===id(101)));
  assert.ok(!queue.some(entry=>entry.event.id===id(108)));
});

test('schedule edits, removal races, historical crash recovery and certificates retain evidence',async t=>{
  const {c,connect,refs}=await fixture(t,'uuid[]',false,true);
  await c.query(`UPDATE training_speaker_scope_policy SET starts_at=now()-interval '10 days';
    UPDATE speaker_recognition_policy SET starts_at=now()-interval '10 days';`);
  const create=async(n,cfg,scope='event')=>{
    const typ=scope==='complex_event'?scope:'event';
    await c.query(`INSERT INTO ${typ}(id,tenant_id,title,status,event_state,timezone,start_date,end_date,speaker_ids,is_training,speaker_award_config)
      VALUES($1,$2,'Test','published','active','UTC',now()-interval '1 day',now()+interval '1 day',$3,$4,$5)`,
      [id(n),id(1),refs(scope==='event'?[id(5)]:[]),scope==='training',scope==='training'?null:cfg]);
    if(scope==='complex_event') await c.query(`INSERT INTO complex_event_session(id,tenant_id,complex_event_id,speaker_ids)
      VALUES($1,$2,$3,$4)`,[id(n+1),id(1),id(n),refs([id(5)])]);
    if(scope==='training') {
      await c.query(`INSERT INTO event_agenda_item(id,tenant_id,event_id,start_date,end_date,speaker_ids,speaker_award_config)
        VALUES($1,$2,$3,current_date-1,current_date+1,$4,$5)`,[id(n+1),id(1),id(n),refs([id(5)]),cfg]);
      await c.query('SELECT reconcile_training_speaker_scope($1,$2)',[id(1),id(n)]);
    }
  };
  const run=(n,scope='event',db=c)=>db.query('SELECT process_speaker_award_scope($1,$2,$3,$4)',[id(1),scope==='complex_event'?scope:'event',id(n),scope==='training'?id(n+1):null]);
  const row=async n=>(await c.query('SELECT * FROM speaker_award_grant WHERE event_id=$1 ORDER BY agenda_item_id',[id(n)])).rows[0];
  const other=await connect();
  for(const [scope,n] of [['event',100],['complex_event',110],['training',120]]) {
    await create(n,config('on_assignment','event_end'),scope);
    await run(n,scope);
    let g=await row(n);
    assert.equal(g.badge_state,'issued'); assert.equal(g.voucher_state,'waiting_end');
    // A stale removal request cannot revoke a current assignment.
    const current=await c.query('SELECT reconcile_removed_speaker_award_grant($1,$2,true,$3,NULL,$4) result',
      [id(1),g.id,'admin','Fixture admin']);
    assert.equal(current.rows[0].result.status,'current_assignment');
    // Removal commits while a cron transaction waits on the parent lock.
    await c.query('BEGIN');
    const source=scope==='training'?'event_agenda_item':scope==='complex_event'?'complex_event_session':'event';
    await c.query(`UPDATE ${source} SET speaker_ids=$1 WHERE id=$2`,[refs([]),id(scope==='event'?n:n+1)]);
    if(scope==='training') await c.query('SELECT reconcile_training_speaker_scope($1,$2)',[id(1),id(n)]);
    const waiting=run(n,scope,other);
    await c.query('COMMIT'); await waiting;
    g=await row(n);
    assert.equal(g.status,'cancelled');
    assert.equal(g.voucher_id,null,'removed speaker never gets the pending voucher');
    const badgeId=g.member_badge_id;
    await c.query(`UPDATE ${source} SET speaker_ids=$1 WHERE id=$2`,[refs([id(5)]),id(scope==='event'?n:n+1)]);
    if(scope==='training') await c.query('SELECT reconcile_training_speaker_scope($1,$2)',[id(1),id(n)]);
    await run(n,scope); g=await row(n);
    assert.equal(g.member_badge_id,badgeId);
    assert.equal(g.voucher_state,'waiting_end');
  }
  // Rescheduling and timing edits re-evaluate only unissued intentions.
  await c.query('UPDATE event SET end_date=NULL WHERE id=$1',[id(100)]); await run(100);
  assert.equal((await row(100)).voucher_state,'blocked_boundary');
  await c.query('UPDATE event SET end_date=now()-interval \'2 days\' WHERE id=$1',[id(100)]); await run(100);
  assert.equal((await row(100)).voucher_state,'blocked_boundary','end before start cannot fall back');
  await c.query('UPDATE event SET speaker_award_config=$1 WHERE id=$2',[config('event_end','on_assignment'),id(100)]);
  await run(100);
  const issued=await row(100); assert.ok(issued.voucher_id);
  await c.query('UPDATE event SET speaker_award_config=NULL WHERE id=$1',[id(100)]); await run(100);
  assert.equal((await row(100)).voucher_id,issued.voucher_id);
  assert.equal((await row(100)).member_badge_id,issued.member_badge_id);
  // Exact at-boundary processing uses the database clock, not client time.
  await c.query('BEGIN');
  await create(130,config('event_start','event_end'));
  await c.query('UPDATE event SET start_date=now(),end_date=now() WHERE id=$1',[id(130)]);
  await run(130);
  assert.equal((await row(130)).status,'granted');
  await c.query('ROLLBACK');
  // Single-reward setups work identically for sessions and training lines.
  for(const [scope,n] of [['complex_event',140],['training',150]]) {
    for(const [offset,def,states] of [[0,{badge_id:null},['skipped_no_award','issued']],[2,{voucher_value:null},['issued','skipped_no_award']]]) {
      await create(n+offset,config('on_assignment','on_assignment',def),scope); await run(n+offset,scope);
      const g=await row(n+offset); assert.deepEqual([g.badge_state,g.voucher_state],states);
    }
  }
  // Previously completed parent markers must not suppress NEW published assignments.
  await c.query('UPDATE event SET speaker_awards_granted_at=now(),speaker_ids=$1 WHERE id=$2',[refs([id(5),id(8)]),id(100)]);
  await c.query('UPDATE event SET speaker_award_config=$1 WHERE id=$2',[config('on_assignment','on_assignment'),id(100)]);
  await run(100);
  assert.equal((await c.query('SELECT count(*)::int n FROM speaker_award_grant WHERE event_id=$1',[id(100)])).rows[0].n,2);
  // Legacy pending grants may have an already-created voucher but no ledger ID.
  await create(160,config('event_end','event_end'));
  await c.query(`INSERT INTO speaker_award_grant(id,tenant_id,event_type,event_id,speaker_id,member_id,organization_id,status,voucher_value)
    VALUES($1,$2,'event',$3,$4,$5,$6,'pending',25)`,[id(161),id(1),id(160),id(5),id(4),id(3)]);
  await c.query(`INSERT INTO voucher(id,tenant_id,organization_id,code,value,issued_at) VALUES($1,$2,$3,'SPK-0000000000',25,now())`,
    [id(162),id(1),id(3)]);
  await run(160);
  assert.equal((await row(160)).voucher_id,id(162),'recover old deterministic code, do not create a second voucher');
  // Certificate at start, external badge only at end, then preserve the PDF.
  await create(170,config('event_end','event_start',{certificate_template_id:id(7),voucher_value:null}));
  await c.query('UPDATE event SET speaker_ids=$1 WHERE id=$2',[refs([id(8)]),id(170)]);
  await run(170);
  await c.query('SELECT sync_speaker_recognition($1,$2,$3)',[id(1),'event',id(170)]);
  let recognition=(await c.query('SELECT * FROM speaker_recognition WHERE event_id=$1',[id(170)])).rows[0];
  assert.equal(recognition.badge_id,null,'certificate discovery must not issue end badge early');
  assert.equal(recognition.certificate_status,'pending');
  await c.query('SELECT finish_speaker_certificate($1,$2,$3,$4)',[id(1),recognition.id,`${id(1)}/${recognition.id}.pdf`,'f'.repeat(64)]);
  await c.query('UPDATE event SET end_date=now()-interval \'1 hour\' WHERE id=$1',[id(170)]);
  await c.query('SELECT sync_speaker_recognition($1,$2,$3)',[id(1),'event',id(170)]);
  recognition=(await c.query('SELECT * FROM speaker_recognition WHERE event_id=$1',[id(170)])).rows[0];
  assert.equal(recognition.badge_id,id(6),'end badge not suppressed by completed start-time certificate');
  assert.equal(recognition.pdf_sha256,'f'.repeat(64));
  assert.equal(recognition.certificate_status,'issued');
  // Same speaker on a second training line has its own reward intent.
  await c.query(`INSERT INTO event_agenda_item(id,tenant_id,event_id,start_date,speaker_ids,speaker_award_config)
    VALUES($1,$2,$3,current_date+1,$4,$5)`,[id(180),id(1),id(120),refs([id(5)]),config('event_end','on_assignment')]);
  await c.query('SELECT reconcile_training_speaker_scope($1,$2)',[id(1),id(120)]);
  await c.query('SELECT process_training_speaker_awards($1,$2)',[id(1),id(120)]);
  const lines=(await c.query('SELECT * FROM speaker_award_grant WHERE event_id=$1 ORDER BY agenda_item_id',[id(120)])).rows;
  assert.equal(lines.length,2);
  assert.equal(lines[0].voucher_state,'waiting_end');
  assert.equal(lines[1].voucher_state,'issued');
  assert.equal(lines[1].badge_state,'waiting_end');
  const excluded=config('on_assignment','on_assignment');
  excluded.overrides={[id(5)]:{excluded:true}};
  await create(190,excluded);await run(190);
  assert.equal((await row(190)).status,'skipped_excluded');
  excluded.overrides[id(5)]={voucher_value:7,voucher_expiry:'2036-01-01',badge_timing:'event_end',voucher_timing:'event_end'};
  await c.query('UPDATE event SET speaker_award_config=$1 WHERE id=$2',[excluded,id(190)]); await run(190);
  const overridden=await row(190);
  assert.equal(overridden.voucher_value,'7');
  assert.equal(overridden.badge_state,'issued','per-speaker timing overrides are never supported');
  assert.equal(overridden.voucher_state,'issued');
  await assert.rejects(c.query('UPDATE speaker_award_grant SET voucher_id=NULL WHERE id=$1',[overridden.id]),/immutable/);
  // Later delivery evidence cannot be cleared by config edits or retry helpers.
  await c.query('UPDATE speaker_award_grant SET voucher_member_notified_at=now() WHERE id=$1',[overridden.id]);
  await assert.rejects(c.query('UPDATE speaker_award_grant SET voucher_member_notified_at=NULL WHERE id=$1',[overridden.id]),/immutable/);
});

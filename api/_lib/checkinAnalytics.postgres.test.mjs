import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createLocalPostgresHarness } from '../../scripts/test-support/local-postgres-harness.mjs';

const uuid = n => `10000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const id = n => `'${uuid(n)}'`;

test('analytics: complete-dataset PostgreSQL aggregation, grants, boundaries, snapshots and plans', async t => {
  const h = await createLocalPostgresHarness('checkin-analytics-');
  const run = (cmd,args,input) => {
    const out = spawnSync(cmd,args,{input,encoding:'utf8'});
    if (out.status !== 0) throw new Error(out.stderr || out.stdout);
    return out.stdout.trim();
  };
  const args = ['-h',h.socket,'-p',String(h.port),'-U','postgres','-d','postgres','-XAtq','-v','ON_ERROR_STOP=1'];
  const sql = q => run('psql',args,q);
  const call = (type='simple',window=3,event=2,tenant=1) => JSON.parse(sql(
    `SET ROLE service_role; SELECT coalesce(event_checkin_analytics(${id(tenant)},${id(event)},'${type}',${window})::text,'null');`));
  let started = false;
  try {
    run('initdb',['-D',h.data,'-A','trust','-U','postgres','--no-locale','--encoding=UTF8']);
    run('pg_ctl',['-D',h.data,'-l',join(h.root,'log'),'-o',`-F -k ${h.socket} -p ${h.port} -c listen_addresses=''`,'-w','start']);
    started=true;
    sql(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
      ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO service_role;
      CREATE TABLE event(id uuid PRIMARY KEY,tenant_id uuid,is_complex boolean);
      CREATE TABLE complex_event(id uuid PRIMARY KEY,tenant_id uuid);
      CREATE TABLE booking(id uuid PRIMARY KEY,tenant_id uuid,event_id uuid,status text,
        checked_in_at timestamptz,checked_in_by text,check_in_reversed_at timestamptz);
      CREATE TABLE complex_event_booking(id uuid PRIMARY KEY,tenant_id uuid,event_id uuid,status text);
      CREATE TABLE complex_event_session(id uuid PRIMARY KEY,tenant_id uuid,complex_event_id uuid,is_online boolean);
      CREATE TABLE complex_event_session_checkin(id uuid PRIMARY KEY,tenant_id uuid,complex_event_id uuid,
        booking_id uuid,session_id uuid,checked_in_at timestamptz,checked_in_by text,check_in_reversed_at timestamptz,
        UNIQUE(booking_id,session_id));
      CREATE TABLE member(id uuid PRIMARY KEY,tenant_id uuid,first_name text,last_name text,email text);
      CREATE TABLE tenant_user(id uuid PRIMARY KEY,tenant_id uuid,first_name text,last_name text,email text);
      CREATE TABLE tenant_identity(id varchar PRIMARY KEY,first_name text,last_name text,email text);
      CREATE TABLE tenant_membership(identity_id varchar,tenant_id uuid,status text);
      INSERT INTO event VALUES(${id(2)},${id(1)},false),(${id(3)},${id(9)},false),(${id(4)},${id(1)},true);
      INSERT INTO complex_event VALUES(${id(2)},${id(1)}),(${id(3)},${id(9)});
      INSERT INTO member VALUES(${id(10)},${id(1)},'Alex','Member','never-expose@example.invalid');
      INSERT INTO tenant_user VALUES(${id(10)},${id(1)},'Alex','Team',NULL),
        (${id(12)},${id(9)},'Other','Tenant',NULL);
      INSERT INTO tenant_identity VALUES('${uuid(11)}','Unified','Staff','private@example.invalid'),
        ('${uuid(12)}','Other','Identity',NULL);
      INSERT INTO tenant_membership VALUES('${uuid(11)}',${id(1)},'active'),('${uuid(12)}',${id(9)},'active');`);
    const migration = readFileSync('supabase/migrations/202702040001_event_checkin_analytics.sql','utf8');
    sql(migration);
    await t.test('server-only, stable, invoker rights; malformed DB inputs fail', () => {
      assert.equal(sql(`SELECT has_function_privilege('anon','event_checkin_analytics(uuid,uuid,text,integer)','EXECUTE'),
        has_function_privilege('authenticated','event_checkin_analytics(uuid,uuid,text,integer)','EXECUTE'),
        has_function_privilege('service_role','event_checkin_analytics(uuid,uuid,text,integer)','EXECUTE')`),'f|f|t');
      assert.equal(sql(`SELECT provolatile,prosecdef FROM pg_proc WHERE proname='event_checkin_analytics'`),'s|f');
      assert.throws(()=>sql(`SET ROLE anon; SELECT event_checkin_analytics(${id(1)},${id(2)},'simple',3)`),/permission denied/);
      assert.throws(()=>sql(`SET ROLE authenticated; SELECT event_checkin_analytics(${id(1)},${id(2)},'simple',3)`),/permission denied/);
      for (const value of ['0','1441','NULL']) assert.throws(()=>call('simple',value),/Invalid analytics/);
      assert.throws(()=>call('other'),/Invalid analytics/);
    });
    await t.test('empty event is available, zero filled; cross tenant and wrong kind are not found', () => {
      const out=call();
      assert.equal(out.coverage.currentCheckins,0);
      assert.equal(out.activity.available,true);
      assert.deepEqual(out.activity.buckets.map(b=>b.count),[0,0,0]);
      assert.equal(out.activity.peakPerMinute,0);
      assert.equal(call('simple',3,3),null);
      assert.equal(call('simple',3,4),null);
      assert.equal(call('simple',3,2,9),null);
      assert.equal(call('complex',3,3),null);
      assert.equal(call('simple',1440).activity.buckets.length,1440);
    });
    // Freeze the function's sole time source in the disposable fixture only.
    // Production never accepts a caller-controlled anchor.
    sql(migration.replaceAll('statement_timestamp()',"'2026-12-04T12:03:42Z'::timestamptz"));
    const booking = (n,actor,at,status='confirmed',tenant=1,event=2) =>
      sql(`INSERT INTO booking VALUES(${id(n)},${id(tenant)},${id(event)},'${status}',
        ${at ? `'${at}'`:'NULL'},${actor ? `'${actor}'`:'NULL'},NULL)`);
    await t.test('namespaced ties, neutral names, missing/invalid actors; exact UTC boundaries and peak', () => {
      booking(20,`member:${uuid(10)}`,'2026-12-04T12:00:00Z');
      booking(21,`tenant_user:${uuid(10)}`,'2026-12-04T12:01:59.999Z');
      booking(22,`tenant_user:${uuid(11)}`,'2026-12-04T12:02:00Z');
      booking(23,`tenant_user:${uuid(12)}`,'2026-12-04T11:59:59.999Z');
      booking(24,`member:${uuid(99)}`,'2026-12-04T12:03:00Z');
      booking(25,null,'2026-12-04T12:00:30Z');
      booking(26,'bad:actor','2026-12-04T12:02:30Z');
      booking(27,`member:${uuid(10)}`,'2026-12-04T12:02:00Z','cancelled');
      booking(28,`member:${uuid(10)}`,'2026-12-04T12:02:00Z','confirmed',9);
      const out=call();
      assert.equal(out.coverage.currentCheckins,7);
      assert.equal(out.leaderboard.unattributedTotal,2);
      assert.equal(out.coverage.missingActorTotal,1);
      assert.equal(out.coverage.invalidActorTotal,1);
      assert.deepEqual(out.leaderboard.entries.map(e=>e.scannerId),[
        `member:${uuid(10)}`,`member:${uuid(99)}`,`tenant_user:${uuid(10)}`,
        `tenant_user:${uuid(11)}`,`tenant_user:${uuid(12)}`,
      ]);
      assert.deepEqual(out.leaderboard.entries.map(e=>e.displayName),
        ['Alex Member','Unknown scanner','Alex Team','Unified Staff','Unknown scanner']);
      assert.deepEqual(out.activity.buckets.map(b=>b.count),[2,1,2]);
      assert.equal(out.activity.from,'2026-12-04T12:00:00+00:00');
      assert.equal(out.activity.to,'2026-12-04T12:03:00+00:00');
      assert.equal(out.activity.peakPerMinute,2); // current minute never raises peak
      assert.equal(out.coverage.historicalFrom,null);
      assert.equal(out.coverage.historicalComplete,false);
      assert.ok(!JSON.stringify(out).includes('@'));
    });
    await t.test('idle window is a genuine zero; deleted staff retain the same scanner ID and total', () => {
      const idle=call('simple',1);
      assert.equal(idle.activity.peakPerMinute,2);
      sql(`DELETE FROM member WHERE id=${id(10)}`);
      const removed=call().leaderboard.entries.find(e=>e.scannerId===`member:${uuid(10)}`);
      assert.deepEqual(removed,{scannerId:`member:${uuid(10)}`,displayName:'Unknown scanner',totalScanned:1});
      sql(`INSERT INTO member VALUES(${id(10)},${id(1)},'Alex','Member',NULL)`);
      // All eligible records outside the graph, but still on the leaderboard.
      sql(`INSERT INTO event VALUES(${id(5)},${id(1)},false)`);
      booking(30,`member:${uuid(10)}`,'2026-12-01T00:00:00Z','confirmed',1,5);
      const out=call('simple',3,5);
      assert.equal(out.leaderboard.entries[0].totalScanned,1);
      assert.equal(out.activity.available,true);
      assert.equal(out.activity.peakPerMinute,0);
      assert.deepEqual(out.activity.buckets.map(b=>b.count),[0,0,0]);
      assert.equal(out.countingPolicy.unit,'attendee_booking_checkins');
    });
    await t.test('top five omits a sixth tied scanner; current minute can never raise the peak; timezone stays UTC', () => {
      booking(31,'tenant_user:z-unresolved','2026-12-04T12:03:00Z');
      assert.equal(call().leaderboard.entries.length,5);
      assert.ok(!call().leaderboard.entries.some(e=>e.scannerId==='tenant_user:z-unresolved'));
      // A burst larger than every completed minute must still be excluded.
      sql(`INSERT INTO booking SELECT gen_random_uuid(),${id(1)},${id(2)},'confirmed',
        '2026-12-04T12:03:00Z','member:burst',NULL FROM generate_series(1,20)`);
      const out=JSON.parse(sql(`SET timezone='Pacific/Auckland'; SET ROLE service_role;
        SELECT event_checkin_analytics(${id(1)},${id(2)},'simple',3)`));
      assert.equal(out.activity.to,'2026-12-04T12:03:00+00:00');
      assert.equal(out.activity.peakPerMinute,2);
      assert.equal(out.leaderboard.entries[0].totalScanned,20);
      sql(`DELETE FROM booking WHERE id=${id(31)} OR checked_in_by='member:burst'`);
    });
    await t.test('undo/re-check-in preserves later current mark despite stale reversal metadata', async () => {
      sql(`UPDATE booking SET checked_in_at=NULL,checked_in_by=NULL,
        check_in_reversed_at='2026-12-04T12:00:15Z' WHERE id=${id(20)}`);
      assert.equal(call().coverage.currentCheckins,6);
      // Two simultaneous writer CAS attempts; only the first surviving mark counts.
      const exec=promisify(execFile);
      const mark=`UPDATE booking SET checked_in_at='2026-12-04T12:02:10Z',checked_in_by='member:${uuid(10)}'
        WHERE id=${id(20)} AND checked_in_at IS NULL`;
      await Promise.all([exec('psql',[...args,'-c',mark]),exec('psql',[...args,'-c',mark])]);
      assert.equal(call().coverage.currentCheckins,7);
      assert.deepEqual(call().activity.buckets.map(b=>b.count),[1,1,3]);
      sql(mark);
      assert.equal(call().coverage.currentCheckins,7);
    });
    await t.test('complex counts booking/session pairs, requires all tenant/event joins and in-person sessions', () => {
      sql(`INSERT INTO complex_event_booking VALUES(${id(40)},${id(1)},${id(2)},'confirmed'),
        (${id(41)},${id(1)},${id(2)},'cancelled'),(${id(42)},${id(9)},${id(2)},'confirmed'),
        (${id(43)},${id(1)},${id(3)},'confirmed');
        INSERT INTO complex_event_session VALUES
        (${id(50)},${id(1)},${id(2)},false),(${id(51)},${id(1)},${id(2)},false),
        (${id(52)},${id(9)},${id(2)},false),(${id(53)},${id(1)},${id(3)},false),
        (${id(54)},${id(1)},${id(2)},true);
        INSERT INTO complex_event_session_checkin VALUES
        (${id(60)},${id(1)},${id(2)},${id(40)},${id(50)},'2026-12-04T12:00:00Z','member:${uuid(10)}',now()),
        (${id(61)},${id(1)},${id(2)},${id(40)},${id(51)},'2026-12-04T12:01:00Z','member:${uuid(10)}',NULL),
        (${id(62)},${id(1)},${id(2)},${id(41)},${id(50)},now(),'member:${uuid(10)}',NULL),
        (${id(63)},${id(1)},${id(2)},${id(42)},${id(50)},now(),'member:${uuid(10)}',NULL),
        (${id(64)},${id(1)},${id(2)},${id(43)},${id(50)},now(),'member:${uuid(10)}',NULL),
        (${id(65)},${id(1)},${id(2)},${id(40)},${id(52)},now(),'member:${uuid(10)}',NULL),
        (${id(66)},${id(1)},${id(2)},${id(40)},${id(53)},now(),'member:${uuid(10)}',NULL),
        (${id(67)},${id(1)},${id(2)},${id(40)},${id(54)},now(),'member:${uuid(10)}',NULL);`);
      const out=call('complex');
      assert.equal(out.countingPolicy.unit,'session_checkins');
      assert.equal(out.coverage.currentCheckins,2);
      assert.equal(out.leaderboard.entries[0].totalScanned,2);
      assert.deepEqual(out.activity.buckets.map(b=>b.count),[1,1,0]);
      sql(`UPDATE complex_event_session_checkin SET checked_in_at=NULL,checked_in_by=NULL WHERE id=${id(60)}`);
      assert.equal(call('complex').coverage.currentCheckins,1);
      sql(`UPDATE complex_event_session_checkin SET checked_in_at='2026-12-04T12:02:00Z',
        checked_in_by='member:${uuid(10)}' WHERE id=${id(60)}`);
      assert.equal(call('complex').coverage.currentCheckins,2);
    });
    await t.test('unknown timestamp is not fake zero activity', () => {
      booking(29,null,'infinity');
      const out=call();
      assert.equal(out.coverage.unusableTimestampTotal,1);
      assert.equal(out.activity.available,false);
      assert.equal(out.activity.peakPerMinute,null);
      assert.deepEqual(out.activity.buckets.map(b=>b.count),[null,null,null]);
      sql(`DELETE FROM booking WHERE id=${id(29)}`);
    });
    await t.test('over row cap; deterministic top five and representative indexed plans', () => {
      sql(`INSERT INTO booking SELECT gen_random_uuid(),${id(1)},${id(2)},'confirmed',
        '2026-12-04T12:01:00Z','tenant_user:${uuid(11)}',NULL FROM generate_series(1,12050);
        ANALYZE booking; ANALYZE complex_event_session_checkin;`);
      const start=performance.now(),out=call();
      const elapsed=performance.now()-start;
      assert.equal(out.coverage.currentCheckins,12057);
      assert.equal(out.leaderboard.entries.length,5);
      assert.equal(out.leaderboard.entries[0].totalScanned,12051);
      assert.equal(out.activity.peakPerMinute,12051);
      const plan=sql(`EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) SELECT checked_in_at,checked_in_by
        FROM booking WHERE tenant_id=${id(9)} AND event_id=${id(2)}
        AND status='confirmed' AND checked_in_at IS NOT NULL;`);
      assert.match(plan,/booking_checkin_analytics_event/);
      t.diagnostic(`12,057-row aggregate including psql startup: ${elapsed.toFixed(1)} ms; selective event index verified`);
      assert.ok(elapsed<5000);
      // Exercise the complex branch over the cap as well, with real joins.
      sql(`INSERT INTO complex_event_booking SELECT gen_random_uuid(),${id(1)},${id(2)},'confirmed'
        FROM generate_series(1,12050);
        INSERT INTO complex_event_session_checkin SELECT gen_random_uuid(),${id(1)},${id(2)},b.id,${id(50)},
          '2026-12-04T12:01:00Z','tenant_user:${uuid(11)}',NULL
        FROM complex_event_booking b WHERE b.id NOT IN (${id(40)},${id(41)},${id(42)},${id(43)});
        ANALYZE complex_event_booking; ANALYZE complex_event_session_checkin;`);
      const complexStart=performance.now(),complex=call('complex');
      assert.equal(complex.coverage.currentCheckins,12052);
      assert.equal(complex.activity.peakPerMinute,12051);
      const complexPlan=sql(`EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON)
        SELECT c.checked_in_at,c.checked_in_by FROM complex_event_session_checkin c
        JOIN complex_event_booking b ON b.id=c.booking_id AND b.tenant_id=c.tenant_id
          AND b.event_id=c.complex_event_id AND b.status='confirmed'
        JOIN complex_event_session s ON s.id=c.session_id AND s.tenant_id=c.tenant_id
          AND s.complex_event_id=c.complex_event_id AND NOT coalesce(s.is_online,false)
        WHERE c.tenant_id=${id(9)} AND c.complex_event_id=${id(2)} AND c.checked_in_at IS NOT NULL`);
      assert.match(complexPlan,/complex_checkin_analytics_event/);
      t.diagnostic(`12,052-row complex aggregate plus indexed join plan: ${(performance.now()-complexStart).toFixed(1)} ms`);
      sql(`BEGIN READ ONLY; SET ROLE service_role;
        SELECT event_checkin_analytics(${id(1)},${id(2)},'complex',1); COMMIT;`);
    });
  } finally {
    if(started) run('pg_ctl',['-D',h.data,'-m','immediate','-w','stop']);
    await h.cleanup();
  }
});

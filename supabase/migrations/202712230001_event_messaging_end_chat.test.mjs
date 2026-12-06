import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import pg from 'pg';
import { createLocalPostgresHarness } from '../../scripts/test-support/local-postgres-harness.mjs';

const T='10000000-0000-4000-8000-000000000001', T2='10000000-0000-4000-8000-000000000002';
const M='20000000-0000-4000-8000-000000000001', E='30000000-0000-4000-8000-000000000001';
const STAFF='tenant_user:40000000-0000-4000-8000-000000000001';
const STAFF2='member:40000000-0000-4000-8000-000000000002', DELEGATE=`member:${M}`;

test('End chat: immutable receipts, accurate counters, retained history, service-only access and send/close races', async () => {
  const h=await createLocalPostgresHarness('event-messaging-end-');
  const run=(cmd,args)=>{const r=spawnSync(cmd,args,{encoding:'utf8'});assert.equal(r.status,0,r.stderr||r.stdout);};
  const connect=()=>new pg.Client({host:h.socket,port:h.port,user:'postgres',database:'postgres'});
  const db=connect(),other=connect(); let started=false;
  const sql=name=>readFileSync(new URL(`./${name}.sql`,import.meta.url),'utf8');
  const call=async(name,args,client=db)=>(await client.query(
    `SELECT public.${name}(${args.map((_,i)=>`$${i+1}`).join(',')}) result`,args)).rows[0].result;
  let thread;
  const send=(client=db,staff=false)=>call('event_messaging_send',
    [T,'simple',E,staff?null:M,thread||null,staff?STAFF:DELEGATE,staff?'staff':'delegate',
      staff?'Sam Staff':'Delegate','Delegate','A message',randomUUID()],client);
  const fetch=(action='summary',actor=STAFF)=>call('event_messaging_fetch',
    [T,'simple',E,actor,action,null,thread||null,null,'',null]);
  const end=(through,client=db,actor=STAFF,name='Sam Staff')=>call('event_messaging_end_chat',
    [T,'simple',E,thread,actor,name,through],client);
  try {
    run('initdb',['-D',h.data,'-A','trust','-U','postgres','--no-locale']);
    run('pg_ctl',['-D',h.data,'-l',path.join(h.root,'log'),'-o',`-F -k ${h.socket} -c listen_addresses= -p ${h.port}`,'-w','start']);
    started=true;await db.connect();await other.connect();
    await db.query(`
      CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role;
      CREATE PUBLICATION supabase_realtime;
      CREATE TABLE tenant(id uuid PRIMARY KEY);
      CREATE TABLE member(id uuid PRIMARY KEY,tenant_id uuid REFERENCES tenant(id) ON DELETE CASCADE);
      CREATE TABLE event(id uuid PRIMARY KEY,tenant_id uuid REFERENCES tenant(id) ON DELETE CASCADE);
      CREATE TABLE complex_event(LIKE event INCLUDING ALL);
      GRANT USAGE ON SCHEMA public TO anon,authenticated,service_role;
      ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon,authenticated,service_role;
      ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon,authenticated,service_role;
    `);
    await db.query('INSERT INTO tenant VALUES($1),($2)',[T,T2]);
    await db.query('INSERT INTO member VALUES($1,$2)',[M,T]);
    await db.query('INSERT INTO event VALUES($1,$2)',[E,T]);
    await db.query('INSERT INTO complex_event VALUES($1,$2)',[E,T]);
    await db.query(sql('202712210001_event_messaging'));
    thread=(await send()).threadId;await send();
    await call('event_messaging_mark_read',[T,'simple',E,thread,null,STAFF,1]);
    const before=await db.query(`SELECT
      (SELECT jsonb_agg(to_jsonb(m) ORDER BY sequence) FROM event_message m) messages,
      (SELECT jsonb_agg(to_jsonb(r) ORDER BY actor_key) FROM event_message_read r) reads,
      (SELECT to_jsonb(t) FROM event_message_thread t WHERE id=$1) thread`,[thread]);
    const signatures=[
      'event_messaging_thread_json(uuid,uuid,text)',
      'event_messaging_fetch(uuid,text,uuid,text,text,uuid,uuid,jsonb,text,integer)',
      'event_messaging_ready()',
    ];
    const meta=async()=> (await db.query(`SELECT oid,proowner,proacl::text,proconfig,prosecdef FROM pg_proc
      WHERE oid=ANY($1::regprocedure[]) ORDER BY oid`,[signatures])).rows;
    const beforeMeta=await meta();
    const unchanged=async()=> (await db.query(`SELECT proname,md5(prosrc) body FROM pg_proc WHERE
      proname IN ('event_messaging_send','event_messaging_mark_read','event_messaging_emit') ORDER BY proname`)).rows;
    const beforeFunctions=await unchanged();
    // A changed prerequisite must roll the entire installation back, including
    // its earlier table, signal-constraint and function changes.
    await db.query('BEGIN');
    await db.query(`CREATE OR REPLACE FUNCTION public.event_messaging_ready() RETURNS jsonb
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $body$
        SELECT jsonb_build_object('eventMessagingV1', true,'realtimeV1',false)
      $body$`);
    await assert.rejects(db.query(sql('202712230001_event_messaging_end_chat')),{code:'22023'});
    await db.query('ROLLBACK');
    assert.equal((await db.query("SELECT to_regclass('public.event_message_resolution') table_name")).rows[0].table_name,null);
    assert.deepEqual(await meta(),beforeMeta);
    await db.query(sql('202712230001_event_messaging_end_chat'));
    assert.deepEqual(await meta(),beforeMeta,'existing OIDs/ACLs/security/settings/owners are preserved');
    assert.deepEqual(await unchanged(),beforeFunctions);
    assert.equal((await call('event_messaging_ready',[])).endChatV1,true);
    assert.equal((await db.query('SELECT count(*)::int n FROM event_message_resolution')).rows[0].n,0);
    const after=await db.query(`SELECT
      (SELECT jsonb_agg(to_jsonb(m) ORDER BY sequence) FROM event_message m) messages,
      (SELECT jsonb_agg(to_jsonb(r) ORDER BY actor_key) FROM event_message_read r) reads,
      (SELECT to_jsonb(t) FROM event_message_thread t WHERE id=$1) thread`,[thread]);
    assert.deepEqual(after.rows,before.rows,'installation never closes existing requests or changes message/read state');
    await db.query('SET ROLE service_role');await other.query('SET ROLE service_role');
    assert.deepEqual(await fetch(),{unansweredCount:1,unreadCount:1});
    await assert.rejects(end(1),{code:'PT409'});
    const first=await end(2);
    assert.equal(first.ended,true);assert.equal(first.replayed,false);
    assert.equal(first.thread.needsReply,false);
    assert.deepEqual(first.thread.resolution.endedBy,{id:STAFF,name:'Sam Staff'});
    assert.equal(first.thread.resolution.throughSequence,2);
    assert.deepEqual(await fetch(),{unansweredCount:0,unreadCount:1},'resolution is not a read receipt');
    assert.deepEqual(await fetch('summary',STAFF2),{unansweredCount:0,unreadCount:1},'Needs reply is global, unread remains actor-specific');
    assert.equal((await fetch('threads')).threads[0].needsReply,false);
    assert.equal((await fetch('messages')).messages.length,2,'no synthetic reply');
    const retry=await end(2,other,STAFF2,'Other Staff');
    assert.equal(retry.replayed,true);assert.deepEqual(retry.thread.resolution,first.thread.resolution);
    await db.query('RESET ROLE');
    assert.equal((await db.query("SELECT count(*)::int n FROM event_messaging_signal WHERE kind='resolved'")).rows[0].n,1);
    const closed=await db.query(`SELECT
      (SELECT jsonb_agg(to_jsonb(m) ORDER BY sequence) FROM event_message m) messages,
      (SELECT jsonb_agg(to_jsonb(r) ORDER BY actor_key) FROM event_message_read r) reads,
      (SELECT to_jsonb(t) FROM event_message_thread t WHERE id=$1) thread`,[thread]);
    assert.deepEqual(closed.rows,before.rows,'closure preserves message bodies, sequence, ordering and read state');
    await db.query('SET ROLE service_role');
    await send();
    assert.equal((await fetch()).unansweredCount,1);
    assert.equal((await fetch('messages')).thread.resolution,null);
    await assert.rejects(end(2),{code:'PT409'},'late retry must not close a newer message');
    await end(3);
    await send(db,true);
    await assert.rejects(end(4),{code:'PT409'},'staff reply needs no manual closure');
    await send(); // sequence 5
    // End wins the lock first; the queued delegate send must reopen the chat.
    await other.query('BEGIN');await end(5,other);
    const laterSend=send();
    await other.query('COMMIT');await laterSend;
    assert.equal((await fetch('messages')).thread.lastSequence,6);
    assert.equal((await fetch()).unansweredCount,1);
    // Send wins first; the queued stale closure must not resolve sequence 7.
    await other.query('BEGIN');await send(other);
    const staleEnd=assert.rejects(end(6),{code:'PT409'});
    await other.query('COMMIT');await staleEnd;
    assert.equal((await fetch('messages')).thread.lastSequence,7);
    assert.equal((await fetch()).unansweredCount,1);
    const competing=await Promise.all([end(7),end(7,other,STAFF2,'Other Staff')]);
    assert.deepEqual(competing.map(r=>r.replayed).sort(),[false,true]);
    assert.equal((await fetch()).unansweredCount,0);
    for(const args of [[T2,'simple',E,thread,STAFF,'Staff',7],[T,'complex',E,thread,STAFF,'Staff',7],
      [T,'simple',E,randomUUID(),STAFF,'Staff',7]]) await assert.rejects(call('event_messaging_end_chat',args),{code:'P0002'});
    for(const [actor,name,through] of [['invalid','Staff',7],[STAFF,' ',7],[STAFF,'x'.repeat(201),7],[STAFF,'Staff',0]]) {
      await assert.rejects(call('event_messaging_end_chat',[T,'simple',E,thread,actor,name,through]),{code:'22023'});
    }
    for(const role of ['anon','authenticated','service_role']) {
      await db.query('RESET ROLE');await db.query(`SET ROLE ${role}`);
      await assert.rejects(db.query('SELECT * FROM event_message_resolution'),{code:'42501'});
      await assert.rejects(db.query(`INSERT INTO event_message_resolution(thread_id,through_sequence,ended_by,ended_by_name)
        VALUES($1,7,$2,'Forged')`,[thread,STAFF]),{code:'42501'});
      await assert.rejects(db.query("UPDATE event_message_resolution SET ended_by_name='Forged'"),{code:'42501'});
      await assert.rejects(db.query('DELETE FROM event_message_resolution'),{code:'42501'});
      if(role!=='service_role') await assert.rejects(end(7),{code:'42501'});
    }
    await db.query('RESET ROLE');
    const receiptCount=(await db.query('SELECT count(*)::int n FROM event_message_resolution')).rows[0].n;
    assert.equal(receiptCount,4,'prior manual closures remain as immutable audit receipts');
    await assert.rejects(db.query("UPDATE event_message_resolution SET ended_by_name='Forged'"),{code:'22023'});
    await assert.rejects(db.query('DELETE FROM event_message_resolution'),{code:'22023'});
    const security=(await db.query(`SELECT c.relrowsecurity,p.prosecdef,p.proconfig FROM pg_class c,pg_proc p
      WHERE c.oid='event_message_resolution'::regclass AND
      p.oid='event_messaging_end_chat(uuid,text,uuid,uuid,text,text,integer)'::regprocedure`)).rows[0];
    assert.equal(security.relrowsecurity,true);assert.equal(security.prosecdef,true);
    assert.ok(security.proconfig.includes('search_path=pg_catalog, public'));
    await db.query('DELETE FROM event WHERE id=$1',[E]);
    assert.equal((await db.query('SELECT count(*)::int n FROM event_message_resolution')).rows[0].n,0);
  } finally {
    await Promise.allSettled([db.end(),other.end()]);
    if(started)spawnSync('pg_ctl',['-D',h.data,'-m','immediate','-w','stop'],{encoding:'utf8'});
    await h.cleanup();
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import pg from 'pg';
import { createLocalPostgresHarness } from '../../scripts/test-support/local-postgres-harness.mjs';

test('real PostgreSQL: scoped review holds block every finalizer, preserve authority and require a recorded release', async () => {
  const h=await createLocalPostgresHarness('funnel-review-holds-');
  const run=(cmd,args,input)=>{const r=spawnSync(cmd,args,{input,encoding:'utf8'});assert.equal(r.status,0,r.stderr);return r.stdout.trim();};
  const sql=text=>run('psql',['-h',h.socket,'-p',String(h.port),'-U','postgres','-d','postgres','-X','-q','-At','-v','ON_ERROR_STOP=1'],text);
  let started=false,c;
  const t='00000000-0000-4000-8000-000000000001',a='00000000-0000-4000-8000-000000000002',
    b='00000000-0000-4000-8000-000000000003',other='00000000-0000-4000-8000-000000000004';
  try {
    run('initdb',['-D',h.data,'-A','trust','-U','postgres']);
    run('pg_ctl',['-D',h.data,'-l',path.join(h.root,'postgres.log'),'-o',`-F -k ${h.socket} -c listen_addresses= -p ${h.port}`,'-w','start']);started=true;
    sql(`CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role BYPASSRLS;
      CREATE TABLE event_funnel_order(tenant_id uuid,id uuid,state text,next_attempt_at timestamptz DEFAULT now(),
        snapshot jsonb DEFAULT '{"payment":"original"}',UNIQUE(tenant_id,id));
      CREATE TABLE test_booking(order_id uuid); CREATE TABLE test_delivery(order_id uuid);
      GRANT SELECT,UPDATE ON event_funnel_order TO service_role;
      GRANT INSERT ON test_booking,test_delivery TO service_role;
      INSERT INTO event_funnel_order(tenant_id,id,state) VALUES('${t}','${a}','payable'),('${t}','${b}','payable'),('${other}','${a}','payable');`);
    sql(readFileSync(new URL('./202712180002_event_funnel_order_review_holds.sql',import.meta.url),'utf8'));
    sql(`INSERT INTO event_funnel_order_review_hold(tenant_id,order_id,reason,snapshot_md5,original_next_attempt_at)
      SELECT tenant_id,id,'complex_ticket_identity_rollout',md5(snapshot::text),next_attempt_at
      FROM event_funnel_order WHERE tenant_id='${t}' AND id='${a}';
      UPDATE event_funnel_order SET next_attempt_at='infinity' WHERE tenant_id='${t}' AND id='${a}';
      CREATE FUNCTION test_finalize(p_tenant uuid,p_id uuid) RETURNS void LANGUAGE plpgsql AS $$
      BEGIN INSERT INTO test_booking VALUES(p_id);INSERT INTO test_delivery VALUES(p_id);
        UPDATE event_funnel_order SET state='confirmed' WHERE tenant_id=p_tenant AND id=p_id; END $$;`);
    c=new pg.Client({host:h.socket,port:h.port,user:'postgres',database:'postgres'});await c.connect();
    await c.query('SET ROLE service_role');
    for(let i=0;i<2;i++)await assert.rejects(c.query('SELECT test_finalize($1,$2)',[t,a]),{code:'PT409'});
    assert.equal((await c.query(`SELECT state,next_attempt_at::text AS next,snapshot FROM event_funnel_order WHERE tenant_id=$1 AND id=$2`,[t,a])).rows[0].next,'infinity');
    await c.query(`UPDATE event_funnel_order SET next_attempt_at=now() WHERE tenant_id=$1 AND id=$2`,[t,a]);
    assert.equal((await c.query('SELECT next_attempt_at::text AS next FROM event_funnel_order WHERE tenant_id=$1 AND id=$2',[t,a])).rows[0].next,'infinity');
    await assert.rejects(c.query('DELETE FROM event_funnel_order_review_hold'),{code:'42501'});
    await assert.rejects(c.query(`UPDATE event_funnel_order_review_hold SET released_at=now(),release_reason='bypass'`),{code:'42501'});
    await c.query('RESET ROLE');
    assert.equal((await c.query('SELECT count(*)::int AS n FROM test_booking')).rows[0].n,0);
    assert.equal((await c.query('SELECT count(*)::int AS n FROM test_delivery')).rows[0].n,0);
    await c.query('SELECT test_finalize($1,$2)',[t,b]);
    await c.query('SELECT test_finalize($1,$2)',[other,a]);
    await assert.rejects(c.query('DELETE FROM event_funnel_order_review_hold'),{code:'23514'});
    await assert.rejects(c.query(`UPDATE event_funnel_order_review_hold SET snapshot_md5=repeat('a',32)`),{code:'23514'});
    await c.query(`UPDATE event_funnel_order_review_hold SET released_at=clock_timestamp(),release_reason='Explicit fixture approval'`);
    await c.query(`UPDATE event_funnel_order SET next_attempt_at=now() WHERE tenant_id=$1 AND id=$2`,[t,a]);
    await c.query('SELECT test_finalize($1,$2)',[t,a]);
    assert.equal((await c.query('SELECT count(*)::int AS n FROM test_booking')).rows[0].n,3);
    assert.equal(sql(`SELECT relrowsecurity FROM pg_class WHERE oid='event_funnel_order_review_hold'::regclass`),'t');
    assert.equal(sql(`SELECT has_function_privilege('anon','guard_event_funnel_order_review_hold()','EXECUTE')`),'f');
    assert.equal(sql(`SELECT has_table_privilege('service_role','event_funnel_order_review_hold','UPDATE')`),'f');
  } finally {
    if(c)await c.end();
    if(started)run('pg_ctl',['-D',h.data,'-m','immediate','-w','stop']);
    await h.cleanup();
  }
});

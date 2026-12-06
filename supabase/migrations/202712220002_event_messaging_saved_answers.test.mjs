import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import pg from 'pg';
import { createLocalPostgresHarness } from '../../scripts/test-support/local-postgres-harness.mjs';

const T = '10000000-0000-4000-8000-000000000001', T2 = '10000000-0000-4000-8000-000000000002';
const E = '20000000-0000-4000-8000-000000000001', E2 = '20000000-0000-4000-8000-000000000002';
const STAFF = 'tenant_user:40000000-0000-4000-8000-000000000001';
const STAFF2 = 'member:40000000-0000-4000-8000-000000000002';

test('saved answers: private event allocation, immutable attribution, retries, bounded concurrency and cascades', async () => {
  const h = await createLocalPostgresHarness('event-messaging-answers-');
  const run = (cmd, args) => {
    const r = spawnSync(cmd, args, { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr || r.stdout);
  };
  const connect = () => new pg.Client({ host: h.socket, port: h.port, user: 'postgres', database: 'postgres' });
  const db = connect(), other = connect();
  let started = false;
  try {
    run('initdb', ['-D', h.data, '-A', 'trust', '-U', 'postgres', '--no-locale']);
    run('pg_ctl', ['-D', h.data, '-l', path.join(h.root,'log'), '-o', `-F -k ${h.socket} -c listen_addresses= -p ${h.port}`, '-w', 'start']);
    started = true;
    await db.connect(); await other.connect();
    await db.query(`
      CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
      CREATE TABLE tenant(id uuid PRIMARY KEY);
      CREATE TABLE event(id uuid PRIMARY KEY,tenant_id uuid REFERENCES tenant(id) ON DELETE CASCADE);
      CREATE TABLE complex_event(LIKE event INCLUDING ALL);
      GRANT USAGE ON SCHEMA public TO anon,authenticated,service_role;
      ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon,authenticated,service_role;
      ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon,authenticated,service_role;
    `);
    await db.query('INSERT INTO tenant VALUES($1),($2)', [T,T2]);
    await db.query('INSERT INTO event VALUES($1,$2),($3,$4)', [E,T,E2,T2]);
    await db.query('INSERT INTO complex_event VALUES($1,$2)', [E,T]);
    await db.query(readFileSync(new URL('./202712220002_event_messaging_saved_answers.sql', import.meta.url),'utf8'));
    const call = async (action, o = {}, client = db) => (await client.query(
      'SELECT event_messaging_saved_answers($1,$2,$3,$4,$5,$6,$7,$8) result',
      [o.tenant ?? T,o.type ?? 'simple',o.event ?? E,action,o.actor ?? STAFF,o.name ?? 'Answer Author',
        o.text ?? 'Registration is at reception.',o.id ?? null])).rows[0].result;
    await db.query('SET ROLE service_role');
    assert.deepEqual(await call('list'), { answers: [] });
    const id = randomUUID();
    const first = await call('create', { id });
    assert.equal(first.answer.createdBy.name, 'Answer Author');
    assert.equal(first.replayed, false);
    const retry = await call('create', { id, name: 'Renamed user' });
    assert.deepEqual(retry.answer, first.answer, 'creator snapshot never changes');
    assert.equal(retry.replayed, true);
    assert.equal((await call('list', { actor: STAFF2 })).answers.length, 1);
    assert.equal('creator_key' in first.answer, false);
    assert.equal('tenant_id' in first.answer, false);
    for (const change of [{ text: 'Different' },{ actor: STAFF2 },{ type: 'complex' }]) {
      await assert.rejects(call('create', { id,...change }), { code: 'PT409' });
    }
    await assert.rejects(call('list', { tenant: T2 }), { code: 'P0002' });
    assert.deepEqual(await call('list', { type: 'complex' }), { answers: [] });
    assert.deepEqual(await call('list', { tenant: T2,event: E2 }), { answers: [] });
    await assert.rejects(call('list', { actor: 'delegate' }), { code: '42501' });
    await assert.rejects(call('create', { id: randomUUID(),text: '  ' }), { code: '22023' });
    await assert.rejects(call('create', { id: randomUUID(),text: 'x'.repeat(4001) }), { code: '22023' });
    await assert.rejects(call('other'), { code: '22023' });
    for (const role of ['anon','authenticated','service_role']) {
      await db.query('RESET ROLE'); await db.query(`SET ROLE ${role}`);
      await assert.rejects(db.query('SELECT * FROM event_messaging_saved_answer'), { code: '42501' });
      await assert.rejects(db.query("UPDATE event_messaging_saved_answer SET creator_name='Impersonation'"), { code: '42501' });
      await assert.rejects(db.query('DELETE FROM event_messaging_saved_answer'), { code: '42501' });
      if (role !== 'service_role') await assert.rejects(call('list'), { code: '42501' });
    }
    await db.query('RESET ROLE');
    const meta = (await db.query(`SELECT p.prosecdef,p.proconfig,c.relrowsecurity FROM pg_proc p,pg_class c
      WHERE p.oid='event_messaging_saved_answers(uuid,text,uuid,text,text,text,text,uuid)'::regprocedure
      AND c.oid='event_messaging_saved_answer'::regclass`)).rows[0];
    assert.equal(meta.prosecdef,true); assert.equal(meta.relrowsecurity,true);
    assert.ok(meta.proconfig.includes('search_path=pg_catalog, public'));
    // Reserve 199 slots, then prove competing writers cannot exceed the bound.
    await db.query(`INSERT INTO event_messaging_saved_answer(id,tenant_id,event_type,event_id,body,creator_key,creator_name)
      SELECT gen_random_uuid(),$1,'simple',$2,'Saved answer',$3,'Author' FROM generate_series(1,198)`, [T,E,STAFF]);
    await db.query('SET ROLE service_role'); await other.query('SET ROLE service_role');
    const results = await Promise.allSettled([
      call('create',{id:randomUUID()}),call('create',{id:randomUUID()},other),
    ]);
    assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
    assert.equal(results.find(r=>r.status==='rejected').reason.code,'PT429');
    assert.equal((await call('list')).answers.length,200);
    assert.equal((await call('create',{id})).replayed,true,'retries still work at the limit');
    const complex = await call('create',{type:'complex',id:randomUUID()});
    assert.ok(complex.answer.id);
    await db.query('RESET ROLE');
    await db.query('DELETE FROM complex_event WHERE id=$1',[E]);
    assert.equal((await db.query("SELECT count(*)::int n FROM event_messaging_saved_answer WHERE event_type='complex'")).rows[0].n,0);
    assert.equal((await db.query("SELECT count(*)::int n FROM event_messaging_saved_answer WHERE event_type='simple'")).rows[0].n,200);
    await db.query('DELETE FROM event WHERE id=$1',[E]);
    assert.equal((await db.query('SELECT count(*)::int n FROM event_messaging_saved_answer')).rows[0].n,0);
  } finally {
    await Promise.allSettled([db.end(),other.end()]);
    if (started) run('pg_ctl',['-D',h.data,'-m','immediate','-w','stop']);
    await h.cleanup();
  }
});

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
const M = '30000000-0000-4000-8000-000000000001', M2 = '30000000-0000-4000-8000-000000000002';
const STAFF = 'tenant_user:40000000-0000-4000-8000-000000000001';
const STAFF2 = 'tenant_user:40000000-0000-4000-8000-000000000002';
const delegate = `member:${M}`;

test('event messaging: atomic identity, sends, counters, pagination, retries, realtime RLS and lifecycle', async () => {
  const h = await createLocalPostgresHarness('event-messaging-');
  const run = (cmd, args) => {
    const r = spawnSync(cmd, args, { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr || r.stdout);
  };
  const conn = () => new pg.Client({ host: h.socket, port: h.port, user: 'postgres', database: 'postgres' });
  const db = conn(), other = conn();
  let started = false;
  try {
    run('initdb', ['-D', h.data, '-A', 'trust', '-U', 'postgres', '--no-locale']);
    run('pg_ctl', ['-D', h.data, '-l', path.join(h.root, 'log'), '-o', `-F -k ${h.socket} -c listen_addresses= -p ${h.port}`, '-w', 'start']);
    started = true;
    await db.connect(); await other.connect();
    await db.query(`
      CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE ROLE authenticator;
      CREATE PUBLICATION supabase_realtime;
      CREATE TABLE tenant(id uuid PRIMARY KEY);
      CREATE TABLE member(id uuid PRIMARY KEY,tenant_id uuid REFERENCES tenant(id) ON DELETE CASCADE);
      CREATE TABLE event(id uuid PRIMARY KEY,tenant_id uuid REFERENCES tenant(id) ON DELETE CASCADE);
      CREATE TABLE complex_event(LIKE event INCLUDING ALL);
      GRANT USAGE ON SCHEMA public TO anon,authenticated,service_role;
    `);
    await db.query('INSERT INTO tenant VALUES($1),($2)', [T, T2]);
    await db.query('INSERT INTO member VALUES($1,$2),($3,$2)', [M, T, M2]);
    await db.query('INSERT INTO event VALUES($1,$2),($3,$4)', [E, T, E2, T2]);
    await db.query('INSERT INTO complex_event VALUES($1,$2)', [E, T]);
    await db.query(readFileSync(new URL('./202712210001_event_messaging.sql', import.meta.url), 'utf8'));
    const call = async (name, values, client = db) => (await client.query(
      `SELECT public.${name}(${values.map((_, i) => `$${i + 1}`).join(',')}) AS result`, values)).rows[0].result;
    const send = (o = {}) => call('event_messaging_send', [
      o.tenant || T, o.type || 'simple', o.event || E, o.member === undefined ? M : o.member,
      o.thread || null, o.actor || delegate, o.role || 'delegate',
      o.name || 'Ada Delegate', o.memberName || 'Ada Delegate', o.text || 'Where is registration?',
      o.clientId || randomUUID(),
    ], o.client || db);
    const fetch = (action, o = {}) => call('event_messaging_fetch', [
      o.tenant || T, o.type || 'simple', o.event || E, o.actor || STAFF, action,
      o.member || null, o.thread || null, o.cursor ? JSON.stringify(o.cursor) : null,
      o.search || '', o.after ?? null,
    ]);
    const read = (thread, through, actor = STAFF, member = null) => call('event_messaging_mark_read', [
      T, 'simple', E, thread, member, actor, through,
    ]);
    assert.deepEqual(await call('event_messaging_ready', []), { eventMessagingV1: true, realtimeV1: true });
    assert.deepEqual(await fetch('own-thread', { member: M, actor: delegate }), { thread: null });
    assert.equal((await db.query('SELECT count(*)::int n FROM event_message_thread')).rows[0].n, 0);

    const clientId = randomUUID();
    const first = await send({ clientId });
    const thread = first.threadId;
    assert.equal(first.message.sequence, 1);
    assert.equal(first.message.sender.name, 'Ada Delegate');
    const replay = await send({ clientId });
    assert.equal(replay.replayed, true);
    assert.equal(replay.message.id, first.message.id);
    assert.equal((await db.query('SELECT count(*)::int n FROM event_messaging_signal')).rows[0].n, 1);
    await assert.rejects(send({ clientId, text: 'Different content' }), { code: 'PT409' });
    assert.deepEqual(await fetch('summary'), { unansweredCount: 1, unreadCount: 1 });
    assert.deepEqual(await read(thread, 1), { readThrough: 1 });
    assert.deepEqual(await fetch('summary'), { unansweredCount: 1, unreadCount: 0 });
    assert.equal((await fetch('summary', { actor: STAFF2 })).unreadCount, 1);
    await assert.rejects(fetch('threads', { member: M }), { code: '42501' });

    const staffReply = await send({ member: null, thread, role: 'staff', actor: STAFF, name: 'Sam Staff', text: 'At the main entrance.' });
    assert.equal(staffReply.message.sequence, 2);
    assert.equal(staffReply.message.sender.name, 'Sam Staff');
    assert.deepEqual(await fetch('summary'), { unansweredCount: 0, unreadCount: 0 });
    assert.equal((await fetch('own-thread', { member: M, actor: delegate })).thread.unread, true);
    await send({ text: 'Thank you, which floor?' });
    assert.equal((await fetch('summary')).unansweredCount, 1);
    await read(thread, 1);
    assert.equal((await fetch('summary')).unreadCount, 1, 'stale read must not acknowledge the new message');
    await assert.rejects(read(thread, 999), { code: '22023' });
    await read(thread, 3);
    assert.deepEqual(await fetch('summary'), { unansweredCount: 1, unreadCount: 0 });
    assert.equal((await fetch('summary', { actor: STAFF2 })).unreadCount, 1);
    await assert.rejects(read(thread, 3, `member:${M2}`, M2), { code: 'P0002' });
    await assert.rejects(fetch('messages', { thread, member: M2 }), { code: 'P0002' });
    await assert.rejects(fetch('messages', { tenant: T2, thread }), { code: 'P0002' });
    await assert.rejects(send({ thread, member: M2, actor: `member:${M2}` }), { code: 'P0002' });
    await assert.rejects(send({ actor: `member:${M2}` }), { code: '22023' });
    await assert.rejects(send({ event: E2 }), { code: 'P0002' });

    const concurrent = await Promise.all([
      send({ member: null, thread, role: 'staff', actor: STAFF, name: 'Sam', text: 'First reply', client: db }),
      send({ member: null, thread, role: 'staff', actor: STAFF2, name: 'Pat', text: 'Second reply', client: other }),
    ]);
    assert.deepEqual(concurrent.map(r => r.message.sequence).sort(), [4, 5]);
    assert.equal((await fetch('summary')).unansweredCount, 0);

    // Acknowledgement loss and concurrent first sends cannot duplicate threads.
    const sameClient = randomUUID();
    const retried = await Promise.all([
      send({ member: M2, actor: `member:${M2}`, clientId: sameClient, client: db }),
      send({ member: M2, actor: `member:${M2}`, clientId: sameClient, client: other }),
    ]);
    assert.equal(retried[0].message.id, retried[1].message.id);
    assert.equal(retried.filter(r => r.replayed).length, 1);
    assert.equal((await db.query('SELECT count(*)::int n FROM event_message_thread WHERE member_id=$1', [M2])).rows[0].n, 1);

    // More than a history page, without crossing the per-actor rate limit.
    for (let i = 0; i < 60; i++) {
      await send({ thread, member: null, role: 'staff',
        actor: `tenant_user:50000000-0000-4000-8000-${String(i % 3 + 1).padStart(12, '0')}`,
        name: 'History responder', text: `History ${i}` });
    }
    const newest = await fetch('messages', { thread });
    assert.equal(newest.messages.length, 50);
    assert.equal(newest.messages[0].sequence, 16);
    assert.equal(newest.messages.at(-1).sequence, 65);
    const older = await fetch('messages', { thread, cursor: newest.nextCursor });
    assert.equal(older.messages.length, 15);
    assert.equal(older.messages[0].sequence, 1);
    assert.equal(older.nextCursor, null);
    const catchup = await fetch('messages', { thread, after: 0 });
    assert.equal(catchup.messages[0].sequence, 1);
    assert.equal(catchup.nextAfterSequence, 50);
    const rest = await fetch('messages', { thread, after: catchup.nextAfterSequence });
    assert.equal(rest.messages[0].sequence, 51);
    assert.equal(rest.nextAfterSequence, null);

    const collision = await send({ type: 'complex' });
    assert.notEqual(collision.threadId, thread, 'simple/complex IDs are separate scopes');
    const specialMember = randomUUID();
    await db.query('INSERT INTO member VALUES($1,$2)', [specialMember, T]);
    await send({ member: specialMember, actor: `member:${specialMember}`, memberName: 'Literal % Person' });
    assert.equal((await fetch('threads', { search: '%' })).threads.length, 1);
    for (let i = 0; i < 51; i++) {
      const member = randomUUID();
      await db.query('INSERT INTO member VALUES($1,$2)', [member, T]);
      await send({ member, actor: `member:${member}`, memberName: `Extra ${i}` });
    }
    const page1 = await fetch('threads');
    assert.equal(page1.threads.length, 50);
    assert.ok(page1.nextCursor);
    const page2 = await fetch('threads', { cursor: page1.nextCursor });
    const allIds = [...page1.threads, ...page2.threads].map(t => t.id);
    assert.equal(new Set(allIds).size, 54);
    assert.equal(allIds.length, 54);

    const rateActor = 'tenant_user:60000000-0000-4000-8000-000000000001';
    const firstRateId = randomUUID();
    for (let i = 0; i < 30; i++) await send({ thread, member: null, role: 'staff', actor: rateActor,
      text: `Rate ${i}`, clientId: i === 0 ? firstRateId : randomUUID() });
    await assert.rejects(send({ thread, member: null, role: 'staff', actor: rateActor, text: 'Rate 31' }), { code: 'PT429' });
    assert.equal((await send({ thread, member: null, role: 'staff', actor: rateActor, text: 'Rate 0', clientId: firstRateId })).replayed, true);
    await assert.rejects(db.query("UPDATE event_message SET body='rewritten' WHERE id=$1", [first.message.id]), { code: '22023' });
    await assert.rejects(db.query('DELETE FROM event_message WHERE id=$1', [first.message.id]), { code: '22023' });
    await assert.rejects(db.query('UPDATE event_message_thread SET member_id=$1 WHERE id=$2', [M2, thread]), { code: '22023' });

    // Only ids-only signal rows are published, not chat content.
    assert.deepEqual((await db.query("SELECT tablename FROM pg_publication_tables WHERE pubname='supabase_realtime' ORDER BY tablename")).rows,
      [{ tablename: 'event_messaging_signal' }]);
    assert.equal((await db.query("SELECT pg_has_role('authenticator','event_messaging_live','MEMBER') allowed")).rows[0].allowed, false);
    for (const role of ['anon', 'authenticated', 'service_role']) {
      await db.query(`SET ROLE ${role}`);
      await assert.rejects(db.query('SELECT * FROM event_message'), { code: '42501' });
      if (role !== 'service_role') await assert.rejects(db.query('SELECT event_messaging_ready()'), { code: '42501' });
      else assert.equal((await db.query('SELECT event_messaging_ready() result')).rows[0].result.eventMessagingV1, true);
      await db.query('RESET ROLE');
    }
    await db.query("SELECT set_config('request.jwt.claims',$1,false)", [JSON.stringify({
      tenant_id: T, event_id: E, event_type: 'simple', scope: 'delegate', member_id: M,
    })]);
    await db.query('SET ROLE event_messaging_live');
    const signals = (await db.query('SELECT * FROM event_messaging_signal')).rows;
    assert.ok(signals.length);
    assert.ok(signals.every(s => s.member_id === M && s.event_type === 'simple' && s.tenant_id === T));
    assert.ok(signals.every(s => !('body' in s) && !('sender_name' in s)));
    await assert.rejects(db.query('SELECT * FROM event_message'), { code: '42501' });
    await db.query('RESET ROLE');
    await db.query("SELECT set_config('request.jwt.claims',$1,false)", [JSON.stringify({
      tenant_id: T2, event_id: E, event_type: 'simple', scope: 'staff',
    })]);
    await db.query('SET ROLE event_messaging_live');
    assert.equal((await db.query('SELECT count(*)::int n FROM event_messaging_signal')).rows[0].n, 0);
    await db.query('RESET ROLE');

    // Parent cleanup is transactional, and immutable child guards allow cascades.
    await db.query('DELETE FROM complex_event WHERE id=$1', [E]);
    assert.equal((await db.query("SELECT count(*)::int n FROM event_message_thread WHERE event_type='complex'")).rows[0].n, 0);
    await db.query('DELETE FROM member WHERE id=$1', [M2]);
    assert.equal((await db.query('SELECT count(*)::int n FROM event_message_thread WHERE member_id=$1', [M2])).rows[0].n, 0);
    await db.query('DELETE FROM tenant WHERE id=$1', [T]);
    assert.equal((await db.query('SELECT count(*)::int n FROM event_message_thread')).rows[0].n, 0);
    assert.equal((await db.query('SELECT count(*)::int n FROM event_messaging_signal WHERE tenant_id=$1', [T])).rows[0].n, 0);
  } finally {
    await Promise.allSettled([db.end(), other.end()]);
    if (started) run('pg_ctl', ['-D', h.data, '-m', 'immediate', '-w', 'stop']);
    await h.cleanup();
  }
});

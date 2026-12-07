import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import pg from 'pg';
import { createLocalPostgresHarness } from '../../scripts/test-support/local-postgres-harness.mjs';
import { createAnnouncementsHandler } from '../../api/_lib/eventAnnouncementsApi.js';

const T = '10000000-0000-4000-8000-000000000001', T2 = '10000000-0000-4000-8000-000000000002';
const E = '20000000-0000-4000-8000-000000000001', E2 = '20000000-0000-4000-8000-000000000002';
const M = '30000000-0000-4000-8000-000000000001', M2 = '30000000-0000-4000-8000-000000000002';
const APP = '40000000-0000-4000-8000-000000000001';
const sid = 'synthetic-announcement-session-not-a-real-session', sid2 = 'synthetic-second-session';
const digest = s => createHash('sha256').update(s).digest('hex');

test('announcement PostgreSQL: ownership, atomic publication, revisions, outbox leases, receipts and revocation', async () => {
  const h = await createLocalPostgresHarness('event-announcements-');
  const run = (cmd, args) => { const r = spawnSync(cmd, args, { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr || r.stdout); };
  const db = new pg.Client({ host: h.socket, port: h.port, user: 'postgres', database: 'postgres' });
  const other = new pg.Client({ host: h.socket, port: h.port, user: 'postgres', database: 'postgres' });
  let started = false;
  try {
    run('initdb', ['-D', h.data, '-A', 'trust', '-U', 'postgres', '--no-locale']);
    run('pg_ctl', ['-D', h.data, '-l', path.join(h.root, 'log'), '-o', `-F -k ${h.socket} -c listen_addresses= -p ${h.port}`, '-w', 'start']);
    started = true; await db.connect(); await other.connect();
    await db.query(`
      CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
      CREATE SCHEMA auth;
      CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql AS $$ SELECT current_setting('request.jwt.claim.role',true) $$;
      CREATE TABLE tenant(id uuid PRIMARY KEY);
      CREATE TABLE member(id uuid PRIMARY KEY,tenant_id uuid REFERENCES tenant(id));
      CREATE TABLE event(id uuid PRIMARY KEY,tenant_id uuid REFERENCES tenant(id),title text,is_complex boolean DEFAULT false);
      CREATE TABLE complex_event(id uuid PRIMARY KEY,tenant_id uuid REFERENCES tenant(id),title text);
      CREATE TABLE booking(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),tenant_id uuid,event_id uuid,status text,attendee_email text);
      CREATE TABLE complex_event_booking(LIKE booking INCLUDING ALL);
      CREATE TABLE session(sid text PRIMARY KEY,sess json NOT NULL,expire timestamptz NOT NULL);
      CREATE TABLE role(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),tenant_id uuid,name text,excluded_features text[]);
      CREATE TABLE role_access_item(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),item_key text,item_type text,
        parent_id uuid,label text,display_order integer,is_active boolean);
      INSERT INTO role_access_item(item_key,item_type,is_active) VALUES('events','module',true);
      GRANT USAGE ON SCHEMA public,auth TO anon,authenticated,service_role;
    `);
    await db.query('INSERT INTO tenant VALUES($1),($2)', [T, T2]);
    await db.query('INSERT INTO member VALUES($1,$2),($3,$2)', [M, T, M2]);
    await db.query('INSERT INTO event(id,tenant_id,title) VALUES($1,$2,$3),($4,$5,$3)', [E, T, 'Synthetic event', E2, T2]);
    await db.query('INSERT INTO complex_event VALUES($1,$2,$3)', [E, T, 'Synthetic complex event']);
    await db.query("INSERT INTO role(tenant_id,name,excluded_features) VALUES($1,'Super Admin','{}')", [T]);
    await db.query("INSERT INTO session VALUES($1,$2,now()+interval '1 day'),($3,$4,now()+interval '1 day')",
      [sid, JSON.stringify({ authMethod: 'bearer', tenantId: T, memberId: M }),
        sid2, JSON.stringify({ authMethod: 'bearer', tenantId: T, memberId: M2 })]);
    await db.query(`INSERT INTO booking(tenant_id,event_id,status,attendee_email) VALUES
      ($1,$2,'confirmed',' Delegate@Example.invalid '),($1,$2,'confirmed','delegate@example.invalid'),
      ($1,$2,'cancelled','cancelled@example.invalid'),($1,$2,'pending','pending@example.invalid'),
      ($3,$4,'confirmed','delegate@example.invalid')`, [T, E, T2, E2]);
    await db.query("INSERT INTO complex_event_booking(tenant_id,event_id,status,attendee_email) VALUES($1,$2,'confirmed','delegate@example.invalid')", [T, E]);
    await db.query(readFileSync(new URL('./202712250001_event_announcements.sql', import.meta.url), 'utf8'));
    await db.query("SET request.jwt.claim.role='service_role'");
    await other.query("SET request.jwt.claim.role='service_role'");
    const call = async (action, data = {}, { tenant = T, user = M, email = 'delegate@example.invalid', session = sid, client = db } = {}) =>
      (await client.query('SELECT event_announcement_store($1,$2,$3,$4,$5,$6,$7) result',
        [action, tenant, user, user, email, digest(session), { appEnvironment: 'development', applicationId: APP, ...data }])).rows[0].result;
    const work = async (action, data = {}) => (await db.query('SELECT event_announcement_worker_store($1,$2,$3,$4) result',
      [action, 'development', APP, data])).rows[0].result;
    const publication = () => ({ eventType: 'simple', eventId: E, title: 'Venue information', body: 'Registration is open.', publicationId: randomUUID() });
    const publish = async fields => {
      const audience = await call('preview', fields);
      return call('publish', { ...fields, audienceFingerprint: audience.fingerprint });
    };
    const installation = randomUUID(), token = 'ExpoPushToken[synthetic-device-token-001]';
    const register = (revision, extra = {}, actor) => call('register-device',
      { installationId: installation, deviceRevision: revision, platform: 'ios', expoPushToken: token, ...extra }, actor);
    assert.equal((await call('ready')).ready, true);
    assert.equal((await call('ready')).pushWorkerReady, false);
    assert.equal((await db.query("SELECT excluded_features @> ARRAY['events.announcements'] denied FROM role")).rows[0].denied, true);
    await db.query("INSERT INTO role(tenant_id,name,excluded_features) VALUES($1,'New role','{}')", [T]);
    assert.equal((await db.query("SELECT count(*)::int n FROM role WHERE excluded_features @> ARRAY['events.announcements']")).rows[0].n, 2);
    assert.deepEqual(await call('device', { installationId: installation }), { pushEnabled: false });
    // Real API -> disposable SQL resolver -> publication -> own inbox/read,
    // before any device exists. Nothing reaches a hosted database or provider.
    await db.query(`INSERT INTO complex_event_booking(tenant_id,event_id,status,attendee_email) VALUES
      ($1,$2,'confirmed',' Delegate@Example.invalid '),
      ($1,$2,'confirmed',''),($1,$2,'confirmed',NULL),
      ($1,$2,'pending','pending@example.invalid'),($1,$2,'cancelled','cancelled@example.invalid'),
      ($3,$2,'confirmed','foreign@example.invalid')`, [T, E, T2]);
    await db.query('INSERT INTO complex_event VALUES($1,$2,$3)', [E2, T, 'Empty complex fixture']);
    const actor = { scope: { tenantId: T, userId: M }, memberId: M, email: 'delegate@example.invalid',
      viewer: {}, sessionHash: digest(sid), canSend: true };
    const adapter = { rpc: async (_name, args) => {
      const result = await db.query('SELECT event_announcement_store($1,$2,$3,$4,$5,$6,$7) result',
        [args.p_action, args.p_tenant, args.p_user, args.p_member, args.p_email, args.p_session_hash, args.p_data]);
      return { data: result.rows[0].result, error: null };
    } };
    const request = async (mobile, method, input, identity = actor) => {
      const res = { setHeader() {}, status(code) { this.code = code; return this; }, json(value) { this.body = value; } };
      await createAnnouncementsHandler({ mobile, db: adapter, identity: async () => identity,
        env: { SESSION_SECRET: 'synthetic-isolated-signing-key' } })({
        method, headers: { 'content-type': 'application/json' }, ...(method === 'GET' ? { query: input } : { body: input }),
      }, res);
      assert.equal(res.code, 200);
      return res.body.data;
    };
    for (const eventType of ['simple', 'complex']) {
      const draft = { ...publication(), eventType };
      const preview = await request(false, 'POST', { action: 'preview', ...draft });
      assert.equal(preview.eligibleDelegates, 1, 'confirmed normalized attendee only; no devices, duplicates, blank, cancelled, pending or foreign rows');
      assert.equal(preview.optedInDevices, 0);
      const sent = await request(false, 'POST', { action: 'publish', ...draft, previewKey: preview.previewKey });
      assert.equal(sent.counts.eligibleDelegates, 1);
      assert.equal(sent.counts.queued, 0);
      const own = await request(true, 'GET', { action: 'list' });
      assert.equal(own.items[0].id, sent.announcementId);
      assert.equal(own.unreadCount, 1);
      assert.equal((await request(true, 'GET', { action: 'list' },
        { ...actor, email: 'purchaser-only@example.invalid' })).items.length, 0);
      await request(true, 'POST', { action: 'read', announcementId: sent.announcementId });
      assert.equal((await request(true, 'GET', { action: 'list' })).unreadCount, 0);
      await db.query('DELETE FROM event_announcement WHERE id=$1', [sent.announcementId]);
    }
    const empty = await request(false, 'POST', { action: 'preview', ...publication(), eventType: 'complex', eventId: E2 });
    assert.equal(empty.eligibleDelegates, 0);
    assert.equal(empty.optedInDevices, 0);
    assert.deepEqual(await register(1), { pushEnabled: true });
    assert.deepEqual(await register(1), { pushEnabled: true });
    await assert.rejects(register(1, { expoPushToken: 'ExpoPushToken[another-synthetic-token]' }), { code: 'PT409' });
    const fields = publication(), audience = await call('preview', fields);
    assert.equal(audience.eligibleDelegates, 1, 'dedupe confirmed attendee identity, excluding cancelled/pending and other tenant');
    assert.equal(audience.optedInDevices, 1);
    await assert.rejects(call('publish', { ...fields, audienceFingerprint: 'stale' }), { code: 'PT409' });
    const concurrent = await Promise.all([call('publish', { ...fields, audienceFingerprint: audience.fingerprint }),
      call('publish', { ...fields, audienceFingerprint: audience.fingerprint }, { client: other })]);
    const sent = concurrent[0];
    assert.equal(concurrent[0].announcementId, concurrent[1].announcementId);
    assert.equal(concurrent.filter(x => x.replayed === false).length, 1, 'two independent connections publish exactly once');
    assert.equal(sent.counts.queued, 1);
    assert.equal((await call('publish', fields)).announcementId, sent.announcementId, 'exact retries resolve before preview requirements');
    await assert.rejects(call('replay', { ...fields, title: 'Changed' }), { code: 'PT409' });
    assert.equal((await db.query('SELECT count(*)::int n FROM event_announcement_delivery')).rows[0].n, 1);
    const first = await call('list');
    assert.equal(first.unreadCount, 1); assert.equal(first.items[0].isRead, false);
    assert.equal((await call('detail', { announcementId: sent.announcementId })).announcement.isRead, false);
    await call('read', { announcementId: sent.announcementId });
    await call('read', { announcementId: sent.announcementId });
    assert.equal((await call('list')).unreadCount, 0);
    assert.equal((await call('list', {}, { email: 'purchaser-only@example.invalid' })).items.length, 0);
    assert.equal((await call('list', {}, { tenant: T2 })).items.length, 0);
    await assert.rejects(call('detail', { announcementId: sent.announcementId }, { tenant: T2 }), { code: 'P0002' });
    const claims = await work('claim');
    assert.equal(claims.length, 1);
    assert.deepEqual(await work('claim'), [], 'concurrent subsequent claims cannot pick a claimed delivery');
    assert.equal((await work('context', claims[0])).announcementId, sent.announcementId);
    await work('complete', { ...claims[0], status: 'accepted', ticketId: randomUUID() });
    assert.equal((await call('history', { eventType: 'simple', eventId: E })).items[0].counts.accepted, 1);
    await db.query("UPDATE event_announcement_delivery SET claimed_at=now()-interval '16 minutes'");
    const receipts = await work('receipts'); assert.equal(receipts.length, 1);
    await work('receipt', { ...receipts[0], receiptStatus: 'error', errorCode: 'DeviceNotRegistered' });
    assert.deepEqual(await call('device', { installationId: installation }), { pushEnabled: false });
    await assert.rejects(register(1), { code: 'PT409' });
    assert.deepEqual(await register(2), { pushEnabled: true });
    await assert.rejects(register(1), { code: 'PT409' });
    assert.deepEqual(await register(3, {}, { user: M2, session: sid2, email: 'other@example.invalid' }), { pushEnabled: true });
    assert.deepEqual(await call('device', { installationId: installation }), { pushEnabled: false });
    await assert.rejects(call('unregister-device', { installationId: installation, deviceRevision: 4 }), { code: 'PT409' });
    await register(4);
    const uncertain = await publish(publication());
    const uncertainClaim = (await work('claim'))[0];
    await db.query("UPDATE event_announcement_delivery SET claimed_at=now()-interval '6 minutes' WHERE id=$1", [uncertainClaim.id]);
    assert.deepEqual(await work('claim'), []);
    assert.equal((await call('history', { eventType: 'simple', eventId: E })).items.find(a => a.id === uncertain.announcementId).counts.unknown, 1);
    for (let i = 0; i < 23; i++) await publish({ ...publication(), eventType: 'complex' });
    const page = await call('list'); assert.equal(page.items.length, 21);
    const last = page.items.at(-1);
    const rest = await call('list', { beforeAt: last.publishedAt, beforeId: last.id });
    assert.equal(new Set([...page.items, ...rest.items].map(a => a.id)).size, 25);
    const oldClaim = (await work('claim'))[0], oldTicket = randomUUID();
    await work('complete', { ...oldClaim, status: 'accepted', ticketId: oldTicket });
    await register(5, { expoPushToken: 'ExpoPushToken[synthetic-rotated-token]' });
    const fresh = await publish({ ...publication(), eventType: 'complex' });
    await work('receipt-batch', { receipts: [{ id: oldClaim.id, ticketId: oldTicket, receiptStatus: 'error', errorCode: 'DeviceNotRegistered' }] });
    assert.deepEqual(await call('device', { installationId: installation }), { pushEnabled: true }, 'old receipt cannot revoke a rotated token');
    assert.equal((await call('history', { eventType: 'complex', eventId: E })).items.find(a => a.id === fresh.announcementId).counts.queued, 1,
      'old receipt cannot cancel the new revision jobs');
    await work('heartbeat');
    assert.equal((await call('ready')).pushWorkerReady, true);
    assert.equal((await call('ready', { applicationId: randomUUID() })).pushWorkerReady, false);
    await db.query("UPDATE booking SET status='cancelled' WHERE tenant_id=$1 AND event_id=$2", [T, E]);
    await assert.rejects(call('detail', { announcementId: sent.announcementId }), { code: 'P0002' });
    const inFlight = (await work('claim'))[0], lateTicket = randomUUID();
    await db.query('DELETE FROM session WHERE sid=$1', [sid]);
    await work('complete', { ...inFlight, status: 'accepted', ticketId: lateTicket });
    const afterLogout = (await db.query('SELECT status,submission_status FROM event_announcement_delivery WHERE id=$1', [inFlight.id])).rows[0];
    assert.deepEqual(afterLogout, { status: 'cancelled', submission_status: 'accepted' }, 'retain truthful late provider evidence without reopening a revoked delivery');
    assert.deepEqual(await call('device', { installationId: installation }), { pushEnabled: false });
    const tombstone = (await db.query('SELECT revision,active,token FROM event_announcement_device WHERE installation_id=$1', [installation])).rows[0];
    assert.deepEqual(tombstone, { revision: '5', active: false, token: null });
    await assert.rejects(register(6), { code: '42501' });
    await db.query('DELETE FROM member WHERE id=$1', [M]);
    assert.equal((await db.query('SELECT count(*)::int n FROM event_announcement_device WHERE installation_id=$1', [installation])).rows[0].n, 1,
      'deleting the member preserves revision tombstones');
    const grants = (await db.query(`SELECT has_function_privilege('anon',
      'event_announcement_store(text,uuid,text,uuid,text,text,jsonb)','execute') anon,
      has_function_privilege('service_role','event_announcement_store(text,uuid,text,uuid,text,text,jsonb)','execute') service,
      has_table_privilege('service_role','event_announcement_device','select') direct`)).rows[0];
    assert.deepEqual(grants, { anon: false, service: true, direct: false });
    await db.query('SET ROLE service_role');
    assert.equal((await call('ready')).ready, true, 'actual application role can use service-only RPCs through RLS');
    await db.query('RESET ROLE');
    await db.query("SET request.jwt.claim.role='authenticated'");
    await assert.rejects(call('ready'), { code: '42501' });
  } finally {
    await db.end().catch(() => {});
    await other.end().catch(() => {});
    if (started) spawnSync('pg_ctl', ['-D', h.data, '-m', 'immediate', '-w', 'stop'], { stdio: 'ignore' });
    await h.cleanup();
  }
});

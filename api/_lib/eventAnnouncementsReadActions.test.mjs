import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { createAnnouncementsHandler } from './eventAnnouncementsApi.js';

const TENANT_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '22222222-2222-4222-8222-222222222222';
const EVENT_ID = '33333333-3333-4333-8333-333333333333';
const ANN_1 = '44444444-4444-4444-8444-444444444441';
const ANN_2 = '44444444-4444-4444-8444-444444444442';
const ANN_3 = '44444444-4444-4444-8444-444444444443';
const MISSING_ANN = '44444444-4444-4444-8444-444444444499';

const env = { SESSION_SECRET: 'synthetic-read-actions-test-secret' };

const mobileIdentity = {
  scope: { tenantId: TENANT_ID, userId: USER_ID },
  session: { id: 'sess-mob', data: { tenantId: TENANT_ID, authMethod: 'bearer' } },
  memberId: USER_ID,
  viewer: { tenantId: TENANT_ID, email: 'delegate@example.invalid' },
  canSend: false,
  sessionHash: 'hash-mob',
  email: 'delegate@example.invalid',
  publisher: `member_${USER_ID}`,
};

function mockRes() {
  const headers = {};
  let statusCode = 200;
  let body = null;
  return {
    setHeader(k, v) { headers[k] = v; },
    status(c) { statusCode = c; return this; },
    json(p) { body = p; return this; },
    get result() { return { statusCode, headers, body }; },
  };
}

function createStatefulDb({ readActionsV1 = true, richContentV1 = true, announcements = null } = {}) {
  const rows = announcements || [
    { id: ANN_3, eventId: EVENT_ID, eventType: 'complex', eventTitle: 'Spring Meeting', title: 'Third', body: 'Body 3', publishedAt: '2026-12-17T12:00:00.000Z', coverImage: null, links: [], attachments: [] },
    { id: ANN_2, eventId: EVENT_ID, eventType: 'complex', eventTitle: 'Spring Meeting', title: 'Second', body: 'Body 2', publishedAt: '2026-12-17T11:00:00.000Z', coverImage: null, links: [], attachments: [] },
    { id: ANN_1, eventId: EVENT_ID, eventType: 'complex', eventTitle: 'Spring Meeting', title: 'First', body: 'Body 1', publishedAt: '2026-12-17T10:00:00.000Z', coverImage: null, links: [], attachments: [] },
  ];
  const readReceipts = new Set([`${ANN_2}:${USER_ID}`]);
  const calls = [];

  const db = {
    calls,
    readReceipts,
    from() {
      return {
        select() { return this; },
        eq() { return this; },
        maybeSingle: async () => ({ data: null, error: null }),
      };
    },
    async rpc(name, params) {
      assert.equal(name, 'event_announcement_store');
      calls.push(params);
      const { p_action: action, p_user: user, p_data: data } = params;
      if (action === 'ready') {
        return { data: { ready: true, richContentV1, readActionsV1, pushWorkerReady: false }, error: null };
      }
      if (action === 'list') {
        const unreadOnly = data?.unreadOnly === true;
        let filtered = rows.filter((r) => !unreadOnly || !readReceipts.has(`${r.id}:${user}`));
        if (data?.beforeAt && data?.beforeId) {
          filtered = filtered.filter((r) => r.publishedAt < data.beforeAt || (r.publishedAt === data.beforeAt && r.id < data.beforeId));
        }
        const items = filtered.slice(0, 21).map((r) => ({ ...r, isRead: readReceipts.has(`${r.id}:${user}`) }));
        const unreadCount = rows.filter((r) => !readReceipts.has(`${r.id}:${user}`)).length;
        return { data: { items, unreadCount }, error: null };
      }
      if (action === 'read') {
        const found = rows.find((r) => r.id === data.announcementId);
        if (!found) return { data: null, error: { code: 'P0002', message: 'Announcement not found' } };
        readReceipts.add(`${found.id}:${user}`);
        return { data: { announcementId: found.id, isRead: true }, error: null };
      }
      if (action === 'unread') {
        const found = rows.find((r) => r.id === data.announcementId);
        if (!found) return { data: null, error: { code: 'P0002', message: 'Announcement not found' } };
        readReceipts.delete(`${found.id}:${user}`);
        const unreadCount = rows.filter((r) => !readReceipts.has(`${r.id}:${user}`)).length;
        return { data: { announcementId: found.id, isRead: false, unreadCount }, error: null };
      }
      if (action === 'read-all') {
        let markedCount = 0;
        for (const r of rows) {
          const key = `${r.id}:${user}`;
          if (!readReceipts.has(key)) {
            readReceipts.add(key);
            markedCount += 1;
          }
        }
        const unreadCount = rows.filter((r) => !readReceipts.has(`${r.id}:${user}`)).length;
        return { data: { markedCount, unreadCount }, error: null };
      }
      return { data: null, error: { code: '22023', message: 'Unknown announcement action' } };
    },
  };
  return db;
}

async function callHandler(handler, { method = 'GET', query, body } = {}) {
  const res = mockRes();
  await handler(
    {
      method,
      headers: { 'content-type': 'application/json' },
      ...(method === 'GET' ? { query } : { body }),
    },
    res,
  );
  return res.result;
}

test('capabilities exposes announcementReadActionsV1 only when DB ready reports readActionsV1: true', async () => {
  const readyDb = createStatefulDb({ readActionsV1: true });
  const readyHandler = createAnnouncementsHandler({ mobile: true, db: readyDb, env, identity: async () => mobileIdentity });
  const resReady = await callHandler(readyHandler, { query: { action: 'capabilities' } });
  assert.equal(resReady.statusCode, 200);
  assert.equal(resReady.body.data.eventAnnouncementsV1, true);
  assert.equal(resReady.body.data.announcementRichContentV1, true);
  assert.equal(resReady.body.data.announcementReadActionsV1, true);
  assert.deepEqual(resReady.body.data.scope, mobileIdentity.scope);
  assert.equal(resReady.headers['Cache-Control'], 'private, no-store, must-revalidate');
  assert.equal(resReady.headers.Vary, 'Cookie, Authorization, Host');

  const notReadyDb = createStatefulDb({ readActionsV1: false });
  const notReadyHandler = createAnnouncementsHandler({ mobile: true, db: notReadyDb, env, identity: async () => mobileIdentity });
  const resNotReady = await callHandler(notReadyHandler, { query: { action: 'capabilities' } });
  assert.equal(resNotReady.statusCode, 200);
  assert.equal(resNotReady.body.data.eventAnnouncementsV1, true);
  assert.equal(resNotReady.body.data.announcementReadActionsV1, false);
});

test('list with unreadOnly=true filters unread items, paginates within unread set, and binds cursor mode', async () => {
  const db = createStatefulDb({ readActionsV1: true });
  const handler = createAnnouncementsHandler({ mobile: true, db, env, identity: async () => mobileIdentity, now: () => 10_000 });

  // Page 1 with limit=1 & unreadOnly=true returns ANN_3 (unread) and total unreadCount=2 (ANN_3, ANN_1)
  const page1 = await callHandler(handler, { query: { action: 'list', limit: '1', unreadOnly: 'true' } });
  assert.equal(page1.statusCode, 200);
  assert.deepEqual(page1.body.data.scope, mobileIdentity.scope);
  assert.equal(page1.body.data.unreadCount, 2);
  assert.deepEqual(page1.body.data.items.map((i) => i.id), [ANN_3]);
  assert.equal(page1.body.data.items[0].isRead, false);
  assert.ok(page1.body.data.nextCursor);
  assert.equal(db.calls.at(-1).p_data.unreadOnly, true);

  // Page 2 with unread cursor returns ANN_1 and null nextCursor
  const page2 = await callHandler(handler, {
    query: { action: 'list', limit: '1', unreadOnly: 'true', cursor: page1.body.data.nextCursor },
  });
  assert.equal(page2.statusCode, 200);
  assert.equal(page2.body.data.unreadCount, 2);
  assert.deepEqual(page2.body.data.items.map((i) => i.id), [ANN_1]);
  assert.equal(page2.body.data.nextCursor, null);

  // Replaying an unread-only cursor against unfiltered list is rejected with 400
  const crossFilter = await callHandler(handler, {
    query: { action: 'list', limit: '1', cursor: page1.body.data.nextCursor },
  });
  assert.equal(crossFilter.statusCode, 400);

  // Unfiltered list still returns all 3 items (including read ANN_2) and does not pass unreadOnly
  const all = await callHandler(handler, { query: { action: 'list', unreadOnly: 'false' } });
  assert.equal(all.statusCode, 200);
  assert.deepEqual(all.body.data.items.map((i) => i.id), [ANN_3, ANN_2, ANN_1]);
  assert.equal(all.body.data.unreadCount, 2);
  assert.equal('unreadOnly' in db.calls.at(-1).p_data, false);

  // Invalid unreadOnly values return 400
  for (const badVal of ['1', '0', 'yes', 'maybe']) {
    const bad = await callHandler(handler, { query: { action: 'list', unreadOnly: badVal } });
    assert.equal(bad.statusCode, 400);
    assert.equal(bad.body.code, 'INVALID_UNREAD_ONLY');
  }
});

test('POST action=unread deletes receipt idempotently, updates unreadCount, enforces eligibility and ignores client scope', async () => {
  const db = createStatefulDb({ readActionsV1: true });
  const handler = createAnnouncementsHandler({ mobile: true, db, env, identity: async () => mobileIdentity });

  // ANN_2 starts read; marking unread brings unreadCount from 2 -> 3
  const res1 = await callHandler(handler, {
    method: 'POST',
    body: { action: 'unread', announcementId: ANN_2, tenantId: randomUUID(), userId: 'attacker' },
  });
  assert.equal(res1.statusCode, 200);
  assert.deepEqual(res1.body.data, {
    announcementId: ANN_2,
    isRead: false,
    unreadCount: 3,
    scope: mobileIdentity.scope,
  });
  assert.equal(res1.headers['Cache-Control'], 'private, no-store, must-revalidate');
  assert.equal(res1.headers.Vary, 'Cookie, Authorization, Host');
  assert.equal(db.calls.at(-1).p_tenant, TENANT_ID);
  assert.equal(db.calls.at(-1).p_user, USER_ID);

  // Idempotent: calling unread again on already-unread ANN_2 still returns 200 with unreadCount=3
  const res2 = await callHandler(handler, {
    method: 'POST',
    body: { action: 'unread', announcementId: ANN_2 },
  });
  assert.equal(res2.statusCode, 200);
  assert.deepEqual(res2.body.data, {
    announcementId: ANN_2,
    isRead: false,
    unreadCount: 3,
    scope: mobileIdentity.scope,
  });

  // Ineligible / missing announcement returns 404
  const notFound = await callHandler(handler, {
    method: 'POST',
    body: { action: 'unread', announcementId: MISSING_ANN },
  });
  assert.equal(notFound.statusCode, 404);
  assert.equal(notFound.body.code, 'ANNOUNCEMENT_NOT_FOUND');

  // Invalid UUID returns 400
  const invalid = await callHandler(handler, {
    method: 'POST',
    body: { action: 'unread', announcementId: 'not-a-uuid' },
  });
  assert.equal(invalid.statusCode, 400);
  assert.equal(invalid.body.code, 'INVALID_ID');
});

test('POST action=read-all marks all eligible unread announcements idempotently and returns markedCount + unreadCount', async () => {
  const db = createStatefulDb({ readActionsV1: true });
  const handler = createAnnouncementsHandler({ mobile: true, db, env, identity: async () => mobileIdentity });

  // Initially 2 unread (ANN_3, ANN_1)
  const first = await callHandler(handler, { method: 'POST', body: { action: 'read-all' } });
  assert.equal(first.statusCode, 200);
  assert.deepEqual(first.body.data, {
    markedCount: 2,
    unreadCount: 0,
    scope: mobileIdentity.scope,
  });
  assert.equal(first.headers['Cache-Control'], 'private, no-store, must-revalidate');
  assert.equal(first.headers.Vary, 'Cookie, Authorization, Host');

  // Idempotent second call marks 0 and remains unreadCount: 0
  const second = await callHandler(handler, { method: 'POST', body: { action: 'read-all' } });
  assert.equal(second.statusCode, 200);
  assert.deepEqual(second.body.data, {
    markedCount: 0,
    unreadCount: 0,
    scope: mobileIdentity.scope,
  });

  // unreadOnly list now returns empty items and unreadCount: 0
  const unreadList = await callHandler(handler, { query: { action: 'list', unreadOnly: 'true' } });
  assert.equal(unreadList.statusCode, 200);
  assert.deepEqual(unreadList.body.data.items, []);
  assert.equal(unreadList.body.data.unreadCount, 0);
});

test('read actions fail closed with 503 when migration is not installed, and enforce auth/method/endpoint boundaries', async () => {
  const notReadyDb = createStatefulDb({ readActionsV1: false });
  const notReadyHandler = createAnnouncementsHandler({ mobile: true, db: notReadyDb, env, identity: async () => mobileIdentity });

  assert.equal((await callHandler(notReadyHandler, { query: { action: 'list', unreadOnly: 'true' } })).statusCode, 503);
  assert.equal((await callHandler(notReadyHandler, { method: 'POST', body: { action: 'unread', announcementId: ANN_1 } })).statusCode, 503);
  assert.equal((await callHandler(notReadyHandler, { method: 'POST', body: { action: 'read-all' } })).statusCode, 503);
  // Existing unfiltered list still works before migration is installed
  assert.equal((await callHandler(notReadyHandler, { query: { action: 'list' } })).statusCode, 200);

  // Missing conference viewer -> 403
  const readyDb = createStatefulDb({ readActionsV1: true });
  const noViewerHandler = createAnnouncementsHandler({
    mobile: true,
    db: readyDb,
    env,
    identity: async () => ({ ...mobileIdentity, viewer: null }),
  });
  assert.equal((await callHandler(noViewerHandler, { method: 'POST', body: { action: 'unread', announcementId: ANN_1 } })).statusCode, 403);
  assert.equal((await callHandler(noViewerHandler, { method: 'POST', body: { action: 'read-all' } })).statusCode, 403);

  // Wrong HTTP method or staff endpoint -> 400
  const readyHandler = createAnnouncementsHandler({ mobile: true, db: readyDb, env, identity: async () => mobileIdentity });
  assert.equal((await callHandler(readyHandler, { method: 'GET', query: { action: 'unread', announcementId: ANN_1 } })).statusCode, 400);
  assert.equal((await callHandler(readyHandler, { method: 'GET', query: { action: 'read-all' } })).statusCode, 400);

  const staffHandler = createAnnouncementsHandler({
    mobile: false,
    db: readyDb,
    env,
    identity: async () => ({ ...mobileIdentity, canSend: true }),
  });
  assert.equal((await callHandler(staffHandler, { method: 'POST', body: { action: 'unread', announcementId: ANN_1 } })).statusCode, 400);
  assert.equal((await callHandler(staffHandler, { method: 'POST', body: { action: 'read-all' } })).statusCode, 400);
});

test('migration 202801150007_event_announcement_read_actions.sql defines index, RPC actions, and service-only grants', () => {
  const sql = readFileSync('supabase/migrations/202801150007_event_announcement_read_actions.sql', 'utf8');
  assert.match(sql, /CREATE INDEX IF NOT EXISTS event_announcement_read_user_announcement\s+ON public\.event_announcement_read\(user_id, announcement_id\)/);
  assert.match(sql, /'readActionsV1', true/);
  assert.match(sql, /'richContentV1', true/);
  assert.match(sql, /IF p_action = 'unread' THEN/);
  assert.match(sql, /IF p_action = 'read-all' THEN/);
  assert.match(sql, /DELETE FROM public\.event_announcement_read/);
  assert.match(sql, /ON CONFLICT DO NOTHING/);
  assert.match(sql, /SECURITY DEFINER SET search_path = pg_catalog, public/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.event_announcement_store\(.*\) FROM PUBLIC, anon, authenticated/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.event_announcement_store\(.*\) TO service_role/);
  assert.match(sql, /NOTIFY pgrst, 'reload schema'/);
});

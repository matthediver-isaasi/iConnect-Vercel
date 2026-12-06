import test from 'node:test';
import assert from 'node:assert/strict';
import { createAnnouncementInbox, ANNOUNCEMENT_POLL_INTERVAL_MS } from './announcementInbox.js';

const scope = { tenantId: 'tenant-example', userId: 'user-example' };
const wrap = data => ({ data: { scope, ...data } });
const capabilities = () => wrap({ eventAnnouncementsV1: true, pushRegistrationV1: false });
const item = { id: 'announcement-example', title: 'Synthetic notice', body: 'Synthetic content', isRead: false };
const feed = () => wrap({ items: [item], unreadCount: 5, nextCursor: 'opaque-cursor' });
function fixture(request) {
  const calls = [], updates = [], timers = new Map();
  let id = 0;
  const inbox = createAnnouncementInbox({
    scope, onChange: s => updates.push(s),
    request: async input => {
      calls.push(input);
      return request ? request(input) : input.path.includes('capabilities') ? capabilities() : feed();
    },
    setTimer(fn, ms) { const key = ++id; timers.set(key, { fn, ms }); return key; },
    clearTimer(key) { timers.delete(key); },
  });
  return { inbox, calls, updates, timers };
}
const deferred = () => {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
};

test('foreground inbox loads without push, device registration or native notification permissions', async () => {
  const f = fixture();
  assert.equal(f.inbox.snapshot().unreadCount, null);
  await f.inbox.setActive(true);
  assert.equal(f.inbox.snapshot().status, 'ready');
  assert.equal(f.inbox.snapshot().unreadCount, 5, 'use global server count, not unread rows on this page');
  assert.equal(f.inbox.snapshot().nextCursor, 'opaque-cursor');
  assert.deepEqual(f.calls.map(c => c.path), [
    '/api/mobile/announcements?action=capabilities', '/api/mobile/announcements?action=list&limit=20',
  ]);
  assert.ok(f.calls.every(c => c.method === 'GET'));
  assert.equal(f.timers.size, 1);
  assert.equal([...f.timers.values()][0].ms, ANNOUNCEMENT_POLL_INTERVAL_MS);
  f.inbox.dispose();
});

test('inactive app does not fetch; pause cancels timers and resume refreshes immediately', async () => {
  const f = fixture();
  await f.inbox.refresh();
  assert.equal(f.calls.length, 0);
  await f.inbox.setActive(true);
  await f.inbox.setActive(true);
  assert.equal(f.calls.length, 2, 'duplicate lifecycle notifications are no-ops');
  await f.inbox.setActive(false);
  assert.equal(f.timers.size, 0);
  await f.inbox.refresh();
  assert.equal(f.calls.length, 2);
  await f.inbox.setActive(true);
  assert.equal(f.calls.length, 4);
  f.inbox.dispose();
});

test('poll refreshes the first page; repeated manual refreshes share one in-flight request', async () => {
  const wait = deferred();
  let delay = false;
  const f = fixture(input => delay ? wait.promise
    : input.path.includes('capabilities') ? capabilities() : feed());
  await f.inbox.setActive(true);
  delay = true;
  const timer = [...f.timers.entries()][0];
  f.timers.delete(timer[0]);
  timer[1].fn();
  const one = f.inbox.refresh(), two = f.inbox.refresh();
  assert.equal(f.calls.length, 3);
  delay = false;
  wait.resolve(capabilities());
  await Promise.all([one, two]);
  assert.equal(f.calls.length, 4);
  assert.equal(f.timers.size, 1);
  f.inbox.dispose();
});

test('temporary failures preserve the inbox and unread count, and schedule recovery', async () => {
  let broken = false;
  const f = fixture(input => {
    if (broken) throw Object.assign(new Error('Do not expose this provider message'), { status: 503 });
    return input.path.includes('capabilities') ? capabilities() : feed();
  });
  await f.inbox.setActive(true);
  broken = true;
  await f.inbox.refresh();
  assert.equal(f.inbox.snapshot().status, 'error');
  assert.equal(f.inbox.snapshot().items.length, 1);
  assert.equal(f.inbox.snapshot().unreadCount, 5);
  assert.equal(JSON.stringify(f.inbox.snapshot()).includes('provider message'), false);
  assert.equal(f.timers.size, 1);
  broken = false;
  await f.inbox.refresh();
  assert.equal(f.inbox.snapshot().status, 'ready');
  f.inbox.dispose();
});

for (const status of [401, 403, 404, 405, 501]) test(`access response ${status} clears private content and stops polling`, async () => {
  let revoked = false;
  const f = fixture(input => {
    if (revoked) throw Object.assign(new Error('Denied'), { status });
    return input.path.includes('capabilities') ? capabilities() : feed();
  });
  await f.inbox.setActive(true);
  revoked = true;
  await f.inbox.refresh();
  assert.equal(f.inbox.snapshot().status, status === 401 ? 'signed_out' : status === 403 ? 'forbidden' : 'unsupported');
  assert.equal(f.inbox.snapshot().items.length, 0);
  assert.equal(f.inbox.snapshot().unreadCount, null);
  assert.equal(f.timers.size, 0);
  f.inbox.dispose();
});

for (const value of [false, undefined, 'true', 1]) test(`inbox capability ${String(value)} is not literal readiness`, async () => {
  const f = fixture(() => wrap({ eventAnnouncementsV1: value, pushRegistrationV1: true }));
  await f.inbox.setActive(true);
  assert.equal(f.inbox.snapshot().status, 'unsupported');
  assert.equal(f.calls.length, 1);
  assert.equal(f.timers.size, 0);
  f.inbox.dispose();
});

test('wrong-scope responses never display and clear old private content', async () => {
  let wrong = false;
  const f = fixture(input => {
    const response = input.path.includes('capabilities') ? capabilities() : feed();
    return wrong ? { data: { ...response.data, scope: { ...scope, userId: 'other-user' } } } : response;
  });
  await f.inbox.setActive(true);
  wrong = true;
  await f.inbox.refresh();
  assert.equal(f.inbox.snapshot().status, 'forbidden');
  assert.equal(f.inbox.snapshot().items.length, 0);
  assert.equal(f.timers.size, 0);
  f.inbox.dispose();
});

test('backgrounding aborts requests and ignores late responses, even if the adapter ignores abort', async () => {
  const wait = deferred();
  const f = fixture(() => wait.promise);
  const loading = f.inbox.setActive(true);
  await f.inbox.setActive(false);
  assert.equal(f.calls[0].signal.aborted, true);
  wait.resolve(capabilities());
  await loading;
  assert.equal(f.calls.length, 1);
  assert.equal(f.inbox.snapshot().unreadCount, null);
  assert.equal(f.timers.size, 0);
  f.inbox.dispose();
});

test('disposing on logout clears data and fences late requests from replacement sessions', async () => {
  const wait = deferred();
  let delayed = false;
  const f = fixture(input => delayed ? wait.promise
    : input.path.includes('capabilities') ? capabilities() : feed());
  await f.inbox.setActive(true);
  delayed = true;
  const loading = f.inbox.refresh();
  f.inbox.dispose();
  wait.resolve(feed());
  await loading;
  assert.equal(f.inbox.snapshot().status, 'idle');
  assert.deepEqual(f.inbox.snapshot().items, []);
  assert.equal(f.timers.size, 0);
  await f.inbox.setActive(true);
  assert.equal(f.calls.length, 3);
});

test('only a successful, valid empty feed is an empty inbox', async () => {
  const f = fixture(input => input.path.includes('capabilities') ? capabilities()
    : wrap({ items: [], unreadCount: 0, nextCursor: null }));
  await f.inbox.setActive(true);
  assert.equal(f.inbox.snapshot().status, 'ready');
  assert.equal(f.inbox.snapshot().unreadCount, 0);
  f.inbox.dispose();
});

test('malformed feeds are errors, not zero announcements', async () => {
  const f = fixture(input => input.path.includes('capabilities') ? capabilities() : wrap({ items: [] }));
  await f.inbox.setActive(true);
  assert.equal(f.inbox.snapshot().status, 'error');
  assert.equal(f.inbox.snapshot().unreadCount, null);
  f.inbox.dispose();
});

test('bad scope or aggressive polling is rejected before any requests', () => {
  assert.throws(() => createAnnouncementInbox({ request() {}, scope: {} }));
  assert.throws(() => createAnnouncementInbox({ request() {}, scope, intervalMs: 1000 }));
});

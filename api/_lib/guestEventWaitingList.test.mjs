import test from 'node:test';
import assert from 'node:assert/strict';
import { createGuestWaitingJoinHandler, createGuestWaitingRemovalHandler, hashRemovalToken } from './guestEventWaitingList.js';
import { createSlidingWindowLimiter } from './slidingWindowLimiter.js';
import { isGuestWaitingTicket, isGuestWaitingEvent } from '../../shared/guestWaitingTicket.js';

const tenantId = '10000000-0000-4000-8000-000000000001';
const eventId = '30000000-0000-4000-8000-000000000001';
const key = '40000000-0000-4000-8000-000000000001';
const token = 'A'.repeat(43);
const tickets = [
  { id: 'open', name: 'Open', price: 25, visibility_mode: 'members_and_public' },
  { id: 'legacy-public', name: 'Legacy', price: 0, is_public: true },
  { id: 'members', name: 'Members', price: 0, visibility_mode: 'members_only' },
  { id: 'private', name: 'Private', price: 0, visibility_mode: 'members_and_public', audience_mode: 'selected_members' },
  { id: 'orgtype', name: 'Org type', price: 0, visibility_mode: 'public_only', organization_type_enabled: true },
];
const baseEvent = { id: eventId, tenant_id: tenantId, title: 'Summit', status: 'published', event_state: 'active',
  waiting_list_enabled: true, pricing_config: { ticket_classes: tickets } };

function fakeDb({ event = baseEvent, settings = [], rpc = {} } = {}) {
  const calls = [];
  return { calls, from(table) {
    let rows = table === 'event' ? [event] : table === 'system_settings' ? settings : [];
    const q = { select: () => q, eq(k, v) { rows = rows.filter(r => r[k] === v); return q; }, order: () => q, limit: () => q,
      maybeSingle: () => Promise.resolve({ data: rows[0] || null, error: null }),
      then: resolve => Promise.resolve({ data: rows, error: null }).then(resolve) };
    return q;
  }, rpc(name, args) {
    calls.push({ name, args });
    const handler = rpc[name];
    return Promise.resolve(handler ? handler(args) : { data: null, error: null });
  } };
}
function response() {
  const res = { statusCode: 200, headers: {}, setHeader(k, v) { res.headers[k] = v; },
    status(code) { res.statusCode = code; return res; }, json(body) { res.body = body; return res; } };
  return res;
}
const body = (overrides = {}) => ({ event_id: eventId, event_kind: 'simple', idempotency_key: key,
  attendees: [{ first_name: 'Gia', last_name: 'Guest', email: 'Gia@Example.invalid', ticket_class_id: 'open' }], ...overrides });
const request = b => ({ method: 'POST', body: b, headers: { 'x-forwarded-for': '203.0.113.9' }, socket: {} });
function joinHandler({ db = fakeDb({ rpc: { create_guest_event_waiting_registration: () => ({ data: [{ registration_id: 'r1', confirmation: 'send' }] }), mark_guest_waiting_confirmation_sent: () => ({ data: true }) } }),
  captcha = async () => ({ ok: true }), sendEmail = async () => ({ success: true }), throttle } = {}) {
  const sent = [];
  const handler = createGuestWaitingJoinHandler({ db, resolveTenant: async () => ({ id: tenantId, name: 'Org' }),
    verifyCaptcha: captcha, baseUrl: async () => 'https://org.example.test/',
    sendEmail: async args => { sent.push(args); return sendEmail(args); },
    throttle: throttle || createSlidingWindowLimiter({ limits: { ip: { max: 100, windowMs: 1000, message: 'slow' }, email: { max: 100, windowMs: 1000, message: 'slow' } } }),
    createToken: () => token });
  return { handler, sent, db };
}

test('shared guest eligibility mirrors guest booking rules', () => {
  assert.deepEqual(tickets.map(isGuestWaitingTicket), [true, true, false, false, false]);
  assert.equal(isGuestWaitingTicket({ id: 'x' }), false, 'missing visibility defaults to members only');
  assert.equal(isGuestWaitingEvent({ member_group_id: 'g' }), false);
  assert.equal(isGuestWaitingEvent({ member_group_id: 'g', group_event_public: true }), true);
});

test('guest-eligible ticket joins with a hashed token and emails a removal link', async () => {
  const { handler, sent, db } = joinHandler();
  const res = response();
  await handler(request(body()), res);
  assert.equal(res.statusCode, 201, JSON.stringify(res.body));
  assert.equal(res.body.email_sent, true);
  assert.equal(res.body.confirmation, 'sent');
  const create = db.calls.find(c => c.name === 'create_guest_event_waiting_registration').args;
  assert.equal(create.p_removal_token_hash, hashRemovalToken(token));
  assert.ok(!JSON.stringify(create).includes(token), 'raw token never stored');
  assert.equal(create.p_entry.email, 'gia@example.invalid');
  assert.equal(create.p_entry.advertised_price, 25);
  assert.equal(create.p_entry.member_id, undefined);
  assert.equal(sent.length, 1);
  assert.match(sent[0].html, new RegExp(`https://org.example.test/waiting-list-removal/${token}`));
  assert.equal(db.calls.find(c => c.name === 'mark_guest_waiting_confirmation_sent').args.p_token_hash, hashRemovalToken(token));
  assert.equal(res.headers['Cache-Control'], 'private, no-store');
});

test('restricted, private, org-type and unknown tickets and non-public group events are rejected', async () => {
  for (const ticket of ['members', 'private', 'orgtype']) {
    const { handler, db } = joinHandler();
    const res = response();
    await handler(request(body({ attendees: [{ ...body().attendees[0], ticket_class_id: ticket }] })), res);
    assert.equal(res.statusCode, 401, ticket);
    assert.equal(db.calls.length, 0);
  }
  const unknown = joinHandler(); const r1 = response();
  await unknown.handler(request(body({ attendees: [{ ...body().attendees[0], ticket_class_id: 'nope' }] })), r1);
  assert.equal(r1.statusCode, 400);
  const group = joinHandler({ db: fakeDb({ event: { ...baseEvent, member_group_id: 'g', group_event_public: false } }) });
  const r2 = response();
  await group.handler(request(body()), r2);
  assert.equal(r2.statusCode, 401);
  const closed = joinHandler({ db: fakeDb({ event: { ...baseEvent, waiting_list_enabled: false } }) });
  const r3 = response();
  await closed.handler(request(body()), r3);
  assert.equal(r3.statusCode, 409);
});

test('guests may only add themselves', async () => {
  const { handler } = joinHandler(); const res = response();
  await handler(request(body({ attendees: [body().attendees[0], { ...body().attendees[0], email: 'two@example.invalid' }] })), res);
  assert.equal(res.statusCode, 400);
});

test('captcha failure and throttling reject before anything is stored', async () => {
  const captcha = joinHandler({ captcha: async () => ({ ok: false }) }); const r1 = response();
  await captcha.handler(request(body()), r1);
  assert.equal(r1.statusCode, 400);
  assert.equal(captcha.db.calls.length, 0);
  const throttle = createSlidingWindowLimiter({ limits: { ip: { max: 10, windowMs: 60000, message: 'ip' }, email: { max: 2, windowMs: 60000, message: 'email' } } });
  const limited = joinHandler({ throttle });
  const statuses = [];
  for (let i = 0; i < 3; i++) { const r = response(); await limited.handler(request(body()), r); statuses.push(r.statusCode); }
  assert.deepEqual(statuses, [201, 201, 429]);
  const ipOnly = createSlidingWindowLimiter({ limits: { ip: { max: 1, windowMs: 60000, message: 'ip' } } });
  assert.equal(ipOnly.check({ ip: '1.1.1.1' }).ok, true);
  assert.equal(ipOnly.check({ ip: '1.1.1.1' }).ok, false);
  assert.equal(ipOnly.check({ ip: '2.2.2.2' }).ok, true);
});

test('retries are safe: duplicate and changed retries map to clear conflicts and confirmed links are not re-sent', async () => {
  const retried = joinHandler({ db: fakeDb({ rpc: { create_guest_event_waiting_registration: () => ({ data: [{ registration_id: 'r1', confirmation: 'already_sent' }] }) } }) });
  const r1 = response();
  await retried.handler(request(body()), r1);
  assert.equal(r1.statusCode, 201);
  assert.equal(retried.sent.length, 0);
  const duplicate = joinHandler({ db: fakeDb({ rpc: { create_guest_event_waiting_registration: () => ({ error: { code: '23505' } }) } }) });
  const r2 = response();
  await duplicate.handler(request(body()), r2);
  assert.equal(r2.statusCode, 409);
  assert.match(r2.body.error, /already on the waiting list/);
  const changed = joinHandler({ db: fakeDb({ rpc: { create_guest_event_waiting_registration: () => ({ error: { code: 'P0001', message: 'Registration retry differs from original' } }) } }) });
  const r3 = response();
  await changed.handler(request(body()), r3);
  assert.equal(r3.statusCode, 409);
});

test('email failure does not undo the join and leaves the link unconfirmed for a retry', async () => {
  const db = fakeDb({ rpc: { create_guest_event_waiting_registration: () => ({ data: [{ registration_id: 'r1', confirmation: 'send' }] }),
    release_guest_waiting_confirmation: () => ({ data: true }) } });
  const { handler } = joinHandler({ db, sendEmail: async () => ({ success: false, error: 'mail down' }) });
  const original = console.error; const logged = []; console.error = (...a) => logged.push(a.join(' '));
  const res = response();
  try { await handler(request(body()), res); } finally { console.error = original; }
  assert.equal(res.statusCode, 201);
  assert.equal(res.body.email_sent, false);
  assert.equal(res.body.confirmation, 'failed');
  assert.equal(db.calls.some(c => c.name === 'mark_guest_waiting_confirmation_sent'), false);
  assert.deepEqual(db.calls.find(c => c.name === 'release_guest_waiting_confirmation').args,
    { p_tenant_id: tenantId, p_registration_id: 'r1', p_token_hash: hashRemovalToken(token) });
  assert.ok(logged.some(l => /confirmation email failed/.test(l)));
});

test('an in-flight delivery is reported as pending, and an unrecorded delivery is reported as failed', async () => {
  const pending = joinHandler({ db: fakeDb({ rpc: { create_guest_event_waiting_registration: () => ({ data: [{ registration_id: 'r1', confirmation: 'pending' }] }) } }) });
  const r1 = response();
  await pending.handler(request(body()), r1);
  assert.equal(r1.statusCode, 201);
  assert.equal(r1.body.confirmation, 'pending');
  assert.equal(pending.sent.length, 0, 'never sends a competing link');
  const stale = joinHandler({ db: fakeDb({ rpc: { create_guest_event_waiting_registration: () => ({ data: [{ registration_id: 'r1', confirmation: 'send' }] }),
    mark_guest_waiting_confirmation_sent: () => ({ data: false }) } }) });
  const original = console.error; console.error = () => {};
  const r2 = response();
  try { await stale.handler(request(body()), r2); } finally { console.error = original; }
  assert.equal(r2.body.confirmation, 'failed');
  assert.equal(r2.body.email_sent, false);
});

test('removal endpoint hashes the token, stays tenant-bound and reports each state', async () => {
  const entry = { event_title: 'Summit', ticket_name: 'Open' };
  const handler = rpc => createGuestWaitingRemovalHandler({ db: fakeDb({ rpc }), resolveTenant: async () => ({ id: tenantId }),
    throttle: createSlidingWindowLimiter({ limits: { ip: { max: 100, windowMs: 1000, message: 'slow' } } }) });
  const call = async (h, b) => { const res = response(); await h({ method: 'POST', body: b, headers: {}, socket: {} }, res); return res; };
  let seen;
  const view = await call(handler({ read_guest_event_waiting_entry: args => { seen = args; return { data: { state: 'active', entry } }; } }), { token, action: 'view' });
  assert.deepEqual(view.body, { state: 'active', entry });
  assert.deepEqual(seen, { p_tenant_id: tenantId, p_token_hash: hashRemovalToken(token) });
  const removed = await call(handler({ withdraw_guest_event_waiting_entry: () => ({ data: 'removed' }),
    read_guest_event_waiting_entry: () => ({ data: { state: 'withdrawn', entry } }) }), { token, action: 'withdraw' });
  assert.equal(removed.body.removed, true);
  for (const state of ['withdrawn', 'expired', 'invalid']) {
    const res = await call(handler({ withdraw_guest_event_waiting_entry: () => ({ data: state }) }), { token, action: 'withdraw' });
    assert.deepEqual(res.body, { state });
  }
  const malformed = await call(handler({}), { token: 'short', action: 'view' });
  assert.deepEqual(malformed.body, { state: 'invalid' });
  const noTenant = createGuestWaitingRemovalHandler({ db: fakeDb(), resolveTenant: async () => null });
  assert.deepEqual((await call(noTenant, { token, action: 'view' })).body, { state: 'invalid' });
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { makeComplimentaryMembershipHandler } from '../_routes/reports/complimentary-memberships.js';
import { entitlementState, revokeInput } from '../_lib/complimentaryMembershipReport.js';
import { daysUntil, filterComplimentaryMemberships } from '../../client/src/lib/complimentaryMembershipReport.mjs';

const T = '00000000-0000-4000-8000-000000000001';
const E = '00000000-0000-4000-8000-000000000002';
const res = () => {
  const r = { statusCode: 200, headers: {}, body: null };
  r.status = code => { r.statusCode = code; return r; };
  r.json = body => { r.body = body; return r; };
  r.setHeader = (k, v) => { r.headers[k] = v; };
  return r;
};
const ctx = { tenantId: T, isAuthenticated: true, roleId: 'r', memberId: E, memberExcludedFeatures: [] };

function fakeDb({ rpc = {} } = {}) {
  const calls = [];
  const query = table => {
    const q = { table, filters: [] };
    const chain = new Proxy(q, { get: (target, prop) => {
      if (prop === 'then') return (ok, fail) => Promise.resolve({ data: table === 'member' ? null : [], error: null }).then(ok, fail);
      if (prop === 'maybeSingle') return async () => ({ data: { first_name: 'Ada', last_name: 'Admin' }, error: null });
      return (...args) => { target.filters.push([prop, ...args]); return chain; };
    } });
    return chain;
  };
  return { calls, from: query, rpc: async (name, args) => { calls.push([name, args]); return rpc[name] || { data: null, error: null }; } };
}

test('access matches the Event Registration Report: admin and events.event-report', async () => {
  const deny = async (overrides, features = true, admin = true) => {
    const r = res();
    await makeComplimentaryMembershipHandler({ db: fakeDb(), getContext: async () => overrides,
      adminAccess: async () => admin, featureAccess: async (_role, key) => { assert.equal(key, 'events.event-report'); return features; } })({ method: 'GET' }, r);
    return r.statusCode;
  };
  assert.equal(await deny({ ...ctx, isAuthenticated: false }), 401);
  assert.equal(await deny(ctx, true, false), 403);
  assert.equal(await deny(ctx, false, true), 403);
  assert.equal(await deny(ctx, true, true), 200);
  assert.equal(await deny({ ...ctx, tenantMismatch: true }), 409);
});

test('revoke validates input and maps database outcomes without partial changes', async () => {
  assert.ok(revokeInput({ entitlementId: 'x', reason: 'r' }).error);
  assert.ok(revokeInput({ entitlementId: E, reason: '  ' }).error);
  assert.ok(revokeInput({ entitlementId: E, reason: 'x'.repeat(501) }).error);
  const run = async rpc => {
    const db = fakeDb({ rpc: { event_funnel_membership_revoke: rpc } });
    const r = res();
    await makeComplimentaryMembershipHandler({ db, getContext: async () => ctx, adminAccess: async () => true, featureAccess: async () => true })(
      { method: 'POST', body: { entitlementId: E, reason: ' Awarded in error ' } }, r);
    return { r, db };
  };
  const ok = await run({ data: { state: 'revoked' }, error: null });
  assert.equal(ok.r.statusCode, 200);
  assert.deepEqual(ok.db.calls[0], ['event_funnel_membership_revoke', { p_tenant: T, p_entitlement: E, p_member: E, p_tenant_user: null,
    p_actor_name: 'Ada Admin', p_reason: 'Awarded in error' }]);
  assert.equal((await run({ data: null, error: { code: 'PT409', message: 'already been redeemed' } })).r.statusCode, 409);
  assert.equal((await run({ data: null, error: { code: 'P0002', message: 'x' } })).r.statusCode, 404);
  const missing = (await run({ data: null, error: { code: 'PGRST202', message: 'x' } })).r;
  assert.equal(missing.statusCode, 503);
  assert.equal(missing.body.code, 'REVOKE_NOT_INSTALLED');
});

test('state precedence: redeemed beats revoked beats withdrawn beats reserved', () => {
  assert.equal(entitlementState({}, { consumed: {}, revocation: {} }), 'redeemed');
  assert.equal(entitlementState({ withdrawn_at: 'x', withdrawal_reason: 'admin_revoked' }, {}), 'revoked');
  assert.equal(entitlementState({ withdrawn_at: 'x', withdrawal_reason: 'originating_booking_cancelled' }, { reserved: true }), 'withdrawn');
  assert.equal(entitlementState({}, { reserved: true }), 'reserved');
  assert.equal(entitlementState({}, {}), 'available');
});

test('filters by recipient or booker email, event and status; days remaining', () => {
  const item = (id, state, email, booker, events) => ({ id, state, recipient: { email }, award: { purchaserEmail: booker, events: events.map(e => ({ id: e })) } });
  const items = [item(1, 'available', 'ann@x.test', 'boss@x.test', ['a']), item(2, 'redeemed', null, 'bob@y.test', ['b']), item(3, 'revoked', 'cat@x.test', null, ['a', 'b'])];
  assert.deepEqual(filterComplimentaryMemberships(items, { email: 'BOSS' }).map(i => i.id), [1]);
  assert.deepEqual(filterComplimentaryMemberships(items, { email: 'x.test' }).map(i => i.id), [1, 3]);
  assert.deepEqual(filterComplimentaryMemberships(items, { eventId: 'b' }).map(i => i.id), [2, 3]);
  assert.deepEqual(filterComplimentaryMemberships(items, { eventId: 'a', state: 'revoked' }).map(i => i.id), [3]);
  const now = new Date(2026, 11, 2, 23, 30);
  assert.equal(daysUntil('2026-12-02', now), 0);
  assert.equal(daysUntil('2026-12-31', now), 29);
  assert.equal(daysUntil('2026-12-01', now), -1);
});

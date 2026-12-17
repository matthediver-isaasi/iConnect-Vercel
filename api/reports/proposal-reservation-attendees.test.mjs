import test from 'node:test';
import assert from 'node:assert/strict';
import { createProposalReservationAttendeesHandler } from '../_routes/reports/proposal-reservation-attendees.js';

const T = '00000000-0000-4000-8000-000000000001';
const A = '00000000-0000-4000-8000-0000000000a1';
const E = '00000000-0000-4000-8000-0000000000e1';
const cmd = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function fakeDb({ named = 0, reserved = 0, purchased = 3, bookings = [], invitations = [], drafts = [], settings = [], rpc } = {}) {
  const tables = {
    sales_commercial_allocation: [{ id: A, tenant_id: T, sale_id: 's1', event_reference_kind: 'simple', event_id: E,
      ticket_type_id: 'tk', ticket_snapshot: { name: 'Delegate' }, event_snapshot: {},
      sales_commercial_sale: { sales_quote: { quote_number: 'P-7' }, sales_quote_version: { organisation_snapshot: { name: 'Acme' } } } }],
    sales_commercial_allocation_totals: [{ tenant_id: T, allocation_id: A, allocated: purchased, named, reserved, remaining: purchased }],
    event: [{ id: E, tenant_id: T, title: 'Summit', pricing_config: { ticket_classes: [{ id: 'tk', name: 'Delegate' }] } }],
    system_settings: settings.map(s => ({ tenant_id: T, ...s })),
    sales_commercial_allocation_booking: [],
    booking: bookings.map((b, i) => ({ id: `b${i}`, tenant_id: T, event_id: E, status: 'confirmed', ...b })),
    sales_commercial_allocation_invitation: invitations.map(i => ({ tenant_id: T, allocation_id: A, claimed_at: null, released_at: null,
      expires_at: '2999-01-01T00:00:00Z', ...i })),
    sales_purchaser_slot: drafts.map(d => ({ tenant_id: T, allocation_id: A, booking_id: null, details: d })),
  };
  const calls = [];
  const builder = name => {
    let rows = [...(tables[name] || [])];
    let range = null;
    const q = {
      select: () => q, order: () => q, limit: () => q,
      eq: (k, v) => { rows = rows.filter(r => r[k] === v); return q; },
      in: (k, v) => { rows = rows.filter(r => v.includes(r[k])); return q; },
      is: (k, v) => { rows = rows.filter(r => (r[k] ?? null) === v); return q; },
      gt: (k, v) => { rows = rows.filter(r => r[k] > v); return q; },
      range: (from, to) => { range = [from, to]; return q; },
      maybeSingle: () => Promise.resolve({ data: rows[0] || null, error: null }),
      single: () => Promise.resolve({ data: rows[0], error: null }),
      then: (resolve, reject) => Promise.resolve({ data: range ? rows.slice(range[0], range[1] + 1) : rows, error: null }).then(resolve, reject),
    };
    return q;
  };
  return { calls, from: builder, rpc: async (fn, args) => { calls.push({ fn, args }); return rpc ? rpc(args) : { data: { status: 'added', bookingId: 'new' }, error: null }; } };
}

function call(db, { method = 'POST', body, query, context = {}, admin = true, feature = true } = {}) {
  const handler = createProposalReservationAttendeesHandler({ db,
    getTenantContext: async () => ({ tenantId: T, isAuthenticated: true, tenantUserId: 'tu1', ...context }),
    hasAdminAccess: async () => admin, hasFeatureAccess: async () => feature });
  const res = { statusCode: 0, body: null, headers: {}, setHeader(k, v) { this.headers[k] = v; },
    status(code) { this.statusCode = code; return this; }, json(payload) { this.body = payload; return this; } };
  return handler({ method, body, query }, res).then(() => res);
}

const person = (n, extra = {}) => ({ commandId: cmd(n), first_name: `P${n}`, last_name: 'Q', email: `p${n}@example.org`, ...extra });

test('report access is required for reading and adding', async () => {
  assert.equal((await call(fakeDb(), { method: 'GET', query: { allocationId: A }, admin: false })).statusCode, 403);
  assert.equal((await call(fakeDb(), { method: 'GET', query: { allocationId: A }, context: { roleId: 'r' }, feature: false })).statusCode, 403);
  assert.equal((await call(fakeDb(), { method: 'GET', query: { allocationId: A }, context: { isAuthenticated: false } })).statusCode, 401);
});

test('detail shows places, named attendees and duplicate evidence', async () => {
  const res = await call(fakeDb({ named: 1, reserved: 1, bookings: [{ attendee_first_name: 'Ann', attendee_last_name: 'Lee', attendee_email: 'ann@example.org' }],
    invitations: [{ delegate_email: 'inv@example.org' }], drafts: [{ email: 'd@example.org' }] }), { method: 'GET', query: { allocationId: A } });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.places, { purchased: 3, named: 1, invited: 1, open: 1 });
  assert.equal(res.body.proposalNumber, 'P-7');
  assert.equal(res.body.organizationName, 'Acme');
  assert.equal(res.body.existing.registrations[0].email, 'ann@example.org');
  assert.equal(res.body.pendingInvitations[0].email, 'inv@example.org');
  assert.equal(res.body.existing.drafts[0].email, 'd@example.org');
});

test('adds attendees with the staff actor and skips duplicates before writing', async () => {
  const db = fakeDb({ bookings: [{ attendee_first_name: 'Ann', attendee_last_name: 'Lee', attendee_email: 'ann@example.org' }] });
  const res = await call(db, { body: { allocationId: A, attendees: [
    person(1), { ...person(2), email: 'ANN@example.org' }, { ...person(3), first_name: 'ann', last_name: 'lee' },
  ] } });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.results.map(r => r.status), ['added', 'skipped', 'needs_confirmation']);
  assert.equal(db.calls.length, 1);
  assert.deepEqual(db.calls[0].args, { p_tenant: T, p_allocation: A, p_command: cmd(1),
    p_details: { first_name: 'P1', last_name: 'Q', email: 'p1@example.org', job_title: '', organization: '', phone: '' },
    p_allow_name_match: false, p_actor_kind: 'tenant_user', p_actor_id: 'tu1' });
});

test('confirmed name matches are sent; member admins are recorded as members', async () => {
  const db = fakeDb({ bookings: [{ attendee_first_name: 'Ann', attendee_last_name: 'Lee', attendee_email: 'ann@example.org' }] });
  const res = await call(db, { context: { tenantUserId: null, memberId: 'm1' },
    body: { allocationId: A, attendees: [{ ...person(4), first_name: 'Ann', last_name: 'Lee', allowNameMatch: true }] } });
  assert.deepEqual(res.body.results.map(r => r.status), ['added']);
  assert.equal(db.calls[0].args.p_allow_name_match, true);
  assert.equal(db.calls[0].args.p_actor_kind, 'member');
  assert.equal(db.calls[0].args.p_actor_id, 'm1');
});

test('rejects more attendees than open places, invalid rows and missing job titles', async () => {
  let res = await call(fakeDb({ named: 2 }), { body: { allocationId: A, attendees: [person(1), person(2)] } });
  assert.equal(res.statusCode, 409);
  assert.match(res.body.error, /Only 1 reserved place is left/);
  res = await call(fakeDb(), { body: { allocationId: A, attendees: [{ ...person(1), email: 'nope' }] } });
  assert.equal(res.statusCode, 400);
  res = await call(fakeDb({ settings: [{ setting_key: 'require_attendee_job_title', setting_value: 'true' }] }),
    { body: { allocationId: A, attendees: [person(1)] } });
  assert.equal(res.statusCode, 400);
  assert.match(res.body.error, /job title/);
  res = await call(fakeDb(), { body: { allocationId: 'x', attendees: [person(1)] } });
  assert.equal(res.statusCode, 400);
});

test('database duplicate and capacity results are reported per row; full stops the batch', async () => {
  const outcomes = [{ data: { status: 'already_registered', existing: { name: 'Zed' } }, error: null },
    { data: null, error: { code: '22023', message: 'Registration and amendments are closed for this ticket' } },
    { data: { status: 'full' }, error: null }];
  const db = fakeDb({ rpc: () => outcomes.shift() });
  const res = await call(db, { body: { allocationId: A, attendees: [person(1), person(2), person(3)] } });
  assert.deepEqual(res.body.results.map(r => [r.status, r.message]), [
    ['skipped', 'Already registered for this event as Zed'],
    ['failed', 'Registration and amendments are closed for this ticket'],
    ['skipped', 'All reserved places already have attendees'],
  ]);
});

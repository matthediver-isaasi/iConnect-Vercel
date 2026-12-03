import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appendSwapInvoiceNote, evaluateSwapEligibility, invoiceNoteWarning, listSwapOptions,
  performTicketSwap, ticketPriceMinor, TicketSwapError,
} from './cancellationTicketSwap.js';
import { applyInvoiceLineNote } from './invoiceLineNote.js';
import { buildTicketSwapEmail } from './cancellationEmail.js';

const TENANT = '00000000-0000-4000-8000-000000000001';
const MEMBER = '00000000-0000-4000-8000-000000000002';
const EVENT = '00000000-0000-4000-8000-000000000003';
const ROLE = '00000000-0000-4000-8000-000000000004';

// Minimal PostgREST-style fake: filters by eq, supports count/head, maybeSingle, rpc.
function fakeDb(tables, { rpc, purchaseRpc } = {}) {
  const calls = { rpc: [], purchase: [], updates: [] };
  const db = {
    calls,
    from(table) {
      if (['event_funnel_order_booking', 'sales_commercial_allocation_booking', 'sales_commercial_allocation_invitation'].includes(table)) {
        throw new Error(`Direct purchase-link reads are forbidden: ${table}`);
      }
      const filters = [];
      let head = false;
      const rows = () => (tables[table] || []).filter(r => filters.every(([k, v]) => String(r[k]) === String(v)));
      const builder = {
        select(_cols, opts) { head = !!opts?.head; return builder; },
        eq(k, v) { filters.push([k, v]); return builder; },
        in() { return builder; },
        order() { return builder; },
        limit() { return builder; },
        update(values) { calls.updates.push({ table, values }); return builder; },
        maybeSingle: async () => ({ data: rows()[0] || null, error: null }),
        then(resolve) {
          if (!(table in tables)) return resolve({ data: null, error: { code: '42P01' } });
          return resolve(head ? { count: rows().length, error: null } : { data: rows(), error: null });
        },
      };
      return builder;
    },
    async rpc(name, args) {
      if (name === 'cancellation_ticket_swap_purchase_context') {
        calls.purchase.push(args);
        if (purchaseRpc) return purchaseRpc(args);
        const request = tables.booking_cancellation_request.find(r => r.id === args.p_request_id && r.tenant_id === args.p_tenant_id);
        if (!request) return { data: null, error: { code: 'P0002' } };
        const source = request.booking_source || 'booking';
        const kind = source === 'complex_event_booking' ? 'complex' : 'simple';
        const matches = row => row.tenant_id === args.p_tenant_id && row.booking_id === request.booking_id;
        return { data: {
          shared_checkout: (tables.event_funnel_order_booking || []).some(r => matches(r) && r.booking_source === source),
          sales_allocation: (tables.sales_commercial_allocation_booking || []).some(r => matches(r) && r.booking_kind === kind)
            || (tables.sales_commercial_allocation_invitation || []).some(matches),
        }, error: null };
      }
      if (name === 'event_funnel_inventory_projection') return { data: [], error: null };
      calls.rpc.push({ name, args });
      return rpc ? rpc(name, args) : { data: null, error: { code: 'XX000', message: 'no rpc' } };
    },
  };
  return db;
}

function fixture({ tickets, bookings = [], extra = {} } = {}) {
  return {
    booking_cancellation_request: [{ id: 'req-1', tenant_id: TENANT, booking_id: 'b-1', booking_source: 'booking', status: 'pending' }],
    booking: [{ id: 'b-1', tenant_id: TENANT, event_id: EVENT, member_id: MEMBER, status: 'confirmed',
      ticket_class_id: 'std', ticket_class_name: 'Standard', ticket_price: 100,
      attendee_first_name: 'Ada', attendee_last_name: 'Lovelace', attendee_email: 'ada@example.com',
      accounting_provider: 'xero', accounting_invoice_id: 'inv-1', accounting_invoice_number: 'INV-9' }, ...bookings],
    event: [{ id: EVENT, tenant_id: TENANT, pricing_config: { ticket_classes: tickets } }],
    member: [{ id: MEMBER, tenant_id: TENANT, role_id: ROLE }],
    member_group_assignment: [],
    event_funnel_order_booking: [],
    sales_commercial_allocation_booking: [],
    sales_commercial_allocation_invitation: [],
    sales_commercial_allocation_totals: [],
    ...extra,
  };
}

const TICKETS = [
  { id: 'std', name: 'Standard', price: 100, is_free: false, is_unlimited_tickets: true, visibility_mode: 'members_and_public' },
  { id: 'vip', name: 'VIP', price: 250, is_free: false, is_unlimited_tickets: true, visibility_mode: 'members_and_public' },
  { id: 'day', name: 'Day Pass', price: 100, is_free: false, is_unlimited_tickets: false, available_count: 1, visibility_mode: 'members_and_public' },
  { id: 'alt', name: 'Alt', price: '100', is_free: false, is_unlimited_tickets: true, visibility_mode: 'members_only',
    role_match_only: true, role_ids: ['00000000-0000-4000-8000-0000000000ff'] },
];

test('price rule compares base price in minor units; free is zero', () => {
  assert.equal(ticketPriceMinor({ price: 100 }), 10000);
  assert.equal(ticketPriceMinor({ price: '100' }), 10000);
  assert.equal(ticketPriceMinor({ price: 99, is_free: true }), 0);
  assert.equal(ticketPriceMinor({}), null);
});

test('options exclude different-price tickets and flag sold-out and ineligible targets', async () => {
  const db = fakeDb(fixture({ tickets: TICKETS, bookings: [
    { id: 'b-2', tenant_id: TENANT, event_id: EVENT, status: 'confirmed', ticket_class_id: 'day' },
  ] }));
  const result = await listSwapOptions(db, TENANT, 'req-1');
  assert.equal(result.unavailableReason, null);
  assert.deepEqual(result.options.map(o => o.id), ['day', 'alt']);
  const day = result.options.find(o => o.id === 'day');
  assert.equal(day.soldOut, true);
  assert.equal(day.remaining, 0);
  const alt = result.options.find(o => o.id === 'alt');
  assert.equal(alt.unlimited, true);
  assert.equal(alt.eligible, false);
  assert.match(alt.ineligibleReason, /roles or groups/);
});

test('shared-checkout and allocation-backed bookings are reported as unavailable', async () => {
  const funnel = fakeDb(fixture({ tickets: TICKETS, extra: {
    event_funnel_order_booking: [{ tenant_id: TENANT, booking_source: 'booking', booking_id: 'b-1' }] } }));
  assert.match((await listSwapOptions(funnel, TENANT, 'req-1')).unavailableReason, /shared checkout/);
  const allocation = fakeDb(fixture({ tickets: TICKETS, extra: {
    sales_commercial_allocation_booking: [{ tenant_id: TENANT, booking_kind: 'simple', booking_id: 'b-1' }] } }));
  assert.match((await listSwapOptions(allocation, TENANT, 'req-1')).unavailableReason, /sales allocation/);
  await assert.rejects(performTicketSwap(allocation, { tenantId: TENANT, requestId: 'req-1', targetTicketId: 'day', reviewerName: 'a' }),
    e => e instanceof TicketSwapError && e.status === 409);
  assert.equal(allocation.calls.rpc.length, 0);
});

test('swap is reported as not switched on when the database change is missing', async () => {
  const db = fakeDb(fixture({ tickets: TICKETS }));
  const from = db.from.bind(db);
  db.from = table => {
    const q = from(table);
    if (table !== 'booking_cancellation_request') return q;
    const select = q.select.bind(q);
    q.select = (cols, opts) => {
      select(cols, opts);
      if (cols === 'swap_to_ticket_class_id') q.limit = () => Promise.resolve({ data: null, error: { code: '42703' } });
      return q;
    };
    return q;
  };
  assert.match((await listSwapOptions(db, TENANT, 'req-1')).unavailableReason, /not switched on/);
  await assert.rejects(performTicketSwap(db, { tenantId: TENANT, requestId: 'req-1', targetTicketId: 'day', reviewerName: 'a' }),
    e => e.status === 409 && /not switched on/.test(e.message));
});

test('purchase verification is request-scoped and never reads protected purchase tables directly', async () => {
  const db = fakeDb(fixture({ tickets: TICKETS }));
  assert.equal((await listSwapOptions(db, TENANT, 'req-1')).unavailableReason, null);
  assert.deepEqual(db.calls.purchase, [{ p_tenant_id: TENANT, p_request_id: 'req-1' }]);
  assert.deepEqual(db.calls.updates, []);
  assert.deepEqual(db.calls.rpc, []);
  const invited = fakeDb(fixture({ tickets: TICKETS, extra: {
    sales_commercial_allocation_invitation: [{ tenant_id: TENANT, booking_id: 'b-1' }],
  } }));
  assert.match((await listSwapOptions(invited, TENANT, 'req-1')).unavailableReason, /sales allocation/);
});

test('purchase verification fails closed on missing RPCs, provider errors and incomplete results', async () => {
  for (const response of [
    { data: null, error: { code: 'PGRST202' } },
    { data: null, error: { code: '42883' } },
    { data: null, error: { code: '42501' } },
    { data: null, error: null },
    { data: {}, error: null },
    { data: { shared_checkout: false }, error: null },
    { data: { shared_checkout: 'false', sales_allocation: false }, error: null },
    { data: [], error: null },
  ]) {
    const db = fakeDb(fixture({ tickets: TICKETS }), { purchaseRpc: () => response });
    await assert.rejects(listSwapOptions(db, TENANT, 'req-1'), e => e.status === 503);
    await assert.rejects(performTicketSwap(db, {
      tenantId: TENANT, requestId: 'req-1', targetTicketId: 'day', reviewerName: 'admin',
    }), e => e.status === 503);
    assert.deepEqual(db.calls.rpc, []);
    assert.deepEqual(db.calls.updates, []);
  }
});

test('ineligible target fails without override and succeeds with it, recording the override', async () => {
  const swapped = { to_ticket_class_id: 'alt', to_ticket_class_name: 'Alt', from_ticket_class_name: 'Standard', booking_id: 'b-1' };
  const db = fakeDb(fixture({ tickets: TICKETS }), { rpc: () => ({ data: swapped, error: null }) });
  await assert.rejects(
    performTicketSwap(db, { tenantId: TENANT, requestId: 'req-1', targetTicketId: 'alt', reviewerName: 'admin@x' }),
    e => e.code === 'ELIGIBILITY_OVERRIDE_REQUIRED' && e.status === 409);
  assert.equal(db.calls.rpc.length, 0);
  const result = await performTicketSwap(db, {
    tenantId: TENANT, requestId: 'req-1', targetTicketId: 'alt', reviewerName: 'admin@x', confirmEligibilityOverride: true });
  assert.equal(result.eligibilityOverridden, true);
  const [{ name, args }] = db.calls.rpc;
  assert.equal(name, 'swap_cancellation_request_ticket');
  assert.equal(args.p_eligibility_overridden, true);
  assert.match(args.p_eligibility_reason, /roles or groups/);
  assert.equal(args.p_expected_from_ticket, 'std');
  assert.equal(args.p_target_ticket, 'alt');
});

test('database rejections surface as clear errors (sold out, different price)', async () => {
  for (const [code, message, status] of [['23514', 'The selected ticket is sold out', 409],
    ['22023', 'The target ticket must cost the same as the current ticket', 400]]) {
    const db = fakeDb(fixture({ tickets: TICKETS }), { rpc: () => ({ data: null, error: { code, message } }) });
    await assert.rejects(performTicketSwap(db, { tenantId: TENANT, requestId: 'req-1', targetTicketId: 'day', reviewerName: 'a' }),
      e => e.status === status && e.message === message);
  }
});

test('eligibility uses release, private audience and role rules', () => {
  const viewer = { memberId: MEMBER, tenantId: TENANT, roleId: ROLE, groupIds: [] };
  assert.equal(evaluateSwapEligibility({ close_at: '2020-01-01T00:00:00Z', close_timezone: 'UTC' }, viewer, { tenantId: TENANT }).eligible, false);
  assert.equal(evaluateSwapEligibility({ audience_mode: 'selected_members', selected_member_ids: [MEMBER] }, viewer, { tenantId: TENANT }).eligible, true);
  assert.match(evaluateSwapEligibility({ audience_mode: 'selected_members', selected_member_ids: [] }, viewer, { tenantId: TENANT }).reason, /Private/);
  assert.match(evaluateSwapEligibility({ visibility_mode: 'members_only' }, { tenantId: TENANT }, { tenantId: TENANT }).reason, /Members-only/);
  assert.equal(evaluateSwapEligibility({ role_match_only: true, role_ids: [ROLE] }, viewer, { tenantId: TENANT }).eligible, true);
  assert.match(evaluateSwapEligibility({ organization_type_enabled: true, organization_type_field_id: 'f', organization_type_values: ['x'] }, viewer, { tenantId: TENANT }).reason, /Organisation Type/);
});

test('invoice note is requested with the new ticket name and failures need a manual note', async () => {
  const booking = fixture({ tickets: TICKETS }).booking[0];
  const seen = [];
  const provider = { name: 'xero', appendInvoiceLineNote: async args => { seen.push(args); return { updated: true, invoiceNumber: 'INV-9' }; } };
  const ok = await appendSwapInvoiceNote({ booking, tenantId: TENANT, newTicketName: 'Day Pass', fromTicketName: 'Standard', resolveProvider: async () => provider });
  assert.deepEqual(ok, { status: 'added', invoiceNumber: 'INV-9' });
  assert.equal(seen[0].note, 'Ticket swapped to Day Pass');
  assert.equal(seen[0].invoiceId, 'inv-1');
  assert.equal(seen[0].attendeeName, 'Ada Lovelace');

  const paid = { name: 'xero', appendInvoiceLineNote: async () => ({ skipped: true, reason: 'status-PAID', invoiceNumber: 'INV-9' }) };
  const skipped = await appendSwapInvoiceNote({ booking, tenantId: TENANT, newTicketName: 'Day Pass', resolveProvider: async () => paid });
  assert.equal(skipped.status, 'manual_required');
  assert.match(invoiceNoteWarning(skipped, 'Day Pass'), /does not allow edits to invoice INV-9 \(paid\).*Ticket swapped to Day Pass/);

  const failing = { name: 'quickbooks', appendInvoiceLineNote: async () => { throw new Error('boom'); } };
  assert.equal((await appendSwapInvoiceNote({ booking, tenantId: TENANT, newTicketName: 'X', resolveProvider: async () => failing })).status, 'manual_required');
  const none = await appendSwapInvoiceNote({ booking: { ...booking, accounting_invoice_id: null }, tenantId: TENANT, newTicketName: 'X' });
  assert.deepEqual(none, { status: 'manual_required', reason: 'no-invoice', invoiceNumber: null });
});

test('line note prefers the attendee line, then the original ticket, and is idempotent', () => {
  const lines = [
    { Description: 'Conference - Standard\nGrace Hopper', Quantity: 1 },
    { Description: 'Conference - Standard\nAda Lovelace', Quantity: 1 },
  ];
  const opts = { note: 'Ticket swapped to Day Pass', attendeeName: 'Ada Lovelace', fromTicketName: 'Standard' };
  const first = applyInvoiceLineNote(lines, opts);
  assert.equal(first.index, 1);
  assert.equal(first.lines[1].Description, 'Conference - Standard\nAda Lovelace\nTicket swapped to Day Pass');
  assert.equal(first.lines[0], lines[0]);
  assert.equal(applyInvoiceLineNote(first.lines, opts).alreadyNoted, true);

  const multi = applyInvoiceLineNote([{ Description: 'Standard x2', Quantity: 2 }, { Description: 'Parking', Quantity: 1 }],
    { ...opts, attendeeName: 'Someone Else' });
  assert.equal(multi.lines[0].Description, 'Standard x2\nTicket swapped to Day Pass (Someone Else)');
  assert.equal(applyInvoiceLineNote([{ Description: 'A' }, { Description: 'B' }], { note: 'n' }).matched, false);
});

test('swap email confirms the new ticket without a financial summary', () => {
  const { subject, html } = buildTicketSwapEmail({ eventName: 'Summit', recipientName: 'Ada', newTicketName: 'Day <Pass>', bookingRef: 'R1' });
  assert.match(subject, /Booking updated/);
  assert.match(html, /moved to the <strong>Day &lt;Pass&gt;<\/strong> ticket/);
  assert.doesNotMatch(html, /Financial Summary|refund/i);
  const booker = buildTicketSwapEmail({ eventName: 'Summit', recipientName: 'Bob', isBooker: true, attendeeName: 'Ada', newTicketName: 'Day' });
  assert.match(booker.html, /booking you made for <strong>Ada<\/strong>/);
});

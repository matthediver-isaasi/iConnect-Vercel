import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { isPublicInvoicePo, publicInvoicePurchaser } from './_publicInvoicePo.js';
import { normalizeGroupPayment, normalizeGroupPricePaid, normalizeGroupTicketPrices } from './_pricePaid.js';
import { attachReportCredits, projectCredits } from './_credits.js';
import { currencyFactor } from '../_lib/bookingCreditEvidence.js';

test('classification remains public after member linkage and excludes legacy invoice methods', () => {
  const booking = { payment_method: 'public_invoice_po', member_id: 'later-linked-member', purchaser_context: { classification: 'public_non_member' } };
  assert.equal(isPublicInvoicePo(booking), true);
  assert.equal(isPublicInvoicePo({ ...booking, purchaser_context: null }), false);
  assert.equal(isPublicInvoicePo({ ...booking, purchaser_context: { classification: 'member' } }), false);
  for (const method of ['invoice', 'account', 'card', 'free']) {
    assert.equal(isPublicInvoicePo({ ...booking, payment_method: method }), false);
  }
});

test('purchaser contact is allowlisted, never raw snapshot metadata', () => {
  assert.deepEqual(publicInvoicePurchaser({
    classification: 'public_non_member',
    internal_token: 'must-not-leak',
    details: { first_name: 'Test', email: 'test@example.invalid', phone: '123', organization_name: 'Organisation', access_token: 'must-not-leak', address: { token: 'must-not-leak' } },
  }), { first_name: 'Test', email: 'test@example.invalid', phone: '123', organization_name: 'Organisation' });
  assert.equal(publicInvoicePurchaser({ classification: 'member', details: { email: 'test@example.invalid' } }), null);
});

// Execute the actual route with deterministic auth/DB seams. No live credentials,
// network access or database writes are involved.
async function runRoute(context, admin, feature, { fixtures = {}, query = {}, failTable = null, publicPoOnly = false, maxIds = Infinity } = {}) {
  let source = await readFile(new URL('../_routes/reports/event-registration-report.js', import.meta.url), 'utf8');
  source = source.replace(/^import .*;\r?$/gm, '');
  const prelude = `
    import { readWaitingListReport } from ${JSON.stringify(new URL('./_waitingList.js', import.meta.url).href)};
    import { salesEventReservations } from ${JSON.stringify(new URL('../_lib/salesEventReservations.js', import.meta.url).href)};
    import { addFunnelInvoiceReportStatus } from ${JSON.stringify(new URL('../_lib/eventFunnelInvoiceReaders.js', import.meta.url).href)};
    import { selectWithTicketDays } from ${JSON.stringify(new URL('../_lib/complexTicketScope.js', import.meta.url).href)};
    import { ticketDaysLabel, normalizeValidDays } from ${JSON.stringify(new URL('../../shared/complexTicketSessionScope.js', import.meta.url).href)};
    import { registrationGroupMatches } from ${JSON.stringify(new URL('../../shared/eventRegistrationSearch.mjs', import.meta.url).href)};
    import { attachSalesTicketValues } from ${JSON.stringify(new URL('../_lib/salesTicketValue.js', import.meta.url).href)};
    import { registrationMemberLinks } from ${JSON.stringify(new URL('../_lib/eventRegistrationMemberLinks.js', import.meta.url).href)};
    import { addUnifiedBookingReportStatus } from ${JSON.stringify(new URL('../_lib/unifiedBookingReport.js', import.meta.url).href)};
    import { summarizeRegistrationRevenue } from ${JSON.stringify(new URL('../../shared/eventRegistrationRevenue.mjs', import.meta.url).href)};
    const isPublicInvoicePo = ${isPublicInvoicePo.toString()};
    const publicInvoicePurchaser = ${publicInvoicePurchaser.toString()};
    const buildEventCheckinFlagMap = async () => new Map();
    const currencyFactor = ${currencyFactor.toString()};
    const projectCredits = ${projectCredits.toString()};
    const attachReportCredits = ${attachReportCredits.toString()};
    import { normalizeGroupPricePaid, normalizeGroupPayment, normalizeGroupTicketPrices }
      from ${JSON.stringify(new URL('./_pricePaid.js', import.meta.url).href)};
    const fixtures = ${JSON.stringify(fixtures)};
    const failTable = ${JSON.stringify(failTable)};
    const maxIds = ${maxIds};
    const queries = [];
    const ranges = [];
    const logs = [];
    const console = { error: (...args) => logs.push(args), warn: (...args) => logs.push(args) };
    const supabase = {
      // This legacy-schema fixture intentionally has no funnel RPCs.
      async rpc(name) {
        if (name !== 'event_funnel_invoice_report') throw new Error('Unexpected fixture RPC');
        return { data: null, error: { code: 'PGRST202' } };
      },
      from(table) {
      queries.push(table);
      let filters = [], start = 0, end = 1, oversized = false;
      const q = {
        select() { return q; },
        eq(key, value) { filters.push(row => key.includes('->>')
          ? row[key.split('->>')[0]]?.[key.split('->>')[1]] === value : row[key] === value); return q; },
        in(key, values) { oversized ||= table.startsWith('attendance_') && values.length > maxIds; filters.push(row => values.includes(row[key])); return q; },
        overlaps(key, values) { filters.push(row => values.some(value => row[key]?.includes(value))); return q; },
        or(expression) {
          if (!expression.startsWith('payment_method.eq.public_invoice_po')) throw new Error('Unexpected report filter');
          filters.push(row => row.payment_method === 'public_invoice_po'
            || row.purchaser_context?.booking_contract_version === 2 && row.purchaser_context?.original_payment_method === 'public_invoice_po');
          return q;
        },
        gte(key, value) { filters.push(row => row[key] >= value); return q; },
        lt(key, value) { filters.push(row => row[key] < value); return q; },
        order() { return q; },
        range(from, to) { start = from; end = Math.min(to, from + 1); ranges.push({table, from, to}); return q; },
        then(resolve) {
          return Promise.resolve(oversized
            ? {data: null, error: {code: '', message: '<html>URI too long with private values</html>'}}
            : table === failTable
            ? {data: null, status: 400, error: {code: '42703', message: 'Private identity and query must not leak'}}
            : { data: (fixtures[table] || []).filter(row => filters.every(f => f(row))).slice(start, end + 1), error: null }).then(resolve);
        }
      };
      return q;
    }};
    const getTenantContext = async () => (${JSON.stringify(context)});
    const hasAdminAccess = async () => ${JSON.stringify(admin)};
    const hasFeatureAccess = async (role, resource, exclusions) => {
      if (resource !== ${JSON.stringify(publicPoOnly ? 'events.public-invoice-po-report' : 'events.event-report')}) throw new Error('Incorrect report permission');
      return ${JSON.stringify(feature)} && !(exclusions || []).includes(resource);
    };
    export { queries, ranges, logs };
  `;
  const module = await import(`data:text/javascript;base64,${Buffer.from(prelude + source).toString('base64')}`);
  // Identical fixture inputs reuse the same ESM data URL module.
  module.queries.length = 0;
  module.ranges.length = 0;
  module.logs.length = 0;
  const res = { status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
  await module.default({ method: 'GET', query }, res, publicPoOnly);
  return { ...res, queries: module.queries, ranges: module.ranges, logs: module.logs };
}

test('dedicated PO report requires its own permission; ordinary tenant administrators cannot bypass it', async () => {
  for (const context of [
    { isAuthenticated: true, tenantId: 'tenant' },
    { isAuthenticated: true, tenantId: 'tenant', roleId: 'role' },
  ]) {
    assert.equal((await runRoute(context, true, false, { publicPoOnly: true })).code, 403);
  }
  assert.equal((await runRoute({ isAuthenticated: true, tenantId: 'tenant', isSuperAdmin: true }, true, false, { publicPoOnly: true })).code, 200);
  assert.equal((await runRoute({ isAuthenticated: true, tenantId: 'tenant', roleId: 'role', tenantMismatch: true }, true, true, { publicPoOnly: true })).code, 409);
});

test('dedicated report defaults to all events, includes TBC and only exposes public PO bookings', async () => {
  const booking = { id: 'po', tenant_id: 'tenant', event_id: 'simple', status: 'confirmed',
    booking_reference: 'REF', booking_group_reference: 'REF', payment_method: 'public_invoice_po',
    attendee_email: 'attendee@example.test', purchaser_context: { classification: 'public_non_member', details: { email: 'buyer@example.test' } } };
  const result = await runRoute({ isAuthenticated: true, tenantId: 'tenant', roleId: 'role' }, false, true, {
    publicPoOnly: true, fixtures: {
      event: [{ id: 'simple', tenant_id: 'tenant', title: 'Event', status: 'tbc' }],
      booking: [booking, { ...booking, id: 'private', payment_method: 'card' }, { ...booking, id: 'other', tenant_id: 'other' }],
      form: [{ id: 'f', tenant_id: 'tenant', title: 'Registration', is_event_related: true, related_event_id: 'simple', fields: [] }],
      form_submission: [
        { id: 's', tenant_id: 'tenant', form_id: 'f', submitted_by_email: 'buyer@example.test', submission_data: { answer: 'Yes' } },
        { id: 'private-answer', tenant_id: 'tenant', form_id: 'f', submitted_by_email: 'unrelated@example.test' },
      ],
    },
  });
  assert.equal(result.code, 200);
  assert.equal(result.body.events.length, 1);
  assert.equal(result.body.bookingGroups.length, 1);
  assert.equal(result.body.bookingGroups[0].attendees.length, 1);
  assert.deepEqual(result.body.formSubmissions.map(s => s.id), ['s']);
  assert(!result.queries.includes('sales_commercial_allocation_totals'));
});

test('report rejects unauthenticated, non-admin, role-excluded and per-member excluded access before any query', async () => {
  for (const [context, admin, feature, status] of [
    [{ tenantId: 'tenant' }, false, true, 401],
    [{ tenantId: 'tenant', isAuthenticated: true }, false, true, 403],
    [{ tenantId: 'tenant', isAuthenticated: true, roleId: 'role' }, true, false, 403],
    [{ tenantId: 'tenant', isAuthenticated: true, roleId: 'role', memberExcludedFeatures: ['events.event-report'] }, true, true, 403],
    [{ tenantId: 'tenant', isAuthenticated: true, tenantMismatch: true }, true, true, 409],
  ]) {
    const result = await runRoute(context, admin, feature);
    assert.equal(result.code, status);
    assert.deepEqual(result.queries, []);
  }
});

test('authorized admin can load report options', async () => {
  const result = await runRoute({ tenantId: 'tenant', isAuthenticated: true, tenantUserId: 'admin' }, true, true);
  assert.equal(result.code, 200);
  assert.deepEqual(result.body.bookingGroups, []);
  assert.deepEqual(result.queries, ['event', 'complex_event']);
});

const interestFixtures = () => {
  const event = { id: 'interest', tenant_id: 'tenant', title: 'AI Fast Track', status: 'tbc', internal_reference: 'AI', start_date: null };
  const entry = { id: 'guest', tenant_id: 'tenant', event_id: 'interest', event_kind: 'simple',
    first_name: 'Test', last_name: 'Guest', email: 'guest@example.invalid', status: 'active',
    event_title: event.title, created_at: '2026-12-03T11:00:00.000Z', advertised_price: 99 };
  return {
    event: [event, { ...event, id: 'other', tenant_id: 'other' }],
    complex_event: [{ ...event, id: 'complex-interest', title: 'Complex interest' }],
    booking: [{ id: 'legacy', tenant_id: 'tenant', event_id: event.id, total_cost: 99 }],
    event_waiting_entry: [
      entry,
      { ...entry, id: 'member', first_name: 'Member', email: 'member@example.invalid' },
      { ...entry, id: 'complex-guest', event_id: 'complex-interest', event_kind: 'complex', event_title: 'Complex interest' },
      { ...entry, id: 'withdrawn', status: 'withdrawn' },
      { ...entry, id: 'foreign-tenant', tenant_id: 'other' },
      { ...entry, id: 'foreign-event', event_id: 'other' },
    ],
  };
};
const reportAdmin = { tenantId: 'tenant', isAuthenticated: true, roleId: 'admin' };

test('report discovers TBC events without generating a waiting-list query', async () => {
  const result = await runRoute(reportAdmin, true, true, { fixtures: interestFixtures() });
  assert.equal(result.code, 200);
  assert.deepEqual(result.body.events.map(e => e.id).sort(), ['complex-interest', 'interest']);
  assert.equal(result.queries.includes('event_waiting_entry'), false);
});

test('email-only report finds active guest interest across both event kinds without counting it as bookings', async () => {
  const result = await runRoute(reportAdmin, true, true, {
    fixtures: interestFixtures(), query: { generate: 'true', email: ' GUEST@EXAMPLE.INVALID ' },
  });
  assert.equal(result.code, 200);
  assert.deepEqual(result.body.waitingEntries.map(e => e.id).sort(), ['complex-guest', 'guest']);
  assert.deepEqual(result.body.bookingGroups, []);
  assert.equal(result.body.summary.totalBookings, 0);
  assert.equal(result.body.summary.totalRevenue, 0);
  assert.equal(result.queries.includes('booking'), false);
  assert.equal(result.queries.includes('complex_event_booking'), false);
  assert.equal(result.queries.includes('sales_commercial_allocation_totals'), false);
});

test('exact event, event title and reference searches include guest and member interest', async () => {
  for (const query of [{ eventId: 'interest' }, { eventName: 'fast track' }, { internalReference: 'AI', eventName: 'fast' }]) {
    const result = await runRoute(reportAdmin, true, true, {
      fixtures: interestFixtures(), query: { generate: 'true', ...query },
    });
    assert.equal(result.code, 200);
    assert.deepEqual(result.body.waitingEntries.map(e => e.id).sort(), ['guest', 'member']);
    assert.equal(result.body.summary.totalRevenue, 0);
  }
  const complex = await runRoute(reportAdmin, true, true, {
    fixtures: interestFixtures(), query: { eventId: 'complex-interest' },
  });
  assert.equal(complex.code, 200);
  assert.deepEqual(complex.body.waitingEntries.map(e => e.id), ['complex-guest']);
});

test('waiting-list filters combine name, email, registration dates and event dates', async () => {
  for (const [filters, expected] of [
    [{ name: 'test guest', email: 'guest@', dateFrom: '2026-12-03', dateTo: '2026-12-03' }, ['guest']],
    [{ name: 'Member', email: 'guest@' }, []],
    [{ dateFrom: '2026-12-04' }, []],
    [{ dateTo: '2026-12-02' }, []],
    [{ eventDateFrom: '2026-01-01' }, []], // Undated TBC events do not match a date range.
  ]) {
    const result = await runRoute(reportAdmin, true, true, {
      fixtures: interestFixtures(), query: { generate: 'true', eventId: 'interest', ...filters },
    });
    assert.equal(result.code, 200);
    assert.deepEqual(result.body.waitingEntries.map(e => e.id), expected);
  }
});

test('waiting-list pages past a two-row server cap and fails explicitly on read errors', async () => {
  const fixtures = interestFixtures();
  fixtures.event_waiting_entry = Array.from({ length: 5 }, (_, n) => ({
    ...fixtures.event_waiting_entry[0], id: `entry-${n}`,
  }));
  const result = await runRoute(reportAdmin, true, true, { fixtures, query: { eventId: 'interest' } });
  assert.equal(result.code, 200);
  assert.equal(result.body.waitingEntries.length, 5);
  assert.ok(result.ranges.some(r => r.table === 'event_waiting_entry' && r.from === 4));
  const failed = await runRoute(reportAdmin, true, true, {
    fixtures, query: { eventId: 'interest' }, failTable: 'event_waiting_entry',
  });
  assert.equal(failed.code, 500);
  assert.equal(failed.body.waitingEntries, undefined);
});

test('checkout-created attendee contact is shown as linked without changing public invoice classification', async () => {
  const result = await runRoute({ tenantId: 'tenant', isAuthenticated: true, tenantUserId: 'admin' }, true, true, {
    fixtures: {
      event: [{ id: 'event', tenant_id: 'tenant', title: 'Event', status: 'published' }],
      booking: [{ id: 'booking', event_id: 'event', tenant_id: 'tenant', is_guest_booking: true,
        member_id: null, status: 'confirmed', payment_method: 'free', total_cost: 0, ticket_price: 0 }],
      public_ticket_member_purchase: [{ id: 'purchase', tenant_id: 'tenant', state: 'completed', event_kind: 'simple', booking_ids: ['booking'] }],
      public_ticket_member_link: [{ purchase_id: 'purchase', normalized_email: 'fixture@example.invalid', member_id: 'linked-contact',
        participation: [{ kind: 'attendee', booking_id: 'booking' }] }],
    }, query: { generate: 'true', eventId: 'event' },
  });
  assert.equal(result.code, 200);
  const attendee = result.body.bookingGroups[0].attendees[0];
  assert.equal(attendee.member_id, 'linked-contact');
  assert.equal(attendee.is_guest_booking, true);
  assert.equal(attendee.total_cost, 0);
});

const adminContext = { tenantId: 'tenant', isAuthenticated: true, tenantUserId: 'admin' };
const contextSnapshot = { classification: 'public_non_member', details: { first_name: 'Public', last_name: 'Purchaser', email: 'public@example.invalid' } };

test('Sarah across all events survives oversized attendance filters and capped pages', async () => {
  const fixtures = {
    event: [{ id: 'e', tenant_id: 'tenant', status: 'published' }],
    booking: Array.from({ length: 105 }, (_, i) => ({
      id: `b${i}`, event_id: 'e', tenant_id: 'tenant',
      attendee_first_name: i === 104 ? 'Sarah' : 'Unrelated',
      status: 'confirmed', payment_method: 'free', ticket_price: 0, total_cost: 0,
    })),
    attendance_target: [{ id: 't', tenant_id: 'tenant', event_id: 'e', provider: 'zoom', target_type: 'event' }],
    attendance_current_outcome: Array.from({ length: 105 }, (_, i) => ({
      tenant_id: 'tenant', attendance_target_id: 't', booking_id: `b${i}`,
      booking_type: 'booking', status: 'attended', duration_seconds: 3600,
    })),
  };
  const result = await runRoute(adminContext, true, true, {
    fixtures, maxIds: 100, query: { generate: 'true', name: 'Sarah' },
  });
  assert.equal(result.code, 200);
  assert.equal(result.body.summary.totalBookings, 1);
  assert.equal(result.body.bookingGroups[0].attendees[0].id, 'b104');
  assert.equal(result.body.bookingGroups[0].attendees[0].attendance_details[0].status, 'attended');
  assert.ok(result.ranges.some(r => r.table === 'attendance_current_outcome' && r.from === 98));
  const none = await runRoute(adminContext, true, true, {
    fixtures, maxIds: 100, query: { generate: 'true', name: 'No matching person' },
  });
  assert.equal(none.code, 200);
  assert.equal(none.body.bookingGroups.length, 0);
  const failed = await runRoute(adminContext, true, true, {
    fixtures, failTable: 'attendance_current_outcome', query: { generate: 'true', name: 'Sarah' },
  });
  assert.equal(failed.code, 500);
  assert.deepEqual(failed.body, { error: 'Failed to fetch report data' });
  assert.deepEqual(failed.logs.at(-1)[1], {
    stage: 'attendance_current_outcome', providerCode: '42703', httpStatus: 400,
  });
  assert.doesNotMatch(JSON.stringify(failed.logs), /Private identity|Sarah|b104/);
});

test('person search spans events, guests, separate bookers and purchasers without splitting groups', async () => {
  const row = (id, event_id, extra = {}) => ({
    id, event_id, tenant_id: 'tenant', status: 'confirmed', payment_method: 'free',
    ticket_price: 10, total_cost: 10, total_paid: 10, ...extra,
  });
  const fixtures = {
    event: [{ id: 'simple', tenant_id: 'tenant', status: 'published', start_date: '2020-01-01' }],
    complex_event: [{ id: 'complex', tenant_id: 'tenant', status: 'published' }],
    booking: [
      row('a', 'simple', { booking_group_reference: 'G', attendee_first_name: 'Ann', attendee_last_name: 'Guest', attendee_email: 'ann+%_*@example.invalid' }),
      row('sibling', 'simple', { booking_group_reference: 'G', attendee_first_name: 'Other', attendee_email: 'other@example.invalid' }),
      row('cancelled', 'simple', { status: 'cancelled', attendee_first_name: 'Cancelled', attendee_last_name: 'Guest' }),
      row('foreign', 'simple', { tenant_id: 'other', attendee_first_name: 'Foreign' }),
    ],
    complex_event_booking: [
      row('c', 'complex', { attendee_first_name: 'Complex', attendee_last_name: 'Guest', attendee_email: 'complex@example.invalid', purchaser_context: contextSnapshot }),
    ],
    event_group_booking: [
      { id: 'g', tenant_id: 'tenant', booking_reference: 'G', booker_first_name: 'External', booker_last_name: 'Booker', booker_email: 'external@example.invalid' },
    ],
  };
  const search = query => runRoute(adminContext, true, true, { fixtures, query: { generate: 'true', ...query } });
  for (const query of [
    { name: ' ANN GUEST ' }, { email: '+%_*' }, { name: 'ann guest', email: '+%_*' },
    { name: 'external booker', email: 'EXTERNAL@' }, { eventId: 'simple', name: 'guest', email: 'ann+' },
  ]) {
    const result = await search(query);
    assert.equal(result.code, 200);
    assert.equal(result.body.bookingGroups.length, 1);
    assert.equal(result.body.summary.totalBookings, 2);
    assert.equal(result.body.bookingGroups[0].attendees.length, 2);
  }
  for (const query of [{ name: 'complex guest' }, { name: 'public purchaser', email: 'public@' }]) {
    const result = await search(query);
    assert.equal(result.body.bookingGroups[0].attendees[0].id, 'c');
    assert.equal(result.body.summary.totalBookings, 1);
  }
  for (const query of [{ name: 'Ann', email: 'other@' }, { name: 'External', email: 'ann+' }, { name: 'Foreign' }, { name: '.*' }, { eventId: 'simple', name: 'complex' }]) {
    assert.equal((await search(query)).body.bookingGroups.length, 0);
  }
  assert.equal((await search({})).body.summary.totalBookings, 4);
  assert.equal((await search({ name: 'cancelled guest' })).body.bookingGroups[0].attendees[0].status, 'cancelled');
  assert.equal((await search({ name: ['invalid'] })).code, 400);
  for (const failTable of ['event_group_booking', 'member']) {
    const failed = await runRoute(adminContext, true, true, {
      fixtures: { ...fixtures, booking: [...fixtures.booking, row('m', 'simple', { member_id: 'm' })] },
      failTable, query: { generate: 'true', name: 'Ann' },
    });
    assert.equal(failed.code, 500);
  }
});

test('late booker and member identities survive capped responses and bounded ID batches', async () => {
  const fixtures = {
    event: [{ id: 'e', tenant_id: 'tenant', status: 'published' }],
    booking: Array.from({ length: 105 }, (_, i) => ({
      id: `b${i}`, event_id: 'e', tenant_id: 'tenant', member_id: `m${i}`,
      booking_group_reference: `g${i}`, status: 'confirmed', payment_method: 'free', ticket_price: 0, total_cost: 0,
    })),
    member: Array.from({ length: 105 }, (_, i) => ({ id: `m${i}`, tenant_id: 'tenant', first_name: 'Member', last_name: `${i}`, email: `m${i}@example.invalid` })),
    event_group_booking: Array.from({ length: 104 }, (_, i) => ({
      id: `g${i}`, tenant_id: 'tenant', booking_reference: `g${i}`, booker_first_name: 'Booker', booker_last_name: `${i}`, booker_email: `b${i}@example.invalid`,
    })),
  };
  for (const name of ['Booker 103', 'Member 104']) {
    const result = await runRoute(adminContext, true, true, { fixtures, query: { generate: 'true', name } });
    assert.equal(result.code, 200);
    assert.equal(result.body.bookingGroups.length, 1);
  }
});

test('dedicated public PO report ignores person search parameters', async () => {
  const result = await runRoute({ ...adminContext, roleId: 'role' }, true, true, {
    publicPoOnly: true, query: { name: ['invalid'], email: 'no-match' },
    fixtures: {
      event: [{ id: 'e', tenant_id: 'tenant' }],
      booking: [{ id: 'b', event_id: 'e', tenant_id: 'tenant', payment_method: 'public_invoice_po', purchaser_context: contextSnapshot }],
    },
  });
  assert.equal(result.code, 200);
  assert.equal(result.body.bookingGroups.length, 1);
});

test('complex report preserves provider-neutral and legacy linkage and safe recovery projection', async () => {
  const result = await runRoute(adminContext, true, true, {
    fixtures: {
      complex_event: [{ id: 'complex-recovery', title: 'Conference', tenant_id: 'tenant', status: 'published' }],
      complex_event_booking: [
        {
          id: 'first', event_id: 'complex-recovery', tenant_id: 'tenant',
          booking_group_reference: 'RECOVERY', member_id: null, status: 'confirmed',
          payment_method: 'card', total_paid: 50, ticket_price: 50,
        },
        {
          id: 'second', event_id: 'complex-recovery', tenant_id: 'tenant',
          booking_group_reference: 'RECOVERY', member_id: null, status: 'confirmed',
          payment_method: 'card', total_paid: 50, ticket_price: 50,
          accounting_provider: 'xero', accounting_invoice_id: 'generic-id',
          accounting_invoice_number: 'GEN-1', xero_invoice_id: 'legacy-id',
          xero_invoice_number: 'LEGACY-1', invoice_recovery_status: 'retry',
          invoice_recovery_next_attempt_at: '2026-12-01T12:00:00Z',
        },
      ],
    },
    query: { generate: 'true', eventId: 'complex-recovery' },
  });
  assert.equal(result.code, 200);
  const gp = result.body.bookingGroups[0].groupPayment;
  assert.equal(gp.accountingProvider, 'xero');
  assert.equal(gp.accountingInvoiceId, 'generic-id');
  assert.equal(gp.accountingInvoiceNumber, 'GEN-1');
  assert.equal(gp.xeroInvoiceId, 'legacy-id');
  assert.equal(gp.xeroInvoiceNumber, 'LEGACY-1');
  assert.equal(gp.invoiceRecoveryStatus, 'retry');
  assert.equal(gp.invoiceRecoveryNextAttemptAt, '2026-12-01T12:00:00Z');
});

test('confirmed non-member one-off Invoice / PO registration is returned without invoice or payment', async () => {
  const result = await runRoute(adminContext, true, true, {
    fixtures: {
      event: [{ id: 'simple', title: 'Meeting', tenant_id: 'tenant', status: 'published', is_complex: false }],
      booking: [{
        id: 'public-booking', event_id: 'simple', tenant_id: 'tenant',
        booking_reference: 'OOE-regression', booking_group_reference: 'OOE-regression',
        member_id: null, is_guest_booking: true, status: 'confirmed',
        payment_method: 'public_invoice_po', purchaser_context: contextSnapshot,
        total_cost: 318.6, ticket_price: 318.6,
        xero_invoice_id: null, stripe_payment_intent_id: null,
        created_at: '2026-09-20T16:25:00.000Z',
      }],
    },
    query: { generate: 'true', eventId: 'simple' },
  });
  assert.equal(result.code, 200);
  assert.equal(result.body.bookingGroups.length, 1);
  const group = result.body.bookingGroups[0];
  assert.equal(group.isPublicInvoicePo, true);
  assert.equal(group.groupPayment.bookingReference, 'OOE-regression');
  assert.equal(group.groupPayment.totalCost, 318.6);
  assert.equal(group.groupPayment.ticketTotal, null);
  assert.equal(group.groupPayment.discount, null);
  assert.equal(group.groupPayment.totalAfterDiscount, 318.6);
  assert.equal(group.groupPayment.totalsStatus, 'unavailable_gross_snapshot');
  assert.equal(group.attendees[0].ticket_price, null);
  assert.equal(group.attendees[0].ticket_price_status, 'unavailable_gross_snapshot');
  assert.equal(group.attendees[0].raw_ticket_price, 318.6);
  assert.equal(group.attendees[0].status, 'confirmed');
  assert.equal(group.attendees[0].member_id, null);
  assert.equal(group.attendees[0].price_paid, 318.6);
  assert.equal(group.attendees[0].price_paid_status, 'pending');
});

test('handler pages past server cap, scopes tenant/event/date and preserves complete PO group and value', async () => {
  const events = Array.from({ length: 5 }, (_, i) => ({ id: `event-${i}`, title: `Event ${i}`, tenant_id: 'tenant', status: 'published' }));
  const bookings = Array.from({ length: 5 }, (_, i) => ({
    id: `booking-${i}`, event_id: 'event-4', tenant_id: 'tenant', member_id: 'later-member',
    booking_group_reference: 'GROUP', payment_method: 'public_invoice_po',
    purchaser_context: contextSnapshot, ticket_price: 25, total_paid: 0,
    purchase_order_number: 'PO-5', created_at: '2026-01-20T10:00:00.000Z',
    attendee_email: `attendee-${i}@example.invalid`, status: 'confirmed',
  }));
  const result = await runRoute(adminContext, true, true, {
    fixtures: { complex_event: events, complex_event_booking: [
      ...bookings,
      { ...bookings[0], id: 'other-tenant', tenant_id: 'other' },
      { ...bookings[0], id: 'other-event', event_id: 'event-0' },
      { ...bookings[0], id: 'old', created_at: '2025-01-01T00:00:00.000Z' },
    ] },
    query: { generate: 'true', eventId: 'event-4', dateFrom: '2026-01-01', dateTo: '2026-01-31' },
  });
  assert.equal(result.code, 200);
  assert.equal(result.body.events.length, 5);
  assert.equal(result.body.bookingGroups.length, 1);
  const group = result.body.bookingGroups[0];
  assert.equal(group.isPublicInvoicePo, true);
  assert.equal(group.attendeeCount, 5);
  assert.equal(group.attendees.length, 5);
  assert.equal(group.groupPayment.totalCost, 125);
  assert.equal(group.groupPayment.purchaseOrderNumber, 'PO-5');
  assert.equal(group.publicInvoicePurchaser.email, contextSnapshot.details.email);
  // The report reads the booking pages once for registrations and once for
  // refund/credit reconciliation. Both independent readers must page fully.
  assert.deepEqual(result.ranges.filter(r => r.table === 'complex_event_booking').map(r => r.from), [0, 2, 4, 5, 0, 2, 4, 5]);
});

test('authorized report exposes source-specific complex net price without double-deducting code discount', async () => {
  const result = await runRoute(adminContext, true, true, {
    fixtures: {
      complex_event: [{
        id: 'complex-net', title: 'Complex net event', tenant_id: 'tenant',
        status: 'published', is_complex: true,
      }],
      complex_event_booking: [{
        id: 'complex-booking', event_id: 'complex-net', tenant_id: 'tenant',
        booking_reference: 'CEB-NET', booking_group_reference: 'CEB-NET',
        attendee_email: 'attendee@example.invalid', status: 'confirmed',
        ticket_price: 90, discount_amount: 10, voucher_amount: 20,
        training_fund_amount: 5, account_balance_amount: 15,
        total_paid: 90, payment_method: 'card', payment_status: 'paid',
        created_at: '2026-09-20T16:25:00.000Z',
      }],
    },
    query: { generate: 'true', eventId: 'complex-net' },
  });
  assert.equal(result.code, 200);
  assert.equal(result.body.bookingGroups.length, 1);
  assert.equal(result.body.bookingGroups[0].attendees[0].price_paid, 50);
  assert.equal(result.body.bookingGroups[0].attendees[0].price_paid_status, 'net');
  assert.equal(result.body.bookingGroups[0].attendees[0].ticket_price, 100);
  assert.equal(result.body.bookingGroups[0].attendees[0].raw_ticket_price, 90);
  assert.deepEqual(result.body.bookingGroups[0].groupPayment, {
    ...result.body.bookingGroups[0].groupPayment,
    ticketTotal: 100,
    totalCost: 90,
    totalAfterDiscount: 90,
    discount: 10,
    offerDiscount: 0,
    codeDiscount: 10,
    totalsStatus: 'available',
  });
});

test('standard PO BOGO report uses persisted gross snapshot, not discounted ticket_price', async () => {
  const snapshot = {
    classification: 'public_non_member',
    details: { email: 'buyer@example.invalid' },
    financial_snapshot: {
      version: 1,
      gross_ticket_unit_amount: 100,
      gross_ticket_total_amount: 200,
      offer_discount_amount: 100,
      total_after_offer_discount_amount: 100,
    },
  };
  const result = await runRoute(adminContext, true, true, {
    fixtures: {
      event: [{ id: 'bogo', title: 'BOGO', tenant_id: 'tenant', status: 'published' }],
      booking: [0, 1].map(index => ({
        id: `bogo-${index}`, event_id: 'bogo', tenant_id: 'tenant',
        booking_group_reference: 'BOGO-GROUP', booking_reference: `BOGO-${index}`,
        attendee_email: `a${index}@example.invalid`, status: 'confirmed',
        payment_method: 'public_invoice_po', purchaser_context: snapshot,
        ticket_price: 50, total_cost: 50,
        created_at: `2026-09-20T16:25:0${index}.000Z`,
      })),
    },
    query: { generate: 'true', eventId: 'bogo' },
  });
  const group = result.body.bookingGroups[0];
  assert.deepEqual({
    ticketTotal: group.groupPayment.ticketTotal,
    totalAfterDiscount: group.groupPayment.totalAfterDiscount,
    discount: group.groupPayment.discount,
    offerDiscount: group.groupPayment.offerDiscount,
    codeDiscount: group.groupPayment.codeDiscount,
    totalsStatus: group.groupPayment.totalsStatus,
  }, {
    ticketTotal: 200, totalAfterDiscount: 100, discount: 100,
    offerDiscount: 100, codeDiscount: 0, totalsStatus: 'available',
  });
  assert.deepEqual(group.attendees.map(attendee => attendee.ticket_price), [100, 100]);
  assert.ok(group.attendees.every(attendee => attendee.ticket_price_status === 'available'));
  assert.deepEqual(group.attendees.map(attendee => attendee.raw_ticket_price), [50, 50]);
});

test('complex discovery and booking failures are explicit, not successful empty reports', async () => {
  for (const failTable of ['complex_event', 'complex_event_booking']) {
    const result = await runRoute(adminContext, true, true, {
      failTable,
      fixtures: { complex_event: [{ id: 'complex', title: 'Complex', tenant_id: 'tenant', status: 'published' }] },
      query: { generate: 'true', eventId: 'complex' },
    });
    assert.equal(result.code, 500);
    assert.match(result.body.error, /Failed to fetch complex/);
    assert.equal(result.body.bookingGroups, undefined);
  }
});

test('import placeholders across guest/member and both booking tables are unknown, not free; tenant is isolated', async () => {
  const common = {
    tenant_id: 'tenant', status: 'confirmed', created_at: '2026-09-20T16:25:00.000Z',
    ticket_price: 0, payment_method: 'admin_import',
  };
  const result = await runRoute(adminContext, true, true, {
    fixtures: {
      event: [{ id: 'simple', tenant_id: 'tenant', status: 'published', title: 'Simple' }],
      complex_event: [{ id: 'complex', tenant_id: 'tenant', status: 'published', title: 'Complex' }],
      booking: [
        { ...common, id: 'guest', event_id: 'simple', member_id: null, is_guest_booking: true,
          total_cost: 0, booking_reference: 'IMP-1', booking_group_reference: 'IMPG-1' },
        { ...common, id: 'member', event_id: 'simple', member_id: 'member-1', is_guest_booking: false,
          total_cost: 0, booking_reference: 'IMP-2', booking_group_reference: 'IMPG-1' },
        { ...common, id: 'paid-evidence', event_id: 'simple', member_id: 'member-2',
          ticket_price: 50, total_cost: 50, booking_group_reference: 'KNOWN' },
        { ...common, id: 'foreign', tenant_id: 'other', event_id: 'simple', total_cost: 0 },
      ],
      complex_event_booking: [
        { ...common, id: 'complex-guest', event_id: 'complex', member_id: null,
          total_paid: null, booking_group_reference: 'IMPG-2' },
        { ...common, id: 'complex-member', event_id: 'complex', member_id: 'member-3',
          total_paid: 0, booking_group_reference: 'IMPG-2' },
        { ...common, id: 'foreign-complex', tenant_id: 'other', event_id: 'complex',
          total_paid: 0 },
      ],
    },
    query: { generate: 'true' },
  });
  assert.equal(result.code, 200);
  assert.equal(result.body.summary.totalBookings, 5);
  assert.equal(result.body.summary.countByMethod.admin_import, 3);
  assert.equal(result.body.summary.hasUnavailableRevenue, true);
  assert.equal(result.body.summary.hasUnavailableTicketTotal, true);
  assert.equal(result.body.summary.hasUnavailableDiscount, true);
  assert.equal(result.body.summary.hasUnavailableAfterDiscount, true);
  assert.equal(result.body.summary.hasUnavailablePricePaid, true);
  for (const group of result.body.bookingGroups.filter(group => group.groupRef?.startsWith('IMPG-'))) {
    assert.equal(group.groupPayment.paymentMethod, 'admin_import');
    assert.equal(group.groupPayment.totalCost, null);
    assert.equal(group.groupPayment.ticketTotal, null);
    assert.equal(group.groupPayment.totalAfterDiscount, null);
    assert.equal(group.groupPayment.totalsStatus, 'unavailable_import_financials');
    for (const attendee of group.attendees) {
      assert.equal(attendee.ticket_price, null);
      assert.equal(attendee.price_paid, null);
      assert.equal(attendee.price_paid_status, 'unavailable');
    }
  }
  const positive = result.body.bookingGroups.find(group => group.groupRef === 'KNOWN');
  assert.equal(positive.groupPayment.ticketTotal, 50);
  assert.equal(positive.attendees[0].price_paid, 50);
  assert.equal(positive.attendees[0].price_paid_status, 'unavailable');
});

test('report preserves free, paid, pending invoice/PO and unknown method distinctions', async () => {
  const methods = [
    { id: 'free', payment_method: 'free', ticket_price: 0, total_cost: 0 },
    { id: 'card', payment_method: 'card', ticket_price: 25, total_cost: 25, stripe_payment_intent_id: 'pi_test' },
    { id: 'invoice', payment_method: 'invoice', ticket_price: 30, total_cost: 30 },
    { id: 'po', payment_method: 'public_invoice_po', ticket_price: 40, total_cost: 40 },
    { id: 'unknown', payment_method: null, ticket_price: 35, total_cost: 35 },
  ];
  const result = await runRoute(adminContext, true, true, {
    fixtures: {
      event: [{ id: 'simple', tenant_id: 'tenant', status: 'published', title: 'Simple' }],
      booking: methods.map(row => ({
        ...row, event_id: 'simple', tenant_id: 'tenant', status: 'confirmed',
        created_at: '2026-09-20T16:25:00.000Z',
      })),
    },
    query: { eventId: 'simple' },
  });
  assert.equal(result.code, 200);
  assert.deepEqual(Object.fromEntries(result.body.bookingGroups.map(group => [
    group.attendees[0].id,
    [group.groupPayment.paymentMethod, group.attendees[0].price_paid, group.attendees[0].price_paid_status],
  ])), {
    free: ['free', 0, 'net'], card: ['card', 25, 'net'],
    invoice: ['invoice', 30, 'pending'], po: ['public_invoice_po', 40, 'pending'],
    unknown: [null, 35, 'unavailable'],
  });
});

test('missing gross or cost snapshots never fabricate canonical or legacy discount totals', async () => {
  const result = await runRoute(adminContext, true, true, {
    fixtures: {
      event: [{ id: 'simple', tenant_id: 'tenant', status: 'published' }],
      complex_event: [{ id: 'complex', tenant_id: 'tenant', status: 'published' }],
      booking: [
        { id: 'no-gross', event_id: 'simple', tenant_id: 'tenant', ticket_price: null,
          total_cost: 40, payment_method: 'invoice', status: 'confirmed' },
        { id: 'no-cost', event_id: 'simple', tenant_id: 'tenant', ticket_price: 50,
          total_cost: null, payment_method: 'invoice', status: 'confirmed' },
      ],
      complex_event_booking: [{ id: 'complex-no-price', event_id: 'complex',
        tenant_id: 'tenant', ticket_price: null, total_paid: null,
        payment_method: 'invoice', status: 'confirmed' }],
    },
    query: { generate: 'true' },
  });
  assert.equal(result.code, 200);
  assert.equal(result.body.summary.totalDiscount, 0);
  assert.equal(result.body.summary.hasUnavailableDiscount, true);
  assert.equal(result.body.summary.hasUnavailableRevenue, true);
  const groups = Object.fromEntries(result.body.bookingGroups.map(group => [group.attendees[0].id, group]));
  assert.equal(groups['no-gross'].groupPayment.totalAfterDiscount, 40);
  assert.equal(groups['no-gross'].groupPayment.ticketTotal, null);
  assert.equal(groups['no-gross'].groupPayment.discount, null);
  assert.equal(groups['no-cost'].groupPayment.totalCost, null);
  assert.equal(groups['no-cost'].groupPayment.ticketTotal, 50);
  assert.equal(groups['complex-no-price'].attendees[0].ticket_price, null);
  assert.equal(groups['complex-no-price'].attendees[0].total_cost, null);
  assert.equal(groups['complex-no-price'].groupPayment.totalAfterDiscount, null);
});

test('dedicated public PO report excludes fully cancelled standard and complex groups while keeping partially cancelled groups and leaving full report unchanged', async () => {
  const poContext = email => ({ classification: 'public_non_member', details: { email } });
  const fixtures = {
    event: [{ id: 'simple', tenant_id: 'tenant', title: 'Simple Event', status: 'published' }],
    complex_event: [{ id: 'complex', tenant_id: 'tenant', title: 'Complex Event', status: 'published' }],
    booking: [
      { id: 's-single-cancelled', event_id: 'simple', tenant_id: 'tenant', status: 'Cancelled',
        booking_reference: 'S-C1', booking_group_reference: 'S-C1', payment_method: 'public_invoice_po',
        attendee_email: 'cancelled-single@example.invalid', ticket_price: 50, total_cost: 50,
        purchaser_context: poContext('cancelled-buyer@example.invalid') },
      { id: 's-all-cancelled-1', event_id: 'simple', tenant_id: 'tenant', status: 'cancelled',
        booking_reference: 'S-AC1', booking_group_reference: 'S-ALL-CANCELLED', payment_method: 'public_invoice_po',
        attendee_email: 'ac1@example.invalid', ticket_price: 50, total_cost: 50,
        purchaser_context: poContext('all-cancelled-buyer@example.invalid') },
      { id: 's-all-cancelled-2', event_id: 'simple', tenant_id: 'tenant', status: 'CANCELLED',
        booking_reference: 'S-AC2', booking_group_reference: 'S-ALL-CANCELLED', payment_method: 'public_invoice_po',
        attendee_email: 'ac2@example.invalid', ticket_price: 50, total_cost: 50,
        purchaser_context: poContext('all-cancelled-buyer@example.invalid') },
      { id: 's-partial-active', event_id: 'simple', tenant_id: 'tenant', status: 'confirmed',
        booking_reference: 'S-P1', booking_group_reference: 'S-PARTIAL', payment_method: 'public_invoice_po',
        attendee_email: 'sp1@example.invalid', ticket_price: 50, total_cost: 50,
        purchaser_context: poContext('partial-buyer@example.invalid') },
      { id: 's-partial-cancelled', event_id: 'simple', tenant_id: 'tenant', status: 'cancelled',
        booking_reference: 'S-P2', booking_group_reference: 'S-PARTIAL', payment_method: 'public_invoice_po',
        attendee_email: 'sp2@example.invalid', ticket_price: 50, total_cost: 50,
        purchaser_context: poContext('partial-buyer@example.invalid') },
      { id: 's-active', event_id: 'simple', tenant_id: 'tenant', status: 'confirmed',
        booking_reference: 'S-OK', booking_group_reference: 'S-OK', payment_method: 'public_invoice_po',
        attendee_email: 'sok@example.invalid', ticket_price: 50, total_cost: 50,
        purchaser_context: poContext('active-buyer@example.invalid') },
    ],
    complex_event_booking: [
      { id: 'c-single-cancelled', event_id: 'complex', tenant_id: 'tenant', status: 'cancelled',
        booking_reference: 'C-C1', booking_group_reference: 'C-C1', payment_method: 'public_invoice_po',
        attendee_email: 'c-cancelled@example.invalid', ticket_price: 75, total_paid: 0,
        purchaser_context: poContext('c-cancelled-buyer@example.invalid') },
      { id: 'c-all-cancelled-1', event_id: 'complex', tenant_id: 'tenant', status: 'cancelled',
        booking_reference: 'C-AC1', booking_group_reference: 'C-ALL-CANCELLED', payment_method: 'public_invoice_po',
        attendee_email: 'cac1@example.invalid', ticket_price: 75, total_paid: 0,
        purchaser_context: poContext('c-all-cancelled-buyer@example.invalid') },
      { id: 'c-all-cancelled-2', event_id: 'complex', tenant_id: 'tenant', status: 'cancelled',
        booking_reference: 'C-AC2', booking_group_reference: 'C-ALL-CANCELLED', payment_method: 'public_invoice_po',
        attendee_email: 'cac2@example.invalid', ticket_price: 75, total_paid: 0,
        purchaser_context: poContext('c-all-cancelled-buyer@example.invalid') },
      { id: 'c-partial-active', event_id: 'complex', tenant_id: 'tenant', status: 'confirmed',
        booking_reference: 'C-P1', booking_group_reference: 'C-PARTIAL', payment_method: 'public_invoice_po',
        attendee_email: 'cp1@example.invalid', ticket_price: 75, total_paid: 0,
        purchaser_context: poContext('c-partial-buyer@example.invalid') },
      { id: 'c-partial-cancelled', event_id: 'complex', tenant_id: 'tenant', status: 'cancelled',
        booking_reference: 'C-P2', booking_group_reference: 'C-PARTIAL', payment_method: 'public_invoice_po',
        attendee_email: 'cp2@example.invalid', ticket_price: 75, total_paid: 0,
        purchaser_context: poContext('c-partial-buyer@example.invalid') },
    ],
    form: [{ id: 'f-simple', tenant_id: 'tenant', name: 'Simple Form', is_event_related: true, related_event_id: 'simple', fields: [] }],
    form_submission: [
      { id: 'sub-cancelled', tenant_id: 'tenant', form_id: 'f-simple', submitted_by_email: 'cancelled-buyer@example.invalid', submission_data: {} },
      { id: 'sub-partial', tenant_id: 'tenant', form_id: 'f-simple', submitted_by_email: 'partial-buyer@example.invalid', submission_data: {} },
      { id: 'sub-active', tenant_id: 'tenant', form_id: 'f-simple', submitted_by_email: 'active-buyer@example.invalid', submission_data: {} },
    ],
  };

  const poReport = await runRoute({ ...adminContext, roleId: 'role' }, false, true, { publicPoOnly: true, fixtures });
  assert.equal(poReport.code, 200);
  assert.deepEqual(poReport.body.bookingGroups.map(g => g.groupRef).sort(), ['C-PARTIAL', 'S-OK', 'S-PARTIAL']);
  assert.equal(poReport.body.summary.totalGroups, 3);
  assert.equal(poReport.body.summary.totalBookings, 5);
  assert.deepEqual(poReport.body.formSubmissions.map(s => s.id).sort(), ['sub-active', 'sub-partial']);
  const sPartial = poReport.body.bookingGroups.find(g => g.groupRef === 'S-PARTIAL');
  assert.deepEqual(sPartial.attendees.map(a => a.status).sort(), ['cancelled', 'confirmed']);
  const cPartial = poReport.body.bookingGroups.find(g => g.groupRef === 'C-PARTIAL');
  assert.deepEqual(cPartial.attendees.map(a => a.status).sort(), ['cancelled', 'confirmed']);

  const fullReport = await runRoute(adminContext, true, true, { fixtures, query: { generate: 'true' } });
  assert.equal(fullReport.code, 200);
  assert.deepEqual(fullReport.body.bookingGroups.map(g => g.groupRef).sort(), [
    'C-ALL-CANCELLED', 'C-C1', 'C-PARTIAL', 'S-ALL-CANCELLED', 'S-C1', 'S-OK', 'S-PARTIAL',
  ]);
  assert.equal(fullReport.body.summary.totalGroups, 7);
  assert.equal(fullReport.body.summary.totalBookings, 11);
});
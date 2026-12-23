import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { summarizeRegistrationRevenue, registrationRevenueExplanation, registrationRevenueExclusionText } from './eventRegistrationRevenue.mjs';
import { normalizeGroupPayment } from '../api/reports/_pricePaid.js';
import { projectCredits } from '../api/reports/_credits.js';
import { registrationDiscountPresentation, registrationTicketPricePresentation } from '../client/src/lib/eventRegistrationRecordedFinancial.js';

function group(source = 'standard', amount = 25) {
  const rows = [{
    _report_booking_source: source, ticket_price: source === 'complex' ? 100 : 110,
    total_cost: 110, discount_code_amount: 10, discount_amount: 10,
    voucher_amount: 20, training_fund_amount: 15, account_balance_amount: 30,
  }];
  return {
    attendees: [{ id: 'one' }, { id: 'two' }],
    groupPayment: { ...normalizeGroupPayment(rows), totalCost: 1 },
    credits: { status: 'confirmed', amount, currency: 'GBP' },
  };
}

test('source-aware value less partial/full/zero credits, unaffected by settlement or attendees', () => {
  for (const source of ['standard', 'complex']) {
    for (const [credit, expected] of [[25, 75], [100, 0], [0, 100], [110, 0]]) {
      const input = group(source, credit);
      const before = structuredClone(input);
      assert.equal(summarizeRegistrationRevenue([input]).totalRevenue, expected);
      assert.deepEqual(input, before);
    }
  }
});

test('linked legs count once and independent operations sum using the existing projection', () => {
  const row = { operation_key: 'a', leg: 'refund', amount_minor: 2500, currency: 'GBP', status: 'confirmed' };
  const input = group();
  input.credits = projectCredits([row, { ...row, leg: 'credit_note' }]);
  assert.equal(summarizeRegistrationRevenue([input]).totalRevenue, 75);
  input.credits = projectCredits([row, { ...row, operation_key: 'b', amount_minor: 500 }]);
  assert.equal(summarizeRegistrationRevenue([input]).totalRevenue, 70);
});

test('unresolved evidence, missing values and currencies never become a complete total', () => {
  const invalid = [
    ...['pending', 'failed', 'mixed', 'unavailable'].map(status => ({ status, amount: 25, currency: 'GBP' })),
    projectCredits([], { historicalUnknown: true }),
    projectCredits([{ operation_key: 'a', leg: 'refund', amount_minor: 100, currency: 'GBP', status: 'confirmed' },
      { operation_key: 'b', leg: 'credit_note', amount_minor: 100, currency: 'GBP', status: 'confirmed' }]),
    ...[null, '', NaN, Infinity, -1, true].map(amount => ({ status: 'confirmed', amount, currency: 'GBP' })),
    ...['USD', null, 'JPY', 'KWD'].map(currency => ({ status: 'confirmed', amount: 25, currency })),
    { status: 'confirmed', amount: 0, currency: 'USD' },
  ];
  for (const credits of invalid) {
    // Mixed with a countable group: the countable group is a partial total.
    const summary = summarizeRegistrationRevenue([{ ...group(), credits }, group()]);
    assert.equal(summary.totalRevenue, 75);
    assert.equal(summary.hasUnavailableRevenue, false);
    assert.equal(summary.isPartialRevenue, true);
    assert.equal(summary.revenueUnavailableGroups, 1);
    assert.equal(summary.revenueExcludedBookings, 2);
    assert.ok(registrationRevenueExplanation(summary));
    // Alone: nothing countable, so no figure.
    const alone = summarizeRegistrationRevenue([{ ...group(), credits }]);
    assert.equal(alone.totalRevenue, null);
    assert.equal(alone.hasUnavailableRevenue, true);
    assert.equal(alone.isPartialRevenue, false);
    assert.equal(alone.revenueUnavailableReason, 'no_countable_groups');
  }
  for (const base of [null, undefined, '', 'bad', Infinity, -1]) {
    const input = group();
    input.groupPayment.totalAfterDiscount = base;
    assert.equal(summarizeRegistrationRevenue([input]).totalRevenue, null);
  }
  const input = group('standard', 0);
  input.credits.currency = null;
  assert.equal(summarizeRegistrationRevenue([input]).totalRevenue, 100);
});

test('whole-filter pennies are stable across pages and filtered attendee subsets', () => {
  const groups = Array.from({ length: 30 }, () => group());
  assert.equal(summarizeRegistrationRevenue(groups).totalRevenue, 2250);
  assert.equal(summarizeRegistrationRevenue(groups.slice(0, 2)).totalRevenue, 150);
  assert.equal(summarizeRegistrationRevenue([{ ...groups[0], attendees: [{ id: 'two' }] }]).totalRevenue, 75);
  const fractional = Array.from({ length: 100 }, () => ({
    groupPayment: { totalAfterDiscount: 0.3 },
    credits: { status: 'confirmed', amount: 0.1, currency: 'GBP' },
  }));
  assert.equal(summarizeRegistrationRevenue(fractional).totalRevenue, 20);
  assert.equal(summarizeRegistrationRevenue([]).totalRevenue, 0);
});

test('actual client summary and API summary share the contract after attachment, without touching Stripe', () => {
  const client = readFileSync(new URL('../client/src/pages/EventRegistrationReport.jsx', import.meta.url), 'utf8');
  const api = readFileSync(new URL('../api/_routes/reports/event-registration-report.js', import.meta.url), 'utf8');
  const block = client.slice(client.indexOf('  const filteredSummary = useMemo('), client.indexOf('  const totalPages ='));
  const groups = [group(), group('complex')];
  const result = new Function('useMemo', 'filteredGroups', 'totalAttendees',
    'summarizeRegistrationRevenue', 'summarizeRegistrationCredits', 'financialAmount', 'isGrossSnapshotUnavailable',
    'registrationDiscountPresentation', 'registrationTicketPricePresentation',
    `${block}; return filteredSummary;`)(
    fn => fn(), groups, 4, summarizeRegistrationRevenue, () => ({}),
    value => value == null ? null : Number(value), () => false,
    registrationDiscountPresentation, registrationTicketPricePresentation,
  );
  assert.equal(result.totalRevenue, 150);
  assert.equal(result.totalStripePayments, 0);
  const summaryStart = api.indexOf('      summary = {');
  const summaryEnd = api.indexOf('\n      };', summaryStart) + '\n      };'.length;
  const bindings = {
    summarizeRegistrationRevenue, bookingGroups: groups,
    totalVoucher: 0, totalTrainingFund: 0, totalDiscount: 0,
    totalAccountPayments: 0, totalStripePayments: 99,
    hasUnavailableTicketTotal: false, hasUnavailableDiscount: false,
    hasUnavailableAfterDiscount: false, hasUnavailablePricePaid: false,
    countByMethod: {}, countByStatus: {}, allBookings: [],
    groupMap: new Map(), commercialAllocations: [],
  };
  const server = new Function(...Object.keys(bindings),
    `let summary; ${api.slice(summaryStart, summaryEnd)}; return summary;`)(...Object.values(bindings));
  assert.equal(server.totalRevenue, result.totalRevenue);
  assert.equal(server.totalStripePayments, 99);
  groups[0].credits.status = 'pending';
  const partialServer = new Function(...Object.keys(bindings),
    `let summary; ${api.slice(summaryStart, summaryEnd)}; return summary;`)(...Object.values(bindings));
  assert.equal(partialServer.totalRevenue, 75);
  assert.equal(partialServer.isPartialRevenue, true);
  assert.equal(partialServer.revenueUnavailableGroups, 1);
  assert.deepEqual(partialServer.revenueExcludedByReason, { unverified_credits: { groups: 1, bookings: 2 } });
  groups[1].credits.status = 'pending';
  const unavailableServer = new Function(...Object.keys(bindings),
    `let summary; ${api.slice(summaryStart, summaryEnd)}; return summary;`)(...Object.values(bindings));
  assert.equal(unavailableServer.totalRevenue, null);
  assert.equal(unavailableServer.hasUnavailableRevenue, true);
  assert.equal(unavailableServer.revenueUnavailableGroups, 2);
  assert.match(api, /await attachReportCredits[\s\S]*?summary = \{\s*\.\.\.summarizeRegistrationRevenue\(bookingGroups\)/);
  assert.ok(client.indexOf('summarizeRegistrationRevenue(filteredGroups)') < client.indexOf('const paginatedGroups'));
  assert.match(client, /else totalStripePayments \+= cost - codeDiscount/);
});

test('all countable groups produce a complete, non-partial total', () => {
  const summary = summarizeRegistrationRevenue([group(), group('complex')]);
  assert.equal(summary.totalRevenue, 150);
  assert.equal(summary.isPartialRevenue, false);
  assert.equal(summary.hasUnavailableRevenue, false);
  assert.equal(summary.revenueUnavailableGroups, 0);
  assert.equal(summary.revenueExcludedBookings, 0);
  assert.deepEqual(summary.revenueExcludedByReason, {});
});

function importedGroup(attendees = 1) {
  return {
    attendees: Array.from({ length: attendees }, (_, i) => ({ id: `imp-${i}` })),
    groupPayment: normalizeGroupPayment([{ _report_booking_source: 'standard', payment_method: 'admin_import',
      ticket_price: 0, total_cost: 0, discount_code_amount: 0 }]),
    credits: { status: 'confirmed', amount: 0, currency: 'GBP' },
  };
}

test('mixed groups total the countable ones and break exclusions down per reason', () => {
  const pending = { ...group(), credits: { status: 'pending', amount: 25, currency: 'GBP' } };
  const usd = { ...group(), credits: { status: 'confirmed', amount: 0, currency: 'USD' } };
  const missing = group();
  missing.groupPayment = { ...missing.groupPayment, totalAfterDiscount: null, totalsStatus: 'unavailable_missing_base' };
  const summary = summarizeRegistrationRevenue([group(), importedGroup(3), pending, usd, missing]);
  assert.equal(summary.totalRevenue, 75);
  assert.equal(summary.isPartialRevenue, true);
  assert.equal(summary.revenueCountedGroups, 1);
  assert.equal(summary.revenueUnavailableGroups, 4);
  assert.equal(summary.revenueExcludedBookings, 9);
  assert.deepEqual(summary.revenueExcludedByReason, {
    imported_without_price: { groups: 1, bookings: 3 },
    unverified_credits: { groups: 1, bookings: 2 },
    currency: { groups: 1, bookings: 2 },
    missing_base: { groups: 1, bookings: 2 },
  });
  assert.equal(registrationRevenueExclusionText(summary),
    'excludes 9 bookings (3 imported with no recorded price; 2 with no recorded booking value; 2 with unconfirmed credits; 2 with incompatible or missing currency)');
});

test('imported-only exclusions are described as imported bookings', () => {
  const groups = [group(), ...Array.from({ length: 24 }, () => importedGroup())];
  const summary = summarizeRegistrationRevenue(groups);
  assert.equal(summary.totalRevenue, 75);
  assert.equal(summary.isPartialRevenue, true);
  assert.deepEqual(Object.keys(summary.revenueExcludedByReason), ['imported_without_price']);
  assert.equal(registrationRevenueExclusionText(summary), 'excludes 24 bookings (24 imported with no recorded price)');
  assert.doesNotMatch(registrationRevenueExclusionText(summary), /booking value/);
  assert.equal(registrationRevenueExclusionText(summarizeRegistrationRevenue([group(), importedGroup()])),
    'excludes 1 booking (1 imported with no recorded price)');
});

test('all excluded groups and out-of-range totals remain unavailable', () => {
  const allExcluded = summarizeRegistrationRevenue([importedGroup(2), importedGroup(1)]);
  assert.equal(allExcluded.totalRevenue, null);
  assert.equal(allExcluded.hasUnavailableRevenue, true);
  assert.equal(allExcluded.isPartialRevenue, false);
  assert.equal(allExcluded.revenueUnavailableReason, 'no_countable_groups');
  assert.equal(allExcluded.revenueExcludedBookings, 3);
  const huge = Array.from({ length: 3 }, () => ({
    attendees: [{ id: 'x' }],
    groupPayment: { totalAfterDiscount: Number.MAX_SAFE_INTEGER / 100 },
    credits: { status: 'confirmed', amount: 0, currency: 'GBP' },
  }));
  const range = summarizeRegistrationRevenue([...huge, importedGroup()]);
  assert.equal(range.totalRevenue, null);
  assert.equal(range.hasUnavailableRevenue, true);
  assert.equal(range.isPartialRevenue, false);
  assert.equal(range.revenueUnavailableReason, 'amount_range');
  assert.equal(range.revenueUnavailableReasons.amount_range, 1);
  assert.match(registrationRevenueExplanation(range), /supported range/);
});

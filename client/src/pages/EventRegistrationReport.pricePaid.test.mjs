import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { formatRegistrationPricePaid } from '../lib/eventRegistrationPricePaid.js';
import {
  buildFinancialTotalsRow, financialAmount, financialExport, financialCurrency, paymentMethodLabel,
} from '../lib/eventRegistrationFinancial.js';
import {
  registrationTicketPriceExport, registrationDiscountExport,
} from '../lib/eventRegistrationRecordedFinancial.js';
import { formatRegistrationCreditsExport } from '../lib/eventRegistrationCredits.js';

const source = readFileSync(new URL('./EventRegistrationReport.jsx', import.meta.url), 'utf8');

test('report omits the removed financial explanation', () => {
  assert.doesNotMatch(source, /text-price-paid-explanation|Price Paid is the net ticket price|Reloading reads local records only/);
});

test('price paid formatter exports positive paid amounts as plain decimals and 0.00 otherwise', () => {
  assert.equal(formatRegistrationPricePaid({ price_paid_status: 'net', price_paid: 12 }), '12.00');
  assert.equal(formatRegistrationPricePaid({ price_paid_status: 'net', price_paid: 12.345 }), '12.35');
  assert.equal(formatRegistrationPricePaid({ price_paid_status: 'net', price_paid: 0 }), '0.00');
  assert.equal(formatRegistrationPricePaid({ price_paid_status: 'net', price_paid: -5 }), '0.00');
  assert.equal(formatRegistrationPricePaid({ price_paid_status: 'net', price_paid: null }), '0.00');
  assert.equal(formatRegistrationPricePaid({ price_paid_status: 'proposal_attributed', price_paid: 150 }), '150.00');
  assert.equal(formatRegistrationPricePaid({ price_paid_status: 'proposal_attributed', price_paid: 0 }), '0.00');
  assert.equal(formatRegistrationPricePaid({ price_paid_status: 'proposal_pending', price_paid: 150 }), '0.00');
  assert.equal(formatRegistrationPricePaid({ price_paid_status: 'pending', price_paid: 19.5 }), '0.00');
  assert.equal(formatRegistrationPricePaid({ price_paid_status: 'pending', price_paid: null }), '0.00');
  assert.equal(formatRegistrationPricePaid({ price_paid_status: 'unavailable', price_paid: null }), '0.00');
  assert.equal(formatRegistrationPricePaid({}), '0.00');
});

test('financial export columns use stable keys in accounting order', () => {
  const ticketPriceIndex = source.indexOf("{ key: 'std:ticketPrice'");
  const groupDiscountIndex = source.indexOf("{ key: 'std:groupDiscount'");
  const groupTotalIndex = source.indexOf("{ key: 'std:groupTotal'");
  const voucherIndex = source.indexOf("{ key: 'std:voucher'");
  const trainingFundIndex = source.indexOf("{ key: 'std:trainingFund'");
  const pricePaidIndex = source.indexOf("{ key: 'std:pricePaid'");
  assert.ok(ticketPriceIndex >= 0);
  assert.ok(
    ticketPriceIndex < groupDiscountIndex
      && groupDiscountIndex < groupTotalIndex
      && groupTotalIndex < voucherIndex
      && voucherIndex < trainingFundIndex
      && trainingFundIndex < pricePaidIndex,
  );
  assert.match(source, /key: 'std:groupTotal', label: 'Total after Discount'/);
  assert.match(source, /gp\.totalAfterDiscount/);
  assert.match(
    source,
    /key: 'std:groupTotal'[\s\S]*?gp\.totalAfterDiscount/,
    'the CSV total must use the canonical intermediate total',
  );
  assert.match(source, /const cost = financialAmount\(gp\.totalCost\)/);
  assert.match(source, /const codeDiscount = financialAmount\(gp\.codeDiscount\)/);
   assert.match(source, /summarizeRegistrationRevenue\(filteredGroups\)/);
   assert.doesNotMatch(source, /totalRevenue \+= cost - codeDiscount/);
  assert.equal(financialAmount(null), null);
  assert.equal(financialExport(null), '0.00');
  assert.equal(financialCurrency(0), '£0.00');

  // Exercise the page's actual introduction effect. Existing deselections
  // remain untouched while the newly introduced Price Paid key is selected.
  const introductionSource = source.slice(
    source.indexOf('  // Default new columns to selected'),
    source.indexOf('  const toggleColumn ='),
  );
  const state = { selected: new Set(['std:event']) };
  const knownColumnKeysRef = { current: new Set(['std:event', 'std:ticketPrice']) };
  const allColumnKeys = ['std:event', 'std:ticketPrice', 'std:pricePaid'];
  let scheduledUpdater;
  const setSelectedColumnKeys = (updater) => { scheduledUpdater = updater; };
  const useEffect = (callback) => callback();
  new Function(
    'allColumnKeys',
    'knownColumnKeysRef',
    'setSelectedColumnKeys',
    'useEffect',
    introductionSource,
  )(allColumnKeys, knownColumnKeysRef, setSelectedColumnKeys, useEffect);
  // Mirror React concurrent scheduling: the ref has advanced before the
  // functional state updater runs.
  state.selected = scheduledUpdater(state.selected);
  assert.deepEqual([...state.selected], ['std:event', 'std:pricePaid']);

  // Exercise the actual picker toggle handler in both directions.
  const toggleSource = source.slice(
    source.indexOf('  const toggleColumn ='),
    source.indexOf('  const filteredSummary ='),
  );
  const applySelectedUpdate = (updater) => { state.selected = updater(state.selected); };
  new Function('setSelectedColumnKeys', `${toggleSource}; toggleColumn('std:pricePaid');`)(
    applySelectedUpdate,
  );
  assert.equal(state.selected.has('std:pricePaid'), false);
  new Function('setSelectedColumnKeys', `${toggleSource}; toggleColumn('std:pricePaid');`)(
    applySelectedUpdate,
  );
  assert.equal(state.selected.has('std:pricePaid'), true);
});

test('table uses warning presentation while CSV exports numeric Price Paid', () => {
  assert.equal((source.match(/<RegistrationPricePaid attendee=\{attendee\}/g) || []).length, 2);
  assert.match(source, /key: 'std:pricePaid'.*formatRegistrationPricePaid\(a\)/);
  assert.match(source, /aria-label=\{UNPAID_EXPLANATION\}/);
  assert.match(source, /<TooltipContent>\{UNPAID_EXPLANATION\}<\/TooltipContent>/);
  assert.match(
    source,
    /for \(const group of filteredGroups\)[\s\S]*?rows\.push\(orderedColumns\.map\(c =>/,
    'CSV rows must continue to come from the filtered report groups',
  );
  assert.match(source, /data-testid=\{`text-price-paid-\$\{attendee\.id\}`\}/);
});

test('table financial columns and whole-filter footer use canonical totals in order', () => {
  const headerStart = source.indexOf('<th className="pb-3 pr-3 font-medium text-muted-foreground whitespace-nowrap text-right">Ticket Price</th>');
  const headerEnd = source.indexOf('<th className="pb-3 pr-3 font-medium text-muted-foreground whitespace-nowrap">Method</th>', headerStart);
  const financialHeaders = source.slice(headerStart, headerEnd);
  for (const label of ['Ticket Price', 'Discount', 'Total after Discount', 'Voucher', 'Fund', 'Price Paid']) {
    assert.ok(financialHeaders.indexOf(label) >= 0, `missing ${label}`);
  }
  assert.ok(financialHeaders.indexOf('Discount') < financialHeaders.indexOf('Total after Discount'));
  assert.ok(financialHeaders.indexOf('Fund') < financialHeaders.indexOf('Price Paid'));
  assert.match(source, /const afterDiscount = financialAmount\(gp\.totalAfterDiscount\)/);
  assert.match(source, /if \(afterDiscount === null\) hasUnavailableAfterDiscount = true/);
  assert.match(source, /else totalAfterDiscount \+= afterDiscount/);
  assert.match(source, /if \(discountPresentation\.partial\) hasUnavailableDiscountTotal = true/);
  assert.match(source, /if \(discountPresentation\.amount !== null\) \{\s*totalDiscount \+= discountPresentation\.amount/);
  assert.match(source, /totalFooterDiscount \+= Math\.round\(Math\.abs\(discountPresentation\.amount\) \* 100\) \/ 100/);
  assert.match(source, /hasUnavailableAfterDiscount \? 'Unavailable' : formatCurrency\(filteredSummary\.totalAfterDiscount\)/);
  assert.match(source, /hasUnavailablePricePaid \? 'Unavailable' : formatCurrency\(filteredSummary\.totalPricePaid\)/);
});

test('unavailable historical gross snapshots are never rendered or exported as zero', () => {
  assert.match(source, /key: 'std:ticketPrice'.*registrationTicketPriceExport\(a\)/);
  assert.match(source, /return registrationDiscountExport\(gp\)/);
  assert.equal((source.match(/<RegistrationTicketPrice attendee=\{attendee\}/g) || []).length, 2);
  assert.equal((source.match(/<RegistrationDiscount payment=\{gp\}/g) || []).length, 2);
  const footer = source.slice(source.indexOf('<tfoot>'), source.indexOf('</tfoot>'));
  assert.doesNotMatch(footer, /hasUnavailableTicketTotal|hasUnavailableDiscount/);
  assert.match(footer, /formatCurrency\(filteredSummary\.totalTicketPrice\)/);
  assert.match(footer, /formatCurrency\(filteredSummary\.totalFooterDiscount\)/);
});

test('payment labels use explicit intent in both badge and CSV, not total cost', () => {
  assert.equal(paymentMethodLabel('admin_import'), 'Imported (financial history unavailable)');
  assert.equal(paymentMethodLabel(null), 'Unknown');
  assert.equal(paymentMethodLabel('free'), 'Free');
  assert.match(source, /function PaymentMethodBadge\(\{ method \}\)/);
  assert.match(source, /const label = paymentMethodLabel\(method\)/);
  assert.match(source, /key: 'std:paymentMethod'[\s\S]*?paymentMethodLabel\(gp\.paymentMethod\)/);
  assert.doesNotMatch(source, /Number\(totalCost\) === 0/);
});

test('removed financial explanation is not retained elsewhere in the report', () => {
  assert.doesNotMatch(source, /net ticket price after discounts and credits|not a payment-provider settlement or refund ledger|Pending\/unpaid amounts have not been received/);
});

test('CSV export marks all eight monetary columns summable, deduplicates multi-attendee groups, and appends a Total row', () => {
  const summableKeys = [
    'std:ticketPrice',
    'std:groupDiscount',
    'std:groupTotal',
    'std:voucher',
    'std:trainingFund',
    'std:pricePaid',
    'std:credits',
    'std:accountAmount',
  ];
  for (const key of summableKeys) {
    assert.match(source, new RegExp(`key: '${key}'[\\s\\S]*?summable: true`), `${key} must be marked summable`);
  }
  assert.match(source, /const totalsRow = buildFinancialTotalsRow\(orderedColumns, rows\)/);
  assert.match(source, /const csvRows = totalsRow \? \[headers, \.\.\.rows, totalsRow\] : \[headers, \.\.\.rows\]/);

  // Simulate exporting a mixed set of registrations:
  // 1) Multi-attendee paid group (2 attendees) with discount, voucher, training fund, confirmed credit, account amount
  // 2) Sales opportunity group with proposal_pending (should export 0.00 across financial columns)
  // 3) Sales opportunity group with proposal_attributed (paid) and unconfirmed/unavailable credit
  // 4) Unpaid pending Invoice / PO group (Price Paid must export 0.00)
  const columns = [
    { key: 'std:event', label: 'Event', get: ({ group }) => group.eventTitle },
    { key: 'std:name', label: 'Name', get: ({ a }) => a.name },
    { key: 'std:ticketPrice', label: 'Ticket Price', get: ({ a }) => registrationTicketPriceExport(a), summable: true },
    { key: 'std:groupDiscount', label: 'Discount', get: ({ gp, isFirstInGroup }) => (isFirstInGroup ? registrationDiscountExport(gp) : ''), summable: true },
    { key: 'std:groupTotal', label: 'Total after Discount', get: ({ gp, isFirstInGroup }) => (isFirstInGroup ? financialExport(gp.totalAfterDiscount) : ''), summable: true },
    { key: 'std:voucher', label: 'Voucher Amount', get: ({ gp, isFirstInGroup }) => (isFirstInGroup ? financialExport(gp.voucherAmount) : ''), summable: true },
    { key: 'std:trainingFund', label: 'Training Fund', get: ({ gp, isFirstInGroup }) => (isFirstInGroup ? financialExport(gp.trainingFundAmount) : ''), summable: true },
    { key: 'std:pricePaid', label: 'Price Paid', get: ({ a }) => formatRegistrationPricePaid(a), summable: true },
    { key: 'std:credits', label: 'Credits', get: ({ group, isFirstInGroup }) => (isFirstInGroup ? formatRegistrationCreditsExport(group.credits) : ''), summable: true },
    { key: 'std:accountAmount', label: 'Account Amount', get: ({ gp, isFirstInGroup }) => (isFirstInGroup ? financialExport(gp.accountAmount) : ''), summable: true },
  ];

  const groups = [
    {
      eventTitle: 'Annual Conf',
      groupPayment: { discount: 20, totalAfterDiscount: 180, voucherAmount: 15, trainingFundAmount: 10, accountAmount: 5 },
      credits: { status: 'confirmed', amount: 25.5, currency: 'GBP' },
      attendees: [
        { name: 'Alice', ticket_price: 100, price_paid_status: 'net', price_paid: 75 },
        { name: 'Bob', ticket_price: 100, price_paid_status: 'net', price_paid: 75 },
      ],
    },
    {
      eventTitle: 'Annual Conf',
      groupPayment: { discount: null, totalAfterDiscount: null, voucherAmount: null, trainingFundAmount: null, accountAmount: null },
      credits: { status: 'confirmed', amount: 0, currency: 'GBP' },
      attendees: [
        { name: 'Pending Opp', ticket_price: 120, price_paid_status: 'proposal_pending', price_paid: 120 },
      ],
    },
    {
      eventTitle: 'Annual Conf',
      groupPayment: { discount: 0, totalAfterDiscount: 120.25, voucherAmount: 0, trainingFundAmount: 0, accountAmount: 0 },
      credits: { status: 'unavailable', amount: null, reasonCode: 'unresolved_record' },
      attendees: [
        { name: 'Attributed Opp', ticket_price: 120.25, price_paid_status: 'proposal_attributed', price_paid: 120.25 },
      ],
    },
    {
      eventTitle: 'Annual Conf',
      groupPayment: { totalsStatus: 'unavailable_gross_snapshot', discount: null, codeDiscount: 5.5, totalAfterDiscount: 94.5, voucherAmount: 0, trainingFundAmount: 0, accountAmount: null },
      credits: { status: 'unavailable', amount: null, reasonCode: 'amount_not_recorded' },
      attendees: [
        { name: 'Unpaid PO', payment_method: 'public_invoice_po', ticket_price_status: 'unavailable_gross_snapshot', ticket_price: null, raw_ticket_price: 100, price_paid_status: 'pending', price_paid: 94.5 },
      ],
    },
  ];

  const rows = [];
  for (const group of groups) {
    const gp = group.groupPayment || {};
    group.attendees.forEach((a, idx) => {
      const ctx = { group, a, gp, isFirstInGroup: idx === 0 };
      rows.push(columns.map((c) => c.get(ctx)));
    });
  }

  assert.deepEqual(rows, [
    ['Annual Conf', 'Alice', '100.00', '-20.00', '180.00', '15.00', '10.00', '75.00', '25.50', '5.00'],
    ['Annual Conf', 'Bob', '100.00', '', '', '', '', '75.00', '', ''],
    ['Annual Conf', 'Pending Opp', '0.00', '0.00', '0.00', '0.00', '0.00', '0.00', '0.00', '0.00'],
    ['Annual Conf', 'Attributed Opp', '120.25', '0.00', '120.25', '0.00', '0.00', '120.25', '0.00', '0.00'],
    ['Annual Conf', 'Unpaid PO', '100.00', '-5.50', '94.50', '0.00', '0.00', '0.00', '0.00', '0.00'],
  ]);

  // Every non-blank cell in every summable column must be a plain two-decimal numeric string
  for (const row of rows) {
    columns.forEach((col, i) => {
      if (col.summable && row[i] !== '') {
        assert.match(row[i], /^-?\d+\.\d{2}$/, `${col.label} cell ${row[i]} must be plain two-decimal numeric`);
      }
    });
  }

  const totalsRow = buildFinancialTotalsRow(columns, rows);
  assert.deepEqual(totalsRow, [
    'Total', '', '420.25', '-25.50', '394.75', '15.00', '10.00', '270.25', '25.50', '5.00',
  ]);
});
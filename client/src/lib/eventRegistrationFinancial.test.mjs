import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildFinancialTotalsRow, financialAmount, financialCurrency, financialExport, paymentMethodLabel,
} from './eventRegistrationFinancial.js';

test('payment labels are based on explicit intention, not cost or guest/member status', () => {
  for (const [method, label] of [
    ['admin_import', 'Imported (financial history unavailable)'],
    ['free', 'Free'],
    ['card', 'Stripe'],
    ['account', 'Account'],
    ['account_balance', 'Account Balance'],
    ['invoice', 'Invoice'],
    ['public_invoice_po', 'Invoice / PO'],
    ['voucher', 'Voucher'],
    ['training_fund', 'Training Fund'],
    [null, 'Unknown'],
    ['unexpected', 'Unknown'],
  ]) {
    assert.equal(paymentMethodLabel(method), label);
  }
});

test('missing financial amounts stay Unavailable on screen and export as 0.00 in CSV', () => {
  for (const value of [null, undefined, '', 'not a number', NaN, Infinity]) {
    assert.equal(financialAmount(value), null);
    assert.equal(financialExport(value), '0.00');
    assert.equal(financialCurrency(value), 'Unavailable');
  }
  assert.equal(financialAmount(0), 0);
  assert.equal(financialExport(0), '0.00');
  assert.equal(financialExport(-0), '0.00');
  assert.equal(financialExport(-0.001), '0.00');
  assert.equal(financialExport(12.5), '12.50');
  assert.equal(financialExport(-8.25), '-8.25');
  assert.equal(financialCurrency(0), '£0.00');
});

test('buildFinancialTotalsRow sums selected monetary columns with cent-safe arithmetic and labels first non-totalled column', () => {
  const columns = [
    { key: 'std:event', label: 'Event' },
    { key: 'std:name', label: 'Name' },
    { key: 'std:ticketPrice', label: 'Ticket Price', summable: true },
    { key: 'std:groupDiscount', label: 'Discount', summable: true },
    { key: 'std:groupTotal', label: 'Total after Discount', summable: true },
    { key: 'std:pricePaid', label: 'Price Paid', summable: true },
  ];
  const rows = [
    ['Annual Conf', 'Alice', '166.67', '-12.75', '153.92', '0.10'],
    // Second attendee in same multi-attendee group leaves group-level columns blank
    ['Annual Conf', 'Bob', '166.67', '', '', '0.20'],
    ['Annual Conf', 'Carol', '166.67', '-3.50', '163.17', '0.00'],
  ];
  assert.deepEqual(
    buildFinancialTotalsRow(columns, rows),
    ['Total', '', '500.01', '-16.25', '317.09', '0.30'],
  );
});

test('buildFinancialTotalsRow handles all-summable and no-summable column selections', () => {
  const summableOnly = [
    { key: 'std:ticketPrice', label: 'Ticket Price', summable: true },
    { key: 'std:pricePaid', label: 'Price Paid', summable: true },
  ];
  assert.deepEqual(
    buildFinancialTotalsRow(summableOnly, [['10.00', '0.00'], ['25.50', '25.50']]),
    ['35.50', '25.50'],
  );

  const nonSummableOnly = [
    { key: 'std:event', label: 'Event' },
    { key: 'std:name', label: 'Name' },
  ];
  assert.equal(buildFinancialTotalsRow(nonSummableOnly, [['Annual Conf', 'Alice']]), null);
  assert.equal(buildFinancialTotalsRow([], []), null);
});
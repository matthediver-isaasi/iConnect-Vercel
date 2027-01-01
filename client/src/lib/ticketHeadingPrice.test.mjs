import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ticketHeadingPrice } from './ticketHeadingPrice.js';

const ordinary = { isGroupLimited: false };

test('free ticket headings read Free, whatever price is left on the ticket', () => {
  for (const price of ['0', '', undefined, '25']) {
    assert.equal(ticketHeadingPrice({ is_free: true, price }, ordinary), 'Free');
  }
});

test('group-only ticket headings read Free', () => {
  for (const price of ['0', '', undefined, '25']) {
    assert.equal(ticketHeadingPrice({ is_free: false, price }, { isGroupLimited: true }), 'Free');
  }
});

test('paid ticket headings show the price', () => {
  assert.equal(ticketHeadingPrice({ is_free: false, price: '25' }, ordinary), '£25');
  assert.equal(ticketHeadingPrice({ price: '12.50' }, ordinary), '£12.50');
  assert.equal(ticketHeadingPrice({ is_free: false, price: '' }, ordinary), '£0.00');
});

for (const page of ['CreateEvent', 'EditEvent', 'CreateComplexEvent']) {
  test(`${page} ticket headings use the shared price rule`, () => {
    const source = readFileSync(new URL(`../pages/${page}.jsx`, import.meta.url), 'utf8');
    assert.match(source, /<span[^>]*>\{ticketHeadingPrice\(ticket, \{ isGroupLimited \}\)\}<\/span>/);
  });
}

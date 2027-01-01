import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { JSDOM } from 'jsdom';
import ComplexEventTicketManager from './ComplexEventTicketManager.jsx';

// The test runner compiles JSX to React.createElement, including in the component.
globalThis.React = React;

// The price is the first item on the line under the ticket name.
function headingPrice(ticket) {
  const html = renderToStaticMarkup(
    <ComplexEventTicketManager
      ticketClasses={[{ id: 't1', name: 'Delegate', role_ids: [], ...ticket }]}
      setTicketClasses={() => {}}
    />,
  );
  const { document } = new JSDOM(html).window;
  return document.querySelector('[data-testid="ticket-header-t1"] .text-sm.text-slate-500 > span').textContent;
}

test('free multi-day ticket headings read Free, whatever price is left on the ticket', () => {
  for (const price of ['0', '', undefined, '25']) {
    assert.equal(headingPrice({ is_free: true, price }), 'Free');
  }
});

test('paid multi-day ticket headings show the price', () => {
  assert.equal(headingPrice({ is_free: false, price: '25' }), '£25');
  assert.equal(headingPrice({ price: '12.50' }), '£12.50');
  assert.equal(headingPrice({ is_free: false, price: '' }), '£0.00');
});

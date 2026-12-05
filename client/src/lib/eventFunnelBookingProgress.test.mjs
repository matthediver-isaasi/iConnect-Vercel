import test from 'node:test';
import assert from 'node:assert/strict';
import { funnelAwaitingBooking, funnelBookingInProgress } from './eventFunnelBookingProgress.mjs';

test('submission and card verification are busy, but entering card details is not', () => {
  assert.equal(funnelBookingInProgress({ finalizing: true }), true);
  assert.equal(funnelBookingInProgress({ cardSubmitting: true, payment: {} }), true);
  assert.equal(funnelBookingInProgress({ payment: {}, order: { state: 'payable', paymentMethod: 'card' } }), false);
  assert.equal(funnelBookingInProgress({ busy: 'summary' }), false);
});
test('confirmation removes the mask immediately, even while refreshing and generating invoices', () => {
  for (const paymentMethod of ['card', 'account', 'public_invoice_po', 'free']) {
    assert.equal(funnelBookingInProgress({ order: { state: 'confirmed', paymentMethod, invoiceStatus: 'pending' },
      finalizing: true, cardSubmitting: true, busy: 'status' }), false);
  }
});
test('known booking progress stays visible between status reads; uncertainty and errors remain recoverable', () => {
  for (const state of ['confirming', 'processing', 'succeeded']) {
    const order = { state, paymentMethod: 'card' };
    assert.equal(funnelAwaitingBooking(order), true);
    assert.equal(funnelBookingInProgress({ order }), true);
    assert.equal(funnelBookingInProgress({ order, error: new Error('Unavailable') }), false);
  }
  for (const state of ['failed', 'cancelled', 'payment_uncertain', 'requires_action']) {
    const order = { state, paymentMethod: 'card' };
    assert.equal(funnelAwaitingBooking(order), false);
    assert.equal(funnelBookingInProgress({ order }), false);
  }
  assert.equal(funnelAwaitingBooking({ state: 'payable', paymentMethod: 'account' }), true);
  assert.equal(funnelAwaitingBooking({ state: 'payable', paymentMethod: 'card' }), false);
});

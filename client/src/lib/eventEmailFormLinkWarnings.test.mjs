import test from 'node:test';
import assert from 'node:assert/strict';
import { findFormLinksMissingBookingId } from './eventEmailFormLinkWarnings.js';

const forms = [{ slug: 'dietary-access', title: 'Dietary & access' }];

test('warns for booking-form links without a booking ID', () => {
  const body = '<p><a href="https://www.graduatefutures.org/FormView?slug=dietary-access">Form</a></p>';
  assert.deepEqual(findFormLinksMissingBookingId(body, forms), [{ slug: 'dietary-access', title: 'Dietary & access' }]);
  assert.equal(findFormLinksMissingBookingId('<a href="/dietary-access">x</a>', forms).length, 1);
  assert.equal(findFormLinksMissingBookingId('Fill in https://x.org/FormView?slug=dietary-access', forms).length, 1);
});

test('no warning when booking_id is present or the link is unrelated', () => {
  for (const body of [
    '<a href="/FormView?slug=dietary-access&amp;booking_id={{booking_id}}">https://x.org/FormView?slug=dietary-access</a>',
    '<a href="/FormView?slug=other">x</a>',
    'https://x.org/FormView?slug=dietary-access&booking_id=[[booking.id]]',
    '',
  ]) assert.deepEqual(findFormLinksMissingBookingId(body, forms), []);
  assert.deepEqual(findFormLinksMissingBookingId('<a href="/dietary-access">x</a>', []), []);
});

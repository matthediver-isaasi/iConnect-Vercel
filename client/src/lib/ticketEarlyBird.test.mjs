import test from 'node:test';
import assert from 'node:assert/strict';
import { ticketEarlyBirdValues, validateTicketEarlyBird } from './ticketEarlyBird.js';

const ticket = {
  name: 'Standard',
  price: '50',
  is_free: false,
  early_bird_enabled: true,
  early_bird_price: '40',
  early_bird_deadline: '2999-01-01T09:00',
};
const off = { early_bird_enabled: false, early_bird_price: null, early_bird_deadline: null };
const paid = { isGroupLimited: false };

for (const [label, overrides, options] of [
  ['free', { is_free: true, price: '0' }, paid],
  ['group-limited', {}, { isGroupLimited: true }],
]) {
  test(`${label} tickets skip the early bird check and save no early bird values`, () => {
    // Left-over settings that would fail the check if it ran.
    const hidden = { ...ticket, ...overrides, early_bird_price: '999', early_bird_deadline: '2000-01-01T09:00' };
    assert.equal(validateTicketEarlyBird(hidden, options), null);
    assert.deepEqual(ticketEarlyBirdValues(hidden, options), off);
  });
}

test('paid tickets keep their early bird values', () => {
  assert.equal(validateTicketEarlyBird(ticket, paid), null);
  assert.deepEqual(ticketEarlyBirdValues(ticket, paid), {
    early_bird_enabled: true,
    early_bird_price: 40,
    early_bird_deadline: '2999-01-01T09:00',
  });
});

test('paid tickets with invalid early bird settings are rejected', () => {
  for (const [overrides, message] of [
    [{ early_bird_price: '' }, /greater than zero/],
    [{ early_bird_price: '50' }, /less than the standard price/],
    [{ early_bird_deadline: '' }, /set an early bird deadline/],
    [{ early_bird_deadline: '2000-01-01T09:00' }, /must be in the future/],
  ]) {
    assert.match(validateTicketEarlyBird({ ...ticket, ...overrides }, paid), message);
  }
});

test('paid tickets with early bird turned off save no early bird values', () => {
  const disabled = { ...ticket, early_bird_enabled: false };
  assert.equal(validateTicketEarlyBird(disabled, paid), null);
  assert.deepEqual(ticketEarlyBirdValues(disabled, paid), off);
});

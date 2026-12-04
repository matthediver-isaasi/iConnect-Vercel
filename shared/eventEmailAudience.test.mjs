import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeEventEmailAudience, eventEmailAudienceError, eventEmailMatchesBooking, remapEventEmailAudiences } from './eventEmailAudience.js';

const tickets = [{ id: 'A', name: 'First' }, { id: 'B', name: 'Second' }];
const selected = (...ticket_ids) => ({ mode: 'selected', ticket_ids });

test('missing/null legacy audiences and explicit all include future tickets', () => {
  for (const ticket_audience of [undefined, null, { mode: 'all' }]) {
    assert.deepEqual(normalizeEventEmailAudience(ticket_audience), { mode: 'all', ticket_ids: [] });
    assert.ok(eventEmailMatchesBooking({ ticket_audience }, { ticket_class_id: 'later' }));
  }
});

test('restricted targeting never broadens on malformed, empty, foreign or deleted IDs', () => {
  for (const ticket_audience of [false, 'all', [], {}, { mode: 'unknown' }, { mode: 'selected' },
    selected(), selected('foreign'), selected(null), selected('A', 3)]) {
    assert.ok(eventEmailAudienceError(ticket_audience, tickets));
    assert.equal(eventEmailMatchesBooking({ ticket_audience }, { ticket_class_id: 'A' }, tickets), false);
  }
  const email = { ticket_audience: selected('A', 'B') };
  assert.ok(eventEmailMatchesBooking(email, { ticket_class_id: 'A' }, tickets));
  assert.equal(eventEmailMatchesBooking(email, { ticket_class_id: 'A' }, tickets.slice(1)), false);
  assert.equal(eventEmailMatchesBooking(email, { ticket_class_name: 'First' }, tickets), false, 'Never match names');
});

test('ticket identity is independent of names, members, shared email and other bookings', () => {
  const email = { ticket_audience: selected('A') };
  const bookings = ['A', 'B', null, 'A'].map((ticket_class_id, i) => ({
    id: `booking-${i}`, ticket_class_id, attendee_email: 'shared@example.test', member_id: null,
  }));
  assert.deepEqual(bookings.filter(b => eventEmailMatchesBooking(email, b, tickets)).map(b => b.id), ['booking-0', 'booking-3']);
  assert.ok(eventEmailMatchesBooking(email, bookings[0], [{ id: 'A', name: 'Renamed' }]));
});

test('complex creation remaps local IDs without dropping unresolved choices or modifying other emails', () => {
  const rows = [{ ticket_audience: selected('local-A', 'saved-B', 'deleted') }, { ticket_audience: null }];
  const result = remapEventEmailAudiences(rows, { 'local-A': 'persisted-A' });
  assert.deepEqual(result[0].ticket_audience.ticket_ids, ['persisted-A', 'saved-B', 'deleted']);
  assert.deepEqual(rows[0].ticket_audience.ticket_ids, ['local-A', 'saved-B', 'deleted']);
  assert.equal(result[1], rows[1]);
  assert.ok(eventEmailAudienceError(result[0].ticket_audience, [{ _dbId: 'persisted-A' }, { _dbId: 'saved-B' }]));
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { assertComplexTicketAttendeesAvailable as check, complexTicketsConflict, isComplexBookingIdentityConflict } from './complexBookingIdentity.js';

const attendee = email => ({ email });
function fixture(rows = [], error = null) {
  const calls = [];
  return { calls, from(table) {
    assert.equal(table, 'complex_event_booking');
    const filters = []; let start = 0, end = 499;
    return {
      select() { return this; },
      eq(k, v) { filters.push(row => row[k] === v); calls.push([k, v]); return this; },
      in(k, vs) { filters.push(row => vs.includes(row[k])); return this; },
      filter(k, op, pattern) { assert.equal(op, 'imatch'); filters.push(row => new RegExp(pattern, 'i').test(row[k])); return this; },
      order() { return this; }, range(a, b) { start = a; end = b; return this; },
      then(resolve) { resolve({ data: rows.filter(row => filters.every(f => f(row))).slice(start, end + 1), error }); },
    };
  } };
}
const active = (changes = {}) => ({ id: 'existing', tenant_id: 'tenant', event_id: 'event', attendee_email: 'person@example.invalid',
  ticket_class_id: 'tuesday', status: 'confirmed', ...changes });
const run = (db, items, extra = {}) => check({ db, tenantId: 'tenant', eventId: 'event', items, ...extra });
const item = (ticketId, email = 'person@example.invalid') => ({ ticketId, attendees: [attendee(email)] });

test('one person may hold different day/track tickets; repeated same ticket is blocked', async () => {
  await run(fixture(), [item('tuesday'), item('wednesday')]);
  await run(fixture([active()]), [item('wednesday')]);
  await assert.rejects(run(fixture(), [item('tuesday'), item('tuesday', ' PERSON@example.invalid ')]), { code: 'ALREADY_REGISTERED' });
  await assert.rejects(run(fixture([active()]), [item('tuesday')]), { code: 'ALREADY_REGISTERED' });
});
test('pending registrations conflict; cancelled, other tenant/event and own edited row do not', async () => {
  await assert.rejects(run(fixture([active({ status: 'pending' })]), [item('tuesday')]), { status: 409 });
  for (const changes of [{ status: 'cancelled' }, { tenant_id: 'other' }, { event_id: 'other' }]) {
    await run(fixture([active(changes)]), [item('tuesday')]);
  }
  await run(fixture([active()]), [item('tuesday')], { excludeBookingIds: ['existing'] });
});
test('legacy missing ticket coverage fails closed in either direction', async () => {
  for (const missing of [null, '', ' ']) {
    assert.equal(complexTicketsConflict(missing, 'tuesday'), true);
    await assert.rejects(run(fixture([active({ ticket_class_id: missing })]), [item('wednesday')]), { status: 409 });
    await assert.rejects(run(fixture([active()]), [item(missing)]), { status: 409 });
  }
});
test('literal star and wildcard emails are exact identities; failures never become available', async () => {
  await run(fixture([active()]), [item('tuesday', 'p*rson@example.invalid')]);
  await assert.rejects(run(fixture([active({ attendee_email: ' p*rson@example.invalid ' })]), [item('tuesday', 'P*RSON@example.invalid')]), { status: 409 });
  await assert.rejects(run(fixture([], { code: 'XX000' }), [item('tuesday')]), { status: 503 });
});
test('conflicts beyond first provider page cannot be missed', async () => {
  const rows = Array.from({ length: 501 }, (_, i) => active({ id: String(i), ticket_class_id: `other-${i}` }));
  rows[500].ticket_class_id = 'tuesday';
  await assert.rejects(run(fixture(rows), [item('tuesday')]), { status: 409 });
});
test('only known registration uniqueness errors receive attendee messaging', () => {
  assert.equal(isComplexBookingIdentityConflict({ code: '23505', message: 'idx_ceb_event_ticket_email_unique' }), true);
  assert.equal(isComplexBookingIdentityConflict({ code: '23505', message: 'idx_ceb_event_email_unique' }), true);
  assert.equal(isComplexBookingIdentityConflict({ code: '23505', message: 'unrelated_unique_index' }), false);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { scopeComplexAttendanceBookings } from './complexAttendanceScope.js';
import { programmeDb, programmeTables, tenant, eventId } from '../../tests/fixtures/bookingProgramme.mjs';

const bookings = [
  { id: 'tuesday-a', event_id: eventId, attendee_email: 'one@example.invalid', ticket_class_id: 'tue-a' },
  { id: 'tuesday-b', event_id: eventId, attendee_email: 'one@example.invalid', ticket_class_id: 'tue-b' },
];
function tables() {
  const rows = programmeTables();
  const template = rows.complex_event_ticket_class[0];
  rows.complex_event_ticket_class = [
    { ...template, id: 'tue-a', all_tracks: false, linked_track_ids: ['a'], all_days: false, valid_days: ['2026-05-12'] },
    { ...template, id: 'tue-b', all_tracks: false, linked_track_ids: ['b'], all_days: false, valid_days: ['2026-05-12'] },
  ];
  return rows;
}
test('same attendee with different tickets is matched only to the session covered by that ticket', async () => {
  const db = programmeDb(tables());
  const scope = id => scopeComplexAttendanceBookings(db, tenant, eventId, id, bookings);
  assert.deepEqual((await scope('a-tue')).map(b => b.id), ['tuesday-a']);
  assert.deepEqual((await scope('b-tue')).map(b => b.id), ['tuesday-b']);
  assert.deepEqual(await scope('a-mon'), []);
  assert.deepEqual(await scope('hidden'), []);
  // Shared/plenary sessions may legitimately have more than one entitlement.
  assert.deepEqual((await scope('general')).map(b => b.id), ['tuesday-a', 'tuesday-b']);
});
test('incomplete discovery never records a false absence; foreign/missing tickets fail closed', async () => {
  await assert.rejects(scopeComplexAttendanceBookings(programmeDb(tables()), tenant, eventId, null, bookings), /requires a session/);
  await assert.rejects(scopeComplexAttendanceBookings(programmeDb(tables()), tenant, eventId, 'a-tue',
    [{ ...bookings[0], ticket_class_id: 'missing' }]), /unavailable/);
});

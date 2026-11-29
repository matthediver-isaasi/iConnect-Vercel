import test from 'node:test';
import assert from 'node:assert/strict';
import { attendeeDuplicateFindings, attendeeFieldErrors, cleanAttendee, isBlankAttendee } from './proposalReservationAttendees.mjs';

const existing = {
  registrations: [{ first_name: 'Ann', last_name: 'Lee', name: 'Ann Lee', email: 'Ann.Lee@Example.org', ticket: 'Delegate' }],
  invitations: [{ email: 'invited@example.org' }],
  drafts: [{ email: 'draft@example.org' }],
};
const row = (first, last, email) => ({ first_name: first, last_name: last, email });

test('blocks emails already registered (case-insensitive), invited, or repeated in the list', () => {
  const findings = attendeeDuplicateFindings([
    row('Ann', 'Lee', ' ann.lee@example.ORG '), row('Bo', 'Ng', 'invited@example.org'),
    row('Cy', 'Ho', 'same@example.org'), row('Di', 'Yu', 'SAME@example.org'), row('Ed', 'Po', 'new@example.org'),
  ], existing);
  assert.deepEqual(findings.map(f => f.blocking.map(b => b.code)), [
    ['already_registered'], ['invited'], ['duplicate_in_list'], ['duplicate_in_list'], [],
  ]);
  assert.match(findings[0].blocking[0].message, /Ann Lee \(Delegate\)/);
});

test('same name with a different email needs confirmation; drafts and repeated names only warn', () => {
  const findings = attendeeDuplicateFindings([
    row(' ann ', 'LEE', 'other@example.org'), row('Fay', 'Oh', 'draft@example.org'),
    row('Gil', 'Ma', 'g1@example.org'), row('gil', 'ma', 'g2@example.org'),
  ], existing);
  assert.deepEqual(findings[0].warnings.map(w => [w.code, Boolean(w.confirm)]), [['name_match', true]]);
  assert.equal(findings[0].blocking.length, 0);
  assert.deepEqual(findings[1].warnings.map(w => w.code), ['purchaser_draft']);
  assert.deepEqual(findings[2].warnings.map(w => w.code), ['name_in_list']);
  assert.deepEqual(findings[3].warnings.map(w => w.code), ['name_in_list']);
});

test('field validation, blank rows and cleaning', () => {
  assert.deepEqual(attendeeFieldErrors(row('', ' ', 'bad')), ['Enter a first name', 'Enter a last name', 'Enter a valid email']);
  assert.deepEqual(attendeeFieldErrors(row('A', 'B', 'a@b.co'), { requireJobTitle: true }), ['Enter a job title']);
  assert.equal(isBlankAttendee({ first_name: ' ', email: '' }), true);
  assert.equal(isBlankAttendee({ email: 'x' }), false);
  assert.deepEqual(cleanAttendee({ first_name: ' A ', last_name: 'B', email: ' A@B.CO ', job_title: 7 }),
    { first_name: 'A', last_name: 'B', email: 'a@b.co', job_title: '', organization: '', phone: '' });
});

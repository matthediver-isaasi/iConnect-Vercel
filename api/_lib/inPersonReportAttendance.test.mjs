import test from 'node:test';
import assert from 'node:assert/strict';

import { mergeInPersonCheckinAttendance } from './inPersonReportAttendance.js';

const NOW = new Date('2026-12-18T12:00:00Z');

test('simple in-person events: checked-in -> attended, upcoming unchecked -> pending, past unchecked -> absent, cancelled -> omitted', () => {
  const eventMap = {
    'evt-past': { id: 'evt-past', title: 'Past Workshop', is_online: false, is_complex: false, start_date: '2026-12-01', end_date: '2026-12-01' },
    'evt-upcoming': { id: 'evt-upcoming', title: 'Next Workshop', is_online: false, is_complex: false, start_date: '2026-12-20', end_date: '2026-12-20' },
    'evt-online': { id: 'evt-online', title: 'Online Webinar', is_online: true, is_complex: false, start_date: '2026-12-01', end_date: '2026-12-01' },
  };
  const allBookings = [
    { id: 'b1', event_id: 'evt-past', status: 'confirmed', checked_in_at: '2026-12-01T09:15:00Z', checked_in_by: 'staff:1' },
    { id: 'b2', event_id: 'evt-past', status: 'confirmed', checked_in_at: null },
    { id: 'b3', event_id: 'evt-past', status: 'cancelled', checked_in_at: null },
    { id: 'b4', event_id: 'evt-upcoming', status: 'confirmed', checked_in_at: null },
    { id: 'b5', event_id: 'evt-online', status: 'confirmed', checked_in_at: null },
  ];
  const attendanceByBookingId = {};

  const any = mergeInPersonCheckinAttendance({ allBookings, eventMap, attendanceByBookingId, now: NOW });
  assert.equal(any, true);

  assert.equal(attendanceByBookingId.b1.length, 1);
  assert.equal(attendanceByBookingId.b1[0].status, 'attended');
  assert.equal(attendanceByBookingId.b1[0].provider, 'in_person');
  assert.equal(attendanceByBookingId.b1[0].duration_seconds, null);
  assert.equal(attendanceByBookingId.b1[0].checked_in_at, '2026-12-01T09:15:00Z');

  assert.equal(attendanceByBookingId.b2[0].status, 'absent');
  assert.equal(attendanceByBookingId.b3, undefined);
  assert.equal(attendanceByBookingId.b4[0].status, 'pending');
  assert.equal(attendanceByBookingId.b5, undefined);
});

test('complex in-person events: arrival + session check-ins populate event and session details; unchecked defaults to pending/absent', () => {
  const eventMap = {
    'ce-1': { id: 'ce-1', title: 'Annual Congress', is_online: false, is_complex: true, start_date: '2026-12-10', end_date: '2026-12-12' },
  };
  const allBookings = [
    { id: 'cb1', event_id: 'ce-1', _report_booking_source: 'complex', status: 'confirmed' },
    { id: 'cb2', event_id: 'ce-1', _report_booking_source: 'complex', status: 'confirmed' },
    { id: 'cb3', event_id: 'ce-1', _report_booking_source: 'complex', status: 'confirmed' },
  ];
  const complexArrivalByBookingId = new Map([
    ['cb1', { booking_id: 'cb1', checked_in_at: '2026-12-10T08:30:00Z', checked_in_by: 'desk' }],
  ]);
  const complexSessionsByBookingId = new Map([
    ['cb1', [{ booking_id: 'cb1', session_id: 'sess-1', checked_in_at: '2026-12-10T10:00:00Z' }]],
    ['cb2', [{ booking_id: 'cb2', session_id: 'sess-1', checked_in_at: '2026-12-10T10:05:00Z' }]],
  ]);
  const sessionLabelById = new Map([
    ['sess-1', { id: 'sess-1', title: 'Opening Keynote', start_time: '2026-12-10T10:00:00Z', end_time: '2026-12-10T11:00:00Z' }],
  ]);
  const attendanceByBookingId = {};

  mergeInPersonCheckinAttendance({
    allBookings,
    eventMap,
    attendanceByBookingId,
    complexArrivalByBookingId,
    complexSessionsByBookingId,
    sessionLabelById,
    now: NOW,
  });

  // cb1: arrival + Opening Keynote -> both attended
  assert.equal(attendanceByBookingId.cb1.length, 2);
  assert.equal(attendanceByBookingId.cb1[0].target_type, 'event');
  assert.equal(attendanceByBookingId.cb1[0].status, 'attended');
  assert.equal(attendanceByBookingId.cb1[1].target_type, 'complex_event_session');
  assert.equal(attendanceByBookingId.cb1[1].target_title, 'Opening Keynote');
  assert.equal(attendanceByBookingId.cb1[1].status, 'attended');

  // cb2: session-only check-in -> attended
  assert.equal(attendanceByBookingId.cb2.length, 1);
  assert.equal(attendanceByBookingId.cb2[0].status, 'attended');

  // cb3: past event, no check-in -> absent
  assert.equal(attendanceByBookingId.cb3.length, 1);
  assert.equal(attendanceByBookingId.cb3[0].status, 'absent');
});

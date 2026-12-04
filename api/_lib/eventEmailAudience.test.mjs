import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeClient } from '../../tests/fixtures/training-reminders.mjs';
import { scheduleComplexEventReminderEmails } from './scheduleReminders.js';
import { scheduleComplexEventReminders } from './complexEventReminders.js';
import { planFunnelNotifications } from './eventFunnelNotificationPlan.js';
import { eventEmailBookingEligible } from './eventEmailAudience.js';

const audience = (...ticket_ids) => ({ mode: 'selected', ticket_ids });
function fixture() {
  return {
    complex_event: [{ id: 'event', tenant_id: 'tenant', timezone: 'UTC', status: 'active', end_date: '2099-01-02T13:00:00Z' }],
    complex_event_ticket_class: [
      { id: 'A', tenant_id: 'tenant', complex_event_id: 'event', all_tracks: true, linked_track_ids: [] },
      { id: 'B', tenant_id: 'tenant', complex_event_id: 'event', all_tracks: true, linked_track_ids: [] },
      { id: 'foreign', complex_event_id: 'other', all_tracks: true },
    ],
    complex_event_session: [1, 2].map(n => ({
      id: `session-${n}`, tenant_id: 'tenant', complex_event_id: 'event', start_time: `2099-01-0${n}T12:00:00Z`, end_time: `2099-01-0${n}T13:00:00Z`,
    })),
    complex_event_booking: ['A', 'B', 'A'].map((ticket_class_id, i) => ({
      id: `booking-${i}`, tenant_id: 'tenant', event_id: 'event', status: 'confirmed', attendee_email: 'same@example.test', ticket_class_id,
    })),
    event_email: [
      { id: 'relative', event_id: 'event', is_complex_event: true, email_type: 'reminder', is_enabled: true, timing_type: '1_hour_before', ticket_audience: audience('A') },
      { id: 'absolute', event_id: 'event', is_complex_event: true, email_type: 'reminder', is_enabled: true,
        timing_type: 'custom', custom_unit: 'specific_datetime', custom_send_at: '2098-12-31T12:00:00Z', ticket_audience: audience('B') },
    ],
    scheduled_email: [],
  };
}

test('complex relative/day and absolute requeue match each original booking and preserve sent/unknown rows', async () => {
  const data = fixture(), db = fakeClient(data);
  const result = await scheduleComplexEventReminderEmails('event', db);
  assert.equal(result.error, undefined);
  assert.equal(result.requeued, 5);
  assert.deepEqual(data.scheduled_email.filter(r => r.event_email_id === 'absolute').map(r => r.booking_id), ['booking-1']);
  assert.ok(data.scheduled_email.filter(r => r.event_email_id === 'relative').every(r => r.booking_id !== 'booking-1'));
  data.scheduled_email[0].status = 'sent';
  data.scheduled_email[1].status = 'failed';
  data.scheduled_email[1].error_message = 'Send attempt in progress; outcome unknown';
  const again = await scheduleComplexEventReminderEmails('event', db);
  assert.equal(again.preserved, 2);
  assert.equal(data.scheduled_email.length, 5);
  assert.equal(data.scheduled_email[0].status, 'sent');
  assert.equal(data.scheduled_email[1].status, 'failed');
});

test('new complex bookings use the same selected-ticket rule, including deleted and malformed choices', async () => {
  const data = fixture(), db = fakeClient(data);
  for (const b of data.complex_event_booking) {
    await scheduleComplexEventReminders({ supabase: db, eventId: 'event', bookingId: b.id,
      attendeeEmail: b.attendee_email, ticketClassId: b.ticket_class_id, reminderEmails: data.event_email });
  }
  assert.equal(data.scheduled_email.length, 5);
  for (const ticket_audience of [audience(), audience('foreign'), audience('deleted'), { mode: 'selected', ticket_ids: null }]) {
    assert.equal(await eventEmailBookingEligible(db, { ...data.event_email[0], ticket_audience }, data.complex_event_booking[0]), false);
  }
  data.complex_event_ticket_class = data.complex_event_ticket_class.filter(t => t.id !== 'A');
  assert.equal(await eventEmailBookingEligible(db, data.event_email[0], data.complex_event_booking[0]), false);
});

test('funnel notification planning uses per-booking ticket eligibility for reminder and follow-up configurations', async () => {
  const data = fixture(), db = fakeClient(data);
  const event = data.complex_event[0], now = new Date('2098-01-01T00:00:00Z');
  data.event_email.push({ id: 'follow-up', event_id: 'event', is_complex_event: true,
    email_type: 'follow_up', is_enabled: true, follow_up_scope: 'event', follow_up_delay: 0, follow_up_unit: 'hours',
    ticket_audience: audience('A') });
  const plan = booking => planFunnelNotifications({ db, tenantId: 'tenant', event, booking,
    source: 'complex_event_booking', now });
  const first = await plan(data.complex_event_booking[0]);
  assert.deepEqual(first.map(r => r.event_email_id), ['relative', 'relative', 'follow-up']);
  const second = await plan(data.complex_event_booking[1]);
  assert.deepEqual(second.map(r => r.event_email_id), ['absolute']);
  data.event_email.forEach(e => { e.ticket_audience = audience(); });
  assert.deepEqual(await plan(data.complex_event_booking[0]), []);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  registerBookingAgendaZoom, cancelBookingAgendaZoom, changeBookingAgendaZoomAttendee, agendaIdentityBookings,
} from './bookingAgendaZoom.js';
import { createZoomAttendanceMatcher } from './zoomAttendanceIdentity.js';

const event = { id: 'event', tenant_id: 'tenant' };
const booking = (id, email, extra = {}) => ({ id, event_id: 'event', tenant_id: 'tenant', status: 'confirmed',
  attendee_email: email, attendee_first_name: 'Ada', attendee_last_name: 'Lovelace', ...extra });

// Minimal PostgREST-like fake: records filters/writes and returns table rows.
function fakeDb(tables, { upsertError = null, updateError = null, readErrors = {} } = {}) {
  const writes = [];
  return { writes, from(table) {
    const q = { filters: [], op: 'select', values: null };
    const result = () => {
      if (q.op === 'upsert') { writes.push({ table, op: 'upsert', values: q.values, options: q.options }); return { error: upsertError }; }
      if (q.op === 'update') { writes.push({ table, op: 'update', values: q.values, filters: q.filters }); return { error: updateError }; }
      if (readErrors[table]) return { data: null, error: readErrors[table] };
      let rows = tables[table] || [];
      for (const [kind, key, value] of q.filters) {
        if (kind === 'eq') rows = rows.filter(r => r[key] === value);
        if (kind === 'in') rows = rows.filter(r => value.includes(r[key]));
        if (kind === 'is') rows = rows.filter(r => (r[key] ?? null) === value);
      }
      return { data: rows.slice(q.from ?? 0, (q.to ?? rows.length) + 1), error: null };
    };
    Object.assign(q, {
      select() { return q; }, order() { return q; },
      range(from, to) { q.from = from; q.to = to; return q; },
      eq(k, v) { q.filters.push(['eq', k, v]); return q; },
      in(k, v) { q.filters.push(['in', k, v]); return q; },
      is(k, v) { q.filters.push(['is', k, v]); return q; },
      upsert(values, options) { q.op = 'upsert'; q.values = values; q.options = options; return q; },
      update(values) { q.op = 'update'; q.values = values; return q; },
      then(resolve, reject) { return Promise.resolve(result()).then(resolve, reject); },
    });
    return q;
  } };
}

const baseTables = () => ({
  event_agenda_item: [
    { id: 'a1', tenant_id: 'tenant', event_id: 'event', zoom_meeting_id: 'local-m1', zoom_webinar_id: null },
    { id: 'a2', tenant_id: 'tenant', event_id: 'event', zoom_meeting_id: 'local-m1', zoom_webinar_id: null },
    { id: 'a3', tenant_id: 'tenant', event_id: 'event', zoom_meeting_id: 'local-m2', zoom_webinar_id: null },
    { id: 'a4', tenant_id: 'tenant', event_id: 'event', zoom_meeting_id: null, zoom_webinar_id: null },
    { id: 'other', tenant_id: 'tenant', event_id: 'other-event', zoom_meeting_id: 'local-m3' },
  ],
  zoom_meeting: [
    { id: 'local-m1', tenant_id: 'tenant', zoom_meeting_id: '111' },
    { id: 'local-m2', tenant_id: 'tenant', zoom_meeting_id: '222' },
    { id: 'local-m3', tenant_id: 'tenant', zoom_meeting_id: '333' },
  ],
  zoom_webinar: [],
  booking: [],
});

function fakeZoom(settings) {
  const registrations = new Map(); // `${id}:${email}` -> record
  const calls = { posts: 0, cancels: [], reads: [] };
  return { calls, registrations, provider: {
    read: async (_token, kind, id) => { calls.reads.push(`${kind}:${id}`); return settings[id]; },
    list: async (_token, _kind, id) => new Map([...registrations].filter(([k]) => k.startsWith(`${id}:`))
      .map(([k, v]) => [k.slice(id.length + 1), v])),
    register: async (_token, kind, id, attendee, records) => {
      assert.equal(kind, 'meetings');
      const existing = records.get(attendee.email);
      if (existing) return { success: true, already_registered: true, outcome: 'existing', join_url: existing.join_url };
      calls.posts++;
      const record = { id: `reg-${id}-${calls.posts}`, email: attendee.email, status: 'approved', join_url: `https://zoom.us/j/${id}?tk=t${calls.posts}` };
      registrations.set(`${id}:${attendee.email}`, record);
      records.set(attendee.email, record);
      return { success: true, outcome: 'new', join_url: record.join_url };
    },
    request: async (_token, path, options) => {
      assert.equal(options.method, 'PUT');
      const body = JSON.parse(options.body);
      assert.equal(body.action, 'cancel');
      calls.cancels.push({ path, registrants: body.registrants });
    },
  } };
}

const on = { registration_required: true, type: 2, start_time: '2099-01-01T10:00:00Z', duration_minutes: 60 };
const off = { registration_required: false, type: 2, start_time: '2099-01-01T10:00:00Z', duration_minutes: 60 };

test('registers bookers only for registration-on agenda targets and stores registrant per agenda item', async () => {
  const db = fakeDb(baseTables());
  const zoom = fakeZoom({ 111: on, 222: off });
  const results = await registerBookingAgendaZoom(db, event, [booking('b1', ' Ada@Example.invalid ')], async () => 'token', zoom.provider);
  assert.equal(zoom.calls.posts, 1);
  assert.deepEqual(zoom.calls.reads.sort(), ['meetings:111', 'meetings:222']);
  assert.equal(results.length, 1);
  assert.equal(results[0].success, true);
  assert.deepEqual(results[0].agendaItemIds, ['a1', 'a2']);
  const upsert = db.writes.find(w => w.op === 'upsert');
  assert.equal(upsert.table, 'booking_agenda_zoom_registration');
  assert.equal(upsert.options.onConflict, 'booking_id,agenda_item_id,zoom_kind,zoom_provider_id');
  assert.deepEqual(upsert.values.map(v => [v.agenda_item_id, v.registrant_id, v.attendee_email, v.zoom_provider_id, v.cancelled_at]),
    [['a1', 'reg-111-1', 'ada@example.invalid', '111', null], ['a2', 'reg-111-1', 'ada@example.invalid', '111', null]]);
});

test('replay adopts the existing Zoom registration instead of creating a duplicate', async () => {
  const db = fakeDb(baseTables());
  const zoom = fakeZoom({ 111: on, 222: on });
  for (let i = 0; i < 2; i++) await registerBookingAgendaZoom(db, event, [booking('b1', 'ada@example.invalid')], async () => 'token', zoom.provider);
  assert.equal(zoom.calls.posts, 2); // one per target, not per replay
});

test('unconfirmed, foreign and agenda-less bookings cause no provider calls', async () => {
  const zoom = fakeZoom({ 111: on, 222: on });
  const token = async () => { throw new Error('must not request token'); };
  assert.deepEqual(await registerBookingAgendaZoom(fakeDb(baseTables()), event, [
    booking('b1', 'a@example.invalid', { status: 'pending' }), booking('b2', 'a@example.invalid', { tenant_id: 'x' }),
    booking('b3', 'a@example.invalid', { event_id: 'x' }),
  ], token, zoom.provider), []);
  const empty = { ...baseTables(), event_agenda_item: [] };
  assert.deepEqual(await registerBookingAgendaZoom(fakeDb(empty), event, [booking('b1', 'a@example.invalid')], token, zoom.provider), []);
  assert.equal(zoom.calls.posts, 0);
});

test('ended one-off meetings are skipped; recurring meetings are left to Zoom', async () => {
  const past = { ...on, start_time: '2020-01-01T10:00:00Z' };
  const zoom = fakeZoom({ 111: past, 222: { ...past, type: 8 } });
  const results = await registerBookingAgendaZoom(fakeDb(baseTables()), event, [booking('b1', 'a@example.invalid')], async () => 'token', zoom.provider);
  assert.deepEqual(results.map(r => r.agendaItemIds), [['a3']]);
});

test('missing registrant table still registers with Zoom; other persistence errors need reconciliation', async () => {
  const zoom = fakeZoom({ 111: on, 222: off });
  const missing = await registerBookingAgendaZoom(fakeDb(baseTables(), { upsertError: { code: 'PGRST205' } }), event,
    [booking('b1', 'a@example.invalid')], async () => 'token', zoom.provider);
  assert.equal(missing[0].success, true);
  assert.equal(missing[0].registrantStored, false);
  const failed = await registerBookingAgendaZoom(fakeDb(baseTables(), { upsertError: { code: '23505' } }), event,
    [booking('b2', 'b@example.invalid')], async () => 'token', zoom.provider);
  assert.equal(failed[0].success, false);
});

test('provider failures and unresolvable links are reported, never invented as registrations', async () => {
  const zoom = fakeZoom({ 111: on, 222: on });
  zoom.provider.list = async () => { throw new Error('offline'); };
  const results = await registerBookingAgendaZoom(fakeDb(baseTables()), event, [booking('b1', 'a@example.invalid')], async () => 'token', zoom.provider);
  assert.equal(results.length, 2);
  assert.ok(results.every(r => r.success === false));
  const tables = baseTables();
  tables.zoom_meeting = tables.zoom_meeting.filter(row => row.id !== 'local-m2');
  const unresolved = await registerBookingAgendaZoom(fakeDb(tables), event, [booking('b1', 'a@example.invalid')], async () => 'token', fakeZoom({ 111: off }).provider);
  assert.deepEqual(unresolved.map(r => [r.success, r.agendaItemIds]), [[false, ['a3']]]);
  const loadFailure = await registerBookingAgendaZoom(fakeDb(baseTables(), { readErrors: { event_agenda_item: { code: 'X' } } }),
    event, [booking('b1', 'a@example.invalid')], async () => 'token', zoom.provider);
  assert.equal(loadFailure[0].success, false);
});

test('cancellation cancels registration-on targets and records cancelled_at, keeping shared emails', async () => {
  const tables = baseTables();
  tables.booking = [booking('b2', 'shared@example.invalid')];
  const db = fakeDb(tables);
  const zoom = fakeZoom({ 111: on, 222: off });
  zoom.registrations.set('111:gone@example.invalid', { id: 'r-gone', email: 'gone@example.invalid', status: 'approved' });
  zoom.registrations.set('111:shared@example.invalid', { id: 'r-shared', email: 'shared@example.invalid', status: 'approved' });
  const results = await cancelBookingAgendaZoom(db, event, [
    booking('b1', 'Gone@example.invalid', { status: 'cancelled' }),
    booking('b3', 'shared@example.invalid', { status: 'cancelled' }),
  ], async () => 'token', zoom.provider);
  assert.deepEqual(zoom.calls.cancels, [{ path: 'meetings/111/registrants/status', registrants: [{ id: 'r-gone', email: 'gone@example.invalid' }] }]);
  assert.deepEqual(results.map(r => r.outcome), ['cancelled', 'retained']);
  const updates = db.writes.filter(w => w.op === 'update');
  assert.equal(updates.length, 2);
  assert.ok(updates[0].values.cancelled_at);
  assert.deepEqual(updates[0].filters.filter(f => f[0] === 'eq').map(f => f[1]), ['tenant_id', 'booking_id', 'zoom_kind', 'zoom_provider_id']);
});

test('attendee change cancels the original attendee and registers the new one', async () => {
  const db = fakeDb(baseTables());
  const zoom = fakeZoom({ 111: on, 222: off });
  zoom.registrations.set('111:old@example.invalid', { id: 'r-old', email: 'old@example.invalid', status: 'approved' });
  const result = await changeBookingAgendaZoomAttendee(db, event, booking('b1', 'new@example.invalid'),
    'old@example.invalid', async () => 'token', zoom.provider);
  assert.deepEqual(zoom.calls.cancels.map(c => c.registrants[0].id), ['r-old']);
  assert.equal(result.registered[0].success, true);
  assert.equal(zoom.calls.posts, 1);
  assert.equal(db.writes.find(w => w.op === 'upsert').values[0].attendee_email, 'new@example.invalid');
});

test('agenda attendance identity uses the registrant for the synchronized target only', async () => {
  const meetingB = { kind: 'meetings', providerId: '222' };
  const db = fakeDb({ booking_agenda_zoom_registration: [
    { tenant_id: 'tenant', agenda_item_id: 'a1', booking_id: 'b1', zoom_kind: 'meetings', zoom_provider_id: '111', registrant_id: 'reg-A', cancelled_at: null },
    { tenant_id: 'tenant', agenda_item_id: 'a1', booking_id: 'b1', zoom_kind: 'webinars', zoom_provider_id: '222', registrant_id: 'reg-web', cancelled_at: null },
    { tenant_id: 'tenant', agenda_item_id: 'a1', booking_id: 'b2', zoom_kind: 'meetings', zoom_provider_id: '222', registrant_id: 'reg-B2', cancelled_at: null },
    { tenant_id: 'tenant', agenda_item_id: 'a1', booking_id: 'b3', zoom_kind: 'meetings', zoom_provider_id: '222', registrant_id: 'old', cancelled_at: '2026-01-01' },
  ] });
  const rows = await agendaIdentityBookings(db, 'tenant', 'a1', meetingB, [
    { id: 'b1', attendee_email: 'ada@example.invalid', zoom_registrant_id: 'event-reg' },
    { id: 'b2', attendee_email: 'bob@example.invalid', zoom_registrant_id: 'event-reg' },
    { id: 'b3', attendee_email: 'cy@example.invalid', zoom_registrant_id: null },
  ]);
  // b1 was registered for meeting A (and a same-numbered webinar) before the
  // agenda item was relinked to meeting B: neither ID may be used for B.
  assert.deepEqual(rows.map(r => r.zoom_registrant_id), [null, 'reg-B2', null]);
  const match = createZoomAttendanceMatcher(rows, [
    { id: 'reg-B1-self', email: 'ada@example.invalid' }, { id: 'reg-B2', email: 'bob@example.invalid' },
  ]);
  assert.deepEqual(match({ registrant_id: 'reg-B1-self', user_email: 'ada@example.invalid' }).candidates.map(c => c.booking_id), ['b1']);
  assert.deepEqual(match({ registrant_id: 'reg-B2' }).candidates.map(c => c.booking_id), ['b2']);

  const missing = await agendaIdentityBookings(fakeDb({}, { readErrors: { booking_agenda_zoom_registration: { code: '42P01' } } }),
    'tenant', 'a1', meetingB, [{ id: 'b1', zoom_registrant_id: 'event-reg' }]);
  assert.equal(missing[0].zoom_registrant_id, null);
  const noTarget = await agendaIdentityBookings(db, 'tenant', 'a1', { kind: 'meetings', providerId: '' }, [{ id: 'b2', zoom_registrant_id: 'event-reg' }]);
  assert.equal(noTarget[0].zoom_registrant_id, null);
  await assert.rejects(agendaIdentityBookings(fakeDb({}, { readErrors: { booking_agenda_zoom_registration: { code: 'X' } } }),
    'tenant', 'a1', meetingB, [{ id: 'b1' }]));
});

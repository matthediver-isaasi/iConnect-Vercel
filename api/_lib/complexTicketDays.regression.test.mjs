// Regression: a "Meeting Room 1 – Tuesday" ticket must exclude Meeting Room 1
// on other days everywhere the ticket's sessions are derived.
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL ||= 'http://supabase.invalid';
process.env.SUPABASE_SERVICE_KEY ||= 'test-service-key';

const { getComplexRegisteredSessions, resolveCheckinToken, markCheckin } = await import('./checkinService.js');
const { scheduleComplexEventReminderEmails } = await import('./scheduleReminders.js');
const { resolveBookingSessions } = await import('./complexTicketScope.js');
const { fetchComplexEventData } = await import('./eventConfirmationEmail.js');
const { supabase: sharedDb } = await import('./database.js');

const T = 'tenant', E = 'event', MR1 = 'mr1', MR2 = 'mr2';
const at = (day, hour) => `2099-05-${day}T${String(hour).padStart(2, '0')}:00:00Z`; // 11 Mon, 12 Tue, 13 Wed
const base = () => ({
  complex_event: [{ id: E, tenant_id: T, timezone: 'Europe/London' }],
  complex_event_track: [
    { id: MR1, name: 'Meeting Room 1', complex_event_id: E, tenant_id: T },
    { id: MR2, name: 'Meeting Room 2', complex_event_id: E, tenant_id: T },
  ],
  complex_event_session: [
    { id: 'mon-mr1', title: 'Mon MR1', start_time: at(11, 9), complex_event_track_id: MR1 },
    { id: 'tue-mr1', title: 'Tue MR1', start_time: at(12, 9), complex_event_track_id: MR1 },
    { id: 'tue-mr2', title: 'Tue MR2', start_time: at(12, 9), complex_event_track_id: MR2 },
    { id: 'tue-plenary', title: 'Tue plenary', start_time: at(12, 12), complex_event_track_id: null },
    { id: 'wed-mr1', title: 'Wed MR1', start_time: at(13, 9), complex_event_track_id: MR1 },
  ].map(s => ({ ...s, complex_event_id: E, tenant_id: T, is_online: false, end_time: null, location: null })),
  complex_event_session_track: [],
  complex_event_ticket_class: [{
    id: 'tue-mr1-ticket', name: 'Meeting Room 1 – Tuesday', complex_event_id: E, tenant_id: T,
    all_tracks: false, linked_track_ids: [MR1], all_days: false, valid_days: ['2099-05-12'],
  }],
  event_email: [{ id: 'rem', event_id: E, email_type: 'reminder', is_enabled: true, send_offset_value: 1, send_offset_unit: 'hours', timing_type: 'relative' }],
  complex_event_booking: [{ id: 'b1', event_id: E, attendee_email: 'a@example.invalid', ticket_class_id: 'tue-mr1-ticket', status: 'confirmed' }],
  scheduled_email: [],
});
const EXPECTED = ['tue-mr1', 'tue-plenary'];

function fakeDb(tables) {
  return {
    from(table) {
      const filters = [];
      let range = null, payload = null, inserting = null;
      const rows = () => (tables[table] || []).filter(r => filters.every(f => f(r)));
      const chain = {
        select() { return chain; },
        eq(c, v) { filters.push(r => r[c] === v); return chain; },
        neq(c, v) { filters.push(r => r[c] !== v); return chain; },
        is(c, v) { filters.push(r => (v === null ? r[c] == null : r[c] === v)); return chain; },
        in(c, v) { filters.push(r => v.includes(r[c])); return chain; },
        order() { return chain; }, limit() { return chain; },
        range(a, b) { range = [a, b]; return chain; },
        update(p) { payload = p; (tables._updates ||= []).push([table, p]); return chain; },
        insert(row) { inserting = row; (tables[table] ||= []).push(...[].concat(row).map((r, i) => ({ id: `${table}-${tables[table].length + i}`, ...r }))); return chain; },
        maybeSingle() { return Promise.resolve({ data: rows()[0] || null, error: null }); },
        single() { return Promise.resolve({ data: rows()[0] || null, error: null }); },
        then(ok, ko) {
          if (inserting) return Promise.resolve({ data: inserting, error: null }).then(ok, ko);
          if (payload) { rows().forEach(r => Object.assign(r, payload)); return Promise.resolve({ error: null }).then(ok, ko); }
          const data = range ? rows().slice(range[0], range[1] + 1) : rows();
          return Promise.resolve({ data, error: null }).then(ok, ko);
        },
      };
      return chain;
    },
  };
}

test('check-in session tokens: Tuesday-only Meeting Room 1 ticket', async () => {
  const sessions = await getComplexRegisteredSessions(E, 'tue-mr1-ticket', T, { db: fakeDb(base()) });
  assert.deepEqual(sessions.map(s => s.id), EXPECTED);
  assert.equal(sessions.find(s => s.id === 'tue-mr1').track_name, 'Meeting Room 1');
});

test('reminders: one per covered day only (Tuesday)', async () => {
  const tables = base();
  await scheduleComplexEventReminderEmails(E, fakeDb(tables));
  const rows = tables.scheduled_email.filter(r => r.status === 'pending');
  assert.deepEqual(rows.map(r => r.session_id), ['tue-mr1']);
});

test('My Tickets / booking sessions listing', async () => {
  const out = await resolveBookingSessions(fakeDb(base()), T,
    [{ id: 'cb1', event_id: E, ticket_class_id: 'tue-mr1-ticket' }]);
  assert.deepEqual(out.cb1.map(s => s.id), EXPECTED);
});

test('confirmation email agenda/ICS sessions', async (t) => {
  if (!sharedDb) return t.skip('shared database client unavailable');
  const tables = base();
  // The email path reads the legacy session shape; serve live-schema rows.
  const original = sharedDb.from;
  sharedDb.from = (table) => {
    const chain = fakeDb(tables).from(table);
    if (table !== 'complex_event_session') return chain;
    let legacy = false;
    const proxy = new Proxy(chain, {
      get(target, prop) {
        if (prop === 'eq') return (c, v) => { if (c === 'event_id' || c === 'status') legacy = true; target.eq(c, v); return proxy; };
        if (prop === 'then') return (ok, ko) => (legacy
          ? Promise.resolve({ data: null, error: { code: '42703', message: 'column does not exist' } }).then(ok, ko)
          : target.then(ok, ko));
        const value = target[prop];
        return typeof value === 'function' ? (...a) => { const r = value(...a); return r === target ? proxy : r; } : value;
      },
    });
    return proxy;
  };
  try {
    const data = await fetchComplexEventData(E, 'tue-mr1-ticket', null, T, 'Europe/London');
    assert.deepEqual(data.sessions.map(s => s.id), EXPECTED);
    assert.deepEqual(data.accessibleTracks, ['Meeting Room 1']);
  } finally {
    sharedDb.from = original;
  }
});

function withSharedDb(tables, fn) {
  const original = sharedDb.from;
  sharedDb.from = (table) => fakeDb(tables).from(table);
  return Promise.resolve().then(fn).finally(() => { sharedDb.from = original; });
}

test('same attendee with two tickets keeps separate day/track admission and check-in state', async () => {
  const tables = base();
  tables.complex_event_session.push({ id: 'wed-mr2', tenant_id: T, complex_event_id: E, title: 'Wed MR2',
    complex_event_track_id: MR2, start_time: at(13, 9) });
  tables.complex_event_ticket_class.push({ id: 'wed-mr2-ticket', tenant_id: T, complex_event_id: E,
    all_tracks: false, linked_track_ids: [MR2], all_days: false, valid_days: ['2099-05-13'] });
  tables.complex_event_booking = [
    { id: 'cb1', tenant_id: T, event_id: E, attendee_email: 'same@example.invalid', status: 'confirmed', ticket_class_id: 'tue-mr1-ticket' },
    { id: 'cb2', tenant_id: T, event_id: E, attendee_email: 'same@example.invalid', status: 'confirmed', ticket_class_id: 'wed-mr2-ticket' },
  ];
  tables.complex_event_session_checkin = [
    { id: 'first', tenant_id: T, complex_event_id: E, booking_id: 'cb1', session_id: 'tue-mr1', token: 'first', checked_in_at: null },
    { id: 'second', tenant_id: T, complex_event_id: E, booking_id: 'cb2', session_id: 'wed-mr2', token: 'second', checked_in_at: null },
    { id: 'crossed', tenant_id: T, complex_event_id: E, booking_id: 'cb1', session_id: 'tue-mr2', token: 'crossed', checked_in_at: null },
  ];
  const sessions = await resolveBookingSessions(fakeDb(tables), T, tables.complex_event_booking);
  assert.deepEqual(sessions.cb1.map(s => s.id), EXPECTED);
  assert.deepEqual(sessions.cb2.map(s => s.id), ['wed-mr2']);
  await withSharedDb(tables, async () => {
    assert.deepEqual(await markCheckin('crossed', 'Door').then(r => [r.ok, r.reason]), [false, 'not_entitled']);
    assert.equal((await markCheckin('second', 'Door')).ok, true);
    assert.equal(tables.complex_event_session_checkin.find(r => r.id === 'first').checked_in_at, null);
    assert.equal((await markCheckin('first', 'Door')).ok, true);
  });
});

test('check-in: tokens issued before a ticket was narrowed to Tuesday are not admitted', async (t) => {
  if (!sharedDb) return t.skip('shared database client unavailable');
  const tables = base();
  tables.complex_event_booking = [{ id: 'cb1', tenant_id: T, event_id: E, ticket_class_id: 'tue-mr1-ticket', status: 'confirmed', attendee_email: 'a@example.invalid' }];
  // Issued while the ticket was all-days: Monday and Tuesday tokens exist.
  tables.complex_event_session_checkin = [
    { id: 'c-mon', tenant_id: T, complex_event_id: E, booking_id: 'cb1', session_id: 'mon-mr1', token: 'tok-mon', checked_in_at: null },
    { id: 'c-tue', tenant_id: T, complex_event_id: E, booking_id: 'cb1', session_id: 'tue-mr1', token: 'tok-tue', checked_in_at: null },
    { id: 'c-wed', tenant_id: T, complex_event_id: E, booking_id: 'cb1', session_id: 'wed-mr1', token: 'tok-wed', checked_in_at: '2099-05-13T09:05:00Z' },
  ];
  await withSharedDb(tables, async () => {
    const mon = await resolveCheckinToken('tok-mon');
    assert.equal(mon.sessionEntitled, false);
    const refused = await markCheckin('tok-mon', 'Door');
    assert.deepEqual([refused.ok, refused.reason], [false, 'not_entitled']);
    assert.equal((tables._updates || []).length, 0);

    const tue = await markCheckin('tok-tue', 'Door');
    assert.equal(tue.ok, true);
    assert.equal(tables._updates.length, 1);

    // Historical attendance on a now-excluded day is preserved, not erased.
    const wed = await markCheckin('tok-wed', 'Door');
    assert.deepEqual([wed.ok, wed.alreadyCheckedIn], [true, true]);
    assert.equal(tables.complex_event_session_checkin.find(r => r.id === 'c-wed').checked_in_at, '2099-05-13T09:05:00Z');
  });
});

test('check-in: an unreadable or missing ticket class fails closed; ticketless bookings keep every session', async (t) => {
  if (!sharedDb) return t.skip('shared database client unavailable');
  const setup = (ticketClassId) => {
    const tables = base();
    tables.complex_event_booking = [{ id: 'cb1', tenant_id: T, event_id: E, ticket_class_id: ticketClassId, status: 'confirmed', attendee_email: 'a@example.invalid' }];
    tables.complex_event_session_checkin = [
      { id: 'c-mon', tenant_id: T, complex_event_id: E, booking_id: 'cb1', session_id: 'mon-mr1', token: 'tok-mon', checked_in_at: null },
    ];
    return tables;
  };
  // Missing ticket row: not admitted.
  const missing = setup('deleted-ticket');
  await withSharedDb(missing, async () => {
    const refused = await markCheckin('tok-mon', 'Door');
    assert.equal(refused.ok, false);
    assert.equal((missing._updates || []).length, 0);
  });
  // Ticket lookup error: not admitted.
  const failing = setup('tue-mr1-ticket');
  const original = sharedDb.from;
  sharedDb.from = (table) => {
    const chain = fakeDb(failing).from(table);
    if (table !== 'complex_event_ticket_class') return chain;
    const broken = new Proxy(chain, { get: (target, prop) => (prop === 'maybeSingle'
      ? () => Promise.resolve({ data: null, error: { message: 'timeout' } }) : (...args) => { target[prop](...args); return broken; }) });
    return broken;
  };
  try {
    const refused = await markCheckin('tok-mon', 'Door');
    assert.equal(refused.ok, false);
    assert.equal((failing._updates || []).length, 0);
  } finally { sharedDb.from = original; }
  // Genuinely ticketless booking: unchanged (all sessions).
  const ticketless = setup(null);
  await withSharedDb(ticketless, async () => {
    const ok = await markCheckin('tok-mon', 'Door');
    assert.equal(ok.ok, true);
  });
});

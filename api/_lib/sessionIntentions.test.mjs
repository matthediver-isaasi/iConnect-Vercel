import test from 'node:test';
import assert from 'node:assert/strict';

import {
  computePersonalAgendaEligibility,
  findSessionTimeOverlaps,
} from '../../shared/personalAgenda.js';
import mobileConferenceHandler from '../mobile/conference/index.js';
import webSessionIntentionsHandler from '../complex-event-bookings/session-intentions.js';
import { createSessionIntentionsReportHandler } from '../_routes/reports/session-intentions.js';

const TENANT_ID = '11111111-1111-4111-8111-111111111111';
const EVENT_ID = '22222222-2222-4222-8222-222222222222';
const TRACK_A = '33333333-3333-4333-8333-333333333331';
const TRACK_B = '33333333-3333-4333-8333-333333333332';
const TRACK_C = '33333333-3333-4333-8333-333333333333';
const TICKET_ALL = '44444444-4444-4444-8444-444444444441';
const TICKET_ONE = '44444444-4444-4444-8444-444444444442';
const TICKET_TWO = '44444444-4444-4444-8444-444444444443';
const SESSION_A = '55555555-5555-4555-8555-555555555551';
const SESSION_B = '55555555-5555-4555-8555-555555555552';
const SESSION_PLENARY = '55555555-5555-4555-8555-555555555553';
const SESSION_C = '55555555-5555-4555-8555-555555555554';
const BOOKING_1 = '66666666-6666-4666-8666-666666666661';
const BOOKING_2 = '66666666-6666-4666-8666-666666666662';
const BOOKING_CANCELLED = '66666666-6666-4666-8666-666666666663';
const ROLE_ID = '77777777-7777-4777-8777-777777777771';
const MEMBER_ID = '88888888-8888-4888-8888-888888888881';

function createMockRes() {
  const headers = {};
  let statusCode = 200;
  let body = null;
  return {
    setHeader(k, v) { headers[k.toLowerCase()] = v; },
    getHeader(k) { return headers[k.toLowerCase()]; },
    status(code) { statusCode = code; return this; },
    json(payload) { body = payload; return this; },
    end() { return this; },
    get result() { return { statusCode, headers, body }; },
  };
}

function createFakeDb(tables, { missingIntentionTable = false } = {}) {
  function applyFilters(rows, filters) {
    return rows.filter(row => filters.every(f => {
      const val = row[f.col];
      if (f.op === 'eq') return val === f.val;
      if (f.op === 'in') return Array.isArray(f.val) && f.val.includes(val);
      if (f.op === 'ilike') {
        const pattern = String(f.val || '').replace(/\\([%_\\])/g, '$1').toLowerCase();
        return String(val || '').toLowerCase() === pattern;
      }
      return true;
    }));
  }

  return {
    from(table) {
      const state = {
        table,
        filters: [],
        orders: [],
        range: null,
        limit: null,
        op: 'select',
        payload: null,
        onConflict: null,
        single: false,
      };
      const exec = async () => {
        if (table === 'complex_event_session_intention' && missingIntentionTable) {
          return { data: null, error: { code: '42P01', message: 'relation "public.complex_event_session_intention" does not exist' } };
        }
        if (!tables[table]) tables[table] = [];
        if (state.op === 'upsert') {
          const items = Array.isArray(state.payload) ? state.payload : [state.payload];
          const keys = (state.onConflict || '').split(',').map(s => s.trim()).filter(Boolean);
          for (const item of items) {
            const idx = keys.length
              ? tables[table].findIndex(r => keys.every(k => r[k] === item[k]))
              : -1;
            if (idx >= 0) {
              tables[table][idx] = { ...tables[table][idx], ...item };
            } else {
              tables[table].push({ id: `row-${tables[table].length + 1}`, ...item });
            }
          }
          return { data: items, error: null };
        }
        if (state.op === 'delete') {
          const matched = applyFilters(tables[table], state.filters);
          const matchedSet = new Set(matched);
          tables[table] = tables[table].filter(r => !matchedSet.has(r));
          return { data: matched, error: null };
        }
        let rows = applyFilters(tables[table], state.filters).map(r => ({ ...r }));
        if (state.orders.length) {
          rows.sort((a, b) => {
            for (const o of state.orders) {
              const av = a[o.col] ?? '';
              const bv = b[o.col] ?? '';
              if (av < bv) return o.ascending ? -1 : 1;
              if (av > bv) return o.ascending ? 1 : -1;
            }
            return 0;
          });
        }
        if (state.range) rows = rows.slice(state.range[0], state.range[1] + 1);
        if (state.limit != null) rows = rows.slice(0, state.limit);
        if (state.single) return { data: rows[0] || null, error: null };
        return { data: rows, error: null };
      };
      const builder = {
        select() { state.op = 'select'; return builder; },
        upsert(payload, opts = {}) { state.op = 'upsert'; state.payload = payload; state.onConflict = opts.onConflict || null; return builder; },
        delete() { state.op = 'delete'; return builder; },
        eq(col, val) { state.filters.push({ op: 'eq', col, val }); return builder; },
        in(col, val) { state.filters.push({ op: 'in', col, val }); return builder; },
        ilike(col, val) { state.filters.push({ op: 'ilike', col, val }); return builder; },
        order(col, opts = {}) { state.orders.push({ col, ascending: opts.ascending !== false }); return builder; },
        range(from, to) { state.range = [from, to]; return builder; },
        limit(n) { state.limit = n; return builder; },
        maybeSingle() { state.single = true; return exec(); },
        then(resolve, reject) { return exec().then(resolve, reject); },
      };
      return builder;
    },
    rpc: async () => ({ data: false, error: null }),
  };
}

function buildBaseTables({ ticketClassId = TICKET_TWO } = {}) {
  return {
    role: [{ id: ROLE_ID, tenant_id: TENANT_ID, excluded_features: [] }],
    tenant_mobile_navigation: [],
    complex_event: [{
      id: EVENT_ID,
      tenant_id: TENANT_ID,
      title: 'Annual Multi-Track Congress',
      image_url: null,
      start_date: '2027-05-12T09:00:00Z',
      end_date: '2027-05-12T17:00:00Z',
      location: 'Main Convention Centre',
      timezone: 'Europe/London',
      is_online: false,
      qr_on_confirmation: true,
      member_group_id: null,
    }],
    complex_event_track: [
      { id: TRACK_A, tenant_id: TENANT_ID, complex_event_id: EVENT_ID, name: 'Clinical', colour: '#2563eb', display_order: 1 },
      { id: TRACK_B, tenant_id: TENANT_ID, complex_event_id: EVENT_ID, name: 'Research', colour: '#16a34a', display_order: 2 },
      { id: TRACK_C, tenant_id: TENANT_ID, complex_event_id: EVENT_ID, name: 'Workshop', colour: '#d97706', display_order: 3 },
    ],
    complex_event_ticket_class: [
      { id: TICKET_ALL, tenant_id: TENANT_ID, complex_event_id: EVENT_ID, all_tracks: true, linked_track_ids: [], all_days: true, valid_days: [] },
      { id: TICKET_ONE, tenant_id: TENANT_ID, complex_event_id: EVENT_ID, all_tracks: false, linked_track_ids: [TRACK_A], all_days: true, valid_days: [] },
      { id: TICKET_TWO, tenant_id: TENANT_ID, complex_event_id: EVENT_ID, all_tracks: false, linked_track_ids: [TRACK_A, TRACK_B], all_days: true, valid_days: [] },
    ],
    complex_event_session: [
      {
        id: SESSION_A, tenant_id: TENANT_ID, complex_event_id: EVENT_ID,
        complex_event_track_id: TRACK_A, title: 'Clinical Opening',
        start_time: '2027-05-12T10:00:00Z', end_time: '2027-05-12T11:00:00Z',
        location: 'Hall A', is_online: false, speaker_ids: [],
      },
      {
        id: SESSION_B, tenant_id: TENANT_ID, complex_event_id: EVENT_ID,
        complex_event_track_id: TRACK_B, title: 'Research Deep Dive',
        start_time: '2027-05-12T10:30:00Z', end_time: '2027-05-12T11:30:00Z',
        location: 'Hall B', is_online: false, speaker_ids: [],
      },
      {
        id: SESSION_PLENARY, tenant_id: TENANT_ID, complex_event_id: EVENT_ID,
        complex_event_track_id: null, title: 'Plenary Lunch Talk',
        start_time: '2027-05-12T11:30:00Z', end_time: '2027-05-12T12:30:00Z',
        location: 'Main Auditorium', is_online: false, speaker_ids: [],
      },
      {
        id: SESSION_C, tenant_id: TENANT_ID, complex_event_id: EVENT_ID,
        complex_event_track_id: TRACK_C, title: 'Hands-on Workshop',
        start_time: '2027-05-12T13:00:00Z', end_time: '2027-05-12T14:00:00Z',
        location: 'Lab 1', is_online: false, speaker_ids: [],
      },
    ],
    complex_event_session_track: [
      { tenant_id: TENANT_ID, complex_event_session_id: SESSION_A, complex_event_track_id: TRACK_A },
      { tenant_id: TENANT_ID, complex_event_session_id: SESSION_B, complex_event_track_id: TRACK_B },
      { tenant_id: TENANT_ID, complex_event_session_id: SESSION_C, complex_event_track_id: TRACK_C },
    ],
    complex_event_booking: [
      {
        id: BOOKING_1, tenant_id: TENANT_ID, event_id: EVENT_ID,
        attendee_email: 'delegate@example.org', attendee_first_name: 'Alex', attendee_last_name: 'Morgan',
        status: 'confirmed', booking_reference: 'REF-100', ticket_class_name: 'Two-Track Pass',
        ticket_class_id: ticketClassId,
      },
    ],
    complex_event_session_checkin: [],
    complex_event_booking_checkin: [],
    speaker: [],
    survey_event_assignment: [],
    member_group_linked_event: [],
    complex_event_session_intention: [],
  };
}

function authDeps(db, email = 'delegate@example.org') {
  return {
    db,
    now: () => '2027-05-12T08:00:00Z',
    readSession: async () => ({ data: { tenantId: TENANT_ID, authMethod: 'bearer' } }),
    readMember: async () => ({
      id: MEMBER_ID,
      tenant_id: TENANT_ID,
      role_id: ROLE_ID,
      email,
      first_name: 'Alex',
      last_name: 'Morgan',
      member_excluded_features: [],
    }),
    readUser: async () => null,
  };
}

test('computePersonalAgendaEligibility enforces 2+ event tracks AND 2+ accessible tracks', () => {
  const ticketClasses = new Map([
    [TICKET_ALL, { id: TICKET_ALL, all_tracks: true, linked_track_ids: [] }],
    [TICKET_ONE, { id: TICKET_ONE, all_tracks: false, linked_track_ids: [TRACK_A] }],
    [TICKET_TWO, { id: TICKET_TWO, all_tracks: false, linked_track_ids: [TRACK_A, TRACK_B] }],
    ['t-b', { id: 't-b', all_tracks: false, linked_track_ids: [TRACK_B] }],
  ]);

  // Single-track event -> never eligible even with all_tracks ticket
  assert.equal(
    computePersonalAgendaEligibility({
      allTrackIds: [TRACK_A],
      bookings: [{ status: 'confirmed', ticket_class_id: TICKET_ALL }],
      ticketClassesById: ticketClasses,
    }).eligible,
    false,
  );

  // Multi-track event with 1-track ticket -> ineligible
  assert.equal(
    computePersonalAgendaEligibility({
      allTrackIds: [TRACK_A, TRACK_B, TRACK_C],
      bookings: [{ status: 'confirmed', ticket_class_id: TICKET_ONE }],
      ticketClassesById: ticketClasses,
    }).eligible,
    false,
  );

  // Multi-track event with 2-track ticket -> eligible
  assert.equal(
    computePersonalAgendaEligibility({
      allTrackIds: [TRACK_A, TRACK_B, TRACK_C],
      bookings: [{ status: 'confirmed', ticket_class_id: TICKET_TWO }],
      ticketClassesById: ticketClasses,
    }).eligible,
    true,
  );

  // Multi-track event with all_tracks ticket -> eligible
  assert.equal(
    computePersonalAgendaEligibility({
      allTrackIds: [TRACK_A, TRACK_B],
      bookings: [{ status: 'confirmed', ticket_class_id: TICKET_ALL }],
      ticketClassesById: ticketClasses,
    }).eligible,
    true,
  );

  // Two confirmed 1-track bookings covering distinct tracks -> eligible
  assert.equal(
    computePersonalAgendaEligibility({
      allTrackIds: [TRACK_A, TRACK_B],
      bookings: [
        { status: 'confirmed', ticket_class_id: TICKET_ONE },
        { status: 'confirmed', ticket_class_id: 't-b' },
      ],
      ticketClassesById: ticketClasses,
    }).eligible,
    true,
  );

  // Cancelled second booking does not grant eligibility
  assert.equal(
    computePersonalAgendaEligibility({
      allTrackIds: [TRACK_A, TRACK_B],
      bookings: [
        { status: 'confirmed', ticket_class_id: TICKET_ONE },
        { status: 'cancelled', ticket_class_id: 't-b' },
      ],
      ticketClassesById: ticketClasses,
    }).eligible,
    false,
  );
});

test('findSessionTimeOverlaps detects strict overlaps and ignores back-to-back or unselected sessions', () => {
  const entries = [
    { id: SESSION_A, timing: { startsAt: '2027-05-12T10:00:00Z', endsAt: '2027-05-12T11:00:00Z' } },
    { id: SESSION_B, timing: { startsAt: '2027-05-12T10:30:00Z', endsAt: '2027-05-12T11:30:00Z' } },
    // Back-to-back with SESSION_B (11:30 -> 12:30): should NOT clash
    { id: SESSION_PLENARY, timing: { startsAt: '2027-05-12T11:30:00Z', endsAt: '2027-05-12T12:30:00Z' } },
  ];

  assert.deepEqual(
    findSessionTimeOverlaps(entries, [SESSION_A, SESSION_B, SESSION_PLENARY]),
    {
      [SESSION_A]: [SESSION_B],
      [SESSION_B]: [SESSION_A],
    },
  );

  // Only one selected -> no conflicts
  assert.deepEqual(findSessionTimeOverlaps(entries, [SESSION_A]), {});
});

test('mobile conference API supports reading, confirming, overlapping, removing, and plenary toggling', async () => {
  const tables = buildBaseTables({ ticketClassId: TICKET_TWO });
  const db = createFakeDb(tables);
  const deps = authDeps(db);

  // Initial GET agenda
  const res1 = createMockRes();
  await mobileConferenceHandler(
    { method: 'GET', query: { action: 'agenda', eventType: 'complex', eventId: EVENT_ID } },
    res1,
    deps,
  );
  assert.equal(res1.result.statusCode, 200);
  assert.equal(res1.result.body.data.personalAgendaV1, true);
  assert.equal(res1.result.body.data.personalAgenda.eligible, true);
  assert.deepEqual(res1.result.body.data.personalAgenda.selectedSessionIds, []);

  // Confirm SESSION_A (idempotent repeat too)
  for (let i = 0; i < 2; i += 1) {
    const res = createMockRes();
    await mobileConferenceHandler(
      {
        method: 'POST',
        body: { action: 'set-session-intention', eventType: 'complex', eventId: EVENT_ID, sessionId: SESSION_A, attending: true },
      },
      res,
      deps,
    );
    assert.equal(res.result.statusCode, 200);
    assert.equal(res.result.body.data.intendedToAttend, true);
    assert.deepEqual(res.result.body.data.personalAgenda.selectedSessionIds, [SESSION_A]);
    assert.deepEqual(res.result.body.data.conflictingSessionIds, []);
  }
  assert.equal(tables.complex_event_session_intention.length, 1);

  // Confirm overlapping SESSION_B -> allowed AND returns soft clash metadata
  const resB = createMockRes();
  await mobileConferenceHandler(
    {
      method: 'POST',
      body: { action: 'set-session-intention', eventType: 'complex', eventId: EVENT_ID, sessionId: SESSION_B, attending: true },
    },
    resB,
    deps,
  );
  assert.equal(resB.result.statusCode, 200);
  assert.deepEqual(resB.result.body.data.conflictingSessionIds, [SESSION_A]);
  assert.deepEqual(resB.result.body.data.personalAgenda.conflictsBySessionId, {
    [SESSION_A]: [SESSION_B],
    [SESSION_B]: [SESSION_A],
  });

  // Confirm all-tracks plenary SESSION_PLENARY -> allowed (no clash with back-to-back SESSION_B)
  const resP = createMockRes();
  await mobileConferenceHandler(
    {
      method: 'POST',
      body: { action: 'set-session-intention', eventType: 'complex', eventId: EVENT_ID, sessionId: SESSION_PLENARY, attending: true },
    },
    resP,
    deps,
  );
  assert.equal(resP.result.statusCode, 200);
  assert.deepEqual(resP.result.body.data.conflictingSessionIds, []);
  assert.equal(resP.result.body.data.personalAgenda.selectedCount, 3);

  // Attempt to mark SESSION_C (not covered by TICKET_TWO) -> 404
  const resOut = createMockRes();
  await mobileConferenceHandler(
    {
      method: 'POST',
      body: { action: 'set-session-intention', eventType: 'complex', eventId: EVENT_ID, sessionId: SESSION_C, attending: true },
    },
    resOut,
    deps,
  );
  assert.equal(resOut.result.statusCode, 404);
  assert.equal(resOut.result.body.code, 'CONFERENCE_SESSION_NOT_FOUND');

  // Remove SESSION_B -> clears clash on SESSION_A
  const resDel = createMockRes();
  await mobileConferenceHandler(
    {
      method: 'POST',
      body: { action: 'set-session-intention', eventType: 'complex', eventId: EVENT_ID, sessionId: SESSION_B, attending: false },
    },
    resDel,
    deps,
  );
  assert.equal(resDel.result.statusCode, 200);
  assert.equal(resDel.result.body.data.intendedToAttend, false);
  assert.deepEqual(resDel.result.body.data.personalAgenda.conflictsBySessionId, {});
  assert.deepEqual(resDel.result.body.data.personalAgenda.selectedSessionIds, [SESSION_A, SESSION_PLENARY]);

  // Web-reusable endpoint reads the exact same saved intentions and can write with source='web'
  const webGet = createMockRes();
  await webSessionIntentionsHandler(
    { method: 'GET', query: { eventId: EVENT_ID } },
    webGet,
    deps,
  );
  assert.equal(webGet.result.statusCode, 200);
  assert.deepEqual(webGet.result.body.data.personalAgenda.selectedSessionIds, [SESSION_A, SESSION_PLENARY]);

  const webPost = createMockRes();
  await webSessionIntentionsHandler(
    { method: 'POST', body: { eventId: EVENT_ID, sessionId: SESSION_B, attending: true } },
    webPost,
    deps,
  );
  assert.equal(webPost.result.statusCode, 200);
  const webRow = tables.complex_event_session_intention.find(r => r.session_id === SESSION_B);
  assert.equal(webRow.source, 'web');
});

test('single-track ticket delegate gets eligible=false and 403 PERSONAL_AGENDA_INELIGIBLE on POST', async () => {
  const tables = buildBaseTables({ ticketClassId: TICKET_ONE });
  const db = createFakeDb(tables);
  const deps = authDeps(db);

  const resGet = createMockRes();
  await mobileConferenceHandler(
    { method: 'GET', query: { action: 'agenda', eventType: 'complex', eventId: EVENT_ID } },
    resGet,
    deps,
  );
  assert.equal(resGet.result.statusCode, 200);
  assert.equal(resGet.result.body.data.personalAgendaV1, true);
  assert.equal(resGet.result.body.data.personalAgenda.eligible, false);

  const resPost = createMockRes();
  await mobileConferenceHandler(
    {
      method: 'POST',
      body: { action: 'set-session-intention', eventType: 'complex', eventId: EVENT_ID, sessionId: SESSION_A, attending: true },
    },
    resPost,
    deps,
  );
  assert.equal(resPost.result.statusCode, 403);
  assert.equal(resPost.result.body.code, 'PERSONAL_AGENDA_INELIGIBLE');
});

test('GET agenda degrades gracefully (personalAgendaV1: false) when migration is not installed', async () => {
  const tables = buildBaseTables({ ticketClassId: TICKET_TWO });
  const db = createFakeDb(tables, { missingIntentionTable: true });
  const deps = authDeps(db);

  const res = createMockRes();
  await mobileConferenceHandler(
    { method: 'GET', query: { action: 'agenda', eventType: 'complex', eventId: EVENT_ID } },
    res,
    deps,
  );
  assert.equal(res.result.statusCode, 200);
  assert.equal(res.result.body.data.conferenceV1, true);
  assert.equal(res.result.body.data.personalAgendaV1, false);
  assert.equal(res.result.body.data.personalAgenda, undefined);
});

test('organiser session-intentions report counts confirmed entitled delegates and excludes cancelled bookings', async () => {
  const tables = buildBaseTables({ ticketClassId: TICKET_ALL });
  tables.complex_event_booking.push(
    {
      id: BOOKING_2, tenant_id: TENANT_ID, event_id: EVENT_ID,
      attendee_email: 'second@example.org', attendee_first_name: 'Sam', attendee_last_name: 'Lee',
      status: 'confirmed', booking_reference: 'REF-101', ticket_class_name: 'Two-Track Pass',
      ticket_class_id: TICKET_TWO,
    },
    {
      id: BOOKING_CANCELLED, tenant_id: TENANT_ID, event_id: EVENT_ID,
      attendee_email: 'cancelled@example.org', attendee_first_name: 'Pat', attendee_last_name: 'Zero',
      status: 'cancelled', booking_reference: 'REF-102', ticket_class_name: 'All Tracks',
      ticket_class_id: TICKET_ALL,
    },
  );
  tables.complex_event_session_intention = [
    // Valid confirmed delegate 1 -> SESSION_A + SESSION_C
    { tenant_id: TENANT_ID, complex_event_id: EVENT_ID, session_id: SESSION_A, attendee_email: 'delegate@example.org' },
    { tenant_id: TENANT_ID, complex_event_id: EVENT_ID, session_id: SESSION_C, attendee_email: 'delegate@example.org' },
    // Valid confirmed delegate 2 -> SESSION_A (entitled) + SESSION_C (not covered by TICKET_TWO -> excluded!)
    { tenant_id: TENANT_ID, complex_event_id: EVENT_ID, session_id: SESSION_A, attendee_email: 'second@example.org' },
    { tenant_id: TENANT_ID, complex_event_id: EVENT_ID, session_id: SESSION_C, attendee_email: 'second@example.org' },
    // Cancelled delegate -> SESSION_A (excluded!)
    { tenant_id: TENANT_ID, complex_event_id: EVENT_ID, session_id: SESSION_A, attendee_email: 'cancelled@example.org' },
  ];

  const db = createFakeDb(tables);
  const reportHandler = createSessionIntentionsReportHandler({
    db,
    contextFor: async () => ({ tenantId: TENANT_ID, isAuthenticated: true, roleId: ROLE_ID, memberExcludedFeatures: [] }),
    adminAccess: async () => true,
    featureAccess: async () => true,
  });

  const res = createMockRes();
  await reportHandler({ method: 'GET', query: { eventId: EVENT_ID } }, res);
  assert.equal(res.result.statusCode, 200);
  assert.equal(res.result.body.available, true);
  assert.equal(res.result.body.events.length, 1);

  const ev = res.result.body.events[0];
  assert.equal(ev.uniqueDelegates, 2);
  assert.equal(ev.totalIntentions, 3);
  const byId = new Map(ev.sessions.map(s => [s.sessionId, s]));
  assert.equal(byId.get(SESSION_A).plannedCount, 2);
  assert.equal(byId.get(SESSION_B).plannedCount, 0);
  assert.equal(byId.get(SESSION_C).plannedCount, 1);

  // Non-admin rejected with 403
  const nonAdminHandler = createSessionIntentionsReportHandler({
    db,
    contextFor: async () => ({ tenantId: TENANT_ID, isAuthenticated: true, roleId: ROLE_ID, memberExcludedFeatures: [] }),
    adminAccess: async () => false,
    featureAccess: async () => false,
  });
  const res403 = createMockRes();
  await nonAdminHandler({ method: 'GET', query: { eventId: EVENT_ID } }, res403);
  assert.equal(res403.result.statusCode, 403);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyManualAttendanceLinks,
  countUnmatchedParticipants,
  manualLinkIdempotencySuffix,
  participantRef,
  suggestBookingsByName,
  recomputeAttendanceTargetFromStoredFacts,
} from '../_lib/attendanceManualLinks.js';
import { evaluateAttendance } from '../_lib/attendanceEngine.js';
import { buildTargetLinkView, handleAttendanceLinks, planManualLinks } from '../_routes/zoom/attendance-links.js';

const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const TENANT = id(1), OTHER_TENANT = id(2), EVENT = id(10), OTHER_EVENT = id(11);
const TARGET = id(20), OTHER_TARGET = id(21), FOREIGN_TARGET = id(22);
const ALICE = id(30), BOB = id(31), FOREIGN_BOOKING = id(32), OTHER_EVENT_BOOKING = id(33);

// Minimal PostgREST-like in-memory client: filters, ranges, insert, update.
function fakeDb(tables, { onInsert } = {}) {
  let seq = 1000;
  const calls = [];
  function builder(table) {
    const filters = [];
    let op = 'select', payload = null, returning = false, rangeArgs = null, limitN = null;
    const api = {
      select() { if (op !== 'select') returning = true; return api; },
      eq(col, val) { filters.push(r => r[col] === val); return api; },
      is(col, val) { filters.push(r => (r[col] ?? null) === val); return api; },
      in(col, vals) { filters.push(r => vals.includes(r[col])); return api; },
      order() { return api; },
      range(a, b) { rangeArgs = [a, b]; return api; },
      limit(n) { limitN = n; return api; },
      insert(rows) { op = 'insert'; payload = rows; return api; },
      update(patch) { op = 'update'; payload = patch; return api; },
      then(resolve, reject) { return Promise.resolve(run()).then(resolve, reject); },
    };
    function run() {
      const rows = tables[table] ||= [];
      calls.push({ table, op });
      if (op === 'insert') {
        const list = Array.isArray(payload) ? payload : [payload];
        const failure = onInsert?.(table, list, rows);
        if (failure) return { data: null, error: failure };
        for (const row of list) rows.push({ id: id(seq++), linked_at: new Date().toISOString(), unlinked_at: null, ...row });
        return { data: null, error: null };
      }
      let matched = rows.filter(r => filters.every(f => f(r)));
      if (op === 'update') {
        for (const row of matched) Object.assign(row, payload);
        return { data: returning ? matched.map(r => ({ id: r.id })) : null, error: null };
      }
      if (rangeArgs) matched = matched.slice(rangeArgs[0], rangeArgs[1] + 1);
      if (limitN != null) matched = matched.slice(0, limitN);
      return { data: matched.map(r => ({ ...r })), error: null };
    }
    return api;
  }
  return { from: builder, calls, tables };
}

function uniqueActiveLink(table, list, rows) {
  if (table !== 'attendance_manual_match') return null;
  for (const row of list) {
    if (rows.some(r => !r.unlinked_at && r.tenant_id === row.tenant_id
      && r.attendance_target_id === row.attendance_target_id
      && r.provider_participant_id === row.provider_participant_id)) {
      return { code: '23505', message: 'duplicate key' };
    }
  }
  return null;
}

function interval(ref, name, seconds, extra = {}) {
  return {
    tenant_id: TENANT, attendance_target_id: TARGET,
    participant_key: `provider:${ref}`, interval_key: `k-${ref}`, participant_name: name,
    joined_at: '2026-11-18T09:00:00Z', left_at: '2026-11-18T10:00:00Z', duration_seconds: seconds,
    provider_participant_id: ref, source_metadata: { automaticParticipantKey: `provider:${ref}` }, ...extra,
  };
}

function fixtures() {
  return {
    attendance_target: [
      { id: TARGET, tenant_id: TENANT, provider: 'zoom', target_type: 'agenda_item', target_id: id(40), event_id: EVENT, tracking_enabled: true, provider_target_id: '84888960845', provider_target_type: 'meeting', effective_threshold_minutes: 30 },
      { id: OTHER_TARGET, tenant_id: TENANT, provider: 'zoom', target_type: 'event', target_id: OTHER_EVENT, event_id: OTHER_EVENT, tracking_enabled: true, provider_target_id: '1', provider_target_type: 'meeting', effective_threshold_minutes: 30 },
      { id: FOREIGN_TARGET, tenant_id: OTHER_TENANT, provider: 'zoom', target_type: 'event', target_id: id(41), event_id: id(41), tracking_enabled: true },
    ],
    booking: [
      { id: ALICE, tenant_id: TENANT, event_id: EVENT, status: 'confirmed', attendee_first_name: 'Alice', attendee_last_name: 'Ng', attendee_email: 'a@x.test', member_id: id(50) },
      { id: BOB, tenant_id: TENANT, event_id: EVENT, status: 'confirmed', attendee_first_name: 'Bob', attendee_last_name: 'Lee', attendee_email: 'b@x.test', member_id: null },
      { id: OTHER_EVENT_BOOKING, tenant_id: TENANT, event_id: OTHER_EVENT, status: 'confirmed', attendee_first_name: 'Carl', attendee_last_name: 'Z', attendee_email: 'c@x.test' },
      { id: FOREIGN_BOOKING, tenant_id: OTHER_TENANT, event_id: EVENT, status: 'confirmed', attendee_first_name: 'Dee', attendee_last_name: 'Q' },
    ],
    attendance_participant_interval: [
      interval('participant:1', 'Alice Ng', 1800),
      interval('participant:2', 'alice  ng', 900),
      interval('participant:3', 'B. Lee iPhone', 2400),
      interval('registrant:9', 'Matched Person', 3600, {
        participant_key: `booking:booking:${BOB}`, source_metadata: { automaticParticipantKey: `booking:booking:${BOB}` },
      }),
    ],
    attendance_manual_match: [],
    attendance_current_outcome: [],
  };
}

const adminDeps = (overrides = {}) => ({
  getTenantContext: async () => ({ tenantId: TENANT, isAuthenticated: true, tenantUserId: id(60), roleId: null }),
  hasAdminAccess: async () => true,
  hasFeatureAccess: async () => true,
  ...overrides,
});

function call(handler, req) {
  return new Promise((resolve, reject) => {
    const res = {
      statusCode: 200, headers: {},
      setHeader(k, v) { this.headers[k] = v; },
      status(code) { this.statusCode = code; return this; },
      json(body) { resolve({ status: this.statusCode, body }); return this; },
    };
    Promise.resolve(handler(req, res)).catch(reject);
  });
}

test('manual links re-key only unresolved joins and keep automatic matches authoritative', () => {
  const intervals = [
    { participantKey: 'provider:participant:1', providerParticipantId: 'participant:1', intervalKey: 'a', name: 'Alice', durationSeconds: 1200 },
    { participantKey: 'provider:participant:2', providerParticipantId: 'participant:2', intervalKey: 'b', name: 'Alice', durationSeconds: 1200 },
    { participantKey: `booking:booking:${BOB}`, providerParticipantId: 'registrant:9', intervalKey: 'c', name: 'Bob', durationSeconds: 3000 },
  ];
  const matches = [
    { participantKey: 'provider:participant:1', matchStatus: 'unmatched', matchedBy: null },
    { participantKey: 'provider:participant:2', matchStatus: 'unmatched', matchedBy: null },
    { participantKey: `booking:booking:${BOB}`, bookingType: 'booking', bookingId: BOB, matchStatus: 'matched', matchedBy: 'registrant_id' },
  ];
  const bookings = [{ id: ALICE, bookingType: 'booking', memberId: id(50) }, { id: BOB, bookingType: 'booking' }];
  const links = [
    { id: 'L1', providerParticipantId: 'participant:1', bookingType: 'booking', bookingId: ALICE },
    { id: 'L2', providerParticipantId: 'participant:2', bookingType: 'booking', bookingId: ALICE },
    // Cannot override automatic identity, even if a link somehow exists.
    { id: 'L3', providerParticipantId: 'registrant:9', bookingType: 'booking', bookingId: ALICE },
  ];
  const result = applyManualAttendanceLinks({ intervals, matches, links, bookings });
  assert.deepEqual(result.applied.sort(), ['L1', 'L2']);
  assert.deepEqual(result.stale, ['L3']);
  assert.equal(result.intervals[2].participantKey, `booking:booking:${BOB}`);
  const aliceMatch = result.matches.filter(m => m.bookingId === ALICE);
  assert.equal(aliceMatch.length, 1);
  assert.equal(aliceMatch[0].matchedBy, 'admin');
  assert.equal(aliceMatch[0].memberId, id(50));
  assert.ok(!result.matches.some(m => m.participantKey.startsWith('provider:')));
  const outcomes = evaluateAttendance({ bookings, intervals: result.intervals, matches: result.matches, thresholdMinutes: 30, syncStatus: 'succeeded' });
  const alice = outcomes.find(o => o.bookingId === ALICE);
  assert.equal(alice.status, 'attended');
  assert.equal(alice.durationSeconds, 2400);
  assert.equal(countUnmatchedParticipants(result.intervals), 0);
});

test('links to bookings outside the snapshot are ignored, and one participant cannot hold two links', () => {
  const intervals = [{ participantKey: 'provider:p1', providerParticipantId: 'p1', intervalKey: 'a', durationSeconds: 60 }];
  const matches = [{ participantKey: 'provider:p1', matchStatus: 'unmatched' }];
  const result = applyManualAttendanceLinks({ intervals, matches, bookings: [{ id: ALICE, bookingType: 'booking' }],
    links: [{ id: 'L', providerParticipantId: 'p1', bookingType: 'booking', bookingId: FOREIGN_BOOKING }] });
  assert.deepEqual(result.applied, []);
  assert.equal(result.intervals[0].participantKey, 'provider:p1');
  assert.throws(() => applyManualAttendanceLinks({ intervals, matches, bookings: [], links: [
    { id: 'A', providerParticipantId: 'p1', bookingType: 'booking', bookingId: ALICE },
    { id: 'B', providerParticipantId: 'p1', bookingType: 'booking', bookingId: BOB },
  ] }), /more than one active manual link/);
});

test('undo then relink produces a new snapshot identity', () => {
  assert.equal(manualLinkIdempotencySuffix([]), '');
  assert.notEqual(manualLinkIdempotencySuffix(['a']), manualLinkIdempotencySuffix(['b']));
  assert.equal(manualLinkIdempotencySuffix(['a', 'b']), manualLinkIdempotencySuffix(['b', 'a']));
});

test('name suggestions require an exact, unique full-name match on both sides', () => {
  const bookings = [
    { id: ALICE, firstName: 'Alice', lastName: 'Ng' },
    { id: BOB, firstName: 'Sam', lastName: 'Smith' }, { id: id(99), firstName: 'Sam', lastName: 'Smith' },
  ];
  const s = suggestBookingsByName([{ nameKey: 'alice ng' }, { nameKey: 'sam smith' }, { nameKey: 'alice' }], bookings);
  assert.equal(s.get('alice ng').id, ALICE);
  assert.equal(s.has('sam smith'), false);
  assert.equal(s.has('alice'), false);
  assert.equal(participantRef({ intervalKey: 'x' }), 'interval:x');
});

test('view groups unmatched joins by name and suggests without linking', () => {
  const view = buildTargetLinkView({
    intervals: fixtures().attendance_participant_interval.map(r => ({
      participantKey: r.participant_key, automaticParticipantKey: r.participant_key, intervalKey: r.interval_key,
      providerParticipantId: r.provider_participant_id, name: r.participant_name,
      joinedAt: r.joined_at, leftAt: r.left_at, durationSeconds: r.duration_seconds,
    })),
    links: [],
    bookings: [{ id: ALICE, firstName: 'Alice', lastName: 'Ng', email: '' }, { id: BOB, firstName: 'Bob', lastName: 'Lee', email: '' }],
  });
  assert.equal(view.unmatchedParticipantCount, 2);
  const alice = view.unmatched.find(g => g.nameKey === 'alice ng');
  assert.deepEqual(alice.participantRefs.sort(), ['participant:1', 'participant:2']);
  assert.equal(alice.totalSeconds, 2700);
  assert.equal(alice.suggestedBookingId, ALICE);
  assert.equal(view.unmatched.find(g => g.nameKey === 'b. lee iphone').suggestedBookingId, null);
  assert.equal(view.linked.length, 0);
});

test('link, re-sync preservation and undo through the endpoint', async () => {
  const db = fakeDb(fixtures(), { onInsert: uniqueActiveLink });
  const recomputes = [];
  const deps = adminDeps({ db, recompute: async (tenantId, targetId) => { recomputes.push([tenantId, targetId]); return { unmatchedParticipantCount: 1 }; } });

  const get = await call((req, res) => handleAttendanceLinks(req, res, deps), { method: 'GET', query: { eventId: EVENT } });
  assert.equal(get.status, 200);
  assert.equal(get.body.targets.length, 1, 'only this event’s targets');
  const group = get.body.targets[0].unmatched.find(g => g.nameKey === 'alice ng');

  const link = await call((req, res) => handleAttendanceLinks(req, res, deps), { method: 'POST', body: {
    action: 'link', attendanceTargetId: TARGET, participantRefs: group.participantRefs, bookingId: ALICE } });
  assert.equal(link.status, 200, JSON.stringify(link.body));
  assert.equal(link.body.linked, 2);
  assert.deepEqual(recomputes.at(-1), [TENANT, TARGET]);
  const stored = db.tables.attendance_manual_match;
  assert.equal(stored.length, 2);
  for (const row of stored) {
    assert.equal(row.tenant_id, TENANT);
    assert.equal(row.linked_by, `tenant_user:${id(60)}`);
    assert.equal(row.booking_id, ALICE);
  }

  // The same participant cannot be linked again, to the same or another booking.
  const again = await call((req, res) => handleAttendanceLinks(req, res, deps), { method: 'POST', body: {
    action: 'link', attendanceTargetId: TARGET, participantRefs: ['participant:1'], bookingId: BOB } });
  assert.equal(again.status, 409);

  // Automatically matched joins cannot be manually linked.
  const auto = await call((req, res) => handleAttendanceLinks(req, res, deps), { method: 'POST', body: {
    action: 'link', attendanceTargetId: TARGET, participantRefs: ['registrant:9'], bookingId: ALICE } });
  assert.equal(auto.status, 409);

  // A later provider sync re-keys stored intervals; links are read by participant reference.
  const afterSync = applyManualAttendanceLinks({
    intervals: db.tables.attendance_participant_interval.map(r => ({
      participantKey: r.source_metadata.automaticParticipantKey, providerParticipantId: r.provider_participant_id,
      intervalKey: r.interval_key, name: r.participant_name, durationSeconds: r.duration_seconds,
    })),
    matches: [],
    links: stored.map(r => ({ id: r.id, providerParticipantId: r.provider_participant_id, bookingType: r.booking_type, bookingId: r.booking_id })),
    bookings: [{ id: ALICE, bookingType: 'booking' }, { id: BOB, bookingType: 'booking' }],
  });
  assert.equal(afterSync.applied.length, 2);

  const listed = await call((req, res) => handleAttendanceLinks(req, res, deps), { method: 'GET', query: { eventId: EVENT } });
  assert.equal(listed.body.targets[0].linked.length, 1);
  assert.equal(listed.body.targets[0].linked[0].joinCount, 2);
  assert.equal(listed.body.targets[0].unmatched.some(g => g.nameKey === 'alice ng'), false,
    'linked joins leave the unmatched list even before a recompute re-keys them');

  const undo = await call((req, res) => handleAttendanceLinks(req, res, deps), { method: 'POST', body: {
    action: 'unlink', attendanceTargetId: TARGET, linkIds: listed.body.targets[0].linked[0].linkIds } });
  assert.equal(undo.status, 200);
  assert.equal(undo.body.unlinked, 2);
  assert.ok(stored.every(r => r.unlinked_at && r.unlink_reason === 'admin_undo' && r.unlinked_by));
  const undoAgain = await call((req, res) => handleAttendanceLinks(req, res, deps), { method: 'POST', body: {
    action: 'unlink', attendanceTargetId: TARGET, linkIds: [stored[0].id] } });
  assert.equal(undoAgain.status, 404);

  // Relinking after undo is allowed.
  const relink = await call((req, res) => handleAttendanceLinks(req, res, deps), { method: 'POST', body: {
    action: 'link', attendanceTargetId: TARGET, participantRefs: ['participant:1'], bookingId: BOB } });
  assert.equal(relink.status, 200);
});

test('tenant and event scoping', async () => {
  const db = fakeDb(fixtures(), { onInsert: uniqueActiveLink });
  const deps = adminDeps({ db, recompute: async () => ({ unmatchedParticipantCount: 0 }) });
  const post = body => call((req, res) => handleAttendanceLinks(req, res, deps), { method: 'POST', body });
  // Another tenant's target is invisible.
  assert.equal((await post({ action: 'link', attendanceTargetId: FOREIGN_TARGET, participantRefs: ['participant:1'], bookingId: ALICE })).status, 404);
  // Bookings from another event or tenant cannot be linked.
  assert.equal((await post({ action: 'link', attendanceTargetId: TARGET, participantRefs: ['participant:1'], bookingId: OTHER_EVENT_BOOKING })).status, 404);
  assert.equal((await post({ action: 'link', attendanceTargetId: TARGET, participantRefs: ['participant:1'], bookingId: FOREIGN_BOOKING })).status, 404);
  // Participants from another target cannot be linked here.
  assert.equal((await post({ action: 'link', attendanceTargetId: OTHER_TARGET, participantRefs: ['participant:1'], bookingId: OTHER_EVENT_BOOKING })).status, 404);
  // Links on another target cannot be undone through this target.
  db.tables.attendance_manual_match.push({ id: id(70), tenant_id: TENANT, attendance_target_id: OTHER_TARGET, provider_participant_id: 'x', unlinked_at: null });
  assert.equal((await post({ action: 'unlink', attendanceTargetId: TARGET, linkIds: [id(70)] })).status, 404);
  assert.equal(db.tables.attendance_manual_match[0].unlinked_at, null);
  assert.equal(db.tables.attendance_manual_match.length, 1);
});

test('authorisation: admin and Event Registration Report access are required', async () => {
  const db = fakeDb(fixtures());
  const get = deps => call((req, res) => handleAttendanceLinks(req, res, { db, ...deps }), { method: 'GET', query: { eventId: EVENT } });
  assert.equal((await get(adminDeps({ getTenantContext: async () => null }))).status, 401);
  assert.equal((await get(adminDeps({ hasAdminAccess: async () => false }))).status, 403);
  assert.equal((await get(adminDeps({
    getTenantContext: async () => ({ tenantId: TENANT, isAuthenticated: true, memberId: id(61), roleId: id(62) }),
    hasFeatureAccess: async () => false,
  }))).status, 403);
});

test('a failed recompute keeps the link and tells the admin to recalculate', async () => {
  const db = fakeDb(fixtures(), { onInsert: uniqueActiveLink });
  const deps = adminDeps({ db, recompute: async () => { throw new Error('boom'); } });
  const result = await call((req, res) => handleAttendanceLinks(req, res, deps), { method: 'POST', body: {
    action: 'link', attendanceTargetId: TARGET, participantRefs: ['participant:3'], bookingId: BOB } });
  assert.equal(result.status, 200);
  assert.equal(result.body.recomputed, false);
  assert.match(result.body.warning, /Recalculate/);
  assert.equal(db.tables.attendance_manual_match.length, 1);
});

test('planManualLinks rejects malformed participant lists', () => {
  const base = { target: { id: TARGET, tenant_id: TENANT }, intervals: [], booking: { id: ALICE, bookingType: 'booking' }, activeLinkRefs: new Set(), actor: 'a' };
  assert.throws(() => planManualLinks({ ...base, participantRefs: [] }), /at least one/);
  assert.throws(() => planManualLinks({ ...base, participantRefs: ['a', 'a'] }), /Duplicate/);
  assert.throws(() => planManualLinks({ ...base, participantRefs: ['a'] }), /not found/);
});

test('recompute from stored facts publishes linked outcomes through the snapshot RPC', async () => {
  const tables = fixtures();
  tables.attendance_participant_match = [
    { tenant_id: TENANT, attendance_target_id: TARGET, participant_key: 'provider:participant:1', match_status: 'unmatched' },
    { tenant_id: TENANT, attendance_target_id: TARGET, participant_key: 'provider:participant:2', match_status: 'unmatched' },
    { tenant_id: TENANT, attendance_target_id: TARGET, participant_key: 'provider:participant:3', match_status: 'unmatched' },
    { tenant_id: TENANT, attendance_target_id: TARGET, participant_key: `booking:booking:${BOB}`, booking_type: 'booking', booking_id: BOB, match_status: 'matched', matched_by: 'registrant_id' },
  ];
  tables.attendance_manual_match = [
    { id: 'L1', tenant_id: TENANT, attendance_target_id: TARGET, provider_participant_id: 'participant:1', booking_type: 'booking', booking_id: ALICE, unlinked_at: null },
    { id: 'L2', tenant_id: TENANT, attendance_target_id: TARGET, provider_participant_id: 'participant:2', booking_type: 'booking', booking_id: ALICE, unlinked_at: null },
  ];
  const db = fakeDb(tables);
  const rpcCalls = [];
  db.rpc = async (name, args) => { rpcCalls.push({ name, args }); return { data: [{ target_id: TARGET, sync_run_id: 'run' }], error: null }; };
  const result = await recomputeAttendanceTargetFromStoredFacts(db, {
    tenantId: TENANT, attendanceTargetId: TARGET,
    resolvePolicy: async () => ({ enabled: true, provider: 'zoom', supported: true, thresholdMinutes: 30, policy: {} }),
    loadBookings: async () => [{ id: ALICE, bookingType: 'booking', memberId: id(50) }, { id: BOB, bookingType: 'booking' }],
  });
  assert.equal(rpcCalls.length, 1);
  assert.equal(rpcCalls[0].name, 'replace_attendance_report_snapshot');
  assert.match(rpcCalls[0].args.p_idempotency_key, /:manual:/);
  const snapshot = rpcCalls[0].args.p_snapshot;
  const aliceOutcome = snapshot.outcomes.find(o => o.bookingId === ALICE);
  assert.equal(aliceOutcome.status, 'attended');
  assert.equal(snapshot.matches.find(m => m.bookingId === ALICE).matchedBy, 'admin');
  assert.equal(snapshot.outcomes.find(o => o.bookingId === BOB).status, 'attended');
  assert.equal(result.unmatchedParticipantCount, 1);
  assert.deepEqual(result.appliedLinkIds.sort(), ['L1', 'L2']);
  const linkedIntervals = snapshot.intervals.filter(i => i.metadata.manualLinkId);
  assert.ok(linkedIntervals.every(i => i.metadata.automaticParticipantKey.startsWith('provider:')));
});

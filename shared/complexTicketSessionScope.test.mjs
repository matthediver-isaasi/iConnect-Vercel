import test from 'node:test';
import assert from 'node:assert/strict';
import {
  coveredSessions, ticketCoversSession, sessionLocalDate, buildSessionTrackLinks,
  normalizeValidDays, ticketDayWarnings, shiftValidDays, formatTicketDay, ticketDaysLabel, eventScheduleDays,
  ticketsCoveringAnySession,
} from './complexTicketSessionScope.js';

const MR1 = 'track-mr1', MR2 = 'track-mr2';
const sessions = [
  { id: 'mon-mr1', start_time: '2026-05-11T09:00:00Z', complex_event_track_id: MR1 },
  { id: 'tue-mr1', start_time: '2026-05-12T09:00:00Z', complex_event_track_id: MR1 },
  { id: 'tue-mr2', start_time: '2026-05-12T09:00:00Z', complex_event_track_id: MR2 },
  { id: 'tue-plenary', start_time: '2026-05-12T12:00:00Z' },
  { id: 'wed-plenary', start_time: '2026-05-13T12:00:00Z' },
  { id: 'wed-junction', start_time: '2026-05-13T09:00:00Z' },
];
const junctions = [{ complex_event_session_id: 'wed-junction', complex_event_track_id: MR1 }];
const ids = (ticket, opts = {}) => coveredSessions(ticket, sessions, { junctions, timezone: 'Europe/London', ...opts }).map(s => s.id);

test('Meeting Room 1 Tuesday covers only MR1 and common sessions on Tuesday', () => {
  assert.deepEqual(ids({ all_tracks: false, linked_track_ids: [MR1], all_days: false, valid_days: ['2026-05-12'] }),
    ['tue-mr1', 'tue-plenary']);
});

test('existing tickets (no day columns / all days) behave as before', () => {
  assert.deepEqual(ids({ all_tracks: false, linked_track_ids: [MR1] }),
    ['mon-mr1', 'tue-mr1', 'tue-plenary', 'wed-plenary', 'wed-junction']);
  assert.deepEqual(ids({ all_tracks: true, all_days: true, valid_days: ['2026-05-12'] }), sessions.map(s => s.id));
  assert.deepEqual(ids(null), sessions.map(s => s.id));
});

test('all tracks + selected days covers every track on those days', () => {
  assert.deepEqual(ids({ all_tracks: true, all_days: false, valid_days: ['2026-05-12'] }),
    ['tue-mr1', 'tue-mr2', 'tue-plenary']);
});

test('junction links count as track membership', () => {
  assert.deepEqual(ids({ all_tracks: false, linked_track_ids: [MR1], all_days: false, valid_days: ['2026-05-13'] }),
    ['wed-plenary', 'wed-junction']);
});

test('empty selections cover nothing', () => {
  assert.deepEqual(ids({ all_tracks: false, linked_track_ids: [] }), []);
  assert.deepEqual(ids({ all_tracks: true, all_days: false, valid_days: [] }), []);
  assert.deepEqual(ids({ all_tracks: true, all_days: false, valid_days: ['not-a-day'] }), []);
});

test('day boundaries follow the event timezone', () => {
  // 23:30 UTC on 11 May is 00:30 BST on 12 May in London, still 11 May in New York.
  const late = { id: 'late', start_time: '2026-05-11T23:30:00Z' };
  const ticket = { all_tracks: true, all_days: false, valid_days: ['2026-05-12'] };
  assert.equal(ticketCoversSession(ticket, late, { timezone: 'Europe/London' }), true);
  assert.equal(ticketCoversSession(ticket, late, { timezone: 'America/New_York' }), false);
  assert.equal(sessionLocalDate('2026-05-11T23:30:00Z', 'Europe/London'), '2026-05-12');
  assert.equal(sessionLocalDate('2026-05-11T23:30:00Z', 'Bad/Zone'), '2026-05-12'); // default London
});

test('sessions without a start time are not covered by day-limited tickets', () => {
  const untimed = { id: 'x', start_time: null };
  assert.equal(ticketCoversSession({ all_tracks: true, all_days: false, valid_days: ['2026-05-12'] }, untimed, {}), false);
  assert.equal(ticketCoversSession({ all_tracks: true }, untimed, {}), true);
});

test('track-name-only schemas resolve through the track list', () => {
  const links = buildSessionTrackLinks([{ id: 's', track_name: ' meeting room 1 ' }], [], [{ id: MR1, name: 'Meeting Room 1' }]);
  assert.deepEqual([...links.get('s')], [MR1]);
});

test('helpers: normalize, labels, shift, schedule days', () => {
  assert.deepEqual(normalizeValidDays(['2026-05-13', '2026-05-12', '2026-05-12', '2026-02-30', 5]), ['2026-05-12', '2026-05-13']);
  assert.equal(formatTicketDay('2026-05-12'), 'Tue 12 May');
  assert.equal(ticketDaysLabel({ all_days: false, valid_days: ['2026-05-12', '2026-05-13'] }), 'Tue 12 May, Wed 13 May');
  assert.equal(ticketDaysLabel({}), 'All days');
  assert.equal(ticketDaysLabel({ all_days: false, valid_days: [] }), 'No days');
  assert.deepEqual(shiftValidDays(['2026-05-31'], 1), ['2026-06-01']);
  assert.deepEqual(eventScheduleDays(sessions, 'Europe/London'), ['2026-05-11', '2026-05-12', '2026-05-13']);
});

test('editor warnings flag stale and uncovered days without rewriting choices', () => {
  const tuesday = { all_days: false, valid_days: ['2026-05-12', '2026-05-20'] };
  const result = ticketDayWarnings([tuesday], sessions, 'Europe/London');
  assert.deepEqual(result.staleByTicket.get(tuesday), ['2026-05-20']);
  assert.deepEqual(result.uncoveredDays, ['2026-05-11', '2026-05-13']);
  assert.equal(result.allDaysTicketExists, false);
  assert.deepEqual(tuesday.valid_days, ['2026-05-12', '2026-05-20']);
  const none = ticketDayWarnings([{ all_tracks: true }], sessions, 'Europe/London');
  assert.deepEqual(none.uncoveredDays, []);
});

test('see-tickets for a day or track lists only tickets covering it', () => {
  const pub = [
    { id: 'mon', start_time: '2026-05-11T09:00:00Z', track_ids: [MR1] },
    { id: 'tue-a', start_time: '2026-05-12T09:00:00Z', track_ids: [MR1] },
    { id: 'tue-b', start_time: '2026-05-12T09:00:00Z', track_ids: [MR2] },
  ];
  const all = { id: 'all', all_tracks: true };
  const tueOnly = { id: 'tue', all_tracks: true, all_days: false, valid_days: ['2026-05-12'] };
  const mr2 = { id: 'mr2', all_tracks: false, linked_track_ids: [MR2] };
  const tickets = [all, tueOnly, mr2];
  const ids = (list) => list.map(t => t.id);
  const monday = pub.filter(s => s.id === 'mon');
  assert.deepEqual(ids(ticketsCoveringAnySession(tickets, monday, 'Europe/London')), ['all']);
  const tuesday = pub.filter(s => s.id.startsWith('tue'));
  assert.deepEqual(ids(ticketsCoveringAnySession(tickets, tuesday, 'Europe/London')), ['all', 'tue', 'mr2']);
  const trackMr1 = pub.filter(s => s.track_ids.includes(MR1));
  assert.deepEqual(ids(ticketsCoveringAnySession(tickets, trackMr1, 'Europe/London')), ['all', 'tue']);
  assert.deepEqual(ticketsCoveringAnySession(tickets, [], 'Europe/London'), []);
});

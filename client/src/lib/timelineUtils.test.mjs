import test from 'node:test';
import assert from 'node:assert/strict';
import { computeTimelineLayout } from './timelineUtils.js';

const session = (id, start, end) => ({
  id, start_time: `2027-05-17T${start}:00+01:00`, end_time: `2027-05-17T${end}:00+01:00`,
});
const options = { timezone: 'Europe/London', pixelsPerMinute: 2, minCardHeight: 64 };

test('ten-minute break no longer overlaps the consecutive session', () => {
  const sessions = [session('break', '14:50', '15:00'), session('next', '15:00', '16:30')];
  const before = JSON.stringify(sessions);
  const layout = computeTimelineLayout(sessions, options);
  const { break: pause, next } = layout.sessionLayouts;
  assert.equal(pause.height, 64);
  assert.equal(next.top, pause.top + pause.height);
  assert.equal(next.height, 180);
  assert.equal(pause.durationMinutes, 10);
  assert.equal(layout.timeMarkers.find(m => m.label === '3:00 PM').top, next.top);
  assert.equal(JSON.stringify(sessions), before, 'display must not rewrite saved times');
});

test('all tracks share the expanded boundaries, including spanning sessions', () => {
  const layout = computeTimelineLayout([
    session('breakA', '14:50', '15:00'), session('breakB', '14:50', '15:00'),
    session('nextA', '15:00', '16:30'), session('spanning', '14:30', '16:30'),
    session('half', '14:55', '15:00'),
  ], options);
  const s = layout.sessionLayouts;
  assert.deepEqual(s.breakA, s.breakB);
  assert.equal(s.breakA.top + s.breakA.height, s.nextA.top);
  assert.equal(s.half.top + s.half.height, s.nextA.top);
  assert.ok(s.half.height >= 64);
  assert.equal(s.spanning.top + s.spanning.height, s.nextA.top + s.nextA.height);
  assert.ok(layout.totalHeight >= s.spanning.top + s.spanning.height);
});

test('consecutive short sessions remain separated and time markers stay ordered', () => {
  const layout = computeTimelineLayout([
    session('a', '09:00', '09:05'), session('b', '09:05', '09:10'),
    session('c', '09:10', '09:15'), session('d', '09:15', '10:15'),
  ], options);
  const s = layout.sessionLayouts;
  for (const [a, b] of [['a', 'b'], ['b', 'c'], ['c', 'd']]) {
    assert.equal(s[a].top + s[a].height, s[b].top);
    assert.ok(s[a].height >= 64);
  }
  for (let i = 1; i < layout.timeMarkers.length; i++) {
    assert.ok(layout.timeMarkers[i].top > layout.timeMarkers[i - 1].top);
  }
  // 09:30 falls inside the long session, on the same expanded axis.
  assert.equal(layout.timeMarkers[1].top, s.d.top + 30);
});

test('ordinary schedules keep their scale, defaults and genuine overlaps', () => {
  const layout = computeTimelineLayout([
    session('a', '09:00', '10:00'), session('overlap', '09:30', '10:30'),
    { _localId: 'draft', start_time: '2027-05-17T10:30:00+01:00', duration_minutes: 45 },
  ], options);
  assert.equal(layout.sessionLayouts.a.height, 120);
  assert.equal(layout.sessionLayouts.overlap.top, 60);
  assert.equal(layout.sessionLayouts.draft.height, 90);
  assert.equal(computeTimelineLayout([]).totalHeight, 0);
});

test('markers inside an expanded interval interpolate against the same axis', () => {
  const layout = computeTimelineLayout([session('break', '09:25', '09:35')], options);
  const pause = layout.sessionLayouts.break;
  assert.equal(pause.height, 64);
  assert.equal(layout.timeMarkers.find(m => m.minutes === 30).top, pause.top + 32);
});

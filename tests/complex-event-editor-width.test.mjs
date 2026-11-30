import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transform } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const source = readFileSync('client/src/pages/CreateComplexEvent.jsx', 'utf8');
const grid = source.slice(source.indexOf('function AdminScheduleGrid('), source.indexOf('function generateId('));
const compiled = await transform(grid, { loader: 'jsx', format: 'cjs' });
const noop = () => null;
const Grid = new Function('React', 'useState', 'useMemo', 'buildTrackColorStyles', 'TRACK_COLOURS',
  'scheduleFormatDate', 'computeTimelineLayout', 'computeGapSlots', 'AdminSessionCard',
  'ChevronRight', 'ChevronDown', 'Calendar', 'Clock', 'Plus',
  `${compiled.code}; return AdminScheduleGrid;`)(
  React, React.useState, React.useMemo, () => null, ['#fff'], () => '2026-11-30',
  () => ({ totalHeight: 120, sessionLayouts: {}, timeMarkers: [{ top: 0, label: '09:00' }, { top: 60, label: '09:30' }] }),
  () => ({ gaps: [] }), noop, noop, noop, noop, noop, noop);

test('event editor uses available width instead of a narrow centered form', () => {
  const page = source.slice(source.indexOf('export default function CreateComplexEvent('));
  assert.doesNotMatch(page, /max-w-4xl mx-auto/);
  assert.match(page, /min-h-screen w-full min-w-0 p-4 md:p-8/);
});

for (const trackCount of [0, 1, 7]) {
  test(`${trackCount} tracks keep a shared scrollable canvas with readable columns`, () => {
    const tracks = Array.from({ length: trackCount }, (_, i) => ({ id: `t${i}`, name: `Track ${i}` }));
    const sessions = [
      ...tracks.map(t => ({ _localId: t.id, start_time: '2026-11-30T09:00:00Z', track_ids: [t.id] })),
      { _localId: 'general', start_time: '2026-11-30T09:00:00Z', track_ids: [] },
    ];
    const html = renderToStaticMarkup(React.createElement(Grid, { sessions, tracks, timezone: 'UTC' }));
    assert.match(html, /overflow-x-auto/);
    assert.match(html, /tabindex="0"/);
    assert.match(html, /aria-label="Session tracks — scroll horizontally"/);
    assert.ok(html.includes(`min-width:${84 + (trackCount + 1) * 244}px`));
    assert.equal((html.match(/min-width:240px/g) || []).length, trackCount ? (trackCount + 1) * 2 : 1);
    assert.match(html, /sticky left-0 bg-white/);
  });
}

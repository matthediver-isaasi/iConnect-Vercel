import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFeatureGroups, setPermission, setGroup, accessState } from './roleFeatureGroups.js';
import { ROLE_ACCESS_MAP } from './roleAccessMap';
import { isResourceExcluded } from './roleVisibility';

const map = ROLE_ACCESS_MAP;
const ids = map.flatMap((m) => m.pages.flatMap((p) => [p.id, ...(p.features || []).map((f) => f.id)]));
const blocked = (ex) => ids.filter((id) => isResourceExcluded(ex, id, map));
const groups = buildFeatureGroups(map);
const group = (key) => groups.find((g) => g.key === key);

test('each permission is listed once, under package features in order', () => {
  const rows = groups.flatMap((g) => [...g.use, ...g.manage]);
  assert.equal(new Set(rows.map((r) => r.id)).size, rows.length);
  assert.equal(groups[0].name, 'Included in every level');
});

test('turning a feature off and on leaves other features as they were', () => {
  const start = ['events.browse-events.create'];
  const off = setGroup(start, group('job-boards').use, false, map);
  assert.equal(accessState(off, group('job-boards').use.map((r) => r.id), map), 'blocked');
  assert.deepEqual(blocked(off).filter((id) => !id.startsWith('jobs')), start);
  assert.deepEqual(blocked(setGroup(off, group('job-boards').use, true, map)).filter((id) => !id.startsWith('jobs')), start);
});

test('allowing one permission under a blocked heading keeps the rest blocked', () => {
  const next = setPermission(['jobs'], 'jobs.job-board', true, map);
  assert.deepEqual(blocked(['jobs']).filter((id) => !blocked(next).includes(id)), ['jobs.job-board']);
});

test('a feature switch leaves a shared page open', () => {
  const off = setGroup([], group('foundation').use, false, map);
  assert.ok(!off.includes('user.about-me'));
  assert.equal(isResourceExcluded(off, 'user.about-me.awards', map), false);
});

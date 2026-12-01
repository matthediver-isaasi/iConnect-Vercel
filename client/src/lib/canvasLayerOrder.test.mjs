// Layers panel ordering == real stacking order.
//
// Covers sortSiblingsByPaintOrder / restackSiblings / restackSubset
// (canvasA11y.js) and buildLayerList / reorderLayersByDrag (canvasLayerOrder.js).
//
// Run: node --test client/src/lib/canvasLayerOrder.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  sortSiblingsByPaintOrder,
  resolveStackingZIndex,
  restackSiblings,
  restackSubset,
  autoOrderChildren,
} from './canvasA11y.js';
import { buildLayerList, reorderLayersByDrag } from './canvasLayerOrder.js';

const blk = (id, { z, y = 0, x = 0, groupId } = {}) => ({
  id,
  type: 'text',
  ...(groupId ? { groupId } : {}),
  style: z === undefined ? {} : { zIndex: z },
  breakpoints: { desktop: { x, y, w: 100, h: 50 } },
});

const ids = (arr) => arr.map((b) => b.id);
// Top → bottom ids of the actual paint order.
const paintTopDown = (arr) => ids(sortSiblingsByPaintOrder(arr)).reverse();
// Top → bottom ids as listed in the Layers panel (groups expanded inline).
const layerTopDown = (arr, groups = []) => {
  const { topLevel, membersByGroup } = buildLayerList(arr, groups);
  return topLevel.flatMap((it) => (it.kind === 'block' ? [it.id] : membersByGroup[it.gid].map((b) => b.id)));
};

test('paint order: z-index first, array order breaks ties, missing z = 1', () => {
  const arr = [blk('a', { z: 5 }), blk('b'), blk('c', { z: 1 }), blk('d', { z: 0 })];
  assert.deepEqual(ids(sortSiblingsByPaintOrder(arr)), ['d', 'b', 'c', 'a']);
  assert.equal(resolveStackingZIndex(blk('x')), 1);
  assert.equal(resolveStackingZIndex({ style: { zIndex: NaN } }), 1);
});

test('Layers list matches paint order on a mixed-z page', () => {
  // AI-style overlay (logo z5) stored BEFORE the hero in the array.
  const arr = [blk('logo', { z: 5 }), blk('hero'), blk('text', { z: 2 })];
  assert.deepEqual(layerTopDown(arr), ['logo', 'text', 'hero']);
  assert.deepEqual(layerTopDown(arr), paintTopDown(arr));
});

test('equal-z page: dragging reorders the array and leaves z untouched', () => {
  const arr = [blk('a'), blk('b'), blk('c')]; // list: c, b, a
  const next = reorderLayersByDrag(arr, [], 'a', 'c'); // a to top
  assert.deepEqual(ids(next), ['b', 'c', 'a']);
  assert.deepEqual(paintTopDown(next), ['a', 'c', 'b']);
  next.forEach((b) => assert.equal(b.style.zIndex, undefined));
});

test('regression: block moved to top gets the highest effective z-index', () => {
  const arr = [blk('hero', { z: 1 }), blk('logo', { z: 5 }), blk('card', { z: 3 })];
  assert.deepEqual(layerTopDown(arr), ['logo', 'card', 'hero']);
  const next = reorderLayersByDrag(arr, [], 'hero', 'logo');
  assert.deepEqual(paintTopDown(next), ['hero', 'logo', 'card']);
  const hero = next.find((b) => b.id === 'hero');
  const others = next.filter((b) => b.id !== 'hero').map(resolveStackingZIndex);
  assert.ok(resolveStackingZIndex(hero) > Math.max(...others));
  // Only the dragged block changed.
  assert.equal(next.find((b) => b.id === 'logo'), arr[1]);
  assert.equal(next.find((b) => b.id === 'card'), arr[2]);
  assert.deepEqual(layerTopDown(next), ['hero', 'logo', 'card']);
});

test('dragging lower puts the block behind overlapping items', () => {
  const arr = [blk('hero', { z: 1 }), blk('logo', { z: 5 })];
  const next = reorderLayersByDrag(arr, [], 'logo', 'hero');
  assert.deepEqual(paintTopDown(next), ['hero', 'logo']);
  assert.ok(resolveStackingZIndex(next.find((b) => b.id === 'logo')) <= 1);
});

test('drag into the middle of a mixed/pinned stack', () => {
  const arr = [blk('a', { z: 1 }), blk('b', { z: 2 }), blk('c', { z: 3 }), blk('d', { z: 10 })];
  // list: d, c, b, a → drag a onto c (between d and c)
  const next = reorderLayersByDrag(arr, [], 'a', 'c');
  assert.deepEqual(paintTopDown(next), ['d', 'a', 'c', 'b']);
  assert.deepEqual(layerTopDown(next), ['d', 'a', 'c', 'b']);
});

test('works on an Auto-order result (pinned ranks) without visual drift', () => {
  // Overlapping equal-z blocks whose reading order is reversed; Auto-order
  // pins z-index to keep the stacking unchanged.
  const raw = [blk('lower', { y: 100 }), blk('upper', { y: 0 })];
  const auto = autoOrderChildren(raw);
  assert.deepEqual(paintTopDown(auto), paintTopDown(raw));
  assert.deepEqual(layerTopDown(auto), paintTopDown(raw));
  // Drag the bottom layer to the top.
  const [top, bottom] = layerTopDown(auto);
  const next = reorderLayersByDrag(auto, [], bottom, top);
  assert.deepEqual(paintTopDown(next), [bottom, top]);
  // Auto-order afterwards still never changes what is on top.
  assert.deepEqual(paintTopDown(autoOrderChildren(next)), [bottom, top]);
});

test('restackSiblings always yields the requested paint order', () => {
  const zs = [undefined, 7, 0, 3, 3, 12, 1];
  const arr = zs.map((z, i) => blk(`b${i}`, { z }));
  const orders = [
    [3, 0, 6, 1, 5, 2, 4],
    [6, 5, 4, 3, 2, 1, 0],
    [0, 1, 2, 3, 4, 5, 6],
  ];
  for (const order of orders) {
    const newOrder = order.map((i) => arr[i]);
    for (const moved of [[], [newOrder[0].id], [newOrder[6].id], [newOrder[3].id]]) {
      const out = restackSiblings(newOrder, { movedIds: moved });
      assert.deepEqual(ids(sortSiblingsByPaintOrder(out)), ids(newOrder));
    }
  }
});

test('top-level group drag keeps members together and on top', () => {
  const groups = [{ id: 'g' }];
  const arr = [
    blk('m1', { z: 1, groupId: 'g' }),
    blk('m2', { z: 2, groupId: 'g' }),
    blk('x', { z: 9 }),
  ];
  assert.deepEqual(layerTopDown(arr, groups), ['x', 'm2', 'm1']);
  const next = reorderLayersByDrag(arr, groups, 'grp:g', 'x');
  assert.deepEqual(paintTopDown(next), ['m2', 'm1', 'x']);
  assert.equal(next.find((b) => b.id === 'x'), arr[2]);
});

test('drag inside a group only re-stacks that group, within its range', () => {
  const groups = [{ id: 'g' }];
  const arr = [
    blk('m1', { z: 1, groupId: 'g' }),
    blk('x', { z: 2 }),
    blk('m2', { z: 3, groupId: 'g' }),
    blk('y', { z: 4 }),
    blk('m3', { z: 5, groupId: 'g' }),
  ];
  // group members top→bottom: m3, m2, m1. Drag m1 to the top of the group.
  const next = reorderLayersByDrag(arr, groups, 'm1', 'm3');
  assert.deepEqual(paintTopDown(next), ['m1', 'y', 'm3', 'x', 'm2']);
  // Non-members are byte identical and in the same array slots.
  assert.equal(next[1], arr[1]);
  assert.equal(next[3], arr[3]);
  const { membersByGroup } = buildLayerList(next, groups);
  assert.deepEqual(ids(membersByGroup.g), ['m1', 'm3', 'm2']);
  // Can't drag a member out of its group.
  assert.equal(reorderLayersByDrag(arr, groups, 'm1', 'x'), null);
});

test('restackSubset leaves everything else alone', () => {
  const arr = [blk('a', { z: 1 }), blk('b', { z: 1 }), blk('c', { z: 1 })];
  const next = restackSubset(arr, [arr[2], arr[0]]); // c below a
  assert.equal(next[1], arr[1]);
  assert.deepEqual(ids(next), ['c', 'b', 'a']);
});

test('flow roots keep plain array reordering with z untouched', () => {
  const arr = [blk('s1', { z: 5 }), blk('s2'), blk('s3')];
  assert.deepEqual(layerTopDown(arr), ['s1', 's3', 's2']);
  const { topLevel } = buildLayerList(arr, [], { stackByZIndex: false });
  assert.deepEqual(topLevel.map((t) => t.id), ['s3', 's2', 's1']);
  const next = reorderLayersByDrag(arr, [], 's1', 's3', { stackByZIndex: false });
  assert.deepEqual(ids(next), ['s2', 's3', 's1']);
  assert.equal(next[2], arr[0]);
});

test('no-op drags return null', () => {
  const arr = [blk('a'), blk('b')];
  assert.equal(reorderLayersByDrag(arr, [], 'a', 'a'), null);
  assert.equal(reorderLayersByDrag(arr, [], 'a', 'zzz'), null);
});

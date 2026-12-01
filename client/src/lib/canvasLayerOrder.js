// Layers panel ordering (CanvasLayers).
//
// For free-positioned (v1 / absolute) designs the Layers list IS the stacking
// order: the top of the list is the element painted on top. Every render
// surface paints siblings by (z-index, then array order), so the list is built
// from that paint order and a drag rewrites z-index (plus array order) so the
// new list order becomes the real paint order. See restackSiblings /
// restackSubset in canvasA11y.js.
//
// Flow (v2 auto-layout) roots are different: array order decides POSITION, not
// stacking, so there the list stays the reversed array and a drag only
// reorders the array (z-index untouched).

import {
  sortSiblingsByPaintOrder,
  restackSiblings,
  restackSubset,
} from './canvasA11y.js';

function arrayMove(arr, from, to) {
  const next = arr.slice();
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

export const topLevelSortableId = (item) => (item.kind === 'block' ? item.id : `grp:${item.gid}`);

// Build the Layers display model, top → bottom.
//   topLevel:       [{ kind: 'block', id } | { kind: 'group', gid }]
//   membersByGroup: { [gid]: Block[] } — each group's members, top → bottom
// A group is emitted at the position of its top-most member.
export function buildLayerList(blocks, groups = [], { stackByZIndex = true } = {}) {
  const list = Array.isArray(blocks) ? blocks : [];
  const ordered = stackByZIndex
    ? sortSiblingsByPaintOrder(list).reverse()
    : [...list].reverse();
  const groupIds = new Set((groups || []).map((g) => g.id));

  const membersByGroup = {};
  for (const g of groups || []) membersByGroup[g.id] = [];
  for (const b of ordered) {
    if (b.groupId && membersByGroup[b.groupId]) membersByGroup[b.groupId].push(b);
  }

  const topLevel = [];
  const emittedGroups = new Set();
  for (const b of ordered) {
    if (b.groupId && groupIds.has(b.groupId)) {
      if (!emittedGroups.has(b.groupId)) {
        emittedGroups.add(b.groupId);
        topLevel.push({ kind: 'group', gid: b.groupId });
      }
    } else {
      topLevel.push({ kind: 'block', id: b.id });
    }
  }
  return { ordered, topLevel, membersByGroup };
}

// Apply a Layers drag (`activeId` dropped onto `overId`, both sortable ids).
// Returns the new sibling array, or null when the drag is a no-op / invalid.
export function reorderLayersByDrag(blocks, groups, activeId, overId, { stackByZIndex = true } = {}) {
  if (!Array.isArray(blocks) || activeId == null || overId == null) return null;
  activeId = String(activeId);
  overId = String(overId);
  if (activeId === overId) return null;

  const { topLevel, membersByGroup } = buildLayerList(blocks, groups, { stackByZIndex });
  const blocksById = Object.fromEntries(blocks.map((b) => [b.id, b]));

  // Flatten a display order (top → bottom) into bottom → top blocks.
  const flattenBottomUp = (topOrder, memberOrder) => {
    const displayIds = [];
    for (const item of topOrder) {
      if (item.kind === 'block') displayIds.push(item.id);
      else displayIds.push(...(memberOrder[item.gid] || []).map((b) => b.id));
    }
    return displayIds.reverse().map((id) => blocksById[id]);
  };

  // --- Member drag: reorder within the SAME group only ---
  const activeBlock = blocksById[activeId];
  if (activeBlock && activeBlock.groupId && membersByGroup[activeBlock.groupId]) {
    const gid = activeBlock.groupId;
    const members = membersByGroup[gid];
    const memberIds = members.map((b) => b.id);
    if (!memberIds.includes(overId)) return null; // can't drag out of a group
    const newMembers = arrayMove(members, memberIds.indexOf(activeId), memberIds.indexOf(overId));
    if (!stackByZIndex) {
      return flattenBottomUp(topLevel, { ...membersByGroup, [gid]: newMembers });
    }
    // Only the group's members change, within the group's own paint slots.
    return restackSubset(blocks, [...newMembers].reverse());
  }

  // --- Top-level drag (ungrouped block or whole group) ---
  const overContainerId = (() => {
    if (overId.startsWith('grp:')) return overId;
    const ob = blocksById[overId];
    if (ob && ob.groupId && membersByGroup[ob.groupId]) return `grp:${ob.groupId}`;
    return overId;
  })();
  const ids = topLevel.map(topLevelSortableId);
  const oldIdx = ids.indexOf(activeId);
  const newIdx = ids.indexOf(overContainerId);
  if (oldIdx === -1 || newIdx === -1 || oldIdx === newIdx) return null;
  const newTop = arrayMove(topLevel, oldIdx, newIdx);
  const newOrder = flattenBottomUp(newTop, membersByGroup);
  if (!stackByZIndex) return newOrder;

  const movedItem = topLevel[oldIdx];
  const movedIds = movedItem.kind === 'block'
    ? [movedItem.id]
    : (membersByGroup[movedItem.gid] || []).map((b) => b.id);
  return restackSiblings(newOrder, { movedIds });
}

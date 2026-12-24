/**
 * The role screen's view of permissions: by package feature, split into Use and
 * Manage. Stored settings stay a list of blocked permission ids; nothing here
 * moves a permission or changes what one means.
 */
import { FEATURES, PERMISSIONS, USE_PERMISSIONS } from '@shared/featureCatalogue.js';
import {
  getAllResourceIds, getModuleForResource, getPageForResource, migrateLegacyFeatureId,
} from './roleAccessMap';
import { isResourceExcluded } from './roleVisibility';

/** Pages shared by many features; a group switch leaves them on. */
export const HUB_PAGES = new Set(['user.about-me']);
const use = new Set(USE_PERMISSIONS);
const featureOf = new Map(Object.entries(PERMISSIONS)
  .flatMap(([feature, ids]) => ids.map((id) => [id, feature])));
const groupOf = (id) => `${featureOf.get(id) || 'foundation'}:${use.has(id) ? 'use' : 'manage'}`;

const children = (node) => node.pages || node.features || [];
const descendants = (node) => children(node).flatMap((child) => [child, ...descendants(child)]);

function findNode(accessMap, id) {
  return accessMap.flatMap((module) => [module, ...descendants(module)]).find((node) => node.id === id);
}

/** Every page or heading above `id`, under any of the names it is listed by. */
export function parentsOf(id, accessMap) {
  const wanted = migrateLegacyFeatureId(id);
  const found = new Set([getPageForResource(wanted), getModuleForResource(wanted)]);
  for (const module of accessMap) {
    for (const page of module.pages) {
      if (migrateLegacyFeatureId(page.id) === wanted) found.add(module.id);
      for (const item of page.features || []) {
        if (migrateLegacyFeatureId(item.id) === wanted) found.add(page.id).add(module.id);
      }
    }
  }
  return [...found].filter((parent) => parent && parent !== wanted).map(migrateLegacyFeatureId);
}

/** Feature groups, in package order, for the permissions present in `accessMap`. */
export function buildFeatureGroups(accessMap) {
  const rows = new Map();
  const listed = new Set();
  const add = (node, parent) => {
    // Some permissions appear twice, under an old and a new name. They are one
    // setting, so they get one switch.
    const canonical = migrateLegacyFeatureId(node.id);
    if (canonical !== node.id && findNode(accessMap, canonical)) return;
    if (listed.has(canonical)) return;
    listed.add(canonical);
    const key = groupOf(node.id);
    const list = rows.get(key) || rows.set(key, []).get(key);
    const also = descendants(node).filter((child) => groupOf(child.id).split(':')[0] !== key.split(':')[0]);
    list.push({
      id: node.id,
      label: node.label,
      parentId: parent?.id || null,
      parentLabel: parent?.label || null,
      alsoControls: also.map((child) => child.label),
    });
  };
  for (const module of accessMap) {
    for (const page of module.pages) {
      add(page, null);
      for (const item of page.features || []) add(item, page);
    }
  }
  return [...FEATURES]
    .sort((a, b) => a.number - b.number)
    .map((feature) => ({
      key: feature.key,
      name: feature.name,
      use: rows.get(`${feature.key}:use`) || [],
      manage: rows.get(`${feature.key}:manage`) || [],
    }))
    .filter((group) => group.use.length || group.manage.length);
}

/** 'full', 'partial' or 'blocked'. */
export function accessState(excluded, ids, accessMap) {
  const blocked = ids.filter((id) => isResourceExcluded(excluded, id, accessMap)).length;
  if (!blocked) return 'full';
  return blocked === ids.length ? 'blocked' : 'partial';
}

function block(excluded, ids, accessMap) {
  const next = new Set(excluded.map(migrateLegacyFeatureId));
  for (const id of ids) {
    next.add(migrateLegacyFeatureId(id));
    const node = findNode(accessMap, id);
    if (node) for (const child of descendants(node)) next.delete(child.id);
  }
  return [...next];
}

/**
 * Allow exactly `ids`. A blocked page or heading above them has to open, so
 * everything else that was blocked under it is blocked individually instead.
 */
function allow(excluded, requested, accessMap) {
  const ids = requested.map(migrateLegacyFeatureId);
  const universe = [...new Set([
    ...accessMap.flatMap((module) => [module, ...descendants(module)]).map((node) => node.id),
    ...getAllResourceIds(),
  ].map(migrateLegacyFeatureId))];
  const before = universe.filter((id) => isResourceExcluded(excluded, id, accessMap));
  const open = new Set(ids);
  for (const id of ids) for (const parent of parentsOf(id, accessMap)) open.add(parent);
  const next = excluded.map(migrateLegacyFeatureId).filter((id) => !open.has(id));
  const depth = (id) => (getPageForResource(id, accessMap) ? 2 : getModuleForResource(id, accessMap) === id ? 0 : 1);
  for (const id of before.sort((a, b) => depth(a) - depth(b))) {
    if (!open.has(id) && !isResourceExcluded(next, id, accessMap)) next.push(id);
  }
  return next;
}

/** One permission's switch. Turning a page on turns on what is inside it. */
export function setPermission(excluded = [], id, allowed, accessMap) {
  if (!allowed) return block(excluded, [id], accessMap);
  const node = findNode(accessMap, id);
  // Something listed here that really belongs to another page stays as it is,
  // rather than opening that page too.
  const own = new Set([id, ...parentsOf(id, accessMap)]);
  const inside = (node ? descendants(node) : []).map((child) => child.id).filter((child) =>
    [getPageForResource(child), getModuleForResource(child)].every((parent) => !parent || own.has(parent)));
  return allow(excluded, [id, ...inside], accessMap);
}

/** A feature's Use or Manage switch. */
export function setGroup(excluded = [], rows, allowed, accessMap) {
  const ids = rows.map((row) => row.id);
  if (allowed) return allow(excluded, ids, accessMap);
  return block(excluded, ids.filter((id) => !HUB_PAGES.has(id)), accessMap);
}

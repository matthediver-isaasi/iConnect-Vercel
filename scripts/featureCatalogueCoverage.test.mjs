// Fails when a screen, permission, scheduled job, webhook or mobile area has no
// feature in shared/featureCatalogue.js. Fix by adding it there, then run
// node scripts/build-feature-catalogue-doc.mjs
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

import * as catalogue from '../shared/featureCatalogue.js';
import { getAllResourceIds, ROLE_ACCESS_MAP } from '../client/src/lib/roleAccessMap.ts';
import { MOBILE_DESTINATIONS } from '../api/_lib/mobileNavigation.js';
import { renderCatalogueDoc, DOC_PATH } from './build-feature-catalogue-doc.mjs';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const featureKeys = new Set(catalogue.FEATURES.map((f) => f.key));

/** Returns the assigned ids, failing on unknown feature keys and duplicates. */
function assigned(label, ...groupSets) {
  const seen = new Map();
  for (const groups of groupSets) {
    for (const [owner, ids] of Object.entries(groups)) {
      for (const id of ids) {
        const key = id.toLowerCase();
        assert.ok(!seen.has(key), `${label} "${id}" is assigned twice (${seen.get(key)} and ${owner})`);
        seen.set(key, owner);
      }
    }
  }
  return seen;
}

function assertSameSet(label, actual, listed) {
  const found = new Set(actual.map((id) => id.toLowerCase()));
  const unassigned = [...new Set(actual.filter((id) => !listed.has(id.toLowerCase())))];
  const stale = [...listed.keys()].filter((id) => !found.has(id));
  assert.deepEqual(unassigned, [], `${label} with no feature`);
  assert.deepEqual(stale, [], `${label} listed in the catalogue but no longer in the app`);
}

test('features are well formed and requirements never sit above their feature', () => {
  const rank = new Map(catalogue.PACKAGE_LEVELS.map((level, index) => [level.key, index]));
  assert.equal(featureKeys.size, catalogue.FEATURES.length);
  catalogue.FEATURES.forEach((f, index) => {
    assert.equal(f.number, index, f.key);
    assert.ok(rank.has(f.level), f.key);
    for (const needed of f.requires) {
      const other = catalogue.FEATURES.find((item) => item.key === needed);
      assert.ok(other, `${f.key} requires unknown ${needed}`);
      assert.ok(rank.get(other.level) <= rank.get(f.level), `${f.key} requires ${needed} from a higher level`);
    }
  });
  for (const groups of [catalogue.PERMISSIONS, catalogue.SCREENS, catalogue.JOBS]) {
    for (const key of Object.keys(groups)) assert.ok(featureKeys.has(key), `unknown feature ${key}`);
  }
  for (const key of [
    ...Object.values(catalogue.DYNAMIC_SCREENS),
    ...Object.values(catalogue.MOBILE_DESTINATION_FEATURES),
    ...Object.values(catalogue.STAFF_APP_SCREENS),
  ]) assert.ok(featureKeys.has(key), `unknown feature ${key}`);
});

test('every permission belongs to exactly one feature', () => {
  const listed = assigned('Permission', catalogue.PERMISSIONS, {
    mixed: catalogue.MIXED_PERMISSION_MODULES,
  });
  assertSameSet('Permissions', [...getAllResourceIds(), ...catalogue.DATABASE_ONLY_PERMISSIONS], listed);
  for (const module of ROLE_ACCESS_MAP) {
    const owners = new Set(module.pages.flatMap((page) => [page.id, ...(page.features || []).map((f) => f.id)])
      .map((id) => listed.get(id.toLowerCase())));
    const owner = listed.get(module.id.toLowerCase());
    if (owner === 'mixed') assert.ok(owners.size > 1, `${module.id} is no longer mixed`);
    else assert.deepEqual([...owners], [owner], `${module.id} spans several features`);
  }
});

test('every web screen belongs to exactly one feature or is excluded', () => {
  const source = read('client/src/pages/index.jsx') + read('client/src/App.jsx');
  const literal = [...source.matchAll(/<Route\b[^>]*?\spath="([^"]+)"/g)].map((match) => match[1]);
  const dynamic = [...source.matchAll(/<Route\b[^>]*?\spath=\{(`[^`]*`|[^}]+)\}/g)].map((match) => match[1]);
  assert.ok(literal.length > 250, 'route extraction looks broken');

  const listed = assigned('Screen', catalogue.SCREENS, catalogue.EXCLUDED_SCREENS);
  // "?query" entries are variants of a route that is listed on its own.
  for (const id of [...listed.keys()]) {
    if (!id.includes('?')) continue;
    assert.ok(listed.has(id.split('?')[0]), `${id} has no base route`);
    listed.delete(id);
  }
  assertSameSet('Screens', literal, listed);
  assert.deepEqual([...new Set(dynamic)].sort(), Object.keys(catalogue.DYNAMIC_SCREENS).sort(),
    'dynamic routes in index.jsx changed: update DYNAMIC_SCREENS');
});

test('every scheduled job and webhook belongs to exactly one feature or is excluded', () => {
  const scripts = (dir) => readdirSync(new URL(dir, root))
    .filter((name) => name.endsWith('.js') && !name.includes('.test.') && !name.startsWith('_'))
    .map((name) => name.slice(0, -3));
  const scheduled = (JSON.parse(read('vercel.json')).crons || []).map(({ path }) => (path.startsWith('/api/cron/')
    ? path.slice('/api/cron/'.length)
    : path.slice('/api/'.length).replace('/', ':')));
  const actual = [...scripts('api/cron/'), ...scheduled, ...scripts('api/webhooks/').map((n) => `webhook:${n}`)];
  assertSameSet('Jobs', actual, assigned('Job', catalogue.JOBS, catalogue.EXCLUDED_JOBS));
});

test('every mobile destination and staff app screen has a feature', () => {
  assert.deepEqual(MOBILE_DESTINATIONS.map((d) => d.key).sort(),
    Object.keys(catalogue.MOBILE_DESTINATION_FEATURES).sort());
  const screens = readdirSync(new URL('mobile/src/screens/', root))
    .filter((name) => name.endsWith('.tsx')).map((name) => name.slice(0, -4));
  assert.deepEqual(screens.sort(), Object.keys(catalogue.STAFF_APP_SCREENS).sort());
});

test('the owner review document matches the catalogue', () => {
  assert.equal(read(DOC_PATH), renderCatalogueDoc(), 'run node scripts/build-feature-catalogue-doc.mjs');
});

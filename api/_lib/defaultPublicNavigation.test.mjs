import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { buildDefaultPortalMenu } from '../../shared/defaultPortalMenu.js';
import { resolveRouteOutcome } from './unknownPagePolicy.js';
import { buildDefaultPublicNavigation } from './defaultPublicNavigation.js';
import {
  OLD_TEMPLATE_PUBLIC_LINKS,
  planTenantNavigationCleanup,
} from './gfiPublicNavigationCleanup.js';

let template;
let inserted = [];
let portal = [];
let ids = 0;

function from(table) {
  const query = {
    select: () => query,
    eq: () => query,
    in: () => query,
    maybeSingle: async () => ({ data: null }),
    single: async () => (table === 'platform_preferences'
      ? { data: template ? { value: template } : null }
      : { data: { id: table === 'portal_menu' ? ids : 'new-id' } }),
    insert: (rows) => {
      if (table === 'navigation_item') inserted.push(...[rows].flat());
      if (table === 'portal_menu') portal.push(...[rows].flat().map((row) => ({ ...row, id: row.parent_id ? null : (ids += 1) })));
      return query;
    },
    update: () => query,
    then: (resolve) => resolve({ data: [], error: null }),
  };
  return query;
}

mock.module(new URL('./database.js', import.meta.url).href, { namedExports: { supabase: { from } } });
const { seedNavigationTemplates } = await import('./provisionTenantService.js');

const oldTemplate = {
  navigation_items: OLD_TEMPLATE_PUBLIC_LINKS.map(([title, url, link_type], index) => ({
    title, url, link_type, location: 'main_nav', template_key: `publicnav_${index}`,
  })),
};

for (const [name, value] of [['an old GFI-filled template', oldTemplate], ['no stored template', null]]) {
  test(`provisioning with ${name} yields only the neutral links and header controls`, async () => {
    template = value;
    inserted = [];
    await seedNavigationTemplates('tenant-1');
    assert.deepEqual(inserted.map((row) => [row.location, row.title, row.url]), [
      ['main_nav', 'Events', 'PublicEvents'],
      ['main_nav', 'News', 'PublicNews'],
      ['main_nav', 'Resources', 'PublicResources'],
      ['main_nav', 'Jobs', 'JobBoard'],
      ['top_nav', 'Account', ''],
      ['top_nav', 'Search', ''],
      ['top_nav', 'Social Icons', ''],
    ]);
    assert.ok(inserted.every((row) => row.tenant_id === 'tenant-1'));
  });
}

test('the signed-in menu is the platform one, whatever template is stored', async () => {
  template = { portal_menus: [{ title: 'Old copy', url: 'Old', section: 'user', template_key: 'm' }] };
  portal = [];
  await seedNavigationTemplates('tenant-1');
  const expected = buildDefaultPortalMenu('tenant-1');
  assert.equal(portal.length, expected.reduce((sum, row) => sum + 1 + row.children.length, 0));
  assert.ok(portal.every((row) => row.tenant_id === 'tenant-1' && !('children' in row) && row.title !== 'Old copy'));
  const parents = new Set(portal.filter((row) => !row.parent_id).map((row) => row.id));
  assert.ok(portal.every((row) => !row.parent_id || parents.has(row.parent_id)));
});

test('every neutral link works for a tenant with no content', async () => {
  const empty = { from: () => {
    const query = { select: () => query, eq: () => query, in: () => query, is: () => query,
      then: (resolve) => resolve({ data: [], error: null }) };
    return query;
  } };
  const outcome = (path) => resolveRouteOutcome(empty, { id: 'tenant-1' }, path);
  for (const { url } of buildDefaultPublicNavigation('tenant-1')) {
    assert.equal(await outcome(`/${url}`), 'existing', url);
  }
  assert.equal(await outcome('/blogs'), 'missing');
});

const item = (id, title, url, extra = {}) => ({
  id, title, url, link_type: 'internal', location: 'main_nav', parent_id: null, is_active: true, ...extra,
});
const missing = new Set(['/about-us', '/governance', '/quality', '/contact-us', '/own-page']);
const plan = async (items) => (await planTenantNavigationCleanup(items, async (path) => missing.has(path)))
  .map((change) => [change.id, change.action]);

test('cleanup hides a dead branch, children before the parent', async () => {
  assert.deepEqual(await plan([
    item('about', 'About us', 'about-us'),
    item('about-child', 'About us', 'about-us', { parent_id: 'about' }),
    item('people', 'People', 'people', { parent_id: 'about' }),
  ]), [['about-child', 'hide'], ['people', 'hide'], ['about', 'hide']]);
});

test('cleanup leaves edited, working, inactive, microsite and tenant-made items alone', async () => {
  assert.deepEqual(await plan([
    item('renamed', 'About our society', 'about-us'),
    item('retargeted', 'About us', 'own-page'),
    item('retyped', 'Contact', 'contact-us', { link_type: 'external' }),
    item('working', 'Research', 'research'),
    item('builtin', 'News', 'PublicNews'),
    item('inactive', 'Quality', 'quality', { is_active: false }),
    item('microsite', 'Quality', 'quality', { microsite_id: 'm1' }),
  ]), []);
});

test('a dead parent with a working link below it becomes a heading with no link', async () => {
  const changes = await planTenantNavigationCleanup([
    item('about', 'About us', 'about-us'),
    item('people', 'People', 'people', { parent_id: 'about' }),
    item('mid', 'Governance', 'governance', { parent_id: 'about' }),
    item('own', 'Our board', 'board', { parent_id: 'mid' }),
  ], async (path) => missing.has(path));
  assert.deepEqual(changes.map((c) => [c.id, c.action]), [['people', 'hide'], ['mid', 'unlink'], ['about', 'unlink']]);
  assert.deepEqual(changes[2].before, { url: 'about-us', link_type: 'internal' });
  assert.deepEqual(changes[2].after, { url: '', link_type: 'internal' });
});

test('People is the member list, not a website page', async () => {
  assert.deepEqual(await plan([item('people', 'People', 'people')]), [['people', 'hide']]);
});

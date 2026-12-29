import test, { mock } from 'node:test';
import assert from 'node:assert/strict';

const template = {
  portal_menus: [
    { title: 'University Directory', url: 'OrganisationDirectory' },
    { title: 'University Directory', url: 'OrganisationDirectorySettings' },
    { title: 'University Directory', url: 'MemberDirectory' },
    { title: 'Universities', url: 'OrganisationDirectory' },
    { title: 'Member Directory', url: 'MemberDirectory' },
  ],
};
const insertedMenus = [];

function from(table) {
  const query = {
    select: () => query,
    eq: () => query,
    in: () => query,
    maybeSingle: async () => ({ data: null }),
    order: () => query,
    single: async () => (table === 'platform_preferences'
      ? { data: { value: template } }
      : { data: { id: 'new-id' } }),
    insert: (row) => {
      if (table === 'portal_menu') insertedMenus.push(row);
      return query;
    },
    then: (resolve) => resolve({ data: [], error: null }),
  };
  return query;
}

mock.module(new URL('./database.js', import.meta.url).href, { namedExports: { supabase: { from } } });
const { seedNavigationTemplates } = await import('./provisionTenantService.js');

test('provisioning neutralises only the GFI wording on the two directory links', async () => {
  await seedNavigationTemplates('tenant-1');
  assert.deepEqual(insertedMenus.map(({ title, url }) => [url, title]), [
    ['OrganisationDirectory', 'Organisation Directory'],
    ['OrganisationDirectorySettings', 'Organisation Directory'],
    ['MemberDirectory', 'University Directory'],
    ['OrganisationDirectory', 'Universities'],
    ['MemberDirectory', 'Member Directory'],
  ]);
});

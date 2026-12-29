// Run with: node --experimental-test-module-mocks --test api/_lib/blankJobPostingTerms.test.mjs
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { resolveJobPostingSettings } from '../../client/src/lib/jobPostingSettings.js';

let existingTerms;
let insertError;
let settingsInserts;

function from(table) {
  let inserting = false;
  const query = {
    select: () => query,
    eq: () => query,
    in: () => query,
    limit: () => query,
    update: () => query,
    delete: () => query,
    insert: (rows) => {
      inserting = true;
      if (table === 'system_settings') settingsInserts.push(rows);
      return query;
    },
    maybeSingle: async () => ({ data: null }),
    single: async () => ({ data: table === 'platform_preferences' ? null : { id: `${table}-id` }, error: null }),
    then: (resolve) => resolve(table === 'system_settings'
      ? { data: inserting ? null : existingTerms, error: inserting ? insertError : null }
      : { data: [], error: null }),
  };
  return query;
}

mock.module(new URL('./database.js', import.meta.url).href, { namedExports: { supabase: { from } } });
const { provisionTenant } = await import('./provisionTenantService.js');

async function provision({ existing = [], error = null } = {}) {
  existingTerms = existing;
  insertError = error;
  settingsInserts = [];
  return provisionTenant({
    tenantName: 'Fixture',
    slug: 'fixture',
    adminEmail: 'owner@example.test',
    adminFirstName: 'Test',
    adminLastName: 'Owner',
    skipEmailDomainProvisioning: true,
  });
}

test('provisioning seeds blank job posting terms for the new tenant', async () => {
  assert.equal((await provision()).success, true);
  assert.equal(settingsInserts.length, 1);
  assert.equal(settingsInserts[0].tenant_id, 'tenant-id');
  assert.deepEqual(resolveJobPostingSettings(settingsInserts).terms, { title: '', content: '' });
});

test('provisioning does not overwrite existing terms', async () => {
  assert.equal((await provision({ existing: [{ id: 'saved' }] })).success, true);
  assert.deepEqual(settingsInserts, []);
});

test('a failure to seed terms does not abort signup', async () => {
  assert.equal((await provision({ error: new Error('insert refused') })).success, true);
});

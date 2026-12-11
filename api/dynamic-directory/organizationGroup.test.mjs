import test from 'node:test';
import assert from 'node:assert/strict';
import members from './members.js';
import config from './config.js';

function fixture(visibility, override, authenticated = false) {
  const queries = [];
  const tables = {
    dynamic_directory: [{ id: 'dir', slug: 'members', tenant_id: 'tenant', entity_type: 'member',
      is_active: true, allowed_role_ids: [], core_field_visibility: override }],
    member: [
      { id: 'm1', tenant_id: 'tenant', organization_id: 'org', organization_group_id: 'stale', first_name: 'A' },
      { id: 'm2', tenant_id: 'tenant', organization_id: null, organization_group_id: 'direct', first_name: 'B' },
      { id: 'm3', tenant_id: 'tenant', organization_id: 'empty-org', organization_group_id: 'stale', first_name: 'C' },
      { id: 'm4', tenant_id: 'tenant', organization_id: null, organization_group_id: 'foreign', first_name: 'D' },
    ],
    organization: [
      { id: 'org', tenant_id: 'tenant', name: 'Organisation', organization_group_id: 'parent' },
      { id: 'empty-org', tenant_id: 'tenant', name: 'No group' },
    ],
    organization_group: [
      { id: 'parent', tenant_id: 'tenant', name: 'Parent Group' },
      { id: 'direct', tenant_id: 'tenant', name: 'Direct Group' },
      { id: 'stale', tenant_id: 'tenant', name: 'Stale Group' },
      { id: 'foreign', tenant_id: 'other-tenant', name: 'Foreign Group' },
    ],
    system_settings: [{ tenant_id: 'tenant', setting_key: 'member_directory_display',
      setting_value: JSON.stringify({ show_organization_group: visibility }) }],
  };
  const db = { from(table) {
    const filters = [];
    let selection = '*', offset = 0, limit = Infinity;
    const query = {
      select(value) { selection = value; return this; },
      eq(key, value) { filters.push(row => row[key] === value); return this; },
      in(key, values) { filters.push(row => values.includes(row[key])); return this; },
      limit(value) { limit = value; return this; },
      range(start, end) { offset = start; limit = end - start + 1; return this; },
      not() { return this; }, or() { return this; }, order() { return this; },
      then(resolve, reject) {
        queries.push({ table, selection });
        const rows = (tables[table] || []).filter(row => filters.every(fn => fn(row)));
        const data = rows.slice(offset, offset + limit).map(row => selection === '*' ? { ...row }
          : Object.fromEntries(selection.split(',').map(key => key.trim()).map(key => [key, row[key]])));
        return Promise.resolve({ data, count: rows.length, error: null }).then(resolve, reject);
      },
    };
    return query;
  } };
  return { queries, dependencies: { supabase: db,
    getTenantContext: async () => ({ tenantId: 'tenant', isAuthenticated: authenticated }) } };
}
const response = () => ({
  code: 200, setHeader() {}, status(code) { this.code = code; return this; },
  json(body) { this.body = body; return this; },
});

test('guest and authenticated member projections independently enforce default-off and directory overrides', async () => {
  for (const authenticated of [false, true]) {
    for (const [visibility, override, enabled] of [
      [undefined, null, false],
      [true, { show_organization_group: { front: false, back: false } }, false],
      [undefined, { show_organization_group: { front: true } }, true],
      [{ back: true }, null, true],
    ]) {
      const { queries, dependencies } = fixture(visibility, override, authenticated);
      const res = response();
      await members({ method: 'GET', query: { slug: 'members' } }, res, dependencies);
      assert.equal(res.code, 200, JSON.stringify(res.body));
      assert.ok(res.body.members.every(row => !('organization_group_id' in row)));
      if (enabled) {
        assert.equal(res.body.members[0].organization_group_name, 'Parent Group');
        assert.equal(res.body.members[1].organization_group_name, 'Direct Group');
        assert.ok(res.body.members.slice(2).every(row => !('organization_group_name' in row)));
      } else {
        assert.ok(res.body.members.every(row => !('organization_group_name' in row)));
        assert.equal(queries.some(query => query.table === 'organization_group'), false);
      }
    }
  }
});

test('guest config supplies off-by-default settings without publishing raw group metadata', async () => {
  const { dependencies } = fixture(undefined);
  const res = response();
  await config({ method: 'GET', query: { slug: 'members' } }, res, dependencies);
  assert.equal(res.code, 200);
  assert.equal(res.body.displaySettings.show_organization_group, false);
  assert.ok(res.body.allOrganizations.every(row => !('organization_group_id' in row)));
  assert.doesNotMatch(JSON.stringify(res.body), /Parent Group|Stale Group|Foreign Group/);
});

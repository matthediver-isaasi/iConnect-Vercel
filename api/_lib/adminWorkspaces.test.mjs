import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { adminWorkspaceIds } from './adminWorkspaces.js';

const fakeDb = (tables) => ({
  from(table) {
    let rows = tables[table];
    const query = {
      select: () => query,
      eq: (key, value) => { rows = rows.filter((r) => r[key] === value); return query; },
      in: (key, values) => { rows = rows.filter((r) => values.includes(r[key])); return query; },
      then: (resolve) => resolve({ data: rows, error: null }),
    };
    return query;
  },
});

const row = (tenant_id, extra) => ({ identity_id: 'me', status: 'active', tenant_id, ...extra });

test('only workspaces the person can administer are offered', async () => {
  const ids = await adminWorkspaceIds(fakeDb({
    tenant_membership: [
      row('owned', { role: 'owner', membership_type: 'owner' }),
      row('admin-role', { role: 'admin', membership_type: 'member' }),
      row('member-only', { role: 'member', membership_type: 'member' }),
      row('team', { role: 'member', membership_type: 'member' }),
      row('inactive', { role: 'owner', membership_type: 'owner', status: 'inactive' }),
    ],
    tenant_user: [row('team', { role: 'admin' }), row('viewer', { role: 'viewer' })],
  }), 'me');
  assert.deepEqual([...ids].sort(), ['admin-role', 'owned', 'team']);
});

test('the admin switcher and switching both apply that rule', () => {
  for (const route of ['tenant-list', 'tenant-switch']) {
    const source = readFileSync(new URL(`../_routes/auth/${route}.js`, import.meta.url), 'utf8');
    assert.match(source, /isTenantUser[\s\S]{0,120}adminWorkspaceIds\(supabase, identityId\)/, route);
  }
});

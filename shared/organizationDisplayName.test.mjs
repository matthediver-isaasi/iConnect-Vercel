import test from 'node:test';
import assert from 'node:assert/strict';
import { organizationDisplayName } from './organizationDisplayName.js';
import { loadCanvasMemberSnapshot } from '../api/_lib/canvasMemberValues.js';

test('organizationDisplayName prefers trimmed directory_name and falls back to name', () => {
  assert.equal(organizationDisplayName({ name: 'Acme Legal Ltd', directory_name: 'Acme' }), 'Acme');
  assert.equal(organizationDisplayName({ name: 'Acme Legal Ltd', directory_name: '  Acme Trading  ' }), 'Acme Trading');
  assert.equal(organizationDisplayName({ name: 'Acme Legal Ltd', directory_name: '' }), 'Acme Legal Ltd');
  assert.equal(organizationDisplayName({ name: 'Acme Legal Ltd', directory_name: '   ' }), 'Acme Legal Ltd');
  assert.equal(organizationDisplayName({ name: 'Acme Legal Ltd', directory_name: null }), 'Acme Legal Ltd');
  assert.equal(organizationDisplayName({ name: 'Acme Legal Ltd' }), 'Acme Legal Ltd');
  assert.equal(organizationDisplayName(null), '');
});

test('loadCanvasMemberSnapshot resolves member.organization.name from directory_name with fallback to name', async () => {
  const mkDb = (orgRow) => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: orgRow, error: null }),
          }),
        }),
      }),
    }),
  });
  const baseArgs = {
    member: { id: 'm1', tenant_id: 't1', organization_id: 'o1', first_name: 'Ada', last_name: 'Lovelace', job_title: 'Engineer' },
    session: { data: { memberId: 'm1', tenantId: 't1' } },
    tenant: { id: 't1' },
  };

  const withDir = await loadCanvasMemberSnapshot({
    ...baseArgs,
    db: mkDb({ id: 'o1', tenant_id: 't1', name: 'Analytical Engines Holdings Ltd', directory_name: 'Analytical Engines' }),
  });
  assert.equal(withDir.values['member.organization.name'], 'Analytical Engines');

  const fallback = await loadCanvasMemberSnapshot({
    ...baseArgs,
    db: mkDb({ id: 'o1', tenant_id: 't1', name: 'Analytical Engines Holdings Ltd', directory_name: null }),
  });
  assert.equal(fallback.values['member.organization.name'], 'Analytical Engines Holdings Ltd');
});

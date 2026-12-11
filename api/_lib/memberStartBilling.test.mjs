import test from 'node:test';
import assert from 'node:assert/strict';
import { memberStartInvoiceParties, resolveMemberStartBilling } from './memberStartBilling.js';
const parties = [
  { key: 'member:one', label: 'Member', email: 'member@example.test', fields: [] },
  { key: 'organization:two', label: 'Organisation', email: 'finance@example.test', fields: [
    { key: 'custom:line', value: '10 Example Road' }, { key: 'custom:town', value: 'London' },
    { key: 'custom:email', value: 'accounts@example.test' },
  ] },
];
const billing = { recipientKey: 'organization:two', addressSourceKey: 'organization:two', addressFields: ['custom:line', 'custom:town'] };
test('linked billing party, independent address source and ordered fields are frozen', () => {
  const quote = resolveMemberStartBilling(parties, billing);
  assert.equal(quote.organizationName, 'Organisation');
  assert.equal(quote.invoicingAddress, '10 Example Road\nLondon');
  assert.equal(quote.invoicingEmail, 'finance@example.test');
  assert.equal(resolveMemberStartBilling(parties, { ...billing, recipientKey: 'member:one' }).organizationName, 'Member');
  assert.equal(resolveMemberStartBilling(parties, { ...billing, emailField: 'custom:email' }).invoicingEmail, 'accounts@example.test');
});
test('unlinked parties, stale fields, missing email and duplicate selections fail closed', () => {
  for (const change of [{ recipientKey: 'organization:foreign' }, { addressSourceKey: 'organization:foreign' },
    { addressFields: ['custom:missing'] }, { addressFields: [] }, { addressFields: ['custom:line', 'custom:line'] },
    { emailField: 'custom:line' }]) assert.throws(() => resolveMemberStartBilling(parties, { ...billing, ...change }));
});

function createDb(rows, { privateAddressError = null } = {}) {
  return {
    from(table) {
      const filters = [];
      let singleMode = null;
      const query = {
        select() { return this; },
        eq(key, value) { filters.push(row => row[key] === value); return this; },
        in(key, values) { filters.push(row => values.includes(row[key])); return this; },
        order() { return this; },
        limit() { return this; },
        single() { singleMode = 'single'; return this; },
        maybeSingle() { singleMode = 'maybeSingle'; return this; },
        then(resolve, reject) {
          if (table === 'invoicing_address_private' && privateAddressError) {
            return Promise.resolve({ data: null, error: privateAddressError }).then(resolve, reject);
          }
          const matched = (rows[table] || []).filter(row => filters.every(fn => fn(row)));
          const data = singleMode ? matched[0] || null : matched;
          return Promise.resolve({ data, error: null }).then(resolve, reject);
        },
      };
      return query;
    },
  };
}

test('memberStartInvoiceParties exposes organization_group structured private address fields and invoicing_email', async () => {
  const tenantId = 'tenant-1';
  const db = createDb({
    member: [{ id: 'm-1', tenant_id: tenantId, first_name: 'Alex', last_name: 'Smith', email: 'alex@example.test', organization_id: 'org-1', organization_group_id: null }],
    organization: [{ id: 'org-1', tenant_id: tenantId, name: 'Hospital A', invoicing_email: 'org-billing@example.test', organization_group_id: 'grp-1' }],
    organization_group: [{ id: 'grp-1', tenant_id: tenantId, name: 'NHS Trust', invoicing_email: 'trust-billing@example.test' }],
    invoicing_address_private: [
      { tenant_id: tenantId, owner_type: 'organization', owner_id: 'org-1', invoicing_address_line1: 'Org Lane', invoicing_city: 'Bristol' },
      { tenant_id: tenantId, owner_type: 'organization_group', owner_id: 'grp-1', invoicing_address_line1: '10 Trust Way', invoicing_city: 'Leeds', invoicing_postal_code: 'LS1 1AA', invoicing_country: 'United Kingdom' },
    ],
    preference_field: [],
  });

  const loaded = await memberStartInvoiceParties(db, tenantId, 'm-1');
  const groupParty = loaded.find(p => p.key === 'organization_group:grp-1');
  assert.ok(groupParty);
  assert.equal(groupParty.email, 'trust-billing@example.test');
  assert.deepEqual(
    groupParty.fields.filter(f => f.key.startsWith('core:')).map(f => [f.key, f.value]),
    [
      ['core:invoicing_email', 'trust-billing@example.test'],
      ['core:invoicing_address_line1', '10 Trust Way'],
      ['core:invoicing_city', 'Leeds'],
      ['core:invoicing_postal_code', 'LS1 1AA'],
      ['core:invoicing_country', 'United Kingdom'],
    ],
  );
  // Group must never receive the organisation's private address.
  assert.ok(!groupParty.fields.some(f => f.value === 'Org Lane'));

  const resolved = resolveMemberStartBilling(loaded, {
    recipientKey: 'organization_group:grp-1',
    addressSourceKey: 'organization_group:grp-1',
    addressFields: ['core:invoicing_address_line1', 'core:invoicing_city', 'core:invoicing_postal_code', 'core:invoicing_country'],
    emailField: 'core:invoicing_email',
  });
  assert.equal(resolved.organizationName, 'NHS Trust');
  assert.equal(resolved.invoicingEmail, 'trust-billing@example.test');
  assert.equal(resolved.invoicingAddress, '10 Trust Way\nLeeds\nLS1 1AA\nUnited Kingdom');
});

test('memberStartInvoiceParties tolerates missing invoicing_address_private table but fails on database errors', async () => {
  const tenantId = 'tenant-1';
  const baseRows = {
    member: [{ id: 'm-1', tenant_id: tenantId, first_name: 'Alex', last_name: 'Smith', email: 'alex@example.test', organization_group_id: 'grp-1' }],
    organization_group: [{ id: 'grp-1', tenant_id: tenantId, name: 'NHS Trust', invoicing_email: 'trust@example.test' }],
    preference_field: [],
  };
  const missingTableParties = await memberStartInvoiceParties(createDb(baseRows, { privateAddressError: { code: '42P01' } }), tenantId, 'm-1');
  assert.equal(missingTableParties.find(p => p.type === 'organization_group')?.email, 'trust@example.test');

  await assert.rejects(
    memberStartInvoiceParties(createDb(baseRows, { privateAddressError: { code: '08006', message: 'connection lost' } }), tenantId, 'm-1'),
    /Invoice address choices could not be loaded/,
  );
});

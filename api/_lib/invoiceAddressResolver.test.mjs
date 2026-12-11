import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveInvoiceAddress } from './invoiceAddressResolver.js';

function createMockDb(rows) {
  const queries = [];
  return {
    queries,
    from(table) {
      const filters = {};
      let selected = null;
      const query = {
        select(cols) { selected = cols; return this; },
        eq(col, val) { filters[col] = val; return this; },
        maybeSingle() {
          queries.push({ table, selected, filters: { ...filters } });
          const matched = (rows[table] || []).find(row =>
            Object.entries(filters).every(([k, v]) => row[k] === v),
          ) || null;
          return Promise.resolve({ data: matched, error: null });
        },
      };
      return query;
    },
  };
}

test('resolveInvoiceAddress resolves organization_group structured private address by default', async () => {
  const db = createMockDb({
    invoicing_address_private: [
      {
        tenant_id: 't-1', owner_type: 'organization_group', owner_id: 'grp-1',
        invoicing_address_line1: '10 Trust House', invoicing_address_line2: 'Floor 2',
        invoicing_city: 'Leeds', invoicing_region: 'West Yorkshire',
        invoicing_postal_code: 'LS1 1AA', invoicing_country: 'United Kingdom',
      },
      {
        tenant_id: 't-1', owner_type: 'organization', owner_id: 'org-1',
        invoicing_address_line1: 'Should Not Match Group',
      },
    ],
  });

  const resolved = await resolveInvoiceAddress(db, { tenant_id: 't-1' }, 'grp-1', 'organization_group');
  assert.equal(resolved, '10 Trust House\nFloor 2\nLeeds\nWest Yorkshire\nLS1 1AA\nUnited Kingdom');
  assert.deepEqual(db.queries[0], {
    table: 'invoicing_address_private',
    selected: 'invoicing_address_line1,invoicing_address_line2,invoicing_city,invoicing_region,invoicing_postal_code,invoicing_country',
    filters: { owner_type: 'organization_group', owner_id: 'grp-1', tenant_id: 't-1' },
  });

  // Missing or blank line 1 returns null
  const missing = await resolveInvoiceAddress(db, { tenant_id: 't-1' }, 'grp-missing', 'organization_group');
  assert.equal(missing, null);
});

test('resolveInvoiceAddress handles organization_group custom fields and core/private field names', async () => {
  const db = createMockDb({
    organization_group: [{ id: 'grp-1', invoicing_email: 'trust@example.test' }],
    organization_group_preference_value: [{ organization_group_id: 'grp-1', field_id: 'f-addr', value: 'Custom Group Postal' }],
    invoicing_address_private: [{ owner_type: 'organization_group', owner_id: 'grp-1', invoicing_city: 'York' }],
  });

  assert.equal(
    await resolveInvoiceAddress(db, { invoice_address_field_id: 'f-addr' }, 'grp-1', 'organization_group'),
    'Custom Group Postal',
  );
  assert.equal(
    await resolveInvoiceAddress(db, { invoice_address_field_name: 'invoicing_city' }, 'grp-1', 'organization_group'),
    'York',
  );
  assert.equal(
    await resolveInvoiceAddress(db, { invoice_address_field_name: 'invoicing_email' }, 'grp-1', 'organization_group'),
    'trust@example.test',
  );
});

test('resolveInvoiceAddress preserves existing member and organization behavior and rejects unknown entity types', async () => {
  const db = createMockDb({
    organization: [{ id: 'org-1', invoicing_address: 'Legacy Org Address' }],
    member: [{ id: 'mem-1', address: 'Member Home' }],
    member_preference_value: [{ member_id: 'mem-1', field_id: 'f-mem', value: 'Custom Member Addr' }],
  });

  assert.equal(await resolveInvoiceAddress(db, {}, 'org-1', 'organization'), 'Legacy Org Address');
  assert.equal(await resolveInvoiceAddress(db, {}, 'mem-1', 'member'), null);
  assert.equal(await resolveInvoiceAddress(db, { invoice_address_field_name: 'address' }, 'mem-1', 'member'), 'Member Home');
  assert.equal(await resolveInvoiceAddress(db, { invoice_address_field_id: 'f-mem' }, 'mem-1', 'member'), 'Custom Member Addr');
  assert.equal(await resolveInvoiceAddress(db, {}, 'x-1', 'unknown_entity'), null);
});

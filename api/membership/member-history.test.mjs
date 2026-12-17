import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compareMembershipHistory,
  createMemberHistoryHandler,
} from '../_routes/membership/member-history.js';
import {
  __setRoleAccessOverlayForTests,
  isResourceExcluded,
} from '../_lib/roleVisibility.js';

// These handler tests exercise the generated hierarchy only. Install an empty
// fixed overlay through the existing test hook so `isResourceExcluded` cannot
// start the production background refresh against the module-level client.
__setRoleAccessOverlayForTests([]);

function response() {
  return {
    statusCode: 200,
    payload: undefined,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(value) {
      this.payload = value;
      return value;
    },
  };
}

function mockedDb({
  rows = {},
  bands = [],
  errors = {},
} = {}) {
  const calls = [];
  const db = {
    calls,
    from(table) {
      calls.push({ table, filters: {} });
      const call = calls.at(-1);
      const filters = call.filters;
      const chain = {
        select(columns) {
          call.columns = columns;
          return chain;
        },
        eq(column, value) {
          filters[column] = value;
          return chain;
        },
        in(column, value) {
          filters[column] = value;
          return chain;
        },
        maybeSingle() {
          return Promise.resolve({ data: null, error: errors[table] || null });
        },
        then(resolve, reject) {
          let data = rows[table] || [];
          if (table === 'membership_tier_band') {
            data = bands;
          } else {
            data = data.filter((row) => Object.entries(filters)
              .every(([column, value]) => row[column] === value));
          }
          return Promise.resolve({
            data,
            error: errors[table] || null,
          }).then(resolve, reject);
        },
      };
      return chain;
    },
  };
  return db;
}

const member = {
  id: 'member-1',
  tenant_id: 'tenant-1',
  organization_id: 'org-1',
  role_id: 'role-member',
};

test('reconstruction structure label survives provenance redaction without exposing notes', async () => {
  const tenant = 'ff2df806-b321-4254-b651-3af11fccf1db';
  const db = mockedDb({rows:{member_membership_history:[{
    id:'reconstructed',tenant_id:tenant,member_id:'member-1',
    notes:JSON.stringify({source:'bnms_expiry_gap_reconstruction',
      structureAuthority:'current_member_class_mapping_not_original_purchase_configuration',
      reconstructedStructureName:'Full member',privateEvidence:'not public'}),
  }]}});
  const handler=historyHandler({db,sessionMember:{...member,tenant_id:tenant,organization_id:null}});
  const res=response();
  await handler({method:'GET',query:{}},res);
  assert.equal(res.statusCode,200);
  assert.equal(res.payload[0].reconstructed_structure_name,'Full member');
  assert.equal(res.payload[0].notes,undefined);
});

function historyHandler({
  db,
  sessionMember = member,
  permission = true,
  admin = false,
} = {}) {
  return createMemberHistoryHandler({
    db,
    getSessionMember: async () => sessionMember,
    getTenantContext: async () => ({
      isAuthenticated: true,
      tenantId: sessionMember?.tenant_id || 'tenant-1',
      memberId: sessionMember?.id || null,
      organizationId: sessionMember?.organization_id || null,
      roleId: sessionMember?.role_id || null,
    }),
    hasAdminAccess: async () => admin,
    hasFeatureAccess: async (roleId, resource, memberExcludedFeatures) => (
      permission
      && !!roleId
      && !isResourceExcluded(memberExcludedFeatures, resource)
    ),
  });
}

test('returns personal and assigned organisation history with provider fields and stable ordering', async () => {
  const db = mockedDb({
    rows: {
      member_membership_history: [{
        id: 'personal-2026',
        tenant_id: 'tenant-1',
        member_id: 'member-1',
        membership_year: '2026/2027',
        band_id: 'band-personal',
        created_at: '2026-01-02T00:00:00Z',
        accounting_provider: 'quickbooks',
        accounting_invoice_id: 'qbo-1',
        accounting_invoice_number: 'QBO-1',
        xero_invoice_id: null,
        xero_invoice_number: null,
      }, {
        id: 'personal-2025',
        tenant_id: 'tenant-1',
        member_id: 'member-1',
        membership_year: '2025/2026',
        band_id: null,
        created_at: '2025-01-02T00:00:00Z',
        accounting_provider: 'xero',
        accounting_invoice_id: null,
        accounting_invoice_number: null,
        xero_invoice_id: 'xero-personal',
        xero_invoice_number: 'XERO-PERSONAL',
      }],
      organisation_membership_history: [{
        id: 'organisation-2026',
        tenant_id: 'tenant-1',
        organization_id: 'org-1',
        membership_year: '2026/2027',
        band_id: 'band-organisation',
        created_at: '2026-01-01T00:00:00Z',
        accounting_provider: 'xero',
        accounting_invoice_id: null,
        accounting_invoice_number: null,
        xero_invoice_id: 'xero-org',
        xero_invoice_number: 'XERO-ORG',
      }],
    },
    bands: [
      { id: 'band-personal', label: 'Personal band' },
      { id: 'band-organisation', label: 'Organisation band' },
    ],
  });
  const res = response();
  const handler = historyHandler({ db });

  await handler({ method: 'GET' }, res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.payload.map((row) => [row.id, row.membership_source]), [
    ['personal-2026', 'personal'],
    ['organisation-2026', 'organisation'],
    ['personal-2025', 'personal'],
  ]);
  assert.equal(res.payload[0].band_label, 'Personal band');
  assert.equal(res.payload[0].accounting_invoice_id, 'qbo-1');
  assert.equal(res.payload[2].xero_invoice_id, 'xero-personal');
  assert.ok(db.calls.some((call) => call.table === 'member_membership_history'
    && call.filters.tenant_id === 'tenant-1'
    && call.filters.member_id === 'member-1'));
  assert.ok(db.calls.some((call) => call.table === 'organisation_membership_history'
    && call.filters.tenant_id === 'tenant-1'
    && call.filters.organization_id === 'org-1'));
});

test('returns personal history for a member without an organisation', async () => {
  const db = mockedDb({
    rows: {
      member_membership_history: [{
        id: 'personal-1',
        tenant_id: 'tenant-1',
        member_id: 'member-1',
        membership_year: '2025/2026',
      }],
    },
  });
  const res = response();
  const handler = historyHandler({
    db,
    sessionMember: { ...member, organization_id: null },
  });

  await handler({ method: 'GET' }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.length, 1);
  assert.equal(res.payload[0].membership_source, 'personal');
  assert.equal(db.calls.filter((call) => call.table === 'organisation_membership_history').length, 0);
});

test('returns narrow BNMS legacy upfront display fields without trusting or exposing notes', async () => {
  const legacy = {
    id: 'bnms-current-2025',
    tenant_id: 'tenant-1',
    member_id: 'member-1',
    membership_year: '2025/2026',
    config_id: null,
    tier_label: 'Retained BNMS type',
    final_cost: null,
    total_with_vat: 144,
    currency: 'GBP',
    term_start_date: null,
    term_end_date: '2026-09-30',
    membership_renewal_date: null,
    term_key: null,
    commitment_snapshot: null,
    billing_agreement_id: null,
    status: 'active',
    payment_status: 'paid',
    notes: JSON.stringify({
      source: 'bnms_non_dd_current_backfill',
      member_id: 'other-member',
      term_start_date: '2025-10-01',
    }),
  };
  const db = mockedDb({ rows: { member_membership_history: [legacy] } });
  const res = response();
  const handler = historyHandler({
    db,
    sessionMember: { ...member, organization_id: null },
  });

  await handler({ method: 'GET' }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.length, 1);
  assert.equal(res.payload[0].tier_label, 'Retained BNMS type');
  assert.equal(res.payload[0].total_with_vat, 144);
  assert.equal(res.payload[0].payment_status, 'paid');
  assert.equal(res.payload[0].term_start_date, null);
  assert.equal(res.payload[0].term_end_date, '2026-09-30');
  assert.equal(res.payload[0].membership_source, 'personal');
  const historyRead = db.calls.find((call) => call.table === 'member_membership_history');
  assert.match(historyRead.columns, /payment_status/);
  assert.equal(res.payload[0].notes, undefined);
  assert.equal(res.payload[0].expiry_renewal_policy, undefined);
});

test('returns organisation-only history for a member linked to an organisation', async () => {
  const db = mockedDb({
    rows: {
      member_membership_history: [],
      organisation_membership_history: [{
        id: 'organisation-only',
        tenant_id: 'tenant-1',
        organization_id: 'org-1',
        membership_year: '2025/2026',
      }],
    },
  });
  const res = response();
  const handler = historyHandler({ db });

  await handler({ method: 'GET' }, res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.payload.map((row) => [row.id, row.membership_source]), [
    ['organisation-only', 'organisation'],
  ]);
});

test('fails rather than returning partial history when either history query fails', async () => {
  const db = mockedDb({
    rows: {
      member_membership_history: [],
      organisation_membership_history: [],
    },
    errors: {
      organisation_membership_history: new Error('organisation query failed'),
    },
  });
  const res = response();
  const handler = historyHandler({ db });

  await handler({ method: 'GET' }, res);

  assert.equal(res.statusCode, 500);
  assert.deepEqual(res.payload, { error: 'Failed to fetch membership history' });
});

test('fails when band enrichment fails', async () => {
  const db = mockedDb({
    rows: {
      member_membership_history: [{
        id: 'personal-1',
        tenant_id: 'tenant-1',
        member_id: 'member-1',
        membership_year: '2025/2026',
        band_id: 'band-1',
      }],
    },
    errors: {
      membership_tier_band: new Error('band query failed'),
    },
  });
  const res = response();
  const handler = historyHandler({
    db,
    sessionMember: { ...member, organization_id: null },
  });

  await handler({ method: 'GET' }, res);

  assert.equal(res.statusCode, 500);
  assert.deepEqual(res.payload, { error: 'Failed to fetch membership history' });
});

test('enforces history role permission and member exclusions before ledger queries', async () => {
  const deniedDb = mockedDb({
    rows: { member_membership_history: [] },
  });
  const deniedResponse = response();
  const deniedHandler = historyHandler({ db: deniedDb, permission: false });

  await deniedHandler({ method: 'GET' }, deniedResponse);

  assert.equal(deniedResponse.statusCode, 403);
  assert.equal(deniedDb.calls.length, 0);

  const excludedDb = mockedDb({
    rows: { member_membership_history: [] },
  });
  const excludedResponse = response();
  const excludedHandler = historyHandler({
    db: excludedDb,
    sessionMember: {
      ...member,
      organization_id: null,
      member_excluded_features: ['commerce'],
    },
  });

  await excludedHandler({ method: 'GET' }, excludedResponse);

  assert.equal(excludedResponse.statusCode, 403);
  assert.equal(excludedDb.calls.length, 0);
});

test('enriches prices only after history authorization and owner-scoped reads', async () => {
  const db = mockedDb({
    rows: {
      member_membership_history: [{
        id: 'personal-price',
        tenant_id: 'tenant-1',
        member_id: 'member-1',
        membership_year: '2027',
      }],
    },
  });
  let enrichmentCalls = 0;
  const allowed = createMemberHistoryHandler({
    db,
    getSessionMember: async () => ({ ...member, organization_id: null }),
    getTenantContext: async () => ({
      isAuthenticated: true,
      tenantId: 'tenant-1',
      memberId: 'member-1',
      roleId: 'role-member',
    }),
    hasAdminAccess: async () => false,
    hasFeatureAccess: async () => true,
    enrichMembershipHistoryPrices: async (rows, context) => {
      enrichmentCalls++;
      assert.equal(context.tenantId, 'tenant-1');
      assert.deepEqual(rows.map((row) => row.member_id), ['member-1']);
    },
  });
  await allowed({ method: 'GET' }, response());
  assert.equal(enrichmentCalls, 1);

  const denied = createMemberHistoryHandler({
    db,
    getSessionMember: async () => ({ ...member, organization_id: null }),
    getTenantContext: async () => ({
      isAuthenticated: true,
      tenantId: 'tenant-1',
      memberId: 'member-1',
      roleId: 'role-member',
    }),
    hasAdminAccess: async () => false,
    hasFeatureAccess: async () => false,
    enrichMembershipHistoryPrices: async () => { enrichmentCalls++; },
  });
  const deniedResponse = response();
  await denied({ method: 'GET' }, deniedResponse);
  assert.equal(deniedResponse.statusCode, 403);
  assert.equal(enrichmentCalls, 1);
});

test('does not fall back to a stale context role for history access', async () => {
  const db = mockedDb({
    rows: { member_membership_history: [] },
  });
  const res = response();
  const handler = createMemberHistoryHandler({
    db,
    getSessionMember: async () => ({ ...member, organization_id: null }),
    getTenantContext: async () => ({
      isAuthenticated: true,
      tenantId: 'tenant-1',
      roleId: 'context-role-with-access',
    }),
    hasAdminAccess: async () => false,
    hasFeatureAccess: async (roleId, resource) => {
      assert.equal(roleId, 'role-member');
      assert.equal(resource, 'commerce.history');
      return false;
    },
  });

  await handler({ method: 'GET' }, res);

  assert.equal(res.statusCode, 403);
  assert.equal(db.calls.length, 0);
});

test('allows admins to read history despite member history exclusions', async () => {
  const db = mockedDb({
    rows: {
      member_membership_history: [{
        id: 'personal-admin',
        tenant_id: 'tenant-1',
        member_id: 'member-1',
        membership_year: '2025/2026',
      }],
    },
  });
  const res = response();
  const handler = historyHandler({
    db,
    sessionMember: {
      ...member,
      organization_id: null,
      member_excluded_features: ['commerce.history'],
    },
    permission: false,
    admin: true,
  });

  await handler({ method: 'GET' }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.payload[0].id, 'personal-admin');
});

test('uses deterministic tie breakers when history dates and years are invalid', () => {
  const rows = [
    {
      id: 'z-id',
      membership_year: 'not-a-year',
      created_at: 'not-a-date',
      membership_source: 'personal',
    },
    {
      id: 'a-id',
      membership_year: 'not-a-year',
      created_at: 'not-a-date',
      membership_source: 'organisation',
    },
  ];

  rows.sort(compareMembershipHistory);

  assert.deepEqual(rows.map((row) => row.id), ['z-id', 'a-id']);
  assert.equal(compareMembershipHistory(rows[0], rows[1]), -1);
  assert.ok(Number.isFinite(compareMembershipHistory(rows[0], rows[1])));
});

test('sorts rolling terms by persisted start date instead of the rolling key', () => {
  const rows = [{
    id: 'older',
    membership_year: 'rolling:2026-01-15',
    term_start_date: '2026-01-15',
    created_at: '2027-02-01T00:00:00Z',
    membership_source: 'personal',
  }, {
    id: 'newer',
    membership_year: 'rolling:2026-10-15',
    term_start_date: '2026-10-15',
    created_at: '2026-10-01T00:00:00Z',
    membership_source: 'personal',
  }];

  rows.sort(compareMembershipHistory);

  assert.deepEqual(rows.map((row) => row.id), ['newer', 'older']);
});
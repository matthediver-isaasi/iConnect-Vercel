import test from 'node:test';
import assert from 'node:assert/strict';
import { schemaCheckedDatabase } from './directory-schema-contract.mjs';

import {
  authorizeCarouselDirectory,
  buildCarouselResponse,
  dynamicDirectoryHandler,
  parseCarouselAllowedRoleIds,
  seededOrganizationOrder,
} from '../_routes/public/dynamic-directory.js';
import { createOrganisationDirectoryFilters } from '../_lib/organisationDirectoryFilters.js';
import { __setRoleAccessOverlayForTests } from '../_lib/roleVisibility.js';
__setRoleAccessOverlayForTests([]);

const TENANT_ID = 'tenant-carousel';

function organizations(count, tenantId = TENANT_ID) {
  return Array.from({ length: count }, (_, index) => ({
    id: `org-${String(index).padStart(4, '0')}`,
    tenant_id: tenantId,
    name: `Organisation ${index}`,
    logo_url: index % 2 ? `https://cdn.example.test/${index}.png` : null,
    description: index % 3 ? `Description ${index}` : null,
    website_url: index % 4 ? `https://org-${index}.example.test` : null,
    internal_notes: `must never leave the API ${index}`,
    account_balance: index * 100,
  }));
}

function database(seed, failures = {}, hooks = {}, serverCap = Infinity, checkSchema = true) {
  class Query {
    constructor(table) {
      this.table = table;
      this.failure = failures[table] || null;
      this.predicates = [];
      this.sorts = [];
      this.start = 0;
      this.end = Number.POSITIVE_INFINITY;
      this.max = Number.POSITIVE_INFINITY;
    }

    select(selection) {
      this.selection = selection;
      return this;
    }

    eq(column, value) {
      this.predicates.push((row) => row[column] === value);
      return this;
    }

    is(column, value) {
      this.predicates.push((row) => value === null ? row[column] == null : row[column] === value);
      return this;
    }

    not(column, operator, value) {
      if (operator === 'ilike') {
        const pattern = new RegExp(`^${String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replaceAll('%', '.*').replaceAll('_', '.')}$`, 'i');
        this.predicates.push((row) => !pattern.test(String(row[column] || '')));
      }
      return this;
    }

    or(expression) {
      const clauses = String(expression).split(',');
      this.predicates.push((row) => clauses.some((clause) => {
        const [column, operator, expected] = clause.split('.');
        if (operator === 'is' && expected === 'null') return row[column] == null;
        if (operator === 'neq' && expected === 'false') return row[column] !== false;
        return true;
      }));
      return this;
    }

    in(column, values) {
      this.predicates.push((row) => values.includes(row[column]));
      return this;
    }

    like(column, value) {
      const pattern = new RegExp(`^${String(value).replaceAll('%', '.*').replaceAll('_', '.')}$`);
      this.predicates.push(row => pattern.test(String(row[column] || '')));
      return this;
    }

    order(column, options = {}) {
      this.sorts.push({ column, ascending: options.ascending !== false });
      return this;
    }

    range(start, end) {
      this.start = start;
      this.end = end;
      return this;
    }

    limit(max) {
      this.max = max;
      return this;
    }

    rows() {
      let rows = structuredClone(seed[this.table] || [])
        .filter((row) => this.predicates.every((predicate) => predicate(row)));
      for (const { column, ascending } of [...this.sorts].reverse()) {
        rows.sort((left, right) => {
          const a = String(left[column] ?? '');
          const b = String(right[column] ?? '');
          return (a < b ? -1 : a > b ? 1 : 0) * (ascending ? 1 : -1);
        });
      }
      return rows.slice(this.start, Math.min(this.end + 1, this.start + this.max, this.start + serverCap));
    }

    then(resolve, reject) {
      hooks[this.table]?.(seed, this);
      if (this.failure) {
        return Promise.resolve({ data: null, error: this.failure }).then(resolve, reject);
      }
      return Promise.resolve({ data: this.rows(), error: null }).then(resolve, reject);
    }
  }

  const db = { from: (table) => new Query(table),
    rpc: async () => ({ data: null, error: { code: 'PGRST202', message: 'Could not find public.organization_carousel_snapshot' } }) };
  return checkSchema ? schemaCheckedDatabase(db) : db;
}

function response() {
  return {
    statusCode: 200,
    payload: undefined,
    headers: {},
    status(code) {
      this.statusCode = code;
      return this;
    },
    setHeader(name, value) {
      this.headers[name] = value;
    },
    json(payload) {
      this.payload = payload;
      return this;
    },
  };
}

function publicContext() {
  return { tenantId: TENANT_ID, isAuthenticated: true, roleId: 'role-directory' };
}

function directory(overrides = {}) {
  return {
    id: 'directory-orgs',
    tenant_id: TENANT_ID,
    slug: 'organisations',
    entity_type: 'organization',
    filter_field_id: null,
    filter_value: null,
    is_active: true,
    allowed_role_ids: [],
    ...overrides,
  };
}

test('carousel ordering is deterministic for a 1,200-organisation inventory', () => {
  const rows = organizations(1200);
  const first = seededOrganizationOrder(rows, 'alpha').map((row) => row.id);
  const second = seededOrganizationOrder(rows, 'alpha').map((row) => row.id);

  assert.equal(first.length, 1200);
  assert.deepEqual(first, second);
  assert.equal(new Set(first).size, 1200);
});

test('filtered carousel reads only matching organisation rows, including capped preference pages', async () => {
  const all = organizations(1200);
  const matching = all.slice(0, 13);
  const state = {
    dynamic_directory: [directory({ filter_expression: { version: 1, root: {
      op: 'and', children: [{ field_id: 'partner', value: 'Partner' }],
    } } })],
    organization: all,
    preference_field: [{ id: 'partner', tenant_id: TENANT_ID, entity_scope: 'organization', is_active: true, field_type: 'dropdown' }],
    organization_preference_value: all.map((org, index) => ({
      id: `value-${org.id}`, organization_id: org.id, field_id: 'partner', value: index < 13 ? 'Partner' : 'Other',
    })),
  };
  let readRows = 0;
  const result = response();
  await dynamicDirectoryHandler(
    { method: 'GET', query: { mode: 'carousel', slug: 'organisations', limit: '50' } },
    result, {
      supabase: database(state, {}, { organization: (_state, query) => {
        const rows = query.rows();
        readRows += rows.length;
        assert.ok(rows.every(row => matching.some(match => match.id === row.id)), 'unrelated organisations must not be read');
      } }, 200),
      resolveTenant: async () => ({ id: TENANT_ID }),
      getTenantContext: async () => publicContext(),
      hasFeatureAccess: async () => true,
      resolveMemberExclusions: async () => [],
    },
  );
  assert.equal(result.statusCode, 200);
  assert.equal(result.payload.total, 13);
  assert.equal(readRows, 26, 'two safety passes, each reading only the 13 matches');
  const timings = result.headers['Server-Timing'];
  for (const name of ['carousel_context', 'carousel_access', 'carousel_inventory', 'carousel_snapshot', 'carousel_total']) {
    assert.match(timings, new RegExp(`${name};dur=\\d+\\.\\d`));
  }
  assert.ok(timings.split(', ').every(value => /^carousel_[a-z]+;dur=\d+\.\d$/.test(value)),
    'timings expose only fixed metric names and durations');
});

test('different seeds produce different global orders for large inventories', () => {
  const rows = organizations(1200);
  const alpha = seededOrganizationOrder(rows, 'alpha').map((row) => row.id);
  const beta = seededOrganizationOrder(rows, 'beta').map((row) => row.id);

  assert.notDeepEqual(alpha, beta);
});

test('carousel pagination slices after global ordering and has no duplicate page IDs', () => {
  const rows = organizations(120);
  const all = seededOrganizationOrder(rows, 'alpha').map((row) => row.id);
  const pageOne = buildCarouselResponse(rows, { page: 1, pageSize: 50, seed: 'alpha' });
  const pageTwo = buildCarouselResponse(rows, { page: 2, pageSize: 50, seed: 'alpha' });
  const pageThree = buildCarouselResponse(rows, { page: 3, pageSize: 50, seed: 'alpha' });

  assert.deepEqual(pageOne.records.map((row) => row.id), all.slice(0, 50));
  assert.deepEqual(pageTwo.records.map((row) => row.id), all.slice(50, 100));
  assert.deepEqual(pageThree.records.map((row) => row.id), all.slice(100, 120));
  assert.equal(new Set([...pageOne.records, ...pageTwo.records].map((row) => row.id)).size, 100);
  assert.equal(pageOne.total, 120);
});

test('default seed is alpha and empty seeds do not change ordering', () => {
  const rows = organizations(60);
  assert.deepEqual(
    buildCarouselResponse(rows, { pageSize: 4 }).records,
    buildCarouselResponse(rows, { pageSize: 4, seed: 'alpha' }).records,
  );
  assert.equal(buildCarouselResponse(rows, { pageSize: 4 }).seed, 'alpha');
});

test('carousel projection is an exact allow-list and strips internal organisation fields', () => {
  const responseData = buildCarouselResponse(organizations(1), { pageSize: 1 });
  const record = responseData.records[0];

  assert.deepEqual(Object.keys(record).sort(), [
    'description',
    'id',
    'logo_url',
    'name',
    'website_url',
  ]);
  assert.equal('internal_notes' in record, false);
  assert.equal('account_balance' in record, false);
});

test('missing optional organisation values are represented as null, never by private fields', () => {
  const [record] = buildCarouselResponse([{
    id: 'org-1',
    name: 'One',
    internal_notes: 'private',
  }], { pageSize: 1 }).records;

  assert.deepEqual(record, {
    id: 'org-1',
    name: 'One',
    logo_url: null,
    description: null,
    website_url: null,
  });
});

test('allowed-role policy accepts public, JSON, and de-duplicates role IDs', () => {
  assert.deepEqual(parseCarouselAllowedRoleIds(null), { valid: true, ids: [] });
  assert.deepEqual(parseCarouselAllowedRoleIds('[]'), { valid: true, ids: [] });
  assert.deepEqual(parseCarouselAllowedRoleIds(['role-a', 'role-a', ' role-b ']), {
    valid: true,
    ids: ['role-a', 'role-b'],
  });
  assert.deepEqual(parseCarouselAllowedRoleIds('["role-a"]'), {
    valid: true,
    ids: ['role-a'],
  });
});

test('malformed role policy fails closed instead of becoming public', () => {
  for (const value of ['not-json', '{}', [null], ['']]) {
    assert.equal(parseCarouselAllowedRoleIds(value).valid, false);
  }
});

test('carousel authorization requires the resolved tenant', () => {
  assert.equal(authorizeCarouselDirectory({
    context: { tenantId: 'other-tenant', isAuthenticated: false },
    tenantId: TENANT_ID,
    allowedRoleIds: [],
  }).allowed, false);
  assert.equal(authorizeCarouselDirectory({
    context: { tenantId: TENANT_ID, tenantMismatch: true },
    tenantId: TENANT_ID,
    allowedRoleIds: [],
  }).allowed, false);
});

test('empty role policy allows all authenticated member roles, never anonymous access', () => {
  assert.equal(authorizeCarouselDirectory({
    context: { tenantId: TENANT_ID, isAuthenticated: false },
    tenantId: TENANT_ID,
    allowedRoleIds: [],
    featureAllowed: true,
  }).allowed, false);
  assert.equal(authorizeCarouselDirectory({
    context: publicContext(),
    tenantId: TENANT_ID,
    allowedRoleIds: [],
    featureAllowed: true,
  }).allowed, true);
});

test('private carousel requires authentication and an allowed member role', () => {
  const policy = { tenantId: TENANT_ID, allowedRoleIds: ['role-allowed'], featureAllowed: true };
  assert.equal(authorizeCarouselDirectory({
    context: publicContext(),
    ...policy,
  }).allowed, false);
  assert.equal(authorizeCarouselDirectory({
    context: { tenantId: TENANT_ID, isAuthenticated: true, roleId: 'role-denied' },
    ...policy,
  }).allowed, false);
  assert.equal(authorizeCarouselDirectory({
    context: { tenantId: TENANT_ID, isAuthenticated: true, roleId: 'role-allowed' },
    ...policy,
  }).allowed, true);
});

test('tenant users bypass directory role restrictions, matching authenticated directory policy', () => {
  assert.equal(authorizeCarouselDirectory({
    context: { tenantId: TENANT_ID, isAuthenticated: true, tenantUserId: 'admin-1' },
    tenantId: TENANT_ID,
    allowedRoleIds: ['role-not-admin'],
  }).allowed, true);
});

test('carousel denies anonymous requests without a publication grant', async () => {
  const res = response();
  await dynamicDirectoryHandler(
    { method: 'GET', query: { mode: 'carousel', slug: 'organisations' } },
    res,
    {
      supabase: database({
        dynamic_directory: [directory()],
        organization: organizations(10),
      }),
      resolveTenant: async () => ({ id: TENANT_ID }),
      getTenantContext: async () => ({ tenantId: TENANT_ID, isAuthenticated: false }),
    },
  );

  assert.equal(res.statusCode, 401);
  assert.deepEqual(res.payload, { error: 'Authentication required' });
});

test('carousel enforces feature access and hierarchical member exclusions', async () => {
  const makeRequest = async ({ featureAllowed, exclusions }) => {
    const result = response();
    await dynamicDirectoryHandler(
      { method: 'GET', query: { mode: 'carousel', slug: 'organisations' } },
      result,
      {
        supabase: database({ dynamic_directory: [directory()], organization: organizations(2) }),
        resolveTenant: async () => ({ id: TENANT_ID }),
        getTenantContext: async () => publicContext(),
        hasFeatureAccess: async () => featureAllowed,
        resolveMemberExclusions: async () => exclusions,
      },
    );
    return result;
  };

  assert.equal((await makeRequest({ featureAllowed: false, exclusions: [] })).statusCode, 403);
  assert.equal((await makeRequest({ featureAllowed: true, exclusions: ['membership'] })).statusCode, 403);
});

test('carousel rejects embed callers and marks responses private no-store', async () => {
  const res = response();
  await dynamicDirectoryHandler(
    {
      method: 'GET',
      query: { mode: 'carousel', slug: 'organisations', embed: 'true' },
      headers: {},
    },
    res,
    {
      supabase: database({ dynamic_directory: [directory()], organization: organizations(2) }),
      resolveTenant: async () => ({ id: TENANT_ID }),
      getTenantContext: async () => publicContext(),
      hasFeatureAccess: async () => true,
      resolveMemberExclusions: async () => [],
    },
  );

  assert.equal(res.statusCode, 403);
  assert.deepEqual(res.payload, { error: 'Embed access denied' });
  assert.equal(res.headers['Cache-Control'], 'private, no-store, max-age=0');
});

test('handler returns only the requested bounded carousel page for 1,200 organisations', async () => {
  const db = database({
    dynamic_directory: [directory()],
    organization: organizations(1200),
  });
  const res = response();
  await dynamicDirectoryHandler(
    { method: 'GET', query: { mode: 'carousel', slug: 'organisations', page: '4', limit: '4', seed: 'alpha' } },
    res,
    {
      supabase: db,
      resolveTenant: async () => ({ id: TENANT_ID }),
      getTenantContext: async () => publicContext(),
      hasFeatureAccess: async () => true,
      resolveMemberExclusions: async () => [],
    },
  );

  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.records.length, 4);
  assert.equal(res.payload.total, 1200);
  assert.equal(res.payload.page, 4);
  assert.equal(res.payload.pageSize, 4);
  assert.equal(res.payload.seed, 'alpha');
  assert.equal(JSON.stringify(res.payload).length < 5000, true);
});

test('handler clamps an oversized limit to the carousel maximum', async () => {
  const res = response();
  await dynamicDirectoryHandler(
    { method: 'GET', query: { mode: 'carousel', slug: 'organisations', limit: '100000', seed: 'alpha' } },
    res,
    {
      supabase: database({ dynamic_directory: [directory()], organization: organizations(100) }),
      resolveTenant: async () => ({ id: TENANT_ID }),
      getTenantContext: async () => publicContext(),
      hasFeatureAccess: async () => true,
      resolveMemberExclusions: async () => [],
    },
  );

  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.records.length, 50);
});

test('handler applies the saved organisation filter before global seeded ordering', async () => {
  const rows = organizations(80);
  const filtered = rows.filter((_, index) => index % 2 === 0);
  const res = response();
  await dynamicDirectoryHandler(
    { method: 'GET', query: { mode: 'carousel', slug: 'organisations', limit: '4', seed: 'alpha' } },
    res,
    {
      supabase: database({
        dynamic_directory: [directory({ filter_field_id: 'sector', filter_value: 'listed' })],
        organization: rows,
        preference_field: [{
          id: 'sector',
          field_type: 'dropdown',
          tenant_id: TENANT_ID,
          entity_scope: 'organization',
          is_active: true,
        }],
        organization_preference_value: filtered.map((row) => ({
          organization_id: row.id,
          field_id: 'sector',
          value: 'listed',
        })),
      }),
      resolveTenant: async () => ({ id: TENANT_ID }),
      getTenantContext: async () => publicContext(),
      hasFeatureAccess: async () => true,
      resolveMemberExclusions: async () => [],
    },
  );

  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.total, filtered.length);
  assert.equal(res.payload.records.every((row) => filtered.some((candidate) => candidate.id === row.id)), true);
});

test('handler applies organisation-directory display and exclusion settings', async () => {
  const rows = organizations(3);
  const res = response();
  await dynamicDirectoryHandler(
    { method: 'GET', query: { mode: 'carousel', slug: 'organisations', limit: '10', seed: 'alpha' } },
    res,
    {
      supabase: database({
        dynamic_directory: [directory()],
        organization: rows,
        system_settings: [
          { tenant_id: TENANT_ID, setting_key: 'org_directory_show_logo', setting_value: 'false' },
          { tenant_id: TENANT_ID, setting_key: 'org_directory_show_title', setting_value: 'false' },
          { tenant_id: TENANT_ID, setting_key: 'org_directory_show_domains', setting_value: 'false' },
          {
            tenant_id: TENANT_ID,
            setting_key: 'org_directory_excluded_orgs',
            setting_value: JSON.stringify([rows[1].id]),
          },
        ],
      }),
      resolveTenant: async () => ({ id: TENANT_ID }),
      getTenantContext: async () => publicContext(),
      hasFeatureAccess: async () => true,
      resolveMemberExclusions: async () => [],
    },
  );

  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.total, 2);
  assert.equal(res.payload.records.some((row) => row.id === rows[1].id), false);
  assert.equal(res.payload.records.every((row) =>
    row.name === null && row.logo_url === null && row.website_url === null), true);
});

test('dynamic carousel does not inherit the primary directory status/type selectors', async () => {
  const rows = [
    { ...organizations(1)[0], id: 'own' },
    { ...organizations(1)[0], id: 'eligible' },
    { ...organizations(1)[0], id: 'wrong-status' },
    { ...organizations(1)[0], id: 'wrong-type' },
  ];
  const res = response();
  const preferenceValues = rows.flatMap((row, index) => [
    { organization_id: row.id, field_id: 'sector', value: 'listed' },
    {
      organization_id: row.id,
      field_id: 'application-status',
      value: index === 1 || index === 3 ? 'approved' : 'pending',
    },
    {
      organization_id: row.id,
      field_id: 'org-type',
      value: index === 1 || index === 2 ? 'member' : 'prospect',
    },
  ]);
  await dynamicDirectoryHandler(
    { method: 'GET', query: { mode: 'carousel', slug: 'organisations', limit: '10', seed: 'alpha' } },
    res,
    {
      supabase: database({
        dynamic_directory: [directory({ filter_field_id: 'sector', filter_value: 'listed' })],
        organization: rows,
        preference_field: [
          {
            id: 'sector', tenant_id: TENANT_ID, entity_scope: 'organization', is_active: true, field_type: 'dropdown',
          },
          {
            id: 'application-status', tenant_id: TENANT_ID, entity_scope: 'organization',
            // Legacy eligibility definitions remain authoritative even when
            // inactive; this mirrors the canonical authenticated listing.
            name: 'application_status', is_active: false,
          },
          {
            id: 'org-type', tenant_id: TENANT_ID, entity_scope: 'organization',
            name: 'org_type', is_active: true,
          },
        ],
        organization_preference_value: preferenceValues,
        system_settings: [
          {
            tenant_id: TENANT_ID,
            setting_key: 'org_directory_allowed_application_statuses',
            setting_value: '["approved"]',
          },
          {
            tenant_id: TENANT_ID,
            setting_key: 'org_directory_visible_org_types',
            setting_value: '["member"]',
          },
          {
            tenant_id: TENANT_ID,
            setting_key: 'org_directory_excluded_orgs',
            setting_value: '["own"]',
          },
        ],
      }),
      resolveTenant: async () => ({ id: TENANT_ID }),
      getTenantContext: async () => ({ ...publicContext(), organizationId: 'own' }),
      hasFeatureAccess: async () => true,
      resolveMemberExclusions: async () => [],
    },
  );

  assert.equal(res.statusCode, 200);
  assert.deepEqual(new Set(res.payload.records.map((row) => row.id)),
    new Set(['own', 'eligible', 'wrong-status', 'wrong-type']));
});

test('primary carousel eligibility stays in parity with canonical directory population for inactive legacy fields', async () => {
  const seed = {
    dynamic_directory: [directory()],
    organization: [
      { id: 'own', tenant_id: TENANT_ID, name: 'Own' },
      { id: 'eligible', tenant_id: TENANT_ID, name: 'Eligible' },
      { id: 'wrong-status', tenant_id: TENANT_ID, name: 'Wrong status' },
      { id: 'wrong-type', tenant_id: TENANT_ID, name: 'Wrong type' },
    ],
    preference_field: [
      {
        id: 'legacy-status', tenant_id: TENANT_ID, entity_scope: 'organization',
        name: 'application_status', is_active: false,
      },
      {
        id: 'active-type', tenant_id: TENANT_ID, entity_scope: 'organization',
        name: 'organisation_type', is_active: true,
      },
    ],
    organization_preference_value: [
      { organization_id: 'own', field_id: 'legacy-status', value: 'pending' },
      { organization_id: 'own', field_id: 'active-type', value: 'prospect' },
      { organization_id: 'eligible', field_id: 'legacy-status', value: 'approved' },
      { organization_id: 'eligible', field_id: 'active-type', value: 'member' },
      { organization_id: 'wrong-status', field_id: 'legacy-status', value: 'pending' },
      { organization_id: 'wrong-status', field_id: 'active-type', value: 'member' },
      { organization_id: 'wrong-type', field_id: 'legacy-status', value: 'approved' },
      { organization_id: 'wrong-type', field_id: 'active-type', value: 'prospect' },
    ],
    system_settings: [
      {
        tenant_id: TENANT_ID,
        setting_key: 'org_directory_allowed_application_statuses',
        setting_value: '["approved"]',
      },
      {
        tenant_id: TENANT_ID,
        setting_key: 'org_directory_visible_org_types',
        setting_value: '["member"]',
      },
      {
        tenant_id: TENANT_ID,
        setting_key: 'org_directory_excluded_orgs',
        setting_value: '["own"]',
      },
    ],
  };
  const canonical = createOrganisationDirectoryFilters({
    // Canonical portal comparison has additional Custom Object dependencies,
    // outside this Dynamic Directory loading contract.
    db: database(seed, {}, {}, Infinity, false),
    context: { tenantId: TENANT_ID, roleId: 'role-directory', organizationId: 'own' },
  });
  const canonicalResult = await canonical.search({
    filters: {},
    search: '',
    sort: 'asc',
    page: 1,
    pageSize: 20,
  });

  const res = response();
  await dynamicDirectoryHandler(
    { method: 'GET', query: { mode: 'carousel', source: 'primary-organization', limit: '20', seed: 'alpha' } },
    res,
    {
      supabase: database(seed),
      resolveTenant: async () => ({ id: TENANT_ID }),
      getTenantContext: async () => ({ ...publicContext(), organizationId: 'own' }),
      hasFeatureAccess: async () => true,
      resolveMemberExclusions: async () => [],
    },
  );

  assert.deepEqual(res.payload.records.map((row) => row.id),
    canonicalResult.organizations.map((row) => row.id));
  assert.equal(res.payload.records.some(row => row.id === 'own'), false);
});

test('carousel returns 409 when status policy mutates during the organization scan', async () => {
  const state = {
    dynamic_directory: [directory()],
    organization: organizations(1200),
    system_settings: [{
      tenant_id: TENANT_ID,
      setting_key: 'org_directory_allowed_application_statuses',
      setting_value: '["approved"]',
    }],
  };
  let mutated = false;
  const res = response();
  await dynamicDirectoryHandler(
    { method: 'GET', query: { mode: 'carousel', slug: 'organisations', seed: 'alpha' } },
    res,
    {
      supabase: database(state, {}, {
        organization: (db) => {
          if (!mutated) {
            mutated = true;
            db.system_settings[0].setting_value = '["pending"]';
          }
        },
      }),
      resolveTenant: async () => ({ id: TENANT_ID }),
      getTenantContext: async () => publicContext(),
      hasFeatureAccess: async () => true,
      resolveMemberExclusions: async () => [],
    },
  );

  assert.equal(res.statusCode, 409);
  assert.deepEqual(res.payload, { error: 'Directory authority changed; retry' });
});

test('carousel returns 409 when type policy mutates during the organization scan', async () => {
  const state = {
    dynamic_directory: [directory()],
    organization: organizations(1200),
    system_settings: [{
      tenant_id: TENANT_ID,
      setting_key: 'org_directory_visible_org_types',
      setting_value: '["member"]',
    }],
  };
  let mutated = false;
  const res = response();
  await dynamicDirectoryHandler(
    { method: 'GET', query: { mode: 'carousel', slug: 'organisations', seed: 'alpha' } },
    res,
    {
      supabase: database(state, {}, {
        organization: (db) => {
          if (!mutated) {
            mutated = true;
            db.system_settings[0].setting_value = '["partner"]';
          }
        },
      }),
      resolveTenant: async () => ({ id: TENANT_ID }),
      getTenantContext: async () => publicContext(),
      hasFeatureAccess: async () => true,
      resolveMemberExclusions: async () => [],
    },
  );

  assert.equal(res.statusCode, 409);
  assert.deepEqual(res.payload, { error: 'Directory authority changed; retry' });
});

test('carousel returns 409 when an eligibility field is deactivated during the scan', async () => {
  const state = {
    dynamic_directory: [directory()],
    organization: organizations(1200),
    preference_field: [{
      id: 'application-status',
      tenant_id: TENANT_ID,
      entity_scope: 'organization',
      name: 'application_status',
      is_active: true,
    }],
    system_settings: [{
      tenant_id: TENANT_ID,
      setting_key: 'org_directory_allowed_application_statuses',
      setting_value: '["approved"]',
    }],
  };
  let mutated = false;
  const res = response();
  await dynamicDirectoryHandler(
    { method: 'GET', query: { mode: 'carousel', slug: 'organisations', seed: 'alpha' } },
    res,
    {
      supabase: database(state, {}, {
        organization: (db) => {
          if (!mutated) {
            mutated = true;
            db.preference_field[0].is_active = false;
          }
        },
      }),
      resolveTenant: async () => ({ id: TENANT_ID }),
      getTenantContext: async () => publicContext(),
      hasFeatureAccess: async () => true,
      resolveMemberExclusions: async () => [],
    },
  );

  assert.equal(res.statusCode, 409);
  assert.deepEqual(res.payload, { error: 'Directory authority changed; retry' });
});

test('carousel projects only canonical verified domains as safe HTTPS URLs', async () => {
  const rows = organizations(2);
  const res = response();
  await dynamicDirectoryHandler(
    { method: 'GET', query: { mode: 'carousel', slug: 'organisations', limit: '10', seed: 'alpha' } },
    res,
    {
      supabase: database({
        dynamic_directory: [directory()],
        organization: rows,
        preference_field: [{
          id: 'verified-domains',
          tenant_id: TENANT_ID,
          entity_scope: 'organization',
          name: 'verified_domains',
          is_active: true,
        }],
        organization_preference_value: [
          {
            organization_id: rows[0].id,
            field_id: 'verified-domains',
            value: JSON.stringify(['example.test', 'https://ignored.example.test']),
          },
          {
            organization_id: rows[1].id,
            field_id: 'verified-domains',
            value: 'http://insecure.example.test',
          },
        ],
      }),
      resolveTenant: async () => ({ id: TENANT_ID }),
      getTenantContext: async () => publicContext(),
      hasFeatureAccess: async () => true,
      resolveMemberExclusions: async () => [],
    },
  );

  const byId = new Map(res.payload.records.map((row) => [row.id, row]));
  assert.equal(res.statusCode, 200);
  assert.equal(byId.get(rows[0].id).description, null);
  assert.equal(byId.get(rows[0].id).website_url, 'https://example.test');
  assert.equal(byId.get(rows[1].id).description, null);
  assert.equal(byId.get(rows[1].id).website_url, null);
});

test('carousel returns 409 when display authority mutates during the organization scan', async () => {
  const state = {
    dynamic_directory: [directory()],
    organization: organizations(1200),
  };
  let mutated = false;
  const res = response();
  await dynamicDirectoryHandler(
    { method: 'GET', query: { mode: 'carousel', slug: 'organisations', seed: 'alpha' } },
    res,
    {
      supabase: database(state, {}, {
        organization: (db) => {
          if (!mutated) {
            mutated = true;
            db.system_settings = [{
              tenant_id: TENANT_ID,
              setting_key: 'org_directory_show_title',
              setting_value: 'false',
            }];
          }
        },
      }),
      resolveTenant: async () => ({ id: TENANT_ID }),
      getTenantContext: async () => publicContext(),
      hasFeatureAccess: async () => true,
      resolveMemberExclusions: async () => [],
    },
  );

  assert.equal(res.statusCode, 409);
  assert.deepEqual(res.payload, { error: 'Directory authority changed; retry' });
});

test('carousel returns 409 when the saved filter authority mutates during the scan', async () => {
  const state = {
    dynamic_directory: [directory({ filter_field_id: 'sector', filter_value: 'listed' })],
    organization: organizations(1200),
    preference_field: [{
      id: 'sector',
      field_type: 'dropdown',
      tenant_id: TENANT_ID,
      entity_scope: 'organization',
      is_active: true,
    }],
    organization_preference_value: [{ id: 'match', organization_id: 'org-0000', field_id: 'sector', value: 'listed' }],
  };
  let mutated = false;
  const res = response();
  await dynamicDirectoryHandler(
    { method: 'GET', query: { mode: 'carousel', slug: 'organisations', seed: 'alpha' } },
    res,
    {
      supabase: database(state, {}, {
        organization: (db) => {
          if (!mutated) {
            mutated = true;
            db.preference_field[0].is_active = false;
          }
        },
      }),
      resolveTenant: async () => ({ id: TENANT_ID }),
      getTenantContext: async () => publicContext(),
      hasFeatureAccess: async () => true,
      resolveMemberExclusions: async () => [],
    },
  );

  assert.equal(res.statusCode, 409);
  assert.deepEqual(res.payload, { error: 'Directory authority changed; retry' });
});

test('carousel returns 409 when requester organisation changes during the scan', async () => {
  const rows = organizations(1200);
  let contextCalls = 0;
  const res = response();
  await dynamicDirectoryHandler(
    { method: 'GET', query: { mode: 'carousel', slug: 'organisations', seed: 'alpha' } },
    res,
    {
      supabase: database({
        dynamic_directory: [directory()],
        organization: rows,
      }),
      resolveTenant: async () => ({ id: TENANT_ID }),
      getTenantContext: async () => ({
        ...publicContext(),
        organizationId: rows[contextCalls++ === 0 ? 0 : 1].id,
      }),
      hasFeatureAccess: async () => true,
      resolveMemberExclusions: async () => [],
    },
  );

  assert.equal(res.statusCode, 409);
  assert.deepEqual(res.payload, { error: 'Directory authority changed; retry' });
});

test('carousel returns 409 when the verified-domain source mutates during the scan', async () => {
  const state = {
    dynamic_directory: [directory()],
    organization: organizations(1200),
    preference_field: [{
      id: 'verified-domains',
      tenant_id: TENANT_ID,
      entity_scope: 'organization',
      name: 'verified_domains',
      is_active: true,
    }],
    organization_preference_value: [],
  };
  let mutated = false;
  const res = response();
  await dynamicDirectoryHandler(
    { method: 'GET', query: { mode: 'carousel', slug: 'organisations', seed: 'alpha' } },
    res,
    {
      supabase: database(state, {}, {
        organization: (db) => {
          if (!mutated) {
            mutated = true;
            db.preference_field[0].is_active = false;
          }
        },
      }),
      resolveTenant: async () => ({ id: TENANT_ID }),
      getTenantContext: async () => publicContext(),
      hasFeatureAccess: async () => true,
      resolveMemberExclusions: async () => [],
    },
  );

  assert.equal(res.statusCode, 409);
  assert.deepEqual(res.payload, { error: 'Directory authority changed; retry' });
});

test('requester organisation remains visible despite global exclusions', async () => {
  const rows = organizations(3);
  const res = response();
  await dynamicDirectoryHandler(
    { method: 'GET', query: { mode: 'carousel', slug: 'organisations', limit: '10', seed: 'alpha' } },
    res,
    {
      supabase: database({
        dynamic_directory: [directory()],
        organization: rows,
        system_settings: [
          {
            tenant_id: TENANT_ID,
            setting_key: 'org_directory_excluded_orgs',
            setting_value: JSON.stringify(rows.map((row) => row.id)),
          },
        ],
      }),
      resolveTenant: async () => ({ id: TENANT_ID }),
      getTenantContext: async () => ({
        ...publicContext(),
        isAuthenticated: true,
        organizationId: rows[0].id,
      }),
      hasFeatureAccess: async () => true,
      resolveMemberExclusions: async () => [],
    },
  );

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.payload.records.map((row) => row.id), [rows[0].id]);
});

test('carousel saved filters fail closed for fields owned by another tenant', async () => {
  const rows = organizations(2);
  const res = response();
  await dynamicDirectoryHandler(
    { method: 'GET', query: { mode: 'carousel', slug: 'organisations', limit: '10', seed: 'alpha' } },
    res,
    {
      supabase: database({
        dynamic_directory: [directory({ filter_field_id: 'foreign-field', filter_value: 'listed' })],
        organization: rows,
        preference_field: [{
          id: 'foreign-field',
          tenant_id: 'another-tenant',
          entity_scope: 'organization',
          is_active: true,
        }],
        organization_preference_value: rows.map((row) => ({
          organization_id: row.id,
          field_id: 'foreign-field',
          value: 'listed',
        })),
      }),
      resolveTenant: async () => ({ id: TENANT_ID }),
      getTenantContext: async () => publicContext(),
      hasFeatureAccess: async () => true,
      resolveMemberExclusions: async () => [],
    },
  );

  assert.equal(res.statusCode, 500);
  assert.equal(res.payload.records, undefined);
});

test('carousel saved-filter query failures return an error instead of broadening results', async () => {
  const res = response();
  await dynamicDirectoryHandler(
    { method: 'GET', query: { mode: 'carousel', slug: 'organisations' } },
    res,
    {
      supabase: database({
        dynamic_directory: [directory({ filter_field_id: 'sector', filter_value: 'listed' })],
        organization: organizations(2),
        preference_field: [{
          id: 'sector',
          tenant_id: TENANT_ID,
          entity_scope: 'organization',
          is_active: true,
        }],
      }, {
        organization_preference_value: { message: 'preference query failed', code: 'XX000' },
      }),
      resolveTenant: async () => ({ id: TENANT_ID }),
      getTenantContext: async () => publicContext(),
      hasFeatureAccess: async () => true,
      resolveMemberExclusions: async () => [],
    },
  );

  assert.equal(res.statusCode, 500);
  assert.deepEqual(res.payload, { error: 'Failed to fetch directory records' });
});

test('malformed organisation-directory settings fail closed', async () => {
  const res = response();
  await dynamicDirectoryHandler(
    { method: 'GET', query: { mode: 'carousel', slug: 'organisations' } },
    res,
    {
      supabase: database({
        dynamic_directory: [directory()],
        organization: organizations(2),
        system_settings: [{
          tenant_id: TENANT_ID,
          setting_key: 'org_directory_excluded_orgs',
          setting_value: '{bad-json',
        }],
      }),
      resolveTenant: async () => ({ id: TENANT_ID }),
      getTenantContext: async () => publicContext(),
      hasFeatureAccess: async () => true,
      resolveMemberExclusions: async () => [],
    },
  );

  assert.equal(res.statusCode, 500);
  assert.deepEqual(res.payload, { error: 'Failed to fetch directory records' });
});

test('handler denies a private directory before reading organisations', async () => {
  const res = response();
  await dynamicDirectoryHandler(
    { method: 'GET', query: { mode: 'carousel', slug: 'organisations' } },
    res,
    {
      supabase: database({
        dynamic_directory: [directory({ allowed_role_ids: ['role-member'] })],
        organization: organizations(100),
      }),
      resolveTenant: async () => ({ id: TENANT_ID }),
      getTenantContext: async () => publicContext(),
      hasFeatureAccess: async () => true,
      resolveMemberExclusions: async () => [],
    },
  );

  assert.equal(res.statusCode, 403);
  assert.deepEqual(res.payload, { error: 'Directory access denied' });
});

test('handler denies malformed private policy and inactive directories', async () => {
  const malformed = response();
  await dynamicDirectoryHandler(
    { method: 'GET', query: { mode: 'carousel', slug: 'organisations' } },
    malformed,
    {
      supabase: database({
        dynamic_directory: [directory({ allowed_role_ids: '{bad' })],
        organization: organizations(10),
      }),
      resolveTenant: async () => ({ id: TENANT_ID }),
      getTenantContext: async () => publicContext(),
      hasFeatureAccess: async () => true,
      resolveMemberExclusions: async () => [],
    },
  );
  assert.equal(malformed.statusCode, 403);

  const inactive = response();
  await dynamicDirectoryHandler(
    { method: 'GET', query: { mode: 'carousel', slug: 'organisations' } },
    inactive,
    {
      supabase: database({
        dynamic_directory: [directory({ is_active: false })],
        organization: organizations(10),
      }),
      resolveTenant: async () => ({ id: TENANT_ID }),
      getTenantContext: async () => publicContext(),
      hasFeatureAccess: async () => true,
      resolveMemberExclusions: async () => [],
    },
  );
  assert.equal(inactive.statusCode, 404);
});

test('handler supports a member directory in carousel mode', async () => {
  const res = response();
  await dynamicDirectoryHandler(
    { method: 'GET', query: { mode: 'carousel', slug: 'members' } },
    res,
    {
      supabase: database({
        dynamic_directory: [directory({ entity_type: 'member', slug: 'members' })],
      }),
      resolveTenant: async () => ({ id: TENANT_ID }),
      getTenantContext: async () => publicContext(),
      hasFeatureAccess: async () => true,
      resolveMemberExclusions: async () => [],
    },
  );
  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.entityType, 'member');
});

async function publicCarousel(state, query, hooks = {}, failures = {}) {
  const res = response();
  await dynamicDirectoryHandler({ method: 'GET', query: { mode: 'carousel', ...query } }, res, {
    supabase: database(state, failures, hooks),
    resolveTenant: async () => ({ id: TENANT_ID }),
    getTenantContext: async () => ({ tenantId: TENANT_ID, isAuthenticated: false }),
  });
  return res;
}

test('member carousel list and details independently gate effective Organisation Group names', async () => {
  const id = '33333333-3333-4333-8333-333333333333';
  for (const visibility of [undefined, { front: true }, { back: true }, true]) {
    const state = {
      member: [{ id, tenant_id: TENANT_ID, first_name: 'Public', last_name: 'Member',
        email: 'private@example.invalid', organization_id: 'org', organization_group_id: 'stale' }],
      organization: [{ id: 'org', tenant_id: TENANT_ID, organization_group_id: 'parent' }],
      organization_group: [
        { id: 'parent', tenant_id: TENANT_ID, name: 'Effective Group' },
        { id: 'stale', tenant_id: TENANT_ID, name: 'Stale Group' },
      ],
      system_settings: [
        { tenant_id: TENANT_ID, setting_key: 'member_directory_public_carousel_enabled', setting_value: 'true' },
        { tenant_id: TENANT_ID, setting_key: 'member_directory_display',
          setting_value: JSON.stringify({ show_organization_group: visibility }) },
      ],
    };
    for (const detail of [false, true]) {
      const res = response();
      await dynamicDirectoryHandler({ method: 'GET', query: { mode: 'carousel',
        source: 'primary-member', ...(detail ? { detail_id: id } : {}) } }, res, {
        supabase: database(state, {}, {}, Infinity, false),
        resolveTenant: async () => ({ id: TENANT_ID }),
        getTenantContext: async () => ({ tenantId: TENANT_ID, isAuthenticated: false }),
      });
      assert.equal(res.statusCode, 200, JSON.stringify(res.payload));
      const record = detail ? res.payload.detail.record : res.payload.records[0];
      const enabled = visibility === true || visibility?.[detail ? 'back' : 'front'] === true;
      assert.equal(record.organization_group_name, enabled ? 'Effective Group' : undefined);
      assert.equal('organization_group_id' in record, false);
      assert.doesNotMatch(JSON.stringify(res.payload), /Stale Group/);
    }
  }
});

test('carousel details hydrate only the selected eligible organization with published custom fields', async () => {
  const id = '11111111-1111-4111-8111-111111111111';
  const state = {
    dynamic_directory: [directory({ public_carousel_enabled: true })],
    organization: [{ id, tenant_id: TENANT_ID, name: 'Partner', logo_url: 'https://example.test/logo.png',
      description: 'Full partner description', phone: 'private phone', internal_notes: 'secret' }],
    system_settings: [{ tenant_id: TENANT_ID, setting_key: 'org_directory_core_publication',
      setting_value: JSON.stringify({ org_description: true }) }],
    preference_field: [
      { id: 'public-field', tenant_id: TENANT_ID, entity_scope: 'organization', is_active: true,
        label: 'Services', directory_visibility: ['directory-orgs'] },
      { id: 'private-field', tenant_id: TENANT_ID, entity_scope: 'organization', is_active: true, show_in_directory: false },
    ],
    organization_preference_value: [
      { id: 'v1', organization_id: id, field_id: 'public-field', value: 'Sector body' },
      { id: 'v2', organization_id: id, field_id: 'private-field', value: 'secret' },
    ],
  };
  // Use the same tenant-scoped database fixture but permit the full canonical
  // detail select, which is intentionally broader than logo-only list selects.
  const run = async (overrides = {}, hooks = {}) => {
    const res = response();
    await dynamicDirectoryHandler({ method: 'GET', query: { mode: 'carousel',
      slug: directory().slug, detail_id: id, ...overrides } }, res, {
      supabase: database(state, {}, hooks, Infinity, false),
      resolveTenant: async () => ({ id: TENANT_ID }),
      getTenantContext: async () => ({ tenantId: TENANT_ID, isAuthenticated: false }),
    });
    return res;
  };
  const result = await run();
  assert.equal(result.statusCode, 200);
  assert.equal(result.payload.detail.record.description, 'Full partner description');
  assert.equal(result.payload.detail.record.phone, undefined);
  assert.equal(result.payload.detail.record.internal_notes, undefined);
  assert.deepEqual(result.payload.detail.record.customValues, { 'public-field': 'Sector body' });
  assert.equal(result.headers['Cache-Control'], 'private, no-store, max-age=0');
  assert.equal((await run({ detail_id: '22222222-2222-4222-8222-222222222222' })).statusCode, 404);
  assert.equal((await run({ detail_id: ['bad'] })).statusCode, 400);
  let detailReads = 0;
  const changed = await run({}, { organization: (_state, query) => {
    if (query.selection === 'id,name,logo_url,website_url,phone,description' && ++detailReads === 2) {
      state.organization[0].description = 'Changed while loading';
    }
  } });
  assert.equal(changed.statusCode, 409);
  state.system_settings.push({ tenant_id: TENANT_ID, setting_key: 'org_directory_public_carousel_enabled', setting_value: 'true' });
  const primary = await run({ source: 'primary-organization' });
  assert.equal(primary.statusCode, 200);
  assert.equal(primary.payload.detail.config.directory.id, 'main');
  state.dynamic_directory[0].public_carousel_enabled = false;
  assert.equal((await run()).statusCode, 401);
});

test('primary member details retain member display controls and reject excluded records', async () => {
  const id = '33333333-3333-4333-8333-333333333333';
  const state = {
    member: [{ id, tenant_id: TENANT_ID, first_name: 'Public', last_name: 'Member',
      email: 'private@example.test', job_title: 'Hidden job', role_id: 'role-a', membership_paused: false,
      profile_photo_url: 'https://example.test/photo.png', linkedin_url: 'https://example.test/profile' }],
    system_settings: [
      { tenant_id: TENANT_ID, setting_key: 'member_directory_public_carousel_enabled', setting_value: 'true' },
      { tenant_id: TENANT_ID, setting_key: 'member_directory_display',
        setting_value: JSON.stringify({ show_job_title: { front: true, back: false }, show_linkedin: false }) },
    ],
  };
  const run = async () => {
    const res = response();
    await dynamicDirectoryHandler({ method: 'GET', query: { mode: 'carousel',
      source: 'primary-member', detail_id: id } }, res, {
      supabase: database(state, {}, {}, Infinity, false),
      resolveTenant: async () => ({ id: TENANT_ID }),
      getTenantContext: async () => ({ tenantId: TENANT_ID, isAuthenticated: false }),
    });
    return res;
  };
  const result = await run();
  assert.equal(result.statusCode, 200);
  assert.equal(result.payload.detail.record.first_name, 'Public');
  assert.equal(result.payload.detail.record.email, undefined);
  assert.equal(result.payload.detail.record.job_title, null);
  assert.equal(result.payload.detail.record.linkedin_url, null);
  assert.equal(result.payload.detail.record.role_id, 'role-a');

  // Withholding role_id when show_role is disabled for the detail view.
  state.system_settings[1].setting_value = JSON.stringify({
    show_job_title: { front: true, back: false },
    show_linkedin: false,
    show_role: { front: true, back: false },
  });
  const hiddenRole = await run();
  assert.equal(hiddenRole.statusCode, 200);
  assert.equal(hiddenRole.payload.detail.record.role_id, null);
  assert.deepEqual(hiddenRole.payload.detail.config.roles, []);

  state.member[0].show_in_directory = false;
  assert.equal((await run()).statusCode, 404);
});

test('organisation carousel name overrides are isolated from directory settings and require publication consent', async () => {
  for (const source of ['dynamic', 'primary-organization']) {
    for (const showTitle of [true, false]) {
      const state = {
        dynamic_directory: [directory({ public_carousel_enabled: true })],
        organization: organizations(1),
        system_settings: [
          { tenant_id: TENANT_ID, setting_key: 'org_directory_public_carousel_enabled', setting_value: 'true' },
          { tenant_id: TENANT_ID, setting_key: 'org_directory_show_title', setting_value: String(showTitle) },
          { tenant_id: TENANT_ID, setting_key: 'org_directory_show_logo', setting_value: 'false' },
        ],
      };
      const before = structuredClone(state);
      for (const option of [undefined, 'inherit', 'show', 'hide']) {
        const res = await publicCarousel(state, {
          source, slug: 'organisations',
          ...(option ? { organization_name_display: option } : {}),
        });
        assert.equal(res.statusCode, 200);
        assert.equal(res.payload.records[0].name,
          (option === 'show' || ((!option || option === 'inherit') && showTitle))
            ? 'Organisation 0' : null);
        assert.equal(res.payload.records[0].logo_url, null);
      }
      assert.deepEqual(state, before, 'display override must not persist policy changes');
      const invalid = await publicCarousel(state, { source, slug: 'organisations', organization_name_display: 'invalid' });
      assert.equal(invalid.statusCode, 400);
      state.dynamic_directory[0].public_carousel_enabled = false;
      state.system_settings[0].setting_value = 'false';
      const denied = await publicCarousel(state, { source, slug: 'organisations', organization_name_display: 'show' });
      assert.equal(denied.statusCode, 401);
      assert.equal(denied.payload.records, undefined);
    }
  }
});

test('organisation-name override does not suppress or expose member profile fields', async () => {
  const state = {
    dynamic_directory: [directory({ entity_type: 'member', public_carousel_enabled: true })],
    member: [{ id: 'member', tenant_id: TENANT_ID, first_name: 'Alex', last_name: 'Example', job_title: 'Private' }],
    system_settings: [{ tenant_id: TENANT_ID, setting_key: 'member_directory_display', setting_value: '{"show_job_title":false}' }],
  };
  for (const option of ['inherit', 'show', 'hide']) {
    const res = await publicCarousel(state, { slug: 'organisations', organization_name_display: option });
    assert.equal(res.statusCode, 200);
    assert.equal(res.payload.records[0].name, 'Alex Example');
    assert.equal(res.payload.records[0].job_title, null);
  }
});

for (const entity of ['member', 'organization']) {
  for (const source of ['dynamic', `primary-${entity}`]) {
    test(`public ${source}/${entity} requires exact consent and supports bounded global pages`, async () => {
      const key = entity === 'member' ? 'member_directory_public_carousel_enabled' : 'org_directory_public_carousel_enabled';
      const state = {
        dynamic_directory: [directory({ entity_type: entity, public_carousel_enabled: true })],
        system_settings: [{ tenant_id: TENANT_ID, setting_key: key, setting_value: 'true' }],
        [entity]: organizations(1205).map(row => ({ ...row, first_name: row.name, last_name: 'Member',
          email: 'private@example.test', mobile: 'private-phone', biography: 'private-biography',
          profile_photo_url: 'https://example.test/photo.png', job_title: 'Title' })),
      };
      const query = { source, ...(source === 'dynamic' ? { directory_id: 'directory-orgs' } : {}),
        seed: 'visit-seed', limit: '50' };
      const first = await publicCarousel(state, query);
      const second = await publicCarousel(state, { ...query, page: '2' });
      assert.equal(first.statusCode, 200);
      assert.equal(first.payload.total, 1205);
      assert.equal(first.payload.records.length, 50);
      const expected = seededOrganizationOrder(state[entity], 'visit-seed').map(row => row.id);
      assert.deepEqual([...first.payload.records, ...second.payload.records].map(row => row.id), expected.slice(0, 100));
      assert.equal(JSON.stringify(first.payload).includes('private'), false);
      for (const consent of [undefined, false, 'true', {}, 1]) {
        if (source === 'dynamic') state.dynamic_directory[0].public_carousel_enabled = consent;
        else state.system_settings[0].setting_value = consent === 'true' ? true : consent;
        const denied = await publicCarousel(state, query);
        assert.notEqual(denied.statusCode, 200);
        assert.equal(denied.payload.records, undefined);
      }
    });
  }
}

test('public member opt-outs, disabled/deleted suppression and field visibility precede pagination', async () => {
  const state = {
    dynamic_directory: [directory({ entity_type: 'member', public_carousel_enabled: true })],
    system_settings: [{ tenant_id: TENANT_ID, setting_key: 'member_directory_display',
      setting_value: JSON.stringify({ show_profile_photo: false, show_job_title: { front: false } }) }],
    member: [
      { id: 'allowed', tenant_id: TENANT_ID, first_name: 'Allowed', profile_photo_url: 'secret-photo', job_title: 'secret-job' },
      { id: 'optout', tenant_id: TENANT_ID, show_in_directory: false },
      { id: 'disabled', tenant_id: TENANT_ID, login_enabled: false },
      { id: 'deleted', tenant_id: TENANT_ID, email: 'deleted_123@deleted.local' },
    ],
  };
  const result = await publicCarousel(state, { slug: 'organisations' });
  assert.equal(result.statusCode, 200);
  assert.equal(result.payload.total, 1);
  assert.deepEqual(result.payload.records[0], { id: 'allowed', name: 'Allowed', profile_photo_url: null,
    job_title: null, organization_name: null, linkedin_url: null, bio: null });
});

test('public consent revoked during scan never returns records', async () => {
  const state = { dynamic_directory: [directory({ public_carousel_enabled: true })], organization: organizations(1200) };
  const result = await publicCarousel(state, { slug: 'organisations' }, {
    organization: db => { db.dynamic_directory[0].public_carousel_enabled = false; },
  });
  assert.notEqual(result.statusCode, 200);
  assert.equal(result.payload.records, undefined);
});

test('member opt-out after first inventory invalidates the entire response', async () => {
  const state = { dynamic_directory: [directory({ entity_type: 'member', public_carousel_enabled: true })],
    member: [{ id: 'm', tenant_id: TENANT_ID, first_name: 'Member' }] };
  let reads = 0;
  const result = await publicCarousel(state, { slug: 'organisations' }, {
    member: db => { if (++reads === 2) db.member[0].show_in_directory = false; },
  });
  assert.equal(result.statusCode, 409);
  assert.equal(result.payload.records, undefined);
});

test('member scan errors never become successful empty inventories', async () => {
  const result = await publicCarousel({
    dynamic_directory: [directory({ entity_type: 'member', public_carousel_enabled: true })],
  }, { slug: 'organisations' }, {}, { member: { message: 'scan unavailable' } });
  assert.equal(result.statusCode, 500);
  assert.equal(result.payload.records, undefined);
});

test('server row caps below requested batch size do not truncate the inventory', async () => {
  const state = { dynamic_directory: [directory({ public_carousel_enabled: true })], organization: organizations(1205) };
  const res = response();
  await dynamicDirectoryHandler({ method: 'GET', query: { mode: 'carousel', slug: 'organisations', seed: 'capped' } }, res, {
    supabase: database(state, {}, {}, 137),
    resolveTenant: async () => ({ id: TENANT_ID }),
    getTenantContext: async () => ({ tenantId: TENANT_ID, isAuthenticated: false }),
  });
  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.total, 1205);
});

test('primary member consent revocation during inventory fails closed', async () => {
  const state = {
    system_settings: [{ tenant_id: TENANT_ID, setting_key: 'member_directory_public_carousel_enabled', setting_value: 'true' }],
    member: [{ id: 'm', tenant_id: TENANT_ID, first_name: 'Member' }],
  };
  const result = await publicCarousel(state, { source: 'primary-member' }, {
    member: db => { db.system_settings[0].setting_value = 'false'; },
  });
  assert.notEqual(result.statusCode, 200);
  assert.equal(result.payload.records, undefined);
});

test('duplicate primary publication settings fail closed', async () => {
  const row = { tenant_id: TENANT_ID, setting_key: 'org_directory_public_carousel_enabled', setting_value: 'true' };
  const result = await publicCarousel({ system_settings: [row, row], organization: organizations(2) },
    { source: 'primary-organization' });
  assert.equal(result.statusCode, 401);
});

test('primary member role visibility is authoritative, but does not restrict dynamic members', async () => {
  const state = {
    dynamic_directory: [directory({ entity_type: 'member', public_carousel_enabled: true })],
    system_settings: [
      { tenant_id: TENANT_ID, setting_key: 'member_directory_public_carousel_enabled', setting_value: 'true' },
      { tenant_id: TENANT_ID, setting_key: 'member_directory_display', setting_value: '{"visible_role_ids":["visible"]}' },
    ],
    member: [
      { id: 'visible', tenant_id: TENANT_ID, role_id: 'visible' },
      { id: 'other', tenant_id: TENANT_ID, role_id: 'other' },
      { id: 'paused', tenant_id: TENANT_ID, role_id: 'visible', membership_paused: true },
    ],
  };
  const primary = await publicCarousel(state, { source: 'primary-member' });
  assert.equal(primary.statusCode, 200);
  assert.deepEqual(primary.payload.records.map(row => row.id), ['visible']);
  const dynamic = await publicCarousel(state, { source: 'dynamic', slug: 'organisations' });
  assert.equal(dynamic.statusCode, 200);
  assert.deepEqual(new Set(dynamic.payload.records.map(row => row.id)), new Set(['visible', 'other']));
  assert.equal('role_id' in primary.payload.records[0], false);
  assert.equal('email' in primary.payload.records[0], false);
  assert.equal('membership_paused' in primary.payload.records[0], false);
});

test('missing consent column preserves authenticated legacy slug reads and denies guests without metadata', async () => {
  const state = { dynamic_directory: [directory({ name: 'SECRET DIRECTORY', internal_notes: 'SECRET FILTER' })],
    organization: organizations(1) };
  const base = database(state);
  const compatible = { rpc: base.rpc, from(table) {
    const query = base.from(table);
    const originalSelect = query.select;
    query.select = function(selection) {
      if (table === 'dynamic_directory' && selection.includes('public_carousel_enabled')) {
        this.failure = { code: '42703', message: 'column missing' };
      }
      return originalSelect.call(this, selection);
    };
    return query;
  } };
  const result = response();
  await dynamicDirectoryHandler({ method: 'GET', query: { mode: 'carousel', slug: 'organisations' } }, result, {
    supabase: compatible, resolveTenant: async () => ({ id: TENANT_ID }),
    getTenantContext: async () => publicContext(), hasFeatureAccess: async () => true,
    resolveMemberExclusions: async () => [],
  });
  assert.equal(result.statusCode, 200);
  const guest = await publicCarousel(state, { slug: 'organisations' });
  assert.equal(guest.statusCode, 401);
  assert.equal(JSON.stringify(guest.payload).includes('SECRET'), false);
  assert.deepEqual(Object.keys(guest.payload), ['error']);
});

test('carousel request adapter preserves inherited headers and host context while removing directory slug', async () => {
  const headers = { authorization: 'Bearer fixture', host: 'tenant.example.test', cookie: 'fixture' };
  const request = Object.assign(Object.create({ get headers() { return headers; } }), {
    method: 'GET', query: { mode: 'carousel', slug: 'organisations' },
  });
  const result = response();
  let checked = 0;
  const check = req => {
    assert.equal(req.headers, headers);
    assert.equal(req.query.slug, undefined);
    checked++;
  };
  await dynamicDirectoryHandler(request, result, {
    supabase: database({ dynamic_directory: [directory()], organization: organizations(1) }),
    resolveTenant: async req => { check(req); return { id: TENANT_ID }; },
    getTenantContext: async req => { check(req); return publicContext(); },
    hasFeatureAccess: async () => true, resolveMemberExclusions: async () => [],
  });
  assert.equal(result.statusCode, 200);
  assert.ok(checked >= 3);
  assert.equal(request.query.slug, 'organisations');
});

test('primary organization exclusions override own-org status/type bypass', async () => {
  const state = {
    organization: [{ id: 'own', tenant_id: TENANT_ID, name: 'Own' }],
    system_settings: [{ tenant_id: TENANT_ID, setting_key: 'org_directory_excluded_orgs', setting_value: '["own"]' }],
  };
  const result = response();
  await dynamicDirectoryHandler({ method: 'GET', query: { mode: 'carousel', source: 'primary-organization' } }, result, {
    supabase: database(state), resolveTenant: async () => ({ id: TENANT_ID }),
    getTenantContext: async () => ({ ...publicContext(), organizationId: 'own' }),
    hasFeatureAccess: async () => true, resolveMemberExclusions: async () => [],
  });
  assert.equal(result.statusCode, 200);
  assert.equal(result.payload.total, 0);
});

test('member pause during a long inventory revokes the result', async () => {
  const state = { dynamic_directory: [directory({ entity_type: 'member', public_carousel_enabled: true })],
    member: [{ id: 'm', tenant_id: TENANT_ID, first_name: 'Member' }] };
  let reads = 0;
  const result = await publicCarousel(state, { slug: 'organisations' }, {
    member: db => { if (++reads === 2) db.member[0].membership_paused = true; },
  });
  assert.equal(result.statusCode, 409);
});

test('primary member role visibility revocation during inventory fails closed', async () => {
  const state = {
    system_settings: [
      { tenant_id: TENANT_ID, setting_key: 'member_directory_public_carousel_enabled', setting_value: 'true' },
      { tenant_id: TENANT_ID, setting_key: 'member_directory_display', setting_value: '{"visible_role_ids":["visible"]}' },
    ],
    member: [{ id: 'm', tenant_id: TENANT_ID, role_id: 'visible' }],
  };
  const result = await publicCarousel(state, { source: 'primary-member' }, {
    member: db => { db.system_settings[1].setting_value = '{"visible_role_ids":["other"]}'; },
  });
  assert.equal(result.statusCode, 409);
  assert.equal(result.payload.records, undefined);
});

// Snapshot fixtures model the SQL transport's minimal rows, not an alternate
// eligibility implementation. All actual filtering/projection helpers still run.
function snapshotTransport(state, onSnapshot = () => {}) {
  const columns = {
    dynamic_directory: 'id tenant_id slug entity_type is_active allowed_role_ids public_carousel_enabled filter_expression filter_field_id filter_value',
    system_settings: 'id tenant_id setting_key setting_value',
    preference_field: 'id tenant_id entity_scope is_active name field_type',
    organization: 'id tenant_id name logo_url',
    organization_preference_value: 'id organization_id field_id value',
  };
  const base = database(state);
  let snapshots = 0, reads = 0;
  return {
    get snapshots() { return snapshots; }, get reads() { return reads; },
    from(table) { reads++; return base.from(table); },
    async rpc(name, args) {
      assert.equal(name, 'organization_carousel_snapshot');
      assert.equal(args.p_tenant_id, TENANT_ID);
      onSnapshot(state, ++snapshots);
      const data = { version: 1, tenant_id: TENANT_ID };
      for (const [table, selection] of Object.entries(columns)) {
        data[table] = (state[table] || []).filter(row => table === 'organization_preference_value'
          || row.tenant_id === TENANT_ID).map(row => Object.fromEntries(
          selection.split(' ').filter(key => row[key] !== undefined).map(key => [key, row[key]])));
      }
      return { data: structuredClone(data), error: null };
    },
  };
}

async function snapshotRequest(db, query = {}, context = publicContext()) {
  const result = response();
  await dynamicDirectoryHandler({ method: 'GET', query: { mode: 'carousel', slug: 'organisations', ...query } }, result, {
    supabase: db, resolveTenant: async () => ({ id: TENANT_ID }),
    getTenantContext: async () => context, hasFeatureAccess: async () => true,
    resolveMemberExclusions: async () => [],
  });
  return result;
}

test('full handler snapshot path matches slow path with three RPCs and one discovery read', async () => {
  const state = {
    dynamic_directory: [directory({ filter_expression: { version: 1, root: {
      op: 'and', children: [{ field_id: 'partner', value: 'Partner' }],
    } } })],
    organization: organizations(20),
    preference_field: [
      { id: 'partner', tenant_id: TENANT_ID, entity_scope: 'organization', is_active: true, field_type: 'dropdown' },
      { id: 'domain', tenant_id: TENANT_ID, entity_scope: 'organization', is_active: true, name: 'verified_domains' },
    ],
    organization_preference_value: [
      { id: 'v1', organization_id: 'org-0001', field_id: 'partner', value: 'Partner' },
      { id: 'v2', organization_id: 'org-0001', field_id: 'domain', value: 'verified.example.test' },
    ],
  };
  const slow = await snapshotRequest(database(state));
  const fastDb = snapshotTransport(state);
  const fast = await snapshotRequest(fastDb);
  assert.equal(fast.statusCode, 200);
  assert.deepEqual(fast.payload, slow.payload);
  assert.equal(fastDb.snapshots, 3);
  assert.equal(fastDb.reads, 1, 'only dynamic source discovery may use REST helpers');
  assert.equal(JSON.stringify(fast.payload).includes('filter_expression'), false);
  assert.equal(JSON.stringify(fast.payload).includes('field_id'), false);
});

test('primary organisation snapshot matches eligibility/exclusions with no helper REST reads', async () => {
  const state = {
    organization: organizations(3),
    system_settings: [
      { tenant_id: TENANT_ID, setting_key: 'org_directory_allowed_application_statuses', setting_value: '["Approved"]' },
      { tenant_id: TENANT_ID, setting_key: 'org_directory_excluded_orgs', setting_value: '["org-0002"]' },
    ],
    preference_field: [{ id: 'status', tenant_id: TENANT_ID, entity_scope: 'organization', is_active: false, name: 'application_status' }],
    organization_preference_value: organizations(3).map(org => ({ id: org.id, organization_id: org.id, field_id: 'status', value: 'Approved' })),
  };
  const query = { source: 'primary-organization' };
  const fastDb = snapshotTransport(state);
  const fast = await snapshotRequest(fastDb, query);
  assert.equal(fast.statusCode, 200);
  assert.deepEqual(fast.payload, (await snapshotRequest(database(state), query)).payload);
  assert.equal(fast.payload.total, 2);
  assert.equal(fastDb.snapshots, 3);
  assert.equal(fastDb.reads, 0);
});

test('snapshot passes reject concurrent publication, exclusion, field and value revocation including final pass', async () => {
  for (const pass of [2, 3]) {
    for (const revoke of [
      state => { state.dynamic_directory[0].public_carousel_enabled = false; },
      state => { state.system_settings[0].setting_value = '["org-0000"]'; },
      state => { state.preference_field[0].is_active = false; },
      state => { state.organization_preference_value[0].value = 'Other'; },
      state => { state.organization.length = 0; state.organization_preference_value.length = 0; },
    ]) {
      const state = {
        dynamic_directory: [directory({ public_carousel_enabled: true, filter_expression: {
          version: 1, root: { op: 'and', children: [{ field_id: 'partner', value: 'Partner' }] },
        } })],
        organization: organizations(1),
        preference_field: [{ id: 'partner', tenant_id: TENANT_ID, entity_scope: 'organization', is_active: true, field_type: 'dropdown' }],
        organization_preference_value: [{ id: 'v', organization_id: 'org-0000', field_id: 'partner', value: 'Partner' }],
        system_settings: [{ tenant_id: TENANT_ID, setting_key: 'org_directory_excluded_orgs', setting_value: '[]' }],
      };
      const db = snapshotTransport(state, (current, count) => { if (count === pass) revoke(current); });
      const result = await snapshotRequest(db, {}, { tenantId: TENANT_ID, isAuthenticated: false });
      assert.ok([401, 403, 409].includes(result.statusCode), `revocation at pass ${pass} must deny`);
      assert.equal(result.payload.records, undefined);
    }
  }
});

test('snapshot path preserves unavailable expression-field errors and does not fall back', async () => {
  const state = { dynamic_directory: [directory({ filter_expression: { version: 1,
    root: { op: 'and', children: [{ field_id: 'missing', value: 'Partner' }] } } })], organization: organizations(1) };
  const db = snapshotTransport(state);
  const result = await snapshotRequest(db);
  assert.equal(result.statusCode, 500);
  assert.equal(db.reads, 1);
  assert.deepEqual(result.payload, (await snapshotRequest(database(state))).payload);
});

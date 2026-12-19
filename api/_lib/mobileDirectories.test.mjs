import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';
import handler from '../mobile/directories/index.js';
import { MOBILE_DIRECTORIES_ERROR_CODES } from './mobileDirectoriesAccess.js';
import { directorySchema } from '../public/directory-schema-contract.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');

const TENANT_ID = 'tenant-gfi';
const OTHER_TENANT = 'tenant-other';

function createResponse() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(name, value) {
      this.headers[name] = value;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

function createFakeDb(tables) {
  return {
    from(table) {
      const filters = [];
      const orderings = [];
      let limitCount = null;
      let rangeBounds = null;
      let wantsCount = false;
      const query = {
        select(cols, opts = {}) {
          if (opts?.count === 'exact') wantsCount = true;
          if (table === 'dynamic_directory' && typeof cols === 'string' && cols !== '*') {
            const allowed = new Set(directorySchema.dynamic_directory.split(' '));
            for (const col of cols.split(',').map((c) => c.trim()).filter(Boolean)) {
              if (!allowed.has(col)) {
                throw new Error(`column dynamic_directory.${col} does not exist`);
              }
            }
          }
          return query;
        },
        eq(col, val) { filters.push((row) => row[col] === val); return query; },
        in(col, vals) { filters.push((row) => vals.includes(row[col])); return query; },
        is(col, val) { filters.push((row) => (val === null ? (row[col] === null || row[col] === undefined) : row[col] === val)); return query; },
        neq(col, val) { filters.push((row) => row[col] !== val); return query; },
        like(col, pattern) {
          const regex = new RegExp(`^${String(pattern).replace(/%/g, '.*')}$`);
          filters.push((row) => regex.test(String(row[col] ?? '')));
          return query;
        },
        ilike(col, pattern) {
          const regex = new RegExp(`^${String(pattern).replace(/%/g, '.*')}$`, 'i');
          filters.push((row) => regex.test(String(row[col] ?? '')));
          return query;
        },
        not(col, op, pattern) {
          if (op === 'ilike') {
            const regex = new RegExp(`^${String(pattern).replace(/%/g, '.*')}$`, 'i');
            filters.push((row) => !regex.test(String(row[col] ?? '')));
          }
          return query;
        },
        or(expr) {
          const clauses = String(expr).split(',').map((s) => s.trim());
          filters.push((row) => clauses.some((clause) => {
            const [col, op, ...rest] = clause.split('.');
            const val = rest.join('.');
            if (op === 'is' && val === 'null') return row[col] === null || row[col] === undefined;
            if (op === 'neq' && val === 'false') return row[col] !== false;
            if (op === 'ilike') {
              const regex = new RegExp(`^${val.replace(/%/g, '.*')}$`, 'i');
              return regex.test(String(row[col] ?? ''));
            }
            return true;
          }));
          return query;
        },
        order(col, opts = {}) { orderings.push({ col, ascending: opts.ascending !== false }); return query; },
        limit(n) { limitCount = n; return query; },
        range(from, to) { rangeBounds = [from, to]; return query; },
        async maybeSingle() {
          const list = (tables[table] || []).filter((row) => filters.every((fn) => fn(row)));
          return { data: list[0] || null, error: null };
        },
        then(resolve, reject) {
          try {
            let list = (tables[table] || []).filter((row) => filters.every((fn) => fn(row)));
            const totalCount = list.length;
            if (orderings.length > 0) {
              list = [...list].sort((a, b) => {
                for (const { col, ascending } of orderings) {
                  const av = a[col] ?? '';
                  const bv = b[col] ?? '';
                  const cmp = String(av).localeCompare(String(bv));
                  if (cmp !== 0) return ascending ? cmp : -cmp;
                }
                return 0;
              });
            }
            if (rangeBounds) list = list.slice(rangeBounds[0], rangeBounds[1] + 1);
            if (limitCount !== null) list = list.slice(0, limitCount);
            resolve({ data: list, error: null, ...(wantsCount ? { count: totalCount } : {}) });
          } catch (err) {
            reject(err);
          }
        },
      };
      return query;
    },
  };
}

function createFixture(overrides = {}) {
  const tables = {
    role: overrides.roles || [
      { id: 'role-member', tenant_id: TENANT_ID, name: 'Member', excluded_features: [], is_admin: false },
      { id: 'role-partner', tenant_id: TENANT_ID, name: 'Partner', excluded_features: [], is_admin: false },
    ],
    tenant_mobile_navigation: overrides.navRows || [],
    system_settings: overrides.settings || [
      {
        tenant_id: TENANT_ID,
        setting_key: 'member_directory_display',
        setting_value: JSON.stringify({
          show_profile_photo: true,
          show_role: true,
          show_organization: true,
          show_organization_group: false,
          show_job_title: true,
          show_linkedin: true,
          show_bio_in_popup: true,
          show_email: { front: false, back: true },
        }),
      },
      { tenant_id: TENANT_ID, setting_key: 'org_directory_show_logo', setting_value: 'true' },
      { tenant_id: TENANT_ID, setting_key: 'org_directory_show_member_count', setting_value: 'true' },
      { tenant_id: TENANT_ID, setting_key: 'org_directory_excluded_orgs', setting_value: JSON.stringify(['org-excluded']) },
      { tenant_id: TENANT_ID, setting_key: 'org_directory_view_members_role_ids', setting_value: JSON.stringify(['role-member', 'role-partner']) },
    ],
    dynamic_directory: overrides.dynamicDirectories || [
      {
        id: 'dir-partners',
        tenant_id: TENANT_ID,
        name: 'Partner Directory',
        slug: 'partner-directory',
        description: 'Official GFI partners.',
        entity_type: 'organization',
        is_active: true,
        allowed_role_ids: [],
        filter_field_id: 'pf-org-tier',
        filter_value: 'Partner',
        filter_expression: null,
        show_members_on_card_back: true,
        core_field_visibility: null,
        back_field_order: null,
      },
      {
        id: 'dir-vip-members',
        tenant_id: TENANT_ID,
        name: 'VIP Members',
        slug: 'vip-members',
        description: 'Restricted to partner role.',
        entity_type: 'member',
        is_active: true,
        allowed_role_ids: ['role-partner'],
        filter_field_id: null,
        filter_value: null,
        filter_expression: null,
      },
      {
        id: 'dir-inactive',
        tenant_id: TENANT_ID,
        name: 'Old Directory',
        slug: 'old-directory',
        entity_type: 'organization',
        is_active: false,
        allowed_role_ids: [],
      },
    ],
    organization: overrides.organizations || [
      {
        id: 'org-1',
        tenant_id: TENANT_ID,
        name: 'Alpha Partners Ltd',
        directory_name: 'Alpha Partners',
        logo_url: 'https://cdn.example.org/alpha.png',
        website_url: 'https://alpha.example.org',
        phone: '+44 20 7946 0001',
        description: 'Global advisory partner.',
        invoicing_address: '10 Downing Street, London',
      },
      {
        id: 'org-2',
        tenant_id: TENANT_ID,
        name: 'Beta Corp',
        directory_name: null,
        logo_url: null,
        website_url: 'https://beta.example.org',
        phone: null,
        description: 'Not a partner.',
        invoicing_address: null,
      },
      {
        id: 'org-excluded',
        tenant_id: TENANT_ID,
        name: 'Hidden Org',
        directory_name: null,
        logo_url: null,
      },
    ],
    preference_field: overrides.preferenceFields || [
      {
        id: 'pf-org-tier',
        tenant_id: TENANT_ID,
        entity_scope: 'organization',
        label: 'Tier',
        field_type: 'picklist',
        options: JSON.stringify(['Partner', 'Standard']),
        is_active: true,
        is_filterable: true,
        display_order: 1,
        directory_visibility: { ids: ['dir-partners'], labels: {}, display: { 'dir-partners': { front: true, back: true } } },
      },
      {
        id: 'pf-mem-region',
        tenant_id: TENANT_ID,
        entity_scope: 'member',
        label: 'Region',
        field_type: 'select',
        options: JSON.stringify(['UK', 'EU']),
        is_active: true,
        is_filterable: true,
        display_order: 1,
        directory_visibility: { ids: ['main'], labels: {}, display: { main: { front: true, back: true } } },
      },
    ],
    organization_preference_value: overrides.orgPrefValues || [
      { id: 'opv-1', organization_id: 'org-1', field_id: 'pf-org-tier', value: 'Partner' },
      { id: 'opv-2', organization_id: 'org-2', field_id: 'pf-org-tier', value: 'Standard' },
    ],
    member_preference_value: overrides.memberPrefValues || [
      { id: 'mpv-1', member_id: 'mem-1', field_id: 'pf-mem-region', value: 'UK' },
    ],
    member: overrides.members || [
      {
        id: 'mem-1',
        tenant_id: TENANT_ID,
        first_name: 'Alice',
        last_name: 'Green',
        email: 'alice@alpha.example.org',
        job_title: 'Director',
        profile_photo_url: 'https://cdn.example.org/alice.jpg',
        linkedin_url: 'linkedin.com/in/alice-green',
        biography: 'Experienced nuclear medicine leader.',
        role_id: 'role-member',
        organization_id: 'org-1',
        show_in_directory: true,
        login_enabled: true,
      },
      {
        id: 'mem-hidden',
        tenant_id: TENANT_ID,
        first_name: 'Bob',
        last_name: 'OptOut',
        email: 'bob@alpha.example.org',
        role_id: 'role-member',
        organization_id: 'org-1',
        show_in_directory: false,
        login_enabled: true,
      },
      {
        id: 'mem-disabled',
        tenant_id: TENANT_ID,
        first_name: 'Carol',
        last_name: 'Disabled',
        email: 'carol@alpha.example.org',
        role_id: 'role-member',
        organization_id: 'org-1',
        show_in_directory: true,
        login_enabled: false,
      },
      {
        id: 'mem-deleted',
        tenant_id: TENANT_ID,
        first_name: 'Deleted',
        last_name: 'User',
        email: 'deleted_123@deleted.local',
        role_id: 'role-member',
        organization_id: 'org-1',
        show_in_directory: true,
        login_enabled: true,
      },
    ],
    member_department: [],
    department: [],
  };

  const session = overrides.session !== undefined
    ? overrides.session
    : { data: { tenantId: TENANT_ID, authMethod: 'bearer' } };
  const member = overrides.member !== undefined
    ? overrides.member
    : {
      id: 'mem-viewer',
      tenant_id: TENANT_ID,
      role_id: 'role-member',
      organization_id: 'org-1',
      email: 'viewer@alpha.example.org',
      member_excluded_features: [],
    };
  const user = overrides.user !== undefined ? overrides.user : null;

  const createOrgFilters = overrides.createOrgFilters || (() => ({
    async search({ search = '', sort = 'asc', page = 1, pageSize = 12 }) {
      const list = [
        {
          id: 'org-1',
          name: 'Alpha Partners',
          logo_url: 'https://cdn.example.org/alpha.png',
          domain: 'alpha.example.org',
          website_url: 'https://alpha.example.org',
          phone: '+44 20 7946 0001',
          description: 'Global advisory partner.',
          member_count: 1,
        },
        {
          id: 'org-2',
          name: 'Beta Corp',
          logo_url: null,
          domain: 'beta.example.org',
          website_url: 'https://beta.example.org',
          phone: null,
          description: 'Not a partner.',
          member_count: 0,
        },
      ].filter((o) => !search || o.name.toLowerCase().includes(search.toLowerCase()));
      if (sort === 'desc') list.reverse();
      return {
        organizations: list.slice((page - 1) * pageSize, page * pageSize),
        total: list.length,
        page,
        pageSize,
        fields: [{ key: 'custom:pf-org-tier', label: 'Tier', control: 'choice' }],
      };
    },
    async options({ fieldKey }) {
      return { fieldKey, options: [{ value: 'Partner', label: 'Partner' }] };
    },
  }));

  return {
    tables,
    deps: {
      db: createFakeDb(tables),
      readSession: async () => session,
      readMember: async () => member,
      readUser: async () => user,
      resolveShareBaseUrl: async () => 'https://gfi.example.org',
      createOrgFilters,
    },
  };
}

test('strictly GET-only: rejects POST/PUT/PATCH/DELETE with 405', async () => {
  const { deps } = createFixture();
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    const res = createResponse();
    await handler({ method, query: {} }, res, deps);
    assert.equal(res.statusCode, 405);
    assert.equal(res.headers.Allow, 'GET');
    assert.match(res.headers['Cache-Control'], /private.*no-store.*must-revalidate/);
  }
});

test('access gates: unauthenticated (401), tenant mismatch (403), Mobile Navigation disabled (403)', async () => {
  const unauth = createFixture({ session: null });
  let res = createResponse();
  await handler({ method: 'GET', query: { action: 'catalog' } }, res, unauth.deps);
  assert.equal(res.statusCode, 401);

  const mismatch = createFixture({
    member: { id: 'mem-1', tenant_id: OTHER_TENANT, role_id: 'role-member' },
  });
  res = createResponse();
  await handler({ method: 'GET', query: { action: 'catalog' } }, res, mismatch.deps);
  assert.equal(res.statusCode, 403);

  const disabled = createFixture({
    navRows: [{
      tenant_id: TENANT_ID,
      default_key: 'conference',
      items: [{ key: 'directories', enabled: false, order: 8, label: 'Directories', section: 'member' }],
    }],
  });
  res = createResponse();
  await handler({ method: 'GET', query: { action: 'catalog' } }, res, disabled.deps);
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.code, MOBILE_DIRECTORIES_ERROR_CODES.DESTINATION_DISABLED);
  assert.equal(res.body.destination, 'directories');
});

test('catalog returns core + role-permitted active dynamic directories and omits restricted/inactive ones', async () => {
  const { deps } = createFixture();
  const res = createResponse();
  await handler({ method: 'GET', query: { action: 'catalog' } }, res, deps);
  assert.equal(res.statusCode, 200);
  const dirs = res.body.data.directories;
  assert.deepEqual(
    dirs.map((d) => ({ kind: d.kind, slug: d.slug })),
    [
      { kind: 'core_organization', slug: 'organisation-directory' },
      { kind: 'core_member', slug: 'member-directory' },
      { kind: 'dynamic_organization', slug: 'partner-directory' },
    ],
  );
  assert.equal(dirs[2].shareUrl, 'https://gfi.example.org/directory/partner-directory');
});

test('core_organization list, detail, and excluded-org 404 enforcement', async () => {
  const { deps } = createFixture();

  // List
  let res = createResponse();
  await handler({ method: 'GET', query: { action: 'list', kind: 'core_organization', q: 'alpha' } }, res, deps);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.items.length, 1);
  assert.equal(res.body.data.items[0].name, 'Alpha Partners');
  assert.equal(res.body.data.items[0].canViewMembers, true);

  // Detail for eligible org (uses directory_name!)
  res = createResponse();
  await handler({ method: 'GET', query: { action: 'detail', kind: 'core_organization', id: 'org-1' } }, res, deps);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.entry.name, 'Alpha Partners');
  assert.equal(res.body.data.entry.canViewMembers, true);

  // Detail for excluded org -> 404
  res = createResponse();
  await handler({ method: 'GET', query: { action: 'detail', kind: 'core_organization', id: 'org-excluded' } }, res, deps);
  assert.equal(res.statusCode, 404);
});

test('dynamic_organization (e.g. partner-directory) enforces eligibility, role access, search, and detail scoping', async () => {
  const { deps } = createFixture();

  // List only returns org-1 (Tier = Partner), NOT org-2 (Standard)
  let res = createResponse();
  await handler({ method: 'GET', query: { action: 'list', kind: 'dynamic', slug: 'partner-directory' } }, res, deps);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.data.items.map((o) => o.id), ['org-1']);
  assert.equal(res.body.data.items[0].name, 'Alpha Partners');
  assert.equal(res.body.data.items[0].customFields[0].displayValue, 'Partner');

  // Detail for ineligible org-2 in partner-directory -> 404
  res = createResponse();
  await handler({ method: 'GET', query: { action: 'detail', kind: 'dynamic', slug: 'partner-directory', id: 'org-2' } }, res, deps);
  assert.equal(res.statusCode, 404);

  // Role-restricted dynamic directory -> 403
  res = createResponse();
  await handler({ method: 'GET', query: { action: 'list', kind: 'dynamic', slug: 'vip-members' } }, res, deps);
  assert.equal(res.statusCode, 403);
});

test('core_member enforces opt-out/disabled/deleted filtering, front/back email privacy, and view-biography RBAC', async () => {
  const { deps } = createFixture();

  // List: only mem-1 returned; email hidden on front (show_email.front = false)
  let res = createResponse();
  await handler({ method: 'GET', query: { action: 'list', kind: 'core_member' } }, res, deps);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.data.items.map((m) => m.id), ['mem-1']);
  assert.equal(res.body.data.items[0].email, null);
  assert.equal(res.body.data.items[0].organizationName, 'Alpha Partners');
  assert.equal(res.body.data.items[0].linkedinUrl, 'https://linkedin.com/in/alice-green');
  assert.ok(Array.isArray(res.body.data.availableFilters));

  // Optional includeFilters=false omits availableFilters for faster subsequent pages
  res = createResponse();
  await handler({ method: 'GET', query: { action: 'list', kind: 'core_member', includeFilters: 'false' } }, res, deps);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.availableFilters, undefined);

  // Detail: email visible on back (show_email.back = true) and biography visible
  res = createResponse();
  await handler({ method: 'GET', query: { action: 'detail', kind: 'core_member', id: 'mem-1' } }, res, deps);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.entry.email, 'alice@alpha.example.org');
  assert.equal(res.body.data.entry.biography, 'Experienced nuclear medicine leader.');

  // Biography redacted when membership.member-directory.view-biography is excluded
  const noBio = createFixture({
    roles: [{
      id: 'role-member',
      tenant_id: TENANT_ID,
      name: 'Member',
      excluded_features: ['membership.member-directory.view-biography'],
      is_admin: false,
    }],
  });
  res = createResponse();
  await handler({ method: 'GET', query: { action: 'detail', kind: 'core_member', id: 'mem-1' } }, res, noBio.deps);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.entry.biography, null);
});

test('org-members enforces source-directory scope and view-members role configuration', async () => {
  const { deps } = createFixture();

  // Eligible org-1 in partner-directory returns active visible member mem-1
  let res = createResponse();
  await handler({
    method: 'GET',
    query: { action: 'org-members', kind: 'dynamic', slug: 'partner-directory', organizationId: 'org-1' },
  }, res, deps);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.data.items.map((m) => m.id), ['mem-1']);

  // Ineligible org-2 in partner-directory -> 404
  res = createResponse();
  await handler({
    method: 'GET',
    query: { action: 'org-members', kind: 'dynamic', slug: 'partner-directory', organizationId: 'org-2' },
  }, res, deps);
  assert.equal(res.statusCode, 404);
});

test('api/mobile/directories/index.js bundles cleanly for Vercel serverless deployment', async () => {
  const result = await esbuild.build({
    entryPoints: [path.join(REPO_ROOT, 'api/mobile/directories/index.js')],
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
    external: ['@supabase/supabase-js'],
  });
  assert.equal(result.errors.length, 0);
  assert.ok(result.outputFiles[0].text.length > 0);
});

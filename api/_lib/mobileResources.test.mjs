import test from 'node:test';
import assert from 'node:assert/strict';
import esbuild from 'esbuild';
import handler from '../mobile/resources/index.js';

const TENANT_ID = 'tenant-1';
const OTHER_TENANT = 'tenant-2';
const ROLE_ID = 'role-member';
const OTHER_ROLE_ID = 'role-vip';
const MEMBER_ID = 'member-1';
const NOW = '2026-12-18T12:00:00.000Z';

function createResponse() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
  };
}

function createFakeDb(tables, signedCalls = []) {
  return {
    storage: {
      from(bucket) {
        return {
          async createSignedUrl(path, expiresIn, opts) {
            signedCalls.push({ bucket, path, expiresIn, opts });
            return { data: { signedUrl: `https://storage.example.com/signed/${bucket}/${path}` }, error: null };
          },
        };
      },
    },
    from(table) {
      let rows = [...(tables[table] || [])];
      const filters = [];
      const orders = [];
      let rangeBounds = null;
      let limitCount = null;

      const execute = () => {
        let out = rows.filter((row) => filters.every((fn) => fn(row)));
        if (orders.length > 0) {
          out.sort((a, b) => {
            for (const { col, ascending } of orders) {
              const av = a[col] ?? '';
              const bv = b[col] ?? '';
              const cmp = String(av).localeCompare(String(bv));
              if (cmp !== 0) return ascending ? cmp : -cmp;
            }
            return 0;
          });
        }
        if (rangeBounds) out = out.slice(rangeBounds[0], rangeBounds[1] + 1);
        if (limitCount !== null) out = out.slice(0, limitCount);
        return out;
      };

      const chain = {
        select() { return chain; },
        eq(col, val) { filters.push((r) => r[col] === val); return chain; },
        in(col, vals) { filters.push((r) => vals.includes(r[col])); return chain; },
        or() { return chain; },
        order(col, opts = {}) { orders.push({ col, ascending: opts.ascending !== false }); return chain; },
        range(from, to) { rangeBounds = [from, to]; return chain; },
        limit(n) { limitCount = n; return chain; },
        async maybeSingle() {
          const out = execute();
          return { data: out[0] || null, error: null };
        },
        then(resolve, reject) {
          Promise.resolve({ data: execute(), error: null }).then(resolve, reject);
        },
      };
      return chain;
    },
  };
}

function createFixture(overrides = {}) {
  const signedCalls = [];
  const tables = {
    role: overrides.role ?? [{ id: ROLE_ID, tenant_id: TENANT_ID, excluded_features: [], is_admin: false }],
    tenant_mobile_navigation: overrides.tenant_mobile_navigation ?? [],
    system_settings: overrides.system_settings ?? [
      { tenant_id: TENANT_ID, setting_key: 'resource_show_author', setting_value: 'true' },
    ],
    booking: overrides.booking ?? [],
    complex_event_booking: overrides.complex_event_booking ?? [],
    resource_category: overrides.resource_category ?? [
      {
        id: 'cat-1',
        tenant_id: TENANT_ID,
        name: 'Library',
        subcategories: ['Guides', 'Webinars'],
        display_order: 1,
        is_active: true,
        applies_to_content_types: ['Resources'],
        excluded_role_ids: [],
        subcategory_excluded_role_ids: {},
      },
      {
        id: 'cat-restricted',
        tenant_id: TENANT_ID,
        name: 'Restricted',
        subcategories: ['Board Docs'],
        display_order: 2,
        is_active: true,
        applies_to_content_types: ['Resources'],
        excluded_role_ids: [ROLE_ID],
        subcategory_excluded_role_ids: {},
      },
    ],
    resource: overrides.resource ?? [
      {
        id: 'r-pinned-pdf',
        tenant_id: TENANT_ID,
        title: 'Member Handbook 2026',
        description: 'Essential guide for members.',
        subcategories: ['Guides'],
        resource_type: 'download',
        target_url: `/api/storage/secure-url?bucket=private-uploads&path=${TENANT_ID}/uploads/handbook.pdf`,
        open_in_new_tab: true,
        image_url: 'https://cdn.example.com/handbook.jpg',
        release_date: '2026-12-01T09:00:00.000Z',
        is_public: false,
        allowed_role_ids: [],
        tags: ['handbook', 'pdf'],
        author_name: 'Editorial Team',
        status: 'active',
        linked_events: null,
        member_group_id: null,
        is_pinned: true,
      },
      {
        id: 'r-video',
        tenant_id: TENANT_ID,
        title: 'Annual Keynote Recording',
        description: 'Watch the keynote replay.',
        subcategories: ['Webinars', 'Board Docs'],
        resource_type: 'video',
        target_url: 'https://vimeo.com/123456',
        open_in_new_tab: true,
        image_url: null,
        release_date: '2026-12-15T09:00:00.000Z',
        is_public: true,
        allowed_role_ids: [],
        tags: ['keynote'],
        author_name: 'Events Team',
        status: 'active',
        linked_events: null,
        member_group_id: null,
        is_pinned: false,
      },
      {
        id: 'r-future',
        tenant_id: TENANT_ID,
        title: 'Future Release',
        description: 'Not released yet.',
        subcategories: ['Guides'],
        resource_type: 'external_link',
        target_url: 'https://example.com/future',
        open_in_new_tab: true,
        image_url: null,
        release_date: '2026-12-30T09:00:00.000Z',
        is_public: true,
        allowed_role_ids: [],
        tags: [],
        author_name: null,
        status: 'active',
        linked_events: null,
        member_group_id: null,
        is_pinned: false,
      },
      {
        id: 'r-group-only',
        tenant_id: TENANT_ID,
        title: 'Group Private File',
        description: 'Belongs to a member group.',
        subcategories: ['Guides'],
        resource_type: 'download',
        target_url: 'https://example.com/group',
        open_in_new_tab: true,
        image_url: null,
        release_date: '2026-12-10T09:00:00.000Z',
        is_public: false,
        allowed_role_ids: [],
        tags: [],
        author_name: null,
        status: 'active',
        linked_events: null,
        member_group_id: 'group-1',
        is_pinned: false,
      },
      {
        id: 'r-role-gated',
        tenant_id: TENANT_ID,
        title: 'VIP Only Toolkit',
        description: 'Restricted by allowed_role_ids.',
        subcategories: ['Guides'],
        resource_type: 'external_link',
        target_url: 'https://example.com/vip',
        open_in_new_tab: true,
        image_url: null,
        release_date: '2026-12-10T09:00:00.000Z',
        is_public: false,
        allowed_role_ids: [OTHER_ROLE_ID],
        tags: [],
        author_name: null,
        status: 'active',
        linked_events: null,
        member_group_id: null,
        is_pinned: false,
      },
      {
        id: 'r-cat-restricted',
        tenant_id: TENANT_ID,
        title: 'Board Minutes',
        description: 'Restricted by category role exclusion.',
        subcategories: ['Board Docs'],
        resource_type: 'external_link',
        target_url: 'https://example.com/board',
        open_in_new_tab: true,
        image_url: null,
        release_date: '2026-12-10T09:00:00.000Z',
        is_public: false,
        allowed_role_ids: [],
        tags: [],
        author_name: null,
        status: 'active',
        linked_events: null,
        member_group_id: null,
        is_pinned: false,
      },
      {
        id: 'r-other-tenant',
        tenant_id: OTHER_TENANT,
        title: 'Foreign Resource',
        description: 'Must never leak.',
        subcategories: ['Guides'],
        resource_type: 'external_link',
        target_url: 'https://example.com/other',
        open_in_new_tab: true,
        image_url: null,
        release_date: '2026-12-10T09:00:00.000Z',
        is_public: true,
        allowed_role_ids: [],
        tags: [],
        author_name: null,
        status: 'active',
        linked_events: null,
        member_group_id: null,
        is_pinned: false,
      },
    ],
  };

  const session = overrides.session !== undefined
    ? overrides.session
    : { data: { tenantId: TENANT_ID, authMethod: 'bearer' } };
  const member = overrides.member !== undefined
    ? overrides.member
    : { id: MEMBER_ID, tenant_id: TENANT_ID, email: 'member@example.com', role_id: ROLE_ID, member_excluded_features: [] };

  return {
    signedCalls,
    deps: {
      db: createFakeDb(tables, signedCalls),
      now: () => NOW,
      readSession: async () => session,
      readMember: async () => member,
      readUser: async () => null,
      resolveShareBaseUrl: async () => 'https://portal.example.com',
      storageOrigin: 'https://storage.example.com',
    },
  };
}

test('write methods are rejected with 405 (strictly read-only)', async () => {
  const { deps } = createFixture();
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    const res = createResponse();
    await handler({ method, query: {} }, res, deps);
    assert.equal(res.statusCode, 405);
    assert.equal(res.headers.Allow, 'GET');
  }
});

test('auth, content.resources RBAC exclusion, and Mobile Navigation disablement fail closed', async () => {
  let res = createResponse();
  await handler({ method: 'GET', query: { action: 'list' } }, res, createFixture({ session: null }).deps);
  assert.equal(res.statusCode, 401);
  assert.equal(res.body.code, 'AUTHENTICATION_REQUIRED');

  res = createResponse();
  await handler(
    { method: 'GET', query: { action: 'list' } },
    res,
    createFixture({ role: [{ id: ROLE_ID, tenant_id: TENANT_ID, excluded_features: ['content.resources'], is_admin: false }] }).deps,
  );
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.code, 'MOBILE_RESOURCES_ACCESS_FORBIDDEN');

  res = createResponse();
  await handler(
    { method: 'GET', query: { action: 'list' } },
    res,
    createFixture({
      tenant_mobile_navigation: [{
        tenant_id: TENANT_ID,
        default_key: 'conference',
        items: [
          { key: 'conference', enabled: true, order: 0, label: 'Conference', section: 'member' },
          { key: 'member_groups', enabled: true, order: 1, label: 'Member Groups', section: 'member' },
          { key: 'announcements', enabled: true, order: 2, label: 'Announcements', section: 'member' },
          { key: 'about_me', enabled: true, order: 3, label: 'About Me', section: 'member' },
          { key: 'news', enabled: true, order: 4, label: 'News', section: 'member' },
          { key: 'blogs', enabled: true, order: 5, label: 'Blogs', section: 'member' },
          { key: 'resources', enabled: false, order: 6, label: 'Resources', section: 'member' },
          { key: 'checkin_desk', enabled: true, order: 7, label: 'Check-In Desk', section: 'staff' },
        ],
      }],
    }).deps,
  );
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.code, 'MOBILE_DESTINATION_DISABLED');
  assert.equal(res.body.destination, 'resources');
});

test('list enforces active/released/role/category/non-group gates, keeps pinned first, redacts private storage URLs, and supports filters', async () => {
  const { deps } = createFixture();
  const res = createResponse();
  await handler({ method: 'GET', query: { action: 'list' } }, res, deps);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.data.scope, { tenantId: TENANT_ID, userId: MEMBER_ID });

  // Pinned resource comes first even though r-video has a newer release_date
  assert.deepEqual(res.body.data.items.map((i) => i.id), ['r-pinned-pdf', 'r-video']);
  // Private upload locator is NEVER exposed in targetUrl
  assert.equal(res.body.data.items[0].targetUrl, null);
  assert.equal(res.body.data.items[0].requiresSignedDownload, true);
  // External link is exposed directly
  assert.equal(res.body.data.items[1].targetUrl, 'https://vimeo.com/123456');
  assert.equal(res.body.data.items[1].requiresSignedDownload, false);
  // Hidden subcategory 'Board Docs' is stripped from both resource and filter chips
  assert.deepEqual(res.body.data.items[1].subcategories, ['Webinars']);
  assert.deepEqual(res.body.data.availableSubcategories, ['Guides', 'Webinars']);
  assert.deepEqual(res.body.data.availableResourceTypes, ['download', 'video']);

  // Filter by resourceType
  const typeRes = createResponse();
  await handler({ method: 'GET', query: { action: 'list', resourceType: 'video' } }, typeRes, deps);
  assert.deepEqual(typeRes.body.data.items.map((i) => i.id), ['r-video']);
});

test('detail and download enforce visibility gates and mint 60s signed URLs for private files', async () => {
  const { deps, signedCalls } = createFixture();

  const detailRes = createResponse();
  await handler({ method: 'GET', query: { action: 'detail', id: 'r-pinned-pdf' } }, detailRes, deps);
  assert.equal(detailRes.statusCode, 200);
  assert.equal(detailRes.body.data.resource.requiresSignedDownload, true);
  assert.equal(detailRes.body.data.resource.targetUrl, null);
  assert.equal(detailRes.body.data.resource.shareUrl, 'https://portal.example.com/resources?resourceId=r-pinned-pdf');

  const dlRes = createResponse();
  await handler({ method: 'GET', query: { action: 'download', id: 'r-pinned-pdf' } }, dlRes, deps);
  assert.equal(dlRes.statusCode, 200);
  assert.equal(dlRes.body.data.expiresInSeconds, 60);
  assert.match(dlRes.body.data.downloadUrl, /^https:\/\/storage\.example\.com\/signed\/private-uploads\//);
  assert.equal(signedCalls.length, 1);

  // Restricted resource -> 404 on both detail and download
  const blockedRes = createResponse();
  await handler({ method: 'GET', query: { action: 'download', id: 'r-role-gated' } }, blockedRes, deps);
  assert.equal(blockedRes.statusCode, 404);
  assert.equal(blockedRes.body.code, 'MOBILE_RESOURCES_NOT_FOUND');
});

test('api/mobile/resources/index.js bundles cleanly for Vercel serverless deployment', async () => {
  const result = await esbuild.build({
    entryPoints: ['api/mobile/resources/index.js'],
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
    external: ['@supabase/supabase-js'],
  });
  assert.equal(result.errors.length, 0);
  assert.ok(result.outputFiles[0].text.length > 0);
});

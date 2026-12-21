import test from 'node:test';
import assert from 'node:assert/strict';
import esbuild from 'esbuild';
import handler from '../mobile/news/index.js';

const TENANT_ID = 'tenant-1';
const OTHER_TENANT = 'tenant-2';
const ROLE_ID = 'role-member';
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

function createFakeDb(tables) {
  return {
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
  const tables = {
    role: overrides.role ?? [{ id: ROLE_ID, tenant_id: TENANT_ID, excluded_features: [], is_admin: false }],
    tenant_mobile_navigation: overrides.tenant_mobile_navigation ?? [],
    system_settings: overrides.system_settings ?? [
      { tenant_id: TENANT_ID, setting_key: 'news_show_image', setting_value: 'true' },
      { tenant_id: TENANT_ID, setting_key: 'news_show_author', setting_value: 'true' },
    ],
    resource_category: overrides.resource_category ?? [
      {
        id: 'cat-1',
        tenant_id: TENANT_ID,
        name: 'General',
        subcategories: ['Announcements', 'Policy'],
        display_order: 1,
        is_active: true,
        applies_to_content_types: ['News'],
        excluded_role_ids: [],
        subcategory_excluded_role_ids: {},
      },
      {
        id: 'cat-restricted',
        tenant_id: TENANT_ID,
        name: 'Board',
        subcategories: ['Board Briefings'],
        display_order: 2,
        is_active: true,
        applies_to_content_types: ['News'],
        excluded_role_ids: [ROLE_ID],
        subcategory_excluded_role_ids: {},
      },
    ],
    news_post: overrides.news_post ?? [
      {
        id: 'n-published-1',
        tenant_id: TENANT_ID,
        title: 'Annual Conference Highlights',
        slug: 'annual-conference',
        author_name: 'Jane Editor',
        summary: 'Key takeaways from this year.',
        content: '<p>Full HTML article body</p>',
        feature_image_url: 'https://cdn.example.com/conf.jpg',
        feature_image_focal_point: { x: 40, y: 60 },
        subcategories: ['Announcements'],
        tags: ['conference', '2026'],
        status: 'published',
        published_date: '2026-12-10T09:00:00.000Z',
      },
      {
        id: 'n-draft-dup-slug',
        tenant_id: TENANT_ID,
        title: 'Annual Conference Highlights (Draft Copy)',
        slug: 'annual-conference',
        author_name: 'Jane Editor',
        summary: 'Draft copy sharing the same slug.',
        content: '<p>Draft body</p>',
        feature_image_url: null,
        feature_image_focal_point: null,
        subcategories: ['Announcements'],
        tags: ['draft'],
        status: 'draft',
        published_date: '2026-12-15T09:00:00.000Z',
      },
      {
        id: 'n-future',
        tenant_id: TENANT_ID,
        title: 'Scheduled Future Post',
        slug: 'future-post',
        author_name: 'Jane Editor',
        summary: 'Not live yet.',
        content: '<p>Future</p>',
        feature_image_url: null,
        feature_image_focal_point: null,
        subcategories: ['Policy'],
        tags: ['future'],
        status: 'published',
        published_date: '2026-12-25T09:00:00.000Z',
      },
      {
        id: 'n-restricted',
        tenant_id: TENANT_ID,
        title: 'Confidential Board Update',
        slug: 'board-update',
        author_name: 'Board Chair',
        summary: 'Restricted to board roles.',
        content: '<p>Secret</p>',
        feature_image_url: null,
        feature_image_focal_point: null,
        subcategories: ['Board Briefings'],
        tags: ['board'],
        status: 'published',
        published_date: '2026-12-12T09:00:00.000Z',
      },
      {
        id: 'n-published-2',
        tenant_id: TENANT_ID,
        title: 'Policy Update December',
        slug: 'policy-update-dec',
        author_name: 'Sam Policy',
        summary: 'New guidance for members.',
        content: '<p>Policy details</p>',
        feature_image_url: null,
        feature_image_focal_point: null,
        subcategories: ['Policy', 'Board Briefings'],
        tags: ['guidance'],
        status: 'published',
        published_date: '2026-12-14T09:00:00.000Z',
      },
      {
        id: 'n-other-tenant',
        tenant_id: OTHER_TENANT,
        title: 'Other Tenant News',
        slug: 'other-tenant',
        author_name: 'Other',
        summary: 'Must never leak.',
        content: '<p>Other</p>',
        feature_image_url: null,
        feature_image_focal_point: null,
        subcategories: ['Announcements'],
        tags: [],
        status: 'published',
        published_date: '2026-12-14T09:00:00.000Z',
      },
    ],
  };

  const session = overrides.session !== undefined
    ? overrides.session
    : { data: { tenantId: TENANT_ID, authMethod: 'bearer' } };
  const member = overrides.member !== undefined
    ? overrides.member
    : { id: MEMBER_ID, tenant_id: TENANT_ID, role_id: ROLE_ID, member_excluded_features: [] };

  return {
    deps: {
      db: createFakeDb(tables),
      now: () => NOW,
      readSession: async () => session,
      readMember: async () => member,
      readUser: async () => null,
      resolveShareBaseUrl: async () => 'https://portal.example.com',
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

test('auth, content.news RBAC exclusion, and Mobile Navigation disablement fail closed', async () => {
  // Unauthenticated
  let res = createResponse();
  await handler({ method: 'GET', query: { action: 'list' } }, res, createFixture({ session: null }).deps);
  assert.equal(res.statusCode, 401);
  assert.equal(res.body.code, 'AUTHENTICATION_REQUIRED');

  // Role excluded from content.news
  res = createResponse();
  await handler(
    { method: 'GET', query: { action: 'list' } },
    res,
    createFixture({ role: [{ id: ROLE_ID, tenant_id: TENANT_ID, excluded_features: ['content.news'], is_admin: false }] }).deps,
  );
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.code, 'MOBILE_NEWS_ACCESS_FORBIDDEN');

  // Disabled in Mobile App Navigation for bearer session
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
          { key: 'news', enabled: false, order: 4, label: 'News', section: 'member' },
          { key: 'checkin_desk', enabled: true, order: 5, label: 'Check-In Desk', section: 'staff' },
        ],
      }],
    }).deps,
  );
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.code, 'MOBILE_DESTINATION_DISABLED');
  assert.equal(res.body.destination, 'news');
});

test('list enforces published/non-future visibility, category role exclusions, search, subcategory filter, sort, pagination, and displaySettings', async () => {
  const { deps } = createFixture();
  const res = createResponse();
  await handler({ method: 'GET', query: { action: 'list' } }, res, deps);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.data.scope, { tenantId: TENANT_ID, userId: MEMBER_ID });

  // Only published, non-future, tenant-scoped, non-restricted articles appear; newest first
  assert.deepEqual(res.body.data.items.map((i) => i.id), ['n-published-2', 'n-published-1']);
  // Hidden subcategory 'Board Briefings' is trimmed from mixed-subcategory article and absent from filter chips
  assert.deepEqual(res.body.data.items[0].subcategories, ['Policy']);
  assert.deepEqual(res.body.data.availableSubcategories, ['Announcements', 'Policy']);
  assert.equal('content' in res.body.data.items[0], false);
  assert.equal('contentHtml' in res.body.data.items[0], false);

  // Search by tag
  const tagRes = createResponse();
  await handler({ method: 'GET', query: { action: 'list', q: '2026' } }, tagRes, deps);
  assert.deepEqual(tagRes.body.data.items.map((i) => i.id), ['n-published-1']);

  // Subcategory filter
  const subRes = createResponse();
  await handler({ method: 'GET', query: { action: 'list', subcategory: 'Policy' } }, subRes, deps);
  assert.deepEqual(subRes.body.data.items.map((i) => i.id), ['n-published-2']);

  // Sort oldest + pagination
  const pageRes = createResponse();
  await handler({ method: 'GET', query: { action: 'list', sort: 'oldest', page: '1', pageSize: '1' } }, pageRes, deps);
  assert.deepEqual(pageRes.body.data.items.map((i) => i.id), ['n-published-1']);
  assert.deepEqual(pageRes.body.data.pagination, {
    page: 1,
    pageSize: 1,
    total: 2,
    totalPages: 2,
    hasMore: true,
  });

  // news_show_author = false suppresses authorName
  const noAuthorRes = createResponse();
  await handler(
    { method: 'GET', query: { action: 'list' } },
    noAuthorRes,
    createFixture({
      system_settings: [
        { tenant_id: TENANT_ID, setting_key: 'news_show_image', setting_value: 'false' },
        { tenant_id: TENANT_ID, setting_key: 'news_show_author', setting_value: 'false' },
      ],
    }).deps,
  );
  assert.deepEqual(noAuthorRes.body.data.displaySettings, { showImage: false, showAuthor: false });
  assert.equal(noAuthorRes.body.data.items[0].authorName, null);
});

test('detail resolves published copy when a draft shares the same slug, and returns 404 for drafts, future, and restricted posts', async () => {
  const { deps } = createFixture();

  // Duplicate slug: returns published article, never draft
  const pubRes = createResponse();
  await handler({ method: 'GET', query: { action: 'detail', slug: 'annual-conference' } }, pubRes, deps);
  assert.equal(pubRes.statusCode, 200);
  assert.equal(pubRes.body.data.article.id, 'n-published-1');
  assert.equal(pubRes.body.data.article.contentHtml, '<p>Full HTML article body</p>');
  assert.equal(pubRes.body.data.article.shareUrl, 'https://portal.example.com/NewsView?slug=annual-conference');

  // Future-scheduled post -> 404
  const futureRes = createResponse();
  await handler({ method: 'GET', query: { action: 'detail', slug: 'future-post' } }, futureRes, deps);
  assert.equal(futureRes.statusCode, 404);
  assert.equal(futureRes.body.code, 'MOBILE_NEWS_NOT_FOUND');

  // Role-restricted category post -> 404
  const restrictedRes = createResponse();
  await handler({ method: 'GET', query: { action: 'detail', id: 'n-restricted' } }, restrictedRes, deps);
  assert.equal(restrictedRes.statusCode, 404);
  assert.equal(restrictedRes.body.code, 'MOBILE_NEWS_NOT_FOUND');
});

test('expired news posts are excluded from mobile list and detail endpoints', async () => {
  const { deps } = createFixture({
    news_post: [
      {
        id: 'n-live',
        tenant_id: TENANT_ID,
        title: 'Live Article',
        slug: 'shared-slug',
        summary: 'Still active',
        content: '<p>Active</p>',
        subcategories: ['Announcements'],
        tags: [],
        status: 'published',
        published_date: '2026-12-10T09:00:00.000Z',
        expiry_date: '2026-12-25T09:00:00.000Z',
      },
      {
        id: 'n-expired',
        tenant_id: TENANT_ID,
        title: 'Expired Article',
        slug: 'expired-only',
        summary: 'Expired',
        content: '<p>Expired</p>',
        subcategories: ['Announcements'],
        tags: [],
        status: 'published',
        published_date: '2026-12-01T09:00:00.000Z',
        expiry_date: '2026-12-18T12:00:00.000Z',
      },
      {
        id: 'n-expired-dup',
        tenant_id: TENANT_ID,
        title: 'Expired Duplicate Slug',
        slug: 'shared-slug',
        summary: 'Expired dup',
        content: '<p>Expired dup</p>',
        subcategories: ['Announcements'],
        tags: [],
        status: 'published',
        published_date: '2026-12-15T09:00:00.000Z',
        expiry_date: '2026-12-17T09:00:00.000Z',
      },
    ],
  });

  const listRes = createResponse();
  await handler({ method: 'GET', query: { action: 'list' } }, listRes, deps);
  assert.equal(listRes.statusCode, 200);
  assert.deepEqual(listRes.body.data.items.map((item) => item.id), ['n-live']);

  const expiredDetailRes = createResponse();
  await handler({ method: 'GET', query: { action: 'detail', slug: 'expired-only' } }, expiredDetailRes, deps);
  assert.equal(expiredDetailRes.statusCode, 404);

  const dupDetailRes = createResponse();
  await handler({ method: 'GET', query: { action: 'detail', slug: 'shared-slug' } }, dupDetailRes, deps);
  assert.equal(dupDetailRes.statusCode, 200);
  assert.equal(dupDetailRes.body.data.article.id, 'n-live');
});

test('api/mobile/news/index.js bundles cleanly for Vercel serverless deployment', async () => {
  const result = await esbuild.build({
    entryPoints: ['api/mobile/news/index.js'],
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
    external: ['@supabase/supabase-js'],
  });
  assert.equal(result.errors.length, 0);
  assert.ok(result.outputFiles[0].text.length > 0);
});

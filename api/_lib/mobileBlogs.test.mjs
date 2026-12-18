import test from 'node:test';
import assert from 'node:assert/strict';
import esbuild from 'esbuild';
import handler from '../mobile/blogs/index.js';

const TENANT_ID = 'tenant-1';
const OTHER_TENANT = 'tenant-2';
const ROLE_ID = 'role-member';
const MEMBER_ID = 'member-1';
const AUTHOR_ID = 'member-author-1';
const GUEST_WRITER_ID = 'guest-writer-1';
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
      { tenant_id: TENANT_ID, setting_key: 'article_display_name', setting_value: 'Insights' },
      { tenant_id: TENANT_ID, setting_key: 'article_show_author_bio', setting_value: 'true' },
      { tenant_id: TENANT_ID, setting_key: 'article_show_about_author_label', setting_value: 'true' },
      { tenant_id: TENANT_ID, setting_key: 'article_show_author_photo', setting_value: 'true' },
    ],
    member: overrides.memberRows ?? [
      {
        id: AUTHOR_ID,
        tenant_id: TENANT_ID,
        first_name: 'Ada',
        last_name: 'Lovelace',
        handle: 'adalovelace',
        profile_photo_url: 'https://cdn.example.com/ada.jpg',
        biography: 'Pioneer of analytical engines.',
      },
    ],
    guest_writer: overrides.guest_writer ?? [
      {
        id: GUEST_WRITER_ID,
        tenant_id: TENANT_ID,
        full_name: 'Dr. Grace Hopper',
        profile_photo_url: 'https://cdn.example.com/grace.jpg',
        biography: 'Guest contributor on compilers.',
      },
    ],
    resource_category: overrides.resource_category ?? [
      {
        id: 'cat-1',
        tenant_id: TENANT_ID,
        name: 'Topics',
        subcategories: ['Clinical', 'Research'],
        display_order: 1,
        is_active: true,
        applies_to_content_types: ['Articles'],
        excluded_role_ids: [],
        subcategory_excluded_role_ids: {},
      },
      {
        id: 'cat-restricted',
        tenant_id: TENANT_ID,
        name: 'Committee',
        subcategories: ['Committee Notes'],
        display_order: 2,
        is_active: true,
        applies_to_content_types: ['Articles'],
        excluded_role_ids: [ROLE_ID],
        subcategory_excluded_role_ids: {},
      },
    ],
    blog_post: overrides.blog_post ?? [
      {
        id: 'b-published-1',
        tenant_id: TENANT_ID,
        title: 'Advances in Clinical Practice',
        slug: 'clinical-practice',
        author_id: AUTHOR_ID,
        guest_writer_id: null,
        summary: 'Practical lessons from 2026.',
        content: '<p>Full blog HTML body</p>',
        feature_image_url: 'https://cdn.example.com/clinical.jpg',
        feature_image_focal_point: { x: 50, y: 30 },
        subcategories: ['Clinical'],
        tags: ['clinical', '2026'],
        status: 'published',
        published_date: '2026-12-10T09:00:00.000Z',
      },
      {
        id: 'b-draft-dup-slug',
        tenant_id: TENANT_ID,
        title: 'Advances in Clinical Practice (Draft)',
        slug: 'clinical-practice',
        author_id: AUTHOR_ID,
        guest_writer_id: null,
        summary: 'Draft duplicate slug.',
        content: '<p>Draft</p>',
        feature_image_url: null,
        feature_image_focal_point: null,
        subcategories: ['Clinical'],
        tags: ['draft'],
        status: 'draft',
        published_date: '2026-12-15T09:00:00.000Z',
      },
      {
        id: 'b-future',
        tenant_id: TENANT_ID,
        title: 'Future Scheduled Blog',
        slug: 'future-blog',
        author_id: AUTHOR_ID,
        guest_writer_id: null,
        summary: 'Scheduled for later.',
        content: '<p>Future</p>',
        feature_image_url: null,
        feature_image_focal_point: null,
        subcategories: ['Research'],
        tags: [],
        status: 'published',
        published_date: '2026-12-28T09:00:00.000Z',
      },
      {
        id: 'b-restricted',
        tenant_id: TENANT_ID,
        title: 'Committee Internal Reflection',
        slug: 'committee-reflection',
        author_id: AUTHOR_ID,
        guest_writer_id: null,
        summary: 'Restricted.',
        content: '<p>Secret</p>',
        feature_image_url: null,
        feature_image_focal_point: null,
        subcategories: ['Committee Notes'],
        tags: [],
        status: 'published',
        published_date: '2026-12-12T09:00:00.000Z',
      },
      {
        id: 'b-published-guest',
        tenant_id: TENANT_ID,
        title: 'Research Frontiers',
        slug: 'research-frontiers',
        author_id: null,
        guest_writer_id: GUEST_WRITER_ID,
        summary: 'Guest insight into new methods.',
        content: '<p>Guest HTML</p>',
        feature_image_url: null,
        feature_image_focal_point: null,
        subcategories: ['Research', 'Committee Notes'],
        tags: ['methods'],
        status: 'published',
        published_date: '2026-12-14T09:00:00.000Z',
      },
      {
        id: 'b-other-tenant',
        tenant_id: OTHER_TENANT,
        title: 'Other Tenant Blog',
        slug: 'other-tenant',
        author_id: null,
        guest_writer_id: null,
        summary: 'Must never leak.',
        content: '<p>Other</p>',
        feature_image_url: null,
        feature_image_focal_point: null,
        subcategories: ['Clinical'],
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

test('auth, content.articles RBAC exclusion, and Mobile Navigation disablement fail closed', async () => {
  let res = createResponse();
  await handler({ method: 'GET', query: { action: 'list' } }, res, createFixture({ session: null }).deps);
  assert.equal(res.statusCode, 401);
  assert.equal(res.body.code, 'AUTHENTICATION_REQUIRED');

  res = createResponse();
  await handler(
    { method: 'GET', query: { action: 'list' } },
    res,
    createFixture({ role: [{ id: ROLE_ID, tenant_id: TENANT_ID, excluded_features: ['content.articles'], is_admin: false }] }).deps,
  );
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.code, 'MOBILE_BLOGS_ACCESS_FORBIDDEN');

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
          { key: 'blogs', enabled: false, order: 5, label: 'Blogs', section: 'member' },
          { key: 'checkin_desk', enabled: true, order: 6, label: 'Check-In Desk', section: 'staff' },
        ],
      }],
    }).deps,
  );
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.code, 'MOBILE_DESTINATION_DISABLED');
  assert.equal(res.body.destination, 'blogs');
});

test('list resolves member and guest authors, enforces visibility/category role exclusions, search, filter, sort, and pagination', async () => {
  const { deps } = createFixture();
  const res = createResponse();
  await handler({ method: 'GET', query: { action: 'list' } }, res, deps);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.data.scope, { tenantId: TENANT_ID, userId: MEMBER_ID });
  assert.equal(res.body.data.displaySettings.displayName, 'Insights');

  assert.deepEqual(res.body.data.items.map((i) => i.id), ['b-published-guest', 'b-published-1']);
  assert.deepEqual(res.body.data.items[0].subcategories, ['Research']);
  assert.equal(res.body.data.items[0].author.name, 'Dr. Grace Hopper');
  assert.equal(res.body.data.items[0].author.isGuestWriter, true);
  assert.equal(res.body.data.items[1].author.name, 'Ada Lovelace');
  assert.equal(res.body.data.items[1].author.handle, 'adalovelace');
  assert.deepEqual(res.body.data.availableSubcategories, ['Clinical', 'Research']);
  assert.equal('contentHtml' in res.body.data.items[0], false);

  // Search by author name
  const authorRes = createResponse();
  await handler({ method: 'GET', query: { action: 'list', q: 'hopper' } }, authorRes, deps);
  assert.deepEqual(authorRes.body.data.items.map((i) => i.id), ['b-published-guest']);

  // Subcategory filter + sort + pagination
  const subRes = createResponse();
  await handler({ method: 'GET', query: { action: 'list', subcategory: 'Clinical', sort: 'title-asc', page: '1', pageSize: '5' } }, subRes, deps);
  assert.deepEqual(subRes.body.data.items.map((i) => i.id), ['b-published-1']);
  assert.equal(subRes.body.data.pagination.total, 1);
  assert.equal(subRes.body.data.pagination.hasMore, false);
});

test('detail resolves published copy over duplicate draft slug, includes author bio per settings, and returns 404 for hidden/draft/future posts', async () => {
  const { deps } = createFixture();

  const pubRes = createResponse();
  await handler({ method: 'GET', query: { action: 'detail', slug: 'clinical-practice' } }, pubRes, deps);
  assert.equal(pubRes.statusCode, 200);
  assert.equal(pubRes.body.data.article.id, 'b-published-1');
  assert.equal(pubRes.body.data.article.contentHtml, '<p>Full blog HTML body</p>');
  assert.equal(pubRes.body.data.article.author.biography, 'Pioneer of analytical engines.');
  assert.equal(pubRes.body.data.article.shareUrl, 'https://portal.example.com/ArticleView?slug=clinical-practice');

  const futureRes = createResponse();
  await handler({ method: 'GET', query: { action: 'detail', slug: 'future-blog' } }, futureRes, deps);
  assert.equal(futureRes.statusCode, 404);
  assert.equal(futureRes.body.code, 'MOBILE_BLOGS_NOT_FOUND');

  const restrictedRes = createResponse();
  await handler({ method: 'GET', query: { action: 'detail', id: 'b-restricted' } }, restrictedRes, deps);
  assert.equal(restrictedRes.statusCode, 404);
  assert.equal(restrictedRes.body.code, 'MOBILE_BLOGS_NOT_FOUND');
});

test('api/mobile/blogs/index.js bundles cleanly for Vercel serverless deployment', async () => {
  const result = await esbuild.build({
    entryPoints: ['api/mobile/blogs/index.js'],
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
    external: ['@supabase/supabase-js'],
  });
  assert.equal(result.errors.length, 0);
  assert.ok(result.outputFiles[0].text.length > 0);
});

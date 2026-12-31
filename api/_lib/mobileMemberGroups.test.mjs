import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';
const ROLE_MEMBER = '33333333-3333-4333-8333-333333333333';
const MEMBER_1 = '44444444-4444-4444-8444-444444444441';
const MEMBER_2 = '44444444-4444-4444-8444-444444444442';
const MEMBER_HIDDEN = '44444444-4444-4444-8444-444444444443';
const MEMBER_DELETED = '44444444-4444-4444-8444-444444444444';
const ORG_1 = '55555555-5555-4555-8555-555555555551';
const GROUP_OPEN = '66666666-6666-4666-8666-666666666661';
const GROUP_CLOSED = '66666666-6666-4666-8666-666666666662';
const GROUP_HIDDEN_JOINED = '66666666-6666-4666-8666-666666666663';
const GROUP_INACTIVE = '66666666-6666-4666-8666-666666666664';
const GROUP_FOREIGN = '66666666-6666-4666-8666-666666666665';
const GROUP_MANAGED = '66666666-6666-4666-8666-666666666666';
const FIELD_1 = '77777777-7777-4777-8777-777777777771';
const FIELD_HIDDEN = '77777777-7777-4777-8777-777777777772';
const SPONSOR_1 = '88888888-8888-4888-8888-888888888881';
const SPONSOR_CAT_1 = '88888888-8888-4888-8888-888888888882';
const RES_OWNED_PINNED = '99999999-9999-4999-8999-999999999991';
const RES_OWNED_DL = '99999999-9999-4999-8999-999999999992';
const RES_LINKED = '99999999-9999-4999-8999-999999999993';
const RES_HIDDEN_CAT = '99999999-9999-4999-8999-999999999994';
const RES_FUTURE = '99999999-9999-4999-8999-999999999995';
const EVT_SIMPLE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const EVT_DRAFT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
const EVT_PAST = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3';
const EVT_COMPLEX = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4';
const VAC_DIRECT = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';
const VAC_FORM = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2';
const VAC_CLOSED = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3';
const FORM_1 = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1';
const FORUM_CAT_1 = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1';
const THREAD_1 = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1';
const THREAD_LOCKED = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2';
const THREAD_HIDDEN = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee3';
const POST_1 = 'ffffffff-ffff-4fff-8fff-fffffffffff1';
const POST_HIDDEN = 'ffffffff-ffff-4fff-8fff-fffffffffff2';

const STORAGE_ORIGIN = 'https://storage.example.supabase.co';
const NOW_ISO = '2026-12-16T12:00:00.000Z';

async function bundleHandler() {
  const out = await build({
    entryPoints: ['api/mobile/member-groups/index.js'],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'esm',
    plugins: [{
      name: 'isolated-mobile-member-groups',
      setup(p) {
        p.onResolve({ filter: /\/(database|session|tenantContext)\.js$/ }, (a) => ({
          path: a.path.match(/([^/]+)\.js$/)[1],
          namespace: 'stub',
        }));
        p.onLoad({ filter: /.*/, namespace: 'stub' }, (a) => ({
          contents: {
            database: 'export const supabase = null;',
            session: 'export const getSession = async () => null; export const getSessionMember = async () => null; export const getSessionTenantUser = async () => null;',
            tenantContext: 'export const getTenantContext = async () => null; export const hasAdminAccess = async () => false; export const hasFeatureAccess = async () => true;',
          }[a.path],
          loader: 'js',
        }));
      },
    }],
  });
  return (await import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`)).default;
}

const handler = await bundleHandler();

function createMockDb(tables, { signedUrls = [] } = {}) {
  let idSeq = 1;
  const nextUuid = () => `00000000-0000-4000-8000-${String(idSeq++).padStart(12, '0')}`;

  function applyFilters(rows, filters) {
    return rows.filter((row) => filters.every((f) => {
      const val = row[f.col];
      if (f.op === 'eq') return val === f.val;
      if (f.op === 'neq') return val !== f.val;
      if (f.op === 'is') return f.val === null ? (val === null || val === undefined) : val === f.val;
      if (f.op === 'not_is') return f.val === null ? (val !== null && val !== undefined) : val !== f.val;
      if (f.op === 'in') return Array.isArray(f.val) && f.val.includes(val);
      if (f.op === 'ilike') {
        const re = new RegExp(`^${String(f.val).replace(/%/g, '.*').replace(/_/g, '.')}$`, 'i');
        return typeof val === 'string' && re.test(val);
      }
      if (f.op === 'imatch') return typeof val === 'string' && new RegExp(f.val, 'i').test(val);
      if (f.op === 'overlaps') {
        const arr = Array.isArray(val) ? val : [];
        return Array.isArray(f.val) && f.val.some((x) => arr.includes(x));
      }
      return true;
    }));
  }

  return {
    storage: {
      from(bucket) {
        return {
          async createSignedUrl(path, expiresIn, opts) {
            signedUrls.push({ bucket, path, expiresIn, opts });
            return { data: { signedUrl: `${STORAGE_ORIGIN}/signed/${bucket}/${path}?exp=${expiresIn}` }, error: null };
          },
        };
      },
    },
    from(table) {
      if (!tables[table]) tables[table] = [];
      const state = { filters: [], orders: [], range: null, limit: null, action: 'select', payload: null };

      const execute = () => {
        const rows = tables[table];
        if (state.action === 'insert') {
          const item = { id: state.payload.id || nextUuid(), created_at: NOW_ISO, ...state.payload };
          rows.push(item);
          return { data: [item], error: null };
        }
        if (state.action === 'update') {
          const matched = applyFilters(rows, state.filters);
          for (const row of matched) Object.assign(row, state.payload);
          return { data: matched, error: null };
        }
        if (state.action === 'delete') {
          const matched = applyFilters(rows, state.filters);
          const matchedSet = new Set(matched);
          tables[table] = rows.filter((r) => !matchedSet.has(r));
          return { data: matched, error: null };
        }
        let result = applyFilters(rows, state.filters).slice();
        for (const ord of state.orders) {
          result.sort((a, b) => {
            const av = a[ord.col] ?? '';
            const bv = b[ord.col] ?? '';
            const cmp = String(av).localeCompare(String(bv));
            return ord.ascending ? cmp : -cmp;
          });
        }
        if (state.range) result = result.slice(state.range[0], state.range[1] + 1);
        if (state.limit != null) result = result.slice(0, state.limit);
        return { data: result, error: null };
      };

      const q = {
        select() { return q; },
        eq(col, val) { state.filters.push({ op: 'eq', col, val }); return q; },
        neq(col, val) { state.filters.push({ op: 'neq', col, val }); return q; },
        is(col, val) { state.filters.push({ op: 'is', col, val }); return q; },
        not(col, op, val) {
          if (op === 'is') state.filters.push({ op: 'not_is', col, val });
          return q;
        },
        in(col, val) { state.filters.push({ op: 'in', col, val }); return q; },
        ilike(col, val) { state.filters.push({ op: 'ilike', col, val }); return q; },
        filter(col, op, val) { state.filters.push({ op, col, val }); return q; },
        overlaps(col, val) { state.filters.push({ op: 'overlaps', col, val }); return q; },
        order(col, opts = {}) { state.orders.push({ col, ascending: opts.ascending !== false }); return q; },
        range(from, to) { state.range = [from, to]; return q; },
        limit(n) { state.limit = n; return q; },
        insert(payload) { state.action = 'insert'; state.payload = payload; return q; },
        update(payload) { state.action = 'update'; state.payload = payload; return q; },
        delete() { state.action = 'delete'; return q; },
        async maybeSingle() {
          const r = execute();
          return r.error ? r : { data: r.data[0] || null, error: null };
        },
        async single() {
          const r = execute();
          if (r.error) return r;
          if (!r.data[0]) return { data: null, error: { message: 'Not found' } };
          return { data: r.data[0], error: null };
        },
        then(resolve, reject) { return Promise.resolve(execute()).then(resolve, reject); },
      };
      return q;
    },
  };
}

function createFixture() {
  const signedUrls = [];
  const tables = {
    role: [
      { id: ROLE_MEMBER, tenant_id: TENANT_A, excluded_features: [] },
    ],
    organization: [
      { id: ORG_1, tenant_id: TENANT_A, name: 'Acme Research' },
    ],
    member: [
      { id: MEMBER_1, tenant_id: TENANT_A, role_id: ROLE_MEMBER, first_name: 'Alice', last_name: 'Walker', email: 'alice@example.org', job_title: 'Lead Researcher', profile_photo_url: 'https://cdn.example/alice.jpg', show_in_directory: true, login_enabled: true, organization_id: ORG_1, member_excluded_features: [] },
      { id: MEMBER_2, tenant_id: TENANT_A, role_id: ROLE_MEMBER, first_name: 'Bob', last_name: 'Chair', email: 'bob@example.org', job_title: 'Director', profile_photo_url: 'https://cdn.example/bob.jpg', show_in_directory: true, login_enabled: true, organization_id: ORG_1, member_excluded_features: [] },
      { id: MEMBER_HIDDEN, tenant_id: TENANT_A, role_id: ROLE_MEMBER, first_name: 'Clara', last_name: 'SecretSurname', email: 'clara@example.org', job_title: 'Private Title', profile_photo_url: 'https://cdn.example/clara.jpg', show_in_directory: false, login_enabled: true, organization_id: ORG_1, member_excluded_features: [] },
      { id: MEMBER_DELETED, tenant_id: TENANT_A, role_id: ROLE_MEMBER, first_name: 'Old', last_name: 'User', email: 'deleted_123@deleted.local', show_in_directory: true, login_enabled: false, organization_id: null },
    ],
    member_group: [
      {
        id: GROUP_OPEN,
        tenant_id: TENANT_A,
        name: 'Clinical Research Group',
        description: '<p>Shared <b>clinical</b> protocols</p>',
        who_is_it_for: '<p>All researchers</p>',
        about_the_group: '<p>Quarterly meetings</p>',
        header_image_url: 'https://cdn.example/group-open.jpg',
        terms_of_reference: '<p>Follow group etiquette.</p>',
        is_active: true,
        hide_on_group_page: false,
        allow_self_join: true,
        self_join_closed: false,
        default_self_join_role: 'Member',
        allow_members_to_leave: true,
        roles: ['Chair', 'Member'],
        leadership_roles: ['Chair'],
        forum_enabled: true,
        forum_enabled_roles: [],
        resource_subcategories: ['Clinical'],
        events_enabled: true,
        complex_events_enabled: true,
        custom_field_values: { [FIELD_1]: 'UK & Ireland', [FIELD_HIDDEN]: 'Internal only' },
      },
      {
        id: GROUP_CLOSED,
        tenant_id: TENANT_A,
        name: 'Invite Only Board',
        description: '<p>Board members only</p>',
        is_active: true,
        hide_on_group_page: true,
        allow_self_join: false,
        roles: ['Board'],
      },
      {
        id: GROUP_HIDDEN_JOINED,
        tenant_id: TENANT_A,
        name: 'Private Working Group',
        description: '<p>Hidden from directory but joined</p>',
        is_active: true,
        hide_on_group_page: true,
        allow_self_join: false,
        allow_members_to_leave: true,
        roles: ['Chair', 'Member'],
      },
      {
        id: GROUP_INACTIVE,
        tenant_id: TENANT_A,
        name: 'Archived Group',
        is_active: false,
        allow_self_join: true,
      },
      {
        id: GROUP_FOREIGN,
        tenant_id: TENANT_B,
        name: 'Other Tenant Group',
        is_active: true,
        allow_self_join: true,
      },
      {
        id: GROUP_MANAGED,
        tenant_id: TENANT_A,
        name: 'Automatic Cohort',
        is_active: true,
        allow_self_join: true,
        allow_members_to_leave: false,
        default_self_join_role: 'Member',
        roles: ['Member'],
      },
    ],
    member_group_assignment: [
      { id: 'a1000000-0000-4000-8000-000000000001', tenant_id: TENANT_A, group_id: GROUP_OPEN, member_id: MEMBER_2, guest_id: null, group_role: 'Chair', is_group_admin: true, expires_at: null },
      { id: 'a1000000-0000-4000-8000-000000000002', tenant_id: TENANT_A, group_id: GROUP_OPEN, member_id: MEMBER_HIDDEN, guest_id: null, group_role: 'Member', is_group_admin: false, expires_at: null },
      { id: 'a1000000-0000-4000-8000-000000000003', tenant_id: TENANT_A, group_id: GROUP_OPEN, member_id: MEMBER_DELETED, guest_id: null, group_role: 'Member', is_group_admin: false, expires_at: null },
      { id: 'a1000000-0000-4000-8000-000000000004', tenant_id: TENANT_A, group_id: GROUP_HIDDEN_JOINED, member_id: MEMBER_1, guest_id: null, group_role: 'Chair', is_group_admin: true, expires_at: null },
      { id: 'a1000000-0000-4000-8000-000000000005', tenant_id: TENANT_A, group_id: GROUP_MANAGED, member_id: MEMBER_1, guest_id: null, group_role: 'Member', is_group_admin: false, expires_at: null },
    ],
    member_group_activity: [],
    system_settings: [
      {
        tenant_id: TENANT_A,
        setting_key: 'member_group_custom_fields',
        setting_value: JSON.stringify({
          revision: 1,
          fields: [
            { id: FIELD_1, name: 'Region', type: 'text', show_on_detail: true, choices: [] },
            { id: FIELD_HIDDEN, name: 'Admin Note', type: 'text', show_on_detail: false, choices: [] },
          ],
        }),
      },
      { tenant_id: TENANT_A, setting_key: 'member_group_default_terms_of_reference', setting_value: '<p>Tenant default terms.</p>' },
      { tenant_id: TENANT_A, setting_key: 'member_group_allow_terms_override', setting_value: 'true' },
    ],
    event_sponsor: [
      { id: SPONSOR_1, tenant_id: TENANT_A, name: 'BioTech Partner', logo_url: 'https://cdn.example/biotech.png', website_url: 'https://biotech.example', description: 'Supporting research' },
    ],
    member_group_sponsor_category: [
      { id: SPONSOR_CAT_1, tenant_id: TENANT_A, group_id: GROUP_OPEN, name: 'Gold Partners', display_order: 1 },
    ],
    member_group_sponsor_assignment: [
      { tenant_id: TENANT_A, group_id: GROUP_OPEN, sponsor_id: SPONSOR_1, category_id: SPONSOR_CAT_1, sponsorship_detail: 'Annual grant' },
    ],
    resource_category: [
      { id: 'rc1', tenant_id: TENANT_A, name: 'Clinical', subcategories: ['Clinical', 'RestrictedSub'], excluded_role_ids: [], subcategory_excluded_role_ids: { RestrictedSub: [ROLE_MEMBER] }, display_order: 1, is_active: true },
    ],
    resource: [
      { id: RES_OWNED_PINNED, tenant_id: TENANT_A, member_group_id: GROUP_OPEN, status: 'active', title: 'Pinned Handbook', description: 'Start here', resource_type: 'external_link', target_url: 'https://docs.example/handbook', is_group_pinned: true, published_date: '2026-01-01T00:00:00Z', subcategories: [] },
      { id: RES_OWNED_DL, tenant_id: TENANT_A, member_group_id: GROUP_OPEN, status: 'active', title: 'Protocol PDF', description: 'Downloadable PDF', resource_type: 'download', target_url: `/api/storage/secure-url?bucket=private-uploads&path=${TENANT_A}/uploads/protocol.pdf`, is_group_pinned: false, published_date: '2026-12-01T00:00:00Z', subcategories: [] },
      { id: RES_LINKED, tenant_id: TENANT_A, member_group_id: null, status: 'active', title: 'Tenant Clinical Guide', description: 'Linked via subcategory', resource_type: 'external_link', target_url: 'https://docs.example/clinical', is_group_pinned: true, published_date: '2026-12-10T00:00:00Z', subcategories: ['Clinical'] },
      { id: RES_HIDDEN_CAT, tenant_id: TENANT_A, member_group_id: GROUP_OPEN, status: 'active', title: 'Restricted Sub Resource', resource_type: 'external_link', target_url: 'https://docs.example/secret', published_date: '2026-12-12T00:00:00Z', subcategories: ['RestrictedSub'] },
      { id: RES_FUTURE, tenant_id: TENANT_A, member_group_id: GROUP_OPEN, status: 'active', title: 'Unreleased Resource', resource_type: 'external_link', target_url: 'https://docs.example/future', release_date: '2027-01-01T00:00:00Z', subcategories: [] },
    ],
    file_repository: [
      { id: 'fr1', tenant_id: TENANT_A, bucket: 'private-uploads', storage_path: `${TENANT_A}/uploads/protocol.pdf`, file_url: `/api/storage/secure-url?bucket=private-uploads&path=${TENANT_A}/uploads/protocol.pdf`, folder_id: null },
    ],
    file_repository_folder: [],
    gallery_photo: [],
    opportunity_document: [],
    event: [
      { id: EVT_SIMPLE, tenant_id: TENANT_A, member_group_id: GROUP_OPEN, title: 'Winter Workshop', description: 'Hands-on session', start_date: '2026-12-20T09:00:00Z', end_date: '2026-12-20T17:00:00Z', location: 'London', is_online: false, event_type: 'Workshop', status: 'published', event_state: 'published' },
      { id: EVT_DRAFT, tenant_id: TENANT_A, member_group_id: GROUP_OPEN, title: 'Secret Draft Event', start_date: '2026-12-22T09:00:00Z', status: 'draft', event_state: 'draft' },
      { id: EVT_PAST, tenant_id: TENANT_A, member_group_id: GROUP_OPEN, title: 'Autumn Webinar', start_date: '2026-10-01T09:00:00Z', end_date: '2026-10-01T11:00:00Z', is_online: true, status: 'published', event_state: 'published' },
    ],
    complex_event: [
      { id: EVT_COMPLEX, tenant_id: TENANT_A, member_group_id: GROUP_OPEN, title: 'Annual Symposium', start_date: '2027-02-10T09:00:00Z', end_date: '2027-02-12T17:00:00Z', is_online: false, status: 'published', event_state: 'published' },
    ],
    vacancy: [
      { id: VAC_DIRECT, tenant_id: TENANT_A, member_group_id: GROUP_OPEN, role_title: 'Secretary', role_description: 'Take minutes', status: 'open', closing_date: '2026-12-31', positions_available: 1, created_at: '2026-12-02T00:00:00Z' },
      { id: VAC_FORM, tenant_id: TENANT_A, member_group_id: GROUP_OPEN, role_title: 'Treasurer', role_description: 'Manage budget', status: 'open', closing_date: '2026-12-31', positions_available: 1, application_form_id: FORM_1, created_at: '2026-12-03T00:00:00Z' },
      { id: VAC_CLOSED, tenant_id: TENANT_A, member_group_id: GROUP_OPEN, role_title: 'Past Role', role_description: 'Expired', status: 'open', closing_date: '2026-11-01', positions_available: 1, created_at: '2026-10-01T00:00:00Z' },
    ],
    vacancy_application: [],
    form: [
      { id: FORM_1, tenant_id: TENANT_A, slug: 'treasurer-application', name: 'Treasurer Application Form', is_active: true },
    ],
    forum_category: [
      { id: FORUM_CAT_1, tenant_id: TENANT_A, group_id: GROUP_OPEN, name: 'Clinical Research Group', description: 'Group discussion', slug: 'clinical-research', is_active: true, created_at: '2026-01-01T00:00:00Z' },
    ],
    forum_thread: [
      { id: THREAD_1, tenant_id: TENANT_A, category_id: FORUM_CAT_1, title: 'Welcome Thread', is_pinned: true, is_locked: false, is_hidden: false, post_count: 1, view_count: 5, created_by: MEMBER_2, created_by_type: 'member', created_at: '2026-12-01T10:00:00Z', last_post_at: '2026-12-01T10:00:00Z' },
      { id: THREAD_LOCKED, tenant_id: TENANT_A, category_id: FORUM_CAT_1, title: 'Archived Policy', is_pinned: false, is_locked: true, is_hidden: false, post_count: 1, view_count: 2, created_by: MEMBER_2, created_by_type: 'member', created_at: '2026-12-02T10:00:00Z', last_post_at: '2026-12-02T10:00:00Z' },
      { id: THREAD_HIDDEN, tenant_id: TENANT_A, category_id: FORUM_CAT_1, title: 'Moderated Out', is_pinned: false, is_locked: false, is_hidden: true, post_count: 1, created_by: MEMBER_2, created_by_type: 'member', created_at: '2026-12-03T10:00:00Z' },
    ],
    forum_post: [
      {
        id: POST_1,
        tenant_id: TENANT_A,
        thread_id: THREAD_1,
        content: 'Hello from a hidden directory member',
        created_by: MEMBER_HIDDEN,
        created_by_type: 'member',
        is_hidden: false,
        is_deleted: false,
        created_at: '2026-12-01T10:05:00Z',
        image_urls: [
          `${STORAGE_ORIGIN}/storage/v1/object/public/public-assets/${TENANT_A}/forum/ok.png`,
          `${STORAGE_ORIGIN}/storage/v1/object/sign/private-uploads/${TENANT_A}/uploads/private.pdf`,
        ],
      },
      {
        id: POST_HIDDEN,
        tenant_id: TENANT_A,
        thread_id: THREAD_1,
        content: 'Hidden post should not appear',
        created_by: MEMBER_2,
        created_by_type: 'member',
        is_hidden: true,
        is_deleted: false,
        created_at: '2026-12-01T10:06:00Z',
      },
    ],
  };

  const db = createMockDb(tables, { signedUrls });
  const state = {
    session: { data: { tenantId: TENANT_A, authMethod: 'bearer' } },
    member: tables.member[0],
    user: null,
    tables,
    signedUrls,
    db,
  };

  state.call = async (method, { query = {}, body = {} } = {}) => {
    const res = {
      statusCode: 200,
      headers: {},
      body: null,
      setHeader(k, v) { this.headers[k] = v; },
      status(code) { this.statusCode = code; return this; },
      json(payload) { this.body = payload; return this; },
    };
    await handler(
      { method, query, body, headers: {} },
      res,
      {
        db,
        now: () => NOW_ISO,
        storageOrigin: STORAGE_ORIGIN,
        readSession: async () => state.session,
        readMember: async () => state.member,
        readUser: async () => state.user,
      },
    );
    return res;
  };

  return state;
}

test('auth, private headers, method checks, tenant mismatch, and RBAC exclusions fail closed', async () => {
  const f = createFixture();

  // Unsupported method
  const badMethod = await f.call('DELETE');
  assert.equal(badMethod.statusCode, 405);
  assert.match(badMethod.headers['Cache-Control'], /private.*no-store/);
  assert.match(badMethod.headers.Vary, /Authorization/);

  // Missing session
  f.session = null;
  const unauth = await f.call('GET', { query: { action: 'list' } });
  assert.equal(unauth.statusCode, 401);
  assert.equal(unauth.body.code, 'AUTHENTICATION_REQUIRED');

  // Tenant mismatch
  f.session = { data: { tenantId: TENANT_B, authMethod: 'bearer' } };
  const mismatch = await f.call('GET', { query: { action: 'list' } });
  assert.equal(mismatch.statusCode, 403);
  assert.equal(mismatch.body.code, 'MEMBER_GROUPS_ACCESS_FORBIDDEN');

  // Role exclusion
  f.session = { data: { tenantId: TENANT_A, authMethod: 'bearer' } };
  f.tables.role[0].excluded_features = ['membership.member-group-access'];
  const roleDenied = await f.call('GET', { query: { action: 'list' } });
  assert.equal(roleDenied.statusCode, 403);
  assert.equal(roleDenied.body.code, 'MEMBER_GROUPS_ACCESS_FORBIDDEN');

  // Member-level exclusion
  f.tables.role[0].excluded_features = [];
  f.member = { ...f.member, member_excluded_features: ['membership.member-group-access'] };
  const memberDenied = await f.call('GET', { query: { action: 'list' } });
  assert.equal(memberDenied.statusCode, 403);
});

test('directory list and detail enforce visibility, search, joinedOnly, custom fields, terms, and sponsors', async () => {
  const f = createFixture();

  const list = await f.call('GET', { query: { action: 'list' } });
  assert.equal(list.statusCode, 200);
  const ids = list.body.data.records.map((g) => g.id);
  // Visible: GROUP_MANAGED (joined), GROUP_OPEN (directory), GROUP_HIDDEN_JOINED (hidden but joined)
  assert.deepEqual(ids.sort(), [GROUP_HIDDEN_JOINED, GROUP_MANAGED, GROUP_OPEN].sort());
  const openCard = list.body.data.records.find((g) => g.id === GROUP_OPEN);
  assert.equal(openCard.openVacancyCount, 2); // VAC_DIRECT + VAC_FORM; VAC_CLOSED excluded
  assert.ok(list.body.data.records.every((g) => g.canOpen === true));

  const joined = await f.call('GET', { query: { action: 'list', joinedOnly: 'true' } });
  assert.deepEqual(joined.body.data.records.map((g) => g.id).sort(), [GROUP_HIDDEN_JOINED, GROUP_MANAGED].sort());

  const searched = await f.call('GET', { query: { action: 'list', search: 'protocols' } });
  assert.deepEqual(searched.body.data.records.map((g) => g.id), [GROUP_OPEN]);

  // Detail hides inactive, foreign, and non-joined closed groups
  for (const hiddenId of [GROUP_CLOSED, GROUP_INACTIVE, GROUP_FOREIGN]) {
    const res = await f.call('GET', { query: { action: 'detail', groupId: hiddenId } });
    assert.equal(res.statusCode, 404);
  }

  // A listed members-only group is flagged, and detail still refuses it
  const closed = f.tables.member_group.find((g) => g.id === GROUP_CLOSED);
  closed.hide_on_group_page = false;
  const relisted = await f.call('GET', { query: { action: 'list' } });
  assert.equal(relisted.body.data.records.find((g) => g.id === GROUP_CLOSED).canOpen, false);
  assert.equal((await f.call('GET', { query: { action: 'detail', groupId: GROUP_CLOSED } })).statusCode, 404);
  closed.hide_on_group_page = true;

  // Detail returns full member-facing payload for open group
  const detail = await f.call('GET', { query: { action: 'detail', groupId: GROUP_OPEN } });
  assert.equal(detail.statusCode, 200);
  assert.equal(detail.body.data.group.termsOfReference, '<p>Follow group etiquette.</p>');
  assert.equal(detail.body.data.group.hasTermsOfReference, true);
  assert.deepEqual(detail.body.data.group.customFields, [
    { id: FIELD_1, name: 'Region', type: 'text', value: 'UK & Ireland' },
  ]);
  assert.equal(detail.body.data.group.sponsors.categories.length, 1);
  assert.equal(detail.body.data.group.sponsors.categories[0].items[0].sponsor.name, 'BioTech Partner');
  assert.equal(detail.body.data.membership.isJoined, false);
  assert.equal(detail.body.data.membership.canJoin, true);
  assert.equal(detail.body.data.membership.requiresTermsAgreement, true);
  assert.equal(detail.body.data.sections.resources.locked, true);
  assert.equal(detail.body.data.sections.events.locked, true);
  assert.equal(detail.body.data.sections.forum.canRead, false);

  // When tenant disallows override, tenant default terms apply
  f.tables.system_settings.find((s) => s.setting_key === 'member_group_allow_terms_override').setting_value = 'false';
  const defaultTermsDetail = await f.call('GET', { query: { action: 'detail', groupId: GROUP_OPEN } });
  assert.equal(defaultTermsDetail.body.data.group.termsOfReference, '<p>Tenant default terms.</p>');
});

test('join and leave enforce terms, managed groups, sole-active-admin protection, and record activity', async () => {
  const f = createFixture();

  // Joining without terms agreement fails
  const noTerms = await f.call('POST', { body: { action: 'join', groupId: GROUP_OPEN } });
  assert.equal(noTerms.statusCode, 400);
  assert.equal(noTerms.body.code, 'MEMBER_GROUPS_TERMS_REQUIRED');

  // Joining with terms agreement succeeds and records activity
  const joined = await f.call('POST', { body: { action: 'join', groupId: GROUP_OPEN, termsAgreed: true } });
  assert.equal(joined.statusCode, 200);
  assert.equal(joined.body.data.joined, true);
  assert.equal(joined.body.data.groupRole, 'Member');
  assert.equal(f.tables.member_group_activity.length, 1);
  assert.equal(f.tables.member_group_activity[0].action, 'joined');

  // Duplicate join fails with 409
  const dupJoin = await f.call('POST', { body: { action: 'join', groupId: GROUP_OPEN, termsAgreed: true } });
  assert.equal(dupJoin.statusCode, 409);

  // Leaving managed group fails with 403
  const leaveManaged = await f.call('POST', { body: { action: 'leave', groupId: GROUP_MANAGED } });
  assert.equal(leaveManaged.statusCode, 403);
  assert.equal(leaveManaged.body.code, 'MEMBER_GROUPS_ACTION_FORBIDDEN');

  // Leaving when sole active group admin fails with 409 SOLE_ADMIN
  const leaveSoleAdmin = await f.call('POST', { body: { action: 'leave', groupId: GROUP_HIDDEN_JOINED } });
  assert.equal(leaveSoleAdmin.statusCode, 409);
  assert.equal(leaveSoleAdmin.body.code, 'MEMBER_GROUPS_SOLE_ADMIN');

  // Adding an expired admin does NOT unblock sole active admin
  f.tables.member_group_assignment.push({
    id: 'a1000000-0000-4000-8000-000000000099',
    tenant_id: TENANT_A,
    group_id: GROUP_HIDDEN_JOINED,
    member_id: MEMBER_2,
    guest_id: null,
    group_role: 'Chair',
    is_group_admin: true,
    expires_at: '2026-01-01T00:00:00Z',
  });
  const stillSole = await f.call('POST', { body: { action: 'leave', groupId: GROUP_HIDDEN_JOINED } });
  assert.equal(stillSole.statusCode, 409);

  // Adding an active co-admin allows leaving
  f.tables.member_group_assignment.push({
    id: 'a1000000-0000-4000-8000-000000000100',
    tenant_id: TENANT_A,
    group_id: GROUP_HIDDEN_JOINED,
    member_id: MEMBER_HIDDEN,
    guest_id: null,
    group_role: 'Chair',
    is_group_admin: true,
    expires_at: null,
  });
  const leftWithCoAdmin = await f.call('POST', { body: { action: 'leave', groupId: GROUP_HIDDEN_JOINED } });
  assert.equal(leftWithCoAdmin.statusCode, 200);
  assert.equal(leftWithCoAdmin.body.data.left, true);

  // Leaving normal joined group succeeds and records 'left' activity
  const left = await f.call('POST', { body: { action: 'leave', groupId: GROUP_OPEN } });
  assert.equal(left.statusCode, 200);
  assert.equal(left.body.data.left, true);
  assert.equal(f.tables.member_group_activity.length, 3);
  assert.equal(f.tables.member_group_activity[2].action, 'left');

  // Self-join closed blocks rejoining
  f.tables.member_group[0].self_join_closed = true;
  const closedJoin = await f.call('POST', { body: { action: 'join', groupId: GROUP_OPEN, termsAgreed: true } });
  assert.equal(closedJoin.statusCode, 403);
  assert.equal(closedJoin.body.code, 'MEMBER_GROUPS_ACTION_FORBIDDEN');
});

test('group members enforces leadership-first order, anonymizes hidden members, and blocks surname search', async () => {
  const f = createFixture();

  const res = await f.call('GET', { query: { action: 'members', groupId: GROUP_OPEN } });
  assert.equal(res.statusCode, 200);
  // MEMBER_2 (Chair, leader) first, then MEMBER_HIDDEN (anonymized); MEMBER_DELETED excluded
  assert.equal(res.body.data.records.length, 2);
  assert.equal(res.body.data.records[0].id, MEMBER_2);
  assert.equal(res.body.data.records[0].isLeader, true);
  assert.equal(res.body.data.records[0].organizationName, 'Acme Research');

  const hidden = res.body.data.records[1];
  assert.equal(hidden.id, MEMBER_HIDDEN);
  assert.equal(hidden.displayName, 'Clara S.');
  assert.equal(hidden.isAnonymized, true);
  assert.equal(hidden.profilePhotoUrl, null);
  assert.equal(hidden.jobTitle, null);
  assert.equal(hidden.organizationName, null);
  assert.equal('email' in hidden, false);

  // Searching by hidden surname returns zero results
  const surnameSearch = await f.call('GET', { query: { action: 'members', groupId: GROUP_OPEN, search: 'SecretSurname' } });
  assert.equal(surnameSearch.body.data.records.length, 0);

  // Searching by anonymized displayName finds Clara S.
  const safeSearch = await f.call('GET', { query: { action: 'members', groupId: GROUP_OPEN, search: 'Clara S.' } });
  assert.equal(safeSearch.body.data.records.length, 1);
});

test('resources enforce category hiding, pin order, non-member locking, and server-validated signed downloads', async () => {
  const f = createFixture();

  // Non-member sees locked resources without URLs and cannot download
  const lockedList = await f.call('GET', { query: { action: 'resources', groupId: GROUP_OPEN } });
  assert.equal(lockedList.statusCode, 200);
  assert.equal(lockedList.body.data.locked, true);
  // Pinned group-owned resource first, then linked tenant resource, then protocol PDF
  // RES_HIDDEN_CAT (subcategory excluded for ROLE_MEMBER) and RES_FUTURE (unreleased) are excluded
  assert.deepEqual(
    lockedList.body.data.records.map((r) => r.id),
    [RES_OWNED_PINNED, RES_LINKED, RES_OWNED_DL],
  );
  assert.equal(lockedList.body.data.records[0].isGroupPinned, true);
  assert.equal(lockedList.body.data.records[1].isGroupPinned, false); // linked tenant resource never group-pinned
  for (const r of lockedList.body.data.records) {
    assert.equal(r.locked, true);
    assert.equal(r.targetUrl, null);
    assert.equal(r.canDownload, false);
  }

  const deniedDownload = await f.call('GET', { query: { action: 'resource-download', groupId: GROUP_OPEN, resourceId: RES_OWNED_DL } });
  assert.equal(deniedDownload.statusCode, 403);

  // Join the group, then resources unlock and signed download works
  await f.call('POST', { body: { action: 'join', groupId: GROUP_OPEN, termsAgreed: true } });
  const unlocked = await f.call('GET', { query: { action: 'resources', groupId: GROUP_OPEN } });
  assert.equal(unlocked.body.data.locked, false);
  assert.equal(unlocked.body.data.records[0].targetUrl, 'https://docs.example/handbook');
  assert.equal(unlocked.body.data.records[2].canDownload, true);
  assert.equal(unlocked.body.data.records[2].targetUrl, null);

  const dl = await f.call('GET', { query: { action: 'resource-download', groupId: GROUP_OPEN, resourceId: RES_OWNED_DL } });
  assert.equal(dl.statusCode, 200);
  assert.match(dl.body.data.downloadUrl, /protocol\.pdf/);
  assert.equal(dl.body.data.expiresInSeconds, 60);
  assert.equal(f.signedUrls.length, 1);

  // Protected gallery_photo ref blocks download
  f.tables.gallery_photo.push({
    id: 'gp1',
    tenant_id: TENANT_A,
    bucket: 'private-uploads',
    storage_path: `${TENANT_A}/uploads/protocol.pdf`,
  });
  const blockedProtected = await f.call('GET', { query: { action: 'resource-download', groupId: GROUP_OPEN, resourceId: RES_OWNED_DL } });
  assert.equal(blockedProtected.statusCode, 404);
});

test('events exclude drafts, support filters, and lock for non-members', async () => {
  const f = createFixture();

  const locked = await f.call('GET', { query: { action: 'events', groupId: GROUP_OPEN } });
  assert.equal(locked.statusCode, 200);
  assert.equal(locked.body.data.locked, true);
  assert.equal(locked.body.data.pastCount, 1);
  // Draft and past excluded by default; simple + complex upcoming returned
  assert.deepEqual(locked.body.data.records.map((e) => e.id), [EVT_SIMPLE, EVT_COMPLEX]);
  assert.equal(locked.body.data.records[0].canBook, false);

  const withPast = await f.call('GET', { query: { action: 'events', groupId: GROUP_OPEN, includePast: 'true', deliveryMode: 'online' } });
  assert.deepEqual(withPast.body.data.records.map((e) => e.id), [EVT_PAST]);
});

test('vacancies enforce locking, closed toggle, direct interest, and linked form handoff', async () => {
  const f = createFixture();

  // Non-member sees locked vacancies and cannot express interest
  const lockedVac = await f.call('GET', { query: { action: 'vacancies', groupId: GROUP_OPEN } });
  assert.equal(lockedVac.statusCode, 200);
  assert.equal(lockedVac.body.data.locked, true);
  assert.equal(lockedVac.body.data.closedCount, 1);
  assert.deepEqual(lockedVac.body.data.records.map((v) => v.id), [VAC_FORM, VAC_DIRECT]);
  assert.equal(lockedVac.body.data.records[0].applicationForm, null);

  const lockedPost = await f.call('POST', { body: { action: 'express-vacancy-interest', groupId: GROUP_OPEN, vacancyId: VAC_DIRECT } });
  assert.equal(lockedPost.statusCode, 403);

  // Join group
  await f.call('POST', { body: { action: 'join', groupId: GROUP_OPEN, termsAgreed: true } });

  // Closed toggle includes expired vacancy
  const allVac = await f.call('GET', { query: { action: 'vacancies', groupId: GROUP_OPEN, includeClosed: 'true' } });
  assert.equal(allVac.body.data.records.length, 3);
  assert.equal(allVac.body.data.records[0].applicationForm.slug, 'treasurer-application');

  // Direct express interest succeeds, duplicate fails 409
  const directRes = await f.call('POST', { body: { action: 'express-vacancy-interest', groupId: GROUP_OPEN, vacancyId: VAC_DIRECT, message: 'Happy to help' } });
  assert.equal(directRes.statusCode, 200);
  assert.equal(directRes.body.data.mode, 'direct_interest');
  assert.equal(f.tables.vacancy_application.length, 1);

  const dupInterest = await f.call('POST', { body: { action: 'express-vacancy-interest', groupId: GROUP_OPEN, vacancyId: VAC_DIRECT } });
  assert.equal(dupInterest.statusCode, 409);

  // Form-linked vacancy returns form handoff without inserting vacancy_application
  const formRes = await f.call('POST', { body: { action: 'express-vacancy-interest', groupId: GROUP_OPEN, vacancyId: VAC_FORM } });
  assert.equal(formRes.statusCode, 200);
  assert.equal(formRes.body.data.mode, 'application_form');
  assert.equal(formRes.body.data.applicationForm.slug, 'treasurer-application');
  assert.equal(f.tables.vacancy_application.length, 1);

  // Closed vacancy fails 409
  const closedRes = await f.call('POST', { body: { action: 'express-vacancy-interest', groupId: GROUP_OPEN, vacancyId: VAC_CLOSED } });
  assert.equal(closedRes.statusCode, 409);
});

test('forum enforces membership, role gate, hidden exclusion, RBAC create/reply, and lock state', async () => {
  const f = createFixture();

  // Non-member cannot read group forum
  const denied = await f.call('GET', { query: { action: 'forum-threads', groupId: GROUP_OPEN } });
  assert.equal(denied.statusCode, 403);

  // Join group
  await f.call('POST', { body: { action: 'join', groupId: GROUP_OPEN, termsAgreed: true } });

  // Thread list omits hidden thread and orders pinned first
  const threads = await f.call('GET', { query: { action: 'forum-threads', groupId: GROUP_OPEN } });
  assert.equal(threads.statusCode, 200);
  assert.deepEqual(threads.body.data.records.map((t) => t.id), [THREAD_1, THREAD_LOCKED]);

  // Thread posts omit hidden post, anonymize hidden author, and strip private image URLs
  const posts = await f.call('GET', { query: { action: 'forum-posts', groupId: GROUP_OPEN, threadId: THREAD_1 } });
  assert.equal(posts.statusCode, 200);
  assert.equal(posts.body.data.records.length, 1);
  assert.equal(posts.body.data.records[0].authorName, 'Clara S.');
  assert.deepEqual(posts.body.data.records[0].imageUrls, [
    `${STORAGE_ORIGIN}/storage/v1/object/public/public-assets/${TENANT_A}/forum/ok.png`,
  ]);

  // A visible post can be reported; a hidden one cannot, and a failed email is not confirmed.
  const report = (postId) => f.call('POST', { body: { action: 'report-forum-post', groupId: GROUP_OPEN, threadId: THREAD_1, postId, reason: 'other' } });
  const reported = await report(POST_1);
  assert.equal(reported.statusCode, 503, 'the isolated test has no email transport');
  assert.equal((await report(POST_HIDDEN)).statusCode, 404);

  // Hidden thread returns 404
  const hiddenThread = await f.call('GET', { query: { action: 'forum-posts', groupId: GROUP_OPEN, threadId: THREAD_HIDDEN } });
  assert.equal(hiddenThread.statusCode, 404);

  // Create thread works when permitted
  const created = await f.call('POST', { body: { action: 'create-forum-thread', groupId: GROUP_OPEN, title: 'New Topic', content: 'Let us discuss.' } });
  assert.equal(created.statusCode, 200);
  assert.equal(created.body.data.thread.title, 'New Topic');

  // Reply to unlocked thread works and increments post_count
  const replied = await f.call('POST', { body: { action: 'reply-forum-thread', groupId: GROUP_OPEN, threadId: THREAD_1, content: 'Great point!', parentPostId: POST_1 } });
  assert.equal(replied.statusCode, 200);
  assert.equal(replied.body.data.post.parentPostId, POST_1);
  assert.equal(f.tables.forum_thread.find((t) => t.id === THREAD_1).post_count, 2);

  // Reply to locked thread fails 409 THREAD_LOCKED
  const lockedReply = await f.call('POST', { body: { action: 'reply-forum-thread', groupId: GROUP_OPEN, threadId: THREAD_LOCKED, content: 'Trying to reply' } });
  assert.equal(lockedReply.statusCode, 409);
  assert.equal(lockedReply.body.code, 'MEMBER_GROUPS_THREAD_LOCKED');

  // Forum create/reply RBAC exclusions block writes while reads still succeed
  f.tables.role[0].excluded_features = ['forum.threads.create', 'forum.threads.reply'];
  const createBlocked = await f.call('POST', { body: { action: 'create-forum-thread', groupId: GROUP_OPEN, title: 'Blocked', content: 'Nope' } });
  assert.equal(createBlocked.statusCode, 403);
  const replyBlocked = await f.call('POST', { body: { action: 'reply-forum-thread', groupId: GROUP_OPEN, threadId: THREAD_1, content: 'Nope' } });
  assert.equal(replyBlocked.statusCode, 403);
  const readStillOk = await f.call('GET', { query: { action: 'forum-threads', groupId: GROUP_OPEN } });
  assert.equal(readStillOk.statusCode, 200);
  assert.equal(readStillOk.body.data.permissions.canCreateThread, false);
  assert.equal(readStillOk.body.data.permissions.canReply, false);

  // Group forum_enabled_roles restricts access to matching group roles only
  f.tables.member_group[0].forum_enabled_roles = ['Chair'];
  const roleRestricted = await f.call('GET', { query: { action: 'forum-threads', groupId: GROUP_OPEN } });
  assert.equal(roleRestricted.statusCode, 403);
  const detailRestricted = await f.call('GET', { query: { action: 'detail', groupId: GROUP_OPEN } });
  assert.equal(detailRestricted.body.data.sections.forum.canRead, false);
});

test('detail succeeds for a non-member on a self-join group when sponsor tables are not installed (42P01)', async () => {
  const f = createFixture();
  f.tables.member_group_assignment = [];
  const origFrom = f.db.from.bind(f.db);
  f.db.from = (table) => {
    if (table === 'member_group_sponsor_assignment') {
      const err = Object.assign(new Error('relation "member_group_sponsor_assignment" does not exist'), { code: '42P01' });
      const failChain = {
        select() { return failChain; },
        eq() { return failChain; },
        then(resolve) { return resolve({ data: null, error: err }); },
      };
      return failChain;
    }
    return origFrom(table);
  };

  const res = await f.call('GET', { query: { action: 'detail', groupId: GROUP_OPEN } });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.membership.isJoined, false);
  assert.equal(res.body.data.membership.canJoin, true);
  assert.deepEqual(res.body.data.group.sponsors, { categories: [], uncategorized: [] });
});

test('dual-access tenant_user bearer session without memberId resolves linked member groups and detail', async () => {
  const f = createFixture();
  const IDENTITY_ID = '11111111-2222-4333-8444-555555555555';
  const MEMBERSHIP_ID = '22222222-3333-4444-8555-666666666666';

  f.tables.tenant_membership = [
    {
      id: MEMBERSHIP_ID,
      tenant_id: TENANT_A,
      identity_id: IDENTITY_ID,
      member_id: MEMBER_1,
      role: 'admin',
      status: 'active',
    },
  ];

  // Simulate mobile bearer login for a dual-access tenant admin (no memberId on session)
  f.session = {
    id: 'bearer-admin',
    data: {
      tenantId: TENANT_A,
      userType: 'tenant_user',
      tenantUserId: IDENTITY_ID,
      identityId: IDENTITY_ID,
      membershipId: MEMBERSHIP_ID,
      tenantUserEmail: 'alice@example.org',
      authMethod: 'bearer',
    },
  };
  f.member = null;
  f.user = {
    id: IDENTITY_ID,
    identity_id: IDENTITY_ID,
    tenant_id: TENANT_A,
    _sessionTenantId: TENANT_A,
    email: 'alice@example.org',
    first_name: 'Alice',
    last_name: 'Admin',
  };

  // joinedOnly=true returns MEMBER_1's joined groups (including hidden non-self-join group)
  const joinedList = await f.call('GET', { query: { action: 'list', joinedOnly: 'true' } });
  assert.equal(joinedList.statusCode, 200);
  assert.deepEqual(
    joinedList.body.data.records.map((g) => g.id),
    [GROUP_MANAGED, GROUP_HIDDEN_JOINED],
  );
  assert.equal(joinedList.body.data.records[0].membership.isJoined, true);

  // Detail succeeds on a joined non-self-join group
  const hiddenDetail = await f.call('GET', { query: { action: 'detail', groupId: GROUP_HIDDEN_JOINED } });
  assert.equal(hiddenDetail.statusCode, 200);
  assert.equal(hiddenDetail.body.data.membership.isJoined, true);
  assert.equal(hiddenDetail.body.data.sections.resources.locked, false);

  // Email fallback works when explicit links are absent and email is unique,
  // but refuses to guess when duplicate active member rows share the email.
  f.tables.tenant_membership = [];
  const emailList = await f.call('GET', { query: { action: 'list', joinedOnly: 'true' } });
  assert.equal(emailList.statusCode, 200);
  assert.equal(emailList.body.data.records.length, 2);

  f.tables.member.push({
    id: '44444444-4444-4444-8444-444444444499',
    tenant_id: TENANT_A,
    role_id: ROLE_MEMBER,
    email: 'alice@example.org',
    first_name: 'Alice',
    last_name: 'Duplicate',
    login_enabled: true,
  });
  const ambiguousList = await f.call('GET', { query: { action: 'list', joinedOnly: 'true' } });
  assert.equal(ambiguousList.statusCode, 200);
  assert.equal(ambiguousList.body.data.records.length, 0);
});

test('allowMembersToLeave and scheduled access_closes_at hide closed groups across mobile list, detail, and actions', async () => {
  const f = createFixture();
  const futureClose = '2026-12-17T00:00:00.000Z';
  const pastClose = '2026-12-16T11:59:59.000Z'; // NOW_ISO is 2026-12-16T12:00:00.000Z

  // Future access_closes_at remains visible and surfaces both allowMembersToLeave and accessClosesAt
  f.tables.member_group.find((g) => g.id === GROUP_MANAGED).access_closes_at = futureClose;
  const beforeCloseList = await f.call('GET', { query: { action: 'list', joinedOnly: 'true' } });
  assert.equal(beforeCloseList.statusCode, 200);
  const managedCard = beforeCloseList.body.data.records.find((g) => g.id === GROUP_MANAGED);
  assert.ok(managedCard);
  assert.equal(managedCard.allowMembersToLeave, false);
  assert.equal(managedCard.accessClosesAt, futureClose);

  const beforeCloseDetail = await f.call('GET', { query: { action: 'detail', groupId: GROUP_MANAGED } });
  assert.equal(beforeCloseDetail.statusCode, 200);
  assert.equal(beforeCloseDetail.body.data.group.allowMembersToLeave, false);
  assert.equal(beforeCloseDetail.body.data.group.accessClosesAt, futureClose);
  assert.equal(beforeCloseDetail.body.data.membership.canLeave, false);
  assert.equal(beforeCloseDetail.body.data.membership.leaveBlockedReason, 'managed_membership');

  // Once access_closes_at is reached, even joined members cannot see or access the group
  f.tables.member_group.find((g) => g.id === GROUP_MANAGED).access_closes_at = pastClose;
  f.tables.member_group.find((g) => g.id === GROUP_OPEN).access_closes_at = pastClose;

  const afterCloseList = await f.call('GET', { query: { action: 'list' } });
  assert.equal(afterCloseList.statusCode, 200);
  assert.equal(afterCloseList.body.data.records.some((g) => g.id === GROUP_MANAGED), false);
  assert.equal(afterCloseList.body.data.records.some((g) => g.id === GROUP_OPEN), false);

  const afterCloseJoined = await f.call('GET', { query: { action: 'list', joinedOnly: 'true' } });
  assert.equal(afterCloseJoined.statusCode, 200);
  assert.equal(afterCloseJoined.body.data.records.some((g) => g.id === GROUP_MANAGED), false);

  for (const action of ['detail', 'members', 'resources', 'events', 'vacancies']) {
    const res = await f.call('GET', { query: { action, groupId: GROUP_MANAGED } });
    assert.equal(res.statusCode, 404, `GET ${action} should 404 when group is auto-closed`);
    assert.equal(res.body.code, 'MEMBER_GROUPS_NOT_FOUND');
  }
  const joinClosed = await f.call('POST', { body: { action: 'join', groupId: GROUP_OPEN, termsAgreed: true } });
  assert.equal(joinClosed.statusCode, 404);
  assert.equal(joinClosed.body.code, 'MEMBER_GROUPS_NOT_FOUND');

  const leaveClosed = await f.call('POST', { body: { action: 'leave', groupId: GROUP_MANAGED } });
  assert.equal(leaveClosed.statusCode, 404);
  assert.equal(leaveClosed.body.code, 'MEMBER_GROUPS_NOT_FOUND');
});

test('linked events expose merged sponsors, detail metadata, and locked/unlocked full published agendas on mobile', async () => {
  const f = createFixture();
  const LINKED_COMPLEX_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa91';
  const LINKED_TRAINING_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa92';
  const TRACK_1 = '66666666-6666-4666-8666-666666666691';
  const SESSION_1 = '77777777-7777-4777-8777-777777777791';
  const SPEAKER_1 = '88888888-8888-4888-8888-888888888891';
  const SPONSOR_LINKED = '88888888-8888-4888-8888-888888888899';
  const EVT_SPONSOR_CAT = '88888888-8888-4888-8888-888888888898';

  f.tables.complex_event.push({
    id: LINKED_COMPLEX_ID,
    tenant_id: TENANT_A,
    member_group_id: null,
    title: 'Linked Annual Conference',
    start_date: '2027-03-10T09:00:00Z',
    end_date: '2027-03-11T17:00:00Z',
    timezone: 'Europe/London',
    location: 'Birmingham',
    is_online: false,
    status: 'published',
    event_state: 'published',
  });
  f.tables.event.push({
    id: LINKED_TRAINING_ID,
    tenant_id: TENANT_A,
    member_group_id: null,
    title: 'Linked Training Workshop',
    start_date: '2027-03-15T09:00:00Z',
    end_date: '2027-03-15T16:00:00Z',
    timezone: 'Europe/London',
    location: 'Online',
    is_online: true,
    is_training: true,
    status: 'published',
    event_state: 'published',
  });
  f.tables.member_group_linked_event = [
    { id: 'lnk-m1', tenant_id: TENANT_A, group_id: GROUP_OPEN, event_type: 'complex', event_id: LINKED_COMPLEX_ID, show_agenda: true, include_sponsors: true, display_order: 0 },
    { id: 'lnk-m2', tenant_id: TENANT_A, group_id: GROUP_OPEN, event_type: 'standard', event_id: LINKED_TRAINING_ID, show_agenda: true, include_sponsors: false, display_order: 1 },
  ];
  f.tables.complex_event_track = [
    { id: TRACK_1, tenant_id: TENANT_A, complex_event_id: LINKED_COMPLEX_ID, name: 'Plenary', colour: '#2563eb', display_order: 1 },
  ];
  f.tables.complex_event_session = [
    { id: SESSION_1, tenant_id: TENANT_A, complex_event_id: LINKED_COMPLEX_ID, complex_event_track_id: TRACK_1, title: 'Conference Keynote', description: 'Main talk', start_time: '2027-03-10T09:30:00Z', end_time: '2027-03-10T10:30:00Z', location: 'Auditorium', display_order: 1, speaker_ids: [SPEAKER_1], subcategory_keys: [] },
  ];
  f.tables.complex_event_session_track = [
    { tenant_id: TENANT_A, complex_event_session_id: SESSION_1, complex_event_track_id: TRACK_1 },
  ];
  f.tables.speaker = [
    { id: SPEAKER_1, tenant_id: TENANT_A, full_name: 'Prof Alex Reed', job_title: 'Chair', organization: 'Uni', biography: 'Chair of Nuclear Medicine', profile_photo_url: null },
  ];
  f.tables.event_agenda_item = [
    { id: 'tr-1', tenant_id: TENANT_A, event_id: LINKED_TRAINING_ID, start_date: '2027-03-15', start_time: '10:00:00', end_date: '2027-03-15', end_time: '11:30:00', description: 'Module 1', item_type: 'Lecture', location: 'Zoom', lms_url: 'https://lms.example/private', speaker_ids: [SPEAKER_1], sponsor_ids: [], sort_order: 1 },
  ];
  f.tables.event_sponsor.push({
    id: SPONSOR_LINKED,
    tenant_id: TENANT_A,
    name: 'Linked Pharma Sponsor',
    logo_url: 'https://cdn.example/pharma.png',
    website_url: 'https://pharma.example',
    description: 'Conference partner',
  });
  f.tables.event_sponsor_category = [
    { id: EVT_SPONSOR_CAT, tenant_id: TENANT_A, event_id: LINKED_COMPLEX_ID, event_type: 'complex', name: 'Conference Partners', display_order: 1 },
  ];
  f.tables.event_sponsor_assignment = [
    { tenant_id: TENANT_A, event_id: LINKED_COMPLEX_ID, event_type: 'complex', sponsor_id: SPONSOR_LINKED, category_id: EVT_SPONSOR_CAT, sponsorship_detail: 'Headline' },
  ];

  // Before joining: detail shows merged sponsors, linkedEvents, and locked agenda section
  const preDetail = await f.call('GET', { query: { action: 'detail', groupId: GROUP_OPEN } });
  assert.equal(preDetail.statusCode, 200);
  assert.equal(preDetail.body.data.group.linkedEvents.length, 2);
  assert.equal(preDetail.body.data.sections.agenda.available, true);
  assert.equal(preDetail.body.data.sections.agenda.locked, true);
  assert.equal(preDetail.body.data.sections.agenda.linkedEventCount, 2);
  assert.equal(preDetail.body.data.group.sponsors.categories.length, 2);
  assert.equal(preDetail.body.data.group.sponsors.categories[1].items[0].sponsor.name, 'Linked Pharma Sponsor');

  // Non-member calling action=agenda gets locked: true, agendas: []
  const lockedAgenda = await f.call('GET', { query: { action: 'agenda', groupId: GROUP_OPEN } });
  assert.equal(lockedAgenda.statusCode, 200);
  assert.equal(lockedAgenda.body.data.locked, true);
  assert.deepEqual(lockedAgenda.body.data.agendas, []);

  // Join the group -> agenda unlocks; unbooked member still has lmsUrl stripped
  await f.call('POST', { body: { action: 'join', groupId: GROUP_OPEN, termsAgreed: true } });
  const unlockedAgenda = await f.call('GET', { query: { action: 'agenda', groupId: GROUP_OPEN } });
  assert.equal(unlockedAgenda.statusCode, 200);
  assert.equal(unlockedAgenda.body.data.locked, false);
  assert.equal(unlockedAgenda.body.data.agendas.length, 2);
  assert.equal(unlockedAgenda.body.data.agendas[0].sessions[0].title, 'Conference Keynote');
  assert.equal(unlockedAgenda.body.data.agendas[0].sessions[0].speakers[0].fullName, 'Prof Alex Reed');
  assert.equal(unlockedAgenda.body.data.agendas[0].sessions[0].speakers[0].bio, 'Chair of Nuclear Medicine');
  assert.equal(unlockedAgenda.body.data.agendas[1].agendaLines[0].description, 'Module 1');
  assert.equal(unlockedAgenda.body.data.agendas[1].agendaLines[0].lmsUrl, null);

  // Confirm booking -> lmsUrl becomes available on the linked training agenda
  f.tables.booking = [
    { id: 'bk-m1', tenant_id: TENANT_A, event_id: LINKED_TRAINING_ID, member_id: MEMBER_1, attendee_email: 'alice@example.org', status: 'confirmed' },
  ];
  const bookedAgenda = await f.call('GET', { query: { action: 'agenda', groupId: GROUP_OPEN, eventId: LINKED_TRAINING_ID } });
  assert.equal(bookedAgenda.statusCode, 200);
  assert.equal(bookedAgenda.body.data.agendas.length, 1);
  assert.equal(bookedAgenda.body.data.agendas[0].agendaLines[0].lmsUrl, 'https://lms.example/private');
});

test('group resources stored under vault.iconn.app alias are downloadable on production storage origin', async () => {
  const f = createFixture();
  const PROD_ORIGIN = 'https://lvmzliemqnieeoruhkik.supabase.co';
  const vaultUrl = `https://vault.iconn.app/storage/v1/object/public/public-assets/${TENANT_A}/uploads/floor-plan.png`;
  const VAULT_RES_ID = '99999999-9999-4999-8999-999999999901';
  const FOLDER_ID = '88888888-8888-4888-8888-888888888801';

  f.tables.member_group_assignment.push({
    id: 'a-vault',
    tenant_id: TENANT_A,
    group_id: GROUP_OPEN,
    member_id: MEMBER_1,
    guest_id: null,
    group_role: 'Member',
    expires_at: null,
  });
  f.tables.file_repository_folder = [
    { id: FOLDER_ID, tenant_id: TENANT_A, member_group_id: GROUP_OPEN },
  ];
  f.tables.file_repository = [
    {
      id: 'fr-vault',
      tenant_id: TENANT_A,
      bucket: 'public-assets',
      storage_path: `${TENANT_A}/uploads/floor-plan.png`,
      file_url: vaultUrl,
      folder_id: FOLDER_ID,
    },
  ];
  f.tables.resource = [
    {
      id: VAULT_RES_ID,
      tenant_id: TENANT_A,
      member_group_id: GROUP_OPEN,
      title: 'Floor plan',
      status: 'active',
      resource_type: 'download',
      target_url: vaultUrl,
      subcategories: [],
      allowed_role_ids: [],
    },
  ];

  const makeCall = async (query) => {
    const res = {
      statusCode: 200,
      headers: {},
      body: null,
      setHeader(k, v) { this.headers[k] = v; },
      status(code) { this.statusCode = code; return this; },
      json(payload) { this.body = payload; return this; },
    };
    await handler(
      { method: 'GET', query, body: {}, headers: {} },
      res,
      {
        db: f.db,
        now: () => NOW_ISO,
        storageOrigin: PROD_ORIGIN,
        readSession: async () => f.session,
        readMember: async () => f.member,
        readUser: async () => f.user,
      },
    );
    return res;
  };

  const listRes = await makeCall({ action: 'resources', groupId: GROUP_OPEN });
  assert.equal(listRes.statusCode, 200);
  assert.equal(listRes.body.data.records.length, 1);
  assert.equal(listRes.body.data.records[0].title, 'Floor plan');
  assert.equal(listRes.body.data.records[0].canDownload, true);

  const dlRes = await makeCall({ action: 'resource-download', groupId: GROUP_OPEN, resourceId: VAULT_RES_ID });
  assert.equal(dlRes.statusCode, 200);
  assert.match(dlRes.body.data.downloadUrl, /floor-plan\.png/);
});

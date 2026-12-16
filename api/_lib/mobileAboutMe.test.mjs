import test from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { build } from 'esbuild';

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';
const ROLE_MEMBER = '33333333-3333-4333-8333-333333333333';
const MEMBER_1 = '44444444-4444-4444-8444-444444444441';
const ORG_1 = '55555555-5555-4555-8555-555555555551';
const ORG_GROUP_1 = '55555555-5555-4555-8555-555555555552';
const GROUP_OPEN = '66666666-6666-4666-8666-666666666661';
const GROUP_CLOSED = '66666666-6666-4666-8666-666666666662';
const FIELD_TEXT = '77777777-7777-4777-8777-777777777771';
const FIELD_RO = '77777777-7777-4777-8777-777777777772';
const FIELD_HIDDEN = '77777777-7777-4777-8777-777777777773';
const CAT_NEWS = '88888888-8888-4888-8888-888888888881';
const CAT_JOBS = '88888888-8888-4888-8888-888888888882';
const CAT_RESTRICTED = '88888888-8888-4888-8888-888888888883';
const AWARD_ONLINE = '99999999-9999-4999-8999-999999999991';
const AWARD_OFFLINE = '99999999-9999-4999-8999-999999999992';
const AWARD_ENGAGEMENT = '99999999-9999-4999-8999-999999999993';
const SUBLEVEL_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const CLASS_1 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';

const NOW_ISO = '2026-12-16T12:00:00.000Z';
const INITIAL_PASSWORD_HASH = bcrypt.hashSync('OldPassword123!', 4);

async function bundleHandler() {
  const out = await build({
    entryPoints: ['api/mobile/about-me/index.js'],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'esm',
    plugins: [{
      name: 'isolated-mobile-about-me',
      setup(p) {
        p.onResolve({ filter: /\/(database|session|tenantContext)\.js$/ }, (a) => ({
          path: a.path.match(/([^/]+)\.js$/)[1],
          namespace: 'stub',
        }));
        p.onLoad({ filter: /.*/, namespace: 'stub' }, (a) => ({
          contents: {
            database: 'export const supabase = null;',
            session: 'export const getSession = async () => null; export const getSessionMember = async () => null; export const getSessionTenantUser = async () => null;',
            tenantContext: 'export const getTenantContext = async () => null;',
          }[a.path],
          loader: 'js',
        }));
      },
    }],
  });
  return (await import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`)).default;
}

const handler = await bundleHandler();

function createMockDb(tables, rpcCalls = []) {
  function applyFilters(rows, filters) {
    return rows.filter((row) => filters.every((f) => {
      const val = row[f.col];
      if (f.op === 'eq') return val === f.val;
      if (f.op === 'neq') return val !== f.val;
      if (f.op === 'is') return f.val === null ? (val === null || val === undefined) : val === f.val;
      if (f.op === 'not_is') return f.val === null ? (val !== null && val !== undefined) : val !== f.val;
      if (f.op === 'in') return Array.isArray(f.val) && f.val.includes(val);
      if (f.op === 'imatch') return typeof val === 'string' && new RegExp(f.val, 'i').test(val);
      return true;
    }));
  }

  return {
    async rpc(name, args) {
      rpcCalls.push({ name, args });
      return { data: null, error: null };
    },
    from(table) {
      if (!tables[table]) tables[table] = [];
      const state = { filters: [], orders: [], limit: null, action: 'select', payload: null, conflictCols: null };

      const execute = () => {
        const rows = tables[table];
        if (state.action === 'update') {
          const matched = applyFilters(rows, state.filters);
          for (const row of matched) Object.assign(row, state.payload);
          return { data: matched, error: null };
        }
        if (state.action === 'upsert') {
          const items = Array.isArray(state.payload) ? state.payload : [state.payload];
          const conflictCols = (state.conflictCols || '').split(',').map((s) => s.trim()).filter(Boolean);
          for (const item of items) {
            const existing = conflictCols.length > 0
              ? rows.find((r) => conflictCols.every((c) => r[c] === item[c]))
              : null;
            if (existing) Object.assign(existing, item);
            else rows.push({ id: `upserted-${rows.length + 1}`, ...item });
          }
          return { data: items, error: null };
        }
        let result = applyFilters(rows, state.filters).slice();
        for (const ord of state.orders) {
          result.sort((a, b) => {
            const cmp = String(a[ord.col] ?? '').localeCompare(String(b[ord.col] ?? ''));
            return ord.ascending ? cmp : -cmp;
          });
        }
        if (state.limit != null) result = result.slice(0, state.limit);
        return { data: result, error: null };
      };

      const q = {
        select() { return q; },
        eq(col, val) { state.filters.push({ op: 'eq', col, val }); return q; },
        neq(col, val) { state.filters.push({ op: 'neq', col, val }); return q; },
        is(col, val) { state.filters.push({ op: 'is', col, val }); return q; },
        not(col, op, val) { if (op === 'is') state.filters.push({ op: 'not_is', col, val }); return q; },
        in(col, val) { state.filters.push({ op: 'in', col, val }); return q; },
        filter(col, op, val) { state.filters.push({ op, col, val }); return q; },
        order(col, opts = {}) { state.orders.push({ col, ascending: opts.ascending !== false }); return q; },
        limit(n) { state.limit = n; return q; },
        update(payload) { state.action = 'update'; state.payload = payload; return q; },
        upsert(payload, opts = {}) { state.action = 'upsert'; state.payload = payload; state.conflictCols = opts.onConflict || null; return q; },
        async maybeSingle() {
          const r = execute();
          return { data: r.data?.[0] ?? null, error: r.error };
        },
        then(resolve, reject) {
          return Promise.resolve(execute()).then(resolve, reject);
        },
      };
      return q;
    },
  };
}

function createFixture() {
  const rpcCalls = [];
  const tables = {
    role: [
      {
        id: ROLE_MEMBER,
        tenant_id: TENANT_A,
        name: 'Full Member',
        description: 'Standard membership',
        excluded_features: [],
        badge_image_url: 'https://cdn.example/role-badge.png',
        badge_background_colour: '#0A2540',
        badge_text_colour: '#FFFFFF',
      },
    ],
    member: [
      {
        id: MEMBER_1,
        tenant_id: TENANT_A,
        role_id: ROLE_MEMBER,
        email: 'alice@example.org',
        first_name: 'Alice',
        last_name: 'Smith',
        handle: 'asmith',
        job_title: 'Consultant',
        biography: 'Nuclear medicine specialist.',
        profile_photo_url: 'https://cdn.example/alice.jpg',
        mobile: '+44 7700 900111',
        landline: '+44 20 7946 0000',
        linkedin_url: 'https://linkedin.com/in/alice',
        show_in_directory: true,
        organization_id: ORG_1,
        organization_group_id: null,
        supplied_organization_name: null,
        engagement_opening_balances: { events_attended: 2, articles_published: 1, jobs_posted: 0 },
        communications_opted_out_all: false,
        google_id: null,
        member_excluded_features: [],
        login_enabled: true,
      },
    ],
    organization: [
      { id: ORG_1, tenant_id: TENANT_A, name: 'Royal Hospital', logo_url: 'https://cdn.example/org.png', organization_group_id: ORG_GROUP_1 },
    ],
    organization_group: [
      { id: ORG_GROUP_1, tenant_id: TENANT_A, name: 'NHS Trusts' },
    ],
    role_member_field_permission: [
      { role_id: ROLE_MEMBER, field_key: 'landline', permission: 'hidden' },
      { role_id: ROLE_MEMBER, field_key: 'mobile', permission: 'view' },
      { role_id: ROLE_MEMBER, field_key: `custom_${FIELD_RO}`, permission: 'view' },
      { role_id: ROLE_MEMBER, field_key: `custom_${FIELD_HIDDEN}`, permission: 'hidden' },
    ],
    system_settings: [
      {
        tenant_id: TENANT_A,
        setting_key: 'preferences_section_order',
        setting_value: JSON.stringify([
          { id: 'profile_information', visible: true },
          { id: 'groups', visible: true },
          { id: 'outlook_integration', visible: true },
          { id: 'communications', visible: true },
        ]),
      },
    ],
    preference_field: [
      { id: FIELD_TEXT, tenant_id: TENANT_A, entity_scope: 'member', is_active: true, show_in_my_preferences: true, name: 'gmc_number', label: 'GMC Number', field_type: 'text', is_required: true, min_length: 4, max_length: 20, display_order: 1 },
      { id: FIELD_RO, tenant_id: TENANT_A, entity_scope: 'member', is_active: true, show_in_my_preferences: true, name: 'region', label: 'Region', field_type: 'text', is_required: false, display_order: 2 },
      { id: FIELD_HIDDEN, tenant_id: TENANT_A, entity_scope: 'member', is_active: true, show_in_my_preferences: true, name: 'internal_code', label: 'Internal Code', field_type: 'text', is_required: false, display_order: 3 },
    ],
    member_preference_value: [
      { id: 'mpv-1', member_id: MEMBER_1, field_id: FIELD_TEXT, value: '1234567' },
      { id: 'mpv-2', member_id: MEMBER_1, field_id: FIELD_RO, value: 'Midlands' },
    ],
    member_communication_preference: [
      { id: 'mcp-1', tenant_id: TENANT_A, member_id: MEMBER_1, category_id: CAT_NEWS, is_subscribed: true },
    ],
    booking: [{ id: 'b-1', member_id: MEMBER_1, status: 'confirmed' }],
    blog_post: [{ id: 'p-1', author_id: MEMBER_1, status: 'published' }],
    job_posting: [{ id: 'j-1', posted_by_member_id: MEMBER_1 }],
    award: [
      { id: AWARD_ONLINE, tenant_id: TENANT_A, name: 'Regular Attendee', description: '3+ events', award_type: 'events_attended', threshold: 3, level: 1, is_active: true, classification_id: CLASS_1 },
    ],
    offline_award: [
      { id: AWARD_OFFLINE, tenant_id: TENANT_A, name: 'Annual Prize', description: 'Best paper', period_text: '2026', level: 1, is_active: true, classification_id: CLASS_1 },
    ],
    offline_award_assignment: [
      { id: 'oa-1', member_id: MEMBER_1, offline_award_id: AWARD_OFFLINE, sublevel_id: SUBLEVEL_1, assigned_date: '2026-10-01' },
    ],
    engagement_award: [
      { id: AWARD_ENGAGEMENT, tenant_id: TENANT_A, name: 'Ambassador', description: 'Community leader', period_text: '2026', level: 1, is_active: true, classification_id: CLASS_1 },
    ],
    engagement_award_assignment: [
      { id: 'ea-1', member_id: MEMBER_1, engagement_award_id: AWARD_ENGAGEMENT, sublevel_id: SUBLEVEL_1, assigned_date: '2026-11-01' },
    ],
    award_sublevel: [{ id: SUBLEVEL_1, tenant_id: TENANT_A, name: 'Gold', image_url: 'https://cdn.example/gold.png' }],
    award_classification: [{ id: CLASS_1, tenant_id: TENANT_A, name: 'Clinical Excellence' }],
    member_group: [
      { id: GROUP_OPEN, tenant_id: TENANT_A, name: 'Conference 2026', is_active: true, allow_members_to_leave: false, access_closes_at: '2026-12-20T00:00:00.000Z' },
      { id: GROUP_CLOSED, tenant_id: TENANT_A, name: 'Past Conference', is_active: true, allow_members_to_leave: false, access_closes_at: '2026-12-15T00:00:00.000Z' },
    ],
    member_group_assignment: [
      { id: 'mga-1', tenant_id: TENANT_A, group_id: GROUP_OPEN, member_id: MEMBER_1, guest_id: null, group_role: 'Delegate', is_group_admin: false, created_at: '2026-12-01T00:00:00.000Z' },
      { id: 'mga-2', tenant_id: TENANT_A, group_id: GROUP_CLOSED, member_id: MEMBER_1, guest_id: null, group_role: 'Delegate', is_group_admin: false, created_at: '2026-11-01T00:00:00.000Z' },
    ],
    member_credentials: [
      { id: 'cred-1', member_id: MEMBER_1, password_hash: INITIAL_PASSWORD_HASH, is_temp_password: false },
    ],
    tenant_mobile_navigation: [],
    job_alert_prompt: [],
  };

  const db = createMockDb(tables, rpcCalls);
  const state = {
    session: { id: 'sess-1', data: { tenantId: TENANT_A, authMethod: 'bearer', memberId: MEMBER_1 } },
    member: tables.member[0],
    user: null,
    tables,
    rpcCalls,
    db,
  };

  const mockEligibility = async (_db, { memberId }) => ({
    member: tables.member.find((m) => m.id === memberId),
    allCategories: [
      { id: CAT_NEWS, name: 'Newsletter', description: 'Monthly updates', system_key: null },
      { id: CAT_JOBS, name: 'Job Alerts', description: 'New jobs', system_key: 'job_postings' },
      { id: CAT_RESTRICTED, name: 'Board Only', description: 'Restricted', system_key: null },
    ],
    eligibleCategories: [
      { id: CAT_NEWS, name: 'Newsletter', description: 'Monthly updates', system_key: null },
      { id: CAT_JOBS, name: 'Job Alerts', description: 'New jobs', system_key: 'job_postings' },
    ],
    eligibleCategoryIds: new Set([CAT_NEWS, CAT_JOBS]),
  });

  const mockSelfBadges = async () => ({
    status: 200,
    badges: [
      { id: 'badge-1', name: '2026 Speaker', description: 'Presented at BNMS', image_url: 'https://cdn.example/speaker.png', awarded_at: '2026-11-10T00:00:00Z', speaker_events: [{ event_name: 'BNMS Autumn' }] },
    ],
  });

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
        readSession: async () => state.session,
        readMember: async () => state.member,
        readUser: async () => state.user,
        loadMemberCommunicationCategoryEligibility: mockEligibility,
        loadActiveSelfBadges: mockSelfBadges,
      },
    );
    return res;
  };

  return state;
}

test('auth, private headers, RBAC exclusions, and Mobile Navigation destination gate fail closed', async () => {
  const f = createFixture();

  const badMethod = await f.call('DELETE');
  assert.equal(badMethod.statusCode, 405);
  assert.match(badMethod.headers['Cache-Control'], /private.*no-store/);

  f.session = null;
  assert.equal((await f.call('GET')).statusCode, 401);

  f.session = { data: { tenantId: TENANT_B, authMethod: 'bearer' } };
  assert.equal((await f.call('GET')).statusCode, 403);

  f.session = { data: { tenantId: TENANT_A, authMethod: 'bearer' } };
  f.tables.role[0].excluded_features = ['user.about-me'];
  const denied = await f.call('GET');
  assert.equal(denied.statusCode, 403);
  assert.equal(denied.body.code, 'ABOUT_ME_ACCESS_FORBIDDEN');

  f.tables.role[0].excluded_features = [];
  f.tables.tenant_mobile_navigation = [{
    tenant_id: TENANT_A,
    default_key: 'conference',
    items: [
      { key: 'conference', enabled: true, order: 0, label: 'Conference', section: 'member' },
      { key: 'member_groups', enabled: true, order: 1, label: 'Member Groups', section: 'member' },
      { key: 'announcements', enabled: true, order: 2, label: 'Announcements', section: 'member' },
      { key: 'about_me', enabled: false, order: 3, label: 'About Me', section: 'member' },
      { key: 'checkin_desk', enabled: true, order: 4, label: 'Check-In Desk', section: 'staff' },
    ],
  }];
  const disabledNav = await f.call('GET');
  assert.equal(disabledNav.statusCode, 403);
  assert.equal(disabledNav.body.code, 'MOBILE_DESTINATION_DISABLED');
});

test('GET overview returns all About Me sections, hides restricted fields/closed groups, and resolves section order', async () => {
  const f = createFixture();
  const res = await f.call('GET', { query: { action: 'overview' } });
  assert.equal(res.statusCode, 200);
  const data = res.body.data;

  assert.equal(data.aboutMeV1, true);
  assert.equal(data.hasMemberRecord, true);
  assert.equal(data.profile.firstName, 'Alice');
  assert.equal(data.profile.jobTitle, 'Consultant');
  assert.equal(data.profile.landline, null); // hidden by role_member_field_permission
  assert.equal(data.profile.organization.name, 'Royal Hospital');
  assert.equal(data.profile.organizationGroup.name, 'NHS Trusts');

  // Section order respects preferences_section_order and strips web-only outlook_integration
  assert.equal(data.sectionOrder[0], 'profile_information');
  assert.equal(data.sectionOrder[1], 'groups');
  assert.equal(data.sectionOrder.includes('outlook_integration'), false);
  assert.equal(data.sectionOrder[data.sectionOrder.length - 1], 'password_security');

  // Engagement stats include opening balances (1 booking + 2 opening = 3)
  assert.deepEqual(data.engagementStats, { eventsAttended: 3, articlesWritten: 2, jobsPosted: 1 });
  assert.equal(data.awards.online.length, 1);
  assert.equal(data.awards.offline.length, 1);
  assert.equal(data.engagementAwards.length, 1);

  // Groups omit auto-closed group and include allowMembersToLeave + accessClosesAt
  assert.equal(data.groups.length, 1);
  assert.equal(data.groups[0].groupId, GROUP_OPEN);
  assert.equal(data.groups[0].allowMembersToLeave, false);

  // Badges include role badge and library badge
  assert.equal(data.membershipBadges.roleBadges.length, 1);
  assert.equal(data.membershipBadges.libraryBadges.length, 1);

  // Additional info omits hidden custom field and preserves view permission
  assert.deepEqual(data.additionalInfo.fields.map((x) => x.id), [FIELD_TEXT, FIELD_RO]);
  assert.equal(data.additionalInfo.fields[1].permission, 'view');

  // Communication preferences
  assert.equal(data.communicationPreferences.optedOutAll, false);
  assert.equal(data.communicationPreferences.categories.length, 2);
  assert.equal(data.communicationPreferences.categories[0].isSubscribed, true);
});

test('POST update-profile enforces field permissions, RBAC exclusions, and 500-word biography cap', async () => {
  const f = createFixture();

  // Editable field succeeds
  const ok = await f.call('POST', {
    body: { action: 'update-profile', firstName: 'Alicia', jobTitle: 'Lead Consultant', showInDirectory: false },
  });
  assert.equal(ok.statusCode, 200);
  assert.equal(ok.body.data.profile.firstName, 'Alicia');
  assert.equal(ok.body.data.profile.showInDirectory, false);

  // View-only field (mobile) rejected 403
  const roDenied = await f.call('POST', { body: { action: 'update-profile', mobile: '+44 7700 900999' } });
  assert.equal(roDenied.statusCode, 403);
  assert.equal(roDenied.body.code, 'ABOUT_ME_ACTION_FORBIDDEN');

  // Biography over 500 words rejected 400
  const longBio = Array.from({ length: 501 }, () => 'word').join(' ');
  const tooLong = await f.call('POST', { body: { action: 'update-profile', biography: longBio } });
  assert.equal(tooLong.statusCode, 400);
});

test('POST update-communication-preferences handles toggle_all, category upsert, job_postings RPC, and role eligibility', async () => {
  const f = createFixture();

  const toggleAll = await f.call('POST', {
    body: { action: 'update-communication-preferences', mode: 'toggle_all', optOutAll: true },
  });
  assert.equal(toggleAll.statusCode, 200);
  assert.equal(f.rpcCalls[0].name, 'set_email_preference_global_state');

  const jobCat = await f.call('POST', {
    body: { action: 'update-communication-preferences', categoryId: CAT_JOBS, isSubscribed: true },
  });
  assert.equal(jobCat.statusCode, 200);
  assert.equal(f.rpcCalls[1].name, 'set_email_preference_category_state');
  assert.equal(f.tables.job_alert_prompt.length, 1);

  const deniedCat = await f.call('POST', {
    body: { action: 'update-communication-preferences', categoryId: CAT_RESTRICTED, isSubscribed: true },
  });
  assert.equal(deniedCat.statusCode, 403);
});

test('POST update-additional-info validates required/length rules and enforces per-field edit permission', async () => {
  const f = createFixture();

  const tooShort = await f.call('POST', {
    body: { action: 'update-additional-info', values: [{ fieldId: FIELD_TEXT, value: '12' }] },
  });
  assert.equal(tooShort.statusCode, 400);

  const roBlocked = await f.call('POST', {
    body: { action: 'update-additional-info', values: [{ fieldId: FIELD_RO, value: 'London' }] },
  });
  assert.equal(roBlocked.statusCode, 403);

  const saved = await f.call('POST', {
    body: { action: 'update-additional-info', values: [{ fieldId: FIELD_TEXT, value: '7654321' }] },
  });
  assert.equal(saved.statusCode, 200);
  assert.equal(f.tables.member_preference_value.find((v) => v.field_id === FIELD_TEXT).value, '7654321');
});

test('POST change-password verifies current password and updates hash', async () => {
  const f = createFixture();

  const shortPw = await f.call('POST', {
    body: { action: 'change-password', currentPassword: 'OldPassword123!', newPassword: 'short' },
  });
  assert.equal(shortPw.statusCode, 400);

  const wrongPw = await f.call('POST', {
    body: { action: 'change-password', currentPassword: 'WrongPassword!', newPassword: 'NewPassword123!' },
  });
  assert.equal(wrongPw.statusCode, 401);
  assert.equal(wrongPw.body.code, 'ABOUT_ME_INVALID_PASSWORD');

  const ok = await f.call('POST', {
    body: { action: 'change-password', currentPassword: 'OldPassword123!', newPassword: 'NewPassword123!' },
  });
  assert.equal(ok.statusCode, 200);
  assert.equal(ok.body.data.changed, true);
  assert.equal(bcrypt.compareSync('NewPassword123!', f.tables.member_credentials[0].password_hash), true);
});

test('dual-access tenant_user bearer session resolves linked member profile cleanly', async () => {
  const f = createFixture();
  const IDENTITY_ID = '11111111-2222-4333-8444-555555555555';
  const MEMBERSHIP_ID = '22222222-3333-4444-8555-666666666666';
  f.tables.tenant_membership = [
    { id: MEMBERSHIP_ID, tenant_id: TENANT_A, identity_id: IDENTITY_ID, member_id: MEMBER_1, role: 'admin', status: 'active' },
  ];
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
  f.user = { id: IDENTITY_ID, identity_id: IDENTITY_ID, tenant_id: TENANT_A, _sessionTenantId: TENANT_A, email: 'alice@example.org', first_name: 'Alice', last_name: 'Admin' };

  const res = await f.call('GET', { query: { action: 'overview' } });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.hasMemberRecord, true);
  assert.equal(res.body.data.profile.id, MEMBER_1);
  assert.equal(res.body.data.groups.length, 1);
});

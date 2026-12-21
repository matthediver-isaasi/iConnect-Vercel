import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createAnnouncementsHandler } from './eventAnnouncementsApi.js';
import { __setRoleAccessOverlayForTests } from './roleVisibility.js';

__setRoleAccessOverlayForTests([]);

const TENANT_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_TENANT = '22222222-2222-4222-8222-222222222222';
const ROLE_ID = '33333333-3333-4333-8333-333333333333';
const MEMBER_ID = '44444444-4444-4444-8444-444444444444';

async function bundle(entry, stubs = {}) {
  const out = await build({
    entryPoints: [entry],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'esm',
    plugins: [{
      name: 'isolated-mobile-nav-test',
      setup(p) {
        p.onResolve({ filter: /\/(database|session|tenantContext|checkinService|checkinPrint|checkinBadges|printStations|checkinAnalytics|checkinEventList|delegateBadgePreview)\.js$/ }, (a) => ({
          path: a.path.match(/([^/]+)\.js$/)[1],
          namespace: 'stub',
        }));
        p.onLoad({ filter: /.*/, namespace: 'stub' }, (a) => ({
          loader: 'js',
          contents: stubs[a.path] ?? {
            database: 'export const supabase = null;',
            session: 'export const getSession = async () => null; export const getSessionMember = async () => null; export const getSessionTenantUser = async () => null;',
            tenantContext: 'export const getTenantContext = async () => null; export const hasAdminAccess = async () => false; export const hasFeatureAccess = async () => true;',
            checkinService: 'const op = async () => null; export const resolveCheckinToken = op, markCheckin = op, undoCheckin = op, ensureComplexSessionTokens = op, ensureBookingToken = op, getSpeakersByIds = op, getMemberPhotosByEmails = op, buildEventCheckinFlagMap = op, getComplexRegisteredSessions = op; export const getActorLabel = () => "test";',
            checkinPrint: 'export const CHECKIN_PRINT_GET_ACTIONS = new Set(["print-stations", "print-job"]); export const CHECKIN_PRINT_POST_ACTIONS = new Set(["print-badge", "print-preview", "retry-print"]); export const createCheckinPrint = () => ({ handleGet: async (_a, _req, res) => res.status(200).json({ data: {} }), handlePost: async (_a, _b, _req, res) => res.status(200).json({ data: {} }) });',
            checkinBadges: 'export const createCheckinBadges = () => async (_a, _req, res) => res.status(200).json({ data: {} });',
            printStations: 'export const latestAttendeeJobsByBooking = async () => new Map();',
            checkinAnalytics: 'export const isAnalyticsRequest = (req) => req.query?.action === "analytics"; export const setAnalyticsHeaders = () => {}; export const checkinAnalytics = async (_req, res) => res.status(200).json({ data: {} });',
            checkinEventList: 'export const listCheckinEvents = async () => [];',
            delegateBadgePreview: 'export const delegateBadgePreview = async () => ({ status: "ok" }); export const DELEGATE_BADGE_LIMITS = { requestMs: 1000 };',
          }[a.path],
        }));
      },
    }],
  });
  return import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`);
}

function createResponse() {
  return {
    statusCode: 200,
    headers: {},
    setHeader(k, v) { this.headers[k] = v; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

function createFixture() {
  const f = {
    session: { id: 'sess-1', data: { tenantId: TENANT_ID, authMethod: 'bearer', memberId: MEMBER_ID } },
    context: {
      isAuthenticated: true,
      tenantId: TENANT_ID,
      roleId: ROLE_ID,
      memberId: MEMBER_ID,
      tenantUserId: null,
      memberExcludedFeatures: [],
    },
    adminAccess: true,
    member: {
      id: MEMBER_ID,
      tenant_id: TENANT_ID,
      role_id: ROLE_ID,
      email: 'staff@example.invalid',
      first_name: 'Sam',
      last_name: 'Staff',
      member_excluded_features: [],
    },
    tenantUser: null,
    items: [
      { id: 'events-root', item_key: 'events', item_type: 'module', is_active: true },
      { id: 'mobile-desk', item_key: 'events.mobile-checkin-desk', item_type: 'page', parent_id: 'events-root', is_active: true },
      { id: 'system-root', item_key: 'system', item_type: 'module', is_active: true },
      { id: 'mobile-nav', item_key: 'system.mobile-navigation', item_type: 'page', parent_id: 'system-root', is_active: true },
    ],
    roles: [
      { id: ROLE_ID, tenant_id: TENANT_ID, excluded_features: [] },
    ],
    navRows: [],
    announcementsRpc: async () => ({ data: { ready: true, pushWorkerReady: false }, error: null }),
    failTable: null,
    failError: null,
  };

  f.db = {
    async rpc(name, args) {
      if (name === 'event_announcement_store') {
        return f.announcementsRpc(args);
      }
      return { data: null, error: null };
    },
    from(table) {
      const filters = [];
      let upsertPayload = null;
      const runSelect = () => {
        if (f.failTable === table) {
          return { data: null, error: f.failError || { code: 'UNAVAILABLE', message: 'unavailable' } };
        }
        const source = table === 'role_access_item'
          ? f.items
          : table === 'role'
            ? f.roles
            : table === 'tenant_mobile_navigation'
              ? f.navRows
              : [];
        const matched = source.filter((r) => filters.every(([k, v]) => r[k] === v));
        return { data: matched, error: null };
      };
      const q = {
        select() { return q; },
        eq(k, v) { filters.push([k, v]); return q; },
        upsert(row) {
          upsertPayload = row;
          return q;
        },
        async maybeSingle() {
          const r = runSelect();
          if (r.error) return r;
          return { data: r.data[0] || null, error: r.data.length > 1 ? { code: 'DUPLICATE' } : null };
        },
        then(resolve, reject) {
          if (upsertPayload) {
            if (f.failTable === table) {
              return Promise.resolve({ data: null, error: f.failError || { code: 'UNAVAILABLE' } }).then(resolve, reject);
            }
            const idx = f.navRows.findIndex((r) => r.tenant_id === upsertPayload.tenant_id);
            if (idx >= 0) f.navRows[idx] = { ...upsertPayload };
            else f.navRows.push({ ...upsertPayload });
            return Promise.resolve({ data: [upsertPayload], error: null }).then(resolve, reject);
          }
          return Promise.resolve(runSelect()).then(resolve, reject);
        },
      };
      return q;
    },
  };

  f.deps = {
    db: f.db,
    readSession: async () => f.session,
    readContext: async () => f.context,
    checkAdminAccess: async () => f.adminAccess,
    readMember: async () => f.member,
    readTenantUser: async () => f.tenantUser,
    readUser: async () => f.tenantUser,
    now: () => '2026-12-16T15:30:00.000Z',
  };

  return f;
}

const mobileAccessEndpoint = (await bundle('api/_routes/auth/mobile-access.js')).default;
const { createMobileNavigationAdminHandler } = await bundle('api/_lib/mobileNavigationAdmin.js');
const { MOBILE_DESTINATION_DISABLED } = await bundle('api/_lib/mobileNavigation.js');
const memberGroupsHandler = (await bundle('api/mobile/member-groups/index.js')).default;
const conferenceHandler = (await bundle('api/mobile/conference/index.js')).default;

test('navigationV1: unconfigured tenant falls back to defaults and preserves all legacy mobileAccessV1 invariants', async () => {
  const f = createFixture();
  const res = createResponse();
  await mobileAccessEndpoint({ method: 'GET' }, res, f.deps);

  assert.equal(res.statusCode, 200);
  assert.match(res.headers['Cache-Control'], /private.*no-store.*must-revalidate/);
  assert.match(res.headers.Vary, /Authorization/);

  const d = res.body.data;
  assert.equal(d.mobileAccessV1, true);
  assert.equal(d.navigationV1, true);
  assert.equal(d.tenantId, TENANT_ID);
  assert.deepEqual(d.permissions, { mobileCheckInDesk: true, memberGroups: true, aboutMe: true, news: true, blogs: true, resources: true, jobBoard: true, directories: true, inbox: true, events: true, learning: true });
  assert.deepEqual(d.destinations, { checkInDesk: true, conference: true, memberGroups: true, aboutMe: true, news: true, blogs: true, resources: true, jobBoard: true, directories: true, inbox: true, events: true, learning: true });
  assert.deepEqual(d.navigation, {
    version: 1,
    defaultKey: 'conference',
    items: [
      { key: 'conference', label: 'Conference', section: 'member', order: 0 },
      { key: 'member_groups', label: 'Member Groups', section: 'member', order: 1 },
      { key: 'announcements', label: 'Announcements', section: 'member', order: 2 },
      { key: 'about_me', label: 'About Me', section: 'member', order: 3 },
      { key: 'news', label: 'News', section: 'member', order: 4 },
      { key: 'blogs', label: 'Blogs', section: 'member', order: 5 },
      { key: 'resources', label: 'Resources', section: 'member', order: 6 },
      { key: 'job_board', label: 'Job Board', section: 'member', order: 7 },
      { key: 'directories', label: 'Directories', section: 'member', order: 8 },
      { key: 'inbox', label: 'Inbox', section: 'member', order: 9 },
      { key: 'events', label: 'Events', section: 'member', order: 10 },
      { key: 'learning', label: 'Learning', section: 'member', order: 11 },
      { key: 'checkin_desk', label: 'Check-In Desk', section: 'staff', order: 12 },
    ],
  });
});

test('navigationV1: missing tenant_mobile_navigation table falls back to defaults; genuine DB error fails closed with 503', async () => {
  const f = createFixture();
  f.failTable = 'tenant_mobile_navigation';
  f.failError = { code: '42P01', message: 'relation does not exist' };
  let res = createResponse();
  await mobileAccessEndpoint({ method: 'GET' }, res, f.deps);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.navigation.items.length, 13);

  f.failError = { code: 'PGRST205', message: 'table not in schema cache' };
  res = createResponse();
  await mobileAccessEndpoint({ method: 'GET' }, res, f.deps);
  assert.equal(res.statusCode, 200);

  f.failError = { code: '08006', message: 'connection failure' };
  res = createResponse();
  await mobileAccessEndpoint({ method: 'GET' }, res, f.deps);
  assert.equal(res.statusCode, 503);
  assert.equal(res.body.code, 'MOBILE_ACCESS_UNAVAILABLE');
});

test('navigationV1: intersects RBAC exclusions, readiness, custom labels/order/sections, defaultKey fallback, and empty-list 200', async () => {
  const f = createFixture();
  f.navRows.push({
    tenant_id: TENANT_ID,
    default_key: 'checkin_desk',
    items: [
      { key: 'checkin_desk', enabled: true, order: 0, label: 'Event Desk', section: 'staff' },
      { key: 'member_groups', enabled: true, order: 1, label: 'Communities', section: 'member' },
      { key: 'announcements', enabled: true, order: 2, label: 'Alerts', section: 'member' },
      { key: 'conference', enabled: false, order: 3, label: 'Conference', section: 'member' },
      { key: 'about_me', enabled: false, order: 4, label: 'About Me', section: 'member' },
      { key: 'news', enabled: false, order: 5, label: 'News', section: 'member' },
      { key: 'blogs', enabled: false, order: 6, label: 'Blogs', section: 'member' },
      { key: 'resources', enabled: false, order: 7, label: 'Resources', section: 'member' },
      { key: 'job_board', enabled: false, order: 8, label: 'Job Board', section: 'member' },
      { key: 'directories', enabled: false, order: 9, label: 'Directories', section: 'member' },
      { key: 'inbox', enabled: false, order: 10, label: 'Inbox', section: 'member' },
      { key: 'events', enabled: false, order: 11, label: 'Events', section: 'member' },
      { key: 'learning', enabled: false, order: 12, label: 'Learning', section: 'member' },
    ],
  });

  // Delegate excluded from Check-In Desk -> preferred defaultKey falls back to member_groups; legacy destinations.conference stays true
  f.roles[0].excluded_features = ['events.mobile-checkin-desk'];
  let res = createResponse();
  await mobileAccessEndpoint({ method: 'GET' }, res, f.deps);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.destinations.conference, true);
  assert.deepEqual(res.body.data.navigation, {
    version: 1,
    defaultKey: 'member_groups',
    items: [
      { key: 'member_groups', label: 'Communities', section: 'member', order: 1 },
      { key: 'announcements', label: 'Alerts', section: 'member', order: 2 },
    ],
  });

  // Announcements backend not installed -> hidden from navigationV1
  f.announcementsRpc = async () => ({ data: null, error: { code: 'PGRST202' } });
  res = createResponse();
  await mobileAccessEndpoint({ method: 'GET' }, res, f.deps);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.data.navigation.items.map((i) => i.key), ['member_groups']);

  // Zero eligible destinations -> HTTP 200 with items: [] and defaultKey: null, legacy destinations.conference still true
  f.roles[0].excluded_features = ['events.mobile-checkin-desk', 'membership.member-group-access', 'events.my-tickets'];
  res = createResponse();
  await mobileAccessEndpoint({ method: 'GET' }, res, f.deps);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.destinations.conference, true);
  assert.deepEqual(res.body.data.navigation, {
    version: 1,
    defaultKey: null,
    items: [],
  });
});

test('admin API: fail-closed RBAC enforces system.mobile-navigation registration, admin access, role exclusions, and tenant match', async () => {
  const handler = createMobileNavigationAdminHandler();

  // 1. Unauthenticated -> 401
  const f1 = createFixture();
  f1.session = null;
  let res = createResponse();
  await handler({ method: 'GET' }, res, f1.deps);
  assert.equal(res.statusCode, 401);

  // 2. Tenant mismatch -> 403
  const f2 = createFixture();
  f2.context.tenantId = OTHER_TENANT;
  res = createResponse();
  await handler({ method: 'GET' }, res, f2.deps);
  assert.equal(res.statusCode, 403);

  // 3. system.mobile-navigation not installed -> 403 even for tenantUser
  const f3 = createFixture();
  f3.context.tenantUserId = 'tu-1';
  f3.items = f3.items.filter((i) => i.item_key !== 'system.mobile-navigation');
  res = createResponse();
  await handler({ method: 'GET' }, res, f3.deps);
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.code, 'MOBILE_NAVIGATION_SETUP_REQUIRED');

  // 4. Non-authorised admin (has adminAccess, excluded from system.mobile-navigation) -> 403
  const f4 = createFixture();
  f4.adminAccess = true;
  f4.roles[0].excluded_features = ['system.mobile-navigation'];
  res = createResponse();
  await handler({ method: 'GET' }, res, f4.deps);
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.code, 'MOBILE_NAVIGATION_FORBIDDEN');

  // 5. Ordinary role (no adminAccess, even if permission not excluded) -> 403
  const f5 = createFixture();
  f5.adminAccess = false;
  res = createResponse();
  await handler({ method: 'GET' }, res, f5.deps);
  assert.equal(res.statusCode, 403);

  // 6. Member-level exclusion -> 403
  const f6 = createFixture();
  f6.context.memberExcludedFeatures = ['system.mobile-navigation'];
  res = createResponse();
  await handler({ method: 'GET' }, res, f6.deps);
  assert.equal(res.statusCode, 403);

  // 7. Authorised staff admin -> 200
  const f7 = createFixture();
  res = createResponse();
  await handler({ method: 'GET' }, res, f7.deps);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.configured, false);
  assert.equal(res.body.data.items.length, 13);
  assert.deepEqual(res.body.data.items[0].roleManagementGates, [
    { key: 'events.my-tickets', label: 'My Tickets (Events)' },
  ]);
  assert.equal(res.body.data.roleManagementPath, '/RoleManagement');

  // 8. Unsupported HTTP method -> 405
  res = createResponse();
  await handler({ method: 'DELETE' }, res, f7.deps);
  assert.equal(res.statusCode, 405);
});

test('admin API: PUT validates payload strictly, persists atomically with audit metadata, and takes effect immediately', async () => {
  const handler = createMobileNavigationAdminHandler();
  const f = createFixture();

  const validItems = [
    { key: 'member_groups', enabled: true, order: 0, label: '  Groups  ', section: 'member' },
    { key: 'conference', enabled: true, order: 1, label: '   ', section: 'member' },
    { key: 'announcements', enabled: false, order: 2, label: 'Alerts', section: 'staff' },
    { key: 'about_me', enabled: false, order: 3, label: 'Profile', section: 'member' },
    { key: 'news', enabled: false, order: 4, label: 'News', section: 'member' },
    { key: 'blogs', enabled: false, order: 5, label: 'Blogs', section: 'member' },
    { key: 'resources', enabled: false, order: 6, label: 'Resources', section: 'member' },
    { key: 'job_board', enabled: false, order: 7, label: 'Job Board', section: 'member' },
    { key: 'directories', enabled: false, order: 8, label: 'Directories', section: 'member' },
    { key: 'inbox', enabled: false, order: 9, label: 'Inbox', section: 'member' },
    { key: 'events', enabled: false, order: 10, label: 'Events', section: 'member' },
    { key: 'learning', enabled: false, order: 11, label: 'Learning', section: 'member' },
    { key: 'checkin_desk', enabled: true, order: 12, label: 'Desk', section: 'staff' },
  ];

  // Reject invalid payloads
  for (const badBody of [
    null,
    { items: [] },
    { defaultKey: 'unknown_dest', items: validItems },
    { defaultKey: 'conference', items: validItems.map((i, idx) => idx === 0 ? { ...i, section: 'invalid' } : i) },
    { defaultKey: 'conference', items: validItems.map((i, idx) => idx === 0 ? { ...i, label: 'x'.repeat(41) } : i) },
    { defaultKey: 'conference', items: validItems.map((i, idx) => idx === 0 ? { ...i, enabled: 'yes' } : i) },
    { defaultKey: 'conference', items: validItems.map((i, idx) => idx === 0 ? { ...i, order: -1 } : i) },
    { defaultKey: 'conference', items: [validItems[0], validItems[0], validItems[2], validItems[3], validItems[4]] },
  ]) {
    const res = createResponse();
    await handler({ method: 'PUT', body: badBody }, res, f.deps);
    assert.equal(res.statusCode, 400);
    assert.equal(res.body.code, 'MOBILE_NAVIGATION_INVALID_REQUEST');
  }

  // Valid PUT succeeds and trims / falls back empty labels
  const putRes = createResponse();
  await handler({ method: 'PUT', body: { defaultKey: 'member_groups', items: validItems } }, putRes, f.deps);
  assert.equal(putRes.statusCode, 200);
  assert.equal(putRes.body.data.configured, true);
  assert.equal(putRes.body.data.defaultKey, 'member_groups');
  assert.equal(putRes.body.data.items[0].label, 'Groups');
  assert.equal(putRes.body.data.items[1].label, 'Conference'); // empty trimmed label fell back to default
  assert.equal(putRes.body.data.audit.updatedAt, '2026-12-16T15:30:00.000Z');
  assert.equal(putRes.body.data.audit.updatedByType, 'member');
  assert.equal(putRes.body.data.audit.updatedByLabel, 'Sam Staff');

  // Immediate effect on next GET /api/auth/mobile-access
  const accessRes = createResponse();
  await mobileAccessEndpoint({ method: 'GET' }, accessRes, f.deps);
  assert.equal(accessRes.statusCode, 200);
  assert.deepEqual(accessRes.body.data.navigation, {
    version: 1,
    defaultKey: 'member_groups',
    items: [
      { key: 'member_groups', label: 'Groups', section: 'member', order: 0 },
      { key: 'conference', label: 'Conference', section: 'member', order: 1 },
      { key: 'checkin_desk', label: 'Desk', section: 'staff', order: 12 },
    ],
  });
});

test('defense-in-depth: disabling a destination blocks bearer mobile endpoints with 403 MOBILE_DESTINATION_DISABLED while keeping web/cookie intact', async () => {
  const f = createFixture();
  f.navRows.push({
    tenant_id: TENANT_ID,
    default_key: null,
    items: [
      { key: 'conference', enabled: false, order: 0, label: 'Conference', section: 'member' },
      { key: 'member_groups', enabled: false, order: 1, label: 'Member Groups', section: 'member' },
      { key: 'announcements', enabled: false, order: 2, label: 'Announcements', section: 'member' },
      { key: 'checkin_desk', enabled: false, order: 3, label: 'Check-In Desk', section: 'staff' },
    ],
  });

  // 1. /api/mobile/member-groups -> 403 for bearer, unaffected for cookie
  let res = createResponse();
  await memberGroupsHandler({ method: 'GET', query: { action: 'list' } }, res, f.deps);
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.code, MOBILE_DESTINATION_DISABLED);

  // 2. /api/mobile/conference -> 403 for bearer
  res = createResponse();
  await conferenceHandler({ method: 'GET', query: { action: 'home' }, headers: {} }, res, f.deps);
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.code, MOBILE_DESTINATION_DISABLED);

  // 3. /api/mobile/announcements -> 403 for bearer; staff endpoint (mobile: false) unaffected
  const mobileAnnouncements = createAnnouncementsHandler({
    mobile: true,
    db: f.db,
    env: { SESSION_SECRET: 'test-secret' },
    identity: async () => ({
      scope: { tenantId: TENANT_ID, userId: MEMBER_ID },
      session: f.session,
      memberId: MEMBER_ID,
      viewer: { tenantId: TENANT_ID, email: 'staff@example.invalid' },
      canSend: true,
      sessionHash: 'hash',
      email: 'staff@example.invalid',
    }),
  });
  res = createResponse();
  await mobileAnnouncements({ method: 'GET', query: { action: 'capabilities' }, headers: {} }, res);
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.code, MOBILE_DESTINATION_DISABLED);

  const staffAnnouncements = createAnnouncementsHandler({
    mobile: false,
    db: f.db,
    env: { SESSION_SECRET: 'test-secret' },
    identity: async () => ({
      scope: { tenantId: TENANT_ID, userId: MEMBER_ID },
      session: f.session,
      memberId: MEMBER_ID,
      viewer: { tenantId: TENANT_ID, email: 'staff@example.invalid' },
      canSend: true,
      sessionHash: 'hash',
      email: 'staff@example.invalid',
    }),
  });
  res = createResponse();
  await staffAnnouncements({ method: 'GET', query: { action: 'capabilities' }, headers: {} }, res);
  assert.equal(res.statusCode, 200);

  // 4. /api/admin/event-checkin -> 403 MOBILE_DESTINATION_DISABLED for bearer, 200 for cookie
  globalThis.__mobileNavDeskTest = f;
  const checkinHandler = (await bundle('api/_routes/admin/event-checkin/index.js', {
    database: 'export const supabase = { from: (...a) => globalThis.__mobileNavDeskTest.db.from(...a), rpc: (...a) => globalThis.__mobileNavDeskTest.db.rpc(...a) };',
    session: 'export const getSession = async () => globalThis.__mobileNavDeskTest.session;',
    tenantContext: 'export const getTenantContext = async () => globalThis.__mobileNavDeskTest.context; export const hasAdminAccess = async () => true; export const hasFeatureAccess = async () => true;',
  })).default;
  try {
    res = createResponse();
    await checkinHandler({ method: 'GET', query: { action: 'events' }, headers: {} }, res);
    assert.equal(res.statusCode, 403);
    assert.equal(res.body.code, MOBILE_DESTINATION_DISABLED);
    assert.equal(res.body.destination, 'checkin_desk');

    // Cookie session bypasses mobile-only gate
    f.session = { id: 'sess-cookie', data: { tenantId: TENANT_ID, authMethod: 'cookie', memberId: MEMBER_ID } };
    res = createResponse();
    await checkinHandler({ method: 'GET', query: { action: 'events' }, headers: {} }, res);
    assert.equal(res.statusCode, 200);
  } finally {
    delete globalThis.__mobileNavDeskTest;
  }
});

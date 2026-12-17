import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

async function bundle(entry, desk = false) {
  const out = await build({
    entryPoints: [entry], bundle: true, write: false, platform: 'node', format: 'esm',
    plugins: [{ name: 'isolated-mobile-access', setup(p) {
      p.onResolve({ filter: /\/(database|session|tenantContext)\.js$/ }, a =>
        ({ path: a.path.match(/([^/]+)\.js$/)[1], namespace: 'authority' }));
      p.onLoad({ filter: /.*/, namespace: 'authority' }, a => ({ contents: {
        database: desk
          ? 'export const supabase={from:(...a)=>globalThis.__mobileDeskTest.db.from(...a)};'
          : 'export const supabase=null;',
        session: 'export const getSession=async()=>globalThis.__mobileDeskTest?.session ?? null;',
        tenantContext: `export const getTenantContext=async()=>globalThis.__mobileDeskTest?.context;
          export const hasAdminAccess=async()=>globalThis.__mobileDeskTest?.admin===true;
          export const hasFeatureAccess=async()=>globalThis.__mobileDeskTest?.eventAllowed!==false;`,
      }[a.path], loader: 'js' }));
      if (desk) {
        p.onResolve({ filter: /\/(checkinService|checkinPrint|checkinBadges|printStations|checkinAnalytics|checkinEventList)\.js$/ },
          a => ({ path: a.path.match(/([^/]+)\.js$/)[1], namespace: 'side-effect' }));
        p.onLoad({ filter: /.*/, namespace: 'side-effect' }, a => {
          const hit = `globalThis.__mobileDeskTest.operations.push('${a.path}');`;
          const run = `async(...args)=>{${hit}return args.find(a=>typeof a?.json==='function')?.json({data:{}});}`;
          return { loader: 'js', contents: {
            checkinService: `const operation=async()=>{${hit}return null;};
              export const resolveCheckinToken=operation,markCheckin=operation,undoCheckin=operation,
              ensureComplexSessionTokens=operation,ensureBookingToken=operation,getSpeakersByIds=operation,
              getMemberPhotosByEmails=operation,buildEventCheckinFlagMap=operation,getComplexRegisteredSessions=operation;
              export const getActorLabel=()=> 'fixture';`,
            checkinPrint: `export const CHECKIN_PRINT_GET_ACTIONS=new Set(['print-stations','print-job']);
              export const CHECKIN_PRINT_POST_ACTIONS=new Set(['print-badge','print-preview','retry-print']);
              export const createCheckinPrint=()=>({handleGet:${run},handlePost:${run}});`,
            checkinBadges: `export const createCheckinBadges=()=>${run};`,
            printStations: 'export const latestAttendeeJobsByBooking=async()=>new Map();',
            checkinAnalytics: `export const isAnalyticsRequest=req=>req.query.action==='analytics';
              export const setAnalyticsHeaders=()=>{};export const checkinAnalytics=${run};`,
            checkinEventList: `export const listCheckinEvents=${run};`,
          }[a.path] };
        });
      }
    } }],
  });
  return import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`);
}

function fixture() {
  const f = {
    session: { data: { tenantId: 'tenant', authMethod: 'bearer' } },
    context: { isAuthenticated: true, tenantId: 'tenant', roleId: 'staff', memberExcludedFeatures: [] },
    items: [
      { id: 'events-root', item_key: 'events', item_type: 'module', is_active: true },
      { id: 'mobile', item_key: 'events.mobile-checkin-desk', item_type: 'page', parent_id: 'events-root', is_active: true },
    ],
    roles: [{ id: 'staff', tenant_id: 'tenant', excluded_features: [] }],
    reads: [], operations: [],
  };
  f.db = { from(table) {
    const filters = [];
    const result = () => {
      f.reads.push(table);
      if (f.fail === table) return { data: null, error: { code: 'UNAVAILABLE' } };
      const data = (table === 'role_access_item' ? f.items : table === 'role' ? f.roles : [])
        .filter(r => filters.every(([k, v]) => r[k] === v));
      return { data, error: null };
    };
    const q = {
      select() { return q; }, eq(k, v) { filters.push([k, v]); return q; },
      async maybeSingle() {
        const r = result();
        return r.error ? r : { data: r.data[0] || null, error: r.data.length > 1 ? { code: 'DUPLICATE' } : null };
      },
      then(resolve, reject) { return Promise.resolve(result()).then(resolve, reject); },
    };
    return q;
  } };
  f.deps = { db: f.db, readSession: async () => f.session, readContext: async () => f.context };
  return f;
}
function response() {
  return { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k] = v; },
    status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
}
const mobile = await bundle('api/_lib/mobileAccess.js');
const endpoint = (await bundle('api/_routes/auth/mobile-access.js')).default;

test('access discovery keeps delegate login and Conference separate from desk admission', async () => {
  const f = fixture(), res = response();
  await endpoint({ method: 'GET' }, res, f.deps);
  assert.equal(res.body.data.permissions.mobileCheckInDesk, true);
  assert.equal(res.body.data.permissions.memberGroups, true);
  assert.equal(res.body.data.permissions.aboutMe, true);
  assert.deepEqual(res.body.data.destinations, { checkInDesk: true, conference: true, memberGroups: true, aboutMe: true });
  assert.match(res.headers['Cache-Control'], /private.*no-store/);
  assert.match(res.headers.Vary, /Authorization/);
  f.roles[0].excluded_features.push(mobile.MOBILE_CHECKIN_FEATURE);
  const delegate = await mobile.loadMobileAccess({}, f.deps);
  assert.equal(delegate.permissions.mobileCheckInDesk, false);
  assert.equal(delegate.permissions.memberGroups, true);
  assert.equal(delegate.destinations.conference, true);
  assert.equal(delegate.destinations.memberGroups, true);
  assert.equal(delegate.reason, 'permission_denied');
});

test('memberGroups discovery fails closed on role, module, member exclusions, missing/malformed roles, or null memberId', async () => {
  for (const exclusions of [
    [mobile.MOBILE_MEMBER_GROUPS_FEATURE],
    ['membership'],
    ['page_MemberGroups'],
  ]) {
    const f = fixture();
    f.roles[0].excluded_features = exclusions;
    const access = await mobile.loadMobileAccess({}, f.deps);
    assert.equal(access.permissions.memberGroups, false);
    assert.equal(access.destinations.memberGroups, false);
    assert.equal(access.destinations.conference, true);
  }
  const fMemberExcl = fixture();
  fMemberExcl.context.memberExcludedFeatures = [mobile.MOBILE_MEMBER_GROUPS_FEATURE];
  assert.equal((await mobile.loadMobileAccess({}, fMemberExcl.deps)).permissions.memberGroups, false);

  const fNoMember = fixture();
  fNoMember.context.memberId = null;
  assert.equal((await mobile.loadMobileAccess({}, fNoMember.deps)).permissions.memberGroups, false);

  const fNoRole = fixture();
  fNoRole.roles = [];
  assert.equal((await mobile.loadMobileAccess({}, fNoRole.deps)).permissions.memberGroups, false);

  const fDeskUnconfigured = fixture();
  fDeskUnconfigured.items = [];
  const unconfiguredAccess = await mobile.loadMobileAccess({}, fDeskUnconfigured.deps);
  assert.equal(unconfiguredAccess.permissions.mobileCheckInDesk, false);
  assert.equal(unconfiguredAccess.permissions.memberGroups, true);
});

test('grants, revocations and member exclusions are re-read with the very same session', async () => {
  const f = fixture();
  for (const exclusions of [[mobile.MOBILE_CHECKIN_FEATURE], [], ['events.event-checkin'], [], ['events']]) {
    f.roles[0].excluded_features = exclusions;
    assert.equal((await mobile.loadMobileAccess({}, f.deps)).permissions.mobileCheckInDesk, exclusions.length === 0);
  }
  f.roles[0].excluded_features = [];
  f.context.memberExcludedFeatures = [mobile.MOBILE_CHECKIN_FEATURE];
  assert.equal((await mobile.loadMobileAccess({}, f.deps)).permissions.mobileCheckInDesk, false);
  assert.equal(f.reads.filter(x => x === 'role').length, 6);
});

test('role-management access, missing/malformed roles and foreign-tenant roles never bypass the new gate', async () => {
  for (const role of [
    { id: 'staff', tenant_id: 'tenant', excluded_features: [mobile.MOBILE_CHECKIN_FEATURE] },
    { id: 'staff', tenant_id: 'other', excluded_features: [] },
    { id: 'staff', tenant_id: 'tenant', excluded_features: 'malformed' },
    null,
  ]) {
    const f = fixture(); f.roles = role ? [role] : [];
    assert.equal((await mobile.loadMobileAccess({}, f.deps)).permissions.mobileCheckInDesk, false);
  }
  const f = fixture(); f.context.tenantId = 'other';
  await assert.rejects(mobile.loadMobileAccess({}, f.deps), { status: 403 });
});

test('uninstalled, inactive, mis-parented or duplicate registration fails closed, including for tenant admins', async () => {
  for (const change of [
    f => { f.items = []; },
    f => { f.items[1].is_active = false; },
    f => { f.items[0].item_key = 'another-module'; },
    f => { f.items[0].is_active = false; },
  ]) {
    const f = fixture(); f.context.tenantUserId = 'active-tenant-admin'; change(f);
    const access = await mobile.loadMobileAccess({}, f.deps);
    assert.equal(access.permissions.mobileCheckInDesk, false);
    assert.equal(access.reason, 'setup_required');
  }
  const f = fixture(); f.items.push({ ...f.items[1] });
  await assert.rejects(mobile.loadMobileAccess({}, f.deps), { status: 503 });
});

test('validated tenant-admin authority retains the existing bypass; no member role admin bypass exists', async () => {
  const f = fixture(); f.roles = []; f.context.tenantUserId = 'validated-active-admin';
  assert.equal((await mobile.loadMobileAccess({}, f.deps)).permissions.mobileCheckInDesk, true);
  assert.equal(f.reads.includes('role'), false);
});

test('expired sessions and unavailable authority never grant access; unsupported methods never authenticate', async () => {
  const f = fixture(); f.session = null;
  let res = response(); await endpoint({ method: 'GET' }, res, f.deps);
  assert.equal(res.statusCode, 401); assert.equal(f.reads.length, 0);
  f.session = { data: { tenantId: 'tenant', authMethod: 'bearer' } };
  for (const table of ['role', 'role_access_item']) {
    f.fail = table; res = response(); await endpoint({ method: 'GET' }, res, f.deps);
    assert.equal(res.statusCode, 503); assert.equal(res.body.code, 'MOBILE_ACCESS_UNAVAILABLE');
  }
  res = response(); await endpoint({ method: 'POST' }, res, { readSession() { throw new Error('must not authenticate'); } });
  assert.equal(res.statusCode, 405);
});

test('the additional gate is bearer-specific, and missing sessions or lookup errors fail closed', async () => {
  const f = fixture(); f.roles[0].excluded_features = [mobile.MOBILE_CHECKIN_FEATURE];
  let res = response();
  assert.equal(await mobile.requireMobileCheckinDesk({}, res, f.context, f.deps), false);
  assert.equal(res.body.code, 'MOBILE_CHECKIN_DESK_FORBIDDEN');
  f.session.data.authMethod = 'cookie'; f.fail = 'role_access_item';
  assert.equal(await mobile.requireMobileCheckinDesk({}, response(), f.context, f.deps), true);
  f.session.data.authMethod = 'bearer'; res = response();
  assert.equal(await mobile.requireMobileCheckinDesk({}, res, f.context, f.deps), false);
  assert.equal(res.statusCode, 503);
  f.session = null; res = response();
  assert.equal(await mobile.requireMobileCheckinDesk({}, res, f.context, f.deps), false);
  assert.equal(res.statusCode, 401);
});

test('real desk dispatch blocks every read/write before tokens, badges, printing or analytics; grants work without relogin', async () => {
  const f = fixture(); globalThis.__mobileDeskTest = f;
  const handler = (await bundle('api/_routes/admin/event-checkin/index.js', true)).default;
  try {
    f.roles[0].excluded_features = [mobile.MOBILE_CHECKIN_FEATURE];
    f.admin = true; // Broad role-management/admin checks must not bypass this gate.
    for (const query of [
      { action: 'events' }, { token: 'private' }, { eventId: 'event', eventType: 'complex' },
      { action: 'analytics' }, { action: 'print-stations' }, { action: 'print-job' },
      { action: 'badge-history' }, { action: 'badge-details' }, { action: 'badge-capabilities' },
    ]) {
      const res = response(); await handler({ method: 'GET', query, headers: {} }, res);
      assert.equal(res.statusCode, 403); assert.equal(res.body.code, mobile.MOBILE_CHECKIN_DENIED);
    }
    for (const action of ['mark', 'manual_mark', 'undo', 'print-badge', 'print-preview', 'retry-print',
      'badge-save', 'badge-manual-create', 'badge-preview', 'badge-print']) {
      const res = response(); await handler({ method: 'POST', query: {}, body: { action, token: 'private' }, headers: {} }, res);
      assert.equal(res.statusCode, 403);
    }
    assert.deepEqual(f.operations, []);
    f.roles[0].excluded_features = [];
    let res = response();
    await handler({ method: 'GET', query: { action: 'print-stations' }, headers: {} }, res);
    assert.equal(res.statusCode, 200); assert.deepEqual(f.operations, ['checkinPrint']);
    f.roles[0].excluded_features = [mobile.MOBILE_CHECKIN_FEATURE];
    res = response(); await handler({ method: 'GET', query: { action: 'analytics' }, headers: {} }, res);
    assert.equal(res.statusCode, 403); assert.deepEqual(f.operations, ['checkinPrint']);
  } finally { delete globalThis.__mobileDeskTest; }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
process.env.ROLE_ACCESS_OVERLAY_SKIP_PRIME = '1';
const { validateMeeting, meetingRecorder, meetingProjectActor, meetingTaskLink, meetingHistoryLinks } = await import('./memberMeetings.js');
const { resolvePrimaryOrganizationId } = await import('./primaryOrganization.js');
const { createMemberMeetingsHandler } = await import('../crm/member-meetings.js');
const { requireCrmListAccess } = await import('./crmListAccess.js');
const { __setRoleAccessOverlayForTests } = await import('./roleVisibility.js');
const { sessionUnavailable, boundedSessionLookup } = await import('./sessionAvailability.js');
__setRoleAccessOverlayForTests([]);

const id = n => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const context = { isAuthenticated: true, tenantId: id(1), memberId: id(2), roleId: id(9), memberExcludedFeatures: [] };
const body = () => ({ requestId: id(10), memberId: id(3), attendeeIds: [id(3), id(4)], format: 'online',
  location: '', localTime: '2026-01-02T10:30', timezone: 'Europe/London', notes: 'Private notes', actions: ['Follow up'] });
function database(tables = {}, rpcData = { meetingId: id(20), attendeeIds: [id(3), id(4)] }) {
  const calls = [];
  return { calls,
    from(table) {
      const call = { table, filters: [] }; calls.push(call);
      const q = { select(value) { call.select = value; return q; },
        eq(...v) { call.filters.push(v); return q; }, in(...v) { call.filters.push(v); return q; },
        or(v) { call.or = v; return q; }, order() { return q; }, range() { return q; }, limit() { return q; },
        single() { return q; }, maybeSingle() { return q; },
        then(resolve) { const value = tables[table]; return Promise.resolve(typeof value === 'function' ? value(call)
          : { data: value ?? null, error: null }).then(resolve); } };
      return q;
    },
    rpc(name, params) { calls.push({ rpc: name, params }); return Promise.resolve({ data: rpcData, error: null }); },
  };
}
const member = { id: id(3), first_name: 'Actual', last_name: 'Recorder', email: 'staff@example.invalid', login_enabled: true };
const deps = db => ({ db, getTenantContext: async () => context, requireAccess: async () => {},
  getSession: async () => ({ id: 'synthetic', data: {} }) });
async function invoke(overrides = {}, extra = {}) {
  const db = extra.db || database({ member });
  const response = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(n) { this.statusCode = n; return this; },
    json(value) { this.body = value; this.statusCode ||= 200; return this; } };
  await createMemberMeetingsHandler({ ...deps(db), ...extra })({
    method: 'POST', headers: { 'x-tenant-id': id(1) }, query: {}, body: body(), ...overrides,
  }, response);
  return { response, db };
}

test('validates format, conditional location, real dates, timezone, counts and distinct required member', () => {
  assert.equal(validateMeeting(body()).payload.notes, 'Private notes');
  for (const change of [{ format: 'in_person' }, { localTime: '2026-02-30T10:00' }, { timezone: 'Moon/Sea' },
    { attendeeIds: [id(4)] }, { attendeeIds: [id(3), id(3)] }, { notes: '' }, { actions: [''] },
    { actions: Array(31).fill('x') }, { notes: 'x'.repeat(20001) }, { actions: ['x'.repeat(2001)] },
    { requestId: 'bad' }, { attendeeIds: [id(3), 'forged'] }]) {
    assert.throws(() => validateMeeting({ ...body(), ...change }), { status: 400 });
  }
  assert.equal(validateMeeting({ ...body(), format: 'in_person', location: 'HQ', actions: [] }).payload.location, 'HQ');
});
test('atomic create ignores forged author and adds no recorder attendee', async () => {
  const { response, db } = await invoke({ body: { ...body(), created_by_name: 'Forged', created_by_id: id(99) } });
  assert.equal(response.statusCode, 201);
  const rpc = db.calls.find(c => c.rpc);
  assert.equal(rpc.rpc, 'record_crm_member_meeting');
  assert.equal(rpc.params.p_actor, context.memberId);
  assert.equal(rpc.params.p_name, 'Actual Recorder');
  assert.deepEqual(rpc.params.p_payload.attendeeIds, [id(3), id(4)]);
  assert.equal(rpc.params.p_payload.created_by_id, undefined);
  assert.equal(response.headers['Cache-Control'], 'private, no-store');
});
test('denies unauthenticated, excluded CRM, stale tenant, absent and foreign member before writing', async () => {
  for (const status of [401, 403, 503]) {
    const { response, db } = await invoke({}, { requireAccess: async () => { throw Object.assign(new Error('Denied'), { status }); } });
    assert.equal(response.statusCode, status); assert.ok(!db.calls.some(c => c.rpc));
  }
  const stale = await invoke({ headers: { 'x-tenant-id': id(99) } });
  assert.equal(stale.response.statusCode, 403);
  const foreign = await invoke({}, { db: database() });
  assert.equal(foreign.response.statusCode, 404); assert.ok(!foreign.db.calls.some(c => c.rpc));
  assert.ok(foreign.db.calls[0].filters.some(([key, value]) => key === 'tenant_id' && value === id(1)));
});
test('effective CRM access enforces role, individual and parent exclusions', async () => {
  for (const [roleExcluded, individual] of [[['crm'], []], [[], ['crm.members']], [[], ['crm']]]) {
    const db = database({ role: { excluded_features: roleExcluded }, role_access_item: [] });
    await assert.rejects(requireCrmListAccess(db, { ...context, memberExcludedFeatures: individual }, 'crm.members'), { status: 403 });
  }
  await requireCrmListAccess(database({ role: { excluded_features: [] }, role_access_item: [] }), context, 'crm.members');
  await assert.rejects(requireCrmListAccess(database(), context, 'crm.members'), { status: 503 });
});
test('masquerade records original authenticated human, never viewed member or supplied label', async () => {
  const db = database({ member });
  const recorder = await meetingRecorder(db, {}, context, {
    getSession: async () => ({ data: { isMasquerading: true, masqueradeAdminTenantId: id(1), masqueradeAdminMemberId: id(8), masqueradeAdminName: 'Forged' } }),
  });
  assert.deepEqual(recorder, { kind: 'member', id: id(8), name: 'Actual Recorder' });
  assert.ok(db.calls[0].filters.some(([key, value]) => key === 'id' && value === id(8)));
  const team = await meetingRecorder(db, {}, context, {
    getSession: async () => ({ data: { isMasquerading: true, masqueradeAdminTenantId: id(1), masqueradeAdminTenantUserId: id(7) } }),
    getSessionTenantUser: async (_req, session) => {
      assert.equal(session.data.tenantUserId, id(7)); assert.equal(session.data.isMasquerading, undefined);
      return { first_name: 'Team', status: 'active' };
    },
  });
  assert.equal(team.name, 'Team'); assert.equal(team.kind, 'tenant_user');
  await assert.rejects(meetingRecorder(db, {}, context, { getSession: async () => ({ data: { isMasquerading: true } }) }), { status: 403 });
});
test('Projects identity and create permissions are independent of CRM access', async () => {
  await assert.rejects(meetingProjectActor(database(), context, {
    requireAccess: async () => {}, projectActor: async () => ({ p_identity: null }),
  }), { status: 403 });
  const seen = [];
  await assert.rejects(meetingProjectActor(database(), context, {
    requireAccess: async (_db, _ctx, key) => { seen.push(key); if (key === 'projects.boards.create') throw Object.assign(new Error('Denied'), { status: 403 }); },
    projectActor: async () => ({ p_identity: id(5) }),
  }, true), { status: 403 });
  assert.ok(seen.includes('projects.board-view.create-cards'));
});
test('board viewers, archived lists, Sales-linked denials never call conversion RPC', async () => {
  for (const scenario of ['viewer', 'list', 'sales']) {
    const db = database({ member, crm_member_meeting_action: { id: id(30), meeting_id: id(20) },
      crm_member_meeting_attendee: { member_id: id(3) }, project_board: { id: id(40) },
      project_board_member: { role: scenario === 'viewer' ? 'viewer' : 'member' },
      project_list: scenario === 'list' ? null : { id: id(41) } });
    const { response } = await invoke({ query: { view: 'convert' }, body: { memberId: id(3), actionId: id(30), boardId: id(40), listId: id(41) } },
      { db, projectActor: async () => ({ p_identity: id(5) }), guardSalesLinkedProject: async (_req, res) => { res.status(403).json({ error: 'Denied' }); return false; } });
    assert.equal(response.statusCode, 403); assert.ok(!db.calls.some(c => c.rpc));
  }
});
test('task links are withheld without board membership; attendance does not grant access', async () => {
  const action = { id: id(30), text: 'Public explicit action', task_created: true, card_id: id(50), board_id: id(40) };
  const safe = await meetingTaskLink(database({ project_board: { id: id(40) } }), context, action,
    { requireAccess: async () => {}, projectActor: async () => ({ p_identity: id(5) }) });
  assert.equal(safe.task_created, true); assert.equal(safe.task_available, false); assert.equal(safe.card_id, undefined);
});
test('history fails explicitly and malformed cursors cannot become query filters', async () => {
  const bad = await invoke({ method: 'GET', query: { memberId: id(3), cursor: 'forged' } });
  assert.equal(bad.response.statusCode, 400);
  const db = database({ member }, { meetings: [], nextCursor: null });
  const empty = await invoke({ method: 'GET', query: { memberId: id(3) } }, { db });
  assert.deepEqual(empty.response.body, { meetings: [], nextCursor: null });
  db.rpc = async () => ({ error: { code: 'PGRST202' } });
  const missing = await invoke({ method: 'GET', query: { memberId: id(3) } }, { db });
  assert.equal(missing.response.statusCode, 503);
});
test('history batches project access and strips references for absent or hidden cards', async () => {
  let actors = 0;
  const db = database({
    project_board: [{ id: id(40) }], project_board_member: [{ board_id: id(40) }],
    project_card: [{ id: id(50), board_id: id(40) }],
  });
  const meetings = [{ actions: [{ id: id(30), task_created: true, board_id: id(40), card_id: id(50) },
    { id: id(31), task_created: true, board_id: id(40), card_id: id(51) }] }];
  await meetingHistoryLinks(db, context, meetings, { requireAccess: async () => {},
    projectActor: async () => { actors++; return { p_identity: id(5) }; } });
  assert.equal(actors, 1);
  assert.match(meetings[0].actions[0].task_url, /cardId=/);
  assert.equal(meetings[0].actions[1].task_available, false);
  assert.equal(meetings[0].actions[1].board_id, undefined);
  assert.equal(db.calls.length, 3);
});
test('successful task conversion publishes only explicit source and preserves durable duplicate result', async () => {
  const db = database({ member, crm_member_meeting_action: { id: id(30), meeting_id: id(20) },
    crm_member_meeting_attendee: { member_id: id(3) }, project_board: { id: id(40) },
    project_board_member: { role: 'member' }, project_list: { id: id(41) }, project_card: { id: id(50) } },
  { card: { id: id(50) }, cardId: id(50), boardId: id(40) });
  const { response } = await invoke({ query: { view: 'convert' }, body: {
    memberId: id(3), actionId: id(30), newBoardName: 'Follow-ups', newListName: 'To do',
    notes: 'Do not copy', identityId: id(99),
  } }, { db, projectActor: async () => ({ p_identity: id(5) }) });
  assert.equal(response.statusCode, 200); assert.match(response.body.taskUrl, /cardId=/);
  const rpc = db.calls.find(c => c.rpc);
  assert.equal(rpc.params.p_identity, id(5)); assert.equal(rpc.params.notes, undefined);
  assert.equal(rpc.params.p_board_name, 'Follow-ups');
});

// Exercise the actual session resolver body, not a success stub. This follows
// salesPrincipals.test.mjs and injects only its database/logging dependencies.
// Existing session data is always supplied so no cookie or live session read runs.
function realTeamResolver(db) {
  const source = readFileSync(new URL('./session.js', import.meta.url), 'utf8');
  const body = source.slice(source.indexOf('async function readSessionTenantUser('),
    source.indexOf('export async function invalidateMemberSessions('));
  const read = new Function('supabase', 'SESSION_NOT_PROVIDED', 'sessionUnavailable', 'console',
    `${body}; return readSessionTenantUser;`)(db, Symbol(), sessionUnavailable,
    { log() {}, warn() {}, error() {} });
  return (req, supplied) => boundedSessionLookup(() => read(req, supplied));
}
test('actual session resolver accepts unified staff without legacy rows and denies revoked memberships', async () => {
  for (const masquerading of [false, true]) {
    for (const access of ['admin', 'owner-membership', 'inactive', 'ordinary', 'foreign', 'absent']) {
      const identity = { id: id(7), first_name: 'Unified', last_name: 'Recorder', email: 'unified@example.invalid' };
      const viewedIdentity = { id: id(8), first_name: 'Viewed', last_name: 'Member', email: 'viewed@example.invalid' };
      const memberships = [
        { identity_id: id(7), tenant_id: access === 'foreign' ? id(99) : id(1),
          status: access === 'inactive' ? 'inactive' : 'active',
          role: access === 'ordinary' || access === 'owner-membership' ? 'member' : 'admin',
          membership_type: access === 'owner-membership' ? 'owner' : 'member' },
        // A viewed identity with legitimate team rights must never substitute
        // for an inactive or removed original recorder.
        { identity_id: id(8), tenant_id: id(1), status: 'active', role: 'admin', membership_type: 'member' },
      ].filter(m => access !== 'absent' || m.identity_id !== id(7));
      const db = database({
        tenant_identity: call => ({ data: [identity, viewedIdentity].find(p =>
          call.filters.every(([key, value]) => p[key] === value)) || null }),
        tenant_membership: call => ({ data: memberships.filter(m =>
          call.filters.every(([key, value]) => m[key] === value)) }),
        tenant_user: null, // Unified staff have NO legacy tenant_user record.
      });
      const teamContext = { ...context, memberId: null, tenantUserId: id(7) };
      const saved = { userType: 'tenant_user', tenantUserId: id(7), identityId: id(7), tenantId: id(1) };
      const masquerade = { isMasquerading: true, userType: 'member', memberId: id(3), identityId: id(8),
        tenantId: id(1), masqueradeAdminTenantUserId: id(7), masqueradeAdminIdentityId: id(7),
        masqueradeAdminTenantId: id(1) };
      const dependencies = { getSession: async () => ({ id: 'synthetic', data: masquerading ? masquerade : saved }),
        getSessionTenantUser: realTeamResolver(db) };
      if (['admin', 'owner-membership'].includes(access)) {
        assert.deepEqual(await meetingRecorder(db, {}, masquerading ? context : teamContext, dependencies),
          { kind: 'tenant_user', id: id(7), name: 'Unified Recorder' });
      } else {
        await assert.rejects(meetingRecorder(db, {}, masquerading ? context : teamContext, dependencies), { status: 403 });
      }
      assert.ok(db.calls.filter(c => c.table === 'tenant_identity').every(c =>
        c.filters.some(([key, value]) => key === 'id' && value === id(7))));
      assert.ok(!db.calls.some(c => c.table === 'tenant_user'));
    }
  }
});

test('resolvePrimaryOrganizationId uses is_primary, falls back to earliest-created on unset or 42703, and propagates DB errors', async () => {
  function orgDb(orgs, { primaryError = null, earliestError = null } = {}) {
    return {
      from(table) {
        const filters = [];
        const orders = [];
        const q = {
          select() { return q; },
          eq(k, v) { filters.push([k, v]); return q; },
          order(k, opts) { orders.push([k, opts]); return q; },
          limit() { return q; },
          async maybeSingle() {
            assert.equal(table, 'organization');
            const checkingPrimary = filters.some(([k, v]) => k === 'is_primary' && v === true);
            if (checkingPrimary && primaryError) return { data: null, error: primaryError };
            if (!checkingPrimary && earliestError) return { data: null, error: earliestError };
            let rows = orgs.filter(o => filters.every(([k, v]) => o[k] === v));
            if (orders.length) {
              const [col] = orders[0];
              rows = [...rows].sort((a, b) => String(a[col] || '').localeCompare(String(b[col] || '')));
            }
            return { data: rows[0] || null, error: null };
          },
        };
        return q;
      },
    };
  }

  // Explicit is_primary wins over an earlier-created non-primary organisation
  const markedDb = orgDb([
    { id: id(101), tenant_id: id(1), is_primary: false, created_at: '2020-01-01T00:00:00Z' },
    { id: id(102), tenant_id: id(1), is_primary: true, created_at: '2021-01-01T00:00:00Z' },
  ]);
  assert.equal(await resolvePrimaryOrganizationId(markedDb, id(1)), id(102));

  // Unset is_primary falls back to earliest-created organisation in the same tenant
  const unsetDb = orgDb([
    { id: id(100), tenant_id: id(99), is_primary: true, created_at: '2019-01-01T00:00:00Z' },
    { id: id(102), tenant_id: id(1), created_at: '2022-01-01T00:00:00Z' },
    { id: id(101), tenant_id: id(1), created_at: '2020-01-01T00:00:00Z' },
  ]);
  assert.equal(await resolvePrimaryOrganizationId(unsetDb, id(1)), id(101));

  // Legacy schema missing is_primary (42703) falls back to earliest-created
  const legacyDb = orgDb([
    { id: id(102), tenant_id: id(1), created_at: '2022-01-01T00:00:00Z' },
    { id: id(101), tenant_id: id(1), created_at: '2020-01-01T00:00:00Z' },
  ], { primaryError: { code: '42703', message: 'column organization.is_primary does not exist' } });
  assert.equal(await resolvePrimaryOrganizationId(legacyDb, id(1)), id(101));

  // Empty tenant returns null
  assert.equal(await resolvePrimaryOrganizationId(orgDb([]), id(1)), null);

  // Real database errors propagate rather than falling back
  await assert.rejects(
    resolvePrimaryOrganizationId(orgDb([], { primaryError: { code: 'XX000', message: 'connection lost' } }), id(1)),
    { code: 'XX000' },
  );
  await assert.rejects(
    resolvePrimaryOrganizationId(orgDb([], { earliestError: { code: 'XX001', message: 'timeout' } }), id(1)),
    { code: 'XX001' },
  );
});

test('cross-org meeting visibility shows meetings on non-primary and no-org members while excluding primary-org member records', async () => {
  const primaryOrg = id(100), orgA = id(101), orgB = id(102);
  const memberPrimary = { id: id(3), tenant_id: id(1), first_name: 'Staff', last_name: 'Primary', email: 'staff@primary.invalid', organization_id: primaryOrg };
  const memberOrgA = { id: id(4), tenant_id: id(1), first_name: 'Alice', last_name: 'OrgA', email: 'alice@orga.invalid', organization_id: orgA };
  const memberOrgB = { id: id(5), tenant_id: id(1), first_name: 'Bob', last_name: 'OrgB', email: 'bob@orgb.invalid', organization_id: orgB };
  const memberNoOrg = { id: id(6), tenant_id: id(1), first_name: 'Cara', last_name: 'Independent', email: 'cara@indie.invalid', organization_id: null };
  const allMembers = [memberPrimary, memberOrgA, memberOrgB, memberNoOrg];
  const fullMeeting = {
    id: id(20),
    occurred_at: '2026-05-15T10:00:00Z',
    format: 'online',
    notes: 'Cross-org sync',
    attendees: [
      { id: id(3), name: 'Staff Primary' },
      { id: id(4), name: 'Alice OrgA' },
      { id: id(5), name: 'Bob OrgB' },
      { id: id(6), name: 'Cara Independent' },
    ],
    actions: [{ id: id(30), text: 'Send proposal', task_created: false }],
  };

  function makeCrossOrgDb(orgs, orgError = null) {
    return database({
      member: call => {
        const targetId = call.filters.find(([k]) => k === 'id')?.[1];
        return { data: allMembers.find(m => m.id === targetId) || null, error: null };
      },
      organization: call => {
        const checkingPrimary = call.filters.some(([k, v]) => k === 'is_primary' && v === true);
        if (checkingPrimary && orgError) return { data: null, error: orgError };
        const matched = orgs.filter(o => call.filters.every(([k, v]) => o[k] === v));
        return { data: matched[0] || null, error: null };
      },
      crm_member_meeting_action: { id: id(30), meeting_id: id(20) },
      crm_member_meeting_attendee: { member_id: id(3) },
    }, { meetings: [fullMeeting], nextCursor: null });
  }

  const orgs = [
    { id: primaryOrg, tenant_id: id(1), is_primary: true, created_at: '2020-01-01T00:00:00Z' },
    { id: orgA, tenant_id: id(1), is_primary: false, created_at: '2020-01-02T00:00:00Z' },
    { id: orgB, tenant_id: id(1), is_primary: false, created_at: '2020-01-03T00:00:00Z' },
  ];

  // Every non-primary participant (both orgs + member without org) sees the meeting with full attendee list
  for (const participantId of [id(4), id(5), id(6)]) {
    const db = makeCrossOrgDb(orgs);
    const { response } = await invoke({ method: 'GET', query: { memberId: participantId } }, { db });
    assert.equal(response.statusCode, 200);
    assert.equal(response.body.meetings.length, 1);
    assert.deepEqual(response.body.meetings[0].attendees.map(a => a.id), [id(3), id(4), id(5), id(6)]);
    assert.equal(response.body.primaryOrganizationExcluded, undefined);
  }

  // Primary-org member record returns empty list with explicit indicator and never calls list RPC
  const primaryListDb = makeCrossOrgDb(orgs);
  const primaryList = await invoke({ method: 'GET', query: { memberId: id(3) } }, { db: primaryListDb });
  assert.equal(primaryList.response.statusCode, 200);
  assert.deepEqual(primaryList.response.body, { meetings: [], nextCursor: null, primaryOrganizationExcluded: true });
  assert.ok(!primaryListDb.calls.some(c => c.rpc));

  // Single-meeting deep link on a primary-org member record is also excluded
  const primaryDeepLinkDb = makeCrossOrgDb(orgs);
  const primaryDeepLink = await invoke({ method: 'GET', query: { memberId: id(3), meetingId: id(20) } }, { db: primaryDeepLinkDb });
  assert.equal(primaryDeepLink.response.statusCode, 200);
  assert.deepEqual(primaryDeepLink.response.body, { meetings: [], nextCursor: null, primaryOrganizationExcluded: true });
  assert.ok(!primaryDeepLinkDb.calls.some(c => c.rpc));

  // Action-to-task conversion via a primary-org member record is rejected before conversion RPC
  const primaryConvertDb = makeCrossOrgDb(orgs);
  const primaryConvert = await invoke({
    method: 'POST', query: { view: 'convert' },
    body: { memberId: id(3), actionId: id(30), newBoardName: 'Board', newListName: 'List' },
  }, { db: primaryConvertDb, projectActor: async () => ({ p_identity: id(9) }) });
  assert.equal(primaryConvert.response.statusCode, 404);
  assert.ok(!primaryConvertDb.calls.some(c => c.rpc));

  // Legacy fallback (42703 missing is_primary) still excludes earliest-created primary org
  const legacyDb = makeCrossOrgDb(
    [
      { id: primaryOrg, tenant_id: id(1), created_at: '2020-01-01T00:00:00Z' },
      { id: orgA, tenant_id: id(1), created_at: '2020-01-02T00:00:00Z' },
    ],
    { code: '42703', message: 'column does not exist' },
  );
  const legacyRes = await invoke({ method: 'GET', query: { memberId: id(3) } }, { db: legacyDb });
  assert.equal(legacyRes.response.statusCode, 200);
  assert.deepEqual(legacyRes.response.body, { meetings: [], nextCursor: null, primaryOrganizationExcluded: true });

  // Real DB error during primary-org check propagates as 500
  const errorDb = makeCrossOrgDb(orgs, { code: 'XX000', message: 'db down' });
  const errorRes = await invoke({ method: 'GET', query: { memberId: id(3) } }, { db: errorDb });
  assert.equal(errorRes.response.statusCode, 500);
});

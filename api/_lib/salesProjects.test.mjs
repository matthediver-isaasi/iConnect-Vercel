import test from 'node:test';
import assert from 'node:assert/strict';
import { createSalesProjectTasksHandler } from '../_routes/sales/project-tasks.js';
import { projectTaskOptions, projectActor } from './salesProjects.js';
import { guardSalesLinkedProject } from './salesLinkedProjectGuard.js';

const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const context = { isAuthenticated: true, tenantId: id(1), memberId: id(2), roleId: id(3) };
function fixture(overrides = {}) {
  const calls = [];
  const rows = {
    member: [{ id: id(2), tenant_id: id(1), identity_id: id(4) }],
    opportunity: [{ id: id(5), tenant_id: id(1), owner_kind: 'member', owner_id: id(2),
      name: 'Deal', organization_id: id(10), stage_id: id(11), version: 2, task_mode: 'standard' }],
    opportunity_collaborator: [],
    sales_opportunity_project: [],
    project_board: [{ id: id(6), tenant_id: id(1), name: 'Shared board', is_archived: false }],
    project_board_member: [{ board_id: id(6), identity_id: id(4), role: 'owner' }],
    organization: [{ id: id(10), tenant_id: id(1), name: 'Customer' }],
    opportunity_stage: [{ id: id(11), tenant_id: id(1), name: 'Open', is_active: true }],
    opportunity_loss_reason: [],
    sales_opportunity_board_attachment: [],
  };
  const db = {
    from(table) {
      const filters = [];
      const q = {
        select() { return q; },
        eq(key, value) { filters.push(row => row[key] === value); calls.push(['eq', table, key, value]); return q; },
        in(key, values) { filters.push(row => values.includes(row[key])); return q; },
        order() { return q; },
         limit() { return q; },
         or(expression) {
           filters.push(expression === 'role.eq.owner,role.eq.admin,membership_type.eq.owner'
             ? row => row.role === 'owner' || row.role === 'admin' || row.membership_type === 'owner'
             : row => row.is_archived !== true);
           return q;
         },
        maybeSingle() { return Promise.resolve({ data: (rows[table] || []).filter(row => filters.every(f => f(row)))[0] || null, error: null }); },
        then(resolve, reject) { return Promise.resolve({ data: (rows[table] || []).filter(row => filters.every(f => f(row))), error: null }).then(resolve, reject); },
      };
      return q;
    },
    async rpc(name, args) {
      calls.push(['rpc', name, args]);
      return { data: name === 'change_sales_project' ? { success: true }
        : { items: [], total: 0, summary: { total: 0, completed: 0, outstanding: 0, overdue: 0 } }, error: null };
    },
  };
  const handler = createSalesProjectTasksHandler({
    db, getTenantContext: async () => context, hasFeatureAccess: async () => true,
    hasAdminAccess: async () => false, ...overrides,
  });
  async function request(query = {}, body, method = body ? 'POST' : 'GET') {
    const res = { statusCode: 0, body: null, setHeader() {}, status(code) { this.statusCode = code; return this; },
      json(value) { this.body = value; return this; } };
    await handler({ method, query, body, url: '/api/sales/project-tasks' }, res);
    return res;
  }
  return { request, rows, calls, db };
}

test('unified staff create/link permissions resolve their own active tenant identity', async () => {
  const staff = { ...context, tenantUserId: id(20), memberId: id(2) };
  const f = fixture({ getTenantContext: async () => staff });
  f.rows.tenant_identity = [{ id: id(20) }];
  f.rows.tenant_membership = [
    { identity_id: id(20), tenant_id: id(1), status: 'active', role: 'member' },
    { identity_id: id(20), tenant_id: id(1), status: 'active', role: 'admin' },
  ];
  const actor = await projectActor(f.db, staff, { hasAdminAccess: async () => true });
  assert.equal(actor.p_identity, id(20), 'associated member is not the active staff identity');
  assert.equal(actor.p_kind, 'tenant_user');
  assert.equal(actor.p_actor, id(20));
  const options = await f.request({ view: 'create-options' });
  assert.equal(options.statusCode, 200);
  assert.deepEqual(options.body, { canCreateBoard: true, canLinkBoard: true });
  assert.ok(f.calls.some(c => c[0] === 'eq' && c[1] === 'tenant_membership' && c[2] === 'tenant_id' && c[3] === id(1)));
});

test('unified staff identity fallback denies inactive, foreign, non-staff or missing identities', async () => {
  const staff = { ...context, tenantUserId: id(20) };
  const base = { identity_id: id(20), tenant_id: id(1), status: 'active', role: 'admin' };
  for (const membership of [{ ...base, status: 'inactive' }, { ...base, tenant_id: id(99) },
    { ...base, role: 'member' }, { ...base, identity_id: id(99) }, null]) {
    const f = fixture({ getTenantContext: async () => staff });
    f.rows.tenant_identity = [{ id: id(20) }];
    f.rows.tenant_membership = membership ? [membership] : [];
    const options = await f.request({ view: 'create-options' });
    assert.deepEqual(options.body, { canCreateBoard: false, canLinkBoard: false });
  }
  const f = fixture({ getTenantContext: async () => staff });
  f.rows.tenant_membership = [base];
  assert.equal((await projectActor(f.db, staff, { hasAdminAccess: async () => true })).p_identity, null);
});

test('owner memberships, legacy staff and member masquerades keep their distinct principals', async () => {
  const f = fixture();
  f.rows.tenant_identity = [{ id: id(20) }];
  f.rows.tenant_membership = [{ identity_id: id(20), tenant_id: id(1), status: 'active', role: 'member', membership_type: 'owner' }];
  const staff = { ...context, tenantUserId: id(20) };
  assert.equal((await projectActor(f.db, staff, { hasAdminAccess: async () => true })).p_identity, id(20));
  f.rows.tenant_user = [{ id: id(30), tenant_id: id(1), identity_id: id(31) }];
  const legacy = await projectActor(f.db, { ...context, tenantUserId: id(30) }, { hasAdminAccess: async () => true });
  assert.equal(legacy.p_identity, id(31));
  const masquerade = await projectActor(f.db, { ...context, originalIdentityId: id(20), preservedTenantUserId: id(20) },
    { hasAdminAccess: async () => false });
  assert.equal(masquerade.p_identity, id(4));
  assert.equal(masquerade.p_kind, 'member');
  f.rows.member = [];
  assert.equal((await projectActor(f.db, { ...context, memberId: id(20) },
    { hasAdminAccess: async () => false })).p_identity, null, 'member IDs never use staff fallback');
  f.rows.tenant_user = [{ id: id(20), tenant_id: id(1), identity_id: null }];
  assert.equal((await projectActor(f.db, staff, { hasAdminAccess: async () => true })).p_identity, null,
    'existing malformed legacy rows are not reinterpreted as another login');
});

test('staff identity resolution propagates lookup failures rather than guessing access', async () => {
  const db = { from(table) {
    return { select() { return this; }, eq() { return this; },
      async maybeSingle() { return { error: Error('identity provider unavailable') }; } };
  } };
  await assert.rejects(projectActor(db, { ...context, tenantUserId: id(20) }, { hasAdminAccess: async () => true }),
    /identity provider unavailable/);
});

test('default mode is preserved; server supplies permissions and identity, not caller flags', async () => {
  const f = fixture();
  const res = await f.request({ opportunityId: id(5) });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.taskMode, 'standard');
  assert.equal(res.body.board, null);
  assert.equal(res.body.permissions.canManage, true);
  assert.equal(res.body.needsBoard, false);
  f.rows.opportunity[0].task_mode = 'project';
  assert.equal((await f.request({ opportunityId: id(5) })).body.needsBoard, true);
  const update = await f.request({}, { opportunityId: id(5), expectedVersion: 2, action: 'create',
    p_admin: true, p_identity: id(999), tenantId: id(999) });
  assert.equal(update.statusCode, 200);
  const [, , args] = f.calls.find(c => c[0] === 'rpc');
  assert.equal(args.p_admin, false);
  assert.equal(args.p_identity, id(4));
  assert.equal(args.p_tenant, id(1));
});

test('automation configuration uses the authenticated tenant and identity without requiring a mode mutation', async () => {
  const f = fixture();
  f.rows.sales_opportunity_project = [{ tenant_id: id(1), board_id: id(6), opportunity_id: id(5) }];
  const res = await f.request({}, { action: 'automation-configure', opportunityId: id(5), listId: id(12),
    tenantId: id(999), p_identity: id(999), p_actor: id(999) });
  assert.equal(res.statusCode, 200);
  const rpc = f.calls.find(c => c[0] === 'rpc');
  assert.equal(rpc[1], 'configure_sales_task_automation');
  assert.deepEqual(rpc[2], { p_tenant: id(1), p_opportunity: id(5), p_list: id(12),
    p_identity: id(4), p_kind: 'member', p_actor: id(2) });
});

test('automation denies read-only Sales users, absent board membership and missing Create Cards permission', async () => {
  for (const denied of ['board', 'projects.board-view', 'projects.board-view.create-cards', 'sales.opportunities.manage']) {
    const f = fixture({ hasFeatureAccess: async (role, key) => key !== denied });
    f.rows.sales_opportunity_project = [{ tenant_id: id(1), board_id: id(6), opportunity_id: id(5) }];
    if (denied === 'board') f.rows.project_board_member = [];
    const res = await f.request({}, { action: 'automation-configure', opportunityId: id(5), listId: id(12) });
    assert.equal(res.statusCode, 403, denied);
    assert.equal(f.calls.some(c => c[0] === 'rpc'), false);
  }
});

test('Sales editors can revoke stale automation and retry only tenant/opportunity-scoped pending work', async () => {
  for (const action of ['automation-configure', 'automation-retry']) {
    const f = fixture();
    const res = await f.request({}, { action, opportunityId: id(5), listId: null, requestId: id(999), taskMode: 'project' });
    assert.equal(res.statusCode, 200);
    const rpc = f.calls.find(c => c[0] === 'rpc');
    assert.equal(rpc[2].p_tenant, id(1));
    assert.equal(rpc[2].p_opportunity, id(5));
    assert.equal('taskMode' in rpc[2], false);
    assert.equal('requestId' in rpc[2], false);
  }
});

test('automation read exposes no destination lists without board management and cannot cross tenant/opportunity boundaries', async () => {
  const f = fixture();
  f.rows.sales_opportunity_project = [{ tenant_id: id(1), board_id: id(6), opportunity_id: id(5) }];
  f.rows.project_board_member = [];
  f.rows.sales_acceptance_task_request = [
    { tenant_id: id(1), opportunity_id: id(5), title: 'Allowed' },
    { tenant_id: id(99), opportunity_id: id(5), title: 'Other tenant' },
    { tenant_id: id(1), opportunity_id: id(99), title: 'Other opportunity' },
  ];
  const res = await f.request({ view: 'automation', opportunityId: id(5) });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.canConfigureBoard, false);
  assert.deepEqual(res.body.lists, []);
  assert.deepEqual(res.body.requests.map(r => r.title), ['Allowed']);
  assert.equal(f.calls.some(c => c[0] === 'rpc'), false, 'GET must never create tasks');
  const hidden = await f.request({ view: 'automation', opportunityId: id(99) });
  assert.equal(hidden.statusCode, 404);
});

test('requests fail closed for authentication, tenant mismatch, Sales baseline and edit capability', async () => {
  for (const [ctx, hasFeatureAccess, expected] of [
    [{ ...context, isAuthenticated: false }, () => true, 401],
    [{ ...context, tenantMismatch: true }, () => true, 409],
    [{ ...context, tenantId: null }, () => true, 400],
    [context, () => false, 403],
    [context, (role, feature) => feature === 'sales.dashboard', 403],
    [{ ...context, memberExcludedFeatures: ['sales.opportunities.manage'] }, () => true, 403],
  ]) {
    const f = fixture({ getTenantContext: async () => ctx, hasFeatureAccess });
    const res = await f.request({}, { opportunityId: id(5), expectedVersion: 2, action: 'create' });
    assert.equal(res.statusCode, expected);
    assert.equal(f.calls.some(c => c[0] === 'rpc'), false);
  }
});

test('opportunity ownership, tenant scope, create-board permission and Board View are checked', async () => {
  for (const deny of ['ownership', 'tenant', 'projects.boards.create', 'projects.board-view']) {
    const f = fixture({ hasFeatureAccess: async (role, key) => key !== deny });
    if (deny === 'ownership') f.rows.opportunity[0].owner_id = id(9);
    if (deny === 'tenant') f.rows.opportunity[0].tenant_id = id(9);
    f.rows.opportunity[0].task_mode = 'project';
    const res = await f.request({}, { opportunityId: id(5), expectedVersion: 2, action: 'create' });
    assert.equal(res.statusCode, ['ownership', 'tenant'].includes(deny) ? 404 : 403);
    assert.equal(f.calls.some(c => c[0] === 'rpc'), false);
  }
});

test('a denied Sales user cannot discover opportunity association via Projects', async () => {
  const f = fixture({ hasFeatureAccess: async () => false });
  const res = await f.request({ boardId: id(6) });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { opportunity: null });
  assert.equal(f.calls.length, 0);
});

test('board panel checks board membership AND opportunity permissions; projects cannot grant Sales visibility', async () => {
  for (const denied of ['board', 'opportunity', 'cross-tenant']) {
    const f = fixture();
    f.rows.sales_opportunity_project = [{ tenant_id: id(1), board_id: id(6), opportunity_id: id(5) }];
    if (denied === 'board') f.rows.project_board_member = [];
    if (denied === 'opportunity') f.rows.opportunity[0].owner_id = id(99);
    if (denied === 'cross-tenant') f.rows.project_board[0].tenant_id = id(99);
    const res = await f.request({ boardId: id(6) });
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, { opportunity: null });
  }
  const f = fixture();
  f.rows.sales_opportunity_project = [{ tenant_id: id(1), board_id: id(6), opportunity_id: id(5) }];
  const res = await f.request({ boardId: id(6) });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.opportunity.name, 'Deal');
  assert.equal(res.body.opportunity.organization.name, 'Customer');
  assert.equal(res.body.opportunity.permissions.canEdit, true);
  assert.equal(res.body.opportunity.tenant_id, undefined);
});

test('inaccessible linked board is redacted and cannot be unlinked after creation', async () => {
  const f = fixture();
  f.rows.sales_opportunity_project = [{ tenant_id: id(1), board_id: id(6), opportunity_id: id(5) }];
  f.rows.project_board_member = [];
  const res = await f.request({ opportunityId: id(5) });
  assert.equal(res.body.board, null);
  assert.equal(res.body.boardUnavailable, true);
  const unlink = await f.request({}, { opportunityId: id(5), action: 'unlink', expectedVersion: 2 });
  assert.equal(unlink.statusCode, 409);
  assert.equal(f.calls.some(c => c[0] === 'rpc'), false);
});

test('standard tasks do not require Projects access; project tasks do', async () => {
  const f = fixture({ hasFeatureAccess: async (role, feature) => !feature.startsWith('projects.') });
  assert.equal((await f.request({ view: 'tasks', source: 'standard' })).statusCode, 200);
  assert.equal((await f.request({ view: 'tasks', source: 'project' })).statusCode, 403);
  assert.equal((await f.request({}, { opportunityId: id(5), action: 'mode', taskMode: 'standard', expectedVersion: 2 })).statusCode, 409);
});

test('legacy non-UUID identity cannot enter UUID-backed Projects, standard tasks remain usable', async () => {
  const f = fixture();
  f.rows.member[0].identity_id = 'legacy-identity';
  assert.equal((await f.request({ opportunityId: id(5) })).body.permissions.canCreateBoard, false);
  assert.equal((await f.request({ view: 'tasks', source: 'standard' })).statusCode, 200);
  assert.equal((await f.request({ view: 'tasks', source: 'project' })).statusCode, 403);
});

test('filters validate dates, enums and bounded pagination, not SQL/PostgREST text', () => {
  const options = projectTaskOptions({ source: 'standard', scope: 'all', dueFrom: '2026-10-01',
    dueTo: '2026-10-31', sort: 'priority', page: '2', pageSize: '50' });
  assert.equal(options.page, 2);
  assert.equal(options.pageSize, 50);
  for (const query of [{ dueFrom: '2026-02-30' }, { dueTo: '2026-13-01' }, { pageSize: 101 },
    { source: 'other' }, { status: 'deleted' }, { scope: 'unrestricted' }, { sort: 'title;DROP' },
    { opportunityId: 'invalid' }, { overdue: 'yes' }, { dueFrom: '2026-10-31', dueTo: '2026-10-01' }]) {
    assert.throws(() => projectTaskOptions(query), error => error.status === 400);
  }
});

test('invalid commands never reach database mutations, including unauthorised board candidate discovery', async () => {
  for (const body of [
    { action: 'link', boardId: 'invalid', expectedVersion: 2 }, { action: 'destroy', expectedVersion: 2 },
    { action: 'mode', taskMode: 'both', expectedVersion: 2 }, { action: 'create' },
  ]) {
    const f = fixture();
    assert.equal((await f.request({}, { opportunityId: id(5), ...body })).statusCode, 400);
    assert.equal(f.calls.some(c => c[0] === 'rpc'), false);
  }
  const f = fixture({ hasFeatureAccess: async (role, feature) => feature !== 'sales.opportunities.manage' });
  assert.equal((await f.request({ view: 'boards', opportunityId: id(5) })).statusCode, 403);
});

test('linked-board task endpoints enforce Projects role/capabilities and tenant without requiring Sales', async () => {
  for (const scenario of ['allowed', 'ordinary', 'viewer', 'archived', 'missing membership', 'tenant', 'capability', 'anonymous']) {
    const f = fixture();
    f.rows.sales_opportunity_project = scenario === 'ordinary' ? []
      : [{ board_id: id(6), tenant_id: id(1) }];
    if (scenario === 'viewer') f.rows.project_board_member[0].role = 'viewer';
    if (scenario === 'archived') f.rows.project_board[0].is_archived = true;
    if (scenario === 'missing membership') f.rows.project_board_member = [];
    const ctx = scenario === 'tenant' ? { ...context, tenantId: id(99) }
      : scenario === 'anonymous' ? { ...context, isAuthenticated: false } : context;
    const response = { statusCode: null, status(n) { this.statusCode = n; return this; }, json() {} };
    const allowed = await guardSalesLinkedProject({ method: 'POST' }, response, id(6), 'projects.board-view.assign-cards', {
      db: f.db, getTenantContext: async () => ctx, hasAdminAccess: async () => false,
      hasFeatureAccess: async (role, feature) => feature.startsWith('projects.')
        && !(scenario === 'capability' && feature.endsWith('assign-cards')),
    });
    assert.equal(allowed, ['allowed', 'ordinary'].includes(scenario), scenario);
    if (!allowed) assert.equal(response.statusCode, scenario === 'anonymous' ? 401 : 403, scenario);
  }
});

test('task settings are locked after creation; only legacy project mode without a board may create/link once', async () => {
  const cases = [
    ['standard', [], { action: 'mode', taskMode: 'project' }], ['standard', [], { action: 'create' }],
    ['standard', [], { action: 'link', boardId: id(6) }], ['standard', [], { action: 'unlink' }],
    ['project', [{ tenant_id: id(1), board_id: id(6), opportunity_id: id(5) }], { action: 'unlink' }],
    ['project', [{ tenant_id: id(1), board_id: id(6), opportunity_id: id(5) }], { action: 'create' }],
    ['project', [{ tenant_id: id(1), board_id: id(6), opportunity_id: id(5) }], { action: 'mode', taskMode: 'standard' }],
    ['project', [], { action: 'mode', taskMode: 'standard' }], ['project', [], { action: 'unlink' }],
  ];
  for (const [mode, links, body] of cases) {
    const f = fixture();
    f.rows.opportunity[0].task_mode = mode;
    f.rows.sales_opportunity_project = links;
    const res = await f.request({}, { opportunityId: id(5), expectedVersion: 2, ...body });
    assert.equal(res.statusCode, 409, JSON.stringify([mode, links.length, body]));
    assert.match(res.body.error, /fixed when the opportunity is created/);
    assert.equal(f.calls.some(c => c[0] === 'rpc'), false);
  }
  for (const body of [{ action: 'create' }, { action: 'link', boardId: id(6) }]) {
    const f = fixture();
    f.rows.opportunity[0].task_mode = 'project';
    const res = await f.request({}, { opportunityId: id(5), expectedVersion: 2, ...body });
    assert.equal(res.statusCode, 200);
    assert.equal(f.calls.find(c => c[0] === 'rpc')[2].p_action, body.action);
  }
});

test('eligible boards and create options are available before an opportunity exists, with the same access rules', async () => {
  const f = fixture();
  const boards = await f.request({ view: 'boards', search: 'Shared', page: '2' });
  assert.equal(boards.statusCode, 200);
  const rpc = f.calls.find(c => c[0] === 'rpc');
  assert.equal(rpc[1], 'list_sales_project_boards');
  assert.deepEqual(rpc[2], { p_tenant: id(1), p_identity: id(4), p_search: 'Shared', p_page: 2, p_size: 25 });
  assert.deepEqual((await f.request({ view: 'create-options' })).body, { canLinkBoard: true, canCreateBoard: true });
  for (const [denied, expected] of [
    ['projects.board-view', { canLinkBoard: false, canCreateBoard: false }],
    ['projects.boards.create', { canLinkBoard: true, canCreateBoard: false }],
  ]) {
    const g = fixture({ hasFeatureAccess: async (role, key) => key !== denied });
    assert.deepEqual((await g.request({ view: 'create-options' })).body, expected, denied);
    assert.equal((await g.request({ view: 'boards' })).statusCode, denied === 'projects.board-view' ? 403 : 200);
  }
  const manage = fixture({ hasFeatureAccess: async (role, key) => key !== 'sales.opportunities.manage' });
  assert.equal((await manage.request({ view: 'boards' })).statusCode, 403);
  assert.equal((await manage.request({ view: 'create-options' })).statusCode, 403);
  assert.equal(manage.calls.some(c => c[0] === 'rpc'), false);
  const legacy = fixture();
  legacy.rows.member[0].identity_id = 'legacy-identity';
  assert.equal((await legacy.request({ view: 'boards' })).statusCode, 403);
});

test('deleting a linked board never reopens board setup; the legacy exception is used once', async () => {
  // Board deleted (link cascaded away) but an attachment was recorded.
  const f = fixture();
  f.rows.opportunity[0].task_mode = 'project';
  f.rows.sales_opportunity_board_attachment = [{ tenant_id: id(1), opportunity_id: id(5) }];
  assert.equal((await f.request({ opportunityId: id(5) })).body.needsBoard, false);
  for (const body of [{ action: 'create' }, { action: 'link', boardId: id(6) }]) {
    const res = await f.request({}, { opportunityId: id(5), expectedVersion: 2, ...body });
    assert.equal(res.statusCode, 409);
  }
  assert.equal(f.calls.some(c => c[0] === 'rpc' && c[1] === 'change_sales_project'), false);
  // Attachment record from another tenant does not count.
  const other = fixture();
  other.rows.opportunity[0].task_mode = 'project';
  other.rows.sales_opportunity_board_attachment = [{ tenant_id: id(9), opportunity_id: id(5) }];
  assert.equal((await other.request({ opportunityId: id(5) })).body.needsBoard, true);
  // Before the attachment record exists in the database, fail closed.
  const missing = fixture();
  missing.rows.opportunity[0].task_mode = 'project';
  const from = missing.db.from.bind(missing.db);
  missing.db.from = table => table !== 'sales_opportunity_board_attachment' ? from(table) : {
    select() { return this; }, eq() { return this; },
    maybeSingle: async () => ({ data: null, error: { code: 'PGRST205', message: 'missing' } }) };
  assert.equal((await missing.request({ opportunityId: id(5) })).body.needsBoard, false);
  assert.equal((await missing.request({}, { opportunityId: id(5), expectedVersion: 2, action: 'create' })).statusCode, 409);
});

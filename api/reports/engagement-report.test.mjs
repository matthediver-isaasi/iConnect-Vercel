import assert from 'node:assert/strict';
import test from 'node:test';
import { __setRoleAccessOverlayForTests } from '../_lib/roleVisibility.js';
__setRoleAccessOverlayForTests([]);

import {
  authorizeEngagementReport,
  createEngagementReportHandler,
  ENGAGEMENT_REPORT_FEATURE,
} from '../_routes/reports/engagement-report.js';

function roleDb({ role = { excluded_features: [] }, error = null } = {}) {
  const calls = [];
  return {
    calls,
    from(table) {
      assert.equal(table, 'role');
      const filters = [];
      calls.push({ table, filters });
      const query = {
        select() { return query; },
        eq(column, value) { filters.push([column, value]); return query; },
        async maybeSingle() { return { data: role, error }; },
      };
      return query;
    },
  };
}

const memberContext = {
  isAuthenticated: true,
  tenantId: 'tenant-a',
  memberId: 'member-a',
  roleId: 'role-a',
  memberExcludedFeatures: [],
};

test('access requires an authenticated tenant and rejects tenant mismatches', async () => {
  assert.deepEqual(await authorizeEngagementReport({ tenantId: 'tenant-a' }, roleDb()), {
    allowed: false, status: 401, error: 'Authentication required',
  });
  assert.deepEqual(await authorizeEngagementReport({
    ...memberContext, tenantMismatch: true,
  }, roleDb()), {
    allowed: false, status: 409, error: 'Workspace context mismatch',
  });
});

test('tenant dashboard users retain the explicit admin bypass', async () => {
  let read = false;
  const db = { from() { read = true; throw new Error('must not read a role'); } };
  assert.deepEqual(await authorizeEngagementReport({
    isAuthenticated: true, tenantId: 'tenant-a', tenantUserId: 'tenant-user-a',
  }, db), { allowed: true });
  assert.equal(read, false);
});

test('member roles are looked up inside the authenticated tenant', async () => {
  const db = roleDb();
  assert.deepEqual(await authorizeEngagementReport(memberContext, db), { allowed: true });
  assert.deepEqual(db.calls[0].filters, [
    ['tenant_id', 'tenant-a'],
    ['id', 'role-a'],
  ]);
});

test('direct, parent, and legacy report exclusions are enforced', async () => {
  for (const excluded of [
    ENGAGEMENT_REPORT_FEATURE,
    'reports',
    'page_OrganisationEngagementReport',
    'page_admin_OrganisationEngagementReport',
  ]) {
    const result = await authorizeEngagementReport(memberContext, roleDb({
      role: { excluded_features: [excluded] },
    }));
    assert.equal(result.allowed, false, `${excluded} must deny report access`);
    assert.equal(result.status, 403);
  }
});

test('per-member exclusions are combined with role exclusions', async () => {
  const result = await authorizeEngagementReport({
    ...memberContext,
    memberExcludedFeatures: [ENGAGEMENT_REPORT_FEATURE],
  }, roleDb());
  assert.equal(result.allowed, false);
  assert.equal(result.status, 403);
});

test('report access is independent of portal admin access', async () => {
  const allowed = await authorizeEngagementReport(memberContext, roleDb({
    role: { excluded_features: ['admin.role-management'] },
  }));
  assert.equal(allowed.allowed, true);
  const denied = await authorizeEngagementReport(memberContext, roleDb({
    role: { excluded_features: ['admin.role-management', ENGAGEMENT_REPORT_FEATURE] },
  }));
  assert.equal(denied.allowed, false);
});

test('missing, cross-tenant, and failed role reads fail closed', async () => {
  for (const db of [
    roleDb({ role: null }),
    roleDb({ role: null, error: new Error('database error') }),
  ]) {
    const result = await authorizeEngagementReport(memberContext, db);
    assert.equal(result.allowed, false);
    assert.equal(result.status, 403);
  }
  const thrown = {
    from() { throw new Error('database unavailable'); },
  };
  assert.equal((await authorizeEngagementReport(memberContext, thrown)).allowed, false);
  assert.equal((await authorizeEngagementReport({
    ...memberContext, roleId: null,
  }, roleDb())).allowed, false);
});

function reportDb() {
  const calls = [];
  const rows = {
    role: [{ excluded_features: [] }],
    member: [{
      id: 'member-a',
      first_name: 'Alex',
      last_name: 'Able',
      email: 'alex@example.test',
      organization_id: 'org-a',
      last_activity: null,
      login_enabled: true,
      profile_photo_url: null,
    }],
    organization: [
      { id: 'org-a', name: 'Tenant A Organisation', tenant_id: 'tenant-a' },
      { id: 'org-foreign', name: 'Foreign Organisation', tenant_id: 'tenant-b' },
    ],
  };
  return {
    calls,
    from(table) {
      const call = { table, filters: [] };
      calls.push(call);
      const query = {
        select() { return query; },
        eq(column, value) { call.filters.push(['eq', column, value]); return query; },
        not(column, operator, value) { call.filters.push(['not', column, operator, value]); return query; },
        in(column, value) { call.filters.push(['in', column, value]); return query; },
        order() { return query; },
        limit() { return query; },
        async maybeSingle() {
          const tenant = call.filters.find(item => item[1] === 'tenant_id')?.[2];
          const id = call.filters.find(item => item[1] === 'id')?.[2];
          const data = tenant === 'tenant-a' && id === 'role-a' ? rows.role[0] : null;
          return { data, error: null };
        },
        async range() {
          return { data: table === 'member' ? rows.member : [], error: null };
        },
        then(resolve, reject) {
          try {
            let data = rows[table] || [];
            for (const filter of call.filters) {
              if (filter[0] === 'eq') data = data.filter(row => row[filter[1]] === filter[2]);
              if (filter[0] === 'in') data = data.filter(row => filter[2].includes(row[filter[1]]));
            }
            return Promise.resolve({ data, error: null }).then(resolve, reject);
          } catch (error) {
            return Promise.reject(error).then(resolve, reject);
          }
        },
      };
      return query;
    },
  };
}

function response() {
  return {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

test('the API authorizes before report reads and tenant-scopes organisation reads', async () => {
  const deniedDb = reportDb();
  const deniedHandler = createEngagementReportHandler({
    db: deniedDb,
    getTenantContext: async () => ({ tenantId: 'tenant-a', isAuthenticated: false }),
  });
  const deniedResponse = response();
  await deniedHandler({ method: 'GET', query: {} }, deniedResponse);
  assert.equal(deniedResponse.statusCode, 401);
  assert.equal(deniedDb.calls.length, 0, 'unauthorized requests must not read report tables');

  const db = reportDb();
  const handler = createEngagementReportHandler({
    db,
    getTenantContext: async () => memberContext,
  });
  const res = response();
  await handler({ method: 'GET', query: {} }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.organizations.length, 1);
  assert.equal(res.body.organizations[0].organizationName, 'Tenant A Organisation');
  const organizationRead = db.calls.find(call => call.table === 'organization');
  assert.ok(organizationRead);
  assert.ok(organizationRead.filters.some(filter =>
    filter[0] === 'eq' && filter[1] === 'tenant_id' && filter[2] === 'tenant-a'));
});

test('the API computes tenant-scoped lastMeetingDate per organisation and tolerates missing meeting tables', async () => {
  const makeDb = ({ meetingsError = null } = {}) => {
    const rows = {
      role: [{ excluded_features: [] }],
      member: [
        { id: 'm1', first_name: 'Alex', last_name: 'Able', email: 'a@example.test', organization_id: 'org-a', last_activity: null, login_enabled: true, profile_photo_url: null },
        { id: 'm2', first_name: 'Beth', last_name: 'Baker', email: 'b@example.test', organization_id: 'org-a', last_activity: null, login_enabled: true, profile_photo_url: null },
        { id: 'm3', first_name: 'Carl', last_name: 'Clark', email: 'c@example.test', organization_id: 'org-b', last_activity: null, login_enabled: true, profile_photo_url: null },
      ],
      organization: [
        { id: 'org-a', name: 'Org A', tenant_id: 'tenant-a' },
        { id: 'org-b', name: 'Org B', tenant_id: 'tenant-a' },
      ],
      crm_member_meeting: [
        { id: 'mtg-1', tenant_id: 'tenant-a', occurred_at: '2026-04-10T10:00:00Z' },
        { id: 'mtg-2', tenant_id: 'tenant-a', occurred_at: '2026-06-15T14:30:00Z' },
        { id: 'mtg-foreign', tenant_id: 'tenant-b', occurred_at: '2026-12-01T09:00:00Z' },
      ],
      crm_member_meeting_attendee: [
        { tenant_id: 'tenant-a', meeting_id: 'mtg-1', member_id: 'm1' },
        { tenant_id: 'tenant-a', meeting_id: 'mtg-2', member_id: 'm2' },
        { tenant_id: 'tenant-b', meeting_id: 'mtg-foreign', member_id: 'm3' },
      ],
    };
    return {
      from(table) {
        const filters = [];
        const filterRows = () => {
          let data = rows[table] || [];
          for (const [op, col, val] of filters) {
            if (op === 'eq') data = data.filter(r => r[col] === val);
            if (op === 'in') data = data.filter(r => val.includes(r[col]));
          }
          return data;
        };
        const query = {
          select() { return query; },
          eq(c, v) { filters.push(['eq', c, v]); return query; },
          not() { return query; },
          in(c, v) { filters.push(['in', c, v]); return query; },
          order() { return query; },
          limit() { return query; },
          async maybeSingle() { return { data: table === 'role' ? rows.role[0] : null, error: null }; },
          async range() {
            if (table === 'crm_member_meeting' && meetingsError) return { data: null, error: meetingsError };
            return { data: table === 'member' ? rows.member : filterRows(), error: null };
          },
          then(resolve, reject) {
            return Promise.resolve({ data: filterRows(), error: null }).then(resolve, reject);
          },
        };
        return query;
      },
    };
  };

  const res = response();
  await createEngagementReportHandler({ db: makeDb(), getTenantContext: async () => memberContext })({ method: 'GET', query: {} }, res);
  assert.equal(res.statusCode, 200);
  const orgA = res.body.organizations.find(o => o.organizationId === 'org-a');
  const orgB = res.body.organizations.find(o => o.organizationId === 'org-b');
  assert.equal(orgA.lastMeetingDate, '2026-06-15T14:30:00Z');
  assert.equal(orgB.lastMeetingDate, null);

  const missingRes = response();
  await createEngagementReportHandler({
    db: makeDb({ meetingsError: { code: '42P01', message: 'relation does not exist' } }),
    getTenantContext: async () => memberContext,
  })({ method: 'GET', query: {} }, missingRes);
  assert.equal(missingRes.statusCode, 200);
  assert.equal(missingRes.body.organizations.find(o => o.organizationId === 'org-a').lastMeetingDate, null);
});

test('the engagement report attributes cross-org meetings to non-primary orgs and excludes the primary organisation', async () => {
  const makeDb = ({ orgs, primaryError = null } = {}) => {
    const rows = {
      role: [{ id: memberContext.roleId, tenant_id: memberContext.tenantId, excluded_features: [] }],
      system_settings: [],
      member: [
        { id: 'm-primary', first_name: 'Pat', last_name: 'Staff', email: 'pat@primary.test', organization_id: 'org-primary', last_activity: null, login_enabled: true, profile_photo_url: null },
        { id: 'm-a', first_name: 'Alex', last_name: 'Able', email: 'a@example.test', organization_id: 'org-a', last_activity: null, login_enabled: true, profile_photo_url: null },
        { id: 'm-b', first_name: 'Beth', last_name: 'Baker', email: 'b@example.test', organization_id: 'org-b', last_activity: null, login_enabled: true, profile_photo_url: null },
      ],
      organization: orgs || [
        { id: 'org-primary', name: 'Primary Tenant Org', tenant_id: 'tenant-a', is_primary: true, created_at: '2020-01-01T00:00:00Z' },
        { id: 'org-a', name: 'Org A', tenant_id: 'tenant-a', is_primary: false, created_at: '2020-01-02T00:00:00Z' },
        { id: 'org-b', name: 'Org B', tenant_id: 'tenant-a', is_primary: false, created_at: '2020-01-03T00:00:00Z' },
      ],
      crm_member_meeting: [
        { id: 'mtg-cross', tenant_id: 'tenant-a', occurred_at: '2026-07-01T09:30:00Z' },
      ],
      crm_member_meeting_attendee: [
        { tenant_id: 'tenant-a', meeting_id: 'mtg-cross', member_id: 'm-primary' },
        { tenant_id: 'tenant-a', meeting_id: 'mtg-cross', member_id: 'm-a' },
        { tenant_id: 'tenant-a', meeting_id: 'mtg-cross', member_id: 'm-b' },
      ],
    };
    return {
      from(table) {
        const filters = [];
        const orders = [];
        const filterRows = () => {
          let data = rows[table] || [];
          for (const [op, col, val] of filters) {
            if (op === 'eq') data = data.filter(r => r[col] === val);
            if (op === 'in') data = data.filter(r => val.includes(r[col]));
          }
          if (orders.length) {
            const [col] = orders[0];
            data = [...data].sort((a, b) => String(a[col] || '').localeCompare(String(b[col] || '')));
          }
          return data;
        };
        const query = {
          select() { return query; },
          eq(c, v) { filters.push(['eq', c, v]); return query; },
          not() { return query; },
          in(c, v) { filters.push(['in', c, v]); return query; },
          order(c) { orders.push([c]); return query; },
          limit() { return query; },
          async maybeSingle() {
            if (table === 'organization' && primaryError && filters.some(([op, c, v]) => op === 'eq' && c === 'is_primary' && v === true)) {
              return { data: null, error: primaryError };
            }
            return { data: filterRows()[0] || null, error: null };
          },
          async range() {
            return { data: table === 'member' ? rows.member : filterRows(), error: null };
          },
          then(resolve, reject) {
            return Promise.resolve({ data: filterRows(), error: null }).then(resolve, reject);
          },
        };
        return query;
      },
    };
  };

  // Marked primary org is excluded; both non-primary orgs receive the shared meeting date
  const res = response();
  await createEngagementReportHandler({ db: makeDb(), getTenantContext: async () => memberContext })({ method: 'GET', query: {} }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.organizations.find(o => o.organizationId === 'org-primary').lastMeetingDate, null);
  assert.equal(res.body.organizations.find(o => o.organizationId === 'org-a').lastMeetingDate, '2026-07-01T09:30:00Z');
  assert.equal(res.body.organizations.find(o => o.organizationId === 'org-b').lastMeetingDate, '2026-07-01T09:30:00Z');

  // Legacy schema (42703 missing is_primary) falls back to earliest-created org
  const fallbackRes = response();
  await createEngagementReportHandler({
    db: makeDb({
      orgs: [
        { id: 'org-primary', name: 'Primary Tenant Org', tenant_id: 'tenant-a', created_at: '2020-01-01T00:00:00Z' },
        { id: 'org-a', name: 'Org A', tenant_id: 'tenant-a', created_at: '2020-01-02T00:00:00Z' },
        { id: 'org-b', name: 'Org B', tenant_id: 'tenant-a', created_at: '2020-01-03T00:00:00Z' },
      ],
      primaryError: { code: '42703', message: 'column does not exist' },
    }),
    getTenantContext: async () => memberContext,
  })({ method: 'GET', query: {} }, fallbackRes);
  assert.equal(fallbackRes.statusCode, 200);
  assert.equal(fallbackRes.body.organizations.find(o => o.organizationId === 'org-primary').lastMeetingDate, null);
  assert.equal(fallbackRes.body.organizations.find(o => o.organizationId === 'org-a').lastMeetingDate, '2026-07-01T09:30:00Z');
  assert.equal(fallbackRes.body.organizations.find(o => o.organizationId === 'org-b').lastMeetingDate, '2026-07-01T09:30:00Z');

  // Real DB error during primary-org lookup propagates as 500
  const errRes = response();
  await createEngagementReportHandler({
    db: makeDb({ primaryError: { code: 'XX000', message: 'database failure' } }),
    getTenantContext: async () => memberContext,
  })({ method: 'GET', query: {} }, errRes);
  assert.equal(errRes.statusCode, 500);
});
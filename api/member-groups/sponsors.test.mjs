import test from 'node:test';
import assert from 'node:assert/strict';
import {
  authorizeMemberGroupSponsorEntityRequest,
  isMemberGroupSponsorEntity,
} from '../_lib/memberGroupSponsors.js';
import { createMemberGroupSponsorsHandler } from './sponsors.js';
import { createPublicGroupContentHandler } from '../_routes/public/member-group-content.js';

const tenantId = '11111111-1111-4111-8111-111111111111';
const otherTenantId = '99999999-9999-4999-8999-999999999999';
const groupId = '22222222-2222-4222-8222-222222222222';
const sponsorId = '33333333-3333-4333-8333-333333333333';
const categoryId = '44444444-4444-4444-8444-444444444444';
const memberId = '55555555-5555-4555-8555-555555555555';

function makeMockDb(tables) {
  return {
    from(table) {
      let filters = [];
      let columns = '*';
      let orderBys = [];
      let limitCount = Infinity;
      const q = {
        select(c) { columns = c; return q; },
        eq(k, v) { filters.push((r) => r[k] === v); return q; },
        in(k, v) { filters.push((r) => v.includes(r[k])); return q; },
        order(col, { ascending = true } = {}) { orderBys.push({ col, ascending }); return q; },
        limit(n) { limitCount = n; return q; },
        maybeSingle() {
          const rows = execute();
          return Promise.resolve({ data: rows[0] || null, error: null });
        },
        then(resolve, reject) {
          return Promise.resolve({ data: execute(), error: null }).then(resolve, reject);
        },
      };
      function execute() {
        let rows = (tables[table] || []).filter((r) => filters.every((fn) => fn(r)));
        if (orderBys.length > 0) {
          rows = [...rows].sort((a, b) => {
            for (const { col, ascending } of orderBys) {
              const av = a[col];
              const bv = b[col];
              if (av === bv) continue;
              const cmp = typeof av === 'number' && typeof bv === 'number'
                ? av - bv
                : String(av ?? '').localeCompare(String(bv ?? ''));
              return ascending ? cmp : -cmp;
            }
            return 0;
          });
        }
        rows = rows.slice(0, limitCount);
        if (columns !== '*') {
          const keys = columns.split(',').map((k) => k.trim());
          rows = rows.map((r) => Object.fromEntries(keys.map((k) => [k, r[k]])));
        }
        return rows;
      }
      return q;
    },
  };
}

function makeRes() {
  return {
    code: 200,
    headers: {},
    body: null,
    setHeader(k, v) { this.headers[k] = v; },
    status(c) { this.code = c; return this; },
    json(b) { this.body = b; return this; },
  };
}

test('entity boundary enforces portal-admin-only writes and rejects non-portal group admins', async () => {
  assert.equal(isMemberGroupSponsorEntity('MemberGroupSponsorCategory'), true);
  assert.equal(isMemberGroupSponsorEntity('member_group_sponsor_assignment'), true);
  assert.equal(isMemberGroupSponsorEntity('MemberGroup'), false);

  // Unauthenticated blocked for all methods.
  for (const method of ['GET', 'POST', 'PATCH', 'DELETE']) {
    const err = await authorizeMemberGroupSponsorEntityRequest({
      entity: 'MemberGroupSponsorAssignment',
      method,
      tenantCtx: { isAuthenticated: false, tenantId: null },
      hasAdminAccess: async () => false,
    });
    assert.equal(err?.status, 401);
  }

  // Regular member / non-portal group admin cannot write.
  for (const method of ['POST', 'PATCH', 'PUT', 'DELETE']) {
    const err = await authorizeMemberGroupSponsorEntityRequest({
      entity: 'MemberGroupSponsorCategory',
      method,
      tenantCtx: { isAuthenticated: true, tenantId, memberId },
      hasAdminAccess: async () => false,
    });
    assert.equal(err?.status, 403);
  }

  // Portal admin can read and write.
  for (const method of ['GET', 'POST', 'PATCH', 'DELETE']) {
    const err = await authorizeMemberGroupSponsorEntityRequest({
      entity: 'MemberGroupSponsorAssignment',
      method,
      tenantCtx: { isAuthenticated: true, tenantId, tenantUserId: 'admin-1' },
      hasAdminAccess: async () => true,
    });
    assert.equal(err, null);
  }
});

test('authenticated /api/member-groups/sponsors enforces auth, group visibility, and public-safe fields', async () => {
  const tables = {
    member_group: [{ id: groupId, tenant_id: tenantId, is_active: true, allow_self_join: true }],
    member_group_assignment: [],
    member_group_sponsor_category: [
      { id: categoryId, tenant_id: tenantId, group_id: groupId, name: 'Headline', display_order: 1 },
    ],
    member_group_sponsor_assignment: [
      { id: 'a1', tenant_id: tenantId, group_id: groupId, sponsor_id: sponsorId, category_id: categoryId, sponsorship_detail: 'Annual Partner' },
    ],
    event_sponsor: [
      {
        id: sponsorId,
        tenant_id: tenantId,
        name: 'Acme Corp',
        logo_url: 'https://cdn.example/acme.png',
        website_url: 'https://acme.example',
        description: 'Supporting the group',
        organization_id: 'secret-org-id',
      },
    ],
  };

  // Unauthenticated -> 401
  const unauthHandler = createMemberGroupSponsorsHandler({
    db: makeMockDb(tables),
    getTenantContextFn: async () => ({ isAuthenticated: false, tenantId: null }),
    hasAdminAccessFn: async () => false,
  });
  const unauthRes = makeRes();
  await unauthHandler({ method: 'GET', query: { groupId } }, unauthRes);
  assert.equal(unauthRes.code, 401);

  // Regular member reading active self-join group -> 200 with public-safe fields only
  const memberHandler = createMemberGroupSponsorsHandler({
    db: makeMockDb(tables),
    getTenantContextFn: async () => ({ isAuthenticated: true, tenantId, memberId }),
    hasAdminAccessFn: async () => false,
  });
  const okRes = makeRes();
  await memberHandler({ method: 'GET', query: { groupId } }, okRes);
  assert.equal(okRes.code, 200);
  assert.equal(okRes.body.sponsors.length, 1);
  assert.equal(okRes.body.sponsors[0].name, 'Acme Corp');
  assert.equal(okRes.body.sponsors[0].organization_id, undefined);
  assert.equal(okRes.body.assignments[0].sponsorship_detail, 'Annual Partner');
  assert.equal(okRes.body.categories[0].name, 'Headline');

  // Inactive group hidden from regular member -> 404
  tables.member_group[0].is_active = false;
  const inactiveRes = makeRes();
  await memberHandler({ method: 'GET', query: { groupId } }, inactiveRes);
  assert.equal(inactiveRes.code, 404);

  // Active group admin can still read inactive group they manage -> 200
  tables.member_group_assignment.push({
    id: 'ma1', tenant_id: tenantId, group_id: groupId, member_id: memberId, is_group_admin: true, expires_at: null,
  });
  const groupAdminRes = makeRes();
  await memberHandler({ method: 'GET', query: { groupId } }, groupAdminRes);
  assert.equal(groupAdminRes.code, 200);

  // Portal admin can read inactive group without group assignment -> 200
  tables.member_group_assignment.length = 0;
  const portalAdminHandler = createMemberGroupSponsorsHandler({
    db: makeMockDb(tables),
    getTenantContextFn: async () => ({ isAuthenticated: true, tenantId, tenantUserId: 'admin-1' }),
    hasAdminAccessFn: async () => true,
  });
  const adminRes = makeRes();
  await portalAdminHandler({ method: 'GET', query: { groupId } }, adminRes);
  assert.equal(adminRes.code, 200);
});

test('public member-group-content action=sponsors gates by is_public, is_active, and tenant and strips internal fields', async () => {
  const tables = {
    member_group: [{ id: groupId, tenant_id: tenantId, is_public: true, is_active: true, name: 'Public Group' }],
    member_group_sponsor_category: [
      { id: categoryId, tenant_id: tenantId, group_id: groupId, name: 'Gold', display_order: 0 },
    ],
    member_group_sponsor_assignment: [
      { id: 'a1', tenant_id: tenantId, group_id: groupId, sponsor_id: sponsorId, category_id: categoryId, sponsorship_detail: 'Keynote support' },
    ],
    event_sponsor: [
      {
        id: sponsorId,
        tenant_id: tenantId,
        name: 'Acme Public',
        logo_url: 'https://cdn.example/logo.png',
        website_url: 'https://acme.example',
        description: 'Public bio',
        organization_id: 'internal-org-id',
      },
    ],
  };

  const handler = createPublicGroupContentHandler({
    db: makeMockDb(tables),
    resolveTenant: async () => ({ id: tenantId }),
  });

  const publicRes = makeRes();
  await handler({ method: 'GET', query: { groupId, action: 'sponsors' } }, publicRes);
  assert.equal(publicRes.code, 200);
  assert.equal(publicRes.body.sponsors.length, 1);
  assert.equal(publicRes.body.sponsors[0].name, 'Acme Public');
  assert.equal(publicRes.body.sponsors[0].organization_id, undefined);
  assert.equal(publicRes.body.assignments[0].sponsorship_detail, 'Keynote support');
  assert.equal(publicRes.body.categories[0].name, 'Gold');

  // Non-public group -> 404
  tables.member_group[0].is_public = false;
  const privateRes = makeRes();
  await handler({ method: 'GET', query: { groupId, action: 'sponsors' } }, privateRes);
  assert.equal(privateRes.code, 404);

  // Inactive public group -> 404
  tables.member_group[0].is_public = true;
  tables.member_group[0].is_active = false;
  const inactiveRes = makeRes();
  await handler({ method: 'GET', query: { groupId, action: 'sponsors' } }, inactiveRes);
  assert.equal(inactiveRes.code, 404);

  // Foreign tenant -> 404
  tables.member_group[0].is_active = true;
  tables.member_group[0].tenant_id = otherTenantId;
  const foreignRes = makeRes();
  await handler({ method: 'GET', query: { groupId, action: 'sponsors' } }, foreignRes);
  assert.equal(foreignRes.code, 404);
});

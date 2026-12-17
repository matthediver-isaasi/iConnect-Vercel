import test from 'node:test';
import assert from 'node:assert/strict';

// roleVisibility primes its DB overlay at import time in production. Unit
// fixtures install their own role result, so skip that unrelated network read
// before dynamically importing the handler.
process.env.ROLE_ACCESS_OVERLAY_SKIP_PRIME = '1';
const { __setRoleAccessOverlayForTests } = await import('../_lib/roleVisibility.js');
__setRoleAccessOverlayForTests([]);
const { default: handler } = await import('../_routes/auth/me.js');

const baseMember = {
  id: 'member-a',
  tenant_id: 'tenant-a',
  role_id: 'role-a',
  first_name: 'Ada',
  last_name: 'Lovelace',
};

function response() {
  return {
    statusCode: 200,
    headers: {},
    setHeader(key, value) { this.headers[key] = value; },
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; },
    end() { return this; },
  };
}

function database(roleResult) {
  const calls = [];
  return {
    calls,
    from(table) {
      const call = { table, select: null, filters: [] };
      calls.push(call);
      return {
        select(columns) { call.select = columns; return this; },
        eq(column, value) { call.filters.push([column, value]); return this; },
        async maybeSingle() {
          if (table === 'role') return roleResult;
          if (table === 'tenant_user_member_link') return { data: null, error: null };
          if (table === 'tenant') {
            return { data: { slug: 'tenant-a', domain: 'a.example.test' }, error: null };
          }
          throw new Error(`Unexpected query ${table}`);
        },
      };
    },
  };
}

function dependencies(db, member = baseMember) {
  return {
    db,
    readMember: async () => member,
    readSession: async () => ({ data: { memberId: member.id, tenantId: member.tenant_id } }),
    resolveHostTenant: async () => ({ id: member.tenant_id }),
  };
}

const request = {
  method: 'GET',
  headers: { host: 'a.example.test' },
  query: { memberId: 'member-b', tenant: 'tenant-b' },
};

test('masquerading never exposes the team-account switch from preserved admin context', async () => {
  const db = database({ data: { id:'role-a', tenant_id:'tenant-a', excluded_features:[] }, error:null });
  const member = { ...baseMember, _sessionPreservedTenantUserId: 'old-admin' };
  const deps = dependencies(db, member);
  deps.readSession = async () => ({ data: { memberId:member.id, tenantId:member.tenant_id, isMasquerading:true } });
  const res = response();
  await handler(request,res,deps);
  assert.equal(res.statusCode,200);
  assert.equal(res.body.isMasquerading,true);
  assert.equal(res.body.hasTenantUserLink,false);
});

test('lookup outage is 503, never an authoritative guest response', async () => {
  const { SessionUnavailableError } = await import('../_lib/sessionAvailability.js');
  const res = response();
  let memberReads = 0;
  await handler(request, res, {
    readSession: async () => { throw new SessionUnavailableError(); },
    readMember: async () => { memberReads++; },
  });
  assert.equal(res.statusCode, 503);
  assert.equal(res.body.code, 'SESSION_UNAVAILABLE');
  assert.equal(memberReads, 0);
});

test('auth/me returns one full, tenant-bound session role read', async () => {
  const role = {
    id: 'role-a',
    tenant_id: 'tenant-a',
    name: 'Members',
    excluded_features: ['admin_can_edit_members'],
    default_landing_page: 'Dashboard',
    show_bookmarks: false,
    layout_theme: 'standard',
  };
  const db = database({ data: role, error: null });
  const res = response();

  await handler(request, res, dependencies(db));

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.sessionRole, {
    status: 'ready',
    member_id: 'member-a',
    tenant_id: 'tenant-a',
    role_id: 'role-a',
    role,
  });
  assert.equal(res.body.isAdmin, true);
  assert.equal(res.body.canEditMembers, true);
  assert.equal(res.body.canManageCommunications, true);
  const roleCalls = db.calls.filter(({ table }) => table === 'role');
  assert.equal(roleCalls.length, 1);
  assert.equal(roleCalls[0].select, '*');
  assert.deepEqual(roleCalls[0].filters, [['id', 'role-a']]);
  assert.match(res.headers['Cache-Control'], /private, no-store/);
});

test('auth/me resolves legacy organisation tenancy only when it matches the authenticated session', async () => {
  const role = { id: 'role-a', tenant_id: 'tenant-a', default_landing_page: '/member-portal', excluded_features: [] };
  const member = { ...baseMember, tenant_id: null, organization_id: 'org-a', organization: { tenant_id: 'tenant-a' } };
  for (const sessionTenantId of ['tenant-a', 'foreign-tenant']) {
    const res = response();
    await handler(request, res, {
      ...dependencies(database({ data: role, error: null }), member),
      readSession: async () => ({ data: { memberId: member.id, tenantId: sessionTenantId } }),
    });
    assert.equal(res.body.tenant_id, sessionTenantId === 'tenant-a' ? 'tenant-a' : null);
    assert.equal(res.body.sessionRole.status, sessionTenantId === 'tenant-a' ? 'ready' : 'error');
  }
  assert.equal(member.tenant_id, null, 'the stored CRM member is not mutated');
});

test('auth/me reuses one authenticated session for the member and Canvas projections', async () => {
  const db = database({ data: null, error: null });
  const expectedSession = { data: { memberId: 'member-a', tenantId: 'tenant-a' } };
  let sessionReads = 0;
  let memberReads = 0;
  const res = response();

  await handler(request, res, {
    db,
    readSession: async () => {
      sessionReads += 1;
      return expectedSession;
    },
    readMember: async (_req, session) => {
      memberReads += 1;
      assert.equal(session, expectedSession);
      return baseMember;
    },
    resolveHostTenant: async () => ({ id: 'tenant-a' }),
  });

  assert.equal(res.statusCode, 200);
  assert.equal(sessionReads, 1);
  assert.equal(memberReads, 1);
});

test('auth/me reports missing and failed roles without granting capabilities or failing login', async () => {
  for (const [roleResult, expectedStatus] of [
    [{ data: null, error: null }, 'missing'],
    [{ data: null, error: { code: 'XX000', message: 'role read failed' } }, 'error'],
  ]) {
    const res = response();
    await handler(request, res, dependencies(database(roleResult)));

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.id, 'member-a');
    assert.deepEqual(res.body.sessionRole, {
      status: expectedStatus,
      member_id: 'member-a',
      tenant_id: 'tenant-a',
      role_id: 'role-a',
      role: null,
    });
    assert.equal(res.body.isAdmin, false);
    assert.equal(res.body.canEditMembers, false);
    assert.equal(res.body.canManageCommunications, false);
  }
});

test('auth/me rejects role rows with a foreign tenant or unexpected id', async () => {
  for (const role of [
    { id: 'role-a', tenant_id: 'tenant-b', excluded_features: [] },
    { id: 'role-b', tenant_id: 'tenant-a', excluded_features: [] },
  ]) {
    const res = response();
    await handler(request, res, dependencies(database({ data: role, error: null })));

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.sessionRole.status, 'error');
    assert.equal(res.body.sessionRole.role, null);
    assert.equal(res.body.isAdmin, false);
    assert.equal(res.body.canEditMembers, false);
    assert.equal(res.body.canManageCommunications, false);
  }
});

test('auth/me returns a typed missing snapshot when the member has no role', async () => {
  const member = { ...baseMember, role_id: null };
  const db = database({ data: null, error: null });
  const res = response();

  await handler(request, res, dependencies(db, member));

  assert.deepEqual(res.body.sessionRole, {
    status: 'missing',
    member_id: 'member-a',
    tenant_id: 'tenant-a',
    role_id: null,
    role: null,
  });
  assert.equal(db.calls.some(({ table }) => table === 'role'), false);
  assert.equal(res.body.isAdmin, false);
});
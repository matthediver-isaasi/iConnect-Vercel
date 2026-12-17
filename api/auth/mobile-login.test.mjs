import test from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { createMobileLoginHandler } from '../_routes/auth/mobile-login.js';

function createMockDb(seed) {
  const tables = {
    tenant_identity: structuredClone(seed.tenant_identity || []),
    tenant_membership_credentials: structuredClone(seed.tenant_membership_credentials || []),
    tenant_membership: structuredClone(seed.tenant_membership || []),
    tenant_user: structuredClone(seed.tenant_user || []),
    member: structuredClone(seed.member || []),
  };

  const applyFilters = (rows, filters) =>
    rows.filter(row => filters.every((fn) => fn(row)));

  return {
    tables,
    from(table) {
      const filters = [];
      let updatePatch = null;
      const query = {
        select() { return query; },
        eq(col, val) { filters.push((row) => row[col] === val); return query; },
        in(col, vals) { filters.push((row) => Array.isArray(vals) && vals.includes(row[col])); return query; },
        not(col, op, val) {
          if (op === 'is' && val === null) {
            filters.push((row) => row[col] !== null && row[col] !== undefined);
          }
          return query;
        },
        filter(col, op, val) {
          if (op === 'imatch') {
            const rx = new RegExp(val, 'i');
            filters.push((row) => typeof row[col] === 'string' && rx.test(row[col]));
          }
          return query;
        },
        order() { return query; },
        update(patch) { updatePatch = patch; return query; },
        async single() {
          const rows = applyFilters(tables[table] || [], filters);
          if (rows.length !== 1) return { data: null, error: { code: 'PGRST116' } };
          return { data: rows[0], error: null };
        },
        async maybeSingle() {
          const rows = applyFilters(tables[table] || [], filters);
          return { data: rows[0] || null, error: null };
        },
        then(resolve, reject) {
          return Promise.resolve().then(() => {
            const rows = applyFilters(tables[table] || [], filters);
            if (updatePatch) {
              for (const row of rows) Object.assign(row, updatePatch);
              return { data: rows, error: null };
            }
            return { data: rows, error: null };
          }).then(resolve, reject);
        },
      };
      return query;
    },
  };
}

function createResponse() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) { this.headers[k] = v; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    end() { return this; },
  };
}

function makeHandler(db) {
  return createMobileLoginHandler({
    supabase: db,
    createBearerSession: async (sessionData) => ({
      token: `tok-${sessionData.tenantId}`,
      expiresAt: '2027-01-01T00:00:00.000Z',
    }),
    evaluateMemberPortalLoginGate: async () => ({ blocked: false }),
    evaluateMemberOrganisationLoginAccess: async () => ({ blocked: false }),
  });
}

const gfiHash = bcrypt.hashSync('gfi-secret', 4);
const gsfHash = bcrypt.hashSync('gsf-secret', 4);
const sharedHash = bcrypt.hashSync('shared-secret', 4);

function baseSeed({ identityHash = null, creds = [] } = {}) {
  return {
    tenant_identity: [{
      id: 'id-1',
      email: 'member@example.test',
      first_name: 'Sam',
      last_name: 'Tester',
      password_hash: identityHash,
      failed_attempts: 0,
      locked_until: null,
    }],
    tenant_membership_credentials: creds,
    tenant_membership: [
      {
        id: 'tm-gfi',
        identity_id: 'id-1',
        tenant_id: 't-gfi',
        role: 'member',
        membership_type: 'member',
        status: 'active',
        member_id: 'm-gfi',
        tenant: { id: 't-gfi', name: 'GFI', slug: 'gfi', logo_url: null },
      },
      {
        id: 'tm-gsf',
        identity_id: 'id-1',
        tenant_id: 't-gsf',
        role: 'owner',
        membership_type: 'member',
        status: 'active',
        member_id: 'm-gsf',
        tenant: { id: 't-gsf', name: 'GSF', slug: 'gsf', logo_url: null },
      },
      {
        id: 'tm-bnms',
        identity_id: 'id-1',
        tenant_id: 't-bnms',
        role: 'member',
        membership_type: 'member',
        status: 'active',
        member_id: 'm-bnms',
        tenant: { id: 't-bnms', name: 'BNMS', slug: 'bnms', logo_url: null },
      },
    ],
    member: [
      { id: 'm-gfi', tenant_id: 't-gfi', identity_id: 'id-1', email: 'member@example.test', first_name: 'Sam', last_name: 'Tester', login_enabled: true },
      { id: 'm-bnms', tenant_id: 't-bnms', identity_id: 'id-1', email: 'member@example.test', first_name: 'Sam', last_name: 'Tester', login_enabled: true },
    ],
  };
}

test('initial mobile login with null identity.password_hash authenticates against per-tenant credentials and isolates tenants', async () => {
  const db = createMockDb(baseSeed({
    identityHash: null,
    creds: [
      { id: 'c-gfi', identity_id: 'id-1', tenant_id: 't-gfi', password_hash: gfiHash, failed_attempts: 0, locked_until: null },
      { id: 'c-gsf', identity_id: 'id-1', tenant_id: 't-gsf', password_hash: gsfHash, failed_attempts: 0, locked_until: null },
      { id: 'c-bnms', identity_id: 'id-1', tenant_id: 't-bnms', password_hash: gsfHash, failed_attempts: 0, locked_until: null },
    ],
  }));
  const handler = makeHandler(db);

  // Password matching only GFI signs straight into GFI without exposing GSF/BNMS.
  const gfiRes = createResponse();
  await handler({ method: 'POST', headers: {}, body: { email: 'member@example.test', password: 'gfi-secret' } }, gfiRes);
  assert.equal(gfiRes.statusCode, 200);
  assert.equal(gfiRes.body.success, true);
  assert.equal(gfiRes.body.token, 'tok-t-gfi');
  assert.equal(gfiRes.body.tenant.id, 't-gfi');

  // Password matching GSF and BNMS offers ONLY those two organisations in the picker (not GFI).
  const multiRes = createResponse();
  await handler({ method: 'POST', headers: {}, body: { email: 'member@example.test', password: 'gsf-secret' } }, multiRes);
  assert.equal(multiRes.statusCode, 200);
  assert.equal(multiRes.body.requiresTenantSelection, true);
  assert.deepEqual(multiRes.body.organisations.map(o => o.id), ['t-gsf', 't-bnms']);

  // Second step with explicit tenantId authenticates against that tenant's credential.
  const pickRes = createResponse();
  await handler({ method: 'POST', headers: {}, body: { email: 'member@example.test', password: 'gsf-secret', tenantId: 't-bnms' } }, pickRes);
  assert.equal(pickRes.statusCode, 200);
  assert.equal(pickRes.body.token, 'tok-t-bnms');
});

test('shared identity password never unlocks a tenant that has its own different per-tenant password', async () => {
  const db = createMockDb(baseSeed({
    identityHash: sharedHash,
    creds: [
      { id: 'c-gfi', identity_id: 'id-1', tenant_id: 't-gfi', password_hash: gfiHash, failed_attempts: 0, locked_until: null },
    ],
  }));
  const handler = makeHandler(db);

  const res = createResponse();
  await handler({ method: 'POST', headers: {}, body: { email: 'member@example.test', password: 'shared-secret' } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.requiresTenantSelection, true);
  assert.deepEqual(res.body.organisations.map(o => o.id), ['t-gsf', 't-bnms']);
});

test('wrong password without tenantId returns 401 Invalid email or password and increments failed_attempts', async () => {
  const db = createMockDb(baseSeed({
    identityHash: null,
    creds: [
      { id: 'c-gfi', identity_id: 'id-1', tenant_id: 't-gfi', password_hash: gfiHash, failed_attempts: 0, locked_until: null },
    ],
  }));
  const handler = makeHandler(db);

  const res = createResponse();
  await handler({ method: 'POST', headers: {}, body: { email: 'member@example.test', password: 'wrong-password' } }, res);
  assert.equal(res.statusCode, 401);
  assert.equal(res.body.error, 'Invalid email or password');
  assert.equal(db.tables.tenant_membership_credentials[0].failed_attempts, 1);
});

test('account with no shared or per-tenant password still returns Password not set', async () => {
  const db = createMockDb(baseSeed({ identityHash: null, creds: [] }));
  const handler = makeHandler(db);

  const res = createResponse();
  await handler({ method: 'POST', headers: {}, body: { email: 'member@example.test', password: 'anything' } }, res);
  assert.equal(res.statusCode, 401);
  assert.equal(res.body.error, 'Password not set');
  assert.equal(res.body.needsPasswordSetup, true);
});

test('locked per-tenant credentials are rejected and cannot be bypassed by omitting tenantId', async () => {
  const future = new Date(Date.now() + 10 * 60 * 1000).toISOString();
  const db = createMockDb(baseSeed({
    identityHash: null,
    creds: [
      { id: 'c-gfi', identity_id: 'id-1', tenant_id: 't-gfi', password_hash: gfiHash, failed_attempts: 5, locked_until: future },
    ],
  }));
  const handler = makeHandler(db);

  const res = createResponse();
  await handler({ method: 'POST', headers: {}, body: { email: 'member@example.test', password: 'gfi-secret' } }, res);
  assert.equal(res.statusCode, 401);
  assert.match(res.body.error, /locked/i);
});

test('mobile login skips a soft-deleted member linked by stale tenant_membership.member_id and resolves the active member', async () => {
  const seed = baseSeed({
    identityHash: null,
    creds: [
      { id: 'c-gfi', identity_id: 'id-1', tenant_id: 't-gfi', password_hash: gfiHash, failed_attempts: 0, locked_until: null },
    ],
  });
  seed.tenant_membership[0].member_id = 'm-gfi-deleted';
  seed.member = [
    {
      id: 'm-gfi-deleted',
      tenant_id: 't-gfi',
      identity_id: 'id-1',
      email: 'deleted_m-gfi-deleted@deleted.local',
      first_name: 'Deleted',
      last_name: 'Member',
      login_enabled: false,
    },
    {
      id: 'm-gfi-active',
      tenant_id: 't-gfi',
      identity_id: 'id-1',
      email: 'member@example.test',
      first_name: 'Sam',
      last_name: 'Active',
      login_enabled: true,
    },
  ];
  const db = createMockDb(seed);
  const handler = makeHandler(db);

  const res = createResponse();
  await handler({ method: 'POST', headers: {}, body: { email: 'member@example.test', password: 'gfi-secret', tenantId: 't-gfi' } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.user.id, 'm-gfi-active');
  assert.equal(res.body.token, 'tok-t-gfi');
});

test('mobile login still blocks an active member whose login_enabled is false and returns 404 when only a soft-deleted member exists', async () => {
  const disabledSeed = baseSeed({
    identityHash: null,
    creds: [
      { id: 'c-gfi', identity_id: 'id-1', tenant_id: 't-gfi', password_hash: gfiHash, failed_attempts: 0, locked_until: null },
    ],
  });
  disabledSeed.member[0].login_enabled = false;
  const disabledRes = createResponse();
  await makeHandler(createMockDb(disabledSeed))(
    { method: 'POST', headers: {}, body: { email: 'member@example.test', password: 'gfi-secret', tenantId: 't-gfi' } },
    disabledRes,
  );
  assert.equal(disabledRes.statusCode, 403);
  assert.equal(disabledRes.body.error, 'Login is disabled for this account.');

  const deletedOnlySeed = baseSeed({
    identityHash: null,
    creds: [
      { id: 'c-gfi', identity_id: 'id-1', tenant_id: 't-gfi', password_hash: gfiHash, failed_attempts: 0, locked_until: null },
    ],
  });
  deletedOnlySeed.member[0] = {
    id: 'm-gfi',
    tenant_id: 't-gfi',
    identity_id: 'id-1',
    email: 'deleted_m-gfi@deleted.local',
    first_name: 'Deleted',
    last_name: 'Member',
    login_enabled: false,
  };
  const deletedOnlyRes = createResponse();
  await makeHandler(createMockDb(deletedOnlySeed))(
    { method: 'POST', headers: {}, body: { email: 'member@example.test', password: 'gfi-secret', tenantId: 't-gfi' } },
    deletedOnlyRes,
  );
  assert.equal(deletedOnlyRes.statusCode, 404);
});

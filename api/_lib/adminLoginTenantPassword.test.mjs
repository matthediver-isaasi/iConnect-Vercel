import assert from 'node:assert/strict';
import { test, mock } from 'node:test';
import bcrypt from 'bcryptjs';

const hash = (value) => bcrypt.hashSync(value, 4);
let tables;
let sessions;

const database = {
  from(table) {
    const filters = [];
    let update = null;
    const run = () => {
      const rows = (tables[table] || []).filter((row) => filters.every((f) => f(row)));
      if (update) rows.forEach((row) => Object.assign(row, update));
      return { data: rows, error: null };
    };
    const q = {
      select: () => q, order: () => q, insert: async () => ({ error: null }),
      update: (values) => { update = values; return q; },
      eq: (k, v) => { filters.push((row) => row[k] === v); return q; },
      in: (k, v) => { filters.push((row) => v.includes(row[k])); return q; },
      single: async () => { const [row] = run().data; return { data: row || null, error: row ? null : { code: 'PGRST116' } }; },
      then: (resolve, reject) => Promise.resolve(run()).then(resolve, reject),
    };
    return q;
  },
};

mock.module('./database.js', { namedExports: { supabase: database } });
mock.module('./session.js', { namedExports: { createSession: async (res, data) => { sessions.push(data); return {}; } } });
mock.module('./tenantResolver.js', { namedExports: { resolveTenantFromRequest: async () => null } });
const { default: handler } = await import('../_routes/auth/tenant-identity-login.js');

const reset = (sharedPassword, organisationPasswords) => {
  sessions = [];
  tables = {
    tenant_identity: [{ id: 'i', email: 'owner@example.test', password_hash: sharedPassword ? hash(sharedPassword) : null }],
    tenant_membership_credentials: Object.entries(organisationPasswords).map(([tenant_id, value]) => ({ identity_id: 'i', tenant_id, password_hash: hash(value) })),
    tenant_membership: ['a', 'b'].map((id) => ({ id: `m-${id}`, identity_id: 'i', tenant_id: id, role: 'owner', status: 'active' })),
    tenant_user: [],
  };
};
const login = async (password) => {
  const res = { setHeader() {}, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
  await handler({ method: 'POST', headers: {}, body: { email: 'owner@example.test', password } }, res);
  return res;
};

test('the password chosen at signup works at the shared admin address', async () => {
  reset(null, { a: 'signup-password' });
  const res = await login('signup-password');
  assert.equal(res.body.success, true);
  assert.deepEqual(sessions.map((s) => s.tenantId), ['a']);
});

test('one organisation’s password never signs in to another', async () => {
  reset(null, { a: 'password-a', b: 'password-b' });
  await login('password-b');
  assert.deepEqual(sessions.map((s) => s.tenantId), ['b']);
});

test('a wrong password is refused and counted; no password at all is reported', async () => {
  reset(null, { a: 'password-a' });
  const wrong = await login('nope');
  assert.equal(wrong.code, 401);
  assert.equal(wrong.body.error, 'Invalid email or password');
  assert.equal(tables.tenant_identity[0].failed_attempts, 1);
  assert.equal(sessions.length, 0);
  reset(null, {});
  assert.equal((await login('anything')).body.error, 'Password not set');
});

test('a shared password still offers every organisation', async () => {
  reset('shared-password', {});
  assert.equal((await login('shared-password')).body.tenants.length, 2);
});

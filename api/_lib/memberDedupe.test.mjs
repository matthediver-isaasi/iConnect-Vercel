import test from 'node:test';
import assert from 'node:assert/strict';
import { createDedupeHandler } from '../_routes/admin/members/dedupe.js';

async function run({ context = { tenantId: 't1', isAuthenticated: true }, admin = true, body = {} } = {}) {
  const scopes = [];
  const query = {
    select: () => query, order: () => query,
    eq: (column, value) => { scopes.push([column, value]); return query; },
    range: async () => ({ data: [{ id: 'a', email: 'X@example.invalid ' }, { id: 'b', email: 'x@example.invalid' }, { id: 'c', email: 'y@example.invalid' }] }),
  };
  const handler = createDedupeHandler({ db: { from: () => query }, getContext: async () => context, isAdmin: async () => admin });
  const res = { status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
  await handler({ method: 'POST', body }, res);
  return { res, scopes };
}

test('only an administrator, and only their own organisation', async () => {
  assert.equal((await run({ context: null })).res.code, 401);
  assert.equal((await run({ context: { tenantId: 't1', isAuthenticated: true, tenantMismatch: true } })).res.code, 401);
  const member = await run({ admin: false });
  assert.equal(member.res.code, 403);
  assert.deepEqual(member.scopes, []);
  const { res, scopes } = await run();
  assert.deepEqual(scopes, [['tenant_id', 't1']]);
  assert.equal(res.body.summary.totalToDelete, 1);
});

test('nothing can be removed', async () => {
  const { res, scopes } = await run({ body: { mode: 'execute' } });
  assert.equal(res.code, 410);
  assert.deepEqual(scopes, []);
});

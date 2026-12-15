import test from 'node:test';
import assert from 'node:assert/strict';
import { operationalMemberQuery, lifecycleVisibilityInstalled, isOperationalLifecycleMember, NOT_INSTALLED_TTL_MS } from './memberLifecycleVisibility.js';

test('operational scoping happens before execution and never awaits a query builder prematurely', async () => {
  let executed = 0; const filters = [];
  const query = { not(...args) { filters.push(args); return this; }, then(resolve) { executed++; resolve({ data: [] }); } };
  const db = { rpc: async () => ({ data: true }) };
  const result = await operationalMemberQuery(db, query);
  assert.equal(executed, 0); assert.equal(result.query, query);
  assert.deepEqual(filters, [['lifecycle_state', 'in', '(archived,minimised,deleted)']]);
  await result.query; assert.equal(executed, 1);
});

test('only explicit absent migration permits legacy behavior; source failures are not empty lists', async () => {
  assert.equal(await lifecycleVisibilityInstalled({ rpc: async () => ({ error: { code: 'PGRST202' } }) }), false);
  assert.equal(await lifecycleVisibilityInstalled({ rpc: async () => ({ error: { code: '42883' } }) }), false);
  assert.equal(await lifecycleVisibilityInstalled({ rpc: async () => { throw Object.assign(new Error('missing'), { code: 'PGRST202' }); } }), false);
  await assert.rejects(lifecycleVisibilityInstalled({ rpc: async () => ({ error: { code: '42501' } }) }));
  for (const lifecycle_state of ['archived', 'minimised', 'deleted']) assert.equal(isOperationalLifecycleMember({ lifecycle_state }), false);
  assert.equal(isOperationalLifecycleMember({ lifecycle_state: 'former' }), true);
});

test('missing-RPC responses are negatively cached briefly and re-probed after TTL expiry without restart', async () => {
  let clock = 10_000;
  let probes = 0;
  let installed = false;
  const db = {
    async rpc(name) {
      assert.equal(name, 'member_lifecycle_operational_ready');
      probes++;
      return installed ? { data: true, error: null } : { data: null, error: { code: 'PGRST202' } };
    },
  };
  const now = () => clock;

  assert.equal(await lifecycleVisibilityInstalled(db, { now }), false);
  assert.equal(probes, 1);

  clock += NOT_INSTALLED_TTL_MS - 1;
  assert.equal(await lifecycleVisibilityInstalled(db, { now }), false);
  assert.equal(probes, 1, 'cached negative result avoids re-probing within TTL');

  clock += 1;
  installed = true;
  assert.equal(await lifecycleVisibilityInstalled(db, { now }), true);
  assert.equal(probes, 2, 're-probes after TTL expires and detects installed migration');

  clock += NOT_INSTALLED_TTL_MS * 10;
  assert.equal(await lifecycleVisibilityInstalled(db, { now }), true);
  assert.equal(probes, 2, 'positive installed state stays cached');
});

test('permission and transport errors are never negatively cached and remain fail-closed', async () => {
  let clock = 10_000;
  let probes = 0;
  const db = {
    async rpc() {
      probes++;
      if (probes === 1) return { data: null, error: { code: '42501', message: 'permission denied' } };
      if (probes === 2) throw new Error('fetch failed');
      return { data: false, error: null };
    },
  };
  const now = () => clock;

  await assert.rejects(lifecycleVisibilityInstalled(db, { now }));
  await assert.rejects(lifecycleVisibilityInstalled(db, { now }));
  await assert.rejects(lifecycleVisibilityInstalled(db, { now }), /contract unavailable/);
  assert.equal(probes, 3, 'unexpected errors are never cached');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { campaignAddressConsent, campaignLifecycleSuppressedAddresses } from './campaignAddressConsent.js';
import { PreparationYield, isRetryablePreparationError } from './campaignPreparation.js';

function fakeDb(rows, { error = null, lifecycleInstalled = true, rpcError = null, preferences = [] } = {}) {
  const calls = [];
  const rpcs = [];
  return {
    calls,
    rpcs,
    async rpc(name) {
      rpcs.push(name);
      assert.equal(name, 'member_lifecycle_operational_ready');
      if (rpcError) return { data: null, error: rpcError };
      if (!lifecycleInstalled) return { data: null, error: { code: 'PGRST202', message: 'not found' } };
      return { data: true, error: null };
    },
    from(table) {
      const filters = [];
      let start = 0, end = Infinity, columns = '', max = Infinity;
      const query = {
        select(fields) { columns = fields; return query; },
        eq(k, v) { filters.push(r => r[k] === v); return query; },
        in(k, v) { filters.push(r => v.includes(r[k])); return query; },
        filter(k, op, pattern) {
          assert.equal(op, 'imatch');
          const regex = new RegExp(pattern, 'i');
          filters.push(r => regex.test(r[k] || ''));
          return query;
        },
        order() { return query; },
        range(a, b) { start = a; end = b; return query; },
        limit(cap) { max = cap; return query; },
        then(resolve) {
          calls.push({ table, columns, start, end });
          if (error) return resolve({ data: null, error });
          const source = table === 'member_communication_preference' ? preferences : rows;
          return resolve({ data: source.filter(r => filters.every(f => f(r))).slice(start, end + 1).slice(0, max), error: null });
        },
      };
      return query;
    },
  };
}

test('lifecycle suppression reads suppressed members once and matches normalized addresses', async () => {
  const rows = [
    { id: 'a', tenant_id: 't', email: ' Archived@Example.com ', lifecycle_state: 'archived' },
    { id: 'b', tenant_id: 't', email: 'active@example.com', lifecycle_state: 'active' },
    { id: 'c', tenant_id: 't', email: 'deleted@example.com', lifecycle_state: 'deleted' },
    { id: 'd', tenant_id: 'other', email: 'other@example.com', lifecycle_state: 'archived' },
  ];
  const db = fakeDb(rows);
  const result = await campaignLifecycleSuppressedAddresses(db, 't',
    ['archived@example.com', 'ACTIVE@example.com', 'other@example.com', 'unrelated@example.com']);
  assert.deepEqual([...result], ['archived@example.com']);
  assert.equal(db.calls.length, 1, 'one request regardless of audience size');
});

test('lifecycle suppression pages through more than one page of suppressed members', async () => {
  const rows = Array.from({ length: 1500 }, (_, i) => ({
    id: String(i).padStart(5, '0'), tenant_id: 't', email: `m${i}@example.com`, lifecycle_state: 'minimised',
  }));
  const db = fakeDb(rows);
  const result = await campaignLifecycleSuppressedAddresses(db, 't', ['m1499@example.com', 'm3@example.com']);
  assert.deepEqual([...result].sort(), ['m1499@example.com', 'm3@example.com']);
  assert.equal(db.calls.length, 2);
});

test('lifecycle suppression skips querying member.lifecycle_state when the migration is not installed', async () => {
  const db = fakeDb([], { lifecycleInstalled: false });
  assert.equal((await campaignLifecycleSuppressedAddresses(db, 't', ['a@example.com'])).size, 0);
  assert.equal(db.calls.length, 0, 'no member query issued when lifecycle visibility is absent');
  assert.equal(db.rpcs.length, 1);
  // Second call uses the negative cache and does not re-probe the missing RPC.
  assert.equal((await campaignLifecycleSuppressedAddresses(db, 't', ['a@example.com'])).size, 0);
  assert.equal(db.calls.length, 0);
  assert.equal(db.rpcs.length, 1);
});

test('lifecycle suppression fails closed on readiness and query errors', async () => {
  const queryErrDb = fakeDb([], { error: { code: '42501', message: 'permission denied' } });
  await assert.rejects(campaignLifecycleSuppressedAddresses(queryErrDb, 't', ['a@example.com']), /could not be verified/);

  const rpcErrDb = fakeDb([], { rpcError: { code: '42501', message: 'permission denied' } });
  await assert.rejects(campaignLifecycleSuppressedAddresses(rpcErrDb, 't', ['a@example.com']), /could not be verified/);
});

test('campaignAddressConsent omits lifecycle_state when migration is absent and still enforces opt-outs', async () => {
  const rows = [
    { id: 'm1', tenant_id: 't', email: 'opted@example.com', login_enabled: true, communications_opted_out_all: true },
    { id: 'm2', tenant_id: 't', email: 'unsub@example.com', login_enabled: true, communications_opted_out_all: false },
    { id: 'm3', tenant_id: 't', email: 'ok@example.com', login_enabled: true, communications_opted_out_all: false },
  ];
  const db = fakeDb(rows, {
    lifecycleInstalled: false,
    preferences: [{ tenant_id: 't', member_id: 'm3', category_id: 'cat', is_subscribed: true }],
  });
  const consent = await campaignAddressConsent(db, 't', ['opted@example.com', 'unsub@example.com', 'ok@example.com'], 'cat');
  assert.deepEqual([...consent.global], ['opted@example.com']);
  assert.deepEqual([...consent.category].sort(), ['opted@example.com', 'unsub@example.com']);
  assert.equal(consent.lifecycle.size, 0);
  const memberSelect = db.calls.find(c => c.table === 'member').columns;
  assert.ok(!memberSelect.includes('lifecycle_state'), `must not select lifecycle_state pre-migration, got: ${memberSelect}`);
});

test('campaignAddressConsent enforces lifecycle suppression when migration is installed and fails closed on readiness errors', async () => {
  const rows = [
    { id: 'm1', tenant_id: 't', email: 'archived@example.com', login_enabled: true, communications_opted_out_all: false, lifecycle_state: 'archived' },
    { id: 'm2', tenant_id: 't', email: 'active@example.com', login_enabled: true, communications_opted_out_all: false, lifecycle_state: 'active' },
  ];
  const db = fakeDb(rows, { lifecycleInstalled: true });
  const consent = await campaignAddressConsent(db, 't', ['archived@example.com', 'active@example.com'], null);
  assert.deepEqual([...consent.lifecycle], ['archived@example.com']);
  assert.ok(db.calls.find(c => c.table === 'member').columns.includes('lifecycle_state'));

  const brokenDb = fakeDb(rows, { rpcError: { code: '42501', message: 'permission denied' } });
  await assert.rejects(campaignAddressConsent(brokenDb, 't', ['archived@example.com'], null), /could not be verified/);
});

test('PreparationYield and retryable readiness errors propagate cleanly from campaign lifecycle helpers', async () => {
  const yieldingDb = {
    async rpc(name) {
      assert.equal(name, 'member_lifecycle_operational_ready');
      throw new PreparationYield();
    },
  };
  await assert.rejects(
    campaignAddressConsent(yieldingDb, 't', ['a@example.com'], null),
    err => err instanceof PreparationYield && err.code === 'PREPARATION_YIELD',
  );
  await assert.rejects(
    campaignLifecycleSuppressedAddresses(yieldingDb, 't', ['a@example.com']),
    err => err instanceof PreparationYield && err.code === 'PREPARATION_YIELD',
  );

  const transientDb = {
    async rpc() {
      throw new Error('fetch failed');
    },
  };
  await assert.rejects(
    campaignAddressConsent(transientDb, 't', ['a@example.com'], null),
    err => /could not be verified/.test(err.message) && isRetryablePreparationError(err) === true,
  );
  await assert.rejects(
    campaignLifecycleSuppressedAddresses(transientDb, 't', ['a@example.com']),
    err => /could not be verified/.test(err.message) && isRetryablePreparationError(err) === true,
  );
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { campaignLifecycleSuppressedAddresses } from './campaignAddressConsent.js';

function fakeDb(rows, { error = null } = {}) {
  const calls = [];
  return {
    calls,
    from(table) {
      const filters = [];
      let start = 0, end = Infinity;
      const query = {
        select() { return query; },
        eq(k, v) { filters.push(r => r[k] === v); return query; },
        in(k, v) { filters.push(r => v.includes(r[k])); return query; },
        order() { return query; },
        range(a, b) { start = a; end = b; return query; },
        then(resolve) {
          calls.push({ table, start, end });
          if (error) return resolve({ data: null, error });
          return resolve({ data: rows.filter(r => filters.every(f => f(r))).slice(start, end + 1), error: null });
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

test('lifecycle suppression treats a missing lifecycle column as nothing suppressed', async () => {
  const db = fakeDb([], { error: { code: '42703', message: 'column member.lifecycle_state does not exist' } });
  assert.equal((await campaignLifecycleSuppressedAddresses(db, 't', ['a@example.com'])).size, 0);
});

test('lifecycle suppression fails closed on other errors', async () => {
  const db = fakeDb([], { error: { code: '42501', message: 'permission denied' } });
  await assert.rejects(campaignLifecycleSuppressedAddresses(db, 't', ['a@example.com']), /could not be verified/);
});

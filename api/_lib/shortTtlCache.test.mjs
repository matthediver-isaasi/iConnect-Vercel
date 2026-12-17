import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cachedRead,
  invalidateShortTtlCache,
  invalidateShortTtlCachePrefix,
  clearShortTtlCache,
  isShortTtlCacheDisabled,
} from './shortTtlCache.js';

test('shortTtlCache caches hits within TTL and invalidates cleanly', async () => {
  delete process.env.DISABLE_SHORT_TTL_CACHE;
  clearShortTtlCache();
  let calls = 0;

  const first = await cachedRead('platform_preferences:test_key', async () => {
    calls += 1;
    return { v: calls };
  }, { ttlMs: 30_000 });

  const second = await cachedRead('platform_preferences:test_key', async () => {
    calls += 1;
    return { v: calls };
  }, { ttlMs: 30_000 });

  assert.equal(calls, 1);
  assert.deepEqual(first, { v: 1 });
  assert.deepEqual(second, { v: 1 });

  invalidateShortTtlCache('platform_preferences:test_key');
  const third = await cachedRead('platform_preferences:test_key', async () => {
    calls += 1;
    return { v: calls };
  }, { ttlMs: 30_000 });

  assert.equal(calls, 2);
  assert.deepEqual(third, { v: 2 });

  invalidateShortTtlCachePrefix('platform_preferences:');
  const fourth = await cachedRead('platform_preferences:test_key', async () => {
    calls += 1;
    return { v: calls };
  }, { ttlMs: 30_000 });

  assert.equal(calls, 3);
  assert.deepEqual(fourth, { v: 3 });
});

test('shortTtlCache deduplicates concurrent cold misses', async () => {
  delete process.env.DISABLE_SHORT_TTL_CACHE;
  clearShortTtlCache();
  let calls = 0;

  const loader = async () => {
    calls += 1;
    await new Promise((r) => setTimeout(r, 25));
    return { ok: true, calls };
  };

  const results = await Promise.all(
    Array.from({ length: 10 }, () => cachedRead('dedupe:key', loader, { ttlMs: 30_000 })),
  );

  assert.equal(calls, 1);
  for (const r of results) assert.deepEqual(r, { ok: true, calls: 1 });
});

test('shortTtlCache never caches rejected promises', async () => {
  delete process.env.DISABLE_SHORT_TTL_CACHE;
  clearShortTtlCache();
  let calls = 0;

  await assert.rejects(
    cachedRead('error:key', async () => {
      calls += 1;
      throw new Error('transient db error');
    }, { ttlMs: 30_000 }),
    /transient db error/,
  );

  const recovered = await cachedRead('error:key', async () => {
    calls += 1;
    return { recovered: true };
  }, { ttlMs: 30_000 });

  assert.equal(calls, 2);
  assert.deepEqual(recovered, { recovered: true });
});

test('DISABLE_SHORT_TTL_CACHE kill switch bypasses cache immediately', async () => {
  clearShortTtlCache();
  let calls = 0;

  try {
    delete process.env.DISABLE_SHORT_TTL_CACHE;
    assert.equal(isShortTtlCacheDisabled(), false);
    await cachedRead('kill:key', async () => ({ n: ++calls }), { ttlMs: 60_000 });
    await cachedRead('kill:key', async () => ({ n: ++calls }), { ttlMs: 60_000 });
    assert.equal(calls, 1);

    process.env.DISABLE_SHORT_TTL_CACHE = '1';
    assert.equal(isShortTtlCacheDisabled(), true);
    const liveA = await cachedRead('kill:key', async () => ({ n: ++calls }), { ttlMs: 60_000 });
    const liveB = await cachedRead('kill:key', async () => ({ n: ++calls }), { ttlMs: 60_000 });
    assert.equal(calls, 3);
    assert.deepEqual(liveA, { n: 2 });
    assert.deepEqual(liveB, { n: 3 });

    process.env.DISABLE_SHORT_TTL_CACHE = 'true';
    assert.equal(isShortTtlCacheDisabled(), true);
  } finally {
    delete process.env.DISABLE_SHORT_TTL_CACHE;
    clearShortTtlCache();
  }
});

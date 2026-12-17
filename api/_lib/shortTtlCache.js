// Short-TTL in-memory cache for high-frequency, low-churn read-only lookups
// (platform_preferences, public system_settings, etc.) inside warm serverless
// instances. Never use for auth/session checks, revocations, payments, stock,
// or public branding authority.
//
// Instant kill switch (no code revert needed):
//   DISABLE_SHORT_TTL_CACHE=1   (also accepts 'true', 'yes', 'on')
// Optional TTL override:
//   SHORT_TTL_CACHE_MS=60000    (clamped to 1,000..300,000 ms)

const MAX_ENTRIES = 500;
const DEFAULT_TTL_MS = 60_000;

const store = new Map();
const inflight = new Map();

export function isShortTtlCacheDisabled() {
  const raw = String(process.env.DISABLE_SHORT_TTL_CACHE || '').trim().toLowerCase();
  return raw === '1' || raw === 'true' || raw === 'yes' || raw === 'on';
}

function resolveTtlMs(ttlMs) {
  const envRaw = Number(process.env.SHORT_TTL_CACHE_MS);
  const base = Number.isFinite(envRaw) && envRaw > 0
    ? envRaw
    : (Number.isFinite(ttlMs) && ttlMs > 0 ? ttlMs : DEFAULT_TTL_MS);
  return Math.min(300_000, Math.max(1_000, Math.floor(base)));
}

function setBounded(key, entry) {
  if (store.has(key)) store.delete(key);
  store.set(key, entry);
  while (store.size > MAX_ENTRIES) {
    const oldestKey = store.keys().next().value;
    if (oldestKey === undefined) break;
    store.delete(oldestKey);
  }
}

export async function cachedRead(key, loader, { ttlMs = DEFAULT_TTL_MS } = {}) {
  if (isShortTtlCacheDisabled() || !key) {
    return loader();
  }

  const now = Date.now();
  const hit = store.get(key);
  if (hit && hit.expiresAt > now) {
    return hit.value;
  }

  const pending = inflight.get(key);
  if (pending) {
    return pending;
  }

  const effectiveTtl = resolveTtlMs(ttlMs);
  const promise = Promise.resolve()
    .then(() => loader())
    .then((value) => {
      if (!isShortTtlCacheDisabled()) {
        setBounded(key, { value, expiresAt: Date.now() + effectiveTtl });
      }
      return value;
    })
    .finally(() => {
      inflight.delete(key);
    });

  inflight.set(key, promise);
  return promise;
}

export function invalidateShortTtlCache(key) {
  store.delete(key);
}

export function invalidateShortTtlCachePrefix(prefix) {
  for (const key of store.keys()) {
    if (key.startsWith(prefix)) store.delete(key);
  }
}

export function clearShortTtlCache() {
  store.clear();
  inflight.clear();
}

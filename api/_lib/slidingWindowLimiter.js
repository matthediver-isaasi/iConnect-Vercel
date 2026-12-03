// Best-effort in-memory sliding-window throttle for public endpoints. Warm
// serverless instances do not share buckets, so this deters casual abuse; it
// is not a hard global limit.
export function createSlidingWindowLimiter({ limits, disabledEnv, now = () => Date.now() }) {
  const buckets = new Map(Object.keys(limits).map(name => [name, new Map()]));
  return {
    check(keys) {
      if (disabledEnv && process.env[disabledEnv] === '1') return { ok: true, bypassed: true };
      const time = now();
      const hits = [];
      for (const [name, value] of Object.entries(keys)) {
        const limit = limits[name];
        if (!limit || !value) continue;
        const bucket = buckets.get(name);
        const key = String(value).toLowerCase();
        const recent = (bucket.get(key) || []).filter(at => at > time - limit.windowMs);
        bucket.set(key, recent);
        if (recent.length >= limit.max) return { ok: false, error: limit.message };
        hits.push(recent);
      }
      for (const recent of hits) recent.push(time);
      return { ok: true };
    },
    reset() { for (const bucket of buckets.values()) bucket.clear(); },
  };
}

const ACTIVE_DB_CLIENT = Symbol.for('replit.activeDbClient');
const installed = new WeakSet();
const notInstalledUntil = new WeakMap();
export const NOT_INSTALLED_TTL_MS = 60_000;
export const isOperationalLifecycleMember = member => !['archived', 'minimised', 'deleted'].includes(member?.lifecycle_state);

const cacheKeyFor = db => db?.[ACTIVE_DB_CLIENT] || db;

export async function lifecycleVisibilityInstalled(db, { now = Date.now, negativeTtlMs = NOT_INSTALLED_TTL_MS } = {}) {
  const key = cacheKeyFor(db);
  if (installed.has(key)) return true;
  const cachedUntil = notInstalledUntil.get(key);
  if (cachedUntil !== undefined && now() < cachedUntil) return false;
  let data, error;
  try {
    ({ data, error } = await db.rpc('member_lifecycle_operational_ready'));
  } catch (thrown) {
    if (['PGRST202', '42883'].includes(thrown?.code)) {
      notInstalledUntil.set(key, now() + negativeTtlMs);
      return false;
    }
    throw thrown;
  }
  if (error) {
    if (['PGRST202', '42883'].includes(error.code)) {
      notInstalledUntil.set(key, now() + negativeTtlMs);
      return false;
    }
    throw error;
  }
  if (data !== true) throw new Error('Lifecycle visibility contract unavailable');
  notInstalledUntil.delete(key);
  installed.add(key);
  return true;
}

// Wrap the builder: returning it directly from an async helper would execute it
// before callers finish tenant scoping, filtering, sorting and pagination.
export async function operationalMemberQuery(db, query) {
  return { query: await lifecycleVisibilityInstalled(db)
    ? query.not('lifecycle_state', 'in', '(archived,minimised,deleted)') : query };
}

/**
 * What a tenant's package includes (Stage 2). Pure; used by the server and by
 * the platform admin screen so a preview and the real answer cannot differ.
 *
 * Nothing restricts features from this yet (Stage 3). Usage limits are already
 * enforced by api/_lib/planQuota.js, which reads the effective limits.
 */
import { FEATURES } from './featureCatalogue.js';

export const LIMIT_KEYS = [
  { key: 'members', label: 'Members', enforced: true },
  { key: 'events_per_month', label: 'Events per month', enforced: false },
  { key: 'storage_mb', label: 'Storage (MB)', enforced: true },
  { key: 'emails_per_month', label: 'Emails per month', enforced: true },
  { key: 'ai_per_month', label: 'AI uses per month', enforced: false },
];

export const SELECTABLE_FEATURES = FEATURES.filter((f) => !f.alwaysIncluded);
const byKey = new Map(SELECTABLE_FEATURES.map((f) => [f.key, f]));

export const featureName = (key) => FEATURES.find((f) => f.key === key)?.name || key;

export const isKnownFeature = (key) => byKey.has(key);

/** `[{ key, missing: [keys] }]` for features whose requirements are absent. */
export function unmetDependencies(keys) {
  const set = new Set(keys);
  return [...set].flatMap((key) => {
    const missing = (byKey.get(key)?.requires || []).filter((needed) => !set.has(needed));
    return missing.length ? [{ key, missing }] : [];
  });
}

/** The keys plus everything they require. */
export function withDependencies(keys) {
  const set = new Set(keys);
  const queue = [...set];
  while (queue.length) {
    for (const needed of byKey.get(queue.pop())?.requires || []) {
      if (!set.has(needed)) { set.add(needed); queue.push(needed); }
    }
  }
  return [...set];
}

export function describeDependencyProblem(problems) {
  return problems
    .map(({ key, missing }) => `${featureName(key)} needs ${missing.map(featureName).join(' and ')}`)
    .join('; ');
}

/**
 * @param plan     `plan` row ({ code, name, features, quotas, is_full_access })
 * @param override `tenant_package_override` row, or null
 */
export function computeEffectiveAccess(plan, override = null) {
  const fullAccess = plan?.is_full_access === true;
  const included = new Set(fullAccess ? byKey.keys() : (plan?.features || []));
  for (const key of override?.added_features || []) included.add(key);
  for (const key of override?.removed_features || []) included.delete(key);
  for (const key of [...included]) if (!byKey.has(key)) included.delete(key);

  // A feature whose requirement has gone is inactive until it comes back.
  const inactive = [];
  let problems = unmetDependencies(included);
  while (problems.length) {
    for (const problem of problems) { included.delete(problem.key); inactive.push(problem); }
    problems = unmetDependencies(included);
  }

  const limits = {};
  for (const { key } of LIMIT_KEYS) limits[key] = fullAccess ? null : (plan?.quotas?.[key] ?? null);
  for (const [key, value] of Object.entries(override?.quota_overrides || {})) limits[key] = value;

  return {
    planCode: plan?.code || null,
    planName: plan?.name || null,
    fullAccess,
    features: ['foundation', ...SELECTABLE_FEATURES.map((f) => f.key).filter((key) => included.has(key))],
    inactive,
    limits,
  };
}

/** Non-negative whole numbers, or null for unlimited. Returns an error string. */
export function validateLimits(limits) {
  if (!limits || typeof limits !== 'object' || Array.isArray(limits)) return 'Limits must be an object';
  for (const [key, value] of Object.entries(limits)) {
    const known = LIMIT_KEYS.find((item) => item.key === key);
    if (!known) return `Unknown limit "${key}"`;
    if (value !== null && !(Number.isSafeInteger(value) && value >= 0)) {
      return `${known.label} must be a whole number of 0 or more, or unlimited`;
    }
  }
  return null;
}

export function validateFeatureList(keys) {
  if (!Array.isArray(keys)) return 'Features must be a list';
  const unknown = keys.filter((key) => !byKey.has(key));
  return unknown.length ? `Unknown feature(s): ${unknown.join(', ')}` : null;
}

/**
 * Report only: what a tenant would be without under `plan`, with their own
 * tenant changes kept. Nothing is blocked from this.
 */
export function assessLoss(plan, override, { signals, usage }) {
  const access = computeEffectiveAccess(plan, override);
  const lost = SELECTABLE_FEATURES.filter((f) => !access.features.includes(f.key)).map((f) => {
    const own = signals.filter((s) => s.feature === f.key);
    return {
      key: f.key,
      name: f.name,
      live: own.filter((s) => s.count > 0),
      unchecked: own.length === 0 || own.some((s) => s.count === null),
    };
  });
  const limits = LIMIT_KEYS.flatMap(({ key, label }) => {
    const limit = access.limits[key];
    if (limit === null || !(key in usage)) return [];
    if (usage[key] === null) return [{ key, label, limit, used: null }];
    return usage[key] > limit ? [{ key, label, limit, used: usage[key] }] : [];
  });
  return { lost, limits };
}

/** What one tenant gains and loses between two effective-access results. */
export function diffAccess(before, after) {
  const limitChanges = LIMIT_KEYS
    .filter(({ key }) => (before.limits[key] ?? null) !== (after.limits[key] ?? null))
    .map(({ key, label }) => ({ key, label, from: before.limits[key] ?? null, to: after.limits[key] ?? null }));
  return {
    gained: after.features.filter((key) => !before.features.includes(key)),
    lost: before.features.filter((key) => !after.features.includes(key)),
    limitChanges,
  };
}

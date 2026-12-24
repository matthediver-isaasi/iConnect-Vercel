/**
 * The one server-side package check (Stage 3). It runs in front of role
 * permissions, so it also limits administrators who bypass role checks.
 *
 * A platform-wide master switch starts OFF. Anything that cannot be read
 * (switch, tenant or package) lets the request through: packages are a
 * commercial limit, and a lookup failure must not take tenants offline.
 */
import { supabase } from './database.js';
import { getTenantAccess } from './packageAccess.js';
import { apiRequirement, bodyRequirements, isSatisfied, ALWAYS } from '../../shared/packageApiRules.js';
import { findPackageRecord } from './packageRecords.js';

const TTL_MS = 30 * 1000;
const NOT_INSTALLED = new Set(['42P01', 'PGRST205']);

async function resolveTenantId(req) {
  const { getTenantContext } = await import('./tenantContext.js');
  const context = await getTenantContext(req);
  return context?.tenantMismatch ? null : context?.tenantId || null;
}

export function createPackageGate({
  db, resolveTenant = resolveTenantId, getAccess = getTenantAccess, findRecord = findPackageRecord, now = Date.now,
}) {
  let master = { value: false, until: 0 };
  const access = new Map();

  async function isEnforced(source = db) {
    if (!source) return false;
    if (now() < master.until) return master.value;
    let value = false;
    try {
      const { data, error } = await source.from('package_enforcement').select('enabled').eq('id', true).maybeSingle();
      if (error && !NOT_INSTALLED.has(error.code)) console.warn('[packageGate] switch read failed:', error.message);
      value = !error && data?.enabled === true;
    } catch (error) {
      console.warn('[packageGate] switch read failed:', error.message);
    }
    master = { value, until: now() + TTL_MS };
    return value;
  }

  async function tenantFeatures(tenantId, source = db) {
    const cached = access.get(tenantId);
    if (cached && now() < cached.until) return cached.features;
    const result = await getAccess(source, tenantId);
    // No plan row read means "unknown", not "has nothing".
    if (!result || (!result.fullAccess && !result.planName)) return null;
    access.set(tenantId, { features: result.features, until: now() + TTL_MS });
    return result.features;
  }

  /** The blocked response for this request, or null to carry on. */
  async function check(req, path) {
    if (req?.method === 'OPTIONS') return null;
    const needs = apiRequirement(path);
    const required = [needs === ALWAYS ? null : needs, ...bodyRequirements(path, req)].filter(Boolean);
    const clean = String(path || '').replace(/^\/+|\/+$/g, '');
    if (!required.length && !/^events\/[^/]+\/duplicate$/.test(clean)) return null;
    if (!(await isEnforced())) return null;
    try {
      const record = await findRecord(db, clean, req);
      // The linked record names the organisation even on a shared address.
      const tenantId = record?.tenantId || await resolveTenant(req);
      if (!tenantId) return null;
      if (record?.needs) required.push(record.needs);
      const features = await tenantFeatures(tenantId);
      if (!features || required.every((item) => isSatisfied(item, features))) return null;
    } catch (error) {
      console.warn('[packageGate] check failed, allowing request:', error.message);
      return null;
    }
    return {
      status: 403,
      body: {
        error: 'This feature is not included in your organisation\u2019s package.',
        code: 'PACKAGE_FEATURE_UNAVAILABLE',
      },
    };
  }

  /**
   * For scheduled work and menus: false only when blocking is on and the
   * tenant's package is known not to satisfy `needs`.
   */
  async function allows(tenantId, needs, { db: source = db } = {}) {
    try {
      if (!tenantId || !(await isEnforced(source))) return true;
      const features = await tenantFeatures(tenantId, source);
      return !features || isSatisfied(needs, features);
    } catch (error) {
      console.warn('[packageGate] check failed, allowing:', error.message);
      return true;
    }
  }

  return { check, isEnforced, tenantFeatures, allows };
}

export const packageGate = createPackageGate({ db: supabase });

export function apiPathOf(req) {
  const url = req?.originalUrl || req?.url;
  if (typeof url !== 'string') return null;
  const path = url.split('?')[0];
  return path.startsWith('/api/') ? path.slice(5) : null;
}

/** Wraps a standalone API handler. Consolidated routers call the gate themselves. */
export function packageGated(handler, gate = packageGate) {
  return async function packageGatedHandler(req, res, ...rest) {
    const path = apiPathOf(req);
    const blocked = path === null ? null : await gate.check(req, path);
    if (blocked) return res.status(blocked.status).json(blocked.body);
    return handler(req, res, ...rest);
  };
}

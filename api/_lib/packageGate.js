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
import { loadBillingSummary } from './billing.js';
import { apiRequirement, allowedWhilePaused, bodyRequirements, isSatisfied, ALWAYS } from '../../shared/packageApiRules.js';
import { findPackageRecord } from './packageRecords.js';

const TTL_MS = 30 * 1000;
const NOT_INSTALLED = new Set(['42P01', 'PGRST205']);

async function resolveTenantId(req) {
  const { getTenantContext } = await import('./tenantContext.js');
  const context = await getTenantContext(req);
  return context?.tenantMismatch ? null : context?.tenantId || null;
}

export function createPackageGate({
  db, resolveTenant = resolveTenantId, getAccess = getTenantAccess, findRecord = findPackageRecord, loadBilling = loadBillingSummary,
  now = Date.now,
}) {
  let master = { value: false, until: 0 };
  const access = new Map();
  const NOBODY = { managed: new Set(), paused: new Set() };
  let billed = { value: NOBODY, until: 0 };

  // Billed organisations have their level enforced whatever the master switch
  // says, and are paused when nothing is paid. Unreadable means nobody.
  async function billing(source = db) {
    if (!source) return NOBODY;
    if (now() < billed.until) return billed.value;
    let value = NOBODY;
    try {
      value = await loadBilling(source, now());
    } catch (error) {
      console.warn('[packageGate] billing read failed:', error.message);
    }
    billed = { value, until: now() + TTL_MS };
    return value;
  }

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
    // A paused organisation keeps only what cannot be taken away.
    if ((await billing(source)).paused.has(tenantId)) return ['foundation'];
    const cached = access.get(tenantId);
    if (cached && now() < cached.until) return cached.features;
    const result = await getAccess(source, tenantId);
    // No plan row read means "unknown", not "has nothing".
    if (!result || (!result.fullAccess && !result.planName)) return null;
    access.set(tenantId, { features: result.features, until: now() + TTL_MS });
    return result.features;
  }

  const refusal = (code, error) => ({ status: 403, body: { error, code } });

  /** The blocked response for this request, or null to carry on. */
  async function check(req, path) {
    if (req?.method === 'OPTIONS') return null;
    const needs = apiRequirement(path);
    const required = [needs === ALWAYS ? null : needs, ...bodyRequirements(path, req)].filter(Boolean);
    const clean = String(path || '').replace(/^\/+|\/+$/g, '');
    const gated = required.length > 0 || /^events\/[^/]+\/duplicate$/.test(clean);
    const isWrite = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req?.method);
    const { managed, paused } = gated || isWrite ? await billing() : NOBODY;
    // Nothing is looked up unless someone could actually be refused.
    const mayPause = isWrite && paused.size > 0 && !allowedWhilePaused(clean);
    const enforced = gated && await isEnforced();
    if (!mayPause && !enforced && !(gated && managed.size > 0)) return null;
    try {
      const record = await findRecord(db, clean, req);
      // The linked record names the organisation even on a shared address.
      const tenantId = record?.tenantId || await resolveTenant(req);
      if (!tenantId) return null;
      if (mayPause && paused.has(tenantId)) return refusal('BILLING_PAUSED', 'This organisation\u2019s subscription is not active.');
      if (!gated || (!enforced && !managed.has(tenantId))) return null;
      if (record?.needs) required.push(record.needs);
      const features = await tenantFeatures(tenantId);
      if (!features || required.every((item) => isSatisfied(item, features))) return null;
    } catch (error) {
      console.warn('[packageGate] check failed, allowing request:', error.message);
      return null;
    }
    return refusal('PACKAGE_FEATURE_UNAVAILABLE', 'This feature is not included in your organisation\u2019s package.');
  }

  /**
   * For scheduled work and menus: false only when blocking is on and the
   * tenant's package is known not to satisfy `needs`.
   */
  async function allows(tenantId, needs, { db: source = db } = {}) {
    try {
      if (!tenantId) return true;
      if (!(await billing(source)).managed.has(tenantId) && !(await isEnforced(source))) return true;
      const features = await tenantFeatures(tenantId, source);
      return !features || isSatisfied(needs, features);
    } catch (error) {
      console.warn('[packageGate] check failed, allowing:', error.message);
      return true;
    }
  }

  return { check, isEnforced, billing, tenantFeatures, allows };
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

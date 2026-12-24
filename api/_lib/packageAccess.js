/**
 * The one server-side answer to "which features and limits does this tenant
 * have?". Stage 3 enforces features; planQuota already enforces limits.
 *
 * Works before migration 202801160001 is installed: a missing override table
 * means "no tenant changes".
 */
import { computeEffectiveAccess } from '../../shared/packageAccess.js';

const MISSING_TABLE = new Set(['42P01', 'PGRST205']);

export async function loadTenantPackage(db, tenantId) {
  if (!db || !tenantId) return null;
  const { data: tenant, error: tenantError } = await db
    .from('tenant').select('plan_code').eq('id', tenantId).single();
  if (tenantError) console.warn('[packageAccess] tenant read failed:', tenantError.message);
  const planCode = tenant?.plan_code || 'free';

  // '*' so this keeps working before the package columns exist.
  const { data: plan, error: planError } = await db.from('plan').select('*').eq('code', planCode).single();
  if (planError) console.warn('[packageAccess] plan read failed:', planError.message);

  const { data: override, error: overrideError } = await db
    .from('tenant_package_override').select('*').eq('tenant_id', tenantId).maybeSingle();
  if (overrideError && !MISSING_TABLE.has(overrideError.code)) {
    console.warn('[packageAccess] override read failed:', overrideError.message);
  }

  return {
    plan: plan || { code: planCode, name: planCode, quotas: {} },
    override: override || null,
  };
}

/** `plan.quotas` with this tenant's limit changes applied. */
export function effectiveQuotas({ plan, override }) {
  return { ...(plan?.quotas || {}), ...(override?.quota_overrides || {}) };
}

export async function getTenantAccess(db, tenantId) {
  const loaded = await loadTenantPackage(db, tenantId);
  return loaded ? computeEffectiveAccess(loaded.plan, loaded.override) : null;
}

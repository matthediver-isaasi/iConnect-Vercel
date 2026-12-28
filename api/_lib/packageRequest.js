/**
 * The level an organisation has asked for, waiting for the platform owner to
 * approve it. Asking changes nothing about what they can use.
 * Kept in tenant.settings.package_request so it needs no database change.
 */
import { FEATURES } from '../../shared/featureCatalogue.js';
import { LIMIT_KEYS } from '../../shared/packageAccess.js';
import { priceFor } from './billing.js';

/** Lowest first. */
export const LEVEL_CODES = ['starter', 'growth', 'enterprise'];

export const featureList = (keys) => FEATURES
  .filter((f) => !f.alwaysIncluded && keys.includes(f.key))
  .map((f) => ({ key: f.key, name: f.name }));

/**
 * What each level on sale offers, without prices. `keep` is a level to include
 * even when withdrawn, for an organisation that is already on it.
 */
export async function loadLevels(db, { keep } = {}) {
  const { data, error } = await db.from('plan').select('*').in('code', LEVEL_CODES);
  if (error) throw error;
  return LEVEL_CODES.flatMap((code) => {
    const plan = data.find((item) => item.code === code);
    if (!plan || (plan.is_offered === false && code !== keep)) return [];
    return [{
      code,
      name: plan.name,
      features: featureList(plan.features || []),
      customDomain: plan.quotas?.custom_domain !== false,
      limits: LIMIT_KEYS.filter((item) => item.enforced)
        .map(({ key, label }) => ({ key, label, value: plan.quotas?.[key] ?? null })),
    }];
  });
}

/** The levels with their prices before tax, once billing is on. */
export async function withPrices(db, levels, settings) {
  const { data, error } = await db.from('plan').select('*').in('code', LEVEL_CODES);
  if (error) throw error;
  const plans = new Map(data.map((plan) => [plan.code, plan]));
  return {
    levels: levels.map((level) => ({
      ...level,
      prices: {
        month: priceFor(plans.get(level.code), 'month', settings),
        year: priceFor(plans.get(level.code), 'year', settings),
      },
    })),
    billing: {
      currency: settings.currency,
      annualDiscount: settings.annual_discount_percent,
      trialDays: settings.trial_days,
      trialEmailLimit: settings.trial_email_limit ?? null,
      trialStorageMb: settings.trial_storage_mb ?? null,
      trialPlanName: plans.get(settings.trial_plan_code)?.name || null,
    },
  };
}

/** `{ planCode, status: 'pending' | 'declined' }`, or null when nothing is outstanding. */
export function readRequest(tenant) {
  const request = tenant?.settings?.package_request;
  if (!request || !LEVEL_CODES.includes(request.plan_code) || request.plan_code === tenant.plan_code) return null;
  return { planCode: request.plan_code, status: request.status === 'declined' ? 'declined' : 'pending' };
}

/** `request` null removes it. Other settings are kept. */
export async function writeRequest(db, tenantId, request) {
  const { data, error } = await db.from('tenant').select('settings').eq('id', tenantId).single();
  if (error) throw error;
  const settings = { ...(data?.settings || {}) };
  if (request) settings.package_request = { ...request, updated_at: new Date().toISOString() };
  else delete settings.package_request;
  const { error: saveError } = await db.from('tenant').update({ settings }).eq('id', tenantId);
  if (saveError) throw saveError;
}

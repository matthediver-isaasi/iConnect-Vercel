/** What the platform owner can see and change about billing. */
import { LEVEL_CODES } from './packageRequest.js';
import {
  LIVE_STATUSES, billingState, loadBillingSettings, saveTenantBilling,
} from './billing.js';

const DAY = 24 * 60 * 60 * 1000;
const whole = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;

export class BillingInputError extends Error {}
const fail = (message) => { throw new BillingInputError(message); };

/** `installed: false` until the billing database update is in. */
export async function loadBillingOverview(db, stripeReady) {
  const settings = await loadBillingSettings(db);
  if (!settings) return { installed: false, stripeReady, settings: null, prices: {}, tenants: new Map() };
  const [plans, billing, subscriptions] = await Promise.all([
    db.from('plan').select('code, monthly_price_minor').in('code', LEVEL_CODES),
    db.from('tenant_billing').select('*'),
    db.from('tenant_subscription').select('*'),
  ]);
  const failed = [plans, billing, subscriptions].find((r) => r.error);
  if (failed) throw failed.error;
  const bySub = new Map(subscriptions.data.map((s) => [s.tenant_id, s]));
  return {
    installed: true,
    stripeReady,
    settings,
    prices: Object.fromEntries(plans.data.map((p) => [p.code, p.monthly_price_minor])),
    tenants: new Map(billing.data.map((row) => [row.tenant_id, {
      state: billingState({ billing: row, subscription: bySub.get(row.tenant_id), settings }),
      trialEndsAt: row.trial_ends_at,
      // Only an unpaid organisation is held to the trial limits.
      trialEmailsSent: row.paid_at === null ? row.trial_emails_sent : null,
    }])),
  };
}

export async function saveBillingSettings(db, body, { stripeReady, by }) {
  const current = await loadBillingSettings(db);
  if (!current) fail('The billing database update has not been installed yet.');
  const {
    enabled, currency, annualDiscount, trialDays, trialPlan, graceDays, automaticTax, prices,
    trialEmailLimit, trialStorageMb,
  } = body;
  const limitsInstalled = current.trial_email_limit !== undefined;
  if (typeof enabled !== 'boolean' || typeof automaticTax !== 'boolean') fail('Choose on or off');
  if (!['gbp', 'eur', 'usd'].includes(currency)) fail('Choose a currency');
  if (!whole(annualDiscount, 0, 90)) fail('Annual discount must be 0 to 90');
  if (!whole(trialDays, 1, 365)) fail('Trial length must be 1 to 365 days');
  if (!whole(graceDays, 0, 90)) fail('Grace period must be 0 to 90 days');
  if (!LEVEL_CODES.includes(trialPlan)) fail('Choose the trial level');
  if (!prices || !LEVEL_CODES.every((code) => whole(prices[code], 100, 100000000))) fail('Enter a monthly price for every level');
  if (enabled && !stripeReady) fail('Stripe keys are not set up, so billing cannot be turned on yet.');

  if (limitsInstalled) {
    if (!whole(trialEmailLimit, 0, 1000000)) fail('Trial emails must be 0 to 1,000,000');
    if (!whole(trialStorageMb, 0, 1000000)) fail('Trial storage must be 0 to 1,000,000 MB');
  } else if (enabled && !current.enabled) {
    fail('Install the trial limits database update before turning billing on.');
  }

  for (const code of LEVEL_CODES) {
    const { error } = await db.from('plan').update({ monthly_price_minor: prices[code] }).eq('code', code);
    if (error) throw error;
  }
  const { error } = await db.from('billing_settings').update({
    enabled,
    currency,
    annual_discount_percent: annualDiscount,
    trial_days: trialDays,
    trial_plan_code: trialPlan,
    grace_days: graceDays,
    automatic_tax: automaticTax,
    ...(limitsInstalled ? { trial_email_limit: trialEmailLimit, trial_storage_mb: trialStorageMb } : {}),
    updated_by_email: by,
    updated_at: new Date().toISOString(),
  }).eq('id', true);
  if (error) throw error;
}

/**
 * Adds days to a trial, from today if it has already ended. Also starts one for
 * an organisation that is not billed yet.
 */
export async function extendTrial(db, stripe, { tenantId, days }, { by, now = Date.now() }) {
  if (!whole(days, 1, 365)) fail('Add between 1 and 365 days');
  const settings = await loadBillingSettings(db);
  if (!settings?.enabled) fail('Turn billing on first.');
  const [tenant, billing, subscription] = await Promise.all([
    db.from('tenant').select('plan_code').eq('id', tenantId).maybeSingle(),
    db.from('tenant_billing').select('trial_ends_at').eq('tenant_id', tenantId).maybeSingle(),
    db.from('tenant_subscription').select('status, stripe_subscription_id').eq('tenant_id', tenantId).maybeSingle(),
  ]);
  const failed = [tenant, billing, subscription].find((r) => r.error);
  if (failed) throw failed.error;
  if (!tenant.data) fail('Organisation not found');
  if (tenant.data.plan_code === 'unlimited') fail('This organisation has full access and is not billed.');

  const sub = subscription.data?.stripe_subscription_id && LIVE_STATUSES.has(subscription.data.status)
    ? subscription.data : null;
  if (sub && sub.status !== 'trialing') fail('This organisation is already paying, so there is no trial to extend.');

  const from = Math.max(now, billing.data?.trial_ends_at ? Date.parse(billing.data.trial_ends_at) : 0);
  const trialEndsAt = new Date(from + days * DAY).toISOString();
  if (sub) {
    // Stripe holds the first charge date, so it moves with the trial.
    if (!stripe) fail('Stripe is not set up.');
    await stripe.subscriptions.update(sub.stripe_subscription_id, {
      trial_end: Math.floor((from + days * DAY) / 1000), proration_behavior: 'none',
    });
  }
  await saveTenantBilling(db, tenantId, { trial_ends_at: trialEndsAt, reminders_sent: [], updated_by_email: by });
  const { error } = await db.from('tenant').update({ plan_code: settings.trial_plan_code }).eq('id', tenantId);
  if (error) throw error;
  return trialEndsAt;
}

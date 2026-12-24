/**
 * Package billing rules (Stage 6).
 *
 * Only organisations with a tenant_billing row are billed, and only while the
 * billing switch is on. Everyone else is untouched.
 *
 *   trial   a trial is running
 *   active  a subscription is paid up (or will first charge after the trial)
 *   grace   a payment failed and there is still time to fix it
 *   paused  none of the above: data is kept, the organisation can subscribe
 */
const DAY = 24 * 60 * 60 * 1000;
const NOT_INSTALLED = new Set(['42P01', '42703', 'PGRST205', 'PGRST204']);
export const LIVE_STATUSES = new Set(['active', 'trialing', 'past_due']);
export const INTERVALS = ['month', 'year'];

export function billingState({ billing, subscription, settings, now = Date.now() }) {
  if (!billing) return null;
  const trialEnds = billing.trial_ends_at ? Date.parse(billing.trial_ends_at) : 0;
  const trialRunning = trialEnds > now;
  const status = subscription?.stripe_subscription_id ? subscription.status : null;
  if (status === 'active' || status === 'trialing') return 'active';
  if (status === 'past_due') {
    const since = billing.past_due_since ? Date.parse(billing.past_due_since) : now;
    return now - since < (settings?.grace_days ?? 14) * DAY ? 'grace' : 'paused';
  }
  return trialRunning ? 'trial' : 'paused';
}

export const daysLeft = (iso, now = Date.now()) => (iso ? Math.max(0, Math.ceil((Date.parse(iso) - now) / DAY)) : 0);

/** Price before tax in pence or cents, or null when the level has none. */
export function priceFor(plan, interval, settings) {
  const monthly = plan?.monthly_price_minor;
  if (!Number.isInteger(monthly) || monthly <= 0 || !INTERVALS.includes(interval)) return null;
  if (interval === 'month') return monthly;
  return Math.round((monthly * 12 * (100 - settings.annual_discount_percent)) / 100);
}

/** Null until the billing database update is installed. */
export async function loadBillingSettings(db) {
  const { data, error } = await db.from('billing_settings').select('*').eq('id', true).maybeSingle();
  if (error) {
    if (NOT_INSTALLED.has(error.code)) return null;
    throw error;
  }
  return data || null;
}

/** Every billed organisation and which of them are paused. Empty while billing is off. */
export async function loadBillingSummary(db, now = Date.now()) {
  const summary = { managed: new Set(), paused: new Set() };
  const settings = await loadBillingSettings(db);
  if (!settings?.enabled) return summary;
  const [billing, subscriptions] = await Promise.all([
    db.from('tenant_billing').select('tenant_id, trial_ends_at, past_due_since'),
    db.from('tenant_subscription').select('tenant_id, status, stripe_subscription_id'),
  ]);
  if (billing.error) throw billing.error;
  if (subscriptions.error) throw subscriptions.error;
  const bySub = new Map(subscriptions.data.map((s) => [s.tenant_id, s]));
  for (const row of billing.data) {
    summary.managed.add(row.tenant_id);
    if (billingState({ billing: row, subscription: bySub.get(row.tenant_id), settings, now }) === 'paused') {
      summary.paused.add(row.tenant_id);
    }
  }
  return summary;
}

/** One organisation's position, or null while billing is off. */
export async function loadTenantBilling(db, tenantId, now = Date.now()) {
  const settings = await loadBillingSettings(db);
  if (!settings?.enabled) return null;
  const [billing, subscription] = await Promise.all([
    db.from('tenant_billing').select('*').eq('tenant_id', tenantId).maybeSingle(),
    db.from('tenant_subscription').select('*').eq('tenant_id', tenantId).maybeSingle(),
  ]);
  if (billing.error) throw billing.error;
  if (subscription.error) throw subscription.error;
  return {
    settings,
    billing: billing.data,
    subscription: subscription.data,
    state: billingState({ billing: billing.data, subscription: subscription.data, settings, now }),
    daysLeft: daysLeft(billing.data?.trial_ends_at, now),
  };
}

export async function saveTenantBilling(db, tenantId, values) {
  const { error } = await db.from('tenant_billing')
    .upsert({ tenant_id: tenantId, ...values, updated_at: new Date().toISOString() }, { onConflict: 'tenant_id' });
  if (error) throw error;
}

/** Puts an organisation on the trial level for `days` from now. */
export async function startTrial(db, tenantId, settings, { days = settings.trial_days, now = Date.now(), by = null } = {}) {
  const trialEndsAt = new Date(now + days * DAY).toISOString();
  await saveTenantBilling(db, tenantId, { trial_ends_at: trialEndsAt, reminders_sent: [], updated_by_email: by });
  const { error } = await db.from('tenant').update({ plan_code: settings.trial_plan_code }).eq('id', tenantId);
  if (error) throw error;
  return trialEndsAt;
}

/** The platform's own Stripe account: what iConnect charges organisations. */
import Stripe from 'stripe';
import { LIVE_STATUSES, priceFor, saveTenantBilling } from './billing.js';

export const stripeConfigured = () => !!process.env.PLATFORM_STRIPE_SECRET_KEY && !!process.env.PLATFORM_STRIPE_PLAN_WEBHOOK_SECRET;
export const platformStripe = () => (process.env.PLATFORM_STRIPE_SECRET_KEY ? new Stripe(process.env.PLATFORM_STRIPE_SECRET_KEY) : null);

const iso = (seconds) => (seconds ? new Date(seconds * 1000).toISOString() : null);
export const periodEnd = (sub) => sub.current_period_end ?? sub.items?.data?.[0]?.current_period_end ?? null;

/**
 * The Stripe price for a level, created the first time it is needed. A changed
 * price or currency makes a new one; existing subscribers keep theirs.
 */
export async function ensurePrice(stripe, plan, interval, settings) {
  const amount = priceFor(plan, interval, settings);
  if (!amount) return null;
  const lookupKey = `iconnect_${plan.code}_${interval}_${settings.currency}_${amount}`;
  const found = await stripe.prices.list({ lookup_keys: [lookupKey], active: true, limit: 1 });
  if (found.data[0]) return found.data[0];
  const productId = `iconnect_level_${plan.code}`;
  try {
    await stripe.products.retrieve(productId);
  } catch (error) {
    if (error.code !== 'resource_missing') throw error;
    await stripe.products.create({ id: productId, name: `iConnect ${plan.name}` });
  }
  return stripe.prices.create({
    product: productId,
    currency: settings.currency,
    unit_amount: amount,
    recurring: { interval },
    lookup_key: lookupKey,
    tax_behavior: 'exclusive',
    metadata: { plan_code: plan.code, interval },
  });
}

export function subscriptionFacts(sub) {
  const price = sub.items?.data?.[0]?.price;
  return {
    planCode: price?.metadata?.plan_code || null,
    interval: price?.recurring?.interval || price?.metadata?.interval || null,
    priceId: price?.id || null,
  };
}

/**
 * Brings our records in line with Stripe. Always reads the subscription fresh,
 * so late or repeated webhooks cannot move it backwards.
 */
export async function syncSubscription(db, stripe, subscriptionId) {
  const sub = await stripe.subscriptions.retrieve(subscriptionId, { expand: ['latest_invoice'] });
  const tenantId = sub.metadata?.tenant_id;
  const { planCode, priceId } = subscriptionFacts(sub);
  if (!tenantId || !planCode) return null;

  const stored = await db.from('tenant_subscription').select('*').eq('tenant_id', tenantId).maybeSingle();
  if (stored.error) throw stored.error;
  const previous = stored.data;
  // An ended or unfinished subscription never replaces a different one.
  if (previous?.stripe_subscription_id && previous.stripe_subscription_id !== sub.id && !LIVE_STATUSES.has(sub.status)) {
    return null;
  }
  // A first payment that never completed leaves the organisation as it was.
  if (['incomplete', 'incomplete_expired'].includes(sub.status)) return null;

  const { error } = await db.from('tenant_subscription').upsert({
    tenant_id: tenantId,
    plan_code: planCode,
    stripe_customer_id: typeof sub.customer === 'string' ? sub.customer : sub.customer?.id || null,
    stripe_subscription_id: sub.id,
    stripe_price_id: priceId,
    status: sub.status,
    current_period_end: iso(periodEnd(sub)),
    cancel_at_period_end: !!sub.cancel_at_period_end,
    updated_at: new Date().toISOString(),
  }, { onConflict: 'tenant_id' });
  if (error) throw error;

  const billing = await db.from('tenant_billing').select('past_due_since').eq('tenant_id', tenantId).maybeSingle();
  if (billing.error) throw billing.error;
  await saveTenantBilling(db, tenantId, {
    past_due_since: sub.status === 'past_due' ? billing.data?.past_due_since || new Date().toISOString() : null,
  });

  // Trial limits lift only once money has been taken. A trial's opening invoice
  // is for nothing, and "active" can arrive before the first charge succeeds.
  if (sub.status === 'active' && sub.latest_invoice?.status === 'paid' && sub.latest_invoice.amount_paid > 0) {
    const { error: paidError } = await db.from('tenant_billing')
      .update({ paid_at: new Date().toISOString() }).eq('tenant_id', tenantId).is('paid_at', null);
    // Before the trial limits database update there is nothing to record.
    if (paidError && !['42703', 'PGRST204'].includes(paidError.code)) throw paidError;
  }

  // The level changes only once Stripe says it is paid for. While the first
  // charge waits for the end of the trial, the trial level stays.
  if (sub.status === 'active') {
    const { error: planError } = await db.from('tenant').update({ plan_code: planCode }).eq('id', tenantId);
    if (planError) throw planError;
  }
  return { tenantId, planCode, status: sub.status };
}


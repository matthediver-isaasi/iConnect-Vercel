/**
 * POST /api/admin/plan-checkout { plan_code, interval: 'month' | 'year' }
 *
 * No subscription yet: returns the Stripe checkout address. With one: an
 * upgrade is charged straight away, a downgrade starts at the end of the period
 * already paid for. The webhook changes the level once Stripe confirms payment.
 */
import { supabase } from '../../_lib/database.js';
import { getTenantContext, hasAdminAccess } from '../../_lib/tenantContext.js';
import { INTERVALS, LIVE_STATUSES, loadBillingSettings } from '../../_lib/billing.js';
import { LEVEL_CODES } from '../../_lib/packageRequest.js';
import {
  ensurePrice, platformStripe, stripeConfigured, subscriptionFacts, syncSubscription,
} from '../../_lib/billingStripe.js';

const APP_DOMAIN = process.env.APP_DOMAIN || 'iconn.app';
// Stripe needs a trial end at least 48 hours away.
const MIN_TRIAL_MS = 49 * 60 * 60 * 1000;

export function tenantBaseUrl(tenant) {
  if (tenant?.domain) return `https://${tenant.domain}`;
  if (tenant?.slug) return `https://${tenant.slug}.${APP_DOMAIN}`;
  return process.env.VITE_APP_URL || `https://${APP_DOMAIN}`;
}

/** Charged now, or from the next period. */
export function isUpgrade(from, to) {
  const rank = (code) => LEVEL_CODES.indexOf(code);
  if (rank(to.planCode) !== rank(from.planCode)) return rank(to.planCode) > rank(from.planCode);
  return from.interval === 'month' && to.interval === 'year';
}

async function scheduleChange(stripe, sub, price) {
  const schedule = await stripe.subscriptionSchedules.create({ from_subscription: sub.id });
  const current = schedule.phases[0];
  await stripe.subscriptionSchedules.update(schedule.id, {
    end_behavior: 'release',
    proration_behavior: 'none',
    phases: [
      {
        items: current.items.map((item) => ({ price: item.price?.id || item.price, quantity: item.quantity || 1 })),
        start_date: current.start_date,
        end_date: current.end_date,
      },
      { items: [{ price: price.id, quantity: 1 }] },
    ],
  });
}

export function createPlanCheckoutHandler({ db, getContext, isAdmin, getStripe, isConfigured }) {
  return async function handler(req, res) {
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    if (!db) return res.status(503).json({ error: 'Database not configured' });
    const context = await getContext(req);
    if (!context?.tenantId || context.tenantMismatch) return res.status(401).json({ error: 'Authentication required' });
    if (!(await isAdmin(context))) return res.status(403).json({ error: 'Admin access required' });

    const { plan_code: planCode, interval } = req.body || {};
    if (!LEVEL_CODES.includes(planCode) || !INTERVALS.includes(interval)) {
      return res.status(400).json({ error: 'Choose a level and how often to pay' });
    }
    try {
      const settings = await loadBillingSettings(db);
      if (!settings?.enabled || !isConfigured()) return res.status(503).json({ error: 'Online payment is not available yet' });

      const [plan, current, tenantRow, subRow, billingRow] = await Promise.all([
        db.from('plan').select('*').eq('code', planCode).single(),
        db.from('tenant').select('plan_code').eq('id', context.tenantId).single(),
        db.from('tenant').select('id, name, slug, domain, billing_email, settings').eq('id', context.tenantId).single(),
        db.from('tenant_subscription').select('*').eq('tenant_id', context.tenantId).maybeSingle(),
        db.from('tenant_billing').select('trial_ends_at').eq('tenant_id', context.tenantId).maybeSingle(),
      ]);
      const failed = [plan, current, tenantRow, subRow, billingRow].find((r) => r.error);
      if (failed) throw failed.error;
      // Full-access organisations are never charged from here.
      if (current.data.plan_code === 'unlimited') {
        return res.status(400).json({ error: 'Your organisation has full access already' });
      }
      // A withdrawn level can still be paid for by whoever is already on it.
      if (plan.data.is_offered === false && current.data.plan_code !== planCode) {
        return res.status(400).json({ error: 'That level is no longer on sale' });
      }
      const tenant = tenantRow.data;
      const stripe = getStripe();
      const price = await ensurePrice(stripe, plan.data, interval, settings);
      if (!price) return res.status(400).json({ error: 'That level has no price. Please contact us.' });
      const back = `${tenantBaseUrl(tenant)}/admin/plan-usage`;

      // Ask Stripe, not only our copy: a webhook may not have arrived yet.
      let customerId = subRow.data?.stripe_customer_id || null;
      let live = null;
      if (customerId) {
        const list = await stripe.subscriptions.list({ customer: customerId, status: 'all', limit: 10 });
        live = list.data.find((s) => LIVE_STATUSES.has(s.status) && s.metadata?.tenant_id === context.tenantId) || null;
      }

      if (live) {
        if (live.status === 'past_due') return res.status(409).json({ error: 'Update your payment card first, then change level.' });
        const from = subscriptionFacts(live);
        if (live.schedule) await stripe.subscriptionSchedules.release(live.schedule.id || live.schedule);
        if (from.priceId === price.id) {
          await syncSubscription(db, stripe, live.id);
          return res.status(200).json({ changed: 'none' });
        }
        if (live.cancel_at_period_end) await stripe.subscriptions.update(live.id, { cancel_at_period_end: false });
        const items = [{ id: live.items.data[0].id, price: price.id }];
        if (live.status === 'trialing') {
          // Nothing has been charged yet, so there is nothing to prorate.
          await stripe.subscriptions.update(live.id, { items, proration_behavior: 'none' });
        } else if (isUpgrade(from, { planCode, interval })) {
          const updated = await stripe.subscriptions.update(live.id, {
            items,
            proration_behavior: 'always_invoice',
            payment_behavior: 'pending_if_incomplete',
            expand: ['latest_invoice'],
          });
          if (updated.pending_update) {
            return res.status(200).json({ url: updated.latest_invoice?.hosted_invoice_url || back });
          }
        } else {
          await scheduleChange(stripe, live, price);
          return res.status(200).json({ changed: 'at_period_end' });
        }
        await syncSubscription(db, stripe, live.id);
        return res.status(200).json({ changed: 'now' });
      }

      if (!customerId) {
        const legal = tenant.settings?.business_details;
        const customer = await stripe.customers.create({
          email: tenant.billing_email || undefined,
          name: legal?.registeredName || tenant.name || undefined,
          ...(legal?.addressLine1 && legal.country && { address: {
            line1: legal.addressLine1, line2: legal.addressLine2, city: legal.city,
            state: legal.region, postal_code: legal.postcode, country: legal.country,
          } }),
          metadata: { tenant_id: tenant.id, tenant_slug: tenant.slug || '' },
        });
        customerId = customer.id;
      }
      const trialEnds = billingRow.data?.trial_ends_at ? Date.parse(billingRow.data.trial_ends_at) : 0;
      const session = await stripe.checkout.sessions.create({
        mode: 'subscription',
        customer: customerId,
        client_reference_id: tenant.id,
        line_items: [{ price: price.id, quantity: 1 }],
        success_url: `${back}?subscribed=1`,
        cancel_url: back,
        billing_address_collection: 'required',
        ...(settings.automatic_tax && {
          automatic_tax: { enabled: true },
          tax_id_collection: { enabled: true },
          customer_update: { address: 'auto', name: 'auto' },
        }),
        subscription_data: {
          metadata: { tenant_id: tenant.id },
          // Subscribing early keeps the rest of the trial.
          ...(trialEnds - Date.now() > MIN_TRIAL_MS && { trial_end: Math.floor(trialEnds / 1000) }),
        },
        metadata: { tenant_id: tenant.id },
      });
      return res.status(200).json({ url: session.url });
    } catch (error) {
      console.error('[plan-checkout]', error.message);
      return res.status(502).json({ error: 'Could not start payment. Please try again.' });
    }
  };
}

export default createPlanCheckoutHandler({
  db: supabase, getContext: getTenantContext, isAdmin: hasAdminAccess, getStripe: platformStripe, isConfigured: stripeConfigured,
});

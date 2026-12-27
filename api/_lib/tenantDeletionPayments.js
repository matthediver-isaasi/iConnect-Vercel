/**
 * Everything that could still take money for a tenant being deleted, and how to
 * stop it. Only ids recorded against this tenant are touched: provider accounts
 * can be shared, so nothing is ever cancelled by listing an account.
 *
 * `cancelPayment` resolves only when the provider confirms nothing further will
 * be collected, and throws otherwise.
 */
import Stripe from 'stripe';
import { platformStripe } from './billingStripe.js';
import { getStripeIntegrationCredentials } from './stripeCredentials.js';
import { gocardlessForTenant } from './gocardless.js';

const PAGE = 1000;

async function rows(db, table, columns, tenantColumn, tenantId) {
  const all = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db.from(table).select(columns).eq(tenantColumn, tenantId)
      .order('id').range(from, from + PAGE - 1);
    // An unreadable list must never look like "nothing to cancel".
    if (error) {
      if (error.code === '42P01' || error.code === 'PGRST205') return all;
      throw new Error(`Could not read ${table}: ${error.message}`);
    }
    all.push(...(data || []));
    if (!data || data.length < PAGE) return all;
  }
}

/** `[{ key, kind, id }]`, without duplicates. */
export async function listTenantPayments(db, tenantId) {
  const [tenant, subscriptions, agreements, plans, mandates] = await Promise.all([
    rows(db, 'tenant', 'id, stripe_subscription_id', 'id', tenantId),
    rows(db, 'tenant_subscription', 'id, stripe_subscription_id', 'tenant_id', tenantId),
    rows(db, 'membership_billing_agreements', 'id, gocardless_mandate_id, stripe_subscription_id, stripe_checkout_session_id', 'tenant_id', tenantId),
    rows(db, 'membership_payment_plans', 'id, gocardless_mandate_id, gocardless_subscription_id, stripe_subscription_id', 'tenant_id', tenantId),
    rows(db, 'gocardless_mandates', 'id, gocardless_mandate_id', 'tenant_id', tenantId),
  ]);
  const found = new Map();
  const add = (kind, id) => { if (id) found.set(`${kind}:${id}`, { key: `${kind}:${id}`, kind, id }); };

  for (const row of [...tenant, ...subscriptions]) add('platform_subscription', row.stripe_subscription_id);
  // Unfinished checkouts first: one completing later would start a subscription.
  for (const row of agreements) add('card_checkout', row.stripe_checkout_session_id);
  for (const row of [...agreements, ...plans]) add('card_subscription', row.stripe_subscription_id);
  // Cancelling a mandate also stops its subscriptions, instalments and pending payments.
  for (const row of [...mandates, ...agreements, ...plans]) add('dd_mandate', row.gocardless_mandate_id);
  for (const row of plans) if (!row.gocardless_mandate_id) add('dd_subscription', row.gocardless_subscription_id);
  return [...found.values()];
}

const missing = (error) => error?.code === 'resource_missing' || error?.statusCode === 404;

async function stopSubscription(stripe, id) {
  const sub = await stripe.subscriptions.retrieve(id);
  if (['canceled', 'incomplete_expired'].includes(sub.status)) return;
  const result = await stripe.subscriptions.cancel(id, { prorate: false });
  if (result.status !== 'canceled') throw new Error(`Stripe still reports the subscription as ${result.status}`);
}

/** Tries each of the tenant's keys (live and test) until one knows the object. */
async function inTenantStripe(clients, work) {
  if (!clients.length) throw new Error('No Stripe keys are stored for this tenant');
  for (const stripe of clients) {
    try {
      return await work(stripe);
    } catch (error) {
      if (!missing(error)) throw error;
    }
  }
  throw new Error('Not found in the connected Stripe account, so it cannot be confirmed as cancelled');
}

export async function providerClients(tenantId) {
  let stripe;
  let gc;
  return {
    platform: platformStripe(),
    async tenantStripe() {
      if (!stripe) {
        const credentials = await getStripeIntegrationCredentials(tenantId);
        stripe = [...new Set(Object.values(credentials || {})
          .filter((value) => typeof value === 'string' && /^(sk|rk)_/.test(value)))]
          .map((key) => new Stripe(key));
      }
      return stripe;
    },
    async gocardless() {
      gc ||= await gocardlessForTenant(tenantId);
      return gc;
    },
  };
}

export async function cancelPayment({ kind, id }, clients) {
  if (kind === 'platform_subscription') {
    if (!clients.platform) throw new Error('The platform Stripe key is not set');
    return stopSubscription(clients.platform, id);
  }
  if (kind === 'card_subscription') {
    return inTenantStripe(await clients.tenantStripe(), (stripe) => stopSubscription(stripe, id));
  }
  if (kind === 'card_checkout') {
    return inTenantStripe(await clients.tenantStripe(), async (stripe) => {
      const session = await stripe.checkout.sessions.retrieve(id);
      if (session.status === 'open') {
        const expired = await stripe.checkout.sessions.expire(id);
        if (expired.status !== 'expired') throw new Error('The unfinished checkout is still open');
      } else if (session.status === 'complete' && session.subscription) {
        await stopSubscription(stripe, typeof session.subscription === 'string' ? session.subscription : session.subscription.id);
      }
    });
  }
  const gc = await clients.gocardless();
  const mandate = kind === 'dd_mandate';
  const read = () => (mandate ? gc.getMandate(id) : gc.getSubscription(id));
  const done = mandate ? ['cancelled', 'failed', 'expired', 'consumed'] : ['cancelled', 'finished'];
  if (done.includes((await read()).status)) return;
  const result = mandate ? await gc.cancelMandate(id) : await gc.cancelSubscription(id);
  if (!done.includes(result?.status)) throw new Error(`GoCardless still reports it as ${result?.status || 'unknown'}`);
}

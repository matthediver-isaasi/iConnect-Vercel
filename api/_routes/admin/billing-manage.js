/**
 * POST /api/admin/billing-manage { action }
 *   cancel  stop at the end of the period already paid for
 *   resume  undo a cancellation
 *   keep    undo a downgrade that has not started
 *   portal  Stripe's page for cards and invoices
 */
import { supabase } from '../../_lib/database.js';
import { getTenantContext, hasAdminAccess } from '../../_lib/tenantContext.js';
import { platformStripe, syncSubscription } from '../../_lib/billingStripe.js';
import { tenantBaseUrl } from './plan-checkout.js';

export function createBillingManageHandler({ db, getContext, isAdmin, getStripe }) {
  return async function handler(req, res) {
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    const context = await getContext(req);
    if (!context?.tenantId || context.tenantMismatch) return res.status(401).json({ error: 'Authentication required' });
    if (!(await isAdmin(context))) return res.status(403).json({ error: 'Admin access required' });
    const action = req.body?.action;
    if (!['cancel', 'resume', 'keep', 'portal'].includes(action)) return res.status(400).json({ error: 'Unknown action' });
    const stripe = getStripe();
    if (!db || !stripe) return res.status(503).json({ error: 'Online payment is not available' });
    try {
      const { data: row, error } = await db.from('tenant_subscription').select('*').eq('tenant_id', context.tenantId).maybeSingle();
      if (error) throw error;
      if (!row?.stripe_customer_id) return res.status(404).json({ error: 'There is no subscription yet' });
      if (action === 'portal') {
        const { data: tenant } = await db.from('tenant').select('slug, domain').eq('id', context.tenantId).single();
        const session = await stripe.billingPortal.sessions.create({
          customer: row.stripe_customer_id,
          return_url: `${tenantBaseUrl(tenant)}/admin/plan-usage`,
        });
        return res.status(200).json({ url: session.url });
      }
      const sub = await stripe.subscriptions.retrieve(row.stripe_subscription_id);
      if (sub.schedule) await stripe.subscriptionSchedules.release(sub.schedule.id || sub.schedule);
      if (action !== 'keep') await stripe.subscriptions.update(sub.id, { cancel_at_period_end: action === 'cancel' });
      await syncSubscription(db, stripe, sub.id);
      return res.status(200).json({ ok: true });
    } catch (error) {
      console.error('[billing-manage]', error.message);
      return res.status(502).json({ error: 'Could not update your subscription. Please try again.' });
    }
  };
}

export default createBillingManageHandler({
  db: supabase, getContext: getTenantContext, isAdmin: hasAdminAccess, getStripe: platformStripe,
});

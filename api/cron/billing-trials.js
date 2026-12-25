/**
 * Daily: tells organisations their trial is about to end, or has. Also re-reads
 * paying subscriptions with no payment recorded, in case a webhook was missed.
 */
import { supabase } from '../_lib/database.js';
import { sendEmail } from '../_lib/emailService.js';
import { LIVE_STATUSES, daysLeft, loadBillingSettings, saveTenantBilling } from '../_lib/billing.js';
import { tenantBaseUrl } from '../_routes/admin/plan-checkout.js';
import { platformStripe, syncSubscription } from '../_lib/billingStripe.js';

const WEEK = 7 * 24 * 60 * 60 * 1000;

/** Which reminder is due now, if any. */
export function dueReminder(row, now = Date.now()) {
  if (!row.trial_ends_at) return null;
  const ends = Date.parse(row.trial_ends_at);
  const left = daysLeft(row.trial_ends_at, now);
  let key = null;
  if (ends <= now) key = now - ends < WEEK ? 'ended' : null;
  else if (left <= 1) key = '1d';
  else if (left <= 7) key = '7d';
  return key && !row.reminders_sent?.includes(key) ? key : null;
}

function message(key, tenant, row) {
  const url = `${tenantBaseUrl(tenant)}/admin/plan-usage`;
  const when = new Date(row.trial_ends_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  const subject = key === 'ended' ? 'Your iConnect trial has ended' : `Your iConnect trial ends on ${when}`;
  const body = key === 'ended'
    ? 'Your trial has ended and your workspace is paused. Your information has been kept. Choose a level to carry on.'
    : `Your trial ends on ${when}. Choose a level before then so nothing is interrupted.`;
  return { subject, html: `<p>${body}</p><p><a href="${url}">Choose a level</a></p>`, text: `${body}\n\n${url}` };
}

export function createBillingTrialsHandler({ db, send, sync = null, secret = () => process.env.CRON_SECRET }) {
  return async function handler(req, res) {
    if (!secret()) return res.status(503).json({ error: 'Cron secret not configured' });
    if (req.headers.authorization !== `Bearer ${secret()}`) return res.status(401).json({ error: 'Unauthorized' });
    if (!db) return res.status(503).json({ error: 'Database not configured' });
    const results = { sent: 0, errors: 0 };
    try {
      const settings = await loadBillingSettings(db);
      if (!settings?.enabled) return res.status(200).json(results);
      const [billing, subscriptions] = await Promise.all([
        db.from('tenant_billing').select('*'),
        db.from('tenant_subscription').select('tenant_id, status, stripe_subscription_id'),
      ]);
      if (billing.error) throw billing.error;
      if (subscriptions.error) throw subscriptions.error;
      const paying = new Set(subscriptions.data
        .filter((s) => s.stripe_subscription_id && LIVE_STATUSES.has(s.status)).map((s) => s.tenant_id));

      for (const row of billing.data) {
        const active = row.paid_at === null && subscriptions.data
          .find((s) => s.tenant_id === row.tenant_id && s.status === 'active' && s.stripe_subscription_id);
        if (active && sync) {
          try {
            await sync(active.stripe_subscription_id);
          } catch (error) {
            results.errors += 1;
            console.error('[billing-trials] payment check failed:', row.tenant_id, error.message);
          }
        }
        const key = paying.has(row.tenant_id) ? null : dueReminder(row);
        if (!key) continue;
        try {
          const { data: tenant, error } = await db.from('tenant')
            .select('slug, domain, billing_email').eq('id', row.tenant_id).single();
          if (error) throw error;
          if (!tenant.billing_email) continue;
          const sent = await send({ to: tenant.billing_email, ...message(key, tenant, row), systemEmail: true, skipFooter: true });
          if (sent?.success === false) throw new Error(sent.error);
          await saveTenantBilling(db, row.tenant_id, { reminders_sent: [...(row.reminders_sent || []), key] });
          results.sent += 1;
        } catch (error) {
          results.errors += 1;
          console.error('[billing-trials] reminder failed:', row.tenant_id, error.message);
        }
      }
      return res.status(200).json(results);
    } catch (error) {
      console.error('[billing-trials]', error.message);
      return res.status(500).json({ error: 'Trial reminders failed' });
    }
  };
}

export default createBillingTrialsHandler({
  db: supabase,
  send: sendEmail,
  sync: async (subscriptionId) => {
    const stripe = platformStripe();
    if (stripe) await syncSubscription(supabase, stripe, subscriptionId);
  },
});

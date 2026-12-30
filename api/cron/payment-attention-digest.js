/**
 * Daily: emails each workspace's administrators a count of the payment records
 * waiting for them. No names, amounts or references are sent.
 */
import { supabase } from '../_lib/database.js';
import { sendEmail } from '../_lib/emailService.js';
import { loadPaymentAttention } from '../_lib/paymentAttention.js';
import { tenantBaseUrl } from '../_routes/admin/plan-checkout.js';

const TASK = 'payment_attention_digest';
// A workspace team is small. A larger list means the roles are wrong, so send nothing.
export const MAX_RECIPIENTS = 20;

async function read(query) {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return data || [];
}

/**
 * The administration team only. A membership `role` of owner is not enough:
 * some imported member links carry it, so only team memberships count.
 */
async function administratorEmails(db, tenantId) {
  const [memberships, teamUsers] = await Promise.all([
    read(db.from('tenant_membership').select('identity_id').eq('tenant_id', tenantId)
      .eq('status', 'active').eq('membership_type', 'owner')),
    read(db.from('tenant_user').select('email, role').eq('tenant_id', tenantId)
      .eq('status', 'active').in('role', ['owner', 'admin'])),
  ]);
  const ids = [...new Set(memberships.map(m => m.identity_id).filter(Boolean))];
  const identities = ids.length
    ? await read(db.from('tenant_identity').select('email').in('id', ids.slice(0, MAX_RECIPIENTS + 1))) : [];
  const emails = [...new Set([...identities, ...teamUsers]
    .map(row => row.email?.trim().toLowerCase()).filter(Boolean))];
  if (emails.length > MAX_RECIPIENTS) throw new Error(`more than ${MAX_RECIPIENTS} administrators; email not sent`);
  return emails;
}

function message(items, url) {
  const counts = new Map();
  for (const item of items) counts.set(item.type, (counts.get(item.type) || 0) + 1);
  const lines = [...counts].map(([type, count]) => `${type}: ${count}`);
  const subject = `${items.length} payment ${items.length === 1 ? 'record needs' : 'records need'} your attention`;
  return {
    subject,
    html: `<p>${subject}.</p><ul>${lines.map(line => `<li>${line}</li>`).join('')}</ul><p><a href="${url}">See each record and what to do</a></p>`,
    text: `${subject}.\n\n${lines.join('\n')}\n\n${url}`,
  };
}

export function createPaymentAttentionDigestHandler({
  db, send, load = loadPaymentAttention, secret = () => process.env.CRON_SECRET, now = () => new Date(),
}) {
  return async function handler(req, res) {
    if (!secret()) return res.status(503).json({ error: 'Cron secret not configured' });
    if (req.headers.authorization !== `Bearer ${secret()}`) return res.status(401).json({ error: 'Unauthorized' });
    if (!db) return res.status(503).json({ error: 'Database not configured' });
    const results = { sent: 0, skipped: 0, errors: 0 };
    try {
      const byTenant = new Map();
      for (const item of await load(db)) {
        if (!byTenant.has(item.tenantId)) byTenant.set(item.tenantId, []);
        byTenant.get(item.tenantId).push(item);
      }
      const today = `${now().toISOString().slice(0, 10)}T00:00:00.000Z`;
      for (const [tenantId, items] of byTenant) {
        try {
          const already = await read(db.from('scheduled_task_log').select('id')
            .eq('tenant_id', tenantId).eq('task_name', TASK).gte('executed_at', today).limit(1));
          if (already.length) { results.skipped++; continue; }
          const [tenant] = await read(db.from('tenant').select('slug, domain').eq('id', tenantId));
          const to = tenant ? await administratorEmails(db, tenantId) : [];
          if (!to.length) throw new Error('no administrator to email');
          const mail = message(items, `${tenantBaseUrl(tenant)}/admin/payment-attention`);
          let delivered = 0;
          for (const address of to) {
            const sent = await send({ to: address, ...mail, systemEmail: true, skipFooter: true });
            if (sent?.success === false) results.errors++;
            else delivered++;
          }
          if (!delivered) continue;
          results.sent += delivered;
          const { error } = await db.from('scheduled_task_log').insert({
            tenant_id: tenantId, task_name: TASK, task_display_name: 'Payments needing attention email',
            status: delivered === to.length ? 'success' : 'partial',
            details: JSON.stringify({ records: items.length, recipients: delivered }),
            executed_at: now().toISOString(),
          });
          if (error) throw new Error(error.message);
        } catch (error) {
          results.errors++;
          console.error('[cron/payment-attention-digest] workspace failed:', tenantId, error.message);
        }
      }
      return res.status(200).json(results);
    } catch (error) {
      console.error('[cron/payment-attention-digest]', error.message);
      return res.status(500).json({ error: 'Payment attention email failed' });
    }
  };
}

export default createPaymentAttentionDigestHandler({ db: supabase, send: sendEmail });

/**
 * Limits on organisations that are billed but have not paid yet, so a free
 * trial cannot be used to send bulk email or store files without limit.
 *
 * They lift once money has been taken (tenant_billing.paid_at). Organisations
 * without a billing record, full-access ones, and everyone while billing is off
 * are never limited. If we cannot tell whether an organisation is on trial, it
 * is left alone; once we know it is, an unreadable count refuses the send.
 */
import { supabase } from './database.js';
import { loadBillingSettings } from './billing.js';

export const DEFAULT_TRIAL_EMAIL_LIMIT = 500;
export const DEFAULT_TRIAL_STORAGE_MB = 500;

/** `{ emails, emailsUsed, storageMb, billingEmail }` for a limited organisation, else null. */
export async function loadTrialLimits(db, tenantId) {
  if (!db || !tenantId) return null;
  try {
    const settings = await loadBillingSettings(db);
    if (!settings?.enabled) return null;
    const billing = await db.from('tenant_billing').select('*').eq('tenant_id', tenantId).maybeSingle();
    if (billing.error) throw billing.error;
    if (!billing.data || billing.data.paid_at) return null;
    const tenant = await db.from('tenant').select('plan_code, billing_email').eq('id', tenantId).maybeSingle();
    if (tenant.error) throw tenant.error;
    if (tenant.data?.plan_code === 'unlimited') return null;
    // Before the database update there is no paid_at, so ask the subscription.
    if (billing.data.paid_at === undefined) {
      const sub = await db.from('tenant_subscription').select('status').eq('tenant_id', tenantId).maybeSingle();
      if (sub.error) throw sub.error;
      if (['active', 'past_due'].includes(sub.data?.status)) return null;
    }
    return {
      emails: settings.trial_email_limit ?? DEFAULT_TRIAL_EMAIL_LIMIT,
      emailsUsed: billing.data.trial_emails_sent ?? 0,
      storageMb: settings.trial_storage_mb ?? DEFAULT_TRIAL_STORAGE_MB,
      billingEmail: tenant.data?.billing_email || null,
    };
  } catch (error) {
    console.warn('[trialLimits] could not read the trial position:', error.message);
    return null;
  }
}

/** What to tell someone before a campaign that will not fit in the trial allowance, else null. */
export async function trialSendWarning(db, tenantId, emailCount) {
  const limits = await loadTrialLimits(db, tenantId);
  if (!limits) return null;
  const left = Math.max(0, limits.emails - limits.emailsUsed);
  if (!(emailCount > left)) return null;
  return `Free trial: this campaign would email ${emailCount} ${emailCount === 1 ? 'person' : 'people'}, but only ${left} of the ${limits.emails} trial emails are left. `
    + 'Emails that do not fit will fail until the first payment is taken.';
}

/** Every address in a Mailgun message, however the lists were written. */
export function countRecipients({ to, cc, bcc }) {
  return [to, cc, bcc].flat().filter(Boolean)
    .reduce((total, value) => total + (String(value).match(/@/g)?.length || 1), 0);
}

/**
 * Call immediately before handing a message to the platform's Mailgun account.
 * `{ ok: true, release }` or `{ ok: false, error }`. Call `release` only when the
 * provider definitely rejected the message.
 */
export async function claimTrialEmails(tenantId, message, { systemEmail = false, db = supabase } = {}) {
  const unlimited = { ok: true, release: async () => {} };
  const limits = await loadTrialLimits(db, tenantId);
  if (!limits) return unlimited;
  const count = countRecipients(message);
  // The person who signed up must still be able to reset their password.
  const owner = limits.billingEmail?.toLowerCase();
  if (systemEmail && owner && count === 1 && [message.to].flat()[0]?.toLowerCase() === owner) return unlimited;

  const claim = (n) => db.rpc('claim_trial_emails', { p_tenant: tenantId, p_count: n, p_limit: limits.emails });
  const { data, error } = await claim(count);
  if (error) {
    console.error('[trialLimits] could not count a trial email:', error.message);
    return { ok: false, error: 'The free trial email allowance could not be checked, so this email was not sent.' };
  }
  if (data !== true) {
    return {
      ok: false,
      error: `Free trials can send ${limits.emails} emails. This one was not sent. The limit lifts once your first payment is taken.`,
    };
  }
  return { ok: true, release: async () => { await claim(-count); } };
}

/** A provider answer that proves nothing was accepted. */
export function definitelyRejected(error) {
  const status = Number(error?.status || error?.statusCode || error?.response?.status);
  return status >= 400 && status < 500 && status !== 408;
}

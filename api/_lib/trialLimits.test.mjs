import test from 'node:test';
import assert from 'node:assert/strict';

import { claimTrialEmails, countRecipients, loadTrialLimits, trialSendWarning } from './trialLimits.js';
import { sendEmail, sendPreparedCampaignBatch } from './emailService.js';
import { syncSubscription } from './billingStripe.js';
import { saveBillingSettings } from './billingOwner.js';

const T = '11111111-1111-4111-8111-111111111111';
const settings = { enabled: true, trial_email_limit: 3, trial_storage_mb: 10 };

function fakeDb({ billing = { paid_at: null }, plan = 'enterprise', on = settings } = {}) {
  let sent = 0;
  const rows = { billing_settings: on, tenant_billing: billing, tenant: { plan_code: plan, billing_email: 'owner@example.test' } };
  return {
    from(table) {
      const chain = { select: () => chain, eq: () => chain, maybeSingle: async () => ({ data: rows[table] ?? null, error: null }) };
      return chain;
    },
    rpc: async (_name, { p_count: n, p_limit: limit }) => {
      if (n > 0 && sent + n > limit) return { data: false, error: null };
      sent += n;
      return { data: true, error: null };
    },
    get sent() { return sent; },
  };
}

test('only an unpaid billed organisation is limited', async () => {
  assert.deepEqual(await loadTrialLimits(fakeDb(), T),
    { emails: 3, emailsUsed: 0, storageMb: 10, billingEmail: 'owner@example.test' });
  assert.equal(await loadTrialLimits(fakeDb({ billing: null }), T), null);
  assert.equal(await loadTrialLimits(fakeDb({ billing: { paid_at: '2027-01-01' } }), T), null);
  assert.equal(await loadTrialLimits(fakeDb({ plan: 'unlimited' }), T), null);
  assert.equal(await loadTrialLimits(fakeDb({ on: { ...settings, enabled: false } }), T), null);
  assert.equal(await loadTrialLimits(fakeDb(), null), null);
});

test('a campaign bigger than what is left is warned about, only on trial', async () => {
  const db = fakeDb({ billing: { paid_at: null, trial_emails_sent: 2 } });
  assert.equal(await trialSendWarning(db, T, 1), null);
  assert.match(await trialSendWarning(db, T, 2), /email 2 people, but only 1 of the 3/);
  assert.equal(await trialSendWarning(fakeDb({ billing: { paid_at: '2027-01-01' } }), T, 99), null);
});

test('every recipient counts, and the signup owner can still get system mail', async () => {
  assert.equal(countRecipients({ to: ['a@x.test, b@x.test'], cc: 'c@x.test', bcc: ['d@x.test'] }), 4);
  const db = fakeDb();
  assert.equal((await claimTrialEmails(T, { to: ['a@x.test', 'b@x.test', 'c@x.test'] }, { db })).ok, true);
  const refused = await claimTrialEmails(T, { to: ['d@x.test'] }, { db });
  assert.match(refused.error, /first payment/);
  assert.equal((await claimTrialEmails(T, { to: ['Owner@example.test'] }, { db, systemEmail: true })).ok, true);
  assert.equal((await claimTrialEmails(T, { to: ['d@x.test'] }, { db, systemEmail: true })).ok, false);
});

test('an uncountable trial send is refused', async () => {
  const db = fakeDb();
  db.rpc = async () => ({ data: null, error: { message: 'missing' } });
  assert.equal((await claimTrialEmails(T, { to: ['a@x.test'] }, { db })).ok, false);
});

test('nothing over the limit reaches Mailgun, singly or in a batch; rejected sends are given back', async () => {
  const db = fakeDb();
  let calls = 0;
  let reject = false;
  const client = { messages: { create: async () => {
    calls += 1;
    if (reject) throw { status: 400, message: 'bad address' };
    return { id: '<id@example.test>' };
  } } };
  const dependencies = {
    client, tenantId: T, claimTrialEmails: (id, message, options) => claimTrialEmails(id, message, { ...options, db }),
    getTenantEmailConfig: async () => ({ domain: 'tenant.invalid' }), getEmailFooter: async () => null,
  };
  const send = () => sendEmail({
    to: 'a@x.test', subject: 's', html: '<p>b</p>', tenantId: T, resolveTransactionalPreferences: false, skipFooter: true,
  }, dependencies);

  reject = true;
  assert.equal((await send()).success, false);
  assert.equal(db.sent, 0);
  reject = false;
  for (let i = 0; i < 3; i += 1) assert.equal((await send()).success, true);
  assert.equal((await send()).code, 'TRIAL_EMAIL_LIMIT');
  const prepared = { domain: 'tenant.invalid', messageData: { from: 'f@x.test', to: ['z@x.test'], subject: 's', html: 'h', text: 't' } };
  const batch = await sendPreparedCampaignBatch('campaign', [prepared], null, dependencies);
  assert.equal(batch.success, false);
  assert.ok(!batch.notSubmitted, 'must not be retried for ever');
  assert.equal(calls, 4);
});

test('limits lift only when money is taken', async () => {
  const paidUpdates = async (status, invoice) => {
    let updates = 0;
    const db = { from(table) {
      const chain = {
        select: () => chain, eq: () => chain, upsert: () => chain,
        update: (value) => { if (table === 'tenant_billing' && value.paid_at) updates += 1; return chain; },
        is: () => chain, maybeSingle: async () => ({ data: null, error: null }),
        then: (resolve) => resolve({ data: null, error: null }),
      };
      return chain;
    } };
    const sub = { id: 'sub', status, metadata: { tenant_id: T }, latest_invoice: invoice,
      items: { data: [{ price: { metadata: { plan_code: 'starter' } } }] } };
    await syncSubscription(db, { subscriptions: { retrieve: async () => sub } }, 'sub');
    return updates;
  };
  assert.equal(await paidUpdates('trialing', { status: 'paid', amount_paid: 0 }), 0);
  assert.equal(await paidUpdates('active', { status: 'draft', amount_paid: 0 }), 0);
  assert.equal(await paidUpdates('past_due', { status: 'open', amount_paid: 0 }), 0);
  assert.equal(await paidUpdates('active', { status: 'paid', amount_paid: 24000 }), 1);
});

test('billing cannot be turned on until the trial limits are installed', async () => {
  const body = {
    enabled: true, currency: 'gbp', annualDiscount: 10, trialDays: 30, trialPlan: 'enterprise',
    graceDays: 14, automaticTax: true, prices: { starter: 100, growth: 100, enterprise: 100 },
  };
  await assert.rejects(
    saveBillingSettings(fakeDb({ on: { enabled: false } }), body, { stripeReady: true, by: 'o' }),
    /trial limits database update/,
  );
  await assert.rejects(
    saveBillingSettings(fakeDb(), { ...body, trialEmailLimit: -1, trialStorageMb: 1 }, { stripeReady: true, by: 'o' }),
    /Trial emails/,
  );
});

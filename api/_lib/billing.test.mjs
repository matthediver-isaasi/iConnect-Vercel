import test from 'node:test';
import assert from 'node:assert/strict';

import { billingState, loadBillingSummary, priceFor } from './billing.js';
import { syncSubscription } from './billingStripe.js';
import { extendTrial, saveBillingSettings } from './billingOwner.js';
import { createPackageGate } from './packageGate.js';
import { createPlanCheckoutHandler, isUpgrade } from '../_routes/admin/plan-checkout.js';
import { dueReminder } from '../cron/billing-trials.js';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2027-01-10T00:00:00Z');
const at = (days, from = Date.now()) => new Date(from + days * DAY).toISOString();
const settings = {
  enabled: true, currency: 'gbp', annual_discount_percent: 10, trial_days: 30,
  trial_plan_code: 'enterprise', grace_days: 14, automatic_tax: true,
};
const T = '11111111-1111-4111-8111-111111111111';

/** Single-organisation tables; writes are applied so tests can read them back. */
function fakeDb(rows) {
  const db = {
    rows,
    from(table) {
      let patch;
      let inserted;
      let code;
      let single = false;
      const run = () => {
        if (patch) Object.assign(db.rows[table], patch);
        if (inserted) db.rows[table] = { ...(db.rows[table] || {}), ...inserted };
        let data = db.rows[table] ?? null;
        if (Array.isArray(data) && code) data = data.find((r) => r.code === code);
        if (!single && data && !Array.isArray(data)) data = [data];
        return { data, error: null };
      };
      const chain = {
        select: () => chain,
        in: () => chain,
        is: () => chain,
        eq: (column, value) => { if (column === 'code') code = value; return chain; },
        update: (value) => { patch = value; return chain; },
        upsert: (value) => { inserted = value; return chain; },
        single: async () => { single = true; return run(); },
        maybeSingle: async () => { single = true; return run(); },
        then: (resolve, reject) => Promise.resolve(run()).then(resolve, reject),
      };
      return chain;
    },
  };
  return db;
}

test('annual is twelve months less the discount', () => {
  assert.equal(priceFor({ monthly_price_minor: 20000 }, 'month', settings), 20000);
  assert.equal(priceFor({ monthly_price_minor: 20000 }, 'year', settings), 216000);
  assert.equal(priceFor({ monthly_price_minor: null }, 'year', settings), null);
});

test('trial, subscription, grace and pause', () => {
  const state = (billing, subscription) => billingState({ billing, subscription, settings, now: NOW });
  const sub = (status) => ({ status, stripe_subscription_id: 'sub' });
  assert.equal(state(null), null);
  assert.equal(state({ trial_ends_at: at(1, NOW) }), 'trial');
  assert.equal(state({ trial_ends_at: at(-1, NOW) }), 'paused');
  assert.equal(state({ trial_ends_at: at(-1, NOW) }, sub('active')), 'active');
  assert.equal(state({ past_due_since: at(-13, NOW) }, sub('past_due')), 'grace');
  assert.equal(state({ past_due_since: at(-15, NOW) }, sub('past_due')), 'paused');
  assert.equal(state({ trial_ends_at: at(-1, NOW) }, sub('canceled')), 'paused');
  assert.equal(state({ trial_ends_at: at(1, NOW) }, sub('canceled')), 'trial');
});

test('nobody is billed or paused while billing is off', async () => {
  const db = fakeDb({ billing_settings: { ...settings, enabled: false }, tenant_billing: [{ tenant_id: T }], tenant_subscription: [] });
  assert.equal((await loadBillingSummary(db)).managed.size, 0);
});

function gateFor({ paused = false, master = false } = {}) {
  return createPackageGate({
    db: { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { enabled: master } }) }) }) }) },
    resolveTenant: async (req) => req.tenant,
    getAccess: async () => ({ fullAccess: false, planName: 'Core', features: ['foundation', 'forms'] }),
    findRecord: async () => null,
    loadBilling: async () => ({ managed: new Set([T]), paused: new Set(paused ? [T] : []) }),
  });
}

test('a billed organisation is held to its level; others are untouched', async () => {
  const gate = gateFor();
  const blocked = await gate.check({ method: 'GET', tenant: T }, 'sales/pipeline');
  assert.equal(blocked.body.code, 'PACKAGE_FEATURE_UNAVAILABLE');
  assert.equal(await gate.check({ method: 'GET', tenant: T }, 'forms'), null);
  assert.equal(await gate.check({ method: 'GET', tenant: 'other' }, 'sales/pipeline'), null);
  assert.equal(await gate.check({ method: 'POST', tenant: 'other' }, 'members'), null);
});

test('a paused organisation can sign in, pay and honour commitments, but not change anything else', async () => {
  const gate = gateFor({ paused: true });
  const post = (path) => gate.check({ method: 'POST', tenant: T }, path);
  assert.equal((await post('members')).body.code, 'BILLING_PAUSED');
  assert.equal((await post('entities/Member')).body.code, 'BILLING_PAUSED');
  for (const path of ['auth/login', 'admin/plan-checkout', 'admin/billing-manage', 'webhooks/stripe', 'booking-cancellation-requests', 'entities/Booking']) {
    assert.equal(await post(path), null, path);
  }
  assert.ok(await gate.check({ method: 'GET', tenant: T }, 'forms'));
  assert.equal(await gate.check({ method: 'GET', tenant: T }, 'members'), null);
  assert.equal(await gate.allows(T, 'forms'), false);
  assert.equal(await gate.allows('other', 'forms'), true);
});

test('upgrades are charged now; downgrades wait', () => {
  const v = (planCode, interval) => ({ planCode, interval });
  assert.ok(isUpgrade(v('starter', 'year'), v('growth', 'month')));
  assert.ok(isUpgrade(v('growth', 'month'), v('growth', 'year')));
  assert.ok(!isUpgrade(v('growth', 'year'), v('growth', 'month')));
  assert.ok(!isUpgrade(v('growth', 'month'), v('starter', 'year')));
});

const plans = [{ code: 'starter', name: 'Core', monthly_price_minor: 20000 }, { code: 'growth', name: 'Growth', monthly_price_minor: 55000 }];
function fakeStripe({ live = null, calls = [] } = {}) {
  return {
    calls,
    prices: { list: async ({ lookup_keys: [key] }) => ({ data: [{ id: key }] }) },
    customers: { create: async () => ({ id: 'cus' }) },
    checkout: { sessions: { create: async (args) => { calls.push(['checkout', args]); return { url: 'https://pay.example' }; } } },
    subscriptions: {
      list: async () => ({ data: live ? [live] : [] }),
      retrieve: async () => live,
      update: async (id, args) => { calls.push(['update', args]); return {}; },
    },
    subscriptionSchedules: {
      create: async () => ({ id: 'sched', phases: [{ items: [{ price: 'old' }], start_date: 1, end_date: 2 }] }),
      update: async (id, args) => calls.push(['schedule', args]),
      release: async () => calls.push(['release']),
    },
  };
}
const liveSub = (planCode, status = 'active') => ({
  id: 'sub', status, customer: 'cus', metadata: { tenant_id: T },
  items: { data: [{ id: 'item', price: { id: 'old', metadata: { plan_code: planCode }, recurring: { interval: 'month' } } }] },
});

async function buy(rows, stripe, body = { plan_code: 'growth', interval: 'month' }) {
  const db = fakeDb({ billing_settings: settings, plan: plans, tenant_subscription: null, tenant_billing: null, ...rows });
  const res = { status(code) { this.code = code; return this; }, json(value) { this.body = value; return this; } };
  await createPlanCheckoutHandler({
    db, getContext: async () => ({ tenantId: T }), isAdmin: async () => true, getStripe: () => stripe, isConfigured: () => true,
  })({ method: 'POST', body }, res);
  return { res, db };
}

test('subscribing during a trial keeps the trial and adds tax', async () => {
  const stripe = fakeStripe();
  const { res, db } = await buy({ tenant: { id: T, slug: 'x', plan_code: 'enterprise' }, tenant_billing: { trial_ends_at: at(10) } }, stripe);
  assert.equal(res.body.url, 'https://pay.example');
  const [, args] = stripe.calls[0];
  assert.ok(args.subscription_data.trial_end);
  assert.equal(args.automatic_tax.enabled, true);
  assert.equal(args.line_items[0].price, 'iconnect_growth_month_gbp_55000');
  assert.equal(db.rows.tenant.plan_code, 'enterprise');
});

test('full access is never charged, and nothing is sold while billing is off', async () => {
  const stripe = fakeStripe();
  assert.equal((await buy({ tenant: { id: T, plan_code: 'unlimited' } }, stripe)).res.code, 400);
  assert.equal((await buy({ tenant: { id: T, plan_code: 'free' }, billing_settings: { ...settings, enabled: false } }, stripe)).res.code, 503);
  assert.equal(stripe.calls.length, 0);
});

test('a downgrade is scheduled and an upgrade is invoiced at once', async () => {
  const down = fakeStripe({ live: liveSub('growth') });
  const lower = await buy({ tenant: { id: T, plan_code: 'growth' }, tenant_subscription: { stripe_customer_id: 'cus' } }, down, { plan_code: 'starter', interval: 'month' });
  assert.equal(lower.res.body.changed, 'at_period_end');
  assert.equal(down.calls[0][0], 'schedule');
  assert.equal(lower.db.rows.tenant.plan_code, 'growth');

  const up = fakeStripe({ live: liveSub('starter') });
  await buy({ tenant: { id: T, plan_code: 'starter' }, tenant_subscription: { stripe_customer_id: 'cus', stripe_subscription_id: 'sub' } }, up);
  assert.equal(up.calls[0][1].proration_behavior, 'always_invoice');
  assert.equal(up.calls[0][1].payment_behavior, 'pending_if_incomplete');
});

test('the level follows Stripe only once paid, and old subscriptions are ignored', async () => {
  const run = async (sub, rows = {}) => {
    const db = fakeDb({ tenant: { plan_code: 'enterprise' }, tenant_subscription: null, tenant_billing: null, ...rows });
    await syncSubscription(db, fakeStripe({ live: sub }), sub.id);
    return db.rows;
  };
  assert.equal((await run(liveSub('starter', 'trialing'))).tenant.plan_code, 'enterprise');
  assert.equal((await run(liveSub('starter'))).tenant.plan_code, 'starter');
  const late = await run(liveSub('starter', 'past_due'));
  assert.ok(late.tenant_billing.past_due_since);
  assert.equal(late.tenant.plan_code, 'enterprise');
  const stale = await run(liveSub('starter', 'canceled'), { tenant_subscription: { stripe_subscription_id: 'newer', status: 'active' } });
  assert.equal(stale.tenant_subscription.status, 'active');
});

test('extending an ended trial counts from today and unpauses', async () => {
  const db = fakeDb({
    billing_settings: settings, tenant: { plan_code: 'growth' },
    tenant_billing: { trial_ends_at: at(-5, NOW) }, tenant_subscription: null,
  });
  const ends = await extendTrial(db, null, { tenantId: T, days: 7 }, { by: 'o@example.invalid', now: NOW });
  assert.equal(ends, at(7, NOW));
  assert.equal(db.rows.tenant.plan_code, 'enterprise');
  await assert.rejects(extendTrial(fakeDb({ billing_settings: settings, tenant: { plan_code: 'unlimited' }, tenant_billing: null, tenant_subscription: null }), null, { tenantId: T, days: 7 }, {}), /full access/);
});

test('billing cannot be turned on without Stripe keys', async () => {
  const db = fakeDb({ billing_settings: { ...settings } });
  await assert.rejects(saveBillingSettings(db, {
    enabled: true, currency: 'gbp', annualDiscount: 10, trialDays: 30, trialPlan: 'enterprise', graceDays: 14,
    automaticTax: true, prices: { starter: 20000, growth: 55000, enterprise: 120000 },
  }, { stripeReady: false }), /Stripe keys/);
});

test('each trial reminder is due once', () => {
  const row = (days, sent = []) => ({ trial_ends_at: at(days, NOW), reminders_sent: sent });
  assert.equal(dueReminder(row(20), NOW), null);
  assert.equal(dueReminder(row(7), NOW), '7d');
  assert.equal(dueReminder(row(7, ['7d']), NOW), null);
  assert.equal(dueReminder(row(1, ['7d']), NOW), '1d');
  assert.equal(dueReminder(row(-1), NOW), 'ended');
  assert.equal(dueReminder(row(-30), NOW), null);
});

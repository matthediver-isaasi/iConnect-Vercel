import test from 'node:test';
import assert from 'node:assert/strict';
import {
  recordReview, enforceReviewLimit, onlyTransientGoCardlessErrors, isPostGraceOverlap,
  POST_GRACE_REVIEW_REASON, EXPIRED_CHECKOUT_REVIEW_REASON,
  XERO_IDENTITY_REVIEW_MESSAGE, DYNAMIC_OWNER_REVIEW_MESSAGE,
} from './reconciliationReview.js';
import { reconcileDynamicCollections } from './gocardlessDynamicCollections.js';
import { loadPaymentAttention } from './paymentAttention.js';
import { reconcileStaleCheckouts, retryFailedInstalmentInvoices } from '../cron/reconcile-stripe-card-plans.js';
import { reconcileStalePayments } from '../cron/reconcile-gocardless.js';
import { createPaymentAttentionDigestHandler } from '../cron/payment-attention-digest.js';

const tally = () => ({ repaired: 0, flagged: 0, skipped: 0, review: 0, newReview: 0, errors: 0, details: [] });

/** A tiny query double: rows per table, and a log of writes. */
function fakeDb(tables, writes = []) {
  return {
    writes,
    from(table) {
      let write = null;
      const q = new Proxy({}, {
        get(_, name) {
          if (name === 'then') {
            return (done) => done({ data: write ? null : tables[table] || [], error: null });
          }
          if (name === 'maybeSingle' || name === 'single') {
            return async () => ({ data: (tables[table] || [])[0] || null, error: null });
          }
          return (value) => {
            if (name === 'update' || name === 'insert') { write = value; writes.push({ table, [name]: value }); }
            return q;
          };
        },
      });
      return q;
    },
  };
}

test('a few newly flagged records pass; many in one run fail it', () => {
  const results = tally();
  for (let i = 0; i < 5; i++) recordReview(results, { newlyFlagged: true, id: i });
  recordReview(results, { newlyFlagged: false, id: 'old' });
  enforceReviewLimit(results);
  assert.equal(results.errors, 0);
  assert.equal(results.review, 6);
  recordReview(results, { newlyFlagged: true, id: 'sixth' });
  enforceReviewLimit(results);
  assert.equal(results.errors, 1);
});

test('only a run whose every error is a temporary GoCardless response withholds its heartbeat', () => {
  const gateway = { error: 'GoCardless GET /payments/PM1 failed (502): <!DOCTYPE html>' };
  assert.equal(onlyTransientGoCardlessErrors({ errors: 1, details: [gateway] }), true);
  assert.equal(onlyTransientGoCardlessErrors({ errors: 2, details: [gateway, { error: 'database unavailable' }] }), false);
  assert.equal(onlyTransientGoCardlessErrors({ errors: 2, details: [gateway] }), false, 'an uncounted error stays an error');
  assert.equal(onlyTransientGoCardlessErrors({ errors: 1, details: [{ error: 'GoCardless GET /payments/PM1 failed (401): no' }] }), false);
  assert.equal(onlyTransientGoCardlessErrors({ errors: 0, details: [] }), false);
});

test('a paid restart blocked by an overlap flags its plan and does not fail the run', async () => {
  const run = async (message, plan) => {
    const db = fakeDb({ membership_payment_plans: [plan] });
    const stage = { id: 'stale-payments', scope: 'payment', selectors: [], run: async () => { throw new Error(message); } };
    const results = tally();
    // Drive the real row loop with one selected payment.
    const { reconciliationStages } = await import('./directDebitReconciliationPipeline.js');
    const real = reconciliationStages.find(s => s.id === 'stale-payments');
    const saved = { run: real.run, selectors: real.selectors };
    Object.assign(real, { run: stage.run, selectors: ['confirmed-payments'] });
    try {
      const paymentDb = fakeDb({ gocardless_payments: [{ id: 'pay', plan_id: 'plan', tenant_id: 't' }],
        membership_payment_plans: [plan] }, db.writes);
      await reconcileStalePayments(results, { db: paymentDb });
    } finally { Object.assign(real, saved); }
    return { results, writes: db.writes };
  };
  const overlap = 'Post-grace dates were not finalized: An overlapping monthly membership agreement already exists';
  const first = await run(overlap, { id: 'plan', needs_attention: false });
  assert.deepEqual([first.results.errors, first.results.review, first.results.newReview], [0, 1, 1]);
  assert.ok(first.writes.some(w => w.update?.attention_reason === POST_GRACE_REVIEW_REASON));
  const later = await run(overlap, { id: 'plan', needs_attention: true });
  assert.deepEqual([later.results.errors, later.results.review, later.results.newReview], [0, 1, 0]);
  const other = await run('Post-grace dates were not finalized: permission denied', { id: 'plan' });
  assert.deepEqual([other.results.errors, other.results.review], [1, 0]);
  assert.equal(isPostGraceOverlap('An overlapping monthly membership agreement already exists'), false);
});

test('a refused dynamic collection for a paused owner is review; other refusals are errors', async () => {
  const run = async (message, previous) => {
    const plan = { id: 'p', tenant_id: 't', dynamic_collection_error: previous };
    const db = fakeDb({ membership_payment_plans: [plan] });
    // Make the real collection fail when it reads its agreement.
    const from = db.from.bind(db);
    db.from = (table) => {
      if (table === 'membership_billing_agreements') throw new Error(message);
      return from(table);
    };
    return reconcileDynamicCollections({ db, clientForTenant: async () => ({}) });
  };
  const paused = `Reserve dynamic collection: ${DYNAMIC_OWNER_REVIEW_MESSAGE}`;
  const known = await run(paused, paused);
  assert.deepEqual([known.errors, known.blocked, known.review, known.newReview], [0, 0, 1, 0]);
  assert.equal((await run(paused, null)).newReview, 1);
  const unexpected = await run('database unavailable', null);
  assert.deepEqual([unexpected.errors, unexpected.blocked, unexpected.review], [1, 1, 0]);
});

test('expired Checkout: forms are released, other setups are flagged and kept', async () => {
  const agreements = [
    { id: 'form', stripe_checkout_session_id: 'cs1', metadata: { form_submission_id: 's' }, tenant_id: 't' },
    { id: 'portal', stripe_checkout_session_id: 'cs2', metadata: {}, tenant_id: 't' },
  ];
  const released = [];
  const flagged = [];
  const results = tally();
  await reconcileStaleCheckouts(results, {
    db: fakeDb({ membership_billing_agreements: agreements }),
    getClients: async () => [{}],
    tolerateModes: async () => ({ result: { status: 'expired' } }),
    transition: async () => ({ applied: false, skippedReason: 'no-change' }),
    release: async (agreement) => released.push(agreement.id),
    flag: async (_table, id, reason) => { flagged.push([id, reason]); return true; },
  });
  assert.deepEqual(released, ['form']);
  assert.deepEqual(flagged, [['portal', EXPIRED_CHECKOUT_REVIEW_REASON]]);
  assert.deepEqual([results.repaired, results.review, results.errors], [1, 1, 0]);
});

test('a Xero identity refusal is retried and counted as review, not failure', async () => {
  const run = async (outcome, previous) => {
    const row = { id: 'row', tenant_id: 't', billing_agreement_id: 'a', plan_id: 'p',
      external_payment_id: 'in_1', accounting_sync_status: 'failed', accounting_sync_error: previous };
    const results = tally();
    await retryFailedInstalmentInvoices(results, {
      db: fakeDb({ membership_instalment_invoices: [row], membership_billing_agreements: [{}],
        membership_payment_plans: [{}] }),
      getCreds: async () => ({}),
      makeClients: () => [{}],
      modeTolerant: async () => ({ client: {}, result: { status: 'paid' } }),
      postInstalmentInvoice: async () => outcome,
    });
    return results;
  };
  const refused = { status: 'failed', reason: XERO_IDENTITY_REVIEW_MESSAGE };
  const known = await run(refused, XERO_IDENTITY_REVIEW_MESSAGE);
  assert.deepEqual([known.errors, known.review, known.newReview], [0, 1, 0]);
  assert.equal((await run(refused, null)).newReview, 1);
  const unexpected = await run({ status: 'failed', reason: 'Xero HTTP 500' }, null);
  assert.deepEqual([unexpected.errors, unexpected.review], [1, 0]);
});

test('the list never names a member from another workspace', async () => {
  const items = await loadPaymentAttention(fakeDb({
    membership_billing_agreements: [{ id: 'a', tenant_id: 't', member_id: 'm', provider: 'stripe',
      status: 'payment_setup_required', attention_reason: EXPIRED_CHECKOUT_REVIEW_REASON }],
    member: [{ id: 'm', tenant_id: 'other', first_name: 'Private', last_name: 'Person' }],
  }), { tenantId: 't' });
  assert.equal(items[0].name, 'Unknown');
  assert.match(items[0].nextAction, /isaasi support/);
});

test('records that have been dealt with leave the list and the email', async () => {
  const pending = "Billing request BRQ1 still 'pending' after 3+ days";
  const agreement = (id, status, reason = pending) =>
    ({ id, tenant_id: 't', status, attention_reason: reason, provider: 'gocardless' });
  const db = fakeDb({
    membership_billing_agreements: [agreement('waiting', 'payment_setup_required'), agreement('completed', 'active'),
      agreement('closed', 'cancelled', 'Something else'), agreement('expired-checkout', 'expired', EXPIRED_CHECKOUT_REVIEW_REASON)],
  });
  const plans = [
    { id: 'live', tenant_id: 't', status: 'active' },
    { id: 'cancelled', tenant_id: 't', status: 'payment_plan_cancelled' },
    { id: 'stopped', tenant_id: 't', status: 'active', collection_stopped_at: '2026-12-01' },
  ];
  // Plans are read twice: flagged ones first, then refused collections.
  let reads = 0;
  const from = db.from.bind(db);
  db.from = (table) => (table === 'membership_payment_plans'
    ? fakeDb({ [table]: reads++ ? plans : [] }).from(table) : from(table));
  const items = await loadPaymentAttention(db);
  assert.deepEqual(items.map(item => item.id).sort(), ['Collection:live', 'Payment setup:waiting']);
});

test('the list reads past the first page of rows', async () => {
  const rows = Array.from({ length: 501 }, (_, i) => ({ id: `a${i}`, tenant_id: 't', status: 'active', attention_reason: 'x' }));
  const db = fakeDb({});
  const from = db.from.bind(db);
  db.from = (table) => {
    if (table !== 'membership_billing_agreements') return from(table);
    const q = { select: () => q, eq: () => q, order: () => q,
      range: async (start, end) => ({ data: rows.slice(start, end + 1), error: null }) };
    return q;
  };
  assert.equal((await loadPaymentAttention(db)).length, 501);
});

test('daily email: counts only, administrators only, once a day, silent when empty', async () => {
  const sent = [];
  let logged = [];
  const items = [{ tenantId: 't', type: 'Invoice', name: 'Private Person' }];
  const tables = () => ({
    scheduled_task_log: logged,
    tenant: [{ slug: 'org' }],
    tenant_membership: [{ identity_id: '1' }],
    tenant_identity: [{ email: 'admin@example.test' }],
    tenant_user: [],
  });
  const run = async (load) => {
    const res = { status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
    await createPaymentAttentionDigestHandler({
      db: fakeDb(tables()), load, secret: () => 's',
      send: async (mail) => { sent.push(mail); return { success: true }; },
    })({ headers: { authorization: 'Bearer s' } }, res);
    return res.body;
  };
  assert.equal((await run(async () => [])).sent, 0);
  assert.equal((await run(async () => items)).sent, 1);
  assert.equal(sent[0].systemEmail, true);
  assert.doesNotMatch(JSON.stringify(sent[0]), /Private Person/);
  logged = [{ id: 'earlier' }];
  assert.equal((await run(async () => items)).skipped, 1);
  assert.equal(sent.length, 1);
});

test('daily email: an implausibly large administrator list sends nothing', async () => {
  const sent = [];
  const res = { status() { return this; }, json(body) { this.body = body; return this; } };
  const many = Array.from({ length: 21 }, (_, i) => ({ email: `m${i}@example.test`, role: 'owner' }));
  await createPaymentAttentionDigestHandler({
    db: fakeDb({ tenant: [{ slug: 'org' }], tenant_user: many }),
    load: async () => [{ tenantId: 't', type: 'Invoice' }], secret: () => 's',
    send: async (mail) => { sent.push(mail); return { success: true }; },
  })({ headers: { authorization: 'Bearer s' } }, res);
  assert.deepEqual([sent.length, res.body.errors], [0, 1]);
});

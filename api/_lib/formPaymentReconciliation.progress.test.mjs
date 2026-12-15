import assert from 'node:assert/strict';
import test from 'node:test';
import { reconcileFormPayments } from './formPaymentReconciliation.js';
import { enqueueStripeFormInvoice } from './formInvoiceOrder.js';
import { buildStripeAddressTargetResolution } from '../../shared/formStripeAddressMappings.js';

const form = {
  id: 'form-1',
  tenant_id: 'tenant-1',
  fields: [],
  entity_pipelines: {},
  submission_emails: [],
};

function queryFor(table, rows) {
  const filters = [];
  const query = {
    select() { return query; },
    eq(column, value) { filters.push([column, value]); return query; },
    not() { return query; },
    filter() { return query; },
    or() { return query; },
    gte() { return query; },
    lte() { return query; },
    order() { return query; },
    limit: async () => ({ data: [], error: null }),
    maybeSingle: async () => {
      if (table === 'form') return { data: form, error: null };
      const id = filters.find(([column]) => column === 'id')?.[1];
      return { data: rows.find(row => row.id === id) || null, error: null };
    },
    then(resolve, reject) {
      return Promise.resolve({ data: [], error: null }).then(resolve, reject);
    },
  };
  return query;
}

function makeDb({
  addressClaims = [],
  completionRows = [],
  managedClaims = null,
  managedError = null,
}) {
  const rows = new Map([...addressClaims, ...completionRows].map(row => [row.id, structuredClone(row)]));
  const calls = [];
  let managedClaimIndex = 0;
  const queue = managedClaims || [
    ...addressClaims.map(row => ({
      work_kind: 'address',
      submission: rows.get(row.id),
      lease_token: `lease-${row.id}`,
    })),
    ...completionRows.map(row => ({
      work_kind: 'completion',
      submission: rows.get(row.id),
      lease_token: null,
    })),
  ];
  const db = {
    calls,
    async rpc(name, args = {}) {
      calls.push({ name, args });
      if (name === 'claim_form_payment_reconciliation_work') {
        if (managedError) return { data: null, error: managedError };
        const claim = queue[managedClaimIndex++];
        return { data: claim ? [claim] : [], error: null };
      }
      if (name === 'capture_form_stripe_billing_address_once') {
        const row = rows.get(args.p_submission_id);
        row.payment_meta = { ...row.payment_meta, stripe_billing_address: args.p_address };
        return { data: row.payment_meta, error: null };
      }
      if (name === 'finish_form_stripe_address_mapping_retry') {
        return { data: true, error: null };
      }
      if (name === 'mark_one_off_form_due_diligence_ready') return { data: true, error: null };
      if (name === 'claim_form_due_diligence_initialization') {
        return { data: { claimed: false, code: 'NOT_ELIGIBLE' }, error: null };
      }
      return { data: [], error: null };
    },
    from(table) {
      return queryFor(table, [...rows.values()]);
    },
  };
  return db;
}

test('the reconciliation sweep expires shopping holds and reaches legacy bundle cleanup', async () => {
  const db = makeDb({});
  const rpc = db.rpc.bind(db);
  const from = db.from.bind(db);
  const reads = [];
  db.rpc = async (name, args) => {
    if (name === 'form_cart_version') return { data: 1, error: null };
    return rpc(name, args);
  };
  db.from = table => { reads.push(table); return from(table); };
  const result = await reconcileFormPayments(db, {
    baseUrl: 'https://tenant.example.test', timeBudgetMs: 40000,
    retrievePaymentIntent: async () => { throw new Error('No payments expected'); },
  });
  assert.equal(db.calls.filter(call => call.name === 'expire_form_cart_shopping_holds').length, 1);
  assert.ok(reads.includes('form_cart_receipt'));
  assert.ok(reads.includes('form_bundle_allocation'));
  assert.deepEqual(result.cartHolds, { checked: 0, released: 0, unresolved: 0 });
  assert.deepEqual(result.bundleHolds, { checked: 0, released: 0, unresolved: 0 });
  assert.equal(result.errors.some(error => error.stage === 'bundle-hold-cleanup'), false);
});

function stripeIntent(row) {
  return {
    paymentIntent: {
      id: row.payment_reference,
      status: 'succeeded',
      latest_charge: `charge-${row.id}`,
      customer: `customer-${row.id}`,
      metadata: {
        type: 'form_payment',
        form_submission_id: row.id,
        tenant_id: row.tenant_id,
      },
    },
    stripe: {
      charges: {
        retrieve: async () => ({
          billing_details: {
            address: {
              line1: '1 Test Street',
              city: 'Leeds',
              postal_code: 'LS1 1AA',
              country: 'GB',
            },
          },
        }),
      },
      customers: { update: async () => ({}) },
    },
  };
}

function baseAddressRow(id, paymentMeta = {}) {
  return {
    id,
    tenant_id: 'tenant-1',
    form_id: 'form-1',
    payment_provider: 'stripe',
    payment_status: 'paid',
    payment_reference: `pi-${id}`,
    payment_meta: paymentMeta,
  };
}

test('an uncreated target is reported as waiting, not configuration drift, and does not block completion', async () => {
  const oldRow = baseAddressRow('old-target', {
    stripe_billing_address: {
      line1: '1 Old Street',
      city: 'Leeds',
      postal_code: 'LS1 1AA',
      country: 'GB',
    },
    stripe_address_mapping_config: {
      version: 1,
      mappings: [{
        source: 'line1',
        target_entity: 'member',
        target_type: 'custom',
        target_field: 'billing_line1',
      }],
    },
  });
  const newerRow = baseAddressRow('newer-ready', {
    completion: { version: 1, status: 'done' },
  });
  const db = makeDb({
    addressClaims: [oldRow],
    completionRows: [newerRow],
    managedClaims: [
      { work_kind: 'address', submission: oldRow, lease_token: 'lease-old-target' },
      { work_kind: 'completion', submission: newerRow, lease_token: null },
    ],
  });
  const result = await reconcileFormPayments(db, {
    baseUrl: 'https://tenant.example.test',
    timeBudgetMs: 36_000,
    retrievePaymentIntent: async (_tenantId, _feature, paymentReference) => {
      const row = paymentReference === oldRow.payment_reference ? oldRow : newerRow;
      return stripeIntent(row);
    },
  });

  assert.equal(result.addressRecovery.attempted, 1);
  assert.equal(result.addressRecovery.failed, 0);
  assert.equal(result.addressRecovery.waitingForTarget, 1);
  assert.equal(result.addressRecovery.succeeded, 0);
  assert.equal(result.completion.claimed, 1);
  assert.equal(result.completion.attempted, 1);
  assert.equal(result.completion.completed, 1);
  assert.equal(result.completion.waitingForAddress, 0);
  assert.ok(result.issues.some(issue =>
    issue.submissionId === oldRow.id
      && issue.code === 'address-target-not-created'));
  assert.ok(!result.issues.some(issue => issue.code === 'target-resolution-changed'));
  assert.ok(db.calls.some(call =>
    call.name === 'finish_form_stripe_address_mapping_retry'
      && call.args.p_submission_id === oldRow.id
      && call.args.p_succeeded === false));
});

test('monthly address waits remain pending, while ledger and release failures remain errors', async () => {
  for (const failure of [null, 'ledger', 'release']) {
    const row = baseAddressRow(`monthly-wait-${failure}`, {
      monthly_card: { agreement_id: 'agreement-monthly' },
      stripe_billing_address: { line1: '1 Test Street', city: 'Leeds', postal_code: 'LS1 1AA', country: 'GB' },
      stripe_address_mapping_config: {
        version: 1,
        mappings: [{ source: 'line1', target_entity: 'member', target_type: 'custom', target_field: 'billing_line1' }],
      },
    });
    row.payment_provider = 'stripe_monthly_card';
    row.payment_status = 'setup_complete';
    row.created_member_id = 'member-monthly';
    row.payment_meta.stripe_address_mapping_config.target_resolution =
      buildStripeAddressTargetResolution(form, row.payment_meta.stripe_address_mapping_config.mappings);
    const db = makeDb({ addressClaims: [row] });
    if (failure === 'ledger') {
      const originalFrom = db.from;
      db.from = table => {
        const query = originalFrom(table);
        if (table === 'form_stripe_address_mapping_ledger') {
          query.maybeSingle = async () => ({ data: null, error: { message: 'ledger unavailable' } });
        }
        return query;
      };
    }
    if (failure === 'release') {
      const originalRpc = db.rpc;
      db.rpc = async (name, args) => name === 'finish_form_stripe_address_mapping_retry'
        ? { data: null, error: { message: 'release unavailable' } }
        : originalRpc(name, args);
    }
    const result = await reconcileFormPayments(db, { baseUrl: 'https://tenant.example.test' });
    assert.equal(result.addressRecovery.attempted, 1, failure || 'wait');
    assert.equal(result.addressRecovery.succeeded, 0, failure || 'wait');
    assert.equal(result.addressRecovery.failed, failure ? 1 : 0, failure || 'wait');
    assert.equal(result.addressRecovery.waitingForFirstPayment || 0, failure ? 0 : 1, failure || 'wait');
    if (!failure) {
      assert.equal(result.partial, true);
      assert.equal(result.__heartbeatFailures?.length || 0, 0);
      assert.ok(db.calls.some(call => call.name === 'finish_form_stripe_address_mapping_retry'
        && call.args.p_succeeded === false && call.args.p_error === 'first_payment_not_paid'));
    } else {
      assert.ok(result.__heartbeatFailures?.length > 0);
    }
  }
});

test('managed claims are one-at-a-time and do not reserve an unused batch', async () => {
  const rows = Array.from({ length: 10 }, (_, index) => baseAddressRow(`bounded-${index}`));
  const db = makeDb({ addressClaims: rows });
  const result = await reconcileFormPayments(db, {
    baseUrl: 'https://tenant.example.test',
    retrievePaymentIntent: async (_tenantId, _feature, paymentReference) => {
      const row = rows.find(candidate => candidate.payment_reference === paymentReference);
      return stripeIntent(row);
    },
  });
  const claims = db.calls.filter(call => call.name === 'claim_form_payment_reconciliation_work');

  assert.equal(claims.length, 11);
  assert.ok(claims.every(call => Object.keys(call.args).length === 0));
  assert.equal(result.addressRecovery.attempted, 10);
  assert.equal(result.addressRecovery.succeeded, 10);
  assert.equal(result.addressRecovery.failed, 0);
  assert.equal(
    db.calls.filter(call => call.name === 'finish_form_stripe_address_mapping_retry').length,
    10,
  );
  assert.equal(result.completion.claimed, 0);
});

test('budget stop claims no address lease and reports waiting completion safely', async () => {
  const row = baseAddressRow('budget-row', {
    membership: { quote: { target: 'member' } },
  });
  const db = makeDb({ addressClaims: [row], completionRows: [{ ...row }] });
  const result = await reconcileFormPayments(db, {
    baseUrl: 'https://tenant.example.test',
    timeBudgetMs: 5_000,
  });

  assert.equal(result.addressRecovery.attempted, 0);
  assert.equal(db.calls.filter(call => call.name === 'claim_form_payment_reconciliation_work').length, 0);
  assert.equal(result.budgetExhausted, true);
  assert.equal(result.completion.claimed, 0);
  assert.equal(result.completion.waitingForAddress, 0);
  assert.equal(result.partial, true);
  assert.equal(result.managed.skippedBudget, 1);
  assert.equal(result.__heartbeatFailures, undefined, 'scheduler backpressure is not a heartbeat failure');
  assert.ok(result.issues.some(issue => issue.code === 'budget-exhausted'));
});

test('budget-only completion deferral stays pending without incrementing failed', async () => {
  const row = baseAddressRow('budget-completion', {
    completion: { version: 1, status: 'queued' },
  });
  const db = makeDb({ completionRows: [row] });
  const result = await reconcileFormPayments(db, {
    baseUrl: 'https://tenant.example.test',
    timeBudgetMs: 40_000,
    finalizeCompletion: async () => ({ finalized: false, retryable: true, budgetExhausted: true }),
  });

  assert.equal(result.completion.attempted, 1);
  assert.equal(result.completion.failed, 0);
  assert.equal(result.budgetExhausted, true);
  assert.equal(result.__heartbeatFailures, undefined);
  assert.ok(result.issues.some(issue =>
    issue.scope === 'completion-stage' && issue.code === 'budget-exhausted'));
});

test('a real completion error is not relabelled as a budget deferral', async () => {
  const row = baseAddressRow('mixed-completion-error', {
    completion: { version: 1, status: 'queued' },
  });
  const db = makeDb({ completionRows: [row] });
  const result = await reconcileFormPayments(db, {
    baseUrl: 'https://tenant.example.test',
    timeBudgetMs: 40_000,
    finalizeCompletion: async () => ({
      finalized: false,
      retryable: true,
      budgetDeferredStages: ['submission_emails'],
    }),
  });

  assert.equal(result.completion.failed, 1);
  assert.equal(result.__heartbeatFailures?.length, 1);
  assert.equal(result.issues.some(issue => issue.code === 'budget-exhausted'), false);
});

test('a slow completion consumes this invocation and the next invocation selects newer work', async () => {
  const oldRow = baseAddressRow('slow-completion', {
    stripe_billing_address: { line1: 'old' },
    completion: { version: 1, status: 'queued' },
  });
  const newerRow = baseAddressRow('newer-completion', {
    stripe_billing_address: { line1: 'new' },
    completion: { version: 1, status: 'queued' },
  });
  const db = makeDb({ completionRows: [oldRow, newerRow] });
  const realNow = Date.now;
  let clock = 1_000_000;
  const finalized = [];
  Date.now = () => clock;
  try {
    const options = {
      baseUrl: 'https://tenant.example.test',
      timeBudgetMs: 40_000,
      finalizeCompletion: async ({ submission }) => {
        finalized.push(submission.id);
        clock += 30_000;
        return { finalized: true };
      },
    };
    const first = await reconcileFormPayments(db, options);
    const second = await reconcileFormPayments(db, options);
    assert.equal(first.budgetExhausted, true);
    assert.equal(first.completion.completed, 1);
    assert.equal(second.completion.completed, 1);
    assert.deepEqual(finalized, ['slow-completion', 'newer-completion']);
  } finally {
    Date.now = realNow;
  }
});

test('a slow address capture is followed by ready completion on the next invocation', async () => {
  const row = baseAddressRow('slow-address', {
    membership: { quote: { target: 'member' } },
    completion: { version: 1, status: 'queued' },
  });
  const db = makeDb({ addressClaims: [row], completionRows: [row] });
  const realNow = Date.now;
  let clock = 2_000_000;
  const finalized = [];
  Date.now = () => clock;
  try {
    const options = {
      baseUrl: 'https://tenant.example.test',
      timeBudgetMs: 40_000,
      retrievePaymentIntent: async () => {
        clock += 30_000;
        return stripeIntent(row);
      },
      finalizeCompletion: async ({ submission }) => {
        finalized.push(submission.id);
        return { finalized: true };
      },
    };
    const first = await reconcileFormPayments(db, options);
    const second = await reconcileFormPayments(db, options);
    assert.equal(first.addressRecovery.attempted, 1);
    assert.equal(first.completion.claimed, 0);
    assert.equal(second.completion.completed, 1);
    assert.deepEqual(finalized, ['slow-address']);
  } finally {
    Date.now = realNow;
  }
});

test('one fair stream advances both completion and address classes without priority starvation', async () => {
  const completionOne = baseAddressRow('fair-completion-1', {
    stripe_billing_address: { line1: 'ready-1' },
    completion: { version: 1, status: 'queued' },
  });
  const address = baseAddressRow('fair-address', {
    membership: { quote: { target: 'member' } },
    completion: { version: 1, status: 'queued' },
  });
  const completionTwo = baseAddressRow('fair-completion-2', {
    stripe_billing_address: { line1: 'ready-2' },
    completion: { version: 1, status: 'queued' },
  });
  const db = makeDb({
    addressClaims: [address],
    completionRows: [completionOne, completionTwo],
    managedClaims: [
      { work_kind: 'completion', submission: completionOne, lease_token: null },
      { work_kind: 'address', submission: address, lease_token: 'lease-fair-address' },
      { work_kind: 'completion', submission: completionTwo, lease_token: null },
    ],
  });
  const finalized = [];
  const result = await reconcileFormPayments(db, {
    baseUrl: 'https://tenant.example.test',
    retrievePaymentIntent: async () => stripeIntent(address),
    finalizeCompletion: async ({ submission }) => {
      finalized.push(submission.id);
      return { finalized: true };
    },
  });
  const workOrder = db.calls
    .filter(call => call.name === 'claim_form_payment_reconciliation_work')
    .slice(0, 3)
    .map((_, index) => ['completion', 'address', 'completion'][index]);
  assert.deepEqual(workOrder, ['completion', 'address', 'completion']);
  assert.deepEqual(finalized, ['fair-completion-1', 'fair-completion-2']);
  assert.equal(result.addressRecovery.attempted, 1);
  assert.equal(result.managed.released, 1);
});

test('a missing managed-work RPC is visible, partial, and never falls back to old queues', async () => {
  const db = makeDb({
    managedError: { message: 'function claim_form_payment_reconciliation_work() does not exist' },
  });
  const result = await reconcileFormPayments(db, {
    baseUrl: 'https://tenant.example.test',
    timeBudgetMs: 40_000,
  });
  assert.equal(result.partial, true);
  assert.equal(result.managed.missingRpc, true);
  assert.ok(result.issues.some(issue => issue.scope === 'reconciliation-work-claim'));
  assert.equal(db.calls.filter(call =>
    call.name === 'claim_form_payment_completion_retries'
      || call.name === 'claim_form_stripe_address_mapping_retries').length, 0);
});

test('completion-owned address handoff is pending, while provider failure remains failed', async () => {
  const handoff = baseAddressRow('address-handoff', {
    stripe_billing_address: { line1: '1 Handoff Street' },
    completion: { version: 1, status: 'queued' },
  });
  const handoffDb = makeDb({ addressClaims: [handoff] });
  const handoffResult = await reconcileFormPayments(handoffDb, {
    baseUrl: 'https://tenant.example.test',
    timeBudgetMs: 40_000,
  });
  assert.equal(handoffResult.addressRecovery.deferredToCompletion, 1);
  assert.equal(handoffResult.addressRecovery.failed, 0);
  assert.equal(handoffResult.__heartbeatFailures, undefined);

  const releaseFailure = baseAddressRow('address-handoff-release-failure', {
    stripe_billing_address: { line1: '1 Release Failure Street' },
    completion: { version: 1, status: 'queued' },
  });
  const releaseDb = makeDb({ addressClaims: [releaseFailure] });
  const releaseRpc = releaseDb.rpc.bind(releaseDb);
  releaseDb.rpc = async (name, args) => {
    if (name === 'finish_form_stripe_address_mapping_retry') {
      releaseDb.calls.push({ name, args });
      return { data: null, error: { message: 'lease release unavailable' } };
    }
    return releaseRpc(name, args);
  };
  const releaseResult = await reconcileFormPayments(releaseDb, {
    baseUrl: 'https://tenant.example.test',
    timeBudgetMs: 40_000,
  });
  assert.equal(releaseResult.addressRecovery.failed, 1);
  assert.ok(releaseResult.__heartbeatFailures?.some(entry =>
    entry.scope === 'stripe-address-mapping-retry-release'));

  const providerFailure = baseAddressRow('address-provider-failure');
  const providerDb = makeDb({ addressClaims: [providerFailure] });
  const providerResult = await reconcileFormPayments(providerDb, {
    baseUrl: 'https://tenant.example.test',
    timeBudgetMs: 40_000,
    retrievePaymentIntent: async () => {
      throw new Error('provider unavailable');
    },
  });
  assert.equal(providerResult.addressRecovery.failed, 1);
  assert.ok(providerResult.__heartbeatFailures?.some(entry =>
    entry.scope === 'stripe-address-mapping-retry'));
});

test('non-membership paid Stripe submission with membership: null proceeds to completion without address prerequisite and respects existing invoice_result', async () => {
  const row = baseAddressRow('non-member-null', {
    membership: null,
    completion: { version: 1, status: 'queued' },
  });
  row.payment_amount = 3147.6;
  row.payment_currency = 'GBP';
  const db = makeDb({ completionRows: [row] });
  const finalized = [];
  const result = await reconcileFormPayments(db, {
    baseUrl: 'https://tenant.example.test',
    timeBudgetMs: 40_000,
    finalizeCompletion: async ({ submission }) => {
      finalized.push(submission.id);
      return { finalized: true };
    },
  });

  assert.equal(result.completion.claimed, 1);
  assert.equal(result.completion.waitingForAddress, 0);
  assert.equal(result.completion.attempted, 1);
  assert.equal(result.completion.completed, 1);
  assert.deepEqual(finalized, ['non-member-null']);

  // enqueueStripeFormInvoice treats membership: null as eligible (not skipped as membership),
  // and short-circuits when payment_meta.invoice_result.id already exists.
  let resumedCalled = false;
  const eligibleOutcome = await enqueueStripeFormInvoice(
    { db, submission: row, form },
    {
      accountingQueueEnabled: () => true,
      resumeAccountingSource: async () => {
        resumedCalled = true;
        return { accounting_state: 'queued' };
      },
    },
  );
  assert.equal(resumedCalled, true);
  assert.equal(eligibleOutcome.status, 'queued');

  let duplicateResumed = false;
  const alreadyInvoicedRow = {
    ...row,
    id: 'already-invoiced-null',
    payment_meta: {
      ...row.payment_meta,
      invoice_result: { id: 'inv-existing-1', invoiceNumber: 'INV-10212' },
    },
  };
  const alreadyOutcome = await enqueueStripeFormInvoice(
    { db, submission: alreadyInvoicedRow, form },
    {
      accountingQueueEnabled: () => true,
      resumeAccountingSource: async () => {
        duplicateResumed = true;
        return { accounting_state: 'queued' };
      },
    },
  );
  assert.equal(duplicateResumed, false);
  assert.deepEqual(alreadyOutcome, { status: 'complete', invoiceId: 'inv-existing-1' });
});
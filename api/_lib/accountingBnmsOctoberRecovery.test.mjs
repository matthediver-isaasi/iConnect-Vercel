import test from 'node:test';
import assert from 'node:assert/strict';
import { bnmsOctoberRecovery, assertBnmsOctoberPreparation, runBnmsOctoberInvoice } from './accountingBnmsOctoberRecovery.js';

function fixture() {
  const row = { id: 'queue', tenant_id: 'ff2df806-b321-4254-b651-3af11fccf1db',
    provider: 'xero', source_type: 'gocardless_payment', operation: 'invoice', company_id: 'company',
    snapshot: {
      evidence: {
        ddAccountingMigration: { planId: 'plan', snapshot: {
          source: 'bnms_alpha_approved_existing_bank', revenue_account_code: '200',
        } },
        payment: { plan_id: 'plan', environment: 'live', status: 'confirmed', charge_date: '2026-10-06',
          gocardless_payment_id: 'PM-test', amount_minor: 1300, currency: 'GBP' },
      },
      invoice: { args: { idempotencyKey: 'old-inv', paymentIdempotencyKey: 'old-pay' } },
      payment: { collection: { reference: 'GoCardless DD: PM-test' } },
    },
    resolved_snapshot: { importedOctoberRecovery: true,
      invoice: { envelope: { operationKey: 'op-key', expected: { contactId: 'contact' } } },
      payment: { envelope: { operationKey: 'op-key' } } },
  };
  row.created_at = '2026-12-02T11:54:00Z';
  let operation = null;
  let clearance = { queue_request_id: 'queue', plan_id: 'plan', cohort: null, legacy_error: null,
    scanned_at: '2026-12-03T12:00:00Z' };
  const calls = [];
  const db = {
    from(table) { return { select() { return this; }, eq() { return this; },
      async maybeSingle() {
        if (table !== 'bnms_beta_recovery_clearance') return { data: operation, error: null };
        return { data: clearance && { ...clearance,
          cohort: clearance.cohort ?? row.snapshot.evidence.ddAccountingMigration.snapshot.source,
          legacy_error: clearance.legacy_error ?? row.snapshot.evidence.payment.accounting_sync_error ?? null }, error: null };
      } }; },
    async rpc(name, args) {
      calls.push(name);
      if (name.endsWith('_claim_invoice')) {
        assert.equal(operation, null);
        operation = { id: 'op', claim_token: 'test-token', invoice_id: null, request_identity: args.p_identity };
        return { data: { id: 'op', token: 'test-token' } };
      }
      assert.equal(args.p_token, operation.claim_token);
      operation.invoice_id = args.p_invoice;
      return { data: { linked: true } };
    },
  };
  const adapter = {
    async assertBinding() { calls.push('binding'); },
    async createInvoice() { calls.push('post'); return { id: 'inv' }; },
    async readInvoice() { calls.push('read'); return { result: { id: 'inv' } }; },
    async discoverInvoice() { calls.push('discover'); return { outcome: 'found', result: { id: 'inv' } }; },
  };
  return { row, db, adapter, calls, setOperation(value) { operation = value; },
    setClearance(value) { clearance = value; } };
}

for (const source of ['bnms_alpha_approved_existing_bank', 'bnms_manual_95_existing_bank']) {
  test(`${source}: October confirmed collection is not historical invoice backfill`, async () => {
    const f = fixture();
    f.row.snapshot.evidence.ddAccountingMigration.snapshot.source = source;
    assert.ok(await assertBnmsOctoberPreparation(f));
    assert.deepEqual(f.calls, []);
    const result = await runBnmsOctoberInvoice(f);
    assert.equal(result.id, 'inv');
    const prefix = source.startsWith('bnms_alpha') ? 'bnms_alpha' : 'bnms_manual';
    assert.deepEqual(f.calls, ['binding', `${prefix}_claim_invoice`, 'post', `${prefix}_link_invoice`]);
    f.calls.length = 0;
    await runBnmsOctoberInvoice(f);
    assert.deepEqual(f.calls, ['binding', 'read', `${prefix}_link_invoice`]);
  });
}

test('historical, future, failed, sandbox, wrong tenant and payment-only requests stay held', () => {
  for (const mutate of [
    r => r.snapshot.evidence.payment.charge_date = '2026-09-06',
    r => r.snapshot.evidence.payment.charge_date = '2099-11-06',
    r => r.snapshot.evidence.payment.status = 'failed',
    r => r.snapshot.evidence.payment.environment = 'sandbox',
    r => r.tenant_id = 'other',
    r => r.operation = 'payment',
    r => r.snapshot.evidence.ddAccountingMigration.planId = 'other',
  ]) {
    const { row } = fixture(); mutate(row);
    assert.throws(() => bnmsOctoberRecovery(row), /OUT_OF_SCOPE/);
  }
});
test('subsequent settled collections retain canonical imported-ledger ownership', () => {
  const {row}=fixture();
  row.snapshot.evidence.payment.charge_date='2026-11-02';
  assert.ok(bnmsOctoberRecovery(row));
});
test('only the exact pre-invoice validation throttle can resolve legacy uncertainty', async () => {
  const f = fixture(), e = f.row.snapshot.evidence;
  e.legacyWriteUncertain = true;
  const pause = 'HTTP 429: {"ErrorNumber":429,"Message":"Shared Xero rate-limit pause"}';
  for (const error of [null, 'timeout', 'HTTP 429', '[Xero invoice-create] HTTP 429 (non-JSON response): ',
    `[Xero invoice-create] ${pause}`, `[Xero contact-search] ${pause}`, `[Xero alpha-exact-contact] ${pause} `,
    '[Xero alpha-exact-contact] HTTP 429 (non-JSON response)']) {
    e.payment.accounting_sync_error = error;
    assert.throws(() => bnmsOctoberRecovery(f.row), /LEGACY_WRITE_REQUIRES_REVIEW/);
  }
  for (const error of ['[Xero bnms-pilot-account-validation] HTTP 429 (non-JSON response): ',
    `[Xero bnms-pilot-account-validation] ${pause}`, `[Xero alpha-exact-contact] ${pause}`,
    '[Xero alpha-exact-contact] HTTP 429 (non-JSON response): ']) {
    const g = fixture();
    g.row.snapshot.evidence.legacyWriteUncertain = true;
    g.row.snapshot.evidence.payment.accounting_sync_error = error;
    assert.ok(await assertBnmsOctoberPreparation(g));
    g.setOperation({ invoice_id: null });
    await assert.rejects(assertBnmsOctoberPreparation(g), /PRIOR_OPERATION/);
  }
});
test('a legacy or different queue owner cannot create an invoice', async () => {
  const f = fixture();
  f.setOperation({ request_identity: { queueRequestId: 'other' } });
  await assert.rejects(runBnmsOctoberInvoice(f), /OWNER_MISMATCH/);
  assert.deepEqual(f.calls, ['binding']);
});
test('uncertain provider write discovers rather than posting again', async () => {
  const f = fixture();
  f.adapter.createInvoice = async () => { throw new Error('timeout'); };
  await assert.rejects(runBnmsOctoberInvoice(f), /timeout/);
  f.calls.length = 0;
  assert.equal((await runBnmsOctoberInvoice({ ...f, discover: true })).outcome, 'found');
  assert.deepEqual(f.calls, ['binding', 'discover', 'bnms_alpha_link_invoice']);
});
test('POST accepted but readback cut off by the deadline keeps the invoice ID for exact readback', async () => {
  const f = fixture();
  const created = '0f8fad5b-d9cb-469f-a165-70867728950e';
  f.adapter.createInvoice = async () => { f.calls.push('post');
    throw Object.assign(new Error('ACCOUNTING_QUEUE_REQUEST_BUDGET_EXHAUSTED'),
      { definitelyNotWritten: false, ambiguous: true, createdId: created }); };
  await assert.rejects(runBnmsOctoberInvoice(f), error => error.definitelyNotWritten === false);
  assert.deepEqual(f.calls, ['binding', 'bnms_alpha_claim_invoice', 'post', 'bnms_alpha_link_invoice']);
  f.calls.length = 0;
  let readId;
  f.adapter.readInvoice = async (row, id) => { f.calls.push('read'); readId = id; return { result: { id } }; };
  const found = await runBnmsOctoberInvoice({ ...f, discover: true });
  assert.equal(found.outcome, 'found');
  assert.equal(readId, created);
  // Reference discovery, which can miss a fresh invoice, is not needed.
  assert.deepEqual(f.calls, ['binding', 'read', 'bnms_alpha_link_invoice']);
});
test('an unusable POST-issued ID or failed best-effort link keeps the original ambiguous error', async () => {
  for (const [createdId, linkFails] of [['not-a-uuid', false], ['0f8fad5b-d9cb-469f-a165-70867728950e', true]]) {
    const f = fixture(), rpc = f.db.rpc;
    if (linkFails) f.db.rpc = async (name, args) => { if (name.endsWith('_link_invoice')) throw new Error('db down'); return rpc(name, args); };
    f.adapter.createInvoice = async () => { throw Object.assign(new Error('readback timeout'), { createdId }); };
    await assert.rejects(runBnmsOctoberInvoice(f), /readback timeout/);
  }
});
test('failed final ledger write remains an uncertain outcome', async () => {
  const f = fixture(), rpc = f.db.rpc;
  f.db.rpc = async (name, args) => name.endsWith('_link_invoice') ? { error: true } : rpc(name, args);
  await assert.rejects(runBnmsOctoberInvoice(f), error => {
    assert.equal(error.definitelyNotWritten, undefined);
    return /LINK_FAILED/.test(error.message);
  });
});
test('definite throttle rejection reuses its own ledger claim on retry', async () => {
  const f = fixture();
  let attempts = 0;
  f.adapter.createInvoice = async () => {
    attempts++;
    if (attempts === 1) throw Object.assign(new Error('rate limit'), {
      status: 429, definitelyNotWritten: true,
    });
    return { id: 'inv' };
  };
  await assert.rejects(runBnmsOctoberInvoice(f), error => error.definitelyNotWritten === true);
  assert.equal((await runBnmsOctoberInvoice(f)).id, 'inv');
  assert.equal(f.calls.filter(name => name === 'bnms_alpha_claim_invoice').length, 1);
});

const BETA_ERRORS = ['[Xero bnms-pilot-account-validation] HTTP 429 (non-JSON response): ',
  '[Xero bnms-pilot-account-validation] HTTP 429: {"ErrorNumber":429,"Message":"Shared Xero rate-limit pause"}'];
function betaFixture(source = 'bnms_beta_approved_existing_bank') {
  const f = fixture(), e = f.row.snapshot.evidence;
  e.ddAccountingMigration = { snapshot: { source, revenue_account_code: '201' } }; // no planId
  e.legacyWriteUncertain = true;
  e.payment.accounting_sync_error = BETA_ERRORS[1];
  e.payment.charge_date = '2026-12-01';
  return f;
}
for (const source of ['bnms_beta_approved_existing_bank', 'bnms_pilot_existing_payment_evidence']) {
  test(`${source}: cleared request claims its own single-owner ledger before posting`, async () => {
    const f = betaFixture(source);
    assert.equal((await assertBnmsOctoberPreparation(f)).prefix, 'bnms_beta');
    assert.equal((await runBnmsOctoberInvoice(f)).id, 'inv');
    assert.deepEqual(f.calls, ['binding', 'bnms_beta_claim_invoice', 'post', 'bnms_beta_link_invoice']);
    f.calls.length = 0;
    await runBnmsOctoberInvoice(f);
    assert.deepEqual(f.calls, ['binding', 'read', 'bnms_beta_link_invoice'], 'linked invoice is read, never re-posted');
  });
}
test('beta/pilot without an exactly matching post-queue scan clearance stay held', async () => {
  for (const mutate of [
    f => f.setClearance(null),
    f => f.setClearance({ queue_request_id: 'other', plan_id: 'plan', scanned_at: '2026-12-03T12:00:00Z' }),
    f => f.setClearance({ queue_request_id: 'queue', plan_id: 'other', scanned_at: '2026-12-03T12:00:00Z' }),
    f => f.setClearance({ queue_request_id: 'queue', plan_id: 'plan', scanned_at: '2026-12-02T11:00:00Z' }),
    f => f.setClearance({ queue_request_id: 'queue', plan_id: 'plan', scanned_at: '2026-12-03T12:00:00Z',
      cohort: 'bnms_pilot_existing_payment_evidence' }),
    f => f.setClearance({ queue_request_id: 'queue', plan_id: 'plan', scanned_at: '2026-12-03T12:00:00Z',
      legacy_error: BETA_ERRORS[0] }),
  ]) {
    const f = betaFixture(); mutate(f);
    await assert.rejects(assertBnmsOctoberPreparation(f), /CLEARANCE_REQUIRED/);
  }
});
test('beta/pilot accept only the bank-validation throttle as proof the legacy writer stopped early', async () => {
  const pause = 'HTTP 429: {"ErrorNumber":429,"Message":"Shared Xero rate-limit pause"}';
  for (const error of [null, 'timeout', `[Xero alpha-exact-contact] ${pause}`,
    '[Xero alpha-exact-contact] HTTP 429 (non-JSON response): ', `[Xero invoice-create] ${pause}`,
    `[Xero contact-search] ${pause}`, `${BETA_ERRORS[1]} `]) {
    const f = betaFixture(); f.row.snapshot.evidence.payment.accounting_sync_error = error;
    assert.throws(() => bnmsOctoberRecovery(f.row), /LEGACY_WRITE_REQUIRES_REVIEW/);
  }
  for (const error of BETA_ERRORS) {
    const f = betaFixture(); f.row.snapshot.evidence.payment.accounting_sync_error = error;
    assert.ok(await assertBnmsOctoberPreparation(f));
  }
});
test('beta/pilot with an existing invoice, a prior claim or a different owner never post', async () => {
  const withInvoice = betaFixture(); withInvoice.row.snapshot.existingInvoice = { id: 'x' };
  assert.throws(() => bnmsOctoberRecovery(withInvoice.row), /OUT_OF_SCOPE/);
  const prior = betaFixture(); prior.setOperation({ invoice_id: null });
  await assert.rejects(assertBnmsOctoberPreparation(prior), /PRIOR_OPERATION/);
  const other = betaFixture(); other.setOperation({ request_identity: { queueRequestId: 'other' } });
  await assert.rejects(runBnmsOctoberInvoice(other), /OWNER_MISMATCH/);
  assert.deepEqual(other.calls, ['binding']);
});
test('beta uncertain provider write is discovered, never posted twice', async () => {
  const f = betaFixture();
  f.adapter.createInvoice = async () => { f.calls.push('post'); throw new Error('timeout'); };
  await assert.rejects(runBnmsOctoberInvoice(f), /timeout/);
  f.calls.length = 0;
  assert.equal((await runBnmsOctoberInvoice({ ...f, discover: true })).outcome, 'found');
  assert.deepEqual(f.calls, ['binding', 'discover', 'bnms_beta_link_invoice']);
});
test('alpha/manual still require their own plan binding', () => {
  const { row } = fixture(); delete row.snapshot.evidence.ddAccountingMigration.planId;
  assert.throws(() => bnmsOctoberRecovery(row), /OUT_OF_SCOPE/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { enqueueAccountingRequest, processAccountingRequest, reconcileAccountingRequests, validAccountingRequestSnapshot,
  accountingRetryAfterSeconds, AccountingRequestQueueError } from './accountingRequestQueue.js';

test('a refused request budget is safe to retry before provider transport starts', () => {
  const error=new AccountingRequestQueueError('ACCOUNTING_QUEUE_REQUEST_BUDGET_EXHAUSTED');
  assert.equal(error.retry,true);
  assert.equal(error.definitelyNotWritten,true);
  assert.notEqual(new AccountingRequestQueueError('UNEXPECTED_FAILURE').definitelyNotWritten,true);
});

const snapshot = { version: 1, invoice: { amount: 100 }, payment: { amount: 100 }, linkage: { sourceId: 's1' } };
function fixture(overrides = {}) {
  let row = { id: 'request', tenant_id: 'tenant', provider: 'xero', connection_id: 'connection',
    company_id: 'company', source_type: 'booking', source_id: 'source', snapshot: structuredClone(snapshot),
    invoice_status: 'pending', payment_status: 'pending', link_status: 'pending',
    lease_token: 'lease', attempts: 1, ...overrides };
  const calls = [];
  const db = { async rpc(name, args) {
    calls.push([name, args]);
    if (name.endsWith('_guard')) return { data: true };
    if (name.endsWith('_prepare')) {
      row.preparation_status = 'done';
      row.resolved_snapshot = structuredClone(args.p_snapshot);
      if (row.operation === 'payment') row.invoice_result = structuredClone(args.p_snapshot.existingInvoice);
    }
    if (name.endsWith('_checkpoint')) {
      row[`${args.p_stage}_status`] = args.p_status;
      if (args.p_status === 'done') row[`${args.p_stage}_result`] = args.p_result;
      if (args.p_unverified_id) row[`${args.p_stage}_unverified_id`] = args.p_unverified_id;
    }
    if (name.endsWith('_finish')) row.state = args.p_state;
    return { data: structuredClone(row) };
  } };
  const writes = [];
  const adapter = {
    assertBinding: async () => {},
    createInvoice: async r => { writes.push('invoice'); assert.equal(r.snapshot.invoice.amount, 100); return { id: 'inv' }; },
    createPayment: async r => { writes.push('payment'); assert.equal(r.invoice_result.id, 'inv'); return { id: 'pay' }; },
    linkSource: async r => { writes.push('link'); assert.equal(r.payment_result.id, 'pay'); return { linked: true }; },
  };
  return { db, calls, writes, adapter, run: () => processAccountingRequest({ db, requestId: 'request', adapters: async () => adapter }) };
}
test('independent stages persist write intent before calls and evidence before subsequent stages', async () => {
  const f = fixture();
  assert.equal((await f.run()).state, 'complete');
  assert.deepEqual(f.writes, ['invoice', 'payment', 'link']);
  assert.deepEqual(f.calls.filter(([name]) => name.endsWith('checkpoint')).map(([, a]) => [a.p_stage, a.p_status]),
    [['invoice', 'writing'], ['invoice', 'done'], ['payment', 'writing'], ['payment', 'done'], ['link', 'writing'], ['link', 'done']]);
});
test('unknown POST including 429 is never blindly repeated; cooldown forwarded', async () => {
  const f = fixture();
  f.adapter.createInvoice = async () => { throw Object.assign(new Error('private provider response'), { status: 429, retryAfter: '120' }); };
  assert.equal((await f.run()).state, 'unknown');
  const finish = f.calls.at(-1)[1];
  assert.equal(finish.p_cooldown_seconds, 0); // Xero embargo belongs to shared transport.
  assert.equal(finish.p_error.includes('private'), false);
  await f.run();
  assert.deepEqual(f.writes, []);
});
test('unknown discovery uniquely proves invoice then resumes payment, not invoice creation', async () => {
  const f = fixture({ invoice_status: 'unknown' });
  f.adapter.discoverInvoice = async () => ({ outcome: 'found', result: { id: 'inv' } });
  assert.equal((await f.run()).state, 'complete');
  assert.deepEqual(f.writes, ['payment', 'link']);
});
test('POST-issued ID from a failed readback is kept as location evidence, never as a result', async () => {
  const f = fixture();
  f.adapter.createInvoice = async () => { throw Object.assign(new Error('readback timeout'),
    { definitelyNotWritten: false, ambiguous: true, createdId: 'inv' }); };
  assert.equal((await f.run()).state, 'unknown');
  const unknown = f.calls.find(([, a]) => a?.p_status === 'unknown')[1];
  assert.equal(unknown.p_unverified_id, 'inv');
  assert.equal(unknown.p_result, null);
  let seen;
  f.adapter.discoverInvoice = async r => { seen = r.invoice_unverified_id; return { outcome: 'found', result: { id: 'inv' } }; };
  assert.equal((await f.run()).state, 'complete');
  assert.equal(seen, 'inv', 'discovery receives the persisted location');
  assert.deepEqual(f.writes, ['payment', 'link'], 'invoice never recreated');
});
test('safe no-write failures and missing IDs never send location evidence; refusal falls back', async () => {
  for (const error of [{ definitelyNotWritten: true, createdId: 'inv' }, { createdId: '' }, {}]) {
    const f = fixture();
    f.adapter.createInvoice = async () => { throw Object.assign(new Error('x'), error); };
    await f.run();
    assert.equal(f.calls.some(([, a]) => a && 'p_unverified_id' in a), false);
  }
  const f = fixture();
  const original = f.db.rpc;
  f.db.rpc = async (name, args) => args?.p_unverified_id ? { error: { code: 'PGRST202' } } : original(name, args);
  f.adapter.createInvoice = async () => { throw Object.assign(new Error('x'), { createdId: 'inv' }); };
  assert.equal((await f.run()).state, 'unknown');
  assert.ok(f.calls.some(([, a]) => a?.p_status === 'unknown' && !('p_unverified_id' in a)));
});
test('link failure retries link only; completed financial stages remain durable', async () => {
  const f = fixture({ invoice_status: 'done', invoice_result: { id: 'inv' },
    payment_status: 'done', payment_result: { id: 'pay' } });
  f.adapter.linkSource = async () => { throw new Error('DB down'); };
  assert.equal((await f.run()).state, 'retry');
  assert.deepEqual(f.writes, []);
  assert.equal(f.calls.find(([, a]) => a?.p_stage === 'link' && a?.p_status === 'pending') != null, true);
});
test('binding mismatch quarantines before write; positive no-write errors can retry', async () => {
  const f = fixture();
  f.adapter.assertBinding = async () => { throw new Error('switched'); };
  assert.equal((await f.run()).state, 'review');
  assert.deepEqual(f.writes, []);
  f.adapter.assertBinding = async () => {};
  f.adapter.createInvoice = async () => { throw Object.assign(new Error(), { definitelyNotWritten: true }); };
  assert.equal((await f.run()).state, 'retry');
});
test('post-success checkpoint failure propagates, never converted to safe provider retry', async () => {
  const f = fixture();
  const original = f.db.rpc;
  f.db.rpc = async (name, args) => args?.p_status === 'done' ? { error: { code: 'down' } } : original(name, args);
  await assert.rejects(f.run(), /PERSISTENCE_CHECKPOINT/);
  assert.deepEqual(f.writes, ['invoice']);
  assert.equal(f.calls.some(([name]) => name.endsWith('finish')), false);
});
test('core beforeRequest guard rejects mutated identity and limits request budget', async () => {
  const f = fixture();
  let control;
  await processAccountingRequest({ db: f.db, requestId: 'request', adapters: async (row, controls) => {
    control = controls;
    await assert.rejects(controls.beforeRequest({ ...row, company_id: 'other' }), /BINDING_CHANGED/);
    await assert.rejects(controls.beforeRequest({ ...row, snapshot: { ...row.snapshot, invoice: { amount: 1 } } }), /AUTHORITY_CHANGED/);
    for (let i = 0; i < 38; i++) await controls.beforeRequest(row, { kind: 'binding', method: 'GET' });
    await assert.rejects(controls.beforeRequest(row), /BUDGET_EXHAUSTED/);
    return f.adapter;
  } });
  assert.ok(control.deadlineAt);
});
test('enqueue validates authority and migration missing fails closed', async () => {
  assert.equal(validAccountingRequestSnapshot(snapshot), true);
  assert.equal(validAccountingRequestSnapshot({ ...snapshot, payment: undefined }), false);
  assert.equal(validAccountingRequestSnapshot({ ...snapshot, linkage: {} }), false);
  await assert.rejects(enqueueAccountingRequest({
    db: { rpc: async () => ({ error: { code: 'PGRST202' } }) },
    tenantId: '00000000-0000-4000-8000-000000000001', provider: 'quickbooks',
    connectionId: 'c', companyId: 'qbo', sourceType: 'membership', sourceId: 's', snapshot,
  }), /PERSISTENCE_ENQUEUE/);
});
test('Retry-After supports HTTP date and bounded seconds', () => {
  assert.equal(accountingRetryAfterSeconds('120'), 120);
  assert.equal(accountingRetryAfterSeconds('Wed, 01 Jan 2025 00:02:00 GMT', Date.parse('2025-01-01T00:00:00Z')), 120);
  assert.equal(accountingRetryAfterSeconds('bad'), 60);
  assert.equal(accountingRetryAfterSeconds('99999999'), 99999999);
  assert.equal(accountingRetryAfterSeconds('999999999999999999999'), -1);
  assert.equal(accountingRetryAfterSeconds('9'.repeat(500)), -1);
});
test('long provider embargo is preserved independently from bounded retry scheduling', async () => {
  for (const [header, cooldown] of [['99999999', 99999999], ['999999999999999999999', -1]]) {
    const f = fixture();
    f.adapter.createInvoice = async () => { throw Object.assign(new Error(), { status: 429, retryAfter: header }); };
    await f.run();
    const finish = f.calls.at(-1)[1];
    assert.equal(finish.p_cooldown_seconds, 0); // Never broaden to unrelated apps.
    assert.ok(finish.p_retry_seconds <= 604800);
  }
});
test('batch rows share one absolute deadline and guard returns only remaining timeout', async () => {
  const originalNow = Date.now;
  let now = 100000;
  Date.now = () => now;
  try {
    const f = fixture();
    const deadlines = [];
    await reconcileAccountingRequests({ db: f.db, limit: 2, adapters: async (row, controls) => {
      deadlines.push(controls.deadlineAt);
      now += 10000;
      const budget = await controls.beforeRequest(row, { kind: 'binding', method: 'GET' });
      assert.equal(budget.deadlineAt, 140000);
      assert.equal(budget.timeoutMs, Math.min(30000, 140000 - now));
      return f.adapter;
    } });
    assert.deepEqual(deadlines, [140000, 140000]);
  } finally { Date.now = originalNow; }
});
test('expired standalone budget cannot start another financial stage', async () => {
  const f = fixture();
  const row = await processAccountingRequest({ db: f.db, requestId: 'request', deadlineAt: Date.now() - 1,
    adapters: async () => f.adapter });
  assert.equal(row.state, 'retry');
  assert.deepEqual(f.writes, []);
});
test('rate limits during binding/auth preserve company cooldown and existing unknown state', async () => {
  const f = fixture({ invoice_status: 'unknown' });
  f.adapter.assertBinding = async () => { throw Object.assign(new Error(), { status: 429, retryAfter: '90' }); };
  assert.equal((await f.run()).state, 'unknown');
  assert.equal(f.calls.at(-1)[1].p_cooldown_seconds, 0);
  assert.deepEqual(f.writes, []);
});

test('both providers preserve original preparation evidence and skip prelinked invoice on retry', async () => {
  for (const provider of ['xero', 'quickbooks']) {
    const original = { ...snapshot, preparation: true, existingInvoice: { id: 'inv' } };
    const resolved = { ...original, preparation: false, payment: { envelope: { payload: { Total: 100 } } },
      existingInvoice: { id: 'inv', verified: true } };
    const f = fixture({ provider, operation: 'payment', snapshot: original, preparation_status: 'pending',
      invoice_status: 'done', invoice_result: { id: 'inv' } });
    delete f.adapter.createInvoice;
    let preparations = 0;
    f.adapter.prepare = async row => {
      assert.deepEqual(row.snapshot, original);
      if (++preparations === 1) throw Object.assign(new Error('tax/contact limited'), { status: 429, retryAfter: 95 });
      return resolved;
    };
    assert.equal((await f.run()).state, 'retry');
    assert.equal(f.calls.at(-1)[1].p_cooldown_seconds, provider === 'xero' ? 0 : 95);
    assert.deepEqual(f.writes, []);
    const payment = f.adapter.createPayment;
    let payments = 0;
    f.adapter.createPayment = async row => {
      assert.deepEqual(row.snapshot, original);
      assert.deepEqual(row.resolved_snapshot, resolved);
      assert.equal(row.invoice_result.verified, true);
      if (++payments === 1) throw Object.assign(new Error('payment limited'), {
        status: 429, retryAfter: 120, definitelyNotWritten: true,
      });
      return payment(row);
    };
    assert.equal((await f.run()).state, 'retry');
    assert.equal((await f.run()).state, 'complete');
    assert.equal(preparations, 2, 'prepared snapshot is not rebuilt on payment retry');
    assert.deepEqual(f.writes, ['payment', 'link']);
    assert.equal(f.calls.some(([, args]) => args?.p_stage === 'invoice'), false);
  }
});

test('prepared authority is guarded independently of immutable original evidence', async () => {
  const resolved = { ...snapshot, invoice: { amount: 100, resolved: true } };
  const f = fixture({ resolved_snapshot: resolved, preparation_status: 'done' });
  await processAccountingRequest({ db: f.db, requestId: 'request', adapters: async (row, controls) => {
    await assert.rejects(controls.beforeRequest({ ...row, resolved_snapshot: snapshot }), /AUTHORITY_CHANGED/);
    await assert.rejects(controls.beforeRequest({ ...row, snapshot: resolved }), /AUTHORITY_CHANGED/);
    return f.adapter;
  } });
});

test('preparation persistence failure never starts a financial write', async () => {
  const f = fixture({ snapshot: { ...snapshot, preparation: true }, preparation_status: 'pending' });
  f.adapter.prepare = async () => snapshot;
  const rpc = f.db.rpc;
  f.db.rpc = async (name, args) => name.endsWith('_prepare') ? { error: { code: 'down' } } : rpc(name, args);
  await assert.rejects(f.run(), /PERSISTENCE_PREPARE/);
  assert.deepEqual(f.writes, []);
});

test('Xero and QBO retry exact resolved financial stages after direct throttle rejection only', async () => {
  for (const provider of ['xero', 'quickbooks']) {
    for (const stage of ['invoice', 'payment']) {
      const f = fixture({ provider, preparation_status: 'pending', snapshot: { ...snapshot, preparation: true } });
      const resolved = { ...snapshot, invoice: { amount: 100, operationKey: 'original-invoice-key' },
        payment: { amount: 100, operationKey: 'original-payment-key' } };
      let preparations = 0, throttles = 0;
      f.adapter.prepare = async () => { preparations++; return structuredClone(resolved); };
      const method = stage === 'invoice' ? 'createInvoice' : 'createPayment';
      const originalMethod = f.adapter[method];
      f.adapter[method] = async row => {
        assert.deepEqual(row.resolved_snapshot, resolved);
        if (++throttles === 1) throw Object.assign(new Error(), {
          status: 429, retryAfter: 60, definitelyNotWritten: true,
        });
        return originalMethod(row);
      };
      assert.equal((await f.run()).state, 'retry');
      assert.equal((await f.run()).state, 'complete');
      assert.equal(preparations, 1);
      assert.deepEqual(f.writes, ['invoice', 'payment', 'link']);
    }
  }
});
// Deadline tests: an invoice POST must leave room for its exact-ID readback.
function withClock(fn) {
  const originalNow = Date.now;
  const clock = { now: 1_000_000 };
  Date.now = () => clock.now;
  return Promise.resolve().then(() => fn(clock)).finally(() => { Date.now = originalNow; });
}
function fencedAdapter(f, clock, { startMs = 0, postMs = 0, readMs = 0, beforePostMs = 0 } = {}) {
  const seen = [];
  const adapters = async (initial, controls) => (clock.now += startMs, {
    ...f.adapter,
    createInvoice: async r => {
      clock.now += beforePostMs; // e.g. token refresh / contact lookup
      const budget = await controls.beforeRequest(r, { kind: 'invoice', method: 'POST' });
      seen.push(['POST', budget.timeoutMs]);
      f.writes.push('invoice');
      clock.now += Math.min(postMs, budget.timeoutMs);
      const read = await controls.beforeRequest(r, { kind: 'invoice', method: 'GET' });
      seen.push(['GET', read.timeoutMs]);
      clock.now += readMs;
      return { id: 'inv' };
    },
  });
  return { adapters, seen };
}

test('slow cold start refuses the invoice POST before any write; request stays safely retryable', () => withClock(async clock => {
  const f = fixture();
  const row = await processAccountingRequest({ db: f.db, requestId: 'request', adapters: async () => {
    clock.now += 30_000; // cold import + binding + token refresh
    return f.adapter;
  } });
  assert.equal(row.state, 'retry');
  assert.deepEqual(f.writes, []);
  assert.equal(f.calls.some(([, a]) => a?.p_status === 'writing'), false);
  assert.equal(f.calls.at(-1)[1].p_error, 'ACCOUNTING_QUEUE_BATCH_BUDGET_EXHAUSTED');
}));

test('slowness inside the invoice stage refuses the POST itself as definitely not written', () => withClock(async clock => {
  const f = fixture();
  const { adapters } = fencedAdapter(f, clock, { startMs: 20_000, beforePostMs: 8_000 });
  const row = await processAccountingRequest({ db: f.db, requestId: 'request', adapters });
  assert.equal(row.state, 'retry');
  assert.deepEqual(f.writes, []);
  assert.equal(row.invoice_status, 'pending');
  assert.notEqual(f.calls.at(-1)[1].p_error.startsWith('ACCOUNTING_WRITE_OUTCOME_UNKNOWN'), true);
  // The guard RPC was never asked to fence a POST.
  assert.equal(f.calls.some(([name, a]) => name.endsWith('_guard') && a.p_stage === 'invoice'), false);
}));

test('a POST completing near the deadline still leaves time for readback; no unknown outcome', () => withClock(async clock => {
  const f = fixture();
  f.adapter.createPayment = async () => { f.writes.push('payment'); return { id: 'pay' }; };
  f.adapter.linkSource = async () => { f.writes.push('link'); return { linked: true }; };
  const start = clock.now;
  // 24s left after a slow start: just above the write threshold.
  const { adapters, seen } = fencedAdapter(f, clock, { startMs: 21_000, postMs: 60_000, readMs: 2_000 });
  const row = await processAccountingRequest({ db: f.db, requestId: 'request', adapters });
  const [[, postTimeout], [, readTimeout]] = seen;
  assert.equal(postTimeout, 45_000 - 21_000 - 12_000); // POST aborts before eating the readback reserve
  assert.equal(readTimeout, 12_000);
  assert.ok(clock.now - start < 45_000);
  assert.equal(row.invoice_status, 'done');
  assert.equal(f.calls.some(([, a]) => a?.p_stage === 'invoice' && a?.p_status === 'unknown'), false);
  // The payment stage is deferred to a separate run instead of risking its own unknown.
  assert.equal(row.state, 'retry');
  assert.deepEqual(f.writes, ['invoice']);
}));

test('discovery of an earlier unknown write is not blocked by the write threshold', () => withClock(async clock => {
  const f = fixture({ invoice_status: 'unknown' });
  f.adapter.discoverInvoice = async () => ({ outcome: 'found', result: { id: 'inv' } });
  const row = await processAccountingRequest({ db: f.db, requestId: 'request',
    adapters: async () => { clock.now += 40_000; return f.adapter; } });
  assert.equal(row.invoice_status, 'done');
  assert.equal(row.state, 'retry'); // payment write deferred, never journalled
  assert.deepEqual(f.writes, []);
}));

test('batch stops claiming once a financial write could no longer start', () => withClock(async clock => {
  const f = fixture();
  const claims = () => f.calls.filter(([name]) => name.endsWith('_claim')).length;
  // First row consumes 21s: 19s left is below the 20s write-start minimum.
  let first = true;
  const results = await reconcileAccountingRequests({ db: f.db, limit: 5, adapters: async () => {
    if (first) { first = false; clock.now += 21_000; }
    return f.adapter;
  } });
  assert.equal(results.length, 1);
  assert.equal(claims(), 1);
}));

test('batch still claims while exactly the write-start minimum remains', () => withClock(async clock => {
  const f = fixture();
  const results = await reconcileAccountingRequests({ db: f.db, limit: 5, adapters: async () => {
    clock.now += 20_000; // 20s left after the first row; none after the second
    return f.adapter;
  } });
  assert.equal(results.length, 2);
  assert.equal(f.calls.filter(([name]) => name.endsWith('_claim')).length, 2);
}));

test('link-only retry completes without external binding check when invoice is already done', async () => {
  const f = fixture({
    preparation_status: 'done',
    invoice_status: 'done',
    invoice_result: { id: 'inv-1', invoiceNumber: 'INV-100' },
    payment_status: 'skipped',
    link_status: 'pending',
  });
  let bindingChecked = false;
  f.adapter.assertBinding = async () => { bindingChecked = true; throw new Error('provider disconnected'); };
  f.adapter.linkSource = async () => { f.writes.push('link'); return { linked: true }; };
  const result = await f.run();
  assert.equal(result.state, 'complete');
  assert.equal(bindingChecked, false);
  assert.deepEqual(f.writes, ['link']);
});

test('link stage preserves safe FORM_INVOICE error codes in last_error', async () => {
  const f = fixture({
    preparation_status: 'done',
    invoice_status: 'done',
    invoice_result: { id: 'inv-1' },
    payment_status: 'skipped',
    link_status: 'pending',
  });
  f.adapter.linkSource = async () => {
    const err = new Error('Conflict');
    err.code = 'FORM_INVOICE_LINK_CONFLICT';
    err.permanent = true;
    throw err;
  };
  const result = await f.run();
  assert.equal(result.state, 'review');
  const finishCall = f.calls.find(([name]) => name.endsWith('_finish'));
  assert.equal(finishCall?.[1]?.p_error, 'FORM_INVOICE_LINK_CONFLICT');
});

test('transient preparation timeouts and transport errors schedule retry with capped backoff', async () => {
  const cases = [
    { error: Object.assign(new Error('Form accounting provider transport timed out'), { code: 'ACCOUNTING_TRANSPORT_TIMEOUT' }),
      attempts: 1, expectedDelay: 60, expectedReason: 'ACCOUNTING_PREPARATION_NOT_COMPLETED:ACCOUNTING_TRANSPORT_TIMEOUT' },
    { error: Object.assign(new Error('Accounting provider request failed: TIMEOUT'), { code: 'TIMEOUT' }),
      attempts: 3, expectedDelay: 240, expectedReason: 'ACCOUNTING_PREPARATION_NOT_COMPLETED:TIMEOUT' },
    { error: Object.assign(new Error('Accounting provider request failed: TRANSPORT_FAILURE'), { code: 'TRANSPORT_FAILURE' }),
      attempts: 9, expectedDelay: 3600, expectedReason: 'ACCOUNTING_PREPARATION_NOT_COMPLETED:TRANSPORT_FAILURE' },
    { error: Object.assign(new Error('ACCOUNTING_QUEUE_PREPARATION_PROVIDER_FAILED'), { status: 503 }),
      attempts: 2, expectedDelay: 120, expectedReason: 'ACCOUNTING_PREPARATION_NOT_COMPLETED:ACCOUNTING_QUEUE_PREPARATION_PROVIDER_FAILED' },
  ];
  for (const { error, attempts, expectedDelay, expectedReason } of cases) {
    const f = fixture({ preparation_status: 'pending', snapshot: { ...snapshot, preparation: true }, attempts });
    f.adapter.prepare = async () => { throw error; };
    const result = await f.run();
    assert.equal(result.state, 'retry');
    assert.equal(result.preparation_status, 'pending');
    assert.deepEqual(f.writes, []);
    assert.equal(f.calls.some(([name]) => name.endsWith('_prepare')), false);
    const finish = f.calls.at(-1)[1];
    assert.equal(finish.p_state, 'retry');
    assert.equal(finish.p_error, expectedReason);
    assert.equal(finish.p_retry_seconds, expectedDelay);
    assert.equal(finish.p_cooldown_seconds, 0);
  }
});

test('permanent and unrecognized preparation errors still quarantine to review', async () => {
  const cases = [
    { error: Object.assign(new Error('XERO_CONTACT_IDENTITY_REVIEW_REQUIRED'), { code: 'XERO_CONTACT_IDENTITY_REVIEW_REQUIRED', permanent: true }),
      expectedReason: 'ACCOUNTING_PREPARATION_NOT_COMPLETED:XERO_CONTACT_IDENTITY_REVIEW_REQUIRED' },
    { error: Object.assign(new Error('QUOTE_ACCOUNTING_EXISTING_INVOICE_REQUIRES_REVIEW'), { code: 'QUOTE_ACCOUNTING_EXISTING_INVOICE_REQUIRES_REVIEW', permanent: true }),
      expectedReason: 'ACCOUNTING_PREPARATION_NOT_COMPLETED:QUOTE_ACCOUNTING_EXISTING_INVOICE_REQUIRES_REVIEW' },
    { error: Object.assign(new Error('MEMBERSHIP_ORGANIZATION_AUTHORITY_MISMATCH'), { code: 'MEMBERSHIP_ORGANIZATION_AUTHORITY_MISMATCH', permanent: true }),
      expectedReason: 'ACCOUNTING_PREPARATION_NOT_COMPLETED:MEMBERSHIP_ORGANIZATION_AUTHORITY_MISMATCH' },
    { error: Object.assign(new Error('ACCOUNTING_QUEUE_PREPARATION_PROVIDER_FAILED'), { status: 400 }),
      expectedReason: 'ACCOUNTING_PREPARATION_NOT_COMPLETED:ACCOUNTING_QUEUE_PREPARATION_PROVIDER_FAILED' },
    { error: new Error('Unexpected preparation validation failure'),
      expectedReason: 'ACCOUNTING_PREPARATION_NOT_COMPLETED' },
    { error: Object.assign(new Error('Permanent timeout override'), { code: 'TIMEOUT', permanent: true }),
      expectedReason: 'ACCOUNTING_PREPARATION_NOT_COMPLETED:TIMEOUT' },
  ];
  for (const { error, expectedReason } of cases) {
    const f = fixture({ preparation_status: 'pending', snapshot: { ...snapshot, preparation: true } });
    f.adapter.prepare = async () => { throw error; };
    const result = await f.run();
    assert.equal(result.state, 'review');
    assert.equal(result.preparation_status, 'pending');
    assert.deepEqual(f.writes, []);
    const finish = f.calls.at(-1)[1];
    assert.equal(finish.p_state, 'review');
    assert.equal(finish.p_error, expectedReason);
  }
});

test('financial write timeouts still become unknown rather than retry', async () => {
  for (const code of ['ACCOUNTING_TRANSPORT_TIMEOUT', 'TIMEOUT', 'TRANSPORT_FAILURE']) {
    const f = fixture({ preparation_status: 'done' });
    f.adapter.createInvoice = async () => { throw Object.assign(new Error(code), { code }); };
    const result = await f.run();
    assert.equal(result.state, 'unknown');
    assert.equal(result.invoice_status, 'unknown');
  }
});

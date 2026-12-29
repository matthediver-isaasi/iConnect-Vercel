import test from 'node:test';
import assert from 'node:assert/strict';
import { runMembershipRenewals, renewalOutcome, withRenewalReadDeadline } from './membershipRenewalRunner.js';
import { renewalRows, assertRenewalBudget, RenewalBudgetExceeded } from './membershipRenewalBudget.js';

const clone = value => structuredClone(value);
const tenant = (id = 'a', hour = 6) => ({ tenant_id: id, scheduled_hour: hour });
const complete = () => ({ complete: true, examined: 0, enforced: 0, cursor: null });

// In-memory RPC boundaries clone payloads, just as JSON transport does. No
// application/database/provider module is imported by this suite.
function database({ tenants = [tenant()], initialState = {}, cap = 200, busy = false,
  claimError = null, discoveryError = null, logError = null, releaseError = null,
  saveError = null, onWrite = async () => {}, onRead = async () => {},
} = {}) {
  let state = clone(initialState);
  const writes = [];
  const pages = [];
  const db = {
    get state() { return clone(state); },
    writes, pages,
    rpc(name, args) {
      if (name === 'claim_membership_renewal_cron') {
        return Promise.resolve({ data: { claimed: !busy, state: clone(state) }, error: claimError });
      }
      if (name === 'membership_renewal_cron_tenants_with_events') {
        return {
          order(column) { assert.equal(column, 'tenant_id'); return this; },
          async range(start, end) {
            await onRead();
            pages.push([start, end]);
            return { data: tenants.slice(start, Math.min(end + 1, start + cap)), error: discoveryError };
          },
        };
      }
      assert.equal(name, 'save_membership_renewal_cron');
      const saved = clone(args);
      return (async () => {
        await onWrite();
        writes.push({ type: 'save', ...saved });
        const error = args.p_release ? releaseError : saveError;
        if (!error) state = clone(saved.p_state);
        return { data: error ? null : { saved: true }, error };
      })();
    },
    from(table) {
      assert.equal(table, 'scheduled_task_log');
      return {
        async insert(row) {
          await onWrite();
          writes.push({ type: 'log', row: clone(row) });
          return { data: null, error: logError };
        },
      };
    },
  };
  return db;
}

function harness(options = {}) {
  let time = Date.parse(options.at || '2026-09-18T06:00:00Z');
  const events = [];
  const db = options.db || database();
  const run = overrides => runMembershipRenewals({
    db, clock: () => time, owner: 'test-owner',
    logger: { log: text => events.push(JSON.parse(text)) },
    pause: async () => {},
    expiry: async () => complete(),
    stages: [],
    ...options,
    ...overrides,
  });
  return { db, events, run, advance(ms) { time += ms; }, setTime(value) { time = Date.parse(value); } };
}

function rowsQuery(rows, cap = 100) {
  const calls = [];
  const factory = () => {
    let after = null;
    let key = null;
    let limit = 100;
    const query = {
      order(column) { key = column; return this; },
      limit(value) { limit = value; return this; },
      gt(column, value) { assert.equal(column, key); after = value; return this; },
      then(resolve, reject) {
        calls.push(after);
        return Promise.resolve({
          data: rows.filter(row => !after || row[key] > after).slice(0, Math.min(cap, limit)),
          error: null,
        }).then(resolve, reject);
      },
    };
    return query;
  };
  return { factory, calls };
}

test('unresolved role events gate global and tenant health across resets and deferred slices', async () => {
  const tenants = [{ ...tenant(), unresolved_role_events: 2 }];
  for (const initialState of [{}, { tenants: { a: tenants[0] }, expiry: {} }]) {
    const h = harness({ db: database({ tenants, initialState }) });
    for (let i = 0; i < 2; i++) {
      const result = await h.run({ limits: { workMs: 0 } });
      assert.equal(result.healthy, false);
      assert.equal(result.outcome, 'needs_review');
      assert.equal(result.reviewCount, 2);
      const logs = h.db.writes.filter(w => w.type === 'log').at(-1).row;
      assert.equal(logs[0].status, 'partial');
      assert.equal(JSON.parse(logs[0].details).unresolvedRoleEvents, 2);
    }
  }
});

test('completed role-event drain clears discovery count only after durable observation', async () => {
  const tenants = [{ ...tenant(), unresolved_role_events: 1 }];
  const h = harness({ db: database({ tenants }) });
  const result = await h.run({ expiry: async (_db,_tenant,_results,_now,control) => {
    await control.roleEventsObserved(0);
    return complete();
  } });
  assert.equal(result.healthy, true);
  assert.equal(result.reviewCount, 0);
  assert.equal(h.db.state.tenants.a.unresolved_role_events, 0);
});

test('hourly expiry is independent of billing hours; due billing precedes expiry', async () => {
  const db = database({ tenants: [tenant('a', 6), tenant('b', 9)] });
  const h = harness({ db });
  const calls = [];
  const result = await h.run({
    pause: async () => { calls.push('pause'); },
    stages: [['activation', async id => { calls.push(`activation:${id}`); }],
      ['invoices', async id => { calls.push(`invoices:${id}`); }]],
    expiry: async (_, id) => { calls.push(`expiry:${id}`); return complete(); },
  });
  assert.deepEqual(calls, ['pause', 'activation:a', 'invoices:a', 'expiry:a', 'expiry:b']);
  assert.equal(result.outcome, 'completed');
  assert.equal(result.healthy, true);
  assert.equal(db.state.billing.a.done, true);
  assert.equal(db.state.billing.b, undefined);
  const starts = h.events.filter(e => e.event === 'start').map(e => e.stage);
  assert.ok(starts.includes('configuration-discovery'));
  assert.ok(starts.includes('finalization'));
});

test('after-hour catchup registers today once and resets only on next due day', async () => {
  const h = harness({ at: '2026-09-18T10:00:00Z' });
  let billings = 0;
  const stages = [['invoices', async () => { billings++; }]];
  await h.run({ stages });
  await h.run({ stages });
  assert.equal(billings, 1);
  assert.equal(h.db.state.billing.a.date, '2026-09-18');
  h.setTime('2026-09-19T05:00:00Z');
  await h.run({ stages });
  assert.equal(billings, 1);
  h.setTime('2026-09-19T07:00:00Z');
  await h.run({ stages });
  assert.equal(billings, 2);
  assert.equal(h.db.state.billing.a.date, '2026-09-19');
});

test('durable expiry review gates later invocations past the row until explicit revalidation resolves it', async () => {
  const h = harness();
  const first = await h.run({ expiry: async (_db, _tenantId, results, _now, control) => {
    await control.reviewRequired('history-review');
    results.errors++;
    await control.checkpoint({ historyType: 'member', afterId: 'history-review' });
    return { complete: false, examined: 1, enforced: 0,
      cursor: { historyType: 'member', afterId: 'history-review' } };
  } });
  assert.equal(first.healthy, false);
  assert.deepEqual(h.db.state.expiry.a.reviewHistoryIds, ['history-review']);
  const reviewSaved = h.db.writes.findIndex(write =>
    write.type === 'save' && write.p_state.expiry.a?.reviewHistoryIds?.length);
  const cursorSaved = h.db.writes.findIndex(write =>
    write.type === 'save' && write.p_state.expiry.a?.cursor?.afterId === 'history-review');
  assert.ok(reviewSaved >= 0 && reviewSaved < cursorSaved);
  const second = await h.run({ expiry: async (_db, _tenantId, _results, _now, control) => {
    assert.equal(control.cursor.afterId, 'history-review');
    assert.deepEqual(control.reviewHistoryIds, ['history-review']);
    // Later valid records can complete, without revisiting the original row.
    return { ...complete(), examined: 3, enforced: 2 };
  } });
  assert.equal(second.outcome, 'needs_review');
  assert.equal(second.workerAvailable, true);
  assert.equal(second.healthy, false);
  assert.deepEqual(second.details.find(row => row.code === 'unresolved_expiry_policy_review').historyIds,
    ['history-review']);
  assert.equal(h.db.state.expiry.a.cursor, null);
  const untouched = await h.run({ limits: { workMs: 0 }, expiry: async () => assert.fail('No expiry budget') });
  assert.equal(untouched.healthy, false, 'unvisited tenant reviews still gate the heartbeat');
  const resolved = await h.run({ expiry: async (_db, _tenantId, _results, _now, control) => {
    assert.deepEqual(control.reviewHistoryIds, ['history-review']);
    await control.reviewResolved('history-review');
    return complete();
  } });
  assert.equal(resolved.healthy, true);
  assert.deepEqual(h.db.state.expiry.a.reviewHistoryIds, []);
});

test('organisation review fan-out progress persists separately from the traversal cursor and clears on resolution', async () => {
  const db = database({ initialState: { expiry: { a: { reviewHistoryIds: ['organisation:org-1'],
    cursor: { historyType: 'member', afterId: 'prior' } } } } });
  const h = harness({ db });
  await h.run({ expiry: async (_db, _tenantId, _results, _now, control) => {
    assert.deepEqual(control.reviewProgress, {});
    await control.reviewCheckpoint('organisation:org-1', 'm-10');
    return { complete: false, examined: 0, enforced: 0, cursor: control.cursor };
  } });
  assert.deepEqual(db.state.expiry.a.reviewProgress, { 'organisation:org-1': 'm-10' });
  assert.deepEqual(db.state.expiry.a.cursor, { historyType: 'member', afterId: 'prior' });
  await h.run({ expiry: async (_db, _tenantId, _results, _now, control) => {
    assert.deepEqual(control.reviewProgress, { 'organisation:org-1': 'm-10' });
    await control.reviewResolved('organisation:org-1');
    return complete();
  } });
  assert.deepEqual(db.state.expiry.a.reviewProgress, {});
  assert.deepEqual(db.state.expiry.a.reviewHistoryIds, []);
});

test('expiry review identity capacity fails closed before advancing the cursor', async () => {
  const ids = Array.from({ length: 100 }, (_, i) => `review-${i}`);
  const db = database({ initialState: { expiry: { a: { reviewHistoryIds: ids,
    cursor: { historyType: 'member', afterId: 'prior' } } } } });
  const h = harness({ db });
  const result = await h.run({ expiry: async (_db, _tenantId, _results, _now, control) => {
    await control.reviewRequired('overflow');
    assert.fail('Review overflow cannot advance the cursor');
  } });
  assert.equal(result.healthy, false);
  assert.equal(db.state.expiry.a.cursor.afterId, 'prior');
  assert.deepEqual(db.state.expiry.a.reviewHistoryIds, ids);
});

test('unfinished prior-day stage resumes before a new daily opportunity', async () => {
  const db = database({ initialState: {
    billing: { a: { date: '2026-09-17', stage: 1, cursor: 'old-row' } },
  } });
  const h = harness({ db });
  const seen = [];
  const stages = [['completed', async () => { assert.fail('Completed stage replayed'); }],
    ['resume', async (_, results) => { seen.push(results.__renewalControl.cursor); }]];
  await h.run({ stages });
  assert.deepEqual(seen, ['old-row']);
  assert.equal(db.state.billing.a.date, '2026-09-17');
  assert.equal(db.state.billing.a.done, true);
});

test('resuming a long-stalled billing day persists a reminder hold before any stage runs', async () => {
  // BNMS: the billing day stalled on 2026-09-18 reminders and resumes months later.
  const db = database({ initialState: {
    billing: { a: { date: '2026-09-18', stage: 1, cursor: { 'payment-links:member': 'row' } } },
  } });
  const h = harness({ db, at: '2026-12-04T07:00:00Z' });
  const seen = [];
  const stages = [['done', async () => assert.fail('Completed stage replayed')],
    ['reminders', async (_, results) => {
      assert.equal(db.state.reminderHolds.a.holdBefore, '2026-12-04', 'hold is durable before sending');
      seen.push(results.__renewalControl.reminderHoldBefore);
    }]];
  await h.run({ stages });
  assert.deepEqual(seen, ['2026-12-04']);
  assert.deepEqual(db.state.reminderHolds.a, { holdBefore: '2026-12-04', stalledBillingDate: '2026-09-18',
    recordedAt: '2026-12-04T07:00:00.000Z' });
  const log = JSON.parse(db.writes.filter(w => w.type === 'log').at(-1).row[0].details);
  assert.equal(log.reminderHold.holdBefore, '2026-12-04');

  // The hold persists into later normal days and is never auto-cleared.
  h.setTime('2026-12-05T07:00:00Z');
  seen.length = 0;
  await h.run({ stages: [['done', async () => {}], ['reminders', async (_, r) => seen.push(r.__renewalControl.reminderHoldBefore)]] });
  assert.deepEqual(seen, ['2026-12-04']);
  assert.equal(db.state.reminderHolds.a.holdBefore, '2026-12-04');
});

test('an ordinary late or next-day resume does not hold reminders', async () => {
  const db = database({ initialState: { billing: { a: { date: '2026-09-17', stage: 0, cursor: null } } } });
  const h = harness({ db });
  const seen = [];
  await h.run({ stages: [['reminders', async (_, results) => seen.push(results.__renewalControl.reminderHoldBefore)]] });
  assert.deepEqual(seen, [null]);
  assert.equal(db.state.reminderHolds, undefined);
});

test('a failed row remains under review while later rows finish without replaying earlier effects', async () => {
  const h = harness();
  const source = rowsQuery([{ id: '01' }, { id: '02' }, { id: '03' }], 1);
  const seen = [];
  let fail = true;
  let activations = 0;
  const stages = [
    ['activation', async () => { activations++; }],
    ['invoices', async (_, results) => {
      for await (const row of renewalRows(source.factory, {
        control: results.__renewalControl, results,
      })) {
        seen.push(row.id);
        if (fail && row.id === '02') {
          results.errors++;
          results.details.push({ tenantId: 'a', status: 'error', reason: 'provider rejected' });
        }
      }
    }],
  ];
  const first = await h.run({ stages });
  assert.equal(first.healthy, false);
  assert.equal(first.outcome, 'needs_review');
  assert.equal(h.db.state.billing.a.stage, 2);
  assert.equal(h.db.state.billing.a.cursor, null);
  assert.equal(h.db.state.billing.a.done, true);
  fail = false;
  const second = await h.run({ stages });
  assert.equal(second.healthy, false);
  assert.equal(second.workerAvailable, true);
  assert.equal(activations, 1);
  assert.deepEqual(seen, ['01', '02', '03']);
  assert.equal(h.db.state.billing.a.done, true);
  assert.equal(Object.keys(second).includes('__renewalControl'), false);
});

test('cooperative billing yield resumes its next row and leaves expiry its own time', async () => {
  const h = harness();
  const source = rowsQuery([{ id: '01' }, { id: '02' }]);
  const seen = [];
  let expiryCalls = 0;
  const stages = [['invoices', async (_, results) => {
    for await (const row of renewalRows(source.factory, {
      control: results.__renewalControl, results,
    })) {
      seen.push(row.id);
      h.advance(30_000);
    }
  }]];
  const expiry = async () => { expiryCalls++; return complete(); };
  const first = await h.run({ stages, expiry });
  assert.equal(first.outcome, 'deferred');
  assert.equal(first.healthy, true);
  assert.equal(first.errors, 0);
  assert.equal(h.db.state.billing.a.cursor, '01');
  assert.equal(expiryCalls, 1);
  await h.run({ stages, expiry });
  assert.deepEqual(seen, ['01', '02']);
  assert.equal(expiryCalls, 2);
});

test('billing and expiry rotate after exhausted tenants rather than starving later tenants', async () => {
  const h = harness({ db: database({ tenants: [tenant('a'), tenant('b'), tenant('c')] }) });
  const billed = [];
  const expired = [];
  const options = {
    stages: [['invoices', async (id, results) => {
      billed.push(id);
      await results.__renewalControl.checkpoint('row');
      h.advance(30_000);
      throw new RenewalBudgetExceeded();
    }]],
    expiry: async (_, id) => {
      expired.push(id);
      h.advance(18_000);
      return { complete: false, examined: 1, enforced: 0, cursor: { afterId: id } };
    },
  };
  await h.run(options);
  await h.run(options);
  await h.run(options);
  assert.deepEqual(billed, ['a', 'b', 'c']);
  assert.deepEqual(expired, ['a', 'b', 'c']);
});

test('expiry cursor is checkpointed and passed into the next invocation', async () => {
  const h = harness({ at: '2026-09-18T03:00:00Z' });
  const cursor = { historyType: 'organisation', historyId: 'org-history', memberAfterId: 'member-100' };
  await h.run({ expiry: async (_, id, results, now, control) => {
    assert.equal(control.cursor, null);
    await control.checkpoint(cursor);
    return { complete: false, examined: 1, enforced: 1, cursor };
  } });
  await h.run({ expiry: async (_, id, results, now, control) => {
    assert.deepEqual(control.cursor, cursor);
    return complete();
  } });
  assert.equal(h.db.state.expiry.a.cursor, null);
  assert.ok(h.db.state.expiry.a.completedAt);
});

test('repeated no-progress expiry deferrals become unhealthy stalled outcomes', async () => {
  const h = harness();
  const expiry = async () => ({ complete: false, examined: 0, enforced: 0, cursor: null });
  assert.equal((await h.run({ expiry })).outcome, 'deferred');
  assert.equal((await h.run({ expiry })).outcome, 'deferred');
  const third = await h.run({ expiry });
  assert.equal(third.outcome, 'stalled');
  assert.equal(third.healthy, false);
  assert.equal(third.errors, 0);
  assert.equal((await h.run()).outcome, 'completed');
  assert.equal(h.db.state.expiry.a.noProgress, 0);
});

test('repeated no-progress billing or pause deferrals become stalled, and progress clears them', async t => {
  for (const stage of ['pause', 'billing']) {
    await t.test(stage, async () => {
      const h = harness();
      const defer = async () => { throw new RenewalBudgetExceeded(); };
      const options = stage === 'pause' ? { pause: defer } : { stages: [['invoices', defer]] };
      assert.equal((await h.run(options)).outcome, 'deferred');
      assert.equal((await h.run(options)).outcome, 'deferred');
      const stalled = await h.run(options);
      assert.equal(stalled.outcome, 'stalled');
      assert.equal(stalled.healthy, false);
      assert.equal(stalled.errors, 0);
      assert.equal((await h.run()).outcome, 'completed');
    });
  }
});

test('busy worker returns no heartbeat and performs no writes or effects', async () => {
  const h = harness({ db: database({ busy: true }) });
  const result = await h.run({
    pause: async () => assert.fail('Pause ran without lease'),
    expiry: async () => assert.fail('Expiry ran without lease'),
    stages: [['billing', async () => assert.fail('Billing ran without lease')]],
  });
  assert.equal(result.outcome, 'busy');
  assert.equal(result.heartbeat, false);
  assert.equal(result.healthy, false);
  assert.deepEqual(h.db.writes, []);
});

test('stage and database errors are unhealthy, including fulfilled Supabase error results', async t => {
  const failure = { message: 'isolated deliberate failure' };
  for (const kind of ['claim', 'discovery', 'save', 'log', 'release', 'pause', 'billing', 'expiry']) {
    await t.test(kind, async () => {
      const dbOptions = {};
      if (['claim', 'discovery', 'save', 'log', 'release'].includes(kind)) dbOptions[`${kind}Error`] = failure;
      const h = harness({ db: database(dbOptions) });
      const explode = async () => { throw new Error(failure.message); };
      const options = kind === 'pause' ? { pause: explode }
        : kind === 'billing' ? { stages: [['invoices', explode]] }
          : kind === 'expiry' ? { expiry: explode } : {};
      const result = await h.run(options);
      assert.equal(result.outcome, 'failed');
      assert.equal(result.healthy, false);
      assert.equal(result.heartbeat, true);
      assert.ok(result.errors > 0);
      assert.ok(result.details.some(detail => detail.status === 'error' && /failure/.test(detail.error)));
    });
  }
});

test('one tenant expiry failure does not prevent later tenants being examined', async () => {
  const h = harness({ db: database({ tenants: [tenant('a'), tenant('b')] }) });
  const seen = [];
  const result = await h.run({ expiry: async (_, id) => {
    seen.push(id);
    if (id === 'a') throw new Error('first tenant failed');
    return complete();
  } });
  assert.deepEqual(seen, ['a', 'b']);
  assert.equal(result.healthy, false);
  assert.ok(h.db.state.expiry.b.completedAt);
});

test('discovery continues until empty even below requested page size and above 1000 tenants', async () => {
  const tenants = Array.from({ length: 1_203 }, (_, i) => tenant(String(i).padStart(4, '0'), 23));
  const h = harness({ db: database({ tenants, cap: 73 }) });
  const seen = [];
  await h.run({ expiry: async (_, id) => { seen.push(id); return complete(); } });
  assert.equal(seen.length, tenants.length);
  assert.equal(h.db.pages.length, 18);
  assert.deepEqual(h.db.pages.at(-1), [1_203, 1_402]);
  const logs = h.db.writes.filter(write => write.type === 'log');
  assert.equal(logs.length, 7, 'Finalization uses batches, not a query per tenant');
  assert.equal(logs.flatMap(write => write.row).length, tenants.length);
});

test('slow discovery checkpoints pagination and resumes while already-known tenants still run', async () => {
  let h;
  const db = database({
    tenants: [tenant('a'), tenant('b'), tenant('c')], cap: 1,
    onRead: async () => { h.advance(3_000); },
  });
  h = harness({ db });
  const seen = [];
  const options = { expiry: async (_, id) => { seen.push(id); return complete(); } };
  const first = await h.run(options);
  assert.equal(first.outcome, 'deferred');
  assert.equal(db.state.discoveryOffset, 1);
  assert.deepEqual(seen, ['a']);
  await h.run(options);
  assert.equal(db.state.discoveryOffset, 2);
  assert.deepEqual(seen, ['a', 'b', 'a']);
  await h.run(options);
  assert.equal(db.state.discoveryOffset, 3);
  await h.run(options);
  assert.equal(db.state.discoveryOffset, 0);
  assert.deepEqual(Object.keys(db.state.tenants), ['a', 'b', 'c']);
});

test('finalization stops starting logging batches when its reserve is exhausted and reports failure', async () => {
  let h;
  let logWrites = 0;
  const db = database({ tenants: Array.from({ length: 401 }, (_, i) => tenant(String(i), 23)) });
  const originalFrom = db.from;
  db.from = table => {
    const query = originalFrom(table);
    return { async insert(rows) {
      logWrites++;
      h.advance(54_000);
      return query.insert(rows);
    } };
  };
  h = harness({ db });
  const result = await h.run();
  assert.equal(logWrites, 1);
  assert.equal(result.healthy, false);
  assert.match(result.details.find(detail => detail.stage === 'completion-log').error, /201 workspace logs/);
  assert.equal(db.writes.at(-1).p_release, true);
});

test('read deadline aborts and awaits the actual read; mutation transports are never abandoned', async () => {
  let settled = false;
  let aborts = 0;
  let writes = 0;
  let signal;
  const db = { from() {
    let writing = false;
    return {
      select() { return this; }, eq() { return this; },
      update() { writing = true; return this; },
      abortSignal(value) { signal = value; return this; },
      then(resolve, reject) {
        if (writing) {
          writes++;
          return Promise.resolve({ data: [{ id: 'row' }], error: null }).then(resolve, reject);
        }
        return new Promise(done => {
          signal.addEventListener('abort', () => {
            aborts++;
            // Transport settlement occurs asynchronously after cancellation.
            setImmediate(() => {
              settled = true;
              done({ data: null, error: { message: 'AbortError: read deadline' } });
            });
          }, { once: true });
        }).then(resolve, reject);
      },
    };
  } };
  const bounded = withRenewalReadDeadline(db, { deadline: Date.now() + 1_000, timeoutMs: 5 });
  const read = await bounded.from('history').select('*').eq('tenant_id', 'tenant');
  assert.equal(settled, true);
  assert.equal(aborts, 1);
  assert.match(read.error.message, /deadline/);
  signal = undefined;
  await bounded.from('history').update({ status: 'expired' }).eq('id', 'row').select('id');
  assert.equal(writes, 1);
  assert.equal(signal, undefined, 'Write transport must not receive a read abort signal');
});

test('slice-limited read cancellation defers only our own abort, not genuine read timeouts', async t => {
  for (const rejectAbort of [false, true]) {
    await t.test(rejectAbort ? 'rejected abort' : 'fulfilled abort', async () => {
      let settled = false;
      const db = { from() { return { select() { return this; }, abortSignal(signal) {
        return new Promise((resolve, reject) => signal.addEventListener('abort', () => {
          settled = true;
          const error = Object.assign(new Error('AbortError: transport cancelled'), { name: 'AbortError' });
          if (rejectAbort) reject(error); else resolve({ data: null, error });
        }, { once: true }));
      } }; } };
      const bounded = withRenewalReadDeadline(db, { deadline: 5, clock: () => 0, timeoutMs: 100 });
      await assert.rejects(async () => await bounded.from('history').select('*'),
        { code: 'RENEWAL_BUDGET_EXHAUSTED' });
      assert.equal(settled, true);
    });
  }
  const failed = { from() { return { select() { return this; },
    abortSignal() { return Promise.resolve({ error: { message: 'AbortError: external cancellation' } }); } }; } };
  assert.match((await withRenewalReadDeadline(failed, { deadline: 5, clock: () => 0 })
    .from('history').select('*')).error.message, /external/);
  let started = false;
  const expired = { from() { return { select() { return this; }, then() { started = true; } }; } };
  await assert.rejects(async () => await withRenewalReadDeadline(expired, { deadline: 0, clock: () => 1 })
    .from('history').select('*'), { code: 'RENEWAL_BUDGET_EXHAUSTED' });
  assert.equal(started, false);
});

test('runner awaits every effect and finalization write before resolving', async () => {
  let pending = 0;
  const delayed = async () => {
    pending++;
    await new Promise(resolve => setImmediate(resolve));
    pending--;
  };
  const h = harness({ db: database({ onWrite: delayed }) });
  await h.run({
    pause: delayed,
    stages: [['billing', delayed]],
    expiry: async () => { await delayed(); return complete(); },
  });
  assert.equal(pending, 0);
  const writes = h.db.writes.length;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.db.writes.length, writes);
  assert.equal(h.db.writes.at(-1).p_release, true);
});

test('outcome classifier does not hide errors behind successful budget deferral', () => {
  assert.equal(renewalOutcome({ errors: 0, deferred: 1, details: [] }), 'deferred');
  assert.equal(renewalOutcome({ errors: 0, deferred: 1, details: [{ error: 'stage failed' }] }), 'failed');
  assert.equal(renewalOutcome({ errors: 0, details: [{ status: 'error' }] }), 'failed');
});

test('failed member is journaled before advancing; independent rows and stages still run', async () => {
  const h = harness({ db: database({ tenants: [tenant('a'), tenant('b')] }) });
  const seen = [];
  const stages = [['card-renewals', async (tenantId, results) => {
    const source = rowsQuery([{ id: '1', member_id: 'bad' }, { id: '2', member_id: 'good' }]);
    for await (const row of renewalRows(source.factory, { control: results.__renewalControl, results })) {
      seen.push(`${tenantId}:${row.id}`);
      if (tenantId === 'a' && row.id === '1') {
        results.errors++;
        results.details.push({ tenantId, status: 'error', reason: 'Uncertain provider outcome' });
      }
    }
  }], ['reminders', async (tenantId, results) => {
    const source = rowsQuery([{ id: '3', member_id: 'bad' }, { id: '4', member_id: 'good' }]);
    for await (const row of renewalRows(source.factory, { control: results.__renewalControl, results })) {
      seen.push(`${tenantId}:reminder:${row.member_id}`);
    }
  }]];
  const first = await h.run({ stages });
  assert.equal(first.outcome, 'needs_review');
  assert.equal(first.healthy, false);
  assert.equal(first.workerAvailable, true);
  assert.equal(first.reviewCount, 1);
  assert.deepEqual(seen, ['a:1', 'a:2', 'a:reminder:good', 'b:1', 'b:2', 'b:reminder:bad', 'b:reminder:good']);
  const saves = h.db.writes.filter(w => w.type === 'save');
  const reviewSave = saves.findIndex(w => w.p_state.reviews?.a?.['card-renewals']);
  const cursorSave = saves.findIndex(w => w.p_state.billing.a?.cursor === '1');
  assert.ok(reviewSave >= 0 && reviewSave < cursorSave);
  const logs = h.db.writes.filter(w => w.type === 'log').flatMap(w => w.row);
  assert.equal(JSON.parse(logs.find(l => l.tenant_id === 'a').details).reviewCount, 1);
  const other = JSON.parse(logs.find(l => l.tenant_id === 'b').details);
  assert.equal(other.outcome, 'completed');
  assert.deepEqual(other.reviews, []);
  assert.equal(other.reviewCount, 0);

  seen.length = 0;
  h.setTime('2026-09-19T06:00:00Z');
  const later = await h.run({ stages });
  assert.equal(later.outcome, 'needs_review');
  assert.equal(later.workerAvailable, true);
  assert.equal(later.healthy, false);
  assert.ok(!seen.includes('a:1'), 'Uncertain financial operation must not be automatically retried');
  assert.ok(seen.includes('a:2'), 'Independent record runs again normally');
  const latest = h.db.writes.filter(w => w.type === 'log').at(-1).row;
  assert.equal(JSON.parse(latest.find(l => l.tenant_id === 'a').details).reviews[0].ageHours, 24);
});

test('a failed review journal write cannot advance to another member', async () => {
  let failJournal = true;
  const db = database();
  const rpc = db.rpc.bind(db);
  db.rpc = (name, args) => {
    if (name === 'save_membership_renewal_cron' && args.p_state.reviews?.a?.cards && failJournal) {
      return Promise.resolve({ error: { message: 'Review persistence failed' } });
    }
    return rpc(name, args);
  };
  const h = harness({ db });
  const seen = [];
  const result = await h.run({ stages: [['cards', async (tenantId, results) => {
    for await (const row of renewalRows(rowsQuery([{ id: '1' }, { id: '2' }]).factory, {
      control: results.__renewalControl, results,
    })) {
      seen.push(row.id);
      results.errors++;
      results.details.push({ tenantId, status: 'error', reason: 'Member error' });
    }
  }]] });
  assert.deepEqual(seen, ['1']);
  assert.equal(result.workerAvailable, false);
  assert.equal(result.healthy, false);
  assert.equal(db.state.billing.a.cursor, null);
  failJournal = false;
});

test('persistent reviews remain visible when a later run cannot reach billing', async () => {
  const initialState = { reviews: { a: { cards: { '"1"': {
    stage: 'cards', cursor: '1', recordId: '1', firstFailedAt: '2026-09-17T06:00:00Z',
    reasons: ['Needs reconciliation'],
  } } } } };
  const h = harness({ db: database({ initialState }) });
  const result = await h.run({ limits: { billingMs: 0 } });
  assert.equal(result.outcome, 'needs_review');
  assert.equal(result.workerAvailable, true);
  assert.equal(result.healthy, false);
  assert.equal(result.reviewCount, 1);
});

test('crash after durable review but before cursor save cannot replay the failed payment', async () => {
  const db = database();
  const rpc = db.rpc.bind(db);
  let rejectCheckpoint = true;
  db.rpc = (name, args) => {
    if (name === 'save_membership_renewal_cron' && args.p_state.billing?.a?.cursor === '1' && rejectCheckpoint) {
      return Promise.resolve({ error: { message: 'Connection lost after review save' } });
    }
    return rpc(name, args);
  };
  const stages = [['cards', async (tenantId, results) => {
    for await (const row of renewalRows(rowsQuery([{ id: '1' }, { id: '2' }]).factory, {
      control: results.__renewalControl, results,
    })) {
      seen.push(row.id);
      if (row.id === '1') {
        results.errors++;
        results.details.push({ tenantId, status: 'error', reason: 'Provider result uncertain' });
      }
    }
  }]];
  const seen = [];
  const h = harness({ db });
  const first = await h.run({ stages });
  assert.equal(first.workerAvailable, false);
  assert.deepEqual(seen, ['1']);
  assert.ok(db.state.reviews.a.cards['"1"']);
  assert.equal(db.state.billing.a.cursor, null);
  rejectCheckpoint = false;
  const second = await h.run({ stages });
  assert.equal(second.workerAvailable, true);
  assert.equal(second.healthy, false);
  assert.deepEqual(seen, ['1', '2']);
});

test('infrastructure failure remains unavailable even with an existing isolated review', async () => {
  const h = harness({ db: database({ initialState: { reviews: { a: { cards: {
    '"1"': { firstFailedAt: '2026-09-17T06:00:00Z', reasons: ['Review'] },
  } } } } }) });
  const result = await h.run({ stages: [['cards', async () => { throw new Error('Database unavailable'); }]] });
  assert.equal(result.outcome, 'failed');
  assert.equal(result.workerAvailable, false);
});

test('row iterator pages over server caps, checkpoints only consumed rows, and handles custom keys', async () => {
  const rows = Array.from({ length: 1_107 }, (_, i) => ({ member_id: String(i).padStart(4, '0') }));
  const source = rowsQuery(rows, 37);
  const checkpoints = [];
  const seen = [];
  for await (const row of renewalRows(source.factory, {
    key: 'member_id', control: { cursor: '0001', shouldContinue: () => true,
      checkpoint: async cursor => { checkpoints.push(cursor); } },
  })) seen.push(row.member_id);
  assert.equal(seen.length, 1_105);
  assert.deepEqual(seen, checkpoints);
  assert.equal(seen[0], '0002');
  assert.equal(seen.at(-1), '1106');
  assert.equal(source.calls.at(-1), '1106');
});

test('row iterator stops before queries and effects when its budget has expired', async () => {
  let queries = 0;
  const control = { shouldContinue: () => false, checkpoint: async () => assert.fail('Unexpected checkpoint') };
  assert.throws(() => assertRenewalBudget(control), { code: 'RENEWAL_BUDGET_EXHAUSTED' });
  await assert.rejects(async () => {
    for await (const row of renewalRows(() => { queries++; }, { control })) assert.fail(row);
  }, { code: 'RENEWAL_BUDGET_EXHAUSTED' });
  assert.equal(queries, 0);
});

test('row iterator surfaces checkpoint and query failures; legacy schema tolerance is explicit', async () => {
  const source = rowsQuery([{ id: 'one' }]);
  await assert.rejects(async () => {
    for await (const row of renewalRows(source.factory, {
      control: { shouldContinue: () => true, checkpoint: async () => { throw new Error('checkpoint failed'); } },
    })) assert.equal(row.id, 'one');
  }, /checkpoint failed/);
  const factory = () => ({
    order() { return this; }, limit() { return this; },
    then(resolve) { return Promise.resolve({ error: { code: '42P01', message: 'missing table' } }).then(resolve); },
  });
  await assert.rejects(async () => {
    for await (const row of renewalRows(factory)) assert.fail(row);
  }, /missing table/);
  for await (const row of renewalRows(factory, { missingSchema: true })) assert.fail(row);
});
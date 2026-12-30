import test from 'node:test';
import assert from 'node:assert/strict';
import { createMembershipInvoiceCronHandler } from '../cron/reconcile-membership-invoice-payments.js';
import { safeErrorCode } from './membershipReconciliationRunLog.js';

const RUN_MS = 3 * 60 * 60 * 1000;

function fakeDb({ rows = {}, loadError = null, logError = null } = {}) {
  const logs = [];
  return {
    logs,
    from(table) {
      const state = { op: 'select' };
      const query = {
        select: () => query, or: () => query, order: () => query, limit: () => query, eq: () => query,
        insert(value) { state.op = 'insert'; state.value = value; return query; },
        update(value) { state.op = 'update'; state.value = value; return query; },
        then(resolve, reject) {
          let result;
          if (table === 'scheduled_task_log') {
            if (logError) result = { error: logError };
            else if (state.op === 'insert') { logs.push({ ...state.value }); result = { data: [{ id: 'run-1' }], error: null }; }
            else { Object.assign(logs.at(-1), state.value); result = { error: null }; }
          } else if (table === 'payment_webhook_events') result = { data: [], error: null };
          else result = loadError ? { data: null, error: loadError } : { data: rows[table] || [], error: null };
          return Promise.resolve(result).then(resolve, reject);
        },
      };
      return query;
    },
  };
}

async function run(t, db, overrides = {}) {
  const previous = process.env.CRON_SECRET;
  process.env.CRON_SECRET = 'test-secret';
  t.after(() => {
    if (previous === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = previous;
  });
  const heartbeats = [];
  const res = { status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
  const handler = createMembershipInvoiceCronHandler({
    db,
    reconcile: async () => ({ transitioned: false }),
    refreshHistorical: async () => ({ checked: 0, refreshed: 0, errors: 0, deferred: 0, conflicts: 0 }),
    sweepQuotes: async () => [],
    reconcileInstalments: async () => ({ processed: 0, errors: 0 }),
    createReporter: () => async (success) => { heartbeats.push(success); },
    ...overrides,
  });
  await handler({ headers: { authorization: 'Bearer test-secret' } }, res);
  return { res, heartbeats };
}

test('error codes never carry provider free text', () => {
  assert.equal(safeErrorCode('Contact Jane Doe <jane@example.com> returned 400'), 'http_400');
  assert.equal(safeErrorCode('Jane Doe could not be matched'), 'unclassified');
  assert.equal(safeErrorCode('invalid_grant for Jane'), 'accounting_connection');
  assert.equal(safeErrorCode('Xero historical status read failed (404)'), 'Xero historical status read failed (404)');
});

test('a clean run is recorded as success', async (t) => {
  const db = fakeDb();
  const { heartbeats } = await run(t, db);
  assert.equal(db.logs.length, 1);
  assert.equal(db.logs[0].status, 'success');
  assert.equal(db.logs[0].tenant_id, null);
  assert.equal(db.logs[0].error_message, null);
  assert.deepEqual(heartbeats, [true]);
});

test('row and historical errors are recorded without personal data', async (t) => {
  const db = fakeDb({ rows: { member_membership_history: [{ id: 'row-1', tenant_id: 'tenant-1' }] } });
  const { heartbeats } = await run(t, db, {
    reconcile: async () => { throw new Error('Jane Doe jane@example.com 400'); },
    refreshHistorical: async () => ({ checked: 2, errors: 2, error_counts: { 'by id|Xero historical status read failed (404)': 2 } }),
  });
  const [log] = db.logs;
  assert.equal(log.status, 'partial');
  assert.equal(log.items_failed, 3);
  assert.match(log.error_message, /historical_status_refresh: Xero historical status read failed \(404\) \[lookup by id\] x2/);
  assert.match(log.error_message, /invoice_rows: http_400 x1/);
  assert.doesNotMatch(JSON.stringify(log), /Jane|example\.com/);
  assert.deepEqual(heartbeats, [false]);
});

test('a failed invoice load is recorded and reported as a failure', async (t) => {
  const db = fakeDb({ loadError: { message: 'column x does not exist' } });
  const { heartbeats } = await run(t, db);
  assert.equal(db.logs[0].status, 'partial');
  assert.match(db.logs[0].error_message, /load: database x2/);
  assert.deepEqual(heartbeats, [false]);
});

test('a fatal run is recorded as failed', async (t) => {
  const db = fakeDb();
  const { res } = await run(t, db, { sweepQuotes: async () => { throw new Error('QUOTE_ACCOUNTING_DISCOVERY_UNAVAILABLE'); } });
  assert.equal(res.code, 500);
  assert.equal(db.logs[0].status, 'failed');
  assert.match(db.logs[0].error_message, /run: QUOTE_ACCOUNTING_DISCOVERY_UNAVAILABLE/);
});

test('a logging failure does not change the run or its heartbeat', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { res, heartbeats } = await run(t, fakeDb({ logError: { message: 'unavailable' } }));
  assert.equal(res.code, 200);
  assert.deepEqual(heartbeats, [true]);
});

test('newer invoices are reached when the time budget only allows one row per run', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const rows = ['oldest', 'middle', 'newest'].map((id) => ({ id, tenant_id: 'tenant-1' }));
  const reached = new Set();
  for (let turn = 0; turn < rows.length; turn++) {
    let clock = turn * RUN_MS;
    const db = fakeDb({ rows: { member_membership_history: rows } });
    await run(t, db, {
      now: () => clock,
      reconcile: async ({ row }) => { reached.add(row.id); clock += 51_000; return { transitioned: false }; },
    });
    assert.equal(db.logs[0].details.outstanding, 3);
    assert.equal(db.logs[0].details.deferred, 2);
  }
  assert.deepEqual([...reached].sort(), ['middle', 'newest', 'oldest']);
});

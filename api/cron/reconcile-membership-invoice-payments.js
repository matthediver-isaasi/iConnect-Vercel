// Task #1017 — 3-hourly cron that reconciles outstanding membership
// invoice payment state from Xero/QBO and fires workflows on transition.
//
// Each tenant is processed independently inside a try/catch so a single
// broken accounting token cannot block the rest of the batch. The total
// number of rows processed per run is capped to stay well within the
// 60s Vercel function ceiling. Each run starts one row further along each
// tenant's oldest-first queue, so rows cut off by the time budget are still
// reached on a later tick. Every run is recorded in scheduled_task_log.

import { supabase } from '../_lib/database.js';
import { reconcileRow } from '../_lib/membershipPaymentReconciliation.js';
import { createHeartbeatReporter, HEARTBEAT_ENV_VARS } from '../_lib/heartbeat.js';
import { refreshHistoricalInvoiceStatuses } from '../_lib/historicalInvoiceStatusRefresh.js';
import { safeErrorCode, startRunLog } from '../_lib/membershipReconciliationRunLog.js';

const MAX_ROWS_PER_RUN = 500;
const ORG_TABLE = 'organisation_membership_history';
const MEMBER_TABLE = 'member_membership_history';

// Xero rate-limits at ~60 calls/min per tenant. Pace provider calls to
// stay under that (Task #3411): minimum gap between consecutive calls
// for the SAME tenant. With multiple tenants the round-robin interleave
// usually provides the gap for free; the sleep only kicks in when one
// tenant dominates the queue.
const MIN_TENANT_CALL_GAP_MS = 1200;
const RUN_INTERVAL_MS = 3 * 60 * 60 * 1000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function isRateLimitError(err) {
  return /\b429\b|rate.?limit/i.test(String(err?.message || err));
}

export function isAuthorizedMembershipInvoiceCron(req, secret = process.env.CRON_SECRET) {
  return typeof secret === 'string' && secret.trim().length > 0 &&
    req.headers?.authorization === `Bearer ${secret}`;
}

function rotate(list, turn) {
  const at = list.length ? turn % list.length : 0;
  return [...list.slice(at), ...list.slice(0, at)];
}

export function createMembershipInvoiceCronHandler({
  db = supabase,
  reconcile = reconcileRow,
  refreshHistorical = refreshHistoricalInvoiceStatuses,
  sweepQuotes = async (client, options) =>
    (await import('../_lib/quoteMembershipAccounting.js')).sweepQuoteAccounting(client, options),
  reconcileInstalments = async (client) =>
    (await import('../_lib/membershipVoucherMonthlyAccounting.js')).reconcileFundedMembershipInstalments(client),
  createReporter = createHeartbeatReporter,
  now = () => Date.now(),
} = {}) {
  return async function handler(req, res) {
    if (!isAuthorizedMembershipInvoiceCron(req)) {
      console.log('[cron/reconcile-membership-invoice-payments] Unauthorized request');
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const reportHeartbeat = createReporter({
      envVar: HEARTBEAT_ENV_VARS.membershipPaymentReconciliation,
    });

    if (!db) {
      await reportHeartbeat(false);
      return res.status(500).json({ error: 'Database not configured' });
    }

    const startTime = now();
    const baseUrl = req.headers.host
      ? `${req.headers['x-forwarded-proto'] || 'https'}://${req.headers.host}`
      : '';
    // Response shape mirrors the renewals cron: { processed, skipped,
    // errors, details } so dashboards/log scrapers can reuse the same
    // parsing logic. `transitioned` and `by_tenant` are additional
    // diagnostic fields.
    const results = {
      processed: 0,
      transitioned: 0,
      skipped: 0,
      errors: 0,
      rate_limited: 0,
      details: [],
      by_tenant: {},
      outstanding: 0,
      deferred: 0,
      load_errors: [],
      load_capped: [],
    };
    const finishRunLog = await startRunLog(db);

    try {
      results.quote_accounting = await sweepQuotes(db, { deadlineAt: now() + 15000 });
      results.errors += results.quote_accounting.filter(row => row.error).length;
      // Separate archival observation only. Never feed historical rows to reconcileRow,
      // accounting recovery, or any payment/membership transition.
      try {
        results.historical_status_refresh = await refreshHistorical(db);
        results.errors += results.historical_status_refresh.errors;
      } catch (err) {
        results.errors++;
        results.historical_status_refresh = { error: err.message };
      }
      // Backstop pre-pass (Task #3278): retry pending stripe-membership
      // webhook events (e.g. the webhook arrived before the confirm flow
      // created the history row, and Stripe's own redelivery window has
      // passed). Idempotent — the recorder dedupes by PI.
      results.stripe_webhook_retries = await retryPendingStripeMembershipEvents(db, baseUrl);
      try {
        results.voucher_instalments = await reconcileInstalments(db);
        results.errors += results.voucher_instalments.errors;
      } catch (error) {
        results.errors++;
        results.voucher_instalments = { error: error.message };
      }

      const orgRows = await fetchOutstanding(db, ORG_TABLE, results);
      const memberRows = await fetchOutstanding(db, MEMBER_TABLE, results);
      results.outstanding = orgRows.length + memberRows.length;

      // Interleave by tenant so one large tenant doesn't starve others if
      // we hit the row cap. Group → round-robin.
      const byTenant = new Map();
      for (const row of [...orgRows, ...memberRows]) {
        const t = row.tenant_id || 'unknown';
        if (!byTenant.has(t)) byTenant.set(t, []);
        byTenant.get(t).push(row);
      }

      const turn = Math.floor(startTime / RUN_INTERVAL_MS);
      const queues = rotate([...byTenant.entries()], turn)
        .map(([tenantId, rows]) => [tenantId, rotate(rows, turn)]);
      const lastCallAt = new Map();
      let totalProcessed = 0;

      outer:
      for (let cursor = 0; queues.length > 0 && totalProcessed < MAX_ROWS_PER_RUN; cursor++) {
        const idx = cursor % queues.length;
        const [tenantId, queue] = queues[idx];
        const row = queue.shift();
        if (!row) {
          // Drain empty tenant queue
          queues.splice(idx, 1);
          cursor--;
          continue;
        }

        const tenantBucket = (results.by_tenant[tenantId] ||= {
          processed: 0, transitioned: 0, skipped: 0, errors: 0, rate_limited: 0,
        });

        try {
          const table = row._sourceTable;
          // Per-tenant pacing (Task #3411): keep at least
          // MIN_TENANT_CALL_GAP_MS between consecutive provider calls for
          // the same tenant so we stay under Xero's ~60/min tenant limit.
          const lastCall = lastCallAt.get(tenantId) || 0;
          const wait = lastCall + MIN_TENANT_CALL_GAP_MS - now();
          if (wait > 0) await sleep(wait);
          lastCallAt.set(tenantId, now());

          const outcome = await reconcile({ table, row, baseUrl });
          results.processed++;
          tenantBucket.processed++;
          if (outcome.transitioned) {
            results.transitioned++;
            tenantBucket.transitioned++;
            results.details.push({
              tenantId,
              table,
              recordId: row.id,
              before: outcome.beforeStatus,
              after: outcome.afterStatus,
            });
          } else {
            results.skipped++;
            tenantBucket.skipped++;
          }
        } catch (err) {
          if (isRateLimitError(err)) {
            // 429s are not row failures worth alerting (Task #3411) —
            // the provider is telling us to back off. Skip this tenant's
            // remaining rows for the rest of the run; they'll be picked
            // up on a later 3-hourly tick.
            results.rate_limited++;
            tenantBucket.rate_limited++;
            results.deferred += queue.length + 1;
            queue.length = 0;
            console.warn(`[cron/reconcile-membership-invoice-payments] tenant=${tenantId} rate-limited (429) at row=${row.id}; deferring tenant's remaining rows to next run`);
          } else {
            results.errors++;
            tenantBucket.errors++;
            results.details.push({ tenantId, table: row._sourceTable, recordId: row.id, error: err.message });
            console.error(`[cron/reconcile-membership-invoice-payments] tenant=${tenantId} row=${row.id} error: ${err.message}`);
            // One bad invoice shouldn't poison the rest of the same tenant's
            // batch — keep going.
          }
        }
        totalProcessed++;

        // Bail early if approaching the function-time limit (50s headroom).
        if (now() - startTime > 50_000) {
          results.deferred += queues.reduce((total, [, rest]) => total + rest.length, 0);
          console.warn('[cron/reconcile-membership-invoice-payments] time budget exceeded, deferring remaining rows to next run');
          break outer;
        }
      }

      await finishRunLog(results, { durationMs: now() - startTime });
      await reportHeartbeat(
        results.errors === 0 && results.stripe_webhook_retries?.errors === 0,
      );
      return res.status(200).json({
        ok: true,
        durationMs: now() - startTime,
        ...results,
      });
    } catch (err) {
      console.error('[cron/reconcile-membership-invoice-payments] fatal:', err);
      await finishRunLog(results, { durationMs: now() - startTime, fatal: err });
      await reportHeartbeat(false);
      return res.status(500).json({ ok: false, error: err.message, ...results });
    }
  };
}

export default createMembershipInvoiceCronHandler();

async function retryPendingStripeMembershipEvents(db, baseUrl) {
  const summary = { attempted: 0, recorded: 0, still_pending: 0, errors: 0, error_counts: {} };
  const countError = (err) => {
    const code = safeErrorCode(err);
    summary.errors++;
    summary.error_counts[code] = (summary.error_counts[code] || 0) + 1;
  };
  try {
    const { data: events, error } = await db
      .from('payment_webhook_events')
      .select('id, tenant_id, payload')
      .eq('provider', 'stripe-membership')
      .eq('processing_status', 'pending')
      .limit(50);
    if (error) {
      countError(error);
      console.error(`[cron/reconcile-membership-invoice-payments] failed to load stripe-membership events: ${error.message}`);
    }
    if (error || !events?.length) return summary;

    const { recordSucceededMembershipPaymentIntent } = await import('../_lib/membershipPaymentReconciliation.js');
    for (const evt of events) {
      const pi = evt.payload?.data?.object;
      if (!pi || evt.payload?.type !== 'payment_intent.succeeded') continue;
      summary.attempted++;
      try {
        const outcome = await recordSucceededMembershipPaymentIntent({
          tenantId: evt.tenant_id,
          paymentIntent: pi,
          baseUrl,
          source: 'stripe_membership_webhook_cron_retry',
        });
        const ok = outcome.status === 'recorded' || outcome.status === 'already-recorded' || outcome.status === 'raced';
        if (ok || outcome.status === 'invalid') {
          await db.from('payment_webhook_events')
            .update({ processing_status: ok ? 'processed' : 'skipped', processing_error: ok ? null : `invalid: ${outcome.detail || ''}`, processed_at: new Date().toISOString() })
            .eq('id', evt.id);
          if (ok) summary.recorded++;
        } else {
          // Includes accounting-pending: a locally paid row is not proof that
          // its original provider invoice has received the Stripe payment.
          // Keep the event retryable rather than creating another invoice.
          await db.from('payment_webhook_events')
            .update({ processing_error: `${outcome.status}: ${outcome.detail || ''}` })
            .eq('id', evt.id);
          summary.still_pending++;
          console.error(`[cron/reconcile-membership-invoice-payments] stripe-membership event ${evt.id} still ${outcome.status}: ${outcome.detail}`);
        }
      } catch (err) {
        countError(err);
        console.error(`[cron/reconcile-membership-invoice-payments] stripe-membership retry failed for event ${evt.id}: ${err.message}`);
      }
    }
  } catch (err) {
    countError(err);
    console.error(`[cron/reconcile-membership-invoice-payments] stripe webhook retry pre-pass failed: ${err.message}`);
  }
  return summary;
}

async function fetchOutstanding(db, table, results) {
  // Non-terminal payment statuses: `unpaid` and `partial` both need
  // continued polling until they settle as `paid` (or `voided`).
  // NULL counts as unpaid (Task #3409): many creators never set
  // payment_status, so a plain .in() filter would skip those rows forever.
  let query = db
    .from(table)
    .select('*')
    .or('payment_status.in.(unpaid,partial),payment_status.is.null')
    .or('accounting_invoice_id.not.is.null,xero_invoice_id.not.is.null');
  // Replaced organisation years are settled by their credit note.
  if (table === 'organisation_membership_history') query = query.or('status.is.null,status.neq.replaced');
  const { data, error } = await query
    .order('created_at', { ascending: true })
    .limit(MAX_ROWS_PER_RUN);

  if (error) {
    console.error(`[cron/reconcile-membership-invoice-payments] failed to load ${table}: ${error.message}`);
    results.errors++;
    results.load_errors.push({ table, error: error.message });
    return [];
  }
  if ((data || []).length === MAX_ROWS_PER_RUN) results.load_capped.push(table);
  return (data || []).map((row) => ({ ...row, _sourceTable: table }));
}

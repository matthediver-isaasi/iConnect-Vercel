// scheduled_task_log record for each membership invoice-payment reconciliation
// run. The row is written when the run starts and completed when it ends, so a
// run killed by the platform still leaves evidence.
//
// Provider messages can carry names, emails or response bodies, so only fixed
// codes and internal ids are ever stored.

const TASK = {
  tenant_id: null,
  task_name: 'membership_payment_reconciliation',
  task_display_name: 'Membership payment reconciliation',
};
const SAMPLE_LIMIT = 3;
const LOG_TIMEOUT_MS = 2000;

// Fixed wording raised by our own code, so safe to store as written.
const OWN_MESSAGES = [
  /^Xero historical status read failed \(\d{3}\)$/,
  /^Historical invoice (identity mismatch; administrator review required|missing or ambiguous in Xero|response incomplete or ambiguous)$/,
  /^Unsupported or inconsistent Xero payment status$/,
  /^Unsupported historical document type$/,
  /^Invalid historical provider binding$/,
  /^Connected Xero organisation differs from historical import$/,
  /^[A-Z][A-Z0-9]*(_[A-Z0-9]+)+$/,
];

export function safeErrorCode(error) {
  const message = String(error?.message ?? error ?? '');
  if (OWN_MESSAGES.some((pattern) => pattern.test(message))) return message;
  if (/\b429\b|rate.?limit/i.test(message)) return 'rate_limited';
  if (/invalid_grant|token|unauthori[sz]ed|forbidden|\b40[13]\b|not connected|no accounting provider/i.test(message)) {
    return 'accounting_connection';
  }
  if (/timed? ?out|abort/i.test(message)) return 'timeout';
  if (/failed to (load|update)|column|relation|constraint|schema cache|PGRST/i.test(message)) return 'database';
  const status = /\b([45]\d\d)\b/.exec(message);
  return status ? `http_${status[1]}` : 'unclassified';
}

function collectErrors(results, fatal) {
  const grouped = new Map();
  const add = (stage, code, { tenantId, recordId, count = 1 } = {}) => {
    const key = JSON.stringify([stage, code, tenantId || null]);
    if (!grouped.has(key)) {
      grouped.set(key, { stage, code, ...(tenantId ? { tenant_id: tenantId } : {}), count: 0, record_ids: [] });
    }
    const entry = grouped.get(key);
    entry.count += count;
    if (recordId && entry.record_ids.length < SAMPLE_LIMIT) entry.record_ids.push(recordId);
  };

  for (const row of results.details) {
    if (row.error) add('invoice_rows', safeErrorCode(row.error), row);
  }
  for (const row of results.load_errors) add('load', safeErrorCode(row.error), { recordId: row.table });
  for (const row of results.quote_accounting || []) {
    if (row.error) add('quote_accounting', safeErrorCode(row.error), { recordId: row.id });
  }
  const historical = results.historical_status_refresh;
  if (historical?.error) add('historical_status_refresh', safeErrorCode(historical.error));
  for (const [code, count] of Object.entries(historical?.error_counts || {})) {
    const [lookup, message] = code.split('|');
    add('historical_status_refresh', `${safeErrorCode(message)} [lookup ${lookup}]`, { count });
  }
  const instalments = results.voucher_instalments;
  if (instalments?.error) add('voucher_instalments', safeErrorCode(instalments.error));
  for (const row of instalments?.details || []) {
    add('voucher_instalments', safeErrorCode(row.error), { recordId: row.receiptId });
  }
  for (const [code, count] of Object.entries(results.stripe_webhook_retries?.error_counts || {})) {
    add('stripe_webhook_retries', code, { count });
  }
  if (fatal) add('run', safeErrorCode(fatal));
  return [...grouped.values()];
}

const pick = (source, keys) => source
  ? Object.fromEntries(keys.filter((key) => source[key] !== undefined).map((key) => [key, source[key]]))
  : null;

export function buildRunRecord(results, { durationMs, fatal } = {}) {
  const errors = collectErrors(results, fatal);
  const failures = results.errors + (results.stripe_webhook_retries?.errors || 0) + (fatal ? 1 : 0);
  const status = fatal ? 'failed' : failures > 0 ? 'partial' : 'success';
  const rowErrors = results.details.filter((row) => row.error).length;
  return {
    ...TASK,
    status,
    summary: `${results.processed} of ${results.outstanding} outstanding invoices checked, ${results.deferred} deferred, ${failures} errors`,
    items_processed: results.processed + rowErrors,
    items_succeeded: results.processed,
    items_failed: failures,
    error_message: errors.length
      ? errors.map((e) => `${e.stage}: ${e.code} x${e.count}`).join('; ').slice(0, 1000)
      : null,
    duration_ms: durationMs,
    details: {
      outstanding: results.outstanding,
      processed: results.processed,
      transitioned: results.transitioned,
      skipped: results.skipped,
      deferred: results.deferred,
      rate_limited: results.rate_limited,
      load_capped: results.load_capped,
      quote_accounting: results.quote_accounting
        ? { attempted: results.quote_accounting.length, errors: results.quote_accounting.filter((r) => r.error).length }
        : null,
      historical_status_refresh: pick(results.historical_status_refresh, ['checked', 'refreshed', 'errors', 'deferred', 'conflicts']),
      stripe_webhook_retries: pick(results.stripe_webhook_retries, ['attempted', 'recorded', 'still_pending', 'errors']),
      voucher_instalments: pick(results.voucher_instalments, ['processed', 'errors']),
      errors,
    },
  };
}

async function write(query) {
  const bounded = typeof query.abortSignal === 'function'
    ? query.abortSignal(AbortSignal.timeout(LOG_TIMEOUT_MS)) : query;
  const { data, error } = await bounded;
  if (error) throw new Error(error.message);
  return data;
}

/** Logging is best effort: it must never change the outcome of the run. */
export async function startRunLog(db, { logger = console } = {}) {
  let id = null;
  const warn = (err) => logger.error(`[cron/reconcile-membership-invoice-payments] failed to log run: ${err.message}`);
  try {
    const rows = await write(db.from('scheduled_task_log').insert({
      ...TASK, status: 'failed', summary: 'Run did not finish', executed_at: new Date().toISOString(),
    }).select('id'));
    id = rows?.[0]?.id || null;
  } catch (err) { warn(err); }

  return async (results, outcome) => {
    try {
      const record = buildRunRecord(results, outcome);
      await write(id
        ? db.from('scheduled_task_log').update(record).eq('id', id)
        : db.from('scheduled_task_log').insert({ ...record, executed_at: new Date().toISOString() }));
    } catch (err) { warn(err); }
  };
}

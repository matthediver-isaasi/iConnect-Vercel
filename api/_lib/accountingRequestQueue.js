// No provider writes are permitted outside a persisted, fenced stage.
import { isTemporaryAccountingFailure } from './accountingTemporaryFailure.js';

export class AccountingRequestQueueError extends Error {
  constructor(code) {
    super(code); this.code = code;
    if (code.endsWith('BUDGET_EXHAUSTED')) {
      this.retry = true;
      // This guard refuses the request before transport starts. Provider
      // adapters explicitly clear this flag if a POST already happened and its
      // readback subsequently fails.
      this.definitelyNotWritten = true;
    }
  }
}

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const nonempty = value => object(value) && Object.keys(value).length > 0;
const text = (value, max) => typeof value === 'string' && value.trim().length > 0 && value.length <= max;

export function validAccountingRequestSnapshot(snapshot) {
  try {
    return object(snapshot) && snapshot.version === 1 && nonempty(snapshot.invoice)
      && nonempty(snapshot.linkage) && (snapshot.payment === null || nonempty(snapshot.payment))
      && Buffer.byteLength(JSON.stringify(snapshot)) <= 262144;
  } catch { return false; }
}

export function accountingRetryAfterSeconds(value, now = Date.now()) {
  if (value == null || value === '') return 60;
  const number = Number(value);
  const seconds = Number.isFinite(number) ? number : (Date.parse(value) - now) / 1000;
  // -1 is a fail-closed, indefinite shared embargo when PostgreSQL's integer
  // seconds cannot represent the provider's delay. Never shorten Retry-After.
  if (seconds > 2147483647 || (!Number.isFinite(number) && /^\+?\d+(?:\.\d+)?$/.test(String(value)))) return -1;
  return Number.isFinite(seconds) ? Math.max(1, Math.ceil(seconds)) : 60;
}

async function rpc(db, name, args = {}) {
  if (!db?.rpc) throw new AccountingRequestQueueError('ACCOUNTING_QUEUE_UNAVAILABLE');
  const query = db.rpc(`accounting_request_${name}`, args);
  const { data, error } = await (typeof query.abortSignal === 'function'
    ? query.abortSignal(AbortSignal.timeout(5000)) : query);
  if (error) throw new AccountingRequestQueueError(`ACCOUNTING_QUEUE_PERSISTENCE_${name.toUpperCase()}`);
  return data;
}

export async function enqueueAccountingRequest({
  db, tenantId, provider, connectionId, companyId, sourceType, sourceId, operation = 'invoice', snapshot,
}) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(tenantId || '')
    || !['xero', 'quickbooks'].includes(provider) || !text(connectionId, 200) || connectionId === 'PENDING_SELECTION' || !text(companyId, 200)
    || companyId === 'PENDING_SELECTION' || !text(sourceType, 100) || !text(sourceId, 200)
    || !['invoice', 'payment'].includes(operation) || !validAccountingRequestSnapshot(snapshot)
    || (operation === 'payment' && (sourceType !== 'gocardless_payment' || !snapshot.payment
      || !text(snapshot.existingInvoice?.id, 500) || snapshot.preparation !== true))) {
    throw new AccountingRequestQueueError('ACCOUNTING_QUEUE_INVALID_AUTHORITY');
  }
  return rpc(db, 'enqueue', {
    p_tenant_id: tenantId, p_provider: provider, p_connection_id: connectionId, p_company_id: companyId,
    p_source_type: sourceType, p_source_id: sourceId, p_operation: operation,
    p_snapshot: JSON.parse(JSON.stringify(snapshot)),
  });
}

// A financial POST is only worth starting when its exact-ID readback (and any
// ledger linking) still fits in the same run. Otherwise the provider may create
// the record while the queue can only journal ACCOUNTING_WRITE_OUTCOME_UNKNOWN,
// which needs a separate discovery run that is not guaranteed to succeed.
export const ACCOUNTING_WRITE_READBACK_RESERVE_MS = 12_000;
export const ACCOUNTING_WRITE_MIN_TRANSPORT_MS = 8_000;
export const ACCOUNTING_WRITE_START_MIN_MS = ACCOUNTING_WRITE_READBACK_RESERVE_MS + ACCOUNTING_WRITE_MIN_TRANSPORT_MS;
// GoCardless payment allocation also reads the invoice balance before its POST.
const PAYMENT_PREFLIGHT_RESERVE_MS = 5_000;

async function defaultAdapters(row, controls) {
  const { getAccountingQueueAdapter } = await import('./accountingQueueIntegration.js');
  return getAccountingQueueAdapter(row, controls);
}

async function advance({ db, row, adapters, deadlineAt }) {
  let requests = 0;
  const beforeRequest = async (candidate, { kind, method } = {}) => {
    const financialWrite = ['invoice', 'payment'].includes(kind) && method === 'POST';
    if (Date.now() >= deadlineAt || ++requests > 40
      || (financialWrite && deadlineAt - Date.now() < ACCOUNTING_WRITE_START_MIN_MS)) {
      throw new AccountingRequestQueueError('ACCOUNTING_QUEUE_REQUEST_BUDGET_EXHAUSTED');
    }
    for (const key of ['id', 'tenant_id', 'provider', 'connection_id', 'company_id', 'source_type', 'source_id', 'operation', 'lease_token', 'preparation_status']) {
      if (candidate?.[key] !== row[key]) throw new AccountingRequestQueueError('ACCOUNTING_QUEUE_BINDING_CHANGED');
    }
    for (const key of ['snapshot', 'resolved_snapshot', 'invoice_result', 'payment_result']) {
      if (JSON.stringify(candidate?.[key]) !== JSON.stringify(row[key])) {
        throw new AccountingRequestQueueError('ACCOUNTING_QUEUE_AUTHORITY_CHANGED');
      }
    }
    const permitted = await rpc(db, 'guard', { p_id: row.id, p_lease_token: row.lease_token,
      p_stage: financialWrite ? kind : null });
    if (permitted !== true) throw new AccountingRequestQueueError('ACCOUNTING_QUEUE_GUARD_FAILED');
    // A POST may not consume the readback reserve: abort it early instead, so
    // the readback after a successful (even slow) POST still has its time.
    const timeoutMs = Math.min(30000, deadlineAt - Date.now()
      - (financialWrite ? ACCOUNTING_WRITE_READBACK_RESERVE_MS : 0));
    if (timeoutMs <= 0 || (financialWrite && timeoutMs < ACCOUNTING_WRITE_MIN_TRANSPORT_MS)) throw new AccountingRequestQueueError('ACCOUNTING_QUEUE_REQUEST_BUDGET_EXHAUSTED');
    // Source validation and other wrappers still run after this hook, so the
    // reserve is also expressed as an absolute transport deadline plus a
    // minimum allowance that the transport re-checks immediately before send.
    return financialWrite
      ? { deadlineAt: deadlineAt - ACCOUNTING_WRITE_READBACK_RESERVE_MS, timeoutMs,
        minTimeoutMs: ACCOUNTING_WRITE_MIN_TRANSPORT_MS }
      : { deadlineAt, timeoutMs };
  };
  const checkpoint = async (stage, status, result = null, unverifiedId = null) => {
    row = await rpc(db, 'checkpoint', {
      p_id: row.id, p_lease_token: row.lease_token, p_stage: stage, p_status: status, p_result: result,
      // Only sent when present, so ordinary checkpoints keep the original
      // five-argument RPC contract.
      ...(unverifiedId ? { p_unverified_id: unverifiedId } : {}),
    });
  };
  const finish = (state, error = null, retry = 60, cooldown = 0) => rpc(db, 'finish', {
    p_id: row.id, p_lease_token: row.lease_token, p_state: state, p_error: error,
    // Retry scheduling may be earlier than the embargo, but claim always also
    // checks shared cooldown. The embargo itself is NEVER capped.
    p_retry_seconds: Math.max(1, Math.min(604800, retry)),
    // Xero's transport publishes app+organisation/app-wide pauses atomically.
    // Do not embargo independent OAuth applications sharing an organisation.
    p_cooldown_seconds: row.provider === 'xero' ? 0 : cooldown,
  });
  const bindingFailure = error => {
    const cooldown = Number(error?.status ?? error?.statusCode) === 429
      ? accountingRetryAfterSeconds(error.retryAfter) : 0;
    const unknown = row.invoice_status === 'unknown' || row.payment_status === 'unknown';
    const retryable = cooldown !== 0 || error?.retry === true;
    return finish(error?.permanent || !retryable ? 'review' : unknown ? 'unknown' : 'retry',
      'ACCOUNTING_BINDING_OR_ADAPTER_UNAVAILABLE', Math.max(60, cooldown), cooldown);
  };
  const providerStagesComplete = row.preparation_status !== 'pending'
    && row.invoice_status === 'done'
    && (row.payment_status === 'done' || row.payment_status === 'skipped');
  let adapter;
  try {
    adapter = await adapters(structuredClone(row), { beforeRequest, deadlineAt });
    if ((!providerStagesComplete && !adapter?.assertBinding) || !adapter?.linkSource
      || (row.operation !== 'payment' && !adapter?.createInvoice)
      || (row.snapshot.payment && !adapter.createPayment)) throw new Error('Missing adapter');
    if (!providerStagesComplete) await adapter.assertBinding(structuredClone(row));
  } catch (error) {
    return bindingFailure(error);
  }
  if (row.preparation_status === 'pending') {
    if (Date.now() >= deadlineAt) return finish('retry', 'ACCOUNTING_QUEUE_BATCH_BUDGET_EXHAUSTED');
    let resolved;
    try {
      if (!adapter.prepare) throw Object.assign(new Error('Missing preparation adapter'), { permanent: true });
      resolved = await adapter.prepare(structuredClone(row));
      if (!validAccountingRequestSnapshot(resolved)) {
        throw Object.assign(new Error('Invalid prepared snapshot'), { permanent: true });
      }
    } catch (error) {
      const cooldown = Number(error?.status ?? error?.statusCode) === 429
        ? accountingRetryAfterSeconds(error.retryAfter) : 0;
      const code = error?.code || error?.message;
      const reason = /^[A-Z][A-Z0-9_]{2,100}$/.test(code || '')
        ? `ACCOUNTING_PREPARATION_NOT_COMPLETED:${code}` : 'ACCOUNTING_PREPARATION_NOT_COMPLETED';
      const transient = !error?.permanent && (cooldown !== 0 || error?.retry === true
        || isTemporaryAccountingFailure(error)
        || ['TIMEOUT', 'TRANSPORT_FAILURE'].includes(error?.code || error?.cause?.code));
      const backoff = Math.min(3600, 30 * 2 ** Math.min(Number(row.attempts) || 0, 7));
      return finish(transient ? 'retry' : 'review', reason, Math.max(60, cooldown, backoff), cooldown);
    }
    // Fenced, atomic handoff; failure leaves the original evidence intact.
    row = await rpc(db, 'prepare', {
      p_id: row.id, p_lease_token: row.lease_token, p_snapshot: resolved,
    });
  }
  for (const [stage, method, discovery] of [
    ['invoice', 'createInvoice', 'discoverInvoice'],
    ['payment', 'createPayment', 'discoverPayment'],
    ['link', 'linkSource', null],
  ]) {
    const status = row[`${stage}_status`];
    if (status === 'done' || status === 'skipped') continue;
    const budgetExhausted = () => finish(row.invoice_status === 'unknown' || row.payment_status === 'unknown'
      ? 'unknown' : 'retry', 'ACCOUNTING_QUEUE_BATCH_BUDGET_EXHAUSTED');
    if (Date.now() >= deadlineAt) return budgetExhausted();
    if (status === 'unknown') {
      // Absence is NOT proof of no write: provider indexing may be delayed.
      let found;
      try { found = await adapter[discovery]?.(structuredClone(row)); } catch (error) {
        const cooldown = Number(error.status ?? error.statusCode) === 429
          ? accountingRetryAfterSeconds(error.retryAfter) : 0;
        return finish('unknown', 'ACCOUNTING_DISCOVERY_UNAVAILABLE', Math.max(300, cooldown), cooldown);
      }
      if (found?.outcome !== 'found' || !text(found.result?.id, 500)) {
        return finish('unknown', 'ACCOUNTING_WRITE_REQUIRES_DISCOVERY', 300);
      }
      await checkpoint(stage, 'done', found.result);
      continue;
    }
    // Leave a separate invocation when a slow start, preparation or an earlier
    // stage consumed the budget. Do not journal a financial write with too
    // little time left for its preflight, POST and exact-ID readback.
    if (stage !== 'link' && deadlineAt - Date.now() < ACCOUNTING_WRITE_START_MIN_MS
      + (stage === 'payment' && row.source_type === 'gocardless_payment' ? PAYMENT_PREFLIGHT_RESERVE_MS : 0)) {
      return budgetExhausted();
    }
    // Each individual provider write rechecks binding. Local link-back only
    // persists already-completed provider evidence and checks local source
    // authority inside linkSource's beforeRequest fence.
    if (stage !== 'link') {
      try { await adapter.assertBinding(structuredClone(row)); } catch (error) {
        return bindingFailure(error);
      }
    }
    await checkpoint(stage, 'writing');
    let result;
    try {
      result = await adapter[method](structuredClone(row));
      if (stage === 'link' ? result?.linked !== true : !text(result?.id, 500)) {
        throw new Error('Provider returned no durable evidence');
      }
    } catch (error) {
      const safe = stage === 'link' || error.definitelyNotWritten === true;
      // A POST that succeeded before its readback failed reports the ID the
      // provider issued. Persist it as unverified location evidence for the
      // later discovery readback; it is never treated as a stage result.
      const unverifiedId = !safe && text(error?.createdId, 500) ? error.createdId : null;
      if (unverifiedId) {
        try { await checkpoint(stage, 'unknown', null, unverifiedId); } catch {
          // Without the location column (or if it was refused) fall back to the
          // ordinary unknown checkpoint; reference discovery still applies.
          await checkpoint(stage, 'unknown');
        }
      } else await checkpoint(stage, safe ? 'pending' : 'unknown');
      const cooldown = Number(error.status ?? error.statusCode) === 429
        ? accountingRetryAfterSeconds(error.retryAfter) : 0;
      const delay = Math.max(cooldown, Math.min(3600, 30 * 2 ** Math.min(row.attempts, 7)));
      return finish(error.permanent ? 'review' : safe ? 'retry' : 'unknown',
        stage === 'link' && /^(?:ACCOUNTING_NOTIFICATION|FORM_INVOICE)_[A-Z_]+$/.test(error.code || '')
          ? error.code : safe ? 'ACCOUNTING_STAGE_NOT_COMPLETED' : /^ACCOUNTING_QUEUE_[A-Z_]+$/.test(error.code || '')
            ? `ACCOUNTING_WRITE_OUTCOME_UNKNOWN:${error.code}` : 'ACCOUNTING_WRITE_OUTCOME_UNKNOWN', delay, cooldown);
    }
    // Persistence failure after provider success deliberately leaves "writing";
    // an expired worker must discover, never repeat that financial write.
    await checkpoint(stage, 'done', result);
  }
  return finish('complete');
}

export async function processAccountingRequest({ db, requestId, adapters = defaultAdapters, deadlineAt = Date.now() + 45_000 }) {
  if (!requestId) throw new AccountingRequestQueueError('ACCOUNTING_QUEUE_REQUEST_ID_REQUIRED');
  const row = await rpc(db, 'claim', { p_request_id: requestId });
  return row?.id ? advance({ db, row, adapters, deadlineAt: Math.min(deadlineAt, Date.now() + 45_000) }) : null;
}

export async function reconcileAccountingRequests({ db, adapters = defaultAdapters, limit = 10 }) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new Error('Invalid accounting queue batch size');
  const results = [];
  // One deadline for the entire batch, not a fresh per-row allowance. Stop
  // provider work at 40s, reserving 15s for checkpoint + finish and cron response.
  const deadline = Date.now() + 40_000;
  // Claiming increments attempts and takes a 120s company lease, so only claim
  // while a financial write could still start. A later claim would finish as
  // 'retry' without progress. Discovery-only rows are not claimed separately:
  // claim cannot select them, and they would still defer their next write.
  for (let index = 0; index < limit && deadline - Date.now() >= ACCOUNTING_WRITE_START_MIN_MS; index++) {
    const row = await rpc(db, 'claim');
    if (!row?.id) break;
    const result = await advance({ db, row, adapters, deadlineAt: deadline });
    results.push({ id: result.id, state: result.state });
  }
  return results;
}
import { isDeepStrictEqual } from 'node:util';
import { accountingOperationIdentity } from './accountingOperationIdentity.js';

const fail = code => { throw Object.assign(new Error(code), { code, permanent: true, definitelyNotWritten: true }); };
const prefixes = {
  bnms_alpha_approved_existing_bank: 'bnms_alpha',
  bnms_manual_95_existing_bank: 'bnms_manual',
  // Beta/pilot legacy writers never claimed before POST. Their ledger also
  // requires an owner-approved post-queue Xero scan clearance per payment.
  bnms_beta_approved_existing_bank: 'bnms_beta',
  bnms_pilot_existing_payment_evidence: 'bnms_beta',
};

// Exact legacy errors proving the old imported writer stopped BEFORE its
// invoice-operation claim (bank validation and exact-contact lookup both run
// first). The shared-quota form is our own pre-HTTP refusal: nothing was sent.
// Invoice-create errors are never accepted here; a claim may exist.
// Xero's own 429 on the exact-contact GET was owner-approved (2026-12-03):
// that read-only lookup also runs before the claim, and the claim ledger is
// still checked independently before any release.
const SHARED_PAUSE = 'HTTP 429: {"ErrorNumber":429,"Message":"Shared Xero rate-limit pause"}';
const PRE_INVOICE_THROTTLES = new Set([
  '[Xero bnms-pilot-account-validation] HTTP 429 (non-JSON response): ',
  `[Xero bnms-pilot-account-validation] ${SHARED_PAUSE}`,
  '[Xero alpha-exact-contact] HTTP 429 (non-JSON response): ',
  `[Xero alpha-exact-contact] ${SHARED_PAUSE}`,
]);
export const isPreInvoiceXeroThrottle = error => PRE_INVOICE_THROTTLES.has(error);
// The beta/pilot writer has no exact-contact lookup; only its bank validation
// runs before any contact or invoice write.
const BETA_PRE_INVOICE_THROTTLES = new Set([...PRE_INVOICE_THROTTLES]
  .filter(error => error.startsWith('[Xero bnms-pilot-account-validation] ')));

// Import provenance describes the agreement, not the age of the collection.
// Canonical collection/ownership checks in the ledger RPCs authorize subsequent
// settled collections too. Import provenance must not expire after October.
export function bnmsOctoberRecovery(row) {
  const evidence = row.snapshot?.evidence;
  const context = evidence?.ddAccountingMigration;
  if (!context) return null;
  const payment = evidence.payment;
  const prefix = prefixes[context.snapshot?.source];
  if (row.tenant_id !== 'ff2df806-b321-4254-b651-3af11fccf1db'
    || row.provider !== 'xero' || row.source_type !== 'gocardless_payment'
    || row.operation !== 'invoice' || !prefix || payment?.environment !== 'live'
    || !['confirmed', 'paid_out'].includes(payment.status)
    || !/^\d{4}-\d{2}-\d{2}$/.test(payment.charge_date || '')
    || !Number.isFinite(Date.parse(payment.charge_date))
    || new Date(payment.charge_date).toISOString().slice(0,10) !== payment.charge_date
    || payment.charge_date < '2026-10-01'
    || payment.charge_date > new Date().toISOString().slice(0,10)
    || !payment.gocardless_payment_id || !payment.plan_id
    // Beta/pilot contexts carry no plan; their ledger RPC binds the plan to
    // the adoption/release (beta) or the pinned pilot agreement instead.
    || (prefix !== 'bnms_beta' && context.planId !== payment.plan_id)
    || row.snapshot.existingInvoice) fail('GC_IMPORTED_RECOVERY_OUT_OF_SCOPE');
  const throttles = prefix === 'bnms_beta' ? BETA_PRE_INVOICE_THROTTLES : PRE_INVOICE_THROTTLES;
  if (evidence.legacyWriteUncertain && !throttles.has(evidence.payment.accounting_sync_error)) {
    fail('GC_QUEUE_LEGACY_WRITE_REQUIRES_REVIEW');
  }
  return { prefix, context, payment };
}

async function existingOperation(db, row, recovery) {
  const { data, error } = await db.from(`${recovery.prefix}_invoice_operations`).select('*')
    .eq('tenant_id', row.tenant_id).eq('payment_id', recovery.payment.gocardless_payment_id).maybeSingle();
  if (error) fail('GC_IMPORTED_OPERATION_UNAVAILABLE');
  return data;
}

// Beta/pilot legacy writers have no claim ledger, so absence of a claim proves
// nothing. Release needs an owner-approved, immutable post-queue scan record
// for exactly this queue request, payment and legacy error.
async function assertBetaClearance(db, row, recovery) {
  const { data, error } = await db.from('bnms_beta_recovery_clearance').select('*')
    .eq('tenant_id', row.tenant_id).eq('payment_id', recovery.payment.gocardless_payment_id).maybeSingle();
  if (error) fail('GC_IMPORTED_CLEARANCE_UNAVAILABLE');
  if (!data || data.queue_request_id !== row.id || data.plan_id !== recovery.payment.plan_id
    || data.cohort !== recovery.context.snapshot.source
    || data.legacy_error !== row.snapshot.evidence.payment.accounting_sync_error
    || !(Date.parse(data.scanned_at) > Date.parse(row.created_at))) fail('GC_IMPORTED_CLEARANCE_REQUIRED');
}

export async function assertBnmsOctoberPreparation({ db, row }) {
  const recovery = bnmsOctoberRecovery(row);
  if (!recovery) return null;
  const operation = await existingOperation(db, row, recovery);
  // A legacy claim, even without an invoice ID, is an uncertain financial write.
  // Absence is meaningful here: both imported writers claim durably BEFORE POST,
  // and the sole accepted legacy error is from their earlier bank validation.
  if (operation) fail('GC_IMPORTED_PRIOR_OPERATION_REQUIRES_REVIEW');
  if (recovery.prefix === 'bnms_beta') await assertBetaClearance(db, row, recovery);
  return recovery;
}

function identity(row, recovery) {
  const snapshot = row.resolved_snapshot;
  const envelope = snapshot?.invoice?.envelope;
  if (!envelope || !snapshot?.importedOctoberRecovery) fail('GC_IMPORTED_PREPARATION_REQUIRED');
  if (!snapshot.payment?.envelope?.operationKey || !envelope.operationKey) {
    fail('GC_IMPORTED_PREPARATION_REQUIRED');
  }
  return {
    queueRequestId: row.id, contactId: envelope.expected.contactId,
    xeroTenantId: row.company_id, amountMinor: recovery.payment.amount_minor,
    currency: recovery.payment.currency,
    revenueCode: String(recovery.context.snapshot.revenue_account_code),
    paymentReference: row.snapshot.payment.collection.reference,
    // Record the keys the queue actually sends, not those of the old writer.
    // Ownership is transferred only when that old writer has never claimed.
    idempotencyKey: accountingOperationIdentity(envelope.operationKey, 'inv', 128),
    paymentIdempotencyKey: accountingOperationIdentity(snapshot.payment.envelope.operationKey, 'pay', 128),
  };
}

async function claim({ db, row, recovery, allowCreate }) {
  const expected = identity(row, recovery);
  const existing = await existingOperation(db, row, recovery);
  if (existing) {
    if (!isDeepStrictEqual(existing.request_identity, expected)) fail('GC_IMPORTED_OPERATION_OWNER_MISMATCH');
    return { id: existing.id, token: existing.claim_token, invoice_id: existing.invoice_id };
  }
  if (!allowCreate) fail('GC_IMPORTED_OPERATION_MISSING');
  const { data, error } = await db.rpc(`${recovery.prefix}_claim_invoice`, {
    p_tenant: row.tenant_id, p_plan: recovery.payment.plan_id,
    p_payment: recovery.payment.gocardless_payment_id, p_identity: expected,
  });
  if (error || !data) fail('GC_IMPORTED_OPERATION_CLAIM_FAILED');
  return data;
}

// Runs inside the queue's fenced invoice stage, never during preparation.
// The existing non-expiring ledger also prevents a legacy writer taking over.
export async function runBnmsOctoberInvoice({ db, row, adapter, discover = false }) {
  const recovery = bnmsOctoberRecovery(row);
  if (!recovery) return discover ? adapter.discoverInvoice(row) : adapter.createInvoice(row);
  await adapter.assertBinding(row);
  const operation = await claim({ db, row, recovery, allowCreate: !discover });
  let result;
  if (operation.invoice_id) {
    result = (await adapter.readInvoice(row, operation.invoice_id)).result;
  } else if (discover) {
    const found = await adapter.discoverInvoice(row);
    if (found.outcome !== 'found') return found;
    result = found.result;
  } else {
    try {
      result = await adapter.createInvoice(row);
    } catch (error) {
      // Xero accepted the POST but its readback did not complete (typically the
      // run's deadline). Keep the returned ID on this claim so the next run
      // reads that exact invoice instead of relying on reference discovery,
      // which can miss a freshly created invoice. Linking is best effort; the
      // queue still records the write as unknown and never repeats it.
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(error?.createdId || '')) {
        try {
          await db.rpc(`${recovery.prefix}_link_invoice`, {
            p_operation: operation.id, p_token: operation.token, p_invoice: error.createdId,
          });
        } catch { /* The original ambiguous error below remains authoritative. */ }
      }
      throw error;
    }
  }
  const { data, error } = await db.rpc(`${recovery.prefix}_link_invoice`, {
    p_operation: operation.id, p_token: operation.token, p_invoice: result.id,
  });
  // A failure here follows a possible provider write: NEVER mark it definitely
  // unwritten. The queue must discover/read the same invoice on the next run.
  if (error || !data) throw new Error('GC_IMPORTED_OPERATION_LINK_FAILED');
  return discover ? { outcome: 'found', result } : result;
}

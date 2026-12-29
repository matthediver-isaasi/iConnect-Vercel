// Event deletion for registrations bought through an Event Funnel shared
// checkout. The legacy per-booking cancellation deliberately refuses these
// rows; they must be cancelled through the allocation-aware approval so the
// reversal ledger restores card, invoice credit, training fund and voucher
// amounts for exactly the deleted event's registrations — never for sibling
// registrations in the same checkout.
//
// Each checkout (order) is cancelled as its own operation. Request rows are
// tagged with the event-deletion reason and reused across re-runs, so the
// deterministic operation ID prevents duplicate refunds.

import { approveFunnelCancellation, funnelCancellationOperationId } from './eventFunnelCancellationApproval.js';
import { requireSameOriginJson } from './eventFunnelJourneyHandler.js';

const REPORT_CHUNK = 1000;
const LOOKUP_CHUNK = 200;

export const EVENT_DELETION_REVIEW_NOTES = 'Auto-approved: event cancelled by organiser via delete-with-cancellations';

export function eventDeletionRequestReason(eventId) {
  return `event_deleted:${eventId}`;
}

/**
 * Which of these bookings are owned by a confirmed shared checkout.
 * @returns {Promise<{status:'ok', orderByBookingId:Map<string,string>} | {status:'legacy'} | {status:'unavailable', error:string}>}
 *   'legacy' means the ownership reader is not installed (staged schema); the
 *   legacy per-booking path keeps its own fail-closed boundary in that case.
 */
export async function classifySharedCheckoutBookings({ db, tenantId, source, bookingIds }) {
  const orderByBookingId = new Map();
  const ids = [...new Set((bookingIds || []).filter(Boolean))];
  for (let start = 0; start < ids.length; start += REPORT_CHUNK) {
    const chunk = ids.slice(start, start + REPORT_CHUNK);
    let report;
    try {
      report = await db.rpc('event_funnel_invoice_report', {
        p_tenant: tenantId,
        p_bookings: chunk.map(id => ({ id, source })),
      });
    } catch (error) {
      report = { error };
    }
    if (['42883', 'PGRST202'].includes(report?.error?.code)) return { status: 'legacy' };
    if (report?.error || !Array.isArray(report?.data)) {
      return { status: 'unavailable', error: 'Shared checkout ownership could not be checked. No reversal was started.' };
    }
    for (const row of report.data) {
      if (row?.bookingSource !== source || !chunk.includes(row.bookingId) || !row.orderId) {
        return { status: 'unavailable', error: 'Shared checkout ownership could not be checked. No reversal was started.' };
      }
      orderByBookingId.set(row.bookingId, row.orderId);
    }
  }
  return { status: 'ok', orderByBookingId };
}

/**
 * The approval step requires an administrator with cancellation management
 * permission and a same-origin JSON request. Checked BEFORE the event is locked
 * so a caller without that authority (e.g. a Group Admin) gets a clear reason
 * instead of a half-cancelled event.
 * @returns {Promise<null | {httpStatus:number, error:string}>}
 */
export async function checkSharedCheckoutAuthority(authority) {
  const { ctx, req, hasAdminAccess, hasFeatureAccess } = authority || {};
  const prefix = 'This event has registrations bought through a shared checkout, which are refunded through that checkout.';
  if (!ctx?.isAuthenticated || !ctx.tenantId || typeof hasAdminAccess !== 'function') {
    return { httpStatus: 403, error: `${prefix} Deleting it requires a signed-in workspace administrator.` };
  }
  if (!await hasAdminAccess(ctx)) {
    return { httpStatus: 403, error: `${prefix} Only a workspace administrator can delete it — Group Admins cannot. Ask a workspace administrator to delete this event.` };
  }
  if (!ctx.tenantUserId) {
    const allowed = ctx.memberId && typeof hasFeatureAccess === 'function'
      && await hasFeatureAccess(ctx.roleId, 'commerce.event-cancellations', ctx.memberExcludedFeatures || []);
    if (!allowed) {
      return { httpStatus: 403, error: `${prefix} Deleting it requires the Event Cancellations management permission.` };
    }
  }
  try {
    requireSameOriginJson(req);
  } catch {
    return { httpStatus: 403, error: `${prefix} Please delete it from the admin Events page (same-site request required).` };
  }
  return null;
}

function describeApprovalError(error) {
  const message = error?.message || 'Unknown error';
  const status = error?.status;
  if (status === 429) return 'Too many shared-checkout cancellations were approved in a short time. Wait a moment, then re-run delete.';
  if (status === 503) return `Shared-checkout cancellation is temporarily unavailable: ${message}`;
  if (status === 403) return `Shared-checkout cancellation not permitted: ${message}`;
  if (error?.code === 'FUNNEL_CANCELLATION_EVIDENCE') {
    return `Shared-checkout refund could not be prepared because original checkout evidence is missing (${message}). Nothing was refunded.`;
  }
  return `Shared-checkout cancellation failed: ${message}`;
}

async function loadExistingRequests({ db, tenantId, reason, bookingIds }) {
  const rows = [];
  for (let start = 0; start < bookingIds.length; start += LOOKUP_CHUNK) {
    const { data, error } = await db
      .from('booking_cancellation_request')
      .select('*')
      .eq('tenant_id', tenantId)
      .eq('reason', reason)
      .in('booking_id', bookingIds.slice(start, start + LOOKUP_CHUNK));
    if (error) throw new Error('Existing cancellation requests could not be loaded: ' + error.message);
    rows.push(...(data || []));
  }
  return rows;
}

/**
 * Cancel the deleted event's active shared-checkout registrations, one
 * allocation-aware operation per checkout. Full refundable amounts (default
 * choices) are used.
 *
 * @param {object} args
 * @param {Array<{booking:object, orderId:string}>} args.entries active funnel-owned bookings
 * @returns {Promise<Array<{orderId:string, operationId:string|null, status:'cancelled'|'failed', recovery:string|null,
 *   refunds:'completed'|'queued'|null, bookings:Array, error?:string}>>}
 */
export async function cancelSharedCheckoutRegistrations({
  db, tenantId, eventId, source, entries, authority, reviewerName,
  suppressEmails = false, approve = approveFunnelCancellation,
}) {
  const reason = eventDeletionRequestReason(eventId);
  const groups = new Map();
  for (const entry of entries || []) {
    if (!groups.has(entry.orderId)) groups.set(entry.orderId, []);
    groups.get(entry.orderId).push(entry.booking);
  }
  const outcomes = [];
  for (const orderId of [...groups.keys()].sort()) {
    const bookings = groups.get(orderId).slice().sort((a, b) => String(a.id).localeCompare(String(b.id)));
    const bookingSummaries = bookings.map(b => ({
      bookingId: b.id,
      bookingReference: b.booking_reference || null,
      attendeeEmail: b.attendee_email || null,
    }));
    const outcome = { orderId, operationId: null, status: 'failed', recovery: null, refunds: null, bookings: bookingSummaries };
    try {
      const existing = await loadExistingRequests({ db, tenantId, reason, bookingIds: bookings.map(b => b.id) });
      const requests = [];
      const missing = [];
      for (const booking of bookings) {
        const candidates = existing.filter(r => r.booking_id === booking.id && (r.booking_source || 'booking') === source);
        // Approved requests are only possible through the atomic approval; a
        // pending one is reused so the operation ID stays the same on re-run.
        const reusable = candidates.find(r => r.status === 'approved') || candidates
          .filter(r => r.status === 'pending')
          .sort((a, b) => String(a.id).localeCompare(String(b.id)))[0];
        if (reusable) requests.push(reusable);
        else missing.push(booking);
      }
      if (missing.length) {
        const { data: inserted, error: insertError } = await db
          .from('booking_cancellation_request')
          .insert(missing.map(booking => ({
            tenant_id: tenantId,
            booking_id: booking.id,
            booking_group_reference: booking.booking_group_reference || null,
            event_id: booking.event_id || eventId,
            member_id: booking.member_id || null,
            request_type: 'individual',
            reason,
            status: 'pending',
            booking_source: source,
          })))
          .select('*');
        if (insertError || !Array.isArray(inserted) || inserted.length !== missing.length) {
          throw new Error('Cancellation requests could not be recorded' + (insertError?.message ? ': ' + insertError.message : ''));
        }
        requests.push(...inserted);
      }
      if (requests.every(r => r.status === 'approved')) {
        // Accepted on an earlier run; never approve (or refund) again.
        outcome.operationId = funnelCancellationOperationId(tenantId, requests.map(r => r.id));
        outcome.status = 'cancelled';
        outcome.recovery = 'previously_accepted';
        outcome.refunds = 'queued';
        outcomes.push(outcome);
        continue;
      }
      const pending = requests.filter(r => r.status === 'pending');
      const result = await approve({
        db,
        ctx: authority?.ctx,
        req: authority?.req,
        requests: pending,
        reviewerName: reviewerName || 'Admin',
        reviewNotes: EVENT_DELETION_REVIEW_NOTES,
        suppressEmails: suppressEmails === true,
        hasAdminAccess: authority?.hasAdminAccess,
        hasFeatureAccess: authority?.hasFeatureAccess,
      });
      if (!result) {
        throw new Error('Shared checkout ownership changed while deleting. Re-run delete.');
      }
      outcome.operationId = result.operationId;
      outcome.status = 'cancelled';
      outcome.recovery = result.recovery || 'queued';
      outcome.refunds = result.recovery === 'complete' ? 'completed' : 'queued';
    } catch (error) {
      console.error(`[EventDeletion] Shared checkout ${orderId} cancellation failed:`, error?.message || error);
      outcome.error = describeApprovalError(error);
    }
    outcomes.push(outcome);
  }
  return outcomes;
}

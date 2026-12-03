// Admin override on a pending cancellation request: move the attendee to
// another ticket of the same event and the same base price instead of
// cancelling. No refund, credit note, voucher, training-fund or discount
// reversal runs. The database RPC re-checks price, capacity and booking state
// under lock; this module builds the options list, the eligibility verdicts and
// the post-swap invoice note.
import { isPrivateTicket, isPrivateTicketEligible } from '../../shared/ticketAudience.js';
import { ticketOrganizationTypeAllowed } from '../../shared/ticketOrganizationType.js';
import { ticketRoleAudienceAllowed } from '../../shared/ticketRoleAudience.mjs';
import { isTicketClosed, isTicketReleased } from '../../shared/ticketRelease.js';
import { getMemberGroupIdsForMember } from './ticketAccess.js';
import { loadTicketOrganizationTypes } from './ticketOrganizationType.js';
import { simpleTicketClasses } from './ticketReleaseAccess.js';
import { getEventCommercialCapacity, mergeTicketCommercialCapacity } from './eventCommercialCapacity.js';
import { getAccountingProviderByName, getActiveAccountingProvider } from './accountingProvider.js';

export const SWAPPED_STATUS = 'swapped';
const COMPLEX = 'complex_event_booking';

export class TicketSwapError extends Error {
  constructor(message, status = 409, code = undefined) {
    super(message);
    this.status = status;
    if (code) this.code = code;
  }
}

/** Base price in minor units, mirroring cancellation_swap_price_minor(). */
export function ticketPriceMinor(ticket) {
  if (!ticket) return null;
  if (ticket.is_free === true || ticket.is_free === 'true') return 0;
  if (ticket.price === null || ticket.price === undefined || ticket.price === '') return null;
  const value = Number(ticket.price);
  return Number.isFinite(value) ? Math.round(value * 100) : null;
}

export function swapNoteText(newTicketName) {
  return `Ticket swapped to ${newTicketName}`;
}

/**
 * Eligibility of the booking's member for a target ticket, built only from the
 * existing release, private-audience, Organisation Type and role/group rules.
 */
export function evaluateSwapEligibility(ticket, viewer, { tenantId, nowMs = Date.now() } = {}) {
  if (isTicketClosed(ticket, nowMs)) return { eligible: false, reason: 'Registration is closed for this ticket.' };
  if (!isTicketReleased(ticket, nowMs)) return { eligible: false, reason: 'This ticket has not been released yet.' };
  const memberId = viewer?.memberId || null;
  if (isPrivateTicket(ticket)) {
    return isPrivateTicketEligible(ticket, { memberId, tenantId }, tenantId)
      ? { eligible: true, reason: null }
      : { eligible: false, reason: 'Private ticket: the member is not in its selected audience.' };
  }
  if (!ticketOrganizationTypeAllowed(ticket, { memberId, tenantId, organizationTypes: viewer?.organizationTypes || {} }, tenantId)) {
    return { eligible: false, reason: "Restricted by Organisation Type: the member's organisation does not match." };
  }
  if (!ticketRoleAudienceAllowed(ticket, { authenticated: !!memberId, roleId: viewer?.roleId || null, groupIds: viewer?.groupIds || [] })) {
    if (!memberId) return { eligible: false, reason: 'Members-only ticket: the booking has no member account.' };
    if (ticket.visibility_mode === 'public_only') return { eligible: false, reason: 'Public-only ticket: not available to members.' };
    return { eligible: false, reason: 'Restricted to specific roles or groups the member does not hold.' };
  }
  return { eligible: true, reason: null };
}

function dbError(error, message) {
  if (error) throw new TicketSwapError(message, 503);
}

async function purchaseContext(db, tenantId, requestId) {
  const { data, error } = await db.rpc('cancellation_ticket_swap_purchase_context', {
    p_tenant_id: tenantId, p_request_id: requestId,
  });
  if (['42883', 'PGRST202'].includes(error?.code)) {
    throw new TicketSwapError('Ticket swap purchase verification is not installed yet. Ask your administrator to install the purchase-verification update.', 503);
  }
  dbError(error, 'Unable to verify how this booking was purchased');
  if (!data || Array.isArray(data) || typeof data.shared_checkout !== 'boolean'
    || typeof data.sales_allocation !== 'boolean') {
    throw new TicketSwapError('Unable to verify how this booking was purchased', 503);
  }
  return data;
}

/** Loads the request, booking, event tickets and the swap-unavailable reason. */
export async function loadSwapContext(db, tenantId, requestId) {
  const { data: request, error } = await db.from('booking_cancellation_request')
    .select('*').eq('id', requestId).eq('tenant_id', tenantId).maybeSingle();
  dbError(error, 'Unable to load the cancellation request');
  if (!request) throw new TicketSwapError('Cancellation request not found', 404);
  const source = request.booking_source || 'booking';
  const isComplex = source === COMPLEX;
  const kind = isComplex ? 'complex' : 'simple';
  const { data: booking, error: bookingError } = await db.from(isComplex ? COMPLEX : 'booking')
    .select('*').eq('id', request.booking_id).eq('tenant_id', tenantId).maybeSingle();
  dbError(bookingError, 'Unable to load the booking');

  let unavailableReason = null;
  // Readiness: the swap columns ship with the swap RPC in one migration.
  const { error: readinessError } = await db.from('booking_cancellation_request')
    .select('swap_to_ticket_class_id').eq('id', requestId).eq('tenant_id', tenantId).limit(1);
  if (readinessError && (readinessError.code === '42703' || readinessError.code === 'PGRST204')) {
    unavailableReason = 'Ticket swapping is not switched on yet for this system. Ask your administrator to install the swap update.';
  } else dbError(readinessError, 'Unable to check ticket swap readiness');
  if (unavailableReason) {
    // Swap not installed: keep the readiness message.
  } else if (request.status !== 'pending') unavailableReason = `This request has already been ${request.status}.`;
  else if (!booking) unavailableReason = 'The booking could not be found.';
  else if (booking.status !== 'confirmed') unavailableReason = 'Only confirmed bookings can be swapped.';
  else {
    const purchase = await purchaseContext(db, tenantId, requestId);
    if (purchase.shared_checkout) {
      unavailableReason = 'This booking was bought through a shared checkout, so it can only be cancelled.';
    } else if (purchase.sales_allocation) {
      unavailableReason = 'This booking uses a sales allocation, so its ticket cannot be swapped here.';
    }
  }

  let tickets = [];
  if (booking) {
    if (isComplex) {
      const { data, error: ticketError } = await db.from('complex_event_ticket_class')
        .select('*').eq('complex_event_id', booking.event_id).eq('tenant_id', tenantId);
      dbError(ticketError, 'Unable to load the event tickets');
      tickets = (data || []).map(t => ({ ...t, id: String(t.id) }));
    } else {
      const { data: event, error: eventError } = await db.from('event')
        .select('id,tenant_id,pricing_config').eq('id', booking.event_id).eq('tenant_id', tenantId).maybeSingle();
      dbError(eventError, 'Unable to load the event');
      try { tickets = event ? simpleTicketClasses(event).map(t => ({ ...t, id: String(t.id), tenant_id: tenantId })) : []; }
      catch { throw new TicketSwapError('Unable to read the event tickets', 503); }
    }
  }
  return { request, booking, source, kind, isComplex, tickets, unavailableReason };
}

async function loadViewer(db, tenantId, memberId) {
  if (!memberId) return { memberId: null, tenantId };
  const { data: member } = await db.from('member').select('id,role_id')
    .eq('id', memberId).eq('tenant_id', tenantId).maybeSingle();
  if (!member) return { memberId: null, tenantId };
  const [groupIds, organizationTypes] = await Promise.all([
    getMemberGroupIdsForMember(db, memberId),
    loadTicketOrganizationTypes(db, tenantId, memberId),
  ]);
  return { memberId, tenantId, roleId: member.role_id || null, groupIds, organizationTypes };
}

async function confirmedCount(db, tenantId, table, eventId, ticketId) {
  const { count, error } = await db.from(table).select('id', { count: 'exact', head: true })
    .eq('tenant_id', tenantId).eq('event_id', eventId).eq('ticket_class_id', ticketId).eq('status', 'confirmed');
  dbError(error, 'Unable to load ticket availability');
  return count || 0;
}

/** Same-price candidate tickets with availability and eligibility. */
export async function listSwapOptions(db, tenantId, requestId, { nowMs = Date.now() } = {}) {
  const context = await loadSwapContext(db, tenantId, requestId);
  const { booking, tickets, unavailableReason, kind, isComplex } = context;
  const current = booking ? tickets.find(t => t.id === String(booking.ticket_class_id)) : null;
  const currentPrice = ticketPriceMinor(current) ?? ticketPriceMinor({ price: booking?.ticket_price });
  const base = {
    unavailableReason,
    currentTicket: booking ? {
      id: booking.ticket_class_id, name: booking.ticket_class_name || current?.name || null,
      price: currentPrice === null ? null : currentPrice / 100,
    } : null,
    options: [],
  };
  if (unavailableReason) return base;
  if (current?.is_group_ticket) return { ...base, unavailableReason: 'Group tickets cannot be swapped.' };
  if (currentPrice === null) return { ...base, unavailableReason: 'The current ticket price is unknown, so a same-price swap cannot be checked.' };

  const candidates = tickets.filter(t => t.id !== String(booking.ticket_class_id)
    && !t.is_group_ticket && ticketPriceMinor(t) === currentPrice);
  if (!candidates.length) return base;
  const [viewer, commercial] = await Promise.all([
    loadViewer(db, tenantId, booking.member_id),
    getEventCommercialCapacity(db, tenantId, kind, booking.event_id),
  ]);
  const table = isComplex ? COMPLEX : 'booking';
  const options = [];
  for (const ticket of candidates) {
    const confirmed = await confirmedCount(db, tenantId, table, booking.event_id, ticket.id);
    const { true_available } = mergeTicketCommercialCapacity(ticket, confirmed, commercial.get(ticket.id), false);
    const eligibility = evaluateSwapEligibility(ticket, viewer, { tenantId, nowMs });
    options.push({
      id: ticket.id, name: ticket.name || 'Untitled ticket', price: currentPrice / 100,
      unlimited: true_available === null, remaining: true_available,
      soldOut: true_available !== null && true_available < 1,
      eligible: eligibility.eligible, ineligibleReason: eligibility.reason,
    });
  }
  return { ...base, options };
}

const RPC_ERRORS = { PT409: 409, '22023': 400, '23514': 409, P0002: 404 };

/**
 * Performs the swap. Eligibility is re-evaluated here; an ineligible target
 * needs an explicit override, which is recorded on the request.
 */
export async function performTicketSwap(db, {
  tenantId, requestId, targetTicketId, confirmEligibilityOverride = false,
  reviewerName, reviewNotes = null, nowMs = Date.now(),
}) {
  if (typeof targetTicketId !== 'string' || !targetTicketId.trim()) {
    throw new TicketSwapError('target_ticket_class_id is required', 400);
  }
  const context = await loadSwapContext(db, tenantId, requestId);
  if (context.unavailableReason) throw new TicketSwapError(context.unavailableReason, 409);
  const { booking, tickets } = context;
  const target = tickets.find(t => t.id === targetTicketId);
  if (!target) throw new TicketSwapError('Target ticket not found for this event', 404);
  const viewer = await loadViewer(db, tenantId, booking.member_id);
  const eligibility = evaluateSwapEligibility(target, viewer, { tenantId, nowMs });
  if (!eligibility.eligible && confirmEligibilityOverride !== true) {
    throw new TicketSwapError(`The member is not eligible for this ticket: ${eligibility.reason} Confirm the override to continue.`, 409, 'ELIGIBILITY_OVERRIDE_REQUIRED');
  }
  const { data, error } = await db.rpc('swap_cancellation_request_ticket', {
    p_tenant_id: tenantId,
    p_request_id: requestId,
    p_expected_from_ticket: booking.ticket_class_id == null ? null : String(booking.ticket_class_id),
    p_target_ticket: targetTicketId,
    p_reviewer: reviewerName,
    p_review_notes: reviewNotes,
    p_eligibility_overridden: !eligibility.eligible,
    p_eligibility_reason: eligibility.eligible ? null : eligibility.reason,
  });
  if (error) {
    if (error.code === 'PGRST202' || error.code === '42883') {
      throw new TicketSwapError('Ticket swap is not available yet on this system', 503);
    }
    const status = RPC_ERRORS[error.code];
    if (status) throw new TicketSwapError(error.message, status);
    throw new TicketSwapError('Failed to swap the ticket', 500);
  }
  if (!data?.to_ticket_class_id) throw new TicketSwapError('Failed to swap the ticket', 500);
  return { swap: data, booking, eligibilityOverridden: !eligibility.eligible, eligibilityReason: eligibility.reason };
}

/**
 * Appends "Ticket swapped to <name>" to the booking's live provider invoice.
 * Never throws: returns { status: 'added'|'already_present'|'manual_required', reason?, invoiceNumber? }.
 */
export async function appendSwapInvoiceNote({
  booking, tenantId, newTicketName, fromTicketName,
  resolveProvider = async (name) => getAccountingProviderByName(name || await getActiveAccountingProvider(tenantId)),
}) {
  const invoiceId = booking?.accounting_invoice_id || booking?.xero_invoice_id;
  const invoiceNumber = booking?.accounting_invoice_number || booking?.xero_invoice_number || null;
  if (!invoiceId) return { status: 'manual_required', reason: 'no-invoice', invoiceNumber: null };
  try {
    const providerName = booking.accounting_provider || (booking.xero_invoice_id && !booking.accounting_invoice_id ? 'xero' : null);
    const provider = await resolveProvider(providerName);
    if (!provider || provider.name === 'none') return { status: 'manual_required', reason: 'no-provider', invoiceNumber };
    const attendeeName = [booking.attendee_first_name, booking.attendee_last_name].filter(Boolean).join(' ').trim();
    const result = await provider.appendInvoiceLineNote({
      appTenantId: tenantId, invoiceId, note: swapNoteText(newTicketName),
      attendeeName, attendeeEmail: booking.attendee_email || '', fromTicketName: fromTicketName || '',
    });
    const number = result?.invoiceNumber || invoiceNumber;
    if (result?.skipped) return { status: 'manual_required', reason: result.reason || 'skipped', invoiceNumber: number };
    if (result?.alreadyNoted) return { status: 'already_present', invoiceNumber: number };
    return { status: 'added', invoiceNumber: number };
  } catch (err) {
    console.error('[TicketSwap] Invoice note failed:', err?.message || err);
    return { status: 'manual_required', reason: 'provider-error', invoiceNumber };
  }
}

export function invoiceNoteWarning(note, newTicketName) {
  if (!note || note.status !== 'manual_required') return null;
  const text = `"${swapNoteText(newTicketName)}"`;
  if (note.reason === 'no-invoice') return `No linked accounting invoice was found. If one exists, add the note ${text} manually.`;
  const which = note.invoiceNumber ? `invoice ${note.invoiceNumber}` : 'the invoice';
  if (/^status-/.test(note.reason || '')) {
    return `The accounting provider does not allow edits to ${which} (${note.reason.slice(7).toLowerCase()}). Add the note ${text} manually.`;
  }
  return `Could not update ${which}. Add the note ${text} manually.`;
}

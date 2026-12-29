import { supabase } from '../../_lib/database.js';
import { getTenantContext, hasAdminAccess, hasFeatureAccess } from '../../_lib/tenantContext.js';
import { purchaserAllocationAuthority, purchaserRegistrationSettings } from '../../_lib/salesPurchaserRoster.js';
import { SalesHttpError } from '../../_lib/salesAccess.js';
import { ticketRegistrationDeadline } from '../../../shared/ticketRelease.js';
import {
  MAX_ATTENDEES_PER_REQUEST, attendeeDuplicateFindings, attendeeFieldErrors, cleanAttendee, isBlankAttendee,
} from '../../../shared/proposalReservationAttendees.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function rows(query) {
  const { data, error } = await query;
  if (error) throw error;
  return data || [];
}

// Paged read with a unique order so no row is skipped or repeated.
async function allRows(makeQuery) {
  const out = [];
  for (let offset = 0; ; offset += 1000) {
    const page = await rows(makeQuery().range(offset, offset + 999));
    out.push(...page);
    if (page.length < 1000) return out;
  }
}

async function chunked(ids, makeQuery) {
  const out = [];
  for (let i = 0; i < ids.length; i += 100) out.push(...await rows(makeQuery(ids.slice(i, i + 100))));
  return out;
}

/** Everything staff need to name the reserved places, plus duplicate evidence for the event. */
export async function loadReservation(db, tenantId, allocationId) {
  const allocation = (await rows(db.from('sales_commercial_allocation')
    .select('id,sale_id,event_reference_kind,event_id,ticket_type_id,ticket_snapshot,event_snapshot,sales_commercial_sale(sales_quote(quote_number),sales_quote_version(organisation_snapshot))')
    .eq('tenant_id', tenantId).eq('id', allocationId).limit(1)))[0];
  if (!allocation) throw new SalesHttpError(404, 'This reservation could not be found');
  const [totals] = await rows(db.from('sales_commercial_allocation_totals')
    .select('allocated,named,reserved,remaining').eq('tenant_id', tenantId).eq('allocation_id', allocationId));
  if (!totals) throw new SalesHttpError(409, 'Reservation totals are unavailable');
  const { event, ticket } = await purchaserAllocationAuthority(db, { tenant_id: tenantId, sale_id: allocation.sale_id }, allocationId);
  const settings = await purchaserRegistrationSettings(db, tenantId);
  const bookingTable = allocation.event_reference_kind === 'complex' ? 'complex_event_booking' : 'booking';

  const links = await rows(db.from('sales_commercial_allocation_booking').select('booking_id,created_at')
    .eq('tenant_id', tenantId).eq('allocation_id', allocationId));
  const linked = await chunked(links.map(link => link.booking_id), ids => db.from(bookingTable)
    .select('id,attendee_first_name,attendee_last_name,attendee_email,attendee_job_title,status,created_at')
    .eq('tenant_id', tenantId).in('id', ids));
  const registrations = await allRows(() => db.from(bookingTable)
    .select('id,attendee_first_name,attendee_last_name,attendee_email,ticket_class_name')
    .eq('tenant_id', tenantId).eq('event_id', allocation.event_id).eq('status', 'confirmed').order('id'));
  const eventAllocations = await rows(db.from('sales_commercial_allocation').select('id')
    .eq('tenant_id', tenantId).eq('event_reference_kind', allocation.event_reference_kind).eq('event_id', allocation.event_id));
  const now = new Date().toISOString();
  const invitations = await chunked(eventAllocations.map(row => row.id), ids => db.from('sales_commercial_allocation_invitation')
    .select('allocation_id,delegate_email,delegate_first_name,delegate_last_name,expires_at')
    .eq('tenant_id', tenantId).in('allocation_id', ids).is('claimed_at', null).is('released_at', null).gt('expires_at', now));
  const drafts = await rows(db.from('sales_purchaser_slot').select('details')
    .eq('tenant_id', tenantId).eq('allocation_id', allocationId).is('booking_id', null));

  const deadline = ticketRegistrationDeadline(event, ticket);
  const open = Math.max(0, Number(totals.remaining) - Number(totals.named) - Number(totals.reserved));
  const sale = allocation.sales_commercial_sale || {};
  return {
    allocationId,
    eventName: event.title || allocation.event_snapshot?.title || 'Event',
    ticketName: ticket.name || allocation.ticket_snapshot?.name || 'Ticket',
    proposalNumber: sale.sales_quote?.quote_number || 'Unnumbered proposal',
    organizationName: sale.sales_quote_version?.organisation_snapshot?.name || '',
    places: { purchased: Number(totals.remaining), named: Number(totals.named), invited: Number(totals.reserved), open },
    closed: deadline.closed, closedReason: deadline.reason,
    requiresSelfRegistration: Boolean(event.member_group_id),
    requireJobTitle: settings.requireJobTitle,
    attendees: linked.map(b => ({ bookingId: b.id, name: `${b.attendee_first_name || ''} ${b.attendee_last_name || ''}`.trim(),
      email: b.attendee_email || '', jobTitle: b.attendee_job_title || '', status: b.status, addedAt: b.created_at }))
      .sort((x, y) => String(x.addedAt).localeCompare(String(y.addedAt))),
    pendingInvitations: invitations.filter(i => i.allocation_id === allocationId).map(i => ({
      name: `${i.delegate_first_name || ''} ${i.delegate_last_name || ''}`.trim(), email: i.delegate_email, expiresAt: i.expires_at })),
    existing: {
      registrations: registrations.map(b => ({ first_name: b.attendee_first_name || '', last_name: b.attendee_last_name || '',
        name: `${b.attendee_first_name || ''} ${b.attendee_last_name || ''}`.trim(), email: b.attendee_email || '', ticket: b.ticket_class_name || '' })),
      invitations: invitations.map(i => ({ email: i.delegate_email })),
      drafts: drafts.map(d => ({ email: d.details?.email || '', name: `${d.details?.first_name || ''} ${d.details?.last_name || ''}`.trim() })),
    },
  };
}

function validateRows(input, reservation) {
  if (!Array.isArray(input) || input.length === 0) throw new SalesHttpError(400, 'Add at least one attendee');
  if (input.length > MAX_ATTENDEES_PER_REQUEST) throw new SalesHttpError(400, `Add at most ${MAX_ATTENDEES_PER_REQUEST} attendees at a time`);
  const filled = input.filter(row => row && typeof row === 'object' && !isBlankAttendee(row));
  if (!filled.length) throw new SalesHttpError(400, 'Add at least one attendee');
  for (const row of filled) {
    if (!UUID.test(row.commandId || '')) throw new SalesHttpError(400, 'Each attendee needs a request id');
    const errors = attendeeFieldErrors(row, reservation);
    if (errors.length) throw new SalesHttpError(400, `${errors[0]} for every attendee`);
  }
  return filled;
}

function rpcFailure(error) {
  if (error.code === 'P0002') return new SalesHttpError(404, error.message);
  if (['22023', '23514', '23505', 'PT409', '40001', '40P01'].includes(error.code)) return new SalesHttpError(409, error.message);
  return error;
}

export async function addAttendees(db, tenantId, actor, allocationId, input) {
  const reservation = await loadReservation(db, tenantId, allocationId);
  if (reservation.requiresSelfRegistration) {
    throw new SalesHttpError(409, 'This group event requires attendees to register themselves. Send them an attendee invitation instead.');
  }
  if (reservation.closed) throw new SalesHttpError(409, reservation.closedReason || 'Registration is closed for this ticket.');
  const filled = validateRows(input, reservation);
  if (filled.length > reservation.places.open) {
    throw new SalesHttpError(409, reservation.places.open
      ? `Only ${reservation.places.open} reserved place${reservation.places.open === 1 ? ' is' : 's are'} left to name`
      : 'All reserved places already have attendees');
  }
  const findings = attendeeDuplicateFindings(filled, reservation.existing);
  const results = [];
  for (const [index, row] of filled.entries()) {
    const { blocking, warnings } = findings[index];
    const details = cleanAttendee(row);
    if (blocking.length) { results.push({ commandId: row.commandId, email: details.email, status: 'skipped', message: blocking[0].message }); continue; }
    const nameMatch = warnings.find(w => w.code === 'name_match');
    if (nameMatch && row.allowNameMatch !== true) {
      results.push({ commandId: row.commandId, email: details.email, status: 'needs_confirmation', message: nameMatch.message });
      continue;
    }
    const { data, error } = await db.rpc('add_sales_allocation_attendee', {
      p_tenant: tenantId, p_allocation: allocationId, p_command: row.commandId, p_details: details,
      p_allow_name_match: row.allowNameMatch === true, p_actor_kind: actor.kind, p_actor_id: actor.id,
    });
    if (error) {
      const failure = rpcFailure(error);
      if (!(failure instanceof SalesHttpError)) throw failure;
      results.push({ commandId: row.commandId, email: details.email, status: 'failed', message: failure.message });
      continue;
    }
    const messages = {
      already_registered: `Already registered for this event${data.existing?.name ? ` as ${data.existing.name}` : ''}`,
      invited: 'Already has an open registration invitation for this event',
      name_match: `Someone with this name is already registered (${data.existing?.email || 'no email'})`,
      full: 'All reserved places already have attendees',
    };
    results.push({ commandId: row.commandId, email: details.email, bookingId: data.bookingId || null,
      status: data.status === 'added' ? 'added' : data.status === 'name_match' ? 'needs_confirmation' : 'skipped',
      message: messages[data.status] || null });
    if (data.status === 'full') break;
  }
  return { results, reservation: await loadReservation(db, tenantId, allocationId) };
}

export function createProposalReservationAttendeesHandler(dependencies = {}) {
  const db = dependencies.db || supabase;
  const getContext = dependencies.getTenantContext || getTenantContext;
  const adminAccess = dependencies.hasAdminAccess || hasAdminAccess;
  const featureAccess = dependencies.hasFeatureAccess || hasFeatureAccess;
  return async function handler(req, res) {
    res.setHeader?.('Cache-Control', 'private, no-store');
    try {
      if (!db) throw new SalesHttpError(503, 'Database not configured');
      if (!['GET', 'POST'].includes(req.method)) {
        res.setHeader('Allow', 'GET, POST');
        return res.status(405).json({ error: 'Method not allowed' });
      }
      const context = await getContext(req);
      if (!context?.tenantId || !context.isAuthenticated) throw new SalesHttpError(401, 'Unauthorized');
      if (context.tenantMismatch) throw new SalesHttpError(409, 'Workspace context changed. Reload this page.');
      // Same gate as the Event Registration Report that shows these reservations.
      if (!(await adminAccess(context)) || (context.roleId
        && !(await featureAccess(context.roleId, 'events.event-report', context.memberExcludedFeatures)))) {
        throw new SalesHttpError(403, 'You do not have access to the Event Registration Report');
      }
      const allocationId = req.method === 'GET' ? req.query?.allocationId : req.body?.allocationId;
      if (typeof allocationId !== 'string' || !UUID.test(allocationId)) throw new SalesHttpError(400, 'Choose a reservation');
      if (req.method === 'GET') return res.status(200).json(await loadReservation(db, context.tenantId, allocationId));
      const actor = context.tenantUserId ? { kind: 'tenant_user', id: context.tenantUserId }
        : context.memberId ? { kind: 'member', id: context.memberId } : null;
      if (!actor) throw new SalesHttpError(403, 'Your account cannot add attendees');
      return res.status(200).json(await addAttendees(db, context.tenantId, actor, allocationId, req.body?.attendees));
    } catch (error) {
      if (error instanceof SalesHttpError) return res.status(error.status).json({ error: error.message });
      console.error('[Proposal reservation attendees] Request failed', { code: error?.code || 'UNKNOWN' });
      return res.status(500).json({ error: 'Could not load or update this reservation' });
    }
  };
}

export default createProposalReservationAttendeesHandler();

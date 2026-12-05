/**
 * A booking owns ONE ticket entitlement and all of its financial/QR history.
 * A person may own several different tickets for a complex event. An untyped
 * legacy booking has unknown coverage, so it still conflicts with any ticket.
 * SQL enforces the same rule under concurrency; this is an early UX check.
 */
export const complexAttendeeEmail = value => String(value || '').trim().toLowerCase();
export const complexTicketId = value => String(value || '').trim() || null;

export function complexTicketsConflict(left, right) {
  const a = complexTicketId(left), b = complexTicketId(right);
  return a === null || b === null || a === b;
}

function conflict(email) {
  return Object.assign(new Error(`${email} already has this ticket, or a legacy registration with unknown ticket coverage. Choose a different ticket or contact the organiser.`),
    { code: 'ALREADY_REGISTERED', status: 409, statusCode: 409 });
}

export async function assertComplexTicketAttendeesAvailable({ db, tenantId, eventId, items, excludeBookingIds = [] }) {
  const requested = new Map();
  for (const item of items) for (const attendee of item.attendees || []) {
    const email = complexAttendeeEmail(attendee.email);
    if (!email) throw Object.assign(new Error('An attendee email is required.'), { status: 400, statusCode: 400 });
    const tickets = requested.get(email) || [];
    if (tickets.some(id => complexTicketsConflict(id, item.ticketId))) throw conflict(email);
    tickets.push(complexTicketId(item.ticketId));
    requested.set(email, tickets);
  }
  for (const [email, tickets] of requested) {
    // A regex literal, not ILIKE: PostgREST rewrites even escaped "*" in LIKE.
    const literal = email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    for (let offset = 0; ; offset += 500) {
      const result = await db.from('complex_event_booking').select('id,ticket_class_id')
        .eq('tenant_id', tenantId).eq('event_id', eventId)
        .in('status', ['confirmed', 'pending'])
        .filter('attendee_email', 'imatch', `^ *${literal} *$`)
        .order('id', { ascending: true }).range(offset, offset + 499);
      if (result.error || !Array.isArray(result.data)) {
        throw Object.assign(new Error('Existing ticket registrations could not be checked. Please try again.'), { status: 503, statusCode: 503 });
      }
      if (result.data.some(row => !excludeBookingIds.includes(row.id)
        && tickets.some(id => complexTicketsConflict(row.ticket_class_id, id)))) throw conflict(email);
      if (result.data.length < 500) break;
    }
  }
}

export function isComplexBookingIdentityConflict(error) {
  return error?.code === '23505' && /idx_ceb_event_(?:email_unique|ticket_email_unique)|COMPLEX_TICKET_ALREADY_REGISTERED/.test(
    `${error.constraint || ''} ${error.message || ''} ${error.details || ''}`);
}
